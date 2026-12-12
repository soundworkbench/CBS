import { z } from 'zod';
import { CONFLICT_STATES, type Json, type JsonObject } from '../contracts';
import { ActionError, ROLE } from './authorization';

const key = z.string().trim().min(1).max(180);
const id = z.string().uuid();
const urn = z.string().min(7).max(255).regex(/^urn:[a-zA-Z0-9][a-zA-Z0-9-]*:[!-~]+$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const version = z.number().int().min(0).max(2_147_483_646);
const probability = z.number().finite().min(0).max(1);
const isoTime = z.string().datetime({ offset: true }).transform((date) => new Date(date).toISOString());
const json: z.ZodType<Json> = z.lazy(() => z.union([
  z.null(), z.boolean(), z.number().finite(), z.string().max(4_000),
  z.array(json).max(100), z.record(z.string().max(100), json),
]));
const safeJsonKey = z.string().min(1).max(100).refine((name) => ![
  '__proto__', 'constructor', 'prototype',
].includes(name));
const jsonObject: z.ZodType<JsonObject> = z.record(safeJsonKey, json);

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
const weights = z.record(safeJsonKey, z.number().finite());
const conflict = z.object({
  entity_type: key,
  conflict_kind: conflictKind,
  candidate_a_urn: urn,
  candidate_b_urn: urn,
  match_probability: probability,
  waterfall_weights_json: weights,
  provenance_json: jsonObject.default({}),
}).strict().refine((values) => values.candidate_a_urn !== values.candidate_b_urn, {
  path: ['candidate_b_urn'], message: 'Candidates must be distinct',
});

const temporal = {
  valid_at: isoTime,
  invalid_at: isoTime.nullable().default(null),
};
const commonTransition = { id, lock_version: version, statement_hash: hash };
const reason = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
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
    z.object({ ...commonTransition, transition: z.literal('assign'), assignee_role: z.enum([ROLE.reviewer, ROLE.steward]) }).strict(),
    z.object({ ...commonTransition, transition: z.literal('resolve'), resolution_payload_json: reason }).strict(),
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
    urn, entity_id: id, entity_type: z.literal('product_model'), source_system: key, native_id: key,
  }).strict(),
  registerSkuLink: z.object({
    model_id: id, source_system: key, source_sku: key, sap_code: key.nullable().default(null),
    match_confidence: probability, match_method: key, provenance_json: jsonObject.default({}), ...temporal,
  }).strict(),
};
export type Mutation = keyof typeof mutations;
export type MutationPayload<M extends Mutation> = z.output<typeof mutations[M]>;
const operations = ['submitConflict', 'applyConflictAction', 'registerModel', 'reviseModel', 'registerCrosswalk', 'registerSkuLink'] as const satisfies readonly Mutation[];
export const issueInput = z.object({ operation: z.enum(operations), payload: z.unknown() }).strict();
export const executeInput = z.object({ payload: z.unknown(), confirmation: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }).strict();
const page = { offset: z.coerce.number().int().min(0).max(100_000).default(0), limit: z.coerce.number().int().min(1).max(100).default(30) };
export const conflictsQuery = z.object({ ...page, state: z.enum(CONFLICT_STATES).optional(), conflict_kind: conflictKind.optional(), entity_type: key.optional() }).strict();
export const crosswalkQuery = z.object({ ...page, urn: urn.optional(), entity_id: id.optional() }).strict();
export const auditQuery = z.object({ ...page, target_entity_id: id.optional() }).strict();
