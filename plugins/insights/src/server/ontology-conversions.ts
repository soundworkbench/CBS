import { z } from 'zod';
import type { ActionContext } from './actions';
import { confirmationToken, ontologyResource, type NativeOperation } from './ontology-resource';
import { CONVERSION_TABLE } from './collections';
import type { DbTransaction } from './sync/native-storage';
import { buildInsightsUrn, CompetitorModelSchema, MarketGapSchema, TenderOpportunitySchema } from './sync/ontology-bridge';
import { contentHash } from './sync/sync-engine';
import type { JsonObject } from './sync/contracts';
import { cleanText, InsightsData, mirrorPayload, model, sourceId, text, WorkbenchError } from './workbench-data';

const reviewOptions = {
  prepareConfirmation: z.boolean().optional(), confirmation: confirmationToken.optional(), retry: z.boolean().optional(),
};
const candidateUrn = cleanText(255).pipe(z.string().regex(/^urn:[a-zA-Z0-9][a-zA-Z0-9-]*:[!-~]+$/));

export const conversionInput = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('tender_to_opportunity'), sourceId, ...reviewOptions,
    candidateAUrn: candidateUrn.optional(), candidateBUrn: candidateUrn.optional(), matchProbability: z.number().min(0).max(1).optional(),
  }).strict(),
  z.object({
    action: z.literal('product_to_benchmark'), sourceId, ...reviewOptions,
    targetModelCode: cleanText(180).optional(), targetModelId: z.string().uuid().optional(), recommendation: cleanText(2000).optional(),
  }).strict(),
  z.object({ action: z.literal('market_to_planning_gap'), sourceId, summary: cleanText(2000), ...reviewOptions }).strict(),
]).superRefine((input, context) => {
  const issue = () => context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid conversion options' });
  if (input.confirmation && input.prepareConfirmation) issue();
  if (input.action === 'product_to_benchmark' && Boolean(input.targetModelCode) === Boolean(input.targetModelId)) issue();
  if (input.action === 'tender_to_opportunity' && (input.candidateAUrn || input.candidateBUrn || input.matchProbability !== undefined) &&
      (!input.candidateAUrn || !input.candidateBUrn || input.candidateAUrn === input.candidateBUrn)) issue();
});

type Input = z.infer<typeof conversionInput>;
type Submission = {
  action: Input['action'];
  ownerId: string;
  sourceUrn: string;
  idempotencyKey: string;
  payloadHash: string;
  payload: JsonObject;
  ontologyRef?: string;
  transaction: DbTransaction;
};
type Receipt = { status: 'completed' | 'queued_for_target'; targetRef?: string };
type ConversionResult =
  | { status: 'confirmation_required'; confirmation: string; expiresAt: string }
  | { status: Receipt['status'] | 'failed'; idempotencyKey: string; targetRef?: string; ontologyRef?: string };

/** Registered by the host's shared Action provider, which owns role checks, approval and audit writes. */
export interface SharedInsightsOntologyActions {
  tender_to_opportunity(submission: Submission): Promise<Receipt>;
  product_to_benchmark(submission: Submission): Promise<Receipt>;
  market_to_planning_gap(submission: Submission): Promise<Receipt>;
}

const sharedActionsKey = Symbol.for('soundworkbench.ontology.insights.actions');
const runtime = globalThis as typeof globalThis & { [sharedActionsKey]?: WeakMap<object, SharedInsightsOntologyActions> };

export function registerSharedInsightsOntologyActions(resourceManager: object, actions: SharedInsightsOntologyActions) {
  const registrations = runtime[sharedActionsKey] ??= new WeakMap();
  registrations.set(resourceManager, actions);
  return () => {
    if (registrations.get(resourceManager) === actions) registrations.delete(resourceManager);
  };
}

function sharedInsightsOntologyActions(resourceManager: object) {
  return runtime[sharedActionsKey]?.get(resourceManager);
}

const receiptSchema = z.object({ status: z.enum(['completed', 'queued_for_target']), targetRef: cleanText(255).optional() })
  .strict().refine(({ status, targetRef }) => status !== 'completed' || Boolean(targetRef));

