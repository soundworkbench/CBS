import { z } from 'zod';
import { CONFLICT_STATES, ENTITY_TYPES, NODE_KINDS, type Json, type JsonObject } from '../contracts';
import { ActionError, ROLE } from './authorization';

export const key = z.string().trim().min(1).max(180);
const id = z.string().uuid();
const urn = z.string().min(7).max(255).regex(/^urn:[a-zA-Z0-9][a-zA-Z0-9-]*:[!-~]+$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const version = z.number().int().min(0).max(2_147_483_646);
const probability = z.number().finite().min(0).max(1);
const isoTime = z.string().datetime({ offset: true }).transform((date) => new Date(date).toISOString());
const json: z.ZodType<Json> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string().max(4_000),
  z.array(json).max(100), z.record(z.string().max(100), json),
]));
const safeJsonKey = z.string().min(1).max(100).refine((name) => ![
  '__proto__', 'constructor', 'prototype',
].includes(name));
export const jsonObject: z.ZodType<JsonObject> = z.record(safeJsonKey, json);

function assertPayloadBounds(value: unknown) {
  const pending = [{ value, depth: 0 }];
  let nodes = 0;
  let bytes = 0;
  while (pending.length) {
    const entry = pending.pop()!;
    if (++nodes > 8_000 || entry.depth > 12) throw new ActionError(400, 'Request is too complex');
    if (typeof entry.value === 'string') bytes += Buffer.byteLength(entry.value);
    if (entry.value && typeof entry.value === 'object') {
      for (const [key, value] of Object.entries(entry.value)) {
        if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new ActionError(400, 'Invalid object key');
        bytes += Buffer.byteLength(key);
        pending.push({ value, depth: entry.depth + 1 });
      }
    }
    if (bytes > 256_000 || pending.length > 8_000) throw new ActionError(400, 'Request is too large');
  }
}

export function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  assertPayloadBounds(value);
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new ActionError(400, 'Invalid input: ' + result.error.issues.map((issue) => issue.path.join('.') || 'request').join(', '));
  }
  return result.data;
}

const conflictKind = z.enum(['fixed', 'time_varying']);
const entityType = z.enum(ENTITY_TYPES);
const displayName = z.string().trim().min(1).max(250);
const weights = z.record(safeJsonKey, z.number().finite());
const assigneeRole = z.enum([ROLE.reviewer, ROLE.steward]);
const conflict = z.object({
  entity_type: key,
  conflict_kind: conflictKind,
  candidate_a_urn: urn,
  candidate_b_urn: urn,
  match_probability: probability,
  waterfall_weights_json: weights,
  provenance_json: jsonObject.default({}),
  assignee_role: assigneeRole.optional(),
  auto_assign: z.boolean().optional(),
}).strict().refine((values) => values.candidate_a_urn !== values.candidate_b_urn, {
  path: ['candidate_b_urn'], message: 'Candidates must be distinct',
});

