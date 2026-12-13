import type { Crosswalk, EntityType, MatchRoute, OntologyEntity } from '../contracts';

export interface MatchCandidate {
  entity_type: EntityType;
  source_system: string;
  urn: string;
  native_id: string;
  canonical_code: string;
  display_name: string;
  owner_line?: string | null;
  aliases?: string[];
}

export interface MatchResult {
  route: MatchRoute;
  matched_entity_id: string | null;
  matched_urn: string | null;
  match_probability: number;
  waterfall_weights_json: Record<string, number>;
  reason: string;
}

export interface MatchIndex {
  byUrn: Map<string, Crosswalk>;
  byNativeKey: Map<string, Crosswalk>;
  primaryUrnByEntity: Map<string, string>;
  entitiesById: Map<string, OntologyEntity>;
  byCode: Map<string, OntologyEntity[]>;
  byAlias: Map<string, OntologyEntity[]>;
  byDisplayName: Map<string, OntologyEntity[]>;
}

export function normalizeCode(value: string): string {
  return value.trim().toUpperCase().replace(/[\s\-_/.]+/g, '');
}

export function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function nativeKey(entityType: string, sourceSystem: string, nativeId: string): string {
  return `${entityType}\0${sourceSystem}\0${nativeId}`;
}

function typedKey(entityType: string, value: string): string {
  return `${entityType}\0${value}`;
}

function removeFromBucket(map: Map<string, OntologyEntity[]>, key: string, entityId: string) {
  const existing = map.get(key);
  if (!existing) return;
  const remaining = existing.filter((item) => item.entity_id !== entityId);
  if (remaining.length === 0) {
    map.delete(key);
  } else if (remaining.length !== existing.length) {
    map.set(key, remaining);
  }
}

function upsertBucket(map: Map<string, OntologyEntity[]>, key: string, entity: OntologyEntity) {
  const existing = map.get(key);
  if (!existing) {
    map.set(key, [entity]);
    return;
  }
  const idx = existing.findIndex((item) => item.entity_id === entity.entity_id);
  if (idx >= 0) {
    existing[idx] = entity;
    return;
  }
  existing.push(entity);
  existing.sort((a, b) => a.entity_id.localeCompare(b.entity_id));
}

