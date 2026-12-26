import type { PlanningReferences } from '../ontology';
import { CATALOG_LINES } from '../../shared/legacy/catalog-version';
import type { Query } from '../database';
import { searchContactPatterns } from './search-visibility';

type Model = { line: string; id: string; name: string; code: string | null };

// Keep the sort inside the subquery (OFFSET 0 prevents predicate pushdown).
// The outer LIMIT can then stop contact checks as soon as it fills the quota.
const matchingModel = '(id ILIKE $2 OR name ILIKE $2 OR code ILIKE $2)';
const publicModel = `id !~ ALL($4::text[]) AND btrim(name) <> '' AND left(btrim(name), 100) !~ ALL($4::text[])
    AND left(coalesce(code, ''), 300) !~ ALL($4::text[])`;

// Mirror resolveCatalog's insertion rules. A family or series must exist when the
// product is added. A later removal cannot invalidate an earlier placement.
const additions = `
  WITH events AS (
    SELECT op, kind, id, family, series, name, code, pos
    FROM ROWS FROM (jsonb_to_recordset(v.ops) AS
      (op text, kind text, id text, family text, series text, name text, code text))
      WITH ORDINALITY AS catalog_ops(op, kind, id, family, series, name, code, pos)
    WHERE op IN ('add', 'remove', 'rename')
  ), families AS (
    SELECT f.id, f.start_pos, min(r.pos) AS end_pos FROM (
      SELECT id, min(pos) AS start_pos FROM (
        SELECT item->>'code' AS id, 0 AS pos FROM jsonb_array_elements(v.baseline->'families') item
        UNION ALL SELECT id, pos FROM events WHERE kind = 'family' AND op = 'add'
      ) starts GROUP BY id
    ) f LEFT JOIN events r ON r.kind = 'family' AND r.op = 'remove' AND r.id = f.id AND r.pos > f.start_pos
    GROUP BY f.id, f.start_pos
  ), series AS (
    SELECT s.id, s.family, s.pos AS start_pos, min(r.pos) AS end_pos FROM (
      SELECT DISTINCT ON (id) id, family, pos FROM (
        SELECT item->>'id' AS id, item->>'family' AS family, 0 AS pos
        FROM jsonb_array_elements(v.baseline->'series') item
        UNION ALL
        SELECT e.id, e.family, e.pos FROM events e JOIN families f ON f.id = e.family
          AND e.pos > f.start_pos AND (f.end_pos IS NULL OR e.pos < f.end_pos)
        WHERE e.kind = 'series' AND e.op = 'add'
      ) starts ORDER BY id, pos
    ) s LEFT JOIN events r ON r.kind = 'series' AND r.op = 'remove' AND r.id = s.id AND r.pos > s.pos
    GROUP BY s.id, s.family, s.pos
  ), valid_events AS (
    -- A baseline ID is already taken, even after removal. Group events once per
    -- ID so a long list of additions never rescans the edit log for each item.
    SELECT p.id, 'add' AS op, p.name, p.code, 0 AS pos FROM products p WHERE p.line = v.line
    UNION ALL
    SELECT id, op, name, code, pos FROM events WHERE kind IS NULL AND op IN ('rename','remove')
    UNION ALL
    SELECT e.id, e.op, e.name, e.code, e.pos FROM events e JOIN families f ON f.id = e.family
      AND e.pos > f.start_pos AND (f.end_pos IS NULL OR e.pos < f.end_pos)
    LEFT JOIN series s ON s.id = e.series AND s.family = e.family
      AND e.pos > s.start_pos AND (s.end_pos IS NULL OR e.pos < s.end_pos)
    WHERE e.kind IS NULL AND e.op = 'add' AND (e.series IS NULL OR s.id IS NOT NULL)
  ), current_add AS (
    SELECT id, start_pos AS pos,
      (array_agg(name ORDER BY pos DESC))[1] AS name,
      max(code) FILTER (WHERE pos = start_pos) AS code
    FROM (
      SELECT *, min(pos) FILTER (WHERE op = 'add') OVER (PARTITION BY id) AS start_pos FROM valid_events
    ) history
    WHERE start_pos > 0 AND (pos = start_pos OR (pos > start_pos AND op <> 'add'))
    GROUP BY id, start_pos HAVING NOT bool_or(op = 'remove')
  )
  SELECT id, name, code, pos FROM (
    SELECT * FROM current_add WHERE ${matchingModel} ORDER BY pos OFFSET 0
  ) candidates
  WHERE ${publicModel}
  ORDER BY pos
  LIMIT ($3 - (SELECT count(*) FROM hits WHERE line <= v.line))`;

export async function searchCatalog(query: Query, pattern: string, limit: number, references?: PlanningReferences) {
  const current = await references?.searchProducts?.(pattern, limit);
  if (current) return current;
  return searchArchive(query, pattern, limit);
}

function searchArchive(query: Query, pattern: string, limit: number) {
  // The catalog Map keeps an ID's first position but its last value. Match only
  // after de-duplication and owner edits. A zero lateral LIMIT skips additions.
  return query<Model>(`WITH versions AS (
    SELECT DISTINCT ON (v.product_line) v.product_line AS line, v.baseline, v.ops
    FROM planning.plan_catalog_versions v JOIN planning.planning_lines l USING (line_id)
    WHERE l.is_active AND l.status = 'active' AND v.baseline IS NOT NULL AND v.product_line = ANY($1::text[])
    ORDER BY v.product_line, l.position, l.line_id
  ), products AS (
    SELECT DISTINCT ON (line, p.id) line, p.id, p.name, p.code,
      min(pos) OVER (PARTITION BY line, p.id) AS pos
    FROM versions CROSS JOIN LATERAL ROWS FROM (
      jsonb_to_recordset(baseline->'products') AS (id text, name text, code text)
    ) WITH ORDINALITY AS p(id, name, code, pos)
    ORDER BY line, p.id, p.pos DESC
  ), changes AS (
    SELECT line, op->>'id' AS id, bool_or(op->>'op' = 'remove') AS removed,
      (array_agg(op->>'name' ORDER BY idx DESC) FILTER (WHERE op->>'op' = 'rename'))[1] AS name
    FROM versions CROSS JOIN LATERAL jsonb_path_query(ops, '$[*] ? (@.op == "remove" || @.op == "rename")')
      WITH ORDINALITY AS e(op, idx)
    WHERE op->>'kind' IS NULL GROUP BY line, op->>'id'
  ), current_base AS (
    SELECT line, p.id, coalesce(c.name, p.name) AS name, p.code, p.pos
    FROM products p LEFT JOIN changes c USING (line, id)
    WHERE NOT coalesce(c.removed, false)
  ), hits AS (
    SELECT * FROM (
      SELECT * FROM current_base WHERE ${matchingModel} ORDER BY line, pos OFFSET 0
    ) candidates
    WHERE ${publicModel}
    ORDER BY line, pos LIMIT $3
  )
  SELECT line, id, name, code FROM (
    SELECT line, id, name, code, false AS added, pos FROM hits
    UNION ALL
    SELECT v.line, a.id, a.name, a.code, true, a.pos
    FROM versions v CROSS JOIN LATERAL (${additions}) a
    WHERE jsonb_path_exists(v.ops, '$[*] ? (@.op == "add")')
  ) results ORDER BY line, added, pos LIMIT $3`, [CATALOG_LINES.map(({ code }) => code), pattern, limit, searchContactPatterns]);
}
