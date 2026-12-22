import type { Database } from '@nocobase/database';
import {
  catalogFilters, unifiedQuery, type UnifiedQuery, type PlmPartsCatalogTree,
  type PlmPartsUnifiedResponse, type PlmPartsUnifiedRow,
} from '../../shared/plm/parts-catalog';
import { NON_CLEANSABLE_PRODUCT_TYPES } from '../../shared/plm/parts';
import { PARAM_CATEGORY_CATALOG, PARAM_TEMPLATE_SEEDS } from '../parametric-lib/catalog-seed';
import { getTemplatesModel, mapParamTemplateRow } from '../parametric-lib/parametric-service';
import { statusClause } from '../part-catalog/projection';
import { BOM_PARENT_JOIN, FINISHED_PRODUCT } from '../part-selector/company-search';
import { runPgSelect } from '../sap-plm-service';
import {
  aggregateCounts, catalogLeafSql, catalogTree, nodePredicate, productTypeSql, unclassifiedLeaves,
  type Bind, type LeafCount,
} from './parts-catalog';
import { readCatalogCounts } from './parts-facet-cache';
import {
  commonPredicates, invalidFilter, paramPredicate,
} from './parts-unified-filters';

async function readTemplates(db: Database, key: string) {
  if (!PARAM_CATEGORY_CATALOG.some(c => c.category_code === key)) return [];
  // getCategoryTemplates seeds empty installations. Catalog reads must never write.
  const rows = await getTemplatesModel(db).findAll({
    where: { category_code: key }, order: [['sort_order', 'ASC']],
  });
  return (rows.length ? rows : PARAM_TEMPLATE_SEEDS.filter(t => t.category_code === key)).map(mapParamTemplateRow);
}

function matchedSql(clauses: string[], bind: Bind) {
  return `classified AS (
    SELECT sap_code, ${catalogLeafSql(bind)} AS leaf,
      (preferred_grade IN ('优选','CBB') OR reuse_grade IN ('优选标准件','CBB 复用')) AS preferred,
      (${productTypeSql} <> ALL(${bind(NON_CLEANSABLE_PRODUCT_TYPES)}::text[])
        AND ${statusClause('pending')}) AS pending
    FROM rd_plm_parts ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''}
  ), matched AS (
    SELECT sap_code, leaf, preferred, (pending OR leaf = ANY(${bind(unclassifiedLeaves)}::text[])) AS unclassified
    FROM classified
  )`;
}

const countsSql = `SELECT leaf, COUNT(*)::int AS total,
  COUNT(*) FILTER (WHERE preferred)::int AS preferred,
  COUNT(*) FILTER (WHERE unclassified)::int AS unclassified
  FROM matched GROUP BY leaf`;

export async function plmPartsCatalogTree(db: Database, raw: unknown = {}): Promise<PlmPartsCatalogTree> {
  const parsed = catalogFilters.safeParse(raw);
  if (!parsed.success) return invalidFilter('目录筛选条件无效，搜索最多支持 8 个词');
  const load = async () => {
    const params: unknown[] = [];
    const bind: Bind = v => '$' + params.push(v);
    const matched = matchedSql(commonPredicates(parsed.data, bind), bind);
    return aggregateCounts(await runPgSelect<LeafCount>(db, `WITH ${matched} ${countsSql}`, params));
  };
  const filtered = Object.values(parsed.data).some(v => v !== undefined);
  return catalogTree(await (filtered ? load() : readCatalogCounts(db, load)));
}