async function prepare(data: InsightsData, input: Input, transaction: DbTransaction) {
  if (input.action === 'tender_to_opportunity') {
    const info = mirrorPayload(await data.findEntity('tenders', input.sourceId, undefined, transaction));
    const amount = typeof info.budget === 'number' || /^(?:\d+)(?:\.\d+)?$/.test(text(info.budget)) ? Number(info.budget) : NaN;
    const validMoney = Number.isFinite(amount) && amount >= 0 && /^[A-Z]{3}$/.test(text(info.currency));
    const request = TenderOpportunitySchema.parse({
      action: input.action, sourceId: input.sourceId, buyerName: info.buyer, title: info.title,
      ...(info.projectNo ? { projectNo: info.projectNo } : {}),
      ...(validMoney ? { amount, currency: info.currency } : {}),
    });
    return { ...request, ...(input.candidateAUrn && input.candidateBUrn ? {
      candidateAUrn: input.candidateAUrn, candidateBUrn: input.candidateBUrn, matchProbability: input.matchProbability ?? 0,
    } : {}) } as JsonObject;
  }
  if (input.action === 'product_to_benchmark') {
    const info = mirrorPayload(await data.findEntity('products', input.sourceId, undefined, transaction));
    const models = model(data.db, 'ont_product_models');
    if (!models) throw new WorkbenchError(503, 'product_model_catalog_unavailable');
    const targets = await models.findAll({
      where: { ...(input.targetModelId ? { entity_id: input.targetModelId } : { model_code: input.targetModelCode }),
        expired_at: null, invalid_at: null },
      order: [['valid_at', 'DESC']], limit: 2, raw: true, transaction,
    });
    const targetEntityId = z.string().uuid().safeParse(targets[0]?.entity_id);
    if (!targetEntityId.success) throw new WorkbenchError(404, 'product_model_not_found');
    if (targets.length !== 1) throw new WorkbenchError(409, 'product_model_ambiguous');
    const validFrom = Date.parse(String(targets[0].valid_at ?? ''));
    if (!Number.isFinite(validFrom) || validFrom > Date.now()) throw new WorkbenchError(404, 'product_model_not_found');
    const parameters = (Array.isArray(info.specs) ? info.specs : []).flatMap((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
      const evidence = [item.sourceUrl, ...(Array.isArray(item.sourceUrls) ? item.sourceUrls : [])]
        .find((value) => /^https:\/\//i.test(text(value)));
      return evidence && (typeof item.value === 'number' || typeof item.value === 'string')
        ? [{ key: item.key || item.label, value: item.value, ...(item.unit ? { unit: item.unit } : {}), sourceUrl: evidence }]
        : [];
    }).slice(0, 100);
    const request = CompetitorModelSchema.parse({
      action: 'competitor_to_model', sourceId: input.sourceId, modelCode: info.model, companyId: info.companyId,
      productLine: info.productLine, parameters, ...(input.recommendation ? { recommendation: input.recommendation } : {}),
    });
    return { ...request, targetModelCode: z.string().parse(targets[0].model_code), targetEntityId: targetEntityId.data } as JsonObject;
  }
  const segment = mirrorPayload(await data.findEntity('taxonomy', input.sourceId, 'segments', transaction));
  const request = MarketGapSchema.parse({
    action: 'market_gap_to_planning', sourceId: input.sourceId, industryNodeId: segment.industryId,
    applicationNodeId: segment.applicationId, summary: input.summary,
  });
  await data.findEntity('taxonomy', request.industryNodeId, 'industries', transaction);
  await data.findEntity('taxonomy', request.applicationNodeId, 'applications', transaction);
  return request as JsonObject;
}

function operationFor(input: Input, sourceUrn: string, idempotencyKey: string, payload: JsonObject): NativeOperation | undefined {
  if (input.action === 'product_to_benchmark') {
    return { operation: 'registerCrosswalk', payload: {
      urn: sourceUrn, entity_id: payload.targetEntityId, entity_type: 'product_model', source_system: 'insights_workbench',
      native_id: input.sourceId.length <= 180 ? input.sourceId : 'sha256:' + contentHash({ sourceId: input.sourceId }),
    } };
  }
  if (input.action === 'tender_to_opportunity' && payload.candidateAUrn && payload.candidateBUrn) {
    return { operation: 'submitConflict', payload: {
      entity_type: 'customer', conflict_kind: 'fixed', candidate_a_urn: payload.candidateAUrn, candidate_b_urn: payload.candidateBUrn,
      match_probability: payload.matchProbability, waterfall_weights_json: {},
      provenance_json: { source_urn: sourceUrn, idempotency_key: idempotencyKey },
    } };
  }
}

const nativeLeaseMs = 120_000;

export async function convert(
  data: InsightsData, input: Input, ownerId: string, manager: object, ctx: ActionContext,
): Promise<ConversionResult> {
  const conversions = model(data.db, CONVERSION_TABLE);
  if (!conversions) throw new WorkbenchError(503, 'collection_unavailable');
  const section = { tender_to_opportunity: 'tenders', product_to_benchmark: 'products', market_to_planning_gap: 'taxonomy' } as const;
  const contractAction = { tender_to_opportunity: 'tender_to_opportunity', product_to_benchmark: 'competitor_to_model',
    market_to_planning_gap: 'market_gap_to_planning' } as const;
  const sourceUrn = buildInsightsUrn(section[input.action], input.action === 'market_to_planning_gap' ? 'segments:' + input.sourceId : input.sourceId);
  const idempotencyKey = contentHash({ action: contractAction[input.action], sourceUrn });
  const where = { idempotency_key: idempotencyKey };
  const native = ontologyResource(manager, ctx);
  const provider = sharedInsightsOntologyActions(manager)?.[input.action];
  const lock = (transaction: DbTransaction) => conversions.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });

  function assertRetry(values: Record<string, unknown>) {
    if (values.status === 'completed' || values.status === 'converted') throw new WorkbenchError(409, 'duplicate_conversion');
    if (String(values.user_id) !== ownerId) throw new WorkbenchError(403, 'conversion_owner_required');
    if (values.status === 'pending' && new Date(String(values.updated_at)).getTime() > Date.now() - nativeLeaseMs) {
      throw new WorkbenchError(409, 'conversion_in_progress');
    }
  }

  const prepared = await data.db.sequelize.transaction(async (transaction) => {
    const original = await lock(transaction);
    const previous = original?.get({ plain: true });
    if (previous) assertRetry(previous);
    const ontologyRef = text(previous?.ontology_ref) || undefined;
    const payload = ontologyRef && previous?.payload_json
      ? previous.payload_json as JsonObject : await prepare(data, input, transaction);
    const payloadHash = contentHash(payload);
    const operation = !ontologyRef && native ? operationFor(input, sourceUrn, idempotencyKey, payload) : undefined;
    if (input.confirmation && !operation) throw new WorkbenchError(400, 'ontology_confirmation_not_expected');
    if (operation && !input.confirmation) return { operation, issue: Boolean(input.prepareConfirmation) };
    if (previous?.status === 'failed' && !input.retry && !input.confirmation) {
      return { receipt: { status: 'failed' as const, ontologyRef } };
    }

    const now = new Date();
    const values = {
      payload_hash: payloadHash, payload_json: payload, updated_at: now,
      status: operation ? 'pending' : 'queued_for_target', ontology_ref: ontologyRef ?? null,
    };
    const [row, created] = original ? [original, false] as const : await conversions.findOrCreate({
      where, transaction, defaults: {
        ...values, user_id: ownerId, action: input.action, source_urn: sourceUrn, target_ref: null, created_at: now,
      },
    });
    if (!created) {
      const locked = original ?? await lock(transaction);
      if (!locked) throw new WorkbenchError(409, 'conversion_in_progress');
      assertRetry(locked.get({ plain: true }));
      await locked.update(values, { transaction });
    }
    if (operation) return { operation, lease: now };
    const receipt = provider ? receiptSchema.parse(await provider({
      action: input.action, ownerId, sourceUrn, idempotencyKey, payloadHash, payload, transaction, ontologyRef,
    })) : { status: 'queued_for_target' as const };
    if (receipt.targetRef || receipt.status === 'completed') {
      await row.update({ status: receipt.status, target_ref: receipt.targetRef ?? null }, { transaction });
    }
    return { receipt: { ...receipt, ontologyRef } };
  });
  if (prepared.receipt) return { ...prepared.receipt, idempotencyKey };
  if (!prepared.lease || !input.confirmation) {
    if (!prepared.issue) throw new WorkbenchError(409, 'ontology_confirmation_required');
    return native!.issue(prepared.operation!);
  }

  async function finish(status: 'queued_for_target' | 'failed', ontologyRef?: string) {
    await data.db.sequelize.transaction(async (transaction) => {
      const row = await lock(transaction);
      const values = row?.get({ plain: true });
      if (!row || values?.status !== 'pending' || new Date(values.updated_at as string | Date).getTime() !== prepared.lease?.getTime()) {
        throw new WorkbenchError(409, 'conversion_lease_changed');
      }
      await row.update({ status, ontology_ref: ontologyRef ?? null, updated_at: new Date() }, { transaction });
    });
  }

  let ontologyRef: string;
  try {
    ontologyRef = await native!.apply(prepared.operation!, input.confirmation);
  } catch (error) {
    await finish('failed');
    throw error;
  }
  await finish('queued_for_target', ontologyRef);
  if (provider) {
    return convert(data, { ...input, confirmation: undefined, retry: true }, ownerId, manager, ctx);
  }
  return { status: 'queued_for_target', ontologyRef, idempotencyKey };
}
