import type { CatalogNode } from '../../shared/plm/parts-catalog';
import type { CategoryRegistry } from './category-registry';
import { PlmServiceError } from './common';

const shortcuts = [
  { key: 'all', label: '全部' },
  { key: 'preferred_cbb', label: '优选/CBB' },
  { key: 'unclassified', label: '待清洗/未归类' },
];

export type Bind = (value: unknown) => string;
export const productTypeSql = "UPPER(TRIM(COALESCE(product_type, '')))";
const purchased = ['9005', '9007', '9008', '9009', '9010'];

export function catalogLeafSql(registry: CategoryRegistry, bind: Bind) {
  const nodes = [...registry.nodes.values()];
  const branches = nodes.filter(n => n.node_kind === 'sap_group' && n.sap_product_types_json.length).map(g => {
    const fallback = nodes.find(n => n.parent_code === g.code && n.node_kind === 'fallback_unclassified');
    return `WHEN ${productTypeSql} = ANY(${bind(g.sap_product_types_json)}::text[]) THEN ${bind(fallback?.code ?? g.code)}::text`;
  });
  const family = branches.length ? `CASE ${branches.join(' ')} ELSE 'other' END` : "'other'";
  return `COALESCE(CASE WHEN ${productTypeSql} = ANY(${bind(purchased)}::text[]) THEN (
    SELECT a.category_code FROM rd_plm_part_params a
    WHERE a.sap_code = rd_plm_parts.sap_code AND a.category_code = ANY(${bind([...registry.leaves.keys()])}::text[])
    GROUP BY a.category_code ORDER BY COUNT(*) DESC, a.category_code COLLATE "C" LIMIT 1
  ) END, ${family})`;
}

export function unclassifiedLeaves(registry: CategoryRegistry) {
  return [...registry.nodes.values()].filter(n => n.node_kind === 'fallback_unclassified' || n.code === 'other')
    .map(n => n.code);
}

export function nodePredicate(registry: CategoryRegistry, key: string, bind: Bind) {
  if (key === 'all') return 'TRUE';
  if (key === 'preferred_cbb') return 'preferred';
  if (key === 'unclassified') return 'unclassified';
  if (!registry.nodes.has(key)) throw new PlmServiceError('INVALID_NODE', 400, '物料目录节点无效');
  // Include direct SAP defaults, even when an administrator adds children later.
  const keys = new Set([key]);
  for (const n of registry.nodes.values()) if (n.parent_code && keys.has(n.parent_code)) keys.add(n.code);
  return `leaf = ANY(${bind([...keys])}::text[])`;
}

export interface LeafCount {
  leaf: string;
  total: number;
  preferred: number;
  unclassified: number;
}

export function aggregateCounts(registry: CategoryRegistry, rows: LeafCount[]) {
  const counts: Record<string, number> = { all: 0, preferred_cbb: 0, unclassified: 0 };
  for (const key of registry.nodes.keys()) counts[key] = 0;
  for (const row of rows) {
    counts[row.leaf] += row.total;
    counts.all += row.total;
    counts.preferred_cbb += row.preferred;
    counts.unclassified += row.unclassified;
  }
  for (const n of [...registry.nodes.values()].reverse()) {
    if (n.parent_code) counts[n.parent_code] += counts[n.code];
  }
  return counts;
}

export function catalogTree(registry: CategoryRegistry, treeCounts: Record<string, number>) {
  const nodes = [...registry.nodes.values()];
  function children(key: string): CatalogNode[] {
    return nodes.filter(n => n.parent_code === key).map(n => ({
      key: n.code, label: n.name, count: treeCounts[n.code] ?? 0,
      ...(n.node_kind === 'leaf_category' ? { categoryCode: n.code } : {}),
      ...(n.node_kind === 'subgroup' ? { children: children(n.code) } : {}),
    }));
  }
  return {
    shortcuts: shortcuts.map(s => ({ ...s, count: treeCounts[s.key] ?? 0 })),
    groups: nodes.filter(n => n.node_kind === 'sap_group').map(n => ({
      key: n.code, label: n.name, count: treeCounts[n.code] ?? 0,
      productTypes: [...n.sap_product_types_json], children: children(n.code),
    })),
    treeCounts,
  };
}
