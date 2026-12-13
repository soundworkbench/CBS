import { randomUUID } from 'node:crypto';
import type {
  Conflict, Crosswalk, EntityRelation, JsonObject, OntologyEntity, SyncRun,
} from '../contracts';
import { ActionError, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { statementHash } from './conflict-workflow';
import { digest } from './integrity';
import { buildMatchIndex, indexCrosswalk, indexEntity, matchCandidate } from './matcher';
import type { Writer } from './store';
import type { IngestBatchPayload } from './validation';

export interface IngestBatchResult {
  sync_run: SyncRun;
  relations_upserted: number;
  skipped_duplicates: number;
}

function checkWindow(valid_at: string, invalid_at: string | null) {
  if (invalid_at && valid_at >= invalid_at) {
    throw new ActionError(400, 'The validity end must be after its start');
  }
}

function mergeAliases(attrs: JsonObject, aliases?: string[]): JsonObject {
  if (!aliases?.length) return attrs;
  const existing = Array.isArray(attrs.aliases)
    ? attrs.aliases.filter((v): v is string => typeof v === 'string')
    : [];
  const merged = [...new Set([...existing, ...aliases])].sort();
  return { ...attrs, aliases: merged };
}

function entityFingerprint(entity: Pick<OntologyEntity, 'canonical_code' | 'display_name' | 'owner_line' | 'status' | 'attrs_json' | 'invalid_at'>) {
  return digest({
    canonical_code: entity.canonical_code,
    display_name: entity.display_name,
    owner_line: entity.owner_line,
    status: entity.status,
    attrs_json: entity.attrs_json,
    invalid_at: entity.invalid_at,
  });
}

function relationFingerprint(rel: Pick<EntityRelation, 'attrs_json' | 'invalid_at'>) {
  return digest({ attrs_json: rel.attrs_json, invalid_at: rel.invalid_at });
}

const INDEX_PAGE_SIZE = 5_000;

async function listAll<T>(
  tx: Writer,
  table: typeof TABLE[keyof typeof TABLE],
  where: Record<string, unknown>,
  order: string[][],
  pageSize = INDEX_PAGE_SIZE,
): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const batch = await tx.list<T>(table, where, order, pageSize, offset);
    rows.push(...batch);
    if (batch.length < pageSize) break;
  }
  return rows;
}