function pageSql(input: UnifiedQuery, bind: Bind) {
  const selected = nodePredicate(input.nodeKey, bind);
  const direction = input.sortOrder === 'desc' ? 'DESC' : 'ASC';
  const order = `${input.sortBy} ${direction} NULLS LAST` + (input.sortBy === 'sap_code' ? '' : ', sap_code ASC');
  const limit = `LIMIT ${bind(input.pageSize)} OFFSET ${bind((input.page - 1) * input.pageSize)}`;
  const byReuse = input.sortBy === 'reuse_count';
  // Follow the same distinct finished-product ancestors as the part selector.
  // Only reuse sorting needs to traverse the BOM for more than one page.
  return `candidates AS (
    SELECT m.sap_code, m.leaf, p.name, p."updatedAt" AS updated_at
    FROM matched m JOIN rd_plm_parts p USING (sap_code) WHERE ${selected}
    ${byReuse ? '' : 'ORDER BY ' + order + ' ' + limit}
  ), walk(seed, code) AS (
    SELECT sap_code::text, sap_code::text FROM candidates
    UNION
    SELECT walk.seed, edge.parent_code::text FROM walk
    ${BOM_PARENT_JOIN}
  ), reuse AS (
    SELECT walk.seed, COUNT(*)::int AS reuse_count
    FROM walk JOIN (
      SELECT sap_code, eng_category, ${productTypeSql} AS product_type FROM rd_plm_parts
    ) parent ON parent.sap_code = walk.code
    WHERE walk.seed <> walk.code AND ${FINISHED_PRODUCT}
    GROUP BY walk.seed
  ), ranked AS (
    SELECT c.*, COALESCE(r.reuse_count, 0) AS reuse_count
    FROM candidates c LEFT JOIN reuse r ON r.seed = c.sap_code
    ORDER BY ${order} ${byReuse ? limit : ''}
  ), page_rows AS (
    SELECT r.*, p.rev, p.product_type, p.product_group, p.category, p.mpn, p.spec,
      p.reuse_grade, p.preferred_grade, p.lifecycle, p.has_bom, p.data_source, s.spec_normalized,
      COALESCE((SELECT jsonb_object_agg(a.param_key, jsonb_build_object(
        'raw_display_value', a.raw_display_value, 'numeric_base_value', a.numeric_base_value,
        'unit', a.unit, 'source', a.source))
        FROM rd_plm_part_params a WHERE a.sap_code = r.sap_code AND a.category_code = r.leaf), '{}'::jsonb) AS params
    FROM ranked r JOIN rd_plm_parts p USING (sap_code)
    LEFT JOIN rd_plm_part_specs s ON s.sap_code = r.sap_code
      AND s.superseded_at IS NULL AND s.cleansing_status = 'approved'
  )
  SELECT (SELECT json_agg(c) FROM (${countsSql}) c) AS counts,
    (SELECT json_agg(page_rows ORDER BY ${order}) FROM page_rows) AS rows`;
}

export async function plmPartsUnifiedQuery(db: Database, raw: unknown): Promise<PlmPartsUnifiedResponse> {
  const parsed = unifiedQuery.safeParse(raw);
  if (!parsed.success) return invalidFilter('物料查询条件无效，搜索最多支持 8 个词，每页最多 100 条');
  const input = parsed.data;
  const paramTemplates = await readTemplates(db, input.nodeKey);
  const params: unknown[] = [];
  const bind: Bind = v => '$' + params.push(v);
  const clauses = commonPredicates(input, bind);
  for (const filter of input.paramFilters) clauses.push(paramPredicate(filter, paramTemplates, bind));

  // Counts and rows share one statement snapshot. Counts retain sibling hits
  // so changing the selected node never hides the rest of the search distribution.
  const sql = `WITH RECURSIVE ${matchedSql(clauses, bind)}, ${pageSql(input, bind)}`;
  const [result] = await runPgSelect<{ counts: LeafCount[] | null; rows: PlmPartsUnifiedRow[] | null }>(db, sql, params);
  const treeCounts = aggregateCounts(result.counts ?? []);
  return {
    rows: result.rows ?? [], total: treeCounts[input.nodeKey],
    page: input.page, pageSize: input.pageSize, treeCounts, paramTemplates,
  };
}
