import { urnPrefix } from '../organization';
import { z } from 'zod';
import { CONVERSION_TABLE } from '../collections';
import { assertSyncSection, SourceIdSchema, type JsonObject } from './contracts';
import type { DbTransaction, NativeDatabase, NativeModel } from './native-storage';
import { redactPersonalText, sanitizeSourceUrl } from './pii-sanitizer';
import { contentHash } from './sync-engine';

export const ONTOLOGY_TABLES = [
  'ont_product_models', 'ont_product_sku_links', 'ont_entity_urn_crosswalk',
  'ont_entity_conflict_queue', 'ont_action_audit_logs', 'ont_mcp_confirmations',
] as const;
export type OntologyTable = typeof ONTOLOGY_TABLES[number];

const cleanText = (max: number) => z.string().trim().min(1).max(max)
  .refine((value) => redactPersonalText(value) === value, 'Personal data or noncanonical text');
const businessKey = cleanText(180);
const taxonomyKey = z.string().min(1).max(180).regex(/^[A-Za-z0-9._-]+$/);
const userId = z.string().regex(/^[1-9]\d{0,18}$/);
const confirmationToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export function buildInsightsUrn(section: unknown, source: unknown, maxLength = 255): string {
  assertSyncSection(section);
  const id = SourceIdSchema.parse(source);
  const urn = `${urnPrefix}${section}:${encodeURIComponent(id)}`;
  if (urn.length > maxLength) throw new Error('Insights URN exceeds the shared crosswalk limit');
  return urn;
}

export const TenderOpportunitySchema = z.object({
  action: z.literal('tender_to_opportunity'),
  sourceId: SourceIdSchema,
  buyerName: cleanText(180),
  title: cleanText(240),
  projectNo: z.string().max(180).pipe(SourceIdSchema).optional(),
  amount: z.number().nonnegative().finite().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
}).strict().refine(({ amount, currency }) => (amount === undefined) === (currency === undefined));