export async function runIngestBatch(
  tx: Writer,
  actor: Actor,
  input: IngestBatchPayload,
  now: Date,
): Promise<IngestBatchResult> {
  const startedAt = now.toISOString();
  const activeEntities = await listAll<OntologyEntity>(
    tx,
    TABLE.entities,
    { entity_type: input.entity_type, expired_at: null },
    [['entity_id', 'ASC']],
  );
  const existingCrosswalks = await listAll<Crosswalk>(
    tx,
    TABLE.crosswalk,
    { entity_type: input.entity_type },
    [['urn', 'ASC']],
  );
  const index = buildMatchIndex(activeEntities, existingCrosswalks);

  let upsertedCount = 0;
  let linkedCount = 0;
  let conflictCount = 0;
  let skippedDuplicates = 0;

  for (const item of input.items) {
    const validAt = item.valid_at ?? startedAt;
    const invalidAt = item.invalid_at ?? null;
    checkWindow(validAt, invalidAt);
    const attrs = mergeAliases(item.attrs_json, item.aliases);

    const match = matchCandidate(index, {
      entity_type: input.entity_type,
      source_system: input.source_system,
      urn: item.urn,
      native_id: item.native_id,
      canonical_code: item.canonical_code,
      display_name: item.display_name,
      owner_line: item.owner_line,
      aliases: item.aliases,
    });

    if (match.route === 'new_entity') {
      const entityId = randomUUID();
      const entity: OntologyEntity = {
        id: randomUUID(),
        entity_id: entityId,
        entity_type: input.entity_type,
        canonical_code: item.canonical_code,
        display_name: item.display_name,
        owner_line: item.owner_line,
        status: item.status,
        attrs_json: attrs,
        valid_at: validAt,
        invalid_at: invalidAt,
        created_at: startedAt,
        expired_at: null,
        provenance_json: { ...item.provenance_json, source_system: input.source_system },
        lock_version: 0,
      };
      const crosswalk: Crosswalk = {
        id: randomUUID(),
        urn: item.urn,
        entity_id: entityId,
        entity_type: input.entity_type,
        source_system: input.source_system,
        native_id: item.native_id,
        is_primary: true,
      };
      await tx.insert(TABLE.entities, { ...entity });
      await tx.insert(TABLE.crosswalk, { ...crosswalk });
      indexEntity(index, entity, crosswalk);
      upsertedCount++;
      linkedCount++;
    } else if (match.route === 'exact_match' && match.matched_entity_id) {
      const existing = index.entitiesById.get(match.matched_entity_id)
        ?? await tx.one<OntologyEntity>(TABLE.entities, {
          entity_id: match.matched_entity_id,
          entity_type: input.entity_type,
          expired_at: null,
        });
      let changed = false;
      if (existing) {
        const nextAttrs = mergeAliases(
          { ...existing.attrs_json, ...attrs },
          item.aliases,
        );
        const candidateState = {
          canonical_code: existing.canonical_code,
          display_name: item.display_name,
          owner_line: item.owner_line ?? existing.owner_line,
          status: item.status,
          attrs_json: nextAttrs,
          invalid_at: invalidAt,
        };
        if (entityFingerprint(existing) !== entityFingerprint(candidateState)) {
          const timestamp = new Date(Math.max(now.getTime(), new Date(existing.created_at).getTime() + 1)).toISOString();
          if (!await tx.update(
            TABLE.entities,
            { id: existing.id, lock_version: existing.lock_version, expired_at: null },
            { expired_at: timestamp },
          )) {
            throw new ActionError(409, 'Entity changed during batch ingestion');
          }
          const updated: OntologyEntity = {
            ...existing,
            id: randomUUID(),
            ...candidateState,
            valid_at: validAt,
            created_at: timestamp,
            expired_at: null,
            provenance_json: { ...item.provenance_json, source_system: input.source_system },
            lock_version: existing.lock_version + 1,
          };
          await tx.insert(TABLE.entities, { ...updated });
          indexEntity(index, updated);
          upsertedCount++;
          changed = true;
        }
      }
      const nativeKey = `${input.entity_type}\0${input.source_system}\0${item.native_id}`;
      if (!index.byUrn.has(item.urn) && !index.byNativeKey.has(nativeKey)) {
        const crosswalk: Crosswalk = {
          id: randomUUID(),
          urn: item.urn,
          entity_id: match.matched_entity_id,
          entity_type: input.entity_type,
          source_system: input.source_system,
          native_id: item.native_id,
          is_primary: false,
        };
        await tx.insert(TABLE.crosswalk, { ...crosswalk });
        indexCrosswalk(index, crosswalk);
        linkedCount++;
        changed = true;
      }
      if (!changed) skippedDuplicates++;
    } else if (match.route === 'conflict' && match.matched_urn && match.matched_urn !== item.urn) {
      const [first, second] = [match.matched_urn, item.urn].sort();
      const pair = {
        entity_type: input.entity_type,
        conflict_kind: 'fixed' as const,
        candidate_a_urn: first!,
        candidate_b_urn: second!,
      };
      const { submitted_by_role: _ignoredRole, ...cleanProvenance } = item.provenance_json;
      const provenance: JsonObject = {
        ...cleanProvenance,
        source_system: input.source_system,
        match_reason: match.reason,
        ...(actor.roles.includes(ROLE.integration) ? { submitted_by_role: ROLE.integration } : {}),
      };
      const evidence = {
        ...pair,
        match_probability: match.match_probability,
        waterfall_weights_json: match.waterfall_weights_json,
        provenance_json: provenance,
      };
      const hash = statementHash(evidence);
      const previous = await tx.one<Conflict>(TABLE.conflicts, pair);
      if (previous?.statement_hash === hash) {
        skippedDuplicates++;
      } else {
        const conflict: Conflict = {
          ...evidence,
          id: previous?.id ?? randomUUID(),
          state: 'assigned',
          statement_hash: hash,
          assignee_role: input.assignee_role,
          created_by_user_id: actor.id,
          decided_by_user_id: null,
          decision_action: null,
          resolution_payload_json: null,
          lock_version: previous ? previous.lock_version + 1 : 0,
        };
        if (previous) {
          await tx.update(TABLE.conflicts, { id: previous.id, lock_version: previous.lock_version }, { ...conflict });
        } else {
          await tx.insert(TABLE.conflicts, { ...conflict });
        }
        conflictCount++;
      }
    }
  }

  let relationsUpserted = 0;
  for (const rel of input.relations) {
    const validAt = rel.valid_at ?? startedAt;
    const invalidAt = rel.invalid_at ?? null;
    checkWindow(validAt, invalidAt);

    const fromId = rel.from_entity_id
      ?? index.byUrn.get(rel.from_urn!)?.entity_id
      ?? (await tx.one<Crosswalk>(TABLE.crosswalk, { urn: rel.from_urn! }))?.entity_id;
    const toId = rel.to_entity_id
      ?? index.byUrn.get(rel.to_urn!)?.entity_id
      ?? (await tx.one<Crosswalk>(TABLE.crosswalk, { urn: rel.to_urn! }))?.entity_id;
    if (!fromId || !toId || fromId === toId) continue;

    const existing = await tx.one<EntityRelation>(TABLE.relations, {
      from_entity_id: fromId,
      relation_type: rel.relation_type,
      to_entity_id: toId,
      expired_at: null,
    });
    if (existing) {
      if (relationFingerprint(existing) === relationFingerprint({ attrs_json: rel.attrs_json, invalid_at: invalidAt })) {
        skippedDuplicates++;
        continue;
      }
      const timestamp = new Date(Math.max(now.getTime(), new Date(existing.created_at).getTime() + 1)).toISOString();
      await tx.update(
        TABLE.relations,
        { id: existing.id, lock_version: existing.lock_version, expired_at: null },
        { expired_at: timestamp },
      );
      const updated: EntityRelation = {
        id: randomUUID(),
        from_entity_id: fromId,
        relation_type: rel.relation_type,
        to_entity_id: toId,
        attrs_json: rel.attrs_json,
        valid_at: validAt,
        invalid_at: invalidAt,
        created_at: timestamp,
        expired_at: null,
        provenance_json: { ...rel.provenance_json, source_system: input.source_system },
        lock_version: existing.lock_version + 1,
      };
      await tx.insert(TABLE.relations, { ...updated });
      relationsUpserted++;
    } else {
      const created: EntityRelation = {
        id: randomUUID(),
        from_entity_id: fromId,
        relation_type: rel.relation_type,
        to_entity_id: toId,
        attrs_json: rel.attrs_json,
        valid_at: validAt,
        invalid_at: invalidAt,
        created_at: startedAt,
        expired_at: null,
        provenance_json: { ...rel.provenance_json, source_system: input.source_system },
        lock_version: 0,
      };
      await tx.insert(TABLE.relations, { ...created });
      relationsUpserted++;
    }
  }

  const syncRun: SyncRun = {
    id: randomUUID(),
    source_system: input.source_system,
    entity_type: input.entity_type,
    status: 'completed',
    watermark_value: input.watermark_value ?? null,
    scanned_count: input.items.length,
    upserted_count: upsertedCount,
    linked_count: linkedCount,
    conflict_count: conflictCount,
    error_summary: null,
    started_at: startedAt,
    finished_at: now.toISOString(),
  };
  await tx.insert(TABLE.syncRuns, { ...syncRun });

  return { sync_run: syncRun, relations_upserted: relationsUpserted, skipped_duplicates: skippedDuplicates };
}
