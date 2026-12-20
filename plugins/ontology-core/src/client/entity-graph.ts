import type { ConflictState, Crosswalk, Entity360 } from '../contracts';

export type GraphTier = 'upstream' | 'focus' | 'downstream' | 'crosswalk' | 'conflict';

export interface GraphNode {
  id: string;
  tier: GraphTier;
  label: string;
  code?: string;
  entityId?: string;
  sourceSystem?: string;
  isPrimary?: boolean;
  locked?: boolean;
  conflictState?: ConflictState;
  clickable?: boolean;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  kind: 'relation' | 'crosswalk' | 'conflict';
  label: string;
}

export interface EntityGraphModel {
  focusNodeId: string;
  tiers: {
    upstream: GraphNode[];
    focus: GraphNode[];
    downstream: GraphNode[];
    crosswalk: GraphNode[];
    conflict: GraphNode[];
  };
  edges: GraphEdge[];
}

type CrosswalkWithCanonical = Crosswalk & { canonical_id?: string | null };

function resolveCrosswalkOwnerNodeId(
  cw: CrosswalkWithCanonical,
  focusEntityId: string,
  entityNodeByKey: Map<string, string>,
): string {
  const entityKey = typeof cw.entity_id === 'string' ? cw.entity_id.trim().toLowerCase() : '';
  if (entityKey && entityNodeByKey.has(entityKey)) {
    return entityNodeByKey.get(entityKey)!;
  }
  const canonicalKey = typeof cw.canonical_id === 'string' ? cw.canonical_id.trim().toLowerCase() : '';
  if (canonicalKey && entityNodeByKey.has(canonicalKey)) {
    return entityNodeByKey.get(canonicalKey)!;
  }
  return `entity:${focusEntityId}`;
}

export function buildEntityGraph(
  detail: Entity360,
  options?: { showConflicts?: boolean; lockedKeys?: ReadonlySet<string> },
): EntityGraphModel {
  const showConflicts = options?.showConflicts ?? true;
  const lockedKeys = options?.lockedKeys ?? new Set<string>();
  const { entity, incoming_relations, outgoing_relations, crosswalks, open_conflicts } = detail;

  const isLocked = (id?: string | null, code?: string | null) =>
    Boolean((id && lockedKeys.has(id.toLowerCase())) || (code && lockedKeys.has(code.toLowerCase())));

  const focusNodeId = `entity:${entity.entity_id}`;
  const focusNode: GraphNode = {
    id: focusNodeId,
    tier: 'focus',
    label: entity.display_name,
    code: entity.canonical_code,
    entityId: entity.entity_id,
    locked: isLocked(entity.entity_id, entity.canonical_code),
    clickable: false,
  };

  // Map both entity_id and canonical_code (lowercased) to their graph node ID
  const entityNodeByKey = new Map<string, string>();
  entityNodeByKey.set(entity.entity_id.toLowerCase(), focusNodeId);
  if (entity.canonical_code) {
    entityNodeByKey.set(entity.canonical_code.toLowerCase(), focusNodeId);
  }

  const upstreamMap = new Map<string, GraphNode>();
  const downstreamMap = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];

  for (const rel of incoming_relations) {
    const nodeId = `entity:${rel.from_entity_id}`;
    if (rel.from_entity_id !== entity.entity_id && !upstreamMap.has(nodeId)) {
      upstreamMap.set(nodeId, {
        id: nodeId,
        tier: 'upstream',
        label: rel.from_display_name || rel.from_canonical_code || rel.from_entity_id,
        code: rel.from_canonical_code ?? undefined,
        entityId: rel.from_entity_id,
        locked: isLocked(rel.from_entity_id, rel.from_canonical_code),
        clickable: true,
      });
      entityNodeByKey.set(rel.from_entity_id.toLowerCase(), nodeId);
      if (rel.from_canonical_code) {
        entityNodeByKey.set(rel.from_canonical_code.toLowerCase(), nodeId);
      }
    }
    edges.push({
      id: `rel-in:${rel.id}`,
      from: nodeId,
      to: focusNodeId,
      kind: 'relation',
      label: rel.relation_type,
    });
  }

  for (const rel of outgoing_relations) {
    const nodeId = `entity:${rel.to_entity_id}`;
    if (rel.to_entity_id !== entity.entity_id && !downstreamMap.has(nodeId)) {
      downstreamMap.set(nodeId, {
        id: nodeId,
        tier: 'downstream',
        label: rel.to_display_name || rel.to_canonical_code || rel.to_entity_id,
        code: rel.to_canonical_code ?? undefined,
        entityId: rel.to_entity_id,
        locked: isLocked(rel.to_entity_id, rel.to_canonical_code),
        clickable: true,
      });
      entityNodeByKey.set(rel.to_entity_id.toLowerCase(), nodeId);
      if (rel.to_canonical_code) {
        entityNodeByKey.set(rel.to_canonical_code.toLowerCase(), nodeId);
      }
    }
    edges.push({
      id: `rel-out:${rel.id}`,
      from: focusNodeId,
      to: nodeId,
      kind: 'relation',
      label: rel.relation_type,
    });
  }

  // External mapping nodes connect to their real owning entity (entity_id / canonical_id / focus entity),
  // NEVER chained by array index to downstream entities.
  const crosswalkNodes: GraphNode[] = [];
  for (const cw of crosswalks as CrosswalkWithCanonical[]) {
    const cwNodeId = `crosswalk:${cw.id}`;
    const ownerNodeId = resolveCrosswalkOwnerNodeId(cw, entity.entity_id, entityNodeByKey);
    crosswalkNodes.push({
      id: cwNodeId,
      tier: 'crosswalk',
      label: cw.urn,
      code: cw.native_id,
      entityId: cw.entity_id,
      sourceSystem: cw.source_system,
      isPrimary: cw.is_primary,
      clickable: false,
    });
    edges.push({
      id: `cw:${cw.id}`,
      from: ownerNodeId,
      to: cwNodeId,
      kind: 'crosswalk',
      label: cw.source_system,
    });
  }

  const conflictNodes: GraphNode[] = [];
  if (showConflicts) {
    for (const item of open_conflicts) {
      const conflictNodeId = `conflict:${item.id}`;
      conflictNodes.push({
        id: conflictNodeId,
        tier: 'conflict',
        label: `${item.candidate_a_urn} / ${item.candidate_b_urn}`,
        conflictState: item.state,
        clickable: true,
      });
      edges.push({
        id: `conflict-edge:${item.id}`,
        from: focusNodeId,
        to: conflictNodeId,
        kind: 'conflict',
        label: item.state,
      });
    }
  }

  return {
    focusNodeId,
    tiers: {
      upstream: Array.from(upstreamMap.values()),
      focus: [focusNode],
      downstream: Array.from(downstreamMap.values()),
      crosswalk: crosswalkNodes,
      conflict: conflictNodes,
    },
    edges,
  };
}
