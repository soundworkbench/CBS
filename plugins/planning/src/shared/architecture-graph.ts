import { PARENT_KIND, type NodeKind, type ResolvedNode } from './legacy/architecture-version';
import type { CompanyArchitecture } from './panels';

export const columns: { label: string; kinds: NodeKind[] }[] = [
  { label: '客户场景 / 应用', kinds: ['industry_group', 'industry', 'application_group', 'application'] },
  { label: '整机产品', kinds: ['family', 'system'] },
  { label: '公共平台 / CBB', kinds: ['platform', 'cbb', 'tech_platform'] },
  { label: '核心技术 / 器件', kinds: ['core_tech', 'asset'] },
];

const levels = columns.flatMap(column => column.kinds);
export const nodeLevel = (node: Node) => levels.indexOf(node.kind);
const sharedKinds = new Set<NodeKind>(['industry_group', 'industry', 'application_group', 'application']);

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

  // A family-level platform assignment covers the family's systems. Build
  // those edges explicitly so traversal never needs to turn back at a parent
  // and accidentally include all siblings of an individually linked system.
  const direct = new Map([...neighbors].map(([key, items]) => [key, [...items]]));
  for (const family of nodes.values()) {
    if (family.kind !== 'family') continue;
    const links = direct.get(family.key)!;
    for (const child of links.filter(item => item.kind === 'system' && item.parent === family.id)) {
      for (const target of links) {
        if (nodeLevel(target) > nodeLevel(child)) connect(child, target);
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
