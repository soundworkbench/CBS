import { NODE_KINDS, PARENT_KIND, type NodeKind, type ResolvedNode } from './legacy/architecture-version';
import type { CompanyArchitecture } from './panels';

export type ArchitectureLayerId =
  | 'industry'
  | 'application'
  | 'product'
  | 'waist'
  | 'cbb'
  | 'tech_platform'
  | 'core_tech';

export type ArchitectureLayer = {
  id: ArchitectureLayerId;
  label: string;
  width: number;
  kinds: NodeKind[];
  waist?: boolean;
  title?: string;
};

export const CBB_LAYER_TITLE = '共用基础模块：几条产品线共用的板卡、结构件和工装';

export const COMPANY_LAYERS: ArchitectureLayer[] = [
  { id: 'industry', label: '行业', width: 100, kinds: ['industry_group', 'industry'] },
  { id: 'application', label: '应用', width: 75, kinds: ['application_group', 'application'] },
  { id: 'product', label: '产品类', width: 62.5, kinds: ['family'] },
  { id: 'waist', label: '产品线', width: 50, kinds: ['platform'], waist: true },
  { id: 'cbb', label: 'CBB', width: 76, kinds: ['cbb'], title: CBB_LAYER_TITLE },
  { id: 'tech_platform', label: '技术平台', width: 88, kinds: ['tech_platform'] },
  { id: 'core_tech', label: '核心技术', width: 100, kinds: ['core_tech'] },
];

export const LINE_LAYERS: ArchitectureLayer[] = [
  { id: 'industry', label: '行业', width: 100, kinds: ['industry_group', 'industry'] },
  { id: 'application', label: '应用', width: 80, kinds: ['application_group', 'application'] },
  { id: 'product', label: '产品类/系列', width: 68, kinds: ['family', 'system', 'asset'] },
  { id: 'waist', label: '产品平台', width: 52, kinds: ['platform'], waist: true },
  { id: 'cbb', label: 'CBB', width: 74, kinds: ['cbb'], title: CBB_LAYER_TITLE },
  { id: 'tech_platform', label: '技术平台', width: 88, kinds: ['tech_platform'] },
  { id: 'core_tech', label: '核心技术', width: 100, kinds: ['core_tech'] },
];

export const architectureLayers = (company: boolean): ArchitectureLayer[] => (company ? COMPANY_LAYERS : LINE_LAYERS);

export const REUSE_KINDS: NodeKind[] = ['platform', 'cbb', 'tech_platform'];

const levels: readonly NodeKind[] = NODE_KINDS;
export const nodeLevel = (node: Node) => levels.indexOf(node.kind);
const sharedGroupKinds = new Set<NodeKind>(['industry_group', 'application_group']);
const sharedItemKinds = new Set<NodeKind>(['industry', 'application']);
const sharedKinds = new Set<NodeKind>(['industry_group', 'industry', 'application_group', 'application']);
export const isSharedKind = (kind: NodeKind) => sharedKinds.has(kind);
const bottomSharedKinds = new Set<NodeKind>(['cbb', 'tech_platform', 'core_tech']);
export const isBottomSharedKind = (kind: NodeKind) => bottomSharedKinds.has(kind);
const productChildKinds = new Set<NodeKind>(['system', 'asset']);

const normalizeId = (id: string) => id.trim().toLocaleLowerCase();
const normalizeName = (name: string) => name.replace(/\s+/g, '').toLocaleLowerCase();

export type Node = ResolvedNode & { key: string; view: string; views: string[]; connections: string[] };