function extractAliases(entity: OntologyEntity): string[] {
  const raw = entity.attrs_json?.aliases;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function removeEntityFromBuckets(index: MatchIndex, entity: OntologyEntity) {
  const code = normalizeCode(entity.canonical_code);
  if (code) removeFromBucket(index.byCode, typedKey(entity.entity_type, code), entity.entity_id);
  for (const alias of extractAliases(entity)) {
    const norm = normalizeCode(alias);
    if (norm) removeFromBucket(index.byAlias, typedKey(entity.entity_type, norm), entity.entity_id);
  }
  const name = normalizeText(entity.display_name);
  if (name) removeFromBucket(index.byDisplayName, typedKey(entity.entity_type, name), entity.entity_id);
}

export function indexCrosswalk(index: MatchIndex, crosswalk: Crosswalk) {
  index.byUrn.set(crosswalk.urn, crosswalk);
  index.byNativeKey.set(nativeKey(crosswalk.entity_type, crosswalk.source_system, crosswalk.native_id), crosswalk);
  if (crosswalk.is_primary || !index.primaryUrnByEntity.has(crosswalk.entity_id)) {
    index.primaryUrnByEntity.set(crosswalk.entity_id, crosswalk.urn);
  }
}

export function indexEntity(index: MatchIndex, entity: OntologyEntity, crosswalk?: Crosswalk) {
  const previous = index.entitiesById.get(entity.entity_id);
  if (previous) {
    removeEntityFromBuckets(index, previous);
  }
  index.entitiesById.set(entity.entity_id, entity);
  const code = normalizeCode(entity.canonical_code);
  if (code) upsertBucket(index.byCode, typedKey(entity.entity_type, code), entity);
  for (const alias of extractAliases(entity)) {
    const norm = normalizeCode(alias);
    if (norm) upsertBucket(index.byAlias, typedKey(entity.entity_type, norm), entity);
  }
  const name = normalizeText(entity.display_name);
  if (name) upsertBucket(index.byDisplayName, typedKey(entity.entity_type, name), entity);
  if (crosswalk) indexCrosswalk(index, crosswalk);
}

export function buildMatchIndex(entities: OntologyEntity[], crosswalks: Crosswalk[]): MatchIndex {
  const index: MatchIndex = {
    byUrn: new Map(),
    byNativeKey: new Map(),
    primaryUrnByEntity: new Map(),
    entitiesById: new Map(),
    byCode: new Map(),
    byAlias: new Map(),
    byDisplayName: new Map(),
  };
  for (const entity of entities) {
    if (entity.expired_at === null) indexEntity(index, entity);
  }
  for (const cw of crosswalks) {
    indexCrosswalk(index, cw);
  }
  return index;
}

function hasOwnerLineConflict(candidateLine: string | null | undefined, entityLine: string | null | undefined): boolean {
  if (!candidateLine || !entityLine) return false;
  return normalizeText(candidateLine) !== normalizeText(entityLine);
}

function resolvedUrn(index: MatchIndex, entity: OntologyEntity): string {
  return index.primaryUrnByEntity.get(entity.entity_id) ?? `urn:ontology:${entity.entity_type}:${entity.entity_id}`;
}

export function matchCandidate(index: MatchIndex, candidate: MatchCandidate): MatchResult {
  const byUrn = index.byUrn.get(candidate.urn);
  if (byUrn && byUrn.entity_type === candidate.entity_type) {
    return {
      route: 'exact_match',
      matched_entity_id: byUrn.entity_id,
      matched_urn: byUrn.urn,
      match_probability: 1,
      waterfall_weights_json: { exact_urn: 10 },
      reason: 'exact_urn',
    };
  }

  const byNative = index.byNativeKey.get(nativeKey(candidate.entity_type, candidate.source_system, candidate.native_id));
  if (byNative) {
    return {
      route: 'exact_match',
      matched_entity_id: byNative.entity_id,
      matched_urn: byNative.urn,
      match_probability: 1,
      waterfall_weights_json: { exact_native_key: 9.5 },
      reason: 'exact_native_key',
    };
  }

  const normCode = normalizeCode(candidate.canonical_code);
  const codeMatches = normCode ? (index.byCode.get(typedKey(candidate.entity_type, normCode)) ?? []) : [];
  if (codeMatches.length === 1) {
    const match = codeMatches[0]!;
    if (hasOwnerLineConflict(candidate.owner_line, match.owner_line)) {
      return {
        route: 'conflict',
        matched_entity_id: match.entity_id,
        matched_urn: resolvedUrn(index, match),
        match_probability: 0.76,
        waterfall_weights_json: { canonical_code_exact: 6, owner_line_mismatch: -2.2 },
        reason: 'canonical_code_owner_line_conflict',
      };
    }
    const weights: Record<string, number> = { canonical_code_exact: 6 };
    if (candidate.owner_line && match.owner_line) weights.owner_line_match = 1.5;
    return {
      route: 'exact_match',
      matched_entity_id: match.entity_id,
      matched_urn: resolvedUrn(index, match),
      match_probability: 0.96,
      waterfall_weights_json: weights,
      reason: 'canonical_code_exact',
    };
  }
  if (codeMatches.length > 1) {
    const first = codeMatches[0]!;
    return {
      route: 'conflict',
      matched_entity_id: first.entity_id,
      matched_urn: resolvedUrn(index, first),
      match_probability: 0.72,
      waterfall_weights_json: { canonical_code_exact: 6, ambiguous_candidates: -2.5 },
      reason: 'canonical_code_ambiguous',
    };
  }

  const aliasMap = new Map<string, OntologyEntity>();
  if (normCode) {
    for (const entity of index.byAlias.get(typedKey(candidate.entity_type, normCode)) ?? []) {
      aliasMap.set(entity.entity_id, entity);
    }
  }
  for (const alias of candidate.aliases ?? []) {
    const normAlias = normalizeCode(alias);
    if (!normAlias) continue;
    for (const entity of index.byCode.get(typedKey(candidate.entity_type, normAlias)) ?? []) {
      aliasMap.set(entity.entity_id, entity);
    }
    for (const entity of index.byAlias.get(typedKey(candidate.entity_type, normAlias)) ?? []) {
      aliasMap.set(entity.entity_id, entity);
    }
  }
  const aliasMatches = [...aliasMap.values()].sort((a, b) => a.entity_id.localeCompare(b.entity_id));
  if (aliasMatches.length === 1) {
    const match = aliasMatches[0]!;
    if (hasOwnerLineConflict(candidate.owner_line, match.owner_line)) {
      return {
        route: 'conflict',
        matched_entity_id: match.entity_id,
        matched_urn: resolvedUrn(index, match),
        match_probability: 0.7,
        waterfall_weights_json: { explicit_alias: 5, owner_line_mismatch: -2.2 },
        reason: 'alias_owner_line_conflict',
      };
    }
    return {
      route: 'exact_match',
      matched_entity_id: match.entity_id,
      matched_urn: resolvedUrn(index, match),
      match_probability: 0.92,
      waterfall_weights_json: { explicit_alias: 5 },
      reason: 'explicit_alias',
    };
  }
  if (aliasMatches.length > 1) {
    const first = aliasMatches[0]!;
    return {
      route: 'conflict',
      matched_entity_id: first.entity_id,
      matched_urn: resolvedUrn(index, first),
      match_probability: 0.68,
      waterfall_weights_json: { explicit_alias: 5, ambiguous_candidates: -2.5 },
      reason: 'alias_ambiguous',
    };
  }

  const normName = normalizeText(candidate.display_name);
  const nameMatches = normName ? (index.byDisplayName.get(typedKey(candidate.entity_type, normName)) ?? []) : [];
  if (nameMatches.length > 0) {
    const first = nameMatches[0]!;
    return {
      route: 'conflict',
      matched_entity_id: first.entity_id,
      matched_urn: resolvedUrn(index, first),
      match_probability: 0.74,
      waterfall_weights_json: { display_name_exact: 3.8, canonical_code_mismatch: -1.4 },
      reason: 'display_name_collision',
    };
  }

  return {
    route: 'new_entity',
    matched_entity_id: null,
    matched_urn: null,
    match_probability: 0,
    waterfall_weights_json: { no_match: 0 },
    reason: 'no_match',
  };
}
