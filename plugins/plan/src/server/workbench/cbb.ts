import organization from '../../shared/default-organization.json';
import type { CbbItem, CbbShelf } from '../../shared/panels';
import { quote } from '../collections';
import type { Query } from '../database';
import { searchContactPatterns } from './search-visibility';

const partTypes = organization.parts;
export type ShelfSearch = { pattern: string; limit: number };

export async function sapCoreCbb(query: Query, schema: string, productSap?: readonly string[], search?: ShelfSearch): Promise<CbbShelf> {
  const parts = `${quote(schema)}.rd_plm_parts`;
  const bomRows = `${quote(schema)}.rd_plm_bom_rows`;
  // Preserve the shelf's top 30 ranking. Skip the BOM traversal entirely on a parts miss.
  const result = await query<CbbItem>(`WITH parts AS (
    SELECT sap_code, name, product_type, to_jsonb(p)->>'reuse_grade' AS grade
    FROM ${parts} p WHERE data_source = 'sap_live'
  ), candidates AS (
    SELECT DISTINCT ON (sap_code) sap_code, name, product_type, grade FROM parts
    WHERE product_type = ANY($5::text[]) ORDER BY sap_code, grade NULLS LAST, name
  ), edges AS (
    SELECT DISTINCT coalesce(nullif(parent_material, ''), to_jsonb(b)->>'product_id') AS parent,
      coalesce(nullif(child_material, ''), nullif(sap_code, '')) AS child,
      coalesce(nullif(bom_key, ''), to_jsonb(b)->>'product_id') AS bom
    FROM ${bomRows} b WHERE data_source = 'sap_live'
  ), direct AS (
    SELECT e.child, count(DISTINCT e.bom)::integer AS boms
    FROM edges e JOIN candidates c ON c.sap_code = e.child GROUP BY e.child
  ), product_links AS (
    SELECT e.child, e.parent AS product FROM edges e JOIN candidates c ON c.sap_code = e.child
    WHERE e.parent IS NOT NULL
    UNION
    SELECT e.child, above.parent FROM edges e JOIN candidates c ON c.sap_code = e.child
    JOIN edges above ON above.child = e.parent WHERE above.parent IS NOT NULL
  ), finished AS (
    SELECT links.child, count(*)::integer AS total FROM product_links links
    WHERE EXISTS (SELECT 1 FROM parts p WHERE p.sap_code = links.product AND p.product_type = $6)
    GROUP BY links.child
  ), shelf AS (
    SELECT c.sap_code AS id, c.sap_code AS sap, coalesce(nullif(c.name, ''), c.sap_code) AS name,
        CASE WHEN c.product_type = $7 THEN $8::text ELSE '核心 PCBA / 半成品' END AS category,
        coalesce(nullif(c.grade, ''), CASE WHEN f.total >= 15 THEN '核心平台件' WHEN f.total >= 5 THEN '高频复用件' ELSE '跨品复用件' END) AS grade,
        coalesce(f.total, 0) AS finished, d.boms
    FROM candidates c JOIN direct d ON d.child = c.sap_code LEFT JOIN finished f ON f.child = c.sap_code
    WHERE coalesce(f.total, 0) > 0 OR d.boms >= 2
    ORDER BY finished DESC, d.boms DESC, c.sap_code LIMIT 30
  ) SELECT shelf.* FROM shelf
  WHERE ($1::text[] IS NULL OR EXISTS (
    SELECT 1 FROM product_links WHERE child = shelf.sap AND product = ANY($1::text[])
  )) AND ($2::text IS NULL OR (
    (name ILIKE $2 OR sap ILIKE $2) AND sap !~ ALL($4::text[]) AND btrim(name) <> '' AND left(btrim(name), 100) !~ ALL($4::text[])
  ))
    AND ($2::text IS NULL OR EXISTS (
      SELECT 1 FROM ${parts} WHERE data_source = 'sap_live' AND product_type = ANY($5::text[])
        AND (name ILIKE $2 OR sap_code ILIKE $2)
    ))
  ORDER BY finished DESC, boms DESC, sap LIMIT $3`, [productSap ?? null, search?.pattern ?? null, search?.limit ?? 30, searchContactPatterns,
    partTypes.components, partTypes.finished, partTypes.structure, partTypes.structureLabel]);
  return { available: true, items: result };
}