export function architectureGraph(data: CompanyArchitecture, version: 'baseline' | 'owner' | 'changes') {
  const byNormalizedId = new Map<string, string>();
  const byNormalizedName = new Map<string, string>();
  const canonicalNodeId = new Map<string, string>();
  const aliasToCanonical = new Map<string, string>();

  const entries = data.map(({ view, architecture: { baseline, owner } }) => ({
    view,
    source: (version === 'baseline' ? baseline.map((node) => ({ ...node, change: null })) : owner.nodes)
      .filter((node) => !(version === 'owner' && node.change === 'removed')),
  }));

  const registerCanonical = (view: string, node: ResolvedNode, nameScope = '') => {
    const idKey = `${node.kind}:${normalizeId(node.id)}`;
    const trimmedName = normalizeName(node.name);
    const nameKey = trimmedName ? `${node.kind}:${nameScope}${trimmedName}` : '';
    const canonical = byNormalizedId.get(idKey) ?? (nameKey ? byNormalizedName.get(nameKey) : undefined) ?? idKey;
    byNormalizedId.set(idKey, canonical);
    if (nameKey && !byNormalizedName.has(nameKey)) byNormalizedName.set(nameKey, canonical);
    if (!canonicalNodeId.has(canonical)) canonicalNodeId.set(canonical, node.id);
    aliasToCanonical.set(`${view}:${node.kind}:${node.id}`, canonical);
  };

  for (const { view, source } of entries) {
    for (const node of source) {
      if (sharedItemKinds.has(node.kind)) continue;
      if (bottomSharedKinds.has(node.kind) || sharedGroupKinds.has(node.kind)) {
        registerCanonical(view, node);
      } else {
        aliasToCanonical.set(`${view}:${node.kind}:${node.id}`, `${view}:${node.kind}:${node.id}`);
      }
    }
  }

  const resolveRef = (view: string, kind: string, id: string) => {
    const exact = aliasToCanonical.get(`${view}:${kind}:${id}`);
    if (exact) return exact;
    if (bottomSharedKinds.has(kind as NodeKind) || sharedKinds.has(kind as NodeKind)) {
      const idKey = `${kind}:${normalizeId(id)}`;
      return byNormalizedId.get(idKey) ?? idKey;
    }
    return `${view}:${kind}:${id}`;
  };

  for (const { view, source } of entries) {
    for (const node of source) {
      if (!sharedItemKinds.has(node.kind)) continue;
      const parentKind = PARENT_KIND[node.kind];
      const parentCanonical = node.parent && parentKind ? resolveRef(view, parentKind, node.parent) : '';
      registerCanonical(view, node, `${parentCanonical}:`);
    }
  }

  const nodes = new Map<string, Node>();
  for (const { view, source } of entries) {
    for (const node of source) {
      const key = resolveRef(view, node.kind, node.id);
      const previous = nodes.get(key);
      const parentKind = PARENT_KIND[node.kind];
      const parentCanonical = node.parent && parentKind ? resolveRef(view, parentKind, node.parent) : undefined;
      const remappedParent = parentCanonical ? (canonicalNodeId.get(parentCanonical) ?? node.parent) : node.parent;
      const connections = [
        ...(previous?.connections ?? []),
        ...(parentCanonical ? [parentCanonical] : []),
        ...node.platforms.map((platform) => resolveRef(view, 'platform', platform)),
        ...(node.links ?? []).map((link) => {
          const split = link.indexOf(':');
          return resolveRef(view, link.slice(0, split), link.slice(split + 1));
        }),
      ];
      const displayed = previous && (previous.change || !node.change) ? previous : node;
      const id = previous?.id ?? canonicalNodeId.get(key) ?? node.id;
      const parent = previous?.parent ?? remappedParent;
      const views = [...new Set([...(previous?.views ?? []), view])];
      nodes.set(key, { ...displayed, id, parent, view: previous?.view ?? view, views, key, connections: [...new Set(connections)] });
    }
  }

  const neighbors = new Map<string, Set<Node>>();
  const connect = (node: Node, target: Node) => {
    neighbors.get(node.key)!.add(target);
    neighbors.get(target.key)!.add(node);
  };
  for (const key of nodes.keys()) neighbors.set(key, new Set());
  for (const node of nodes.values()) {
    for (const key of node.connections) {
      const target = nodes.get(key);
      if (target && target !== node) connect(node, target);
    }
  }

  // A family-level platform assignment covers the family's systems and assets. Build
  // those edges explicitly so traversal never needs to turn back at a parent
  // and accidentally include all siblings of an individually linked system or asset.
  const direct = new Map([...neighbors].map(([key, items]) => [key, [...items]]));
  for (const family of nodes.values()) {
    if (family.kind !== 'family') continue;
    const links = direct.get(family.key)!;
    for (const child of links.filter(item => productChildKinds.has(item.kind) && item.parent === family.id)) {
      for (const target of links) {
        if (!productChildKinds.has(target.kind) && nodeLevel(target) > nodeLevel(child)) connect(child, target);
      }
    }
  }

  function trace(selected: Node) {
    const related = new Set([selected]);
    for (const direction of [-1, 1]) {
      const visited = new Set([selected]);
      for (const node of visited) {
        for (const next of neighbors.get(node.key)!) {
          if ((nodeLevel(next) - nodeLevel(node)) * direction >= 0) visited.add(next);
        }
        related.add(node);
      }
    }
    return related;
  }

  const isDirectAsset = (item: Node) =>
    item.kind === 'asset' && (direct.get(item.key)?.some(target => nodeLevel(target) > nodeLevel(item)) ?? false);

  function products(node: Node) {
    return [...trace(node)].filter(item =>
      item !== node && item.change !== 'removed' && (item.kind === 'system' || isDirectAsset(item)),
    );
  }
  return { nodes: [...nodes.values()], direct, trace, products };
}
