import { randomUUID } from 'node:crypto';
import {
  directoryFields, ENTITY_TYPES, isProjectionType, type DirectoryEntity,
  type AuditEntry, type Conflict, type Crosswalk, type Entity360, type EntityRelation,
  type EntityType, type Json, type JsonObject, type LockedNode, type OntologyEntity, type Page, type SyncRun,
} from '../contracts';
import { ActionError, READ_ROLES, requireRole, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { conflictTransition, statementHash } from './conflict-workflow';
import { bindConfirmation, checkConfirmation, consumeConfirmation, issueConfirmation } from './confirmations';
import { runIngestBatch, type IngestBatchResult } from './ingestor';
import { digest, hashAuditEntry } from './integrity';
import { PolicyGateRegistry } from './policy-gate';
import type { Reader, Store, Writer } from './store';
import {
  auditQuery, conflictsQuery, crosswalkQuery, entitiesQuery, entity360Query, executeInput,
  ingestBatchInput, issueInput, lockedNodesQuery, mutations, parse, relationsQuery, setNodeLockInput, syncRunsQuery,
  type Mutation, type MutationPayload, type ResolutionPayload,
} from './validation';

const AUDIT_ROLES: string[] = [ROLE.admin, ROLE.steward, ROLE.reviewer, ROLE.reader];
const DESC = [['seq_id', 'DESC']];
type Product = MutationPayload<'registerModel'>['product'];
type ModelRevision = Product & {
  id: string; entity_id: string; lock_version: number; created_at: string; expired_at: string | null;
};
interface WriteResult {
  target: string;
  entityType: string;
  before: unknown;
  after: unknown;
  trace?: JsonObject;
}
type MutationResult = Conflict | OntologyEntity | EntityRelation | Crosswalk | ModelRevision |
  { model: ModelRevision; crosswalk: Crosswalk } | MutationPayload<'registerSkuLink'>;

interface Command {
  target: string;
  entityType: string;
  entityId?: string;
  payload: Record<string, unknown>;
  run: (tx: Writer, now: Date) => Promise<WriteResult & { after: MutationResult }>;
}

function asJson(value: unknown): Json {
  return JSON.parse(JSON.stringify(value)) as Json;
}

function checkWindow(payload: { valid_at: string; invalid_at: string | null }) {
  if (payload.invalid_at && payload.valid_at >= payload.invalid_at) {
    throw new ActionError(400, 'The validity end must be after its start');
  }
}

function isDuplicate(error: unknown) {
  return error instanceof Error && error.name === 'SequelizeUniqueConstraintError';
}

function parseUrnParts(urnValue: string): { source_system: string; native_id: string } {
  const parts = urnValue.split(':');
  const source_system = parts[1] && parts[1].trim() ? parts[1].trim() : 'ontology';
  const native_id = parts.slice(2).join(':') || urnValue;
  return { source_system, native_id };
}

function requireEditable(type: string) {
  if (isProjectionType(type)) throw new ActionError(403, 'Projection entities are read-only');
}

function isEntityType(value: string): value is EntityType {
  return (ENTITY_TYPES as readonly string[]).includes(value);
}

export async function appendAudit(tx: Writer, action: string, actor: Actor, result: WriteResult, trace: JsonObject) {
  const previous = await tx.one<AuditEntry>(TABLE.audit, {}, DESC);
  const row = {
    seq_id: String(BigInt(previous?.seq_id ?? 0) + 1n), action_name: action, actor_user_id: actor.id,
    target_entity_type: result.entityType, target_entity_id: result.target,
    before_json: asJson(result.before), after_json: asJson(result.after),
    decision_trace_json: { ...trace, ...result.trace }, prev_hash: previous?.entry_hash ?? null,
  };
  await tx.insert(TABLE.audit, { ...row, entry_hash: hashAuditEntry(row) });
}

async function page<T>(
  store: Store, table: typeof TABLE[keyof typeof TABLE], query: { offset: number; limit: number; include_total?: boolean },
  where: Record<string, unknown>, order: string[][], attributes?: readonly string[],
): Promise<Page<T>> {
  const [items, total] = await Promise.all([
    store.list<T>(table, where, order, query.limit + 1, query.offset, attributes),
    query.include_total ? store.count(table, where) : undefined,
  ]);
  return { ...(total !== undefined && { total }), items: items.slice(0, query.limit), nextOffset: items.length > query.limit ? query.offset + query.limit : null };
}

export function listEntitiesPage(store: Store, input: unknown) {
  const { limit, offset, include_total, include_expired, includeAttributes, keyword, ...filters } = parse(entitiesQuery, input);
  const where: Record<string, unknown> = { ...filters, ...(keyword && store.entitySearch(keyword)) };
  if (!include_expired) where.expired_at = null;
  const order = [['canonical_code', 'ASC'], ['entity_id', 'ASC']];
  const query = { offset, limit, include_total };
  if (includeAttributes) return page<OntologyEntity>(store, TABLE.entities, query, where, order);
  // Limit the database read and keep the response narrow even for stores that return extra columns.
  return page<DirectoryEntity>(store, TABLE.entities, query, where, order, directoryFields).then(result => ({
    ...result, items: result.items.map(({ entity_id, canonical_code, display_name, entity_type, owner_line, status }) =>
      ({ entity_id, canonical_code, display_name, entity_type, owner_line, status })),
  }));
}

async function activeModel(tx: Reader, entity_id: string) {
  const row = await tx.one<ModelRevision>(TABLE.models, { entity_id, expired_at: null });
  if (!row) throw new ActionError(404, 'Product model is unavailable');
  return row;
}

async function activeEntityOrModel(tx: Reader, entity_id: string, entity_type?: EntityType): Promise<OntologyEntity> {
  const query = entity_type
    ? { entity_id, entity_type, expired_at: null }
    : { entity_id, expired_at: null };
  const entity = await tx.one<OntologyEntity>(TABLE.entities, query);
  if (entity) return entity;
  if (!entity_type || entity_type === 'product_model') {
    const model = await tx.one<ModelRevision>(TABLE.models, { entity_id, expired_at: null });
    if (model) {
      return {
        id: model.id,
        entity_id: model.entity_id,
        entity_type: 'product_model',
        canonical_code: model.model_code,
        display_name: model.model_code,
        owner_line: model.product_line,
        status: model.status,
        attrs_json: {
          sap_code: model.sap_code,
          planning_node_key: model.planning_node_key,
          rd_product_tree_key: model.rd_product_tree_key,
        },
        valid_at: model.valid_at,
        invalid_at: model.invalid_at,
        created_at: model.created_at,
        expired_at: model.expired_at,
        provenance_json: model.provenance_json,
        lock_version: model.lock_version,
      };
    }
  }
  throw new ActionError(404, 'Entity is unavailable');
}

async function describeRelations(store: Reader, entity: OntologyEntity, outgoing: EntityRelation[], incoming: EntityRelation[]) {
  const ids = new Set([...outgoing.map(edge => edge.to_entity_id), ...incoming.map(edge => edge.from_entity_id)]);
  ids.delete(entity.entity_id);
  const names = new Map<string, Pick<OntologyEntity, 'display_name' | 'canonical_code'>>([[entity.entity_id, entity]]);
  if (ids.size) {
    const entities = await store.list<OntologyEntity>(TABLE.entities,
      { entity_id: [...ids], expired_at: null }, [['entity_id', 'ASC']], ids.size, 0);
    for (const row of entities) {
      names.set(row.entity_id, row);
      ids.delete(row.entity_id);
    }
    // Legacy product models may not yet have a master entity row.
    if (ids.size) {
      const models = await store.list<ModelRevision>(TABLE.models,
        { entity_id: [...ids], expired_at: null }, [['entity_id', 'ASC']], ids.size, 0);
      for (const row of models) names.set(row.entity_id, { display_name: row.model_code, canonical_code: row.model_code });
    }
  }
  function describe(edge: EntityRelation) {
    const from = names.get(edge.from_entity_id);
    const to = names.get(edge.to_entity_id);
    return { ...edge, from_display_name: from?.display_name ?? null, from_canonical_code: from?.canonical_code ?? null,
      to_display_name: to?.display_name ?? null, to_canonical_code: to?.canonical_code ?? null };
  }
  return { outgoing_relations: outgoing.map(describe), incoming_relations: incoming.map(describe) };
}

async function ensureCrosswalk(
  tx: Writer,
  input: { urn: string; entity_id: string; entity_type: EntityType; source_system: string; native_id: string; is_primary: boolean },
): Promise<{ crosswalk: Crosswalk; created: boolean }> {
  const existing = await tx.one<Crosswalk>(TABLE.crosswalk, { urn: input.urn });
  if (existing) {
    if (existing.entity_id !== input.entity_id) {
      throw new ActionError(409, 'An existing record already uses this identity');
    }
    return { crosswalk: existing, created: false };
  }
  const crosswalk: Crosswalk = { id: randomUUID(), ...input };
  await tx.insert(TABLE.crosswalk, { ...crosswalk });
  return { crosswalk, created: true };
}

async function upsertRelationInTx(
  tx: Writer,
  input: {
    from_entity_id: string;
    relation_type: string;
    to_entity_id: string;
    attrs_json: JsonObject;
    valid_at: string;
    invalid_at: string | null;
    provenance_json: JsonObject;
    lock_version?: number;
  },
  now: Date,
): Promise<{ before: EntityRelation | null; after: EntityRelation }> {
  checkWindow({ valid_at: input.valid_at, invalid_at: input.invalid_at });
  await activeEntityOrModel(tx, input.from_entity_id);
  await activeEntityOrModel(tx, input.to_entity_id);
  const before = await tx.one<EntityRelation>(TABLE.relations, {
    from_entity_id: input.from_entity_id,
    relation_type: input.relation_type,
    to_entity_id: input.to_entity_id,
    expired_at: null,
  });
  if (before) {
    if (input.lock_version !== undefined && before.lock_version !== input.lock_version) {
      throw new ActionError(409, 'Relation changed. Reload before editing');
    }
    const timestamp = new Date(Math.max(now.getTime(), new Date(before.created_at).getTime() + 1)).toISOString();
    if (!await tx.update(TABLE.relations, { id: before.id, lock_version: before.lock_version, expired_at: null }, { expired_at: timestamp })) {
      throw new ActionError(409, 'Relation changed. Reload before editing');
    }
    const after: EntityRelation = {
      id: randomUUID(),
      from_entity_id: input.from_entity_id,
      relation_type: input.relation_type,
      to_entity_id: input.to_entity_id,
      attrs_json: input.attrs_json,
      valid_at: input.valid_at,
      invalid_at: input.invalid_at,
      created_at: timestamp,
      expired_at: null,
      provenance_json: input.provenance_json,
      lock_version: before.lock_version + 1,
    };
    await tx.insert(TABLE.relations, { ...after });
    return { before, after };
  }
  const after: EntityRelation = {
    id: randomUUID(),
    from_entity_id: input.from_entity_id,
    relation_type: input.relation_type,
    to_entity_id: input.to_entity_id,
    attrs_json: input.attrs_json,
    valid_at: input.valid_at,
    invalid_at: input.invalid_at,
    created_at: now.toISOString(),
    expired_at: null,
    provenance_json: input.provenance_json,
    lock_version: 0,
  };
  await tx.insert(TABLE.relations, { ...after });
  return { before: null, after };
}

async function applyResolutionAction(
  tx: Writer,
  actor: Actor,
  conflict: Conflict,
  payload: ResolutionPayload,
  now: Date,
): Promise<JsonObject | undefined> {
  if (!('action' in payload)) return undefined;
  const occurredAt = now.toISOString();
  switch (payload.action) {
    case 'ignore_false_positive':
      return { resolution_action: 'ignore_false_positive' };

    case 'link_crosswalk': {
      const entity = await activeEntityOrModel(tx, payload.target_entity_id, payload.entity_type);
      const linkUrn = payload.urn ?? conflict.candidate_b_urn;
      const parsed = parseUrnParts(linkUrn);
      const { crosswalk, created } = await ensureCrosswalk(tx, {
        urn: linkUrn,
        entity_id: entity.entity_id,
        entity_type: payload.entity_type ?? entity.entity_type,
        source_system: payload.source_system ?? parsed.source_system,
        native_id: payload.native_id ?? parsed.native_id,
        is_primary: payload.is_primary ?? false,
      });
      await appendAudit(tx, 'resolveConflict.linkCrosswalk', actor, {
        target: entity.entity_id,
        entityType: entity.entity_type,
        before: created ? null : crosswalk,
        after: crosswalk,
      }, { occurred_at: occurredAt, conflict_id: conflict.id, action: 'link_crosswalk' });
      return { resolution_action: 'link_crosswalk', target_entity_id: entity.entity_id, crosswalk_id: crosswalk.id };
    }

    case 'merge_into_entity': {
      const entity = await activeEntityOrModel(tx, payload.target_entity_id, payload.entity_type);
      const linkUrn = payload.urn ?? conflict.candidate_b_urn;
      const parsed = parseUrnParts(linkUrn);
      const { crosswalk } = await ensureCrosswalk(tx, {
        urn: linkUrn,
        entity_id: entity.entity_id,
        entity_type: payload.entity_type ?? entity.entity_type,
        source_system: payload.source_system ?? parsed.source_system,
        native_id: payload.native_id ?? parsed.native_id,
        is_primary: false,
      });
      let relation: EntityRelation | null = null;
      if (payload.relation) {
        const rel = await upsertRelationInTx(tx, {
          from_entity_id: entity.entity_id,
          relation_type: payload.relation.relation_type,
          to_entity_id: payload.relation.to_entity_id,
          attrs_json: payload.relation.attrs_json,
          valid_at: payload.relation.valid_at ?? occurredAt,
          invalid_at: payload.relation.invalid_at ?? null,
          provenance_json: { ...payload.relation.provenance_json, conflict_id: conflict.id },
        }, now);
        relation = rel.after;
      }
      await appendAudit(tx, 'resolveConflict.mergeIntoEntity', actor, {
        target: entity.entity_id,
        entityType: entity.entity_type,
        before: entity,
        after: { entity, crosswalk, relation },
      }, { occurred_at: occurredAt, conflict_id: conflict.id, action: 'merge_into_entity' });
      return {
        resolution_action: 'merge_into_entity',
        target_entity_id: entity.entity_id,
        crosswalk_id: crosswalk.id,
        ...(relation ? { relation_id: relation.id } : {}),
      };
    }

    case 'create_master_entity': {
      const resolvedType = payload.entity.entity_type
        ?? (isEntityType(conflict.entity_type) ? conflict.entity_type : 'product_model');
      requireEditable(resolvedType);
      const validAt = payload.entity.valid_at ?? occurredAt;
      const invalidAt = payload.entity.invalid_at ?? null;
      checkWindow({ valid_at: validAt, invalid_at: invalidAt });
      const entityId = randomUUID();
      const entity: OntologyEntity = {
        id: randomUUID(),
        entity_id: entityId,
        entity_type: resolvedType,
        canonical_code: payload.entity.canonical_code,
        display_name: payload.entity.display_name,
        owner_line: payload.entity.owner_line ?? null,
        status: payload.entity.status ?? 'active',
        attrs_json: payload.entity.attrs_json ?? {},
        valid_at: validAt,
        invalid_at: invalidAt,
        created_at: occurredAt,
        expired_at: null,
        provenance_json: { ...(payload.entity.provenance_json ?? {}), conflict_id: conflict.id },
        lock_version: 0,
      };
      await tx.insert(TABLE.entities, { ...entity });
      const primaryUrn = payload.urn ?? conflict.candidate_a_urn;
      const parsedPrimary = parseUrnParts(primaryUrn);
      const { crosswalk } = await ensureCrosswalk(tx, {
        urn: primaryUrn,
        entity_id: entityId,
        entity_type: resolvedType,
        source_system: payload.source_system ?? parsedPrimary.source_system,
        native_id: payload.native_id ?? parsedPrimary.native_id,
        is_primary: true,
      });
      let secondaryCrosswalk: Crosswalk | null = null;
      if (payload.link_urn && payload.link_urn !== primaryUrn) {
        const parsedSec = parseUrnParts(payload.link_urn);
        secondaryCrosswalk = (await ensureCrosswalk(tx, {
          urn: payload.link_urn,
          entity_id: entityId,
          entity_type: resolvedType,
          source_system: parsedSec.source_system,
          native_id: parsedSec.native_id,
          is_primary: false,
        })).crosswalk;
      }
      let relation: EntityRelation | null = null;
      if (payload.relation) {
        const rel = await upsertRelationInTx(tx, {
          from_entity_id: entityId,
          relation_type: payload.relation.relation_type,
          to_entity_id: payload.relation.to_entity_id,
          attrs_json: payload.relation.attrs_json,
          valid_at: payload.relation.valid_at ?? occurredAt,
          invalid_at: payload.relation.invalid_at ?? null,
          provenance_json: { ...payload.relation.provenance_json, conflict_id: conflict.id },
        }, now);
        relation = rel.after;
      }
      await appendAudit(tx, 'resolveConflict.createMasterEntity', actor, {
        target: entityId,
        entityType: resolvedType,
        before: null,
        after: { entity, crosswalk, secondary_crosswalk: secondaryCrosswalk, relation },
      }, { occurred_at: occurredAt, conflict_id: conflict.id, action: 'create_master_entity' });
      return {
        resolution_action: 'create_master_entity',
        created_entity_id: entityId,
        crosswalk_id: crosswalk.id,
        ...(relation ? { relation_id: relation.id } : {}),
      };
    }
  }
}

export class OntologyService {
  constructor(
    private readonly store: Store,
    private readonly confirmationRequired: boolean,
    private readonly clock: () => Date = () => new Date(),
    private readonly policyGate = new PolicyGateRegistry(),
  ) {}

  async listLockedNodes(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, ...where } = parse(lockedNodesQuery, input);
    return page<LockedNode>(this.store, TABLE.lockedNodes, { limit, offset }, where,
      [['target_kind', 'ASC'], ['target_key', 'ASC']]);
  }

  async setNodeLock(actor: Actor, input: unknown) {
    requireRole(actor, ROLE.admin);
    const { active, lock_reason, lock_version, ...target } = parse(setNodeLockInput, input);
    return this.store.write(async tx => {
      const before = await tx.one<LockedNode>(TABLE.lockedNodes, target);
      const reason = lock_reason ?? before?.lock_reason;
      const stale = before ? before.lock_version !== lock_version : !active || (lock_version ?? 0) !== 0;
      if (!reason || stale) {
        throw new ActionError(409, 'Node lock changed. Reload before editing');
      }
      const row: LockedNode = {
        ...target, id: before?.id ?? randomUUID(), active, lock_reason: reason,
        locked_by: actor.id, locked_at: this.clock().toISOString(), lock_version: before ? before.lock_version + 1 : 0,
      };
      if (before) {
        if (!await tx.update(TABLE.lockedNodes, { id: before.id, lock_version }, { ...row })) {
          throw new ActionError(409, 'Node lock changed. Reload before editing');
        }
      } else {
        await tx.insert(TABLE.lockedNodes, { ...row });
      }
      await appendAudit(tx, 'setNodeLock', actor, {
        target: row.id, entityType: 'locked_node', before: before && digest(before), after: digest(row),
      }, { ...target, active, lock_version: row.lock_version, occurred_at: row.locked_at });
      return row;
    });
  }

  listConflicts(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, include_total, ...where } = parse(conflictsQuery, input);
    return page<Conflict>(this.store, TABLE.conflicts, { offset, limit, include_total }, where, [['id', 'ASC']]);
  }

  listCrosswalk(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, include_total, ...where } = parse(crosswalkQuery, input);
    return page<Crosswalk>(this.store, TABLE.crosswalk, { offset, limit, include_total }, where, [['urn', 'ASC']]);
  }

  listEntities(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    return listEntitiesPage(this.store, input);
  }

  listRelations(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, include_expired, ...filters } = parse(relationsQuery, input);
    const where: Record<string, unknown> = { ...filters };
    if (!include_expired) where.expired_at = null;
    return page<EntityRelation>(this.store, TABLE.relations, { offset, limit }, where, [['relation_type', 'ASC'], ['id', 'ASC']]);
  }

  listSyncRuns(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, ...where } = parse(syncRunsQuery, input);
    return page<SyncRun>(this.store, TABLE.syncRuns, { offset, limit }, where, [['started_at', 'DESC'], ['id', 'ASC']]);
  }

  async getEntity360(actor: Actor, input: unknown): Promise<Entity360> {
    requireRole(actor, ...READ_ROLES);
    const query = parse(entity360Query, input);
    let entityId = query.entity_id;
    if (!entityId && query.urn) {
      const cw = await this.store.one<Crosswalk>(TABLE.crosswalk, { urn: query.urn });
      if (!cw) throw new ActionError(404, 'Entity is unavailable');
      entityId = cw.entity_id;
    }
    const entity = await activeEntityOrModel(this.store, entityId!);
    const crosswalks = await this.store.list<Crosswalk>(TABLE.crosswalk, { entity_id: entity.entity_id }, [['urn', 'ASC']], 200, 0);
    const outgoing_relations = await this.store.list<EntityRelation>(
      TABLE.relations, { from_entity_id: entity.entity_id, expired_at: null }, [['relation_type', 'ASC'], ['id', 'ASC']], 200, 0,
    );
    const incoming_relations = await this.store.list<EntityRelation>(
      TABLE.relations, { to_entity_id: entity.entity_id, expired_at: null }, [['relation_type', 'ASC'], ['id', 'ASC']], 200, 0,
    );
    const urnSet = new Set(crosswalks.map((row) => row.urn));
    const candidates = urnSet.size
      ? await this.store.list<Conflict>(TABLE.conflicts, { entity_type: entity.entity_type }, [['id', 'ASC']], 500, 0)
      : [];
    const open_conflicts = candidates.filter((row) =>
      row.state !== 'resolved' && (urnSet.has(row.candidate_a_urn) || urnSet.has(row.candidate_b_urn)));
    const auditRows = actor.roles.some(role => AUDIT_ROLES.includes(role))
      ? await this.store.list<AuditEntry>(TABLE.audit, { target_entity_id: entity.entity_id }, DESC, 20, 0)
      : [];
    const recent_audit = auditRows.map((entry) => ({ ...entry, seq_id: String(entry.seq_id) }));
    const relations = await describeRelations(this.store, entity, outgoing_relations, incoming_relations);
    return { entity, crosswalks, ...relations, open_conflicts, recent_audit };
  }

  async listAudit(actor: Actor, input: unknown): Promise<Page<AuditEntry>> {
    requireRole(actor, ROLE.admin, ROLE.steward, ROLE.reviewer, ROLE.reader);
    const { limit, offset, target_entity_id, target_entity_type } = parse(auditQuery, input);
    const where: Record<string, unknown> = {};
    if (target_entity_id) {
      where.target_entity_type = target_entity_type ?? 'conflict';
      where.target_entity_id = target_entity_id;
    } else if (target_entity_type) {
      where.target_entity_type = target_entity_type;
    }
    const result = await page<AuditEntry>(this.store, TABLE.audit, { offset, limit }, where, DESC);
    return { ...result, items: result.items.map((entry) => ({ ...entry, seq_id: String(entry.seq_id) })) };
  }

  async ingestBatch(actor: Actor, input: unknown): Promise<IngestBatchResult> {
    requireRole(actor, ROLE.admin, ROLE.steward, ROLE.integration);
    const payload = parse(ingestBatchInput, input);
    if (isProjectionType(payload.entity_type)) requireRole(actor, ROLE.integration);
    try {
      return await this.store.write(async (tx) => {
        const now = this.clock();
        const result = await runIngestBatch(tx, actor, payload, now);
        await appendAudit(tx, 'ingestBatch', actor, {
          target: result.sync_run.id,
          entityType: payload.entity_type,
          before: null,
          after: result.sync_run,
        }, {
          occurred_at: now.toISOString(),
          source_system: payload.source_system,
          watermark_value: payload.watermark_value ?? null,
          relations_upserted: result.relations_upserted,
          skipped_duplicates: result.skipped_duplicates,
        });
        return result;
      });
    } catch (error) {
      if (isDuplicate(error)) throw new ActionError(409, 'An existing record already uses this identity');
      throw error;
    }
  }

  async issue(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { operation, payload, ownerOverride } = parse(issueInput, input);
    const command = this.command(operation, actor, payload);
    const binding = bindConfirmation(actor, operation, command.target, payload, ownerOverride);
    return this.store.write(async (tx) => {
      const now = this.clock();
      const confirmation = await issueConfirmation(tx, binding, now);
      // Confirmation actions never persist the raw token or request payload in the audit log.
      await appendAudit(tx, 'issueConfirmation', actor, {
        target: command.target, entityType: 'confirmation', before: null, after: { expires_at: confirmation.expires_at },
      }, { operation, payload_hash: binding.payload_hash, occurred_at: now.toISOString() });
      return confirmation;
    });
  }

  async execute(operation: Mutation, actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { payload, confirmation, ownerOverride } = parse(executeInput, input);
    const command = this.command(operation, actor, payload);
    const binding = bindConfirmation(actor, operation, command.target, payload, ownerOverride);
    const needsToken = this.confirmationRequired || Boolean(confirmation || ownerOverride);
    const entityId = command.entityId ?? command.target;
    // External engines must not hold the global audit write lock. Recheck the
    // binding inside the transaction in case the token expired or was consumed.
    const version = this.policyGate.version;
    const gated = this.policyGate.enabled;
    if (gated && needsToken) await checkConfirmation(this.store, confirmation, binding, this.clock());
    const policy = gated ? await this.policyGate.evaluate({
      actionType: operation, entityType: command.entityType, entityId, actor, payload: command.payload,
    }) : undefined;
    // A manual exception does not turn an evaluator's denial into a proof of approval.
    const evidence_grade = policy && (policy.passed || !ownerOverride) ? policy.evidence_grade : 'certified_rule';
    try {
      const outcome = await this.store.write(async (tx) => {
        const now = this.clock();
        const tokenHash = needsToken ? await checkConfirmation(tx, confirmation, binding, now) : undefined;
        if (version !== this.policyGate.version) throw new ActionError(409, 'Policy configuration changed');
        const trace: JsonObject = {
          evidence_grade, occurred_at: now.toISOString(), payload_hash: binding.payload_hash, confirmed: Boolean(confirmation),
          ...(policy && { policyGate: asJson(policy) }),
          ...(ownerOverride && { ownerOverride }),
        };
        if (policy && !policy.passed && !ownerOverride) {
          await appendAudit(tx, 'policyGateBlocked', actor, {
            target: entityId, entityType: command.entityType, before: null, after: null,
          }, { ...trace, operation });
          return null;
        }
        if (tokenHash) await consumeConfirmation(tx, tokenHash, now);
        const result = await command.run(tx, now);
        await appendAudit(tx, operation, actor, result, trace);
        return result;
      });
      // Throw only after committing the denial record.
      if (!outcome) {
        throw Object.assign(new ActionError(409, 'Policy gate blocked this action'), { evidence_grade });
      }
      return { ...outcome.after, evidence_grade };
    } catch (error) {
      if (isDuplicate(error)) throw new ActionError(409, 'An existing record already uses this identity');
      throw error;
    }
  }

  private command(operation: Mutation, actor: Actor, input: unknown): Command {
    switch (operation) {
      case 'submitConflict': {
        requireRole(actor, ROLE.admin, ROLE.steward, ROLE.integration);
        const supplied = parse(mutations.submitConflict, input);
        const { entity_type, conflict_kind, assignee_role, auto_assign } = supplied;
        const [first, second] = [supplied.candidate_a_urn, supplied.candidate_b_urn].sort();
        const pair = { entity_type, conflict_kind, candidate_a_urn: first!, candidate_b_urn: second! };
        const { submitted_by_role: _ignoredRole, ...cleanProvenance } = supplied.provenance_json;
        const provenance: JsonObject = actor.roles.includes(ROLE.integration) && !actor.id.startsWith('system:')
          ? { ...cleanProvenance, submitted_by_role: ROLE.integration }
          : cleanProvenance;
        const evidence = {
          ...pair,
          match_probability: supplied.match_probability,
          waterfall_weights_json: supplied.waterfall_weights_json,
          provenance_json: provenance,
        };
        const statement_hash = statementHash(evidence);
        const initialState = auto_assign ? 'assigned' as const : 'new' as const;
        const initialAssignee = auto_assign ? (assignee_role ?? ROLE.steward) : null;
        return { target: digest(pair), entityType: 'conflict', payload: supplied, run: async (tx) => {
          const previous = await tx.one<Conflict>(TABLE.conflicts, pair);
          if (previous?.statement_hash === statement_hash) {
            return { target: previous.id, entityType: 'conflict', before: previous, after: previous, trace: { duplicate: true } };
          }
          if (previous && previous.state !== 'resolved' &&
            previous.created_by_user_id !== actor.id && !actor.roles.includes(ROLE.admin)) {
            throw new ActionError(409, 'The open conflict already has a different submitter');
          }
          const after: Conflict = {
            ...evidence, id: previous?.id ?? randomUUID(), state: initialState, statement_hash, assignee_role: initialAssignee,
            created_by_user_id: actor.id, decided_by_user_id: null, decision_action: null,
            resolution_payload_json: null, lock_version: previous ? previous.lock_version + 1 : 0,
          };
          if (previous) {
            if (!await tx.update(TABLE.conflicts, { id: previous.id, lock_version: previous.lock_version }, { ...after })) {
              throw new ActionError(409, 'Conflict changed. Reload before submitting');
            }
          } else {
            await tx.insert(TABLE.conflicts, { ...after });
          }
          return { target: after.id, entityType: 'conflict', before: previous, after };
        }};
      }
      case 'applyConflictAction': {
        const change = parse(mutations.applyConflictAction, input);
        const intake = change.transition === 'ack' || change.transition === 'assign';
        requireRole(actor, ROLE.admin, ROLE.steward, ...(intake ? [] : [ROLE.reviewer]));
        return { target: change.id, entityType: 'conflict', payload: change, run: async (tx, now) => {
          const row = await tx.one<Conflict>(TABLE.conflicts, { id: change.id });
          if (!row) throw new ActionError(404, 'Conflict was not found');
          const { id, lock_version, statement_hash } = row;
          const after = conflictTransition(actor, row, change);
          if (!await tx.update(TABLE.conflicts, { id, lock_version, statement_hash }, { ...after })) {
            throw new ActionError(409, 'Conflict changed. Reload before continuing');
          }
          const actionTrace = change.transition === 'resolve'
            ? await applyResolutionAction(tx, actor, row, change.resolution_payload_json, now)
            : undefined;
          return {
            target: id,
            entityType: 'conflict',
            before: row,
            after,
            trace: { transition: change.transition, statement_hash, ...actionTrace },
          };
        }};
      }
      case 'registerModel': {
        requireRole(actor, ROLE.admin, ROLE.steward);
        const payload = parse(mutations.registerModel, input);
        const { urn, source_system, native_id, product } = payload;
        checkWindow(product);
        return { target: urn, entityType: 'product_model', payload, run: async (tx, now) => {
          const entity_id = randomUUID();
          const model = { id: entity_id, entity_id, ...product, lock_version: 0, created_at: now.toISOString(), expired_at: null };
          const crosswalk = { id: randomUUID(), urn, entity_id, entity_type: 'product_model', source_system, native_id, is_primary: true };
          await tx.insert(TABLE.models, model);
          await tx.insert(TABLE.crosswalk, crosswalk);
          return { target: entity_id, entityType: 'product_model', before: null, after: { model, crosswalk } };
        }};
      }
      case 'reviseModel': {
        requireRole(actor, ROLE.admin, ROLE.steward);
        const payload = parse(mutations.reviseModel, input);
        const { entity_id, lock_version, product } = payload;
        checkWindow(product);
        return { target: entity_id, entityType: 'product_model', payload, run: async (tx, now) => {
          const before = await activeModel(tx, entity_id);
          if (before.lock_version !== lock_version) throw new ActionError(409, 'Product model changed. Reload before editing');
          const timestamp = new Date(Math.max(now.getTime(), new Date(before.created_at).getTime() + 1)).toISOString();
          if (!await tx.update(TABLE.models, { id: before.id, lock_version, expired_at: null }, { expired_at: timestamp })) {
            throw new ActionError(409, 'Product model changed. Reload before editing');
          }
          const after = { id: randomUUID(), entity_id, ...product, created_at: timestamp, expired_at: null, lock_version: lock_version + 1 };
          await tx.insert(TABLE.models, after);
          return { target: entity_id, entityType: 'product_model', before, after };
        }};
      }
      case 'registerCrosswalk': {
        requireRole(actor, ROLE.admin, ROLE.steward);
        const alias = parse(mutations.registerCrosswalk, input);
        return { target: alias.urn, entityType: alias.entity_type, entityId: alias.entity_id, payload: alias, run: async (tx) => {
          await activeEntityOrModel(tx, alias.entity_id, alias.entity_type);
          const after = { id: randomUUID(), ...alias, is_primary: false };
          await tx.insert(TABLE.crosswalk, after);
          return { target: alias.entity_id, entityType: alias.entity_type, before: null, after };
        }};
      }
      case 'registerSkuLink': {
        requireRole(actor, ROLE.admin, ROLE.steward);
        const link = parse(mutations.registerSkuLink, input);
        const { model_id, source_system, source_sku } = link;
        checkWindow(link);
        const target = digest({ model_id, source_system, source_sku });
        return { target, entityType: 'sku_link', payload: link, run: async (tx, now) => {
          await activeModel(tx, model_id);
          const previous = await tx.one<{ id: string; created_at: string }>(TABLE.links, { source_system, source_sku, expired_at: null });
          const timestamp = new Date(Math.max(now.getTime(), previous ? new Date(previous.created_at).getTime() + 1 : 0)).toISOString();
          if (previous && !await tx.update(TABLE.links, { id: previous.id, expired_at: null }, { expired_at: timestamp })) {
            throw new ActionError(409, 'SKU link changed. Reload before editing');
          }
          const after = { id: randomUUID(), ...link, created_at: timestamp, expired_at: null };
          await tx.insert(TABLE.links, after);
          return { target: after.id, entityType: 'sku_link', before: previous, after };
        }};
      }
      case 'upsertEntity': {
        requireRole(actor, ROLE.admin, ROLE.steward, ROLE.integration);
        const payload = parse(mutations.upsertEntity, input);
        requireEditable(payload.entity_type);
        checkWindow(payload);
        const target = payload.entity_id ?? digest({ entity_type: payload.entity_type, canonical_code: payload.canonical_code });
        return { target, entityType: payload.entity_type, payload, run: async (tx, now) => {
          const before = payload.entity_id
            ? await tx.one<OntologyEntity>(TABLE.entities, { entity_id: payload.entity_id, expired_at: null })
            : await tx.one<OntologyEntity>(TABLE.entities, {
              entity_type: payload.entity_type, canonical_code: payload.canonical_code, expired_at: null,
            });
          let after: OntologyEntity;
          if (before) {
            requireEditable(before.entity_type);
            if (payload.lock_version !== undefined && before.lock_version !== payload.lock_version) {
              throw new ActionError(409, 'Entity changed. Reload before editing');
            }
            const timestamp = new Date(Math.max(now.getTime(), new Date(before.created_at).getTime() + 1)).toISOString();
            if (!await tx.update(TABLE.entities, { id: before.id, lock_version: before.lock_version, expired_at: null }, { expired_at: timestamp })) {
              throw new ActionError(409, 'Entity changed. Reload before editing');
            }
            after = {
              id: randomUUID(),
              entity_id: before.entity_id,
              entity_type: payload.entity_type,
              canonical_code: payload.canonical_code,
              display_name: payload.display_name,
              owner_line: payload.owner_line,
              status: payload.status,
              attrs_json: payload.attrs_json,
              valid_at: payload.valid_at,
              invalid_at: payload.invalid_at,
              created_at: timestamp,
              expired_at: null,
              provenance_json: payload.provenance_json,
              lock_version: before.lock_version + 1,
            };
            await tx.insert(TABLE.entities, { ...after });
          } else {
            const entityId = payload.entity_id ?? randomUUID();
            after = {
              id: randomUUID(),
              entity_id: entityId,
              entity_type: payload.entity_type,
              canonical_code: payload.canonical_code,
              display_name: payload.display_name,
              owner_line: payload.owner_line,
              status: payload.status,
              attrs_json: payload.attrs_json,
              valid_at: payload.valid_at,
              invalid_at: payload.invalid_at,
              created_at: now.toISOString(),
              expired_at: null,
              provenance_json: payload.provenance_json,
              lock_version: 0,
            };
            await tx.insert(TABLE.entities, { ...after });
          }
          if (payload.urn) {
            const parsed = parseUrnParts(payload.urn);
            await ensureCrosswalk(tx, {
              urn: payload.urn,
              entity_id: after.entity_id,
              entity_type: after.entity_type,
              source_system: payload.source_system ?? parsed.source_system,
              native_id: payload.native_id ?? parsed.native_id,
              is_primary: !before,
            });
          }
          return { target: after.entity_id, entityType: after.entity_type, before, after };
        }};
      }
      case 'upsertRelation': {
        requireRole(actor, ROLE.admin, ROLE.steward, ROLE.integration);
        const payload = parse(mutations.upsertRelation, input);
        checkWindow(payload);
        const target = digest({
          from_entity_id: payload.from_entity_id,
          relation_type: payload.relation_type,
          to_entity_id: payload.to_entity_id,
        });
        return { target, entityType: 'entity_relation', payload, run: async (tx, now) => {
          const { before, after } = await upsertRelationInTx(tx, payload, now);
          return { target: after.id, entityType: 'entity_relation', before, after };
        }};
      }
    }
  }
}
