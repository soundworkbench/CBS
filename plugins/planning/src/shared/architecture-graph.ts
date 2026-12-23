import { ARCHITECTURE_VIEWS, NODE_KINDS, PARENT_KIND, type NodeKind, type ResolvedNode } from './legacy/architecture-version';
import type { CompanyArchitecture, TechTree } from './panels';

export const ARCHITECTURE_VIEW_ORDER = new Map<string, number>(
  ARCHITECTURE_VIEWS.map(({ view }, index) => [view, index]),
);

export const compareArchitectureViews = (a: string, b: string, order = ARCHITECTURE_VIEW_ORDER) =>
  (order.get(a) ?? Number.MAX_SAFE_INTEGER) - (order.get(b) ?? Number.MAX_SAFE_INTEGER);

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
const kindLevel = (kind: NodeKind) => levels.indexOf(kind);

const isCompanyFilteredNode = (node: ResolvedNode) =>
  (sharedKinds.has(node.kind) && normalizeId(node.id).startsWith('new-')) ||
  (node.kind === 'cbb' && normalizeId(node.id).startsWith('cbb-sap-'));

export type Node = ResolvedNode & {
  key: string;
  view: string;
  views: string[];
  connections: string[];
  domainId?: string;
  domainName?: string;
};

export type ArchitectureGraphOptions = {
  company?: boolean;
  techTree?: TechTree | null;
  viewOrder?: Map<string, number>;
};

function filterAndBridgeCompanySource(rawSource: ResolvedNode[]): ResolvedNode[] {
  const localKey = (kind: string, id: string) => `${kind}:${id}`;
  const byKey = new Map<string, ResolvedNode>();
  const dropped = new Set<string>();
  for (const node of rawSource) {
    const key = localKey(node.kind, node.id);
    byKey.set(key, node);
    if (isCompanyFilteredNode(node)) dropped.add(key);
  }
  if (!dropped.size) return rawSource;

  const adj = new Map<string, Set<string>>();
  const linkKeys = (a: string, b: string) => {
    if (a === b || !byKey.has(a) || !byKey.has(b)) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };

  for (const node of rawSource) {
    const from = localKey(node.kind, node.id);
    const parentKind = PARENT_KIND[node.kind];
    if (node.parent && parentKind) linkKeys(from, localKey(parentKind, node.parent));
    for (const platform of node.platforms) linkKeys(from, localKey('platform', platform));
    for (const ref of node.links ?? []) linkKeys(from, ref);
  }

  const kept: ResolvedNode[] = [];
  for (const node of rawSource) {
    const start = localKey(node.kind, node.id);
    if (dropped.has(start)) continue;
    const directNeighbors = adj.get(start);
    const bridged = new Set<string>();
    if (directNeighbors) {
      for (const direction of [-1, 1]) {
        const queue: string[] = [];
        const seen = new Set<string>([start]);
        for (const next of directNeighbors) {
          if (!dropped.has(next)) continue;
          const nextNode = byKey.get(next);
          if (nextNode && (kindLevel(nextNode.kind) - kindLevel(node.kind)) * direction >= 0) {
            seen.add(next);
            queue.push(next);
          }
        }
        for (let i = 0; i < queue.length; i++) {
          const curKey = queue[i];
          const curNode = byKey.get(curKey)!;
          for (const next of adj.get(curKey) ?? []) {
            if (seen.has(next)) continue;
            const nextNode = byKey.get(next);
            if (!nextNode) continue;
            if ((kindLevel(nextNode.kind) - kindLevel(curNode.kind)) * direction < 0) continue;
            seen.add(next);
            if (dropped.has(next)) {
              queue.push(next);
            } else {
              bridged.add(next);
            }
          }
        }
      }
    }
    const parentKind = PARENT_KIND[node.kind];
    const parentDropped = Boolean(node.parent && parentKind && dropped.has(localKey(parentKind, node.parent)));
    const filteredLinks = (node.links ?? []).filter(ref => !dropped.has(ref));
    const mergedLinks = bridged.size ? [...new Set([...filteredLinks, ...bridged])] : filteredLinks;
    kept.push({
      ...node,
      parent: parentDropped ? null : node.parent,
      ...(mergedLinks.length ? { links: mergedLinks } : { links: undefined }),
    });
  }
  return kept;
}

