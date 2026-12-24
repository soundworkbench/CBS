import type { Database } from '@nocobase/database';
import { z } from 'zod';
import type { PlmBomCatalogItem, PlmBomCatalogNode, PlmBomCatalogTree } from '../../shared/plm/bom-catalog';
import { CANONICAL_PRODUCT_LINES, FAMILY_PREFIX_TO_CANONICAL_LINE } from '../../shared/product-workbench/canonical-lines';
import { sanitizeEngineeringText } from '../part-selector/projection';
import { scanZeroPiiStrict } from '../pii-guard';
import { runPgSelect } from '../sap-plm-service';
import { PlmServiceError } from './common';

const groups = [
  ['9001', '整机成品'], ['9003', 'PCBA / 模块'], ['9006', '自定义 / 定制装配件'],
  ['9004', '工装配套'], ['other', '其它正式 BOM'],
] as const;
const shortcuts = [
  ['all', '全部正式 BOM', ['9001', '9003', '9006', '9004', 'other']],
  ['drafts', '研发草稿 BOM', ['drafts']],
] as const;
const legacyAliases: Record<string, readonly string[]> = {
  finished: ['9001'],
  pcba_semi: ['9003', '9006'],
  drafts: ['drafts'],
};
const lineAliases = Object.fromEntries(CANONICAL_PRODUCT_LINES.flatMap(line =>
  line.aliases.map(alias => [alias.toUpperCase(), line.code])));
const positiveInt = z.union([z.string().trim().regex(/^[1-9]\d*$/).transform(Number), z.number()])
  .pipe(z.number().int().positive().safe());
const filters = z.object({
  groupKey: z.string().trim().max(64).optional(),
  q: z.string().trim().max(512).refine(s => !s.includes('\0'))
    .transform(s => s.split(/\s+/).filter(Boolean)).pipe(z.array(z.string()).max(8)).default(''),
  page: positiveInt.refine(n => n <= 100000).default(1),
  pageSize: positiveInt.transform(n => Math.min(100, n)).default(50),
}).strict();

interface Leaf {
  family: string;
  leaf: string;
  label: string;
  count: number;
  hits: number;
}

function buildTree(leaves: Leaf[]) {
  const treeCounts: Record<string, number> = {};
  function node(id: string, label: string, keywords: string[], members: PlmBomCatalogNode[]): PlmBomCatalogNode {
    const count = members.reduce((sum, n) => sum + n.count, 0);
    const hitCount = members.reduce((sum, n) => sum + n.hitCount, 0);
    treeCounts[id] = hitCount;
    return { id, label, keywords, count, hitCount };
  }
  const branches = groups.map(([id, label]) => {
    const children = leaves.filter(row => row.family === id).map(row => {
      const line = CANONICAL_PRODUCT_LINES.find(line => line.code === row.label);
      const title = line?.displayName ?? '未关联产品线';
      treeCounts[row.leaf] = row.hits;
      return { id: row.leaf, label: title, keywords: line ? [...line.aliases] : [title],
        count: row.count, hitCount: row.hits };
    });
    return { ...node(id, label, [id, label], children), children };
  });
  const draftChildren = leaves.filter(row => row.family === 'drafts').map(row => {
    const title = sanitizeEngineeringText(row.label) || '研发草稿';
    treeCounts[row.leaf] = row.hits;
    return { id: row.leaf, label: title, keywords: [title], count: row.count, hitCount: row.hits };
  });
  const draftBranch = node('drafts', '研发草稿 BOM', ['drafts', '研发草稿 BOM'], draftChildren);
  const allBranches = [...branches, draftBranch];
  const pinned = shortcuts.map(([key, label, ids]) => {
    // Sidebar IDs must be unique even when the shortcut selects the drafts branch.
    const id = key === 'drafts' ? 'shortcut:drafts' : key;
    return { key, ...node(id, label, [...ids], allBranches.filter(branch => ids.some(v => v === branch.id))) };
  });
  // Keep legacy alias counts for backwards-compatible deep links & API callers.
  treeCounts.finished = treeCounts['9001'] ?? 0;
  treeCounts.pcba_semi = (treeCounts['9003'] ?? 0) + (treeCounts['9006'] ?? 0);
  return { treeCounts, shortcuts: pinned, groups: branches };
}

