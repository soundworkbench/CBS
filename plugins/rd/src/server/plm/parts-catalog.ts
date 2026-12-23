import type { CatalogNode } from '../../shared/plm/parts-catalog';
import { PARAM_CATEGORY_CATALOG } from '../parametric-lib/catalog-seed';
import { PlmServiceError } from './common';

interface CatalogNodeDef {
  key: string;
  label: string;
  categoryCode?: string;
  unclassified?: true;
  children?: CatalogNodeDef[];
}

interface CatalogGroupDef extends CatalogNodeDef {
  types: string[];
  fallbackLeaf?: string;
  children: CatalogNodeDef[];
}

const shortcuts = [
  { key: 'all', label: '全部' },
  { key: 'preferred_cbb', label: '优选/CBB' },
  { key: 'unclassified', label: '待清洗/未归类' },
];

const ELECTRONICS_SUBGROUPS = [
  { key: 'electronics_passive', label: '被动元件', parentGroup: 'passive' },
  { key: 'electronics_semiconductor', label: '半导体与集成电路', parentGroup: 'semiconductor' },
  { key: 'electronics_measurement_sensor', label: '声学与测量传感', parentGroup: 'measurement_sensor' },
  { key: 'electronics_interconnect_power', label: '连接与电源/显示', parentGroup: 'interconnect_power' },
] as const;

function categoriesByGroup(parentGroup: string): CatalogNodeDef[] {
  return PARAM_CATEGORY_CATALOG.filter(c => c.parent_group === parentGroup)
    .map(c => ({ key: c.category_code, label: c.category_name, categoryCode: c.category_code }));
}

const groups: CatalogGroupDef[] = [
  {
    key: 'electronics',
    label: '电子元器件',
    types: ['9005'],
    fallbackLeaf: 'electronics_other',
    children: [
      ...ELECTRONICS_SUBGROUPS.map(sub => ({
        key: sub.key,
        label: sub.label,
        children: categoriesByGroup(sub.parentGroup),
      })),
      { key: 'electronics_other', label: '待归类电子件', unclassified: true },
    ],
  },
  {
    key: 'mechanical',
    label: '五金结构与机械',
    types: ['9007', '9009', '9010'],
    fallbackLeaf: 'mechanical_other',
    children: [
      ...categoriesByGroup('mechanical'),
      { key: 'mechanical_other', label: '待归类机械件', unclassified: true },
    ],
  },
  { key: 'packaging', label: '标签包材与辅料', types: ['9008'], fallbackLeaf: 'packaging', children: [] },
  { key: 'in_house', label: '自产整机与半成品', types: ['9001', '9003', '9004', 'FERT'], children: [] },
  { key: 'custom', label: '定制成品与测试设备', types: ['9006'], children: [] },
  { key: 'services', label: '软件服务与其他', types: ['9002', '9011', '9012', 'SERV'], children: [] },
  { key: 'other', label: '其他待归类', types: [], unclassified: true, children: [] },
];

function collectLeaves(node: CatalogNodeDef): CatalogNodeDef[] {
  if (!node.children?.length) return [node];
  return node.children.flatMap(collectLeaves);
}

function findNode(nodes: readonly CatalogNodeDef[], key: string): CatalogNodeDef | undefined {
  for (const node of nodes) {
    if (node.key === key) return node;
    if (node.children?.length) {
      const hit = findNode(node.children, key);
      if (hit) return hit;
    }
  }
  return undefined;
}

export type Bind = (value: unknown) => string;
export const productTypeSql = "UPPER(TRIM(COALESCE(product_type, '')))";
const ALL_CATEGORY_CODES = PARAM_CATEGORY_CATALOG.map(c => c.category_code);

// Each SAP row has exactly one leaf. Procurement families (9005/9007/9008/9009/9010)
// resolve first to the highest-voted registered engineering category across all 21
// categories (tie-broken by category_code), then fall back to their SAP default leaf.
// In-house, custom, and service types remain strictly bound to their SAP groups.
export function catalogLeafSql(bind: Bind) {
  const allCodes = bind(ALL_CATEGORY_CODES);
  const branches = groups.filter(g => g.types.length).map(g => {
    const test = `${productTypeSql} = ANY(${bind(g.types)}::text[])`;
    if (!g.fallbackLeaf) return `WHEN ${test} THEN '${g.key}'`;
    return `WHEN ${test} THEN COALESCE((
      SELECT a.category_code FROM rd_plm_part_params a
      WHERE a.sap_code = rd_plm_parts.sap_code AND a.category_code = ANY(${allCodes}::text[])
      GROUP BY a.category_code ORDER BY COUNT(*) DESC, a.category_code LIMIT 1
    ), '${g.fallbackLeaf}')`;
  });
  return `CASE ${branches.join('\n')} ELSE 'other' END`;
}

export const unclassifiedLeaves = groups.flatMap(g =>
  collectLeaves(g).filter(leaf => leaf.unclassified).map(leaf => leaf.key),
);

export function nodePredicate(key: string, bind: Bind) {
  if (key === 'all') return 'TRUE';
  if (key === 'preferred_cbb') return 'preferred';
  if (key === 'unclassified') return 'unclassified';
  const node = findNode(groups, key);
  if (!node) throw new PlmServiceError('INVALID_NODE', 400, '物料目录节点无效');
  if (node.children?.length) {
    return `leaf = ANY(${bind(collectLeaves(node).map(leaf => leaf.key))}::text[])`;
  }
  return `leaf = ${bind(key)}`;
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
  const rollup = (node: CatalogNodeDef): number => {
    if (!node.children?.length) {
      counts[node.key] ??= 0;
      return counts[node.key];
    }
    let sum = 0;
    for (const child of node.children) {
      sum += rollup(child);
    }
    counts[node.key] = sum;
    return sum;
  };
  for (const g of groups) {
    rollup(g);
  }
  return counts;
}

function mapCatalogNode(node: CatalogNodeDef, treeCounts: Record<string, number>): CatalogNode {
  const mapped: CatalogNode = {
    key: node.key,
    label: node.label,
    count: treeCounts[node.key] ?? 0,
    ...(node.categoryCode ? { categoryCode: node.categoryCode } : {}),
  };
  if (node.children?.length) {
    mapped.children = node.children.map(child => mapCatalogNode(child, treeCounts));
  }
  return mapped;
}

export function catalogTree(treeCounts: Record<string, number>) {
  return {
    shortcuts: shortcuts.map(s => ({ ...s, count: treeCounts[s.key] ?? 0 })),
    groups: groups.map(({ key, label, types, children }) => ({
      key,
      label,
      count: treeCounts[key] ?? 0,
      productTypes: [...types],
      children: children.map(child => mapCatalogNode(child, treeCounts)),
    })),
    treeCounts,
  };
}