export function architectureGraph(
  data: CompanyArchitecture,
  version: 'baseline' | 'owner' | 'changes',
  options: ArchitectureGraphOptions = {},
) {
  const { company = false, techTree } = options;
  const compareViews = (a: string, b: string) => compareArchitectureViews(a, b, options.viewOrder);
  const orderedData = company ? [...data].sort((a, b) => compareViews(a.view, b.view)) : data;

  const byNormalizedId = new Map<string, string>();
  const byNormalizedName = new Map<string, string>();
  const canonicalNodeId = new Map<string, string>();
  const aliasToCanonical = new Map<string, string>();
  const nameVotes = new Map<string, Map<string, { count: number; display: string }>>();

  const entries = orderedData.map(({ view, architecture: { baseline, owner } }) => {
    const raw = (version === 'baseline' ? baseline.map((node) => ({ ...node, change: null })) : owner.nodes)
      .filter((node) => !(version === 'owner' && node.change === 'removed'));
    return {
      view,
      source: company ? filterAndBridgeCompanySource(raw) : raw,
    };
  });

  const recordNameVote = (canonical: string, name: string) => {
    const display = name.trim();
    const norm = normalizeName(display);
    if (!norm) return;
    let votes = nameVotes.get(canonical);
    if (!votes) {
      votes = new Map();
      nameVotes.set(canonical, votes);
    }
    const current = votes.get(norm);
    if (current) current.count += 1;
    else votes.set(norm, { count: 1, display });
  };

  const majorityName = (canonical: string, fallback: string) => {
    const votes = nameVotes.get(canonical);
    if (!votes || !votes.size) return fallback;
    let bestDisplay = fallback;
    let bestCount = -1;
    for (const { count, display } of votes.values()) {
      if (count > bestCount) {
        bestCount = count;
        bestDisplay = display;
      }
    }
    return bestDisplay;
  };

  const registerCanonical = (view: string, node: ResolvedNode, nameScope = '') => {
    const idKey = `${node.kind}:${normalizeId(node.id)}`;
    const trimmedName = normalizeName(node.name);
    const nameKey = trimmedName ? `${node.kind}:${nameScope}${trimmedName}` : '';
    const canonical = byNormalizedId.get(idKey) ?? (nameKey ? byNormalizedName.get(nameKey) : undefined) ?? idKey;
    byNormalizedId.set(idKey, canonical);
    if (nameKey && !byNormalizedName.has(nameKey)) byNormalizedName.set(nameKey, canonical);
    if (!canonicalNodeId.has(canonical)) canonicalNodeId.set(canonical, node.id);
    aliasToCanonical.set(`${view}:${node.kind}:${node.id}`, canonical);
    if (sharedKinds.has(node.kind)) recordNameVote(canonical, node.name);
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

  const resolveEffectiveParent = (node: ResolvedNode, parentKind: NodeKind | undefined): string | null => {
    if (!company || !sharedItemKinds.has(node.kind) || !parentKind) return node.parent;
    const trimmedParent = node.parent?.trim() || null;
    if (trimmedParent && !normalizeId(trimmedParent).startsWith('new-')) return trimmedParent;
    const dot = node.id.indexOf('.');
    if (dot > 0) {
      const prefix = node.id.slice(0, dot).trim();
      const parentCanonical = prefix ? byNormalizedId.get(`${parentKind}:${normalizeId(prefix)}`) : undefined;
      if (parentCanonical) return canonicalNodeId.get(parentCanonical) ?? prefix;
    }
    return null;
  };

  for (const { view, source } of entries) {
    for (const node of source) {
      if (!sharedItemKinds.has(node.kind)) continue;
      const parentKind = PARENT_KIND[node.kind];
      const effectiveParent = resolveEffectiveParent(node, parentKind);
      const parentCanonical = effectiveParent && parentKind ? resolveRef(view, parentKind, effectiveParent) : '';
      registerCanonical(view, node, `${parentCanonical}:`);
    }
  }

  const nodes = new Map<string, Node>();
  for (const { view, source } of entries) {
    for (const node of source) {
      const key = resolveRef(view, node.kind, node.id);
      const previous = nodes.get(key);
      const parentKind = PARENT_KIND[node.kind];
      const effectiveParent = resolveEffectiveParent(node, parentKind);
      const parentCanonical = effectiveParent && parentKind ? resolveRef(view, parentKind, effectiveParent) : undefined;
      const remappedParent = parentCanonical ? (canonicalNodeId.get(parentCanonical) ?? effectiveParent) : effectiveParent;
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
      const name = sharedKinds.has(node.kind) ? majorityName(key, displayed.name) : displayed.name;
      const parent = previous?.parent ?? remappedParent;
      const views = [...new Set([...(previous?.views ?? []), view])];
      nodes.set(key, {
        ...displayed, id, name, parent, view: previous?.view ?? view, views, key,
        connections: [...new Set(connections)],
      });
    }
  }

  const neighbors = new Map<string, Set<Node>>();
  const connect = (node: Node, target: Node) => {
    if (node === target) return;
    if (!neighbors.has(node.key)) neighbors.set(node.key, new Set());
    if (!neighbors.has(target.key)) neighbors.set(target.key, new Set());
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
  // Keep `direct` strictly on explicit (non-expanded) edges so `isDirectAsset` never
  // confuses inherited family-level links with direct asset-to-platform links.
  const direct = new Map([...neighbors].map(([key, items]) => [key, new Set(items)]));
  const connectDirect = (node: Node, target: Node) => {
    connect(node, target);
    if (!direct.has(node.key)) direct.set(node.key, new Set());
    if (!direct.has(target.key)) direct.set(target.key, new Set());
    direct.get(node.key)!.add(target);
    direct.get(target.key)!.add(node);
  };
  for (const family of nodes.values()) {
    if (family.kind !== 'family') continue;
    const links = [...direct.get(family.key)!];
    for (const child of links.filter(item => productChildKinds.has(item.kind) && item.parent === family.id)) {
      for (const target of links) {
        if (!productChildKinds.has(target.kind) && nodeLevel(target) > nodeLevel(child)) connect(child, target);
      }
    }
  }

  // In company view, replace Layer 6 (tech_platform) and/or Layer 7 (core_tech)
  // with company techTree data when available, preserving graph connections.
  const useTechDomains = company && (techTree?.domains?.some(domain => domain.technologies.length > 0) ?? false);
  const useTechPlatforms = company && (techTree?.platforms?.length ?? 0) > 0;
  if (useTechDomains || useTechPlatforms) {
    const oldCoreTechs = [...nodes.values()].filter(n => n.kind === 'core_tech');
    const oldTechPlatforms = [...nodes.values()].filter(n => n.kind === 'tech_platform');
    const oldNeighbors = new Map<string, Node[]>();
    for (const n of [...oldCoreTechs, ...oldTechPlatforms]) {
      oldNeighbors.set(n.key, [...(neighbors.get(n.key) ?? [])]);
    }

    const removeNode = (node: Node) => {
      nodes.delete(node.key);
      const linked = neighbors.get(node.key);
      if (linked) {
        for (const other of linked) neighbors.get(other.key)?.delete(node);
      }
      neighbors.delete(node.key);
      const directLinked = direct.get(node.key);
      if (directLinked) {
        for (const other of directLinked) direct.get(other.key)?.delete(node);
      }
      direct.delete(node.key);
    };

    const oldTpToNewCts = new Map<string, Set<Node>>();
    const sortViews = (items: Iterable<string>) =>
      [...new Set(items)].filter(Boolean).sort(compareViews);

    if (useTechDomains) {
      for (const old of oldCoreTechs) removeNode(old);
      for (const domain of techTree!.domains) {
        for (const tech of domain.technologies) {
          const idNorm = normalizeId(tech.id);
          const nameNorm = normalizeName(tech.name);
          const subIds = new Set(tech.subtechnologies.map(sub => normalizeId(sub.id)));
          const subNames = new Set(tech.subtechnologies.map(sub => normalizeName(sub.name)));
          const matched = oldCoreTechs.filter(old => {
            const oldId = normalizeId(old.id);
            const oldName = normalizeName(old.name);
            return oldId === idNorm || (nameNorm && oldName === nameNorm) || subIds.has(oldId) || (oldName && subNames.has(oldName));
          });
          const views = sortViews(matched.flatMap(item => item.views));
          const status = tech.statuses.includes('规划方向')
            ? '规划方向'
            : (tech.statuses[0] ?? matched[0]?.status ?? '');
          const noteParts = [
            tech.trl ? `TRL ${tech.trl}` : '',
            tech.subtechnologies.length ? `子技术：${tech.subtechnologies.map(sub => sub.name).join('、')}` : '',
          ].filter(Boolean);
          const key = `tech_tree:core_tech:${tech.id}`;
          const ctNode: Node = {
            kind: 'core_tech',
            id: tech.id,
            name: tech.name,
            status,
            note: noteParts.join(' · ') || matched[0]?.note || '',
            parent: null,
            platforms: [],
            productCount: tech.productCount ?? matched[0]?.productCount,
            change: null,
            key,
            view: views[0] ?? '',
            views,
            connections: [],
            domainId: domain.id,
            domainName: domain.name,
          };
          nodes.set(key, ctNode);
          neighbors.set(key, new Set());
          direct.set(key, new Set());
          for (const old of matched) {
            for (const target of oldNeighbors.get(old.key) ?? []) {
              if (target.kind === 'tech_platform') {
                if (!oldTpToNewCts.has(target.key)) oldTpToNewCts.set(target.key, new Set());
                oldTpToNewCts.get(target.key)!.add(ctNode);
              }
              if (target.kind !== 'core_tech' && nodes.has(target.key)) {
                connectDirect(ctNode, target);
              }
            }
          }
        }
      }
    }

    if (useTechPlatforms) {
      for (const old of oldTechPlatforms) removeNode(old);
      const currentCoreTechs = [...nodes.values()].filter(n => n.kind === 'core_tech');
      const ctById = new Map<string, Node[]>();
      const ctByName = new Map<string, Node[]>();
      for (const ct of currentCoreTechs) {
        const idKey = normalizeId(ct.id);
        const nameKey = normalizeName(ct.name);
        if (!ctById.has(idKey)) ctById.set(idKey, []);
        ctById.get(idKey)!.push(ct);
        if (nameKey) {
          if (!ctByName.has(nameKey)) ctByName.set(nameKey, []);
          ctByName.get(nameKey)!.push(ct);
        }
      }

      const matchedOldTpKeys = new Set<string>();
      const ctToNewTps = new Map<string, Set<Node>>();
      const createdPlatforms: Node[] = [];

      for (const platform of techTree!.platforms) {
        const idNorm = normalizeId(platform.id);
        const nameNorm = normalizeName(platform.name);
        const matched = oldTechPlatforms.filter(old =>
          normalizeId(old.id) === idNorm || (nameNorm && normalizeName(old.name) === nameNorm),
        );
        matched.forEach(item => matchedOldTpKeys.add(item.key));

        const linkedCts = new Set<Node>();
        for (const techRef of platform.technologies) {
          for (const ct of ctByName.get(normalizeName(techRef)) ?? []) linkedCts.add(ct);
          for (const ct of ctById.get(normalizeId(techRef)) ?? []) linkedCts.add(ct);
        }
        for (const old of matched) {
          for (const ct of oldTpToNewCts.get(old.key) ?? []) linkedCts.add(ct);
          for (const target of oldNeighbors.get(old.key) ?? []) {
            if (target.kind === 'core_tech' && nodes.has(target.key)) linkedCts.add(target);
          }
        }

        const views = sortViews([
          ...matched.flatMap(item => item.views),
          ...[...linkedCts].flatMap(item => item.views),
        ]);
        const key = `tech_tree:tech_platform:${platform.id}`;
        const tpNode: Node = {
          kind: 'tech_platform',
          id: platform.id,
          name: platform.name,
          status: matched[0]?.status ?? '',
          note: platform.scope ?? matched[0]?.note ?? '',
          parent: null,
          platforms: [],
          productCount: platform.productCount ?? matched[0]?.productCount,
          change: null,
          key,
          view: views[0] ?? '',
          views,
          connections: [],
        };
        nodes.set(key, tpNode);
        neighbors.set(key, new Set());
        direct.set(key, new Set());
        createdPlatforms.push(tpNode);

        for (const old of matched) {
          for (const target of oldNeighbors.get(old.key) ?? []) {
            if (target.kind !== 'tech_platform' && target.kind !== 'core_tech' && nodes.has(target.key)) {
              connectDirect(tpNode, target);
            }
          }
        }
        for (const ct of linkedCts) {
          connectDirect(tpNode, ct);
          if (!ctToNewTps.has(ct.key)) ctToNewTps.set(ct.key, new Set());
          ctToNewTps.get(ct.key)!.add(tpNode);
        }
      }

      // Bridge upstream connections of unmatched old tech_platforms through their linked core_techs
      for (const old of oldTechPlatforms) {
        if (matchedOldTpKeys.has(old.key)) continue;
        const upstream = (oldNeighbors.get(old.key) ?? [])
          .filter(target => target.kind !== 'tech_platform' && target.kind !== 'core_tech' && nodes.has(target.key));
        const downstreamCts = new Set<Node>([
          ...(oldTpToNewCts.get(old.key) ?? []),
          ...(oldNeighbors.get(old.key) ?? []).filter(target => target.kind === 'core_tech' && nodes.has(target.key)),
        ]);
        for (const ct of downstreamCts) {
          const owningTps = ctToNewTps.get(ct.key);
          if (owningTps?.size) {
            for (const tp of owningTps) {
              for (const up of upstream) connectDirect(tp, up);
              tp.views = sortViews([...tp.views, ...old.views]);
              if (!tp.view && tp.views.length) tp.view = tp.views[0];
            }
          } else {
            for (const up of upstream) connectDirect(ct, up);
          }
        }
      }

      // Propagate views from platforms to their linked core_techs if missing
      for (const tp of createdPlatforms) {
        for (const neighbor of neighbors.get(tp.key) ?? []) {
          if (neighbor.kind === 'core_tech' && tp.views.length) {
            neighbor.views = sortViews([...neighbor.views, ...tp.views]);
            if (!neighbor.view && neighbor.views.length) neighbor.view = neighbor.views[0];
          }
        }
      }
    }
  }

  const directList = new Map([...direct].map(([key, items]) => [key, [...items]]));

  function trace(selected: Node) {
    const related = new Set([selected]);
    for (const direction of [-1, 1]) {
      const visited = new Set([selected]);
      for (const node of visited) {
        for (const next of neighbors.get(node.key) ?? []) {
          if ((nodeLevel(next) - nodeLevel(node)) * direction >= 0) visited.add(next);
        }
        related.add(node);
      }
    }
    return related;
  }

  const isDirectAsset = (item: Node) =>
    item.kind === 'asset' && (directList.get(item.key)?.some(target => nodeLevel(target) > nodeLevel(item)) ?? false);

  function products(node: Node) {
    return [...trace(node)].filter(item =>
      item !== node && item.change !== 'removed' && (item.kind === 'system' || isDirectAsset(item)),
    );
  }
  return { nodes: [...nodes.values()], direct: directList, trace, products };
}
