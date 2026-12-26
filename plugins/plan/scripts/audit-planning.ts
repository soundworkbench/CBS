import { relation, tables, type Table } from '../src/server/collections';
import type { Database, Query } from '../src/server/database';
import { sourceTable } from './source-tables';
import { TransferFault } from './transfer';

const metrics = {
  planning_lines: `SELECT status AS category, count(*) AS total, count(*) FILTER (WHERE is_active) AS active
    FROM rows GROUP BY status ORDER BY status`,
  plan_line_owners: 'SELECT count(DISTINCT product_line_id) AS units, count(*) AS assignments FROM rows',
  plan_section_statuses: 'SELECT status AS category, count(*) AS total FROM rows GROUP BY status ORDER BY status',
  plan_table_contents: `SELECT scope AS category, count(*) AS tables, sum(jsonb_array_length(rows)) AS stored_rows
    FROM rows GROUP BY scope ORDER BY scope`,
  plan_working_versions: `SELECT kind, coalesce(status, '') AS status, count(*) AS total
    FROM rows GROUP BY kind, status ORDER BY kind, status`,
  plan_assets: `SELECT kind, count(*) AS total, sum(size_bytes) AS attachment_bytes FROM rows GROUP BY kind ORDER BY kind`,
  plan_items: 'SELECT kind, count(*) AS total FROM rows GROUP BY kind ORDER BY kind',
  base_sync_runs: 'SELECT status, count(*) AS total FROM rows GROUP BY status ORDER BY status',
} satisfies Partial<Record<Table['name'], string>>;

const targets = `SELECT t->>'year' AS year, t->>'unit' AS unit, t->>'approval_status' AS approval_status,
  count(*) AS targets, sum((t->>'revenue')::numeric) AS revenue
  FROM rows CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(line_values->'targets_3y') = 'array'
    THEN line_values->'targets_3y' ELSE '[]'::jsonb END) t
  WHERE is_active AND jsonb_typeof(t->'revenue') = 'number'
  GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`;

const readOnly = 'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY';

function tableSql(table: Table, source: boolean) {
  return source ? sourceTable(table).sql : `SELECT * FROM ${relation(table.name)}`;
}

async function aggregate(query: Query, sql: string, statistic: string) {
  const [row] = await query<{ result: unknown[] }>(`WITH rows AS (${sql})
    SELECT coalesce(jsonb_agg(to_jsonb(result)), '[]'::jsonb) AS result FROM (${statistic}) result`);
  return row.result;
}

export async function auditPlanning(source: Database, target: Database) {
  if (source === target) throw new TransferFault('DESTINATION_IS_LEGACY');
  let stage = 'CONNECT';
  try {
    return await source.transaction(async (read) => {
      await read(readOnly);
      return target.transaction(async (compare) => {
        await compare(readOnly);
        stage = 'VERIFY_TARGET';
        const [state] = await compare<{ legacy: boolean }>("SELECT to_regclass('planning.plan_records') IS NOT NULL AS legacy");
        if (state.legacy) throw new TransferFault('DESTINATION_IS_LEGACY');
        const reconciliation: { table: string; source: number; target: number | null; difference: number | null }[] = [];
        const businessMetrics: { table: string; source: unknown[]; target: unknown[] | null }[] = [];
        for (const table of tables) {
          stage = table.name;
          const sourceSql = tableSql(table, true);
          const targetSql = tableSql(table, false);
          const [{ total: sourceTotal }] = await read<{ total: string }>(`SELECT count(*)::text AS total FROM (${sourceSql}) incoming`);
          const [{ found }] = await compare<{ found: boolean }>('SELECT to_regclass($1) IS NOT NULL AS found', [relation(table.name)]);
          const [targetRow] = found ? await compare<{ total: string }>(`SELECT count(*)::text AS total FROM ${relation(table.name)}`) : [];
          const targetTotal = targetRow ? Number(targetRow.total) : null;
          reconciliation.push({ table: table.name, source: Number(sourceTotal), target: targetTotal,
            difference: targetTotal === null ? null : targetTotal - Number(sourceTotal) });
          const metric = metrics[table.name as keyof typeof metrics];
          if (metric) businessMetrics.push({ table: table.name,
            source: await aggregate(read, sourceSql, metric), target: found ? await aggregate(compare, targetSql, metric) : null });
          if (table.name === 'planning_lines') businessMetrics.push({ table: 'targets_3y',
            source: await aggregate(read, sourceSql, targets), target: found ? await aggregate(compare, targetSql, targets) : null });
        }
        return { reconciliation, businessMetrics };
      });
    });
  } catch (error) {
    if (error instanceof TransferFault) throw error;
    throw new TransferFault('AUDIT_' + stage);
  }
}