const temporal = {
  valid_at: isoTime,
  invalid_at: isoTime.nullable().default(null),
};
const commonTransition = { id, lock_version: version, statement_hash: hash };
const reasonText = z.string().trim().min(1).max(500);
const reason = z.object({ reason: reasonText }).strict();
const resolutionRelation = z.object({
  relation_type: key,
  to_entity_id: id,
  attrs_json: jsonObject.default({}),
  valid_at: isoTime.optional(),
  invalid_at: isoTime.nullable().optional(),
  provenance_json: jsonObject.default({}),
}).strict();
const resolutionPayload = z.union([
  reason,
  z.discriminatedUnion('action', [
    z.object({
      reason: reasonText,
      action: z.literal('ignore_false_positive'),
    }).strict(),
    z.object({
      reason: reasonText,
      action: z.literal('merge_into_entity'),
      target_entity_id: id,
      urn: urn.optional(),
      entity_type: entityType.optional(),
      source_system: key.optional(),
      native_id: key.optional(),
      relation: resolutionRelation.optional(),
    }).strict(),
    z.object({
      reason: reasonText,
      action: z.literal('create_master_entity'),
      entity: z.object({
        entity_type: entityType.optional(),
        canonical_code: key,
        display_name: displayName,
        owner_line: key.nullable().optional(),
        status: key.optional(),
        attrs_json: jsonObject.optional(),
        valid_at: isoTime.optional(),
        invalid_at: isoTime.nullable().optional(),
        provenance_json: jsonObject.optional(),
      }).strict(),
      urn: urn.optional(),
      source_system: key.optional(),
      native_id: key.optional(),
      link_urn: urn.optional(),
      relation: resolutionRelation.optional(),
    }).strict(),
    z.object({
      reason: reasonText,
      action: z.literal('link_crosswalk'),
      target_entity_id: id,
      urn: urn.optional(),
      entity_type: entityType.optional(),
      source_system: key.optional(),
      native_id: key.optional(),
      is_primary: z.boolean().optional(),
    }).strict(),
  ]),
]);
const product = z.object({
  model_code: key,
  product_line: key,
  status: key,
  sap_code: key.nullable().default(null),
  planning_node_key: key.nullable().default(null),
  rd_product_tree_key: key.nullable().default(null),
  ...temporal,
  provenance_json: jsonObject.default({}),
}).strict();

