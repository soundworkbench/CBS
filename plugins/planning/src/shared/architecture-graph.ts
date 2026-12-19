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
  { id: 'product', label: '产品类', width: 62.5, kinds: ['family', 'system', 'asset'] },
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
const sharedKinds = new Set<NodeKind>(['industry_group', 'industry', 'application_group', 'application']);
export const isSharedKind = (kind: NodeKind) => sharedKinds.has(kind);
const productChildKinds = new Set<NodeKind>(['system', 'asset']);

export type Node = ResolvedNode & { key: string; view: string; connections: string[] };

export function architectureGraph(data: CompanyArchitecture, version: 'baseline' | 'owner' | 'changes') {
  const nodes = new Map<string, Node>();
  for (const { view, architecture: { baseline, owner } } of data) {
    const source: ResolvedNode[] = version === 'baseline' ? baseline.map((node) => ({ ...node, change: null })) : owner.nodes;
    const scoped = (kind: string, id: string) => (sharedKinds.has(kind as NodeKind) ? '' : view + ':') + kind + ':' + id;
    for (const node of source) {
      if (version === 'owner' && node.change === 'removed') continue;
      const key = scoped(node.kind, node.id);
      const previous = nodes.get(key);
      const parentKind = PARENT_KIND[node.kind];
      const connections = [
        ...(previous?.connections ?? []),
        ...(node.parent && parentKind ? [scoped(parentKind, node.parent)] : []),
        ...node.platforms.map((platform) => scoped('platform', platform)),
        ...(node.links ?? []).map((link) => {
          const split = link.indexOf(':');
          return scoped(link.slice(0, split), link.slice(split + 1));
        }),
      ];
      const displayed = previous && (previous.change || !node.change) ? previous : node;
      nodes.set(key, { ...displayed, view, key, connections: [...new Set(connections)] });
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

  function products(node: Node) {
    return [...trace(node)].filter(item => item.kind === 'system' && item.change !== 'removed');
  }
  return { nodes: [...nodes.values()], direct, trace, products };
}
