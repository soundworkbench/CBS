import type { PlanningReferences } from '../ontology';
import { architectureGraph, type Node } from '../../shared/architecture-graph';
import { companyArchitecture } from './products';
import type { CompanyArchitecture, MarketDetail, MarketGrid, TechTree } from '../../shared/panels';
import type { Query } from '../database';
import { WorkbenchError } from './errors';
import legacyTechTree from './default-tech-tree.json';

async function compatibilityAsset<T>(query: Query, key: string) {
  const [asset] = await query<{ projection: T }>(
    "SELECT projection FROM planning.plan_assets WHERE kind = 'compatibility' AND legacy_key = $1", [key],
  );
  return asset?.projection ?? null;
}

export async function marketCells<T = MarketGrid>(query: Query, level: 1 | 2) {
  const [asset] = await query<{ projection: T }>(
    "SELECT projection - 'details' AS projection FROM planning.plan_assets WHERE kind = 'compatibility' AND legacy_key = $1",
    [`market-cells-${level}`],
  );
  return asset?.projection ?? null;
}

function marketAssetCell(query: Query, level: 1 | 2, cell: string) {
  return query<{ detail: MarketDetail }>(`SELECT row.value || coalesce(a.projection->'details'->$2, '{}'::jsonb) AS detail
    FROM planning.plan_assets a CROSS JOIN LATERAL jsonb_array_elements(a.projection->'rows') AS row(value)
    WHERE a.kind = 'compatibility' AND a.legacy_key = $1 AND row.value->>'cell_key' = $2`, [`market-cells-${level}`, cell]);
}

export async function marketDetail(query: Query, level: 1 | 2, cell: string): Promise<MarketDetail> {
  const [row] = await marketAssetCell(query, level, cell);
  if (!row) throw new WorkbenchError(404, '市场格不存在');
  const detail = row.detail;
  if (level === 2 && detail.parent_cell_key) {
    const [parent] = await marketAssetCell(query, 1, detail.parent_cell_key);
    return { ...detail, parentCompetitors: parent?.detail.competitors };
  }
  return detail;
}

export function withProductCounts(tree: TechTree, architecture: CompanyArchitecture): TechTree {
  const graph = architectureGraph(architecture, 'baseline');
  const byTechnology = new Map<string, Set<Node>>();
  function link(id: string, products: Node[]) {
    const set = byTechnology.get(id) ?? new Set<Node>();
    products.forEach(product => set.add(product));
    byTechnology.set(id, set);
  }
  // The historical projection records platform membership by technology name.
  // Only resolve unambiguous names. A missing mapping is not a measured zero.
  const ids = new Map<string, string | null>();
  for (const domain of tree.domains) {
    for (const tech of domain.technologies) ids.set(tech.name, ids.has(tech.name) ? null : tech.id);
  }
  for (const node of graph.nodes) {
    if (node.kind === 'core_tech') link(node.id, graph.products(node));
    if (node.kind !== 'tech_platform') continue;
    const platform = tree.platforms.find(item => item.id === node.id);
    if (!platform) continue;
    const products = graph.products(node);
    for (const name of platform.technologies) {
      const id = ids.get(name);
      if (id) link(id, products);
    }
  }
  function aggregate(sets: (Set<Node> | undefined)[]) {
    const known = sets.filter((set): set is Set<Node> => !!set);
    return known.length ? new Set(known.flatMap(set => [...set])) : undefined;
  }
  return { ...tree, domains: tree.domains.map(domain => {
    const groups = domain.technologies.map(tech => aggregate([
      byTechnology.get(tech.id), ...tech.subtechnologies.map(child => byTechnology.get(child.id)),
    ]));
    return { ...domain, productCount: aggregate(groups)?.size ?? domain.productCount,
      technologies: domain.technologies.map((tech, index) => ({
        ...tech, productCount: groups[index]?.size ?? tech.productCount,
        subtechnologies: tech.subtechnologies.map(child => ({
          ...child, productCount: byTechnology.get(child.id)?.size ?? child.productCount,
        })),
      })),
    };
  }) };
}

export async function techTree(query: Query, references?: PlanningReferences) {
  const current = await references?.techTree?.();
  if (current) return current.tree;
  const tree = await compatibilityAsset<TechTree>(query, 'tech-tree') ?? legacyTechTree as TechTree;
  return tree.domains.length ? withProductCounts(tree, await companyArchitecture(query)) : tree;
}
