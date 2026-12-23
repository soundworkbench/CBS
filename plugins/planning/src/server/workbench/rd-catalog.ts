import { CATALOG_LINES, type CatalogResolution, type ResolvedProduct } from '../../shared/legacy/catalog-version';
import type { Query } from '../database';
import { searchContactPatterns } from './search-visibility';

const lines = CATALOG_LINES.map(({ code }) => code);
type Model = { line: string; id: string; name: string; code: string };
type Product = Omit<ResolvedProduct, 'change' | 'origin'>;

// A populated tree owns every line, even a line whose last model was removed.
// A search miss must never bring back a match from the historical archive.
async function hasCatalog(query: Query, schema: string, codes = lines) {
  const [state] = await query<{ ready: boolean }>(`SELECT
    EXISTS (SELECT 1 FROM ${schema}.rd_product_families WHERE canonical_line_code = ANY($1::text[]))
    OR EXISTS (SELECT 1 FROM ${schema}.rd_product_series WHERE canonical_line_code = ANY($1::text[]))
    OR EXISTS (SELECT 1 FROM ${schema}.rd_products WHERE planning_line_code = ANY($1::text[])) AS ready`, [codes]);
  return state?.ready === true;
}

const modelId = "coalesce(nullif(p.planning_product_id, ''), p.product_code)";

export async function readCatalog(query: Query, schema: string, line: string, lineCodes = lines): Promise<CatalogResolution | null> {
  if (!lineCodes.includes(line) || !await hasCatalog(query, schema, lineCodes)) return null;
  const families = await query<{ code: string; name: string; note: string }>(`
    SELECT family_code AS code, display_name AS name, note FROM ${schema}.rd_product_families
    WHERE canonical_line_code = $1 ORDER BY sort_order, family_code`, [line]);
  const series = await query<{ id: string; name: string; family: string; note: string }>(`
    SELECT series_key AS id, display_name AS name, family_code AS family, note FROM ${schema}.rd_product_series
    WHERE canonical_line_code = $1 ORDER BY sort_order, series_key`, [line]);
  const products = await query<Product>(`SELECT ${modelId} AS id, p.product_code AS code, p.display_name AS name,
      coalesce(p.family_code, '') AS family, p.series_key AS series, p.lifecycle_stage AS status,
      p.primary_sap_code AS sap, p.maturity_code AS maturity, p.tags_json AS tags, p.note,
      p.specs_json AS specs, p.counterparts_json AS counterparts
    FROM ${schema}.rd_products p WHERE p.planning_line_code = $1 ORDER BY p.sort_order, p.product_code`, [line]);

  const codes = new Set(families.map(item => item.code));
  for (const { family } of [...series, ...products]) {
    if (!codes.has(family)) {
      families.push({ code: family, name: family || '未分产品类', note: '' });
      codes.add(family);
    }
  }
  return {
    families: families.map(item => ({ ...item, change: null })),
    series: series.map(item => ({ ...item, change: null })),
    products: products.map(item => ({ ...item, origin: 'rd', change: null })),
    stale: [], counts: { added: 0, removed: 0, changed: 0, stale: 0, total: 0 },
  };
}

export async function searchProducts(query: Query, schema: string, pattern: string, limit: number) {
  if (!await hasCatalog(query, schema)) return null;
  return query<Model>(`SELECT p.planning_line_code AS line, ${modelId} AS id, p.display_name AS name, p.product_code AS code
    FROM ${schema}.rd_products p
    LEFT JOIN ${schema}.rd_product_families f ON f.family_code = p.family_code AND f.canonical_line_code = p.planning_line_code
    WHERE p.planning_line_code = ANY($1::text[])
      AND (${modelId} ILIKE $2 OR p.product_code ILIKE $2 OR p.display_name ILIKE $2 OR f.display_name ILIKE $2)
      AND btrim(p.display_name) <> '' AND left(btrim(p.display_name), 100) !~ ALL($4::text[])
      AND ${modelId} !~ ALL($4::text[]) AND p.product_code !~ ALL($4::text[])
    ORDER BY p.planning_line_code, p.sort_order, p.product_code LIMIT $3`, [lines, pattern, limit, searchContactPatterns]);
}

type Label = { kind: string; id: string; name: string; productCount?: number };
export async function productLabels(query: Query, schema: string, lineCodes = lines) {
  return query<Label>(`SELECT 'family' AS kind, f.family_code AS id, f.display_name AS name, count(p.id)::int AS "productCount"
    FROM ${schema}.rd_product_families f
    LEFT JOIN ${schema}.rd_products p ON p.family_code = f.family_code AND p.planning_line_code = f.canonical_line_code
    WHERE f.canonical_line_code = ANY($1::text[]) GROUP BY f.family_code, f.display_name
    UNION ALL
    SELECT 'platform', s.series_key, s.display_name, count(p.id)::int
    FROM ${schema}.rd_product_series s
    LEFT JOIN ${schema}.rd_products p ON p.series_key = s.series_key AND p.planning_line_code = s.canonical_line_code
    WHERE s.canonical_line_code = ANY($1::text[]) GROUP BY s.series_key, s.display_name`, [lineCodes]);
}