const BenchmarkParameterSchema = z.object({
  key: businessKey,
  value: z.union([z.number().finite(), cleanText(240)]),
  unit: cleanText(50).optional(),
  sourceUrl: z.string().max(2048).refine((value) => /^https:\/\//i.test(value) && sanitizeSourceUrl(value) !== null),
}).strict();

export const CompetitorModelSchema = z.object({
  action: z.literal('competitor_to_model'),
  sourceId: SourceIdSchema,
  modelCode: businessKey,
  companyId: businessKey,
  productLine: businessKey,
  parameters: z.array(BenchmarkParameterSchema).min(1).max(100),
  recommendation: cleanText(2000).optional(),
}).strict();

export const MarketGapSchema = z.object({
  action: z.literal('market_gap_to_planning'),
  sourceId: taxonomyKey,
  industryNodeId: taxonomyKey,
  applicationNodeId: taxonomyKey,
  summary: cleanText(2000),
}).strict();

type Action = 'tender_to_opportunity' | 'competitor_to_model' | 'market_gap_to_planning';
type TenderPayload = z.infer<typeof TenderOpportunitySchema>;
type CompetitorPayload = z.infer<typeof CompetitorModelSchema>;
type MarketGapPayload = z.infer<typeof MarketGapSchema>;
export const ConversionRequestSchema = z.union([TenderOpportunitySchema, CompetitorModelSchema, MarketGapSchema]);

export const CONVERSION_TARGETS = {
  tender_to_opportunity: { section: 'tenders', target: 'SalesOpportunityAndQuote', destination: 'ont_opportunities_quotes' },
  competitor_to_model: { section: 'products', target: 'ProductModel', destination: 'ont_product_models' },
  market_gap_to_planning: { section: 'taxonomy', target: 'PlanningMarketCell', destination: 'ins_taxonomy_nodes' },
} as const;

interface ConfirmationScope {
  ownerId: string;
  operation: Action;
  targetRef: string;
  payloadHash: string;
  confirmationToken: string;
}
interface ActionContext<Transaction> extends ConfirmationScope {
  transaction: Transaction;
  sourceUrn: string;
  proposerUserId: string;
  idempotencyKey: string;
}
interface Receipt { targetRef: string }
interface TenderReceipt extends Receipt { conflictRef: string }

export interface OntologyReadAdapter {
  findProductModel(key: string): Promise<Readonly<{ entityId: string; modelCode: string }> | null>;
  listProductSkuLinks(entityId: string): Promise<readonly Readonly<{ sourceSystem: string; sourceSku: string }>[]>;
  findUrn(urn: string): Promise<Readonly<{ entityId: string; entityType: string }> | null>;
  findConflict(id: string): Promise<Readonly<{ state: 'new' | 'ack' | 'assigned' | 'resolved' }> | null>;
  findAudit(seqId: string): Promise<Readonly<{ entryHash: string; operation: string }> | null>;
  findConfirmationStatus(ref: string): Promise<Readonly<{ status: string; expiresAt: string }> | null>;
}

export interface OntologyActionAdapter<Transaction> {
  // Each action verifies RBAC and atomically consumes the owner/operation/target/payload-bound confirmation and audits the write.
  createOpportunityAndQueueConflict(payload: TenderPayload, context: ActionContext<Transaction>): Promise<TenderReceipt>;
  registerCompetitorModel(payload: CompetitorPayload, context: ActionContext<Transaction>): Promise<Receipt>;
  submitMarketGap(payload: MarketGapPayload, context: ActionContext<Transaction>): Promise<Receipt>;
}

export interface TrustedReviewer {
  reviewerUserId: string;
  proposerUserId: string;
  confirmationToken: string;
}
interface ConversionReservation {
  user_id: string;
  action: Action;
  source_urn: string;
  idempotency_key: string;
  payload_hash: string;
  status: 'pending' | 'completed';
  target_ref: string | null;
  created_at: Date;
  updated_at: Date;
}
export interface ConversionUnitOfWork<Transaction> {
  transaction: Transaction;
  reserve(row: ConversionReservation): Promise<boolean>;
  complete(key: string, targetRef: string, now: Date): Promise<void>;
}
export interface ConversionStore<Transaction> {
  transaction<T>(handler: (unit: ConversionUnitOfWork<Transaction>) => Promise<T>): Promise<T>;
}
export class ConversionError extends Error {
  constructor(readonly code: 'invalid_conversion' | 'separation_of_duties' | 'duplicate_conversion' | 'conversion_failed') {
    super(code);
    this.name = 'ConversionError';
  }
}

const reviewerSchema = z.object({ reviewerUserId: userId, proposerUserId: userId, confirmationToken }).strict();
const receiptSchema = z.object({ targetRef: businessKey }).passthrough();
const tenderReceiptSchema = receiptSchema.extend({ conflictRef: businessKey });

export async function executeInsightsConversion<Transaction>(
  input: unknown,
  trustedReviewer: TrustedReviewer,
  store: ConversionStore<Transaction>,
  actions: OntologyActionAdapter<Transaction>,
  now = () => new Date(),
): Promise<Receipt & { idempotencyKey: string }> {
  const request = ConversionRequestSchema.safeParse(input);
  const reviewer = reviewerSchema.safeParse(trustedReviewer);
  if (!request.success || !reviewer.success) throw new ConversionError('invalid_conversion');
  const payload = request.data;
  const { reviewerUserId, proposerUserId, confirmationToken } = reviewer.data;
  if (reviewerUserId === proposerUserId) throw new ConversionError('separation_of_duties');
  try {
    const target = CONVERSION_TARGETS[payload.action];
    const stableSourceId = payload.action === 'market_gap_to_planning' ? `segments:${payload.sourceId}` : payload.sourceId;
    const sourceUrn = buildInsightsUrn(target.section, stableSourceId);
    const idempotencyKey = contentHash({ action: payload.action, sourceUrn });
    const payloadHash = contentHash(payload as JsonObject);
    return await store.transaction(async (unit) => {
      const reserved = await unit.reserve({
        user_id: reviewerUserId, source_urn: sourceUrn, action: payload.action,
        idempotency_key: idempotencyKey, payload_hash: payloadHash, status: 'pending',
        target_ref: null, created_at: now(), updated_at: now(),
      });
      if (!reserved) throw new ConversionError('duplicate_conversion');
      const context = {
        transaction: unit.transaction, sourceUrn, proposerUserId, idempotencyKey, payloadHash,
        ownerId: reviewerUserId, operation: payload.action, targetRef: sourceUrn, confirmationToken,
      };
      let receipt: Receipt;
      switch (payload.action) {
        case 'tender_to_opportunity':
          receipt = tenderReceiptSchema.parse(await actions.createOpportunityAndQueueConflict(payload, context));
          break;
        case 'competitor_to_model':
          receipt = receiptSchema.parse(await actions.registerCompetitorModel(payload, context));
          break;
        case 'market_gap_to_planning':
          receipt = receiptSchema.parse(await actions.submitMarketGap(payload, context));
      }
      await unit.complete(idempotencyKey, receipt.targetRef, now());
      return { idempotencyKey, targetRef: receipt.targetRef };
    });
  } catch (error) {
    if (error instanceof ConversionError) throw error;
    throw new ConversionError('conversion_failed');
  }
}

export class NativeConversionStore implements ConversionStore<DbTransaction> {
  constructor(private readonly db: NativeDatabase) {}

  async transaction<T>(handler: (unit: ConversionUnitOfWork<DbTransaction>) => Promise<T>): Promise<T> {
    const model = this.db.getCollection(CONVERSION_TABLE).model as NativeModel<ConversionReservation>;
    try {
      return await this.db.sequelize.transaction(async (transaction) => handler({
        transaction,
        reserve: async (row) => {
          if (await model.findOne({ where: { idempotency_key: row.idempotency_key }, transaction })) return false;
          await model.create(row, { transaction });
          return true;
        },
        complete: async (key, targetRef, now) => {
          const row = await model.findOne({ where: { idempotency_key: key, status: 'pending' }, transaction });
          if (!row) throw new ConversionError('conversion_failed');
          await row.update({ status: 'completed', target_ref: targetRef, updated_at: now }, { transaction });
        },
      }));
    } catch (error) {
      // After rollback an insert race is visible in the winning transaction's committed row.
      if (error instanceof Error && error.name === 'SequelizeUniqueConstraintError' &&
          'fields' in error && error.fields && typeof error.fields === 'object' && 'idempotency_key' in error.fields) {
        throw new ConversionError('duplicate_conversion');
      }
      throw error;
    }
  }
}