export async function plmBomCatalogTree(db: Database, raw: unknown = {}): Promise<PlmBomCatalogTree> {
  const parsed = filters.safeParse(raw);
  if (!parsed.success) throw new PlmServiceError('INVALID_FILTER', 400, 'BOM 查询参数无效，搜索最多支持 8 个词');
  const { q, page, pageSize, groupKey } = parsed.data;
  const key = groupKey || (q.length ? null : 'all');
  const normalizedKey = key === 'shortcut:drafts' ? 'drafts' : key;
  const shortcut = shortcuts.find(([id]) => id === normalizedKey);
  const legacyFamilies = normalizedKey && Object.hasOwn(legacyAliases, normalizedKey)
    ? legacyAliases[normalizedKey]
    : undefined;
  const params: unknown[] = [JSON.stringify(lineAliases), JSON.stringify(FAMILY_PREFIX_TO_CANONICAL_LINE)];
  const bind = (value: unknown) => '$' + params.push(value);
  let selection = 'TRUE';
  if (shortcut) selection = 'family = ANY(' + bind(shortcut[2]) + '::text[])';
  else if (legacyFamilies) selection = 'family = ANY(' + bind(legacyFamilies) + '::text[])';
  else if (key && groups.some(([id]) => id === key)) selection = 'family = ' + bind(key);
  else if (key && /^(?:line:(?:900[1346]|other):(?:L[1-5]|unknown)|draft:[1-9]\d*)$/.test(key)) {
    selection = 'leaf = ' + bind(key);
  } else if (key) {
    throw new PlmServiceError('INVALID_GROUP', 400, 'BOM 目录节点无效');
  }
  const hit = q.map(word => {
    const term = bind('%' + word.replace(/[\\%_]/g, '\\$&') + '%');
    return `(code ILIKE ${term} OR name ILIKE ${term} OR plant ILIKE ${term} OR rev ILIKE ${term}
      OR version_status ILIKE ${term} OR bom_key ILIKE ${term})`;
  }).join(' AND ') || 'TRUE';

  // Keep counts and page on one snapshot. Only recognize canonical aliases
  // and family prefixes since the header has no dedicated product line field.
  const order = 'draft_id NULLS FIRST, code, plant, rev, bom_key';
  const sql = `WITH headers AS (
    SELECT h.bom_key, h.material AS code, COALESCE(NULLIF(h.material_name, ''), p.name, h.material) AS name,
      UPPER(COALESCE(NULLIF(TRIM(h.product_type), ''), TRIM(p.product_type))) AS kind,
      h.plant, COALESCE(NULLIF(h.bom_no, ''), '01') AS rev, h.bom_version_status AS version_status,
      COALESCE(h.item_count, 0) AS lines,
      COALESCE($1::jsonb ->> UPPER(TRIM(p.product_group)),
        $2::jsonb ->> SPLIT_PART(UPPER(TRIM(p.product_group)), '-', 1),
        $2::jsonb ->> SPLIT_PART(UPPER(TRIM(h.material_name)), '-', 1), 'unknown') AS line
    FROM rd_plm_bom_headers h LEFT JOIN rd_plm_parts p ON p.sap_code = h.material
    WHERE COALESCE(h.data_source, 'sap_live') = 'sap_live'
  ), parents AS (
    SELECT bom_key, code, name, kind, plant, rev, version_status, lines, NULL::bigint AS draft_id,
      CASE WHEN kind IN ('9001','9003','9006','9004') THEN kind ELSE 'other' END AS family, line AS label
    FROM headers
    UNION ALL
    SELECT draft_code, COALESCE(NULLIF(planning_model_code, ''), draft_code), product_name, NULL, NULL,
      version, status, NULL, id, 'drafts', draft_code || ' · ' || product_name
    FROM rd_plm_draft_boms
  ), catalog AS (
    SELECT parents.*, CASE WHEN draft_id IS NULL THEN 'line:' || family || ':' || label
      ELSE 'draft:' || draft_id END AS leaf, (${hit}) AS hit FROM parents
  ), counts AS (
    SELECT family, leaf, label, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE hit)::int AS hits
    FROM catalog GROUP BY family, leaf, label
  ), page_rows AS (
    SELECT * FROM catalog WHERE hit AND ${selection} ORDER BY ${order}
    LIMIT ${bind(pageSize)} OFFSET ${bind((page - 1) * pageSize)}
  ), draft_lines AS (
    SELECT draft_bom_id, COUNT(*)::int AS total FROM rd_plm_draft_bom_rows
    WHERE draft_bom_id IN (SELECT draft_id FROM page_rows WHERE draft_id IS NOT NULL)
    GROUP BY draft_bom_id
  ), items AS (
    SELECT bom_key AS "bomKey", bom_key AS "productId", name AS "productName",
      CASE WHEN draft_id IS NULL THEN code END AS "sapCode", kind AS "productType", plant, rev AS "baseRev",
      COALESCE(lines, total, 0) AS "lineCount", CASE WHEN draft_id IS NULL THEN 'sap_live' ELSE 'draft' END AS "dataSource",
      draft_id IS NOT NULL AS "isDraft", draft_id AS "draftBomId",
      CASE WHEN draft_id IS NOT NULL THEN version_status END AS "draftStatus"
    FROM page_rows LEFT JOIN draft_lines ON draft_bom_id = draft_id ORDER BY ${order}
  )
  SELECT (SELECT json_agg(counts ORDER BY leaf) FROM counts) AS counts,
         (SELECT json_agg(items) FROM items) AS items`;
  const [result] = await runPgSelect<{ counts: Leaf[] | null; items: PlmBomCatalogItem[] | null }>(db, sql, params);
  const tree = buildTree(result.counts ?? []);
  const total = key ? tree.treeCounts[key] ?? 0 : tree.treeCounts.all + tree.treeCounts.drafts;
  const items = (result.items ?? []).map(item => ({
    ...item,
    productName: sanitizeEngineeringText(item.productName) || item.sapCode || '未命名 BOM',
    baseRev: sanitizeEngineeringText(item.baseRev),
  }));
  const response = { ...tree, items, total, page, pageSize };
  if (scanZeroPiiStrict(response).length) throw new PlmServiceError('BOM_CATALOG_PRIVATE', 500, 'BOM 目录数据校验失败');
  return response;
}
