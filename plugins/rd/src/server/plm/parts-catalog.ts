import { PARAM_CATEGORY_CATALOG } from '../parametric-lib/catalog-seed';
import { PlmServiceError } from './common';

const shortcuts = [
  { key: 'all', label: '全部' },
  { key: 'preferred_cbb', label: '优选/CBB' },
  { key: 'unclassified', label: '待清洗/未归类' },
];

function categories(mechanical: boolean) {
  return PARAM_CATEGORY_CATALOG.filter(c => (c.parent_group === 'mechanical') === mechanical)
    .map(c => ({ key: c.category_code, label: c.category_name, categoryCode: c.category_code }));
}

const groups = [
  { key: 'electronics', label: '电子元器件', types: ['9005'], categories: categories(false),
    fallback: { key: 'electronics_other', label: '待归类电子件' } },
  { key: 'mechanical', label: '五金结构与机械', types: ['9007', '9009', '9010'], categories: categories(true),
    fallback: { key: 'mechanical_other', label: '待归类机械件' } },
  { key: 'packaging', label: '标签包材与辅料', types: ['9008'] },
  { key: 'in_house', label: '自产整机与半成品', types: ['9001', '9003', '9004', 'FERT'] },
  { key: 'custom', label: '定制成品与测试设备', types: ['9006'] },
  { key: 'services', label: '软件服务与其他', types: ['9002', '9011', '9012', 'SERV'] },
  { key: 'other', label: '其他待归类', types: [] },
].map(group => ({
  ...group, children: group.fallback ? [...group.categories, group.fallback] : [],
}));

export type Bind = (value: unknown) => string;
export const productTypeSql = "UPPER(TRIM(COALESCE(product_type, '')))";

// Each SAP row has exactly one leaf. Mixed historical parameter sets vote only
// within the SAP family, with a deterministic category-code tie break.
export function catalogLeafSql(bind: Bind) {
  const branches = groups.filter(g => g.types.length).map(g => {
    const test = `${productTypeSql} = ANY(${bind(g.types)}::text[])`;
    if (!g.fallback) return `WHEN ${test} THEN '${g.key}'`;
    const codes = bind(g.categories.map(c => c.key));
    return `WHEN ${test} THEN COALESCE((
      SELECT a.category_code FROM rd_plm_part_params a
      WHERE a.sap_code = rd_plm_parts.sap_code AND a.category_code = ANY(${codes}::text[])
      GROUP BY a.category_code ORDER BY COUNT(*) DESC, a.category_code LIMIT 1
    ), '${g.fallback.key}')`;
  });
  return `CASE ${branches.join('\n')} ELSE 'other' END`;
}

export const unclassifiedLeaves = groups.flatMap(g => g.fallback ? [g.fallback.key] : !g.types.length ? [g.key] : []);

export function nodePredicate(key: string, bind: Bind) {
  if (key === 'all') return 'TRUE';
  if (key === 'preferred_cbb') return 'preferred';
  if (key === 'unclassified') return 'unclassified';
  const group = groups.find(g => g.key === key);
  if (group?.children.length) return `leaf = ANY(${bind(group.children.map(c => c.key))}::text[])`;
  if (group || groups.some(g => g.children.some(c => c.key === key))) return `leaf = ${bind(key)}`;
  throw new PlmServiceError('INVALID_NODE', 400, '物料目录节点无效');
}

export interface LeafCount {
  leaf: string;
  total: number;
  preferred: number;
  unclassified: number;
}

export function aggregateCounts(rows: LeafCount[]) {
  const counts: Record<string, number> = { all: 0, preferred_cbb: 0, unclassified: 0 };
  for (const row of rows) {
    counts[row.leaf] = row.total;
    counts.all += row.total;
    counts.preferred_cbb += row.preferred;
    counts.unclassified += row.unclassified;
  }
  for (const g of groups) {
    counts[g.key] ??= 0;
    for (const c of g.children) {
      counts[c.key] ??= 0;
      counts[g.key] += counts[c.key];
    }
  }
  return counts;
}

export function catalogTree(treeCounts: Record<string, number>) {
  const counted = <T extends { key: string }>(node: T) => ({ ...node, count: treeCounts[node.key] });
  return {
    shortcuts: shortcuts.map(counted),
    groups: groups.map(({ key, label, types, children }) =>
      counted({ key, label, productTypes: [...types], children: children.map(counted) })),
    treeCounts,
  };
}
