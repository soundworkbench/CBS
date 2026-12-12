import { randomUUID } from 'node:crypto';
import type { AuditEntry, Conflict, Crosswalk, Json, JsonObject, Page } from '../contracts';
import { ActionError, READ_ROLES, requireRole, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { conflictTransition, statementHash } from './conflict-workflow';
import { bindConfirmation, consumeConfirmation, issueConfirmation } from './confirmations';
import { digest, hashAuditEntry } from './integrity';
import type { Reader, Store, Writer } from './store';
import {
  auditQuery, conflictsQuery, crosswalkQuery, executeInput, issueInput, mutations, parse,
  type Mutation, type MutationPayload,
} from './validation';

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
interface Command {
  target: string;
  run: (tx: Writer, now: Date) => Promise<WriteResult>;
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

async function appendAudit(tx: Writer, action: string, actor: Actor, result: WriteResult, trace: JsonObject) {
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
  store: Reader, table: typeof TABLE[keyof typeof TABLE], query: { offset: number; limit: number },
  where: Record<string, unknown>, order: string[][],
): Promise<Page<T>> {
  const items = await store.list<T>(table, where, order, query.limit + 1, query.offset);
  return { items: items.slice(0, query.limit), nextOffset: items.length > query.limit ? query.offset + query.limit : null };
}

async function activeModel(tx: Reader, entity_id: string) {
  const row = await tx.one<ModelRevision>(TABLE.models, { entity_id, expired_at: null });
  if (!row) throw new ActionError(404, 'Product model is unavailable');
  return row;
}

export class OntologyService {
  constructor(
    private readonly store: Store,
    private readonly confirmationRequired: boolean,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  listConflicts(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, ...where } = parse(conflictsQuery, input);
    return page<Conflict>(this.store, TABLE.conflicts, { offset, limit }, where, [['id', 'ASC']]);
  }

  listCrosswalk(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { limit, offset, ...where } = parse(crosswalkQuery, input);
    return page<Crosswalk>(this.store, TABLE.crosswalk, { offset, limit }, where, [['urn', 'ASC']]);
  }

  async listAudit(actor: Actor, input: unknown): Promise<Page<AuditEntry>> {
    requireRole(actor, ROLE.admin, ROLE.steward, ROLE.reviewer, ROLE.reader);
    const { limit, offset, target_entity_id } = parse(auditQuery, input);
    const result = await page<AuditEntry>(this.store, TABLE.audit, { offset, limit },
      target_entity_id ? { target_entity_type: 'conflict', target_entity_id } : {}, DESC);
    return { ...result, items: result.items.map((entry) => ({ ...entry, seq_id: String(entry.seq_id) })) };
  }

  async issue(actor: Actor, input: unknown) {
    const { operation, payload } = parse(issueInput, input);
    const command = this.command(operation, actor, payload);
    const binding = bindConfirmation(actor.id, operation, command.target, payload);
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
    const { payload, confirmation } = parse(executeInput, input);
    const command = this.command(operation, actor, payload);
    const binding = bindConfirmation(actor.id, operation, command.target, payload);
    try {
      return await this.store.write(async (tx) => {
        const now = this.clock();
        if (this.confirmationRequired || confirmation) await consumeConfirmation(tx, confirmation, binding, now);
        const result = await command.run(tx, now);
        await appendAudit(tx, operation, actor, result, {
          occurred_at: now.toISOString(), payload_hash: binding.payload_hash, confirmed: Boolean(confirmation),
        });
        return result.after;
      });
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
        const { entity_type, conflict_kind } = supplied;
        const [first, second] = [supplied.candidate_a_urn, supplied.candidate_b_urn].sort();
        const pair = { entity_type, conflict_kind, candidate_a_urn: first!, candidate_b_urn: second! };
        const evidence = { ...supplied, ...pair };
        const statement_hash = statementHash(evidence);
        return { target: digest(pair), run: async (tx) => {
          const previous = await tx.one<Conflict>(TABLE.conflicts, pair);
          if (previous?.statement_hash === statement_hash) {
            return { target: previous.id, entityType: 'conflict', before: previous, after: previous, trace: { duplicate: true } };
          }
          if (previous && previous.state !== 'resolved' &&
            previous.created_by_user_id !== actor.id && !actor.roles.includes(ROLE.admin)) {
            throw new ActionError(409, 'The open conflict already has a different submitter');
          }
          const after: Conflict = {
            ...evidence, id: previous?.id ?? randomUUID(), state: 'new', statement_hash, assignee_role: null,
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
        return { target: change.id, run: async (tx) => {
          const row = await tx.one<Conflict>(TABLE.conflicts, { id: change.id });
          if (!row) throw new ActionError(404, 'Conflict was not found');
          const { id, lock_version, statement_hash } = row;
          const after = conflictTransition(actor, row, change);
          if (!await tx.update(TABLE.conflicts, { id, lock_version, statement_hash }, { ...after })) {
            throw new ActionError(409, 'Conflict changed. Reload before continuing');
          }
          return { target: id, entityType: 'conflict', before: row, after, trace: { transition: change.transition, statement_hash } };
        }};
      }
      case 'registerModel': {
        requireRole(actor, ROLE.admin, ROLE.steward);
        const { urn, source_system, native_id, product } = parse(mutations.registerModel, input);
        checkWindow(product);
        return { target: urn, run: async (tx, now) => {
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
        const { entity_id, lock_version, product } = parse(mutations.reviseModel, input);
        checkWindow(product);
        return { target: entity_id, run: async (tx, now) => {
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
        return { target: alias.urn, run: async (tx) => {
          await activeModel(tx, alias.entity_id);
          const after = { id: randomUUID(), ...alias, is_primary: false };
          await tx.insert(TABLE.crosswalk, after);
          return { target: alias.entity_id, entityType: 'product_model', before: null, after };
        }};
      }
      case 'registerSkuLink': {
        requireRole(actor, ROLE.admin, ROLE.steward);
        const link = parse(mutations.registerSkuLink, input);
        const { model_id, source_system, source_sku } = link;
        checkWindow(link);
        return { target: digest({ model_id, source_system, source_sku }), run: async (tx, now) => {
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
    }
  }
}