export const mutations = {
  submitConflict: conflict,
  applyConflictAction: z.discriminatedUnion('transition', [
    z.object({ ...commonTransition, transition: z.literal('ack') }).strict(),
    z.object({ ...commonTransition, transition: z.literal('assign'), assignee_role: assigneeRole }).strict(),
    z.object({ ...commonTransition, transition: z.literal('resolve'), resolution_payload_json: resolutionPayload }).strict(),
    z.object({ ...commonTransition, transition: z.literal('reject'), resolution_payload_json: reason }).strict(),
    z.object({ ...commonTransition, transition: z.literal('undo') }).strict(),
  ]),
  registerModel: z.object({
    urn, source_system: key, native_id: key, product,
  }).strict(),
  reviseModel: z.object({
    entity_id: id, lock_version: version, product,
  }).strict(),
  registerCrosswalk: z.object({
    urn, entity_id: id, entity_type: entityType, source_system: key, native_id: key,
  }).strict(),
  registerSkuLink: z.object({
    model_id: id, source_system: key, source_sku: key, sap_code: key.nullable().default(null),
    match_confidence: probability, match_method: key, provenance_json: jsonObject.default({}), ...temporal,
  }).strict(),
  upsertEntity: z.object({
    entity_id: id.optional(),
    entity_type: entityType,
    canonical_code: key,
    display_name: displayName,
    owner_line: key.nullable().default(null),
    status: key.default('active'),
    attrs_json: jsonObject.default({}),
    ...temporal,
    provenance_json: jsonObject.default({}),
    lock_version: version.optional(),
    urn: urn.optional(),
    source_system: key.optional(),
    native_id: key.optional(),
  }).strict(),
  upsertRelation: z.object({
    from_entity_id: id,
    relation_type: key,
    to_entity_id: id,
    attrs_json: jsonObject.default({}),
    ...temporal,
    provenance_json: jsonObject.default({}),
    lock_version: version.optional(),
  }).strict().refine((values) => values.from_entity_id !== values.to_entity_id, {
    path: ['to_entity_id'], message: 'Relation endpoints must be distinct',
  }),
};
export type Mutation = keyof typeof mutations;
export type MutationPayload<M extends Mutation> = z.output<typeof mutations[M]>;
export type ResolutionPayload = z.output<typeof resolutionPayload>;
const operations = [
  'submitConflict', 'applyConflictAction', 'registerModel', 'reviseModel',
  'registerCrosswalk', 'registerSkuLink', 'upsertEntity', 'upsertRelation',
] as const satisfies readonly Mutation[];
const ownerOverride = reason.optional();
export const issueInput = z.object({ operation: z.enum(operations), payload: z.unknown(), ownerOverride }).strict();
export const executeInput = z.object({
  payload: z.unknown(), confirmation: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(), ownerOverride,
}).strict();
export const page = { offset: z.coerce.number().int().min(0).max(100_000).default(0), limit: z.coerce.number().int().min(1).max(100).default(30) };
const countedPage = { ...page, include_total: z.boolean().optional() };
export const conflictsQuery = z.object({ ...countedPage, state: z.enum(CONFLICT_STATES).optional(), conflict_kind: conflictKind.optional(), entity_type: key.optional() }).strict();
export const crosswalkQuery = z.object({ ...countedPage, urn: urn.optional(), entity_id: id.optional(), entity_type: entityType.optional(), source_system: key.optional() }).strict();
export const auditQuery = z.object({ ...page, target_entity_id: id.optional(), target_entity_type: key.optional() }).strict();
export const entitiesQuery = z.object({
  ...countedPage,
  includeAttributes: z.boolean().optional(),
  keyword: displayName.optional(),
  entity_type: entityType.optional(),
  canonical_code: key.optional(),
  status: key.optional(),
  owner_line: key.optional(),
  include_expired: z.boolean().optional(),
}).strict();
export const entity360Query = z.object({
  entity_id: id.optional(),
  urn: urn.optional(),
}).strict().refine((values) => Boolean(values.entity_id || values.urn), {
  path: ['entity_id'], message: 'Provide entity_id or urn',
});
export const relationsQuery = z.object({
  ...page,
  from_entity_id: id.optional(),
  to_entity_id: id.optional(),
  relation_type: key.optional(),
  include_expired: z.boolean().optional(),
}).strict();
export const syncRunsQuery = z.object({
  ...page,
  source_system: key.optional(),
  entity_type: entityType.optional(),
  status: z.enum(['running', 'completed', 'failed']).optional(),
}).strict();
const ingestItemSchema = z.object({
  urn,
  native_id: key,
  canonical_code: key,
  display_name: displayName,
  owner_line: key.nullable().default(null),
  status: key.default('active'),
  attrs_json: jsonObject.default({}),
  aliases: z.array(key).max(20).optional(),
  valid_at: isoTime.optional(),
  invalid_at: isoTime.nullable().optional(),
  provenance_json: jsonObject.default({}),
}).strict();
const ingestRelationSchema = z.object({
  from_urn: urn.optional(),
  from_entity_id: id.optional(),
  relation_type: key,
  to_urn: urn.optional(),
  to_entity_id: id.optional(),
  attrs_json: jsonObject.default({}),
  valid_at: isoTime.optional(),
  invalid_at: isoTime.nullable().optional(),
  provenance_json: jsonObject.default({}),
}).strict().refine((values) => Boolean((values.from_urn || values.from_entity_id) && (values.to_urn || values.to_entity_id)), {
  path: ['from_urn'], message: 'Provide source and target entity reference',
});
export const ingestBatchInput = z.object({
  source_system: key,
  entity_type: entityType,
  watermark_value: key.nullable().optional(),
  assignee_role: assigneeRole.default(ROLE.steward),
  items: z.array(ingestItemSchema).max(500),
  relations: z.array(ingestRelationSchema).max(500).default([]),
}).strict();
export type IngestBatchPayload = z.output<typeof ingestBatchInput>;

export const visibilityRoles = z.array(key).max(100).default([]);

function normalizeTarget<T extends { target_kind?: string; target_key?: string }>(target: T): T {
  if (target.target_kind === 'entity' && target.target_key && id.safeParse(target.target_key).success) {
    return { ...target, target_key: target.target_key.toLowerCase() };
  }
  return target;
}

const nodeTarget = z.object({
  target_kind: z.enum(NODE_KINDS), target_key: z.string().trim().min(1).max(255),
});
export const setNodeLockInput = nodeTarget.extend({
  active: z.boolean(), lock_reason: reasonText.optional(), lock_version: version.optional(),
}).strict().refine(row => !row.active || !!row.lock_reason, { path: ['lock_reason'] }).transform(value => normalizeTarget(value));
export const lockedNodesQuery = nodeTarget.partial().extend({ ...page, active: z.boolean().default(true) }).strict().transform(value => normalizeTarget(value));
export const previewDraftImpactInput = z.object({ draft_id: id }).strict();
