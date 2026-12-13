import { describe, expect, it, vi } from 'vitest';
import {
  buildInsightsUrn, CompetitorModelSchema, ConversionRequestSchema, executeInsightsConversion, MarketGapSchema,
  ONTOLOGY_TABLES, TenderOpportunitySchema, type ConversionStore, type ConversionUnitOfWork, type OntologyActionAdapter,
} from '../src/server/sync/ontology-bridge';

const tender = {
  action: 'tender_to_opportunity', sourceId: 'global:example:01', buyerName: '示例采购中心',
  title: '测试设备采购', projectNo: 'DEMO-01', amount: 5000, currency: 'CNY',
} as const;
const competitor = {
  action: 'competitor_to_model', sourceId: 'product-1', modelCode: 'TEST-1', companyId: 'demo-company',
  productLine: 'L1', parameters: [{ key: 'frequency', value: 1000, unit: 'Hz', sourceUrl: 'https://example.org/spec' }],
} as const;
const market = {
  action: 'market_gap_to_planning', sourceId: 'SM-1', industryNodeId: 'I1.1',
  applicationNodeId: 'A1', summary: '需要验证示例应用的设备需求',
} as const;
const review = { reviewerUserId: '7', proposerUserId: '4', confirmationToken: 'x'.repeat(43) };
type Reservation = Parameters<ConversionUnitOfWork<symbol>['reserve']>[0];

class MemoryConversions implements ConversionStore<symbol> {
  readonly rows = new Map<string, Reservation>();
  readonly transactionRef = Symbol();
  async transaction<T>(callback: (unit: ConversionUnitOfWork<symbol>) => Promise<T>): Promise<T> {
    let claimed: string | undefined;
    try {
      return await callback({
        transaction: this.transactionRef,
        reserve: async (row) => {
          if (this.rows.has(row.idempotency_key)) return false;
          claimed = row.idempotency_key;
          this.rows.set(claimed, row);
          return true;
        },
        complete: async (key, target, now) => {
          const row = this.rows.get(key);
          if (!row) throw new Error('Missing reservation');
          this.rows.set(key, { ...row, target_ref: target, status: 'completed', updated_at: now });
        },
      });
    } catch (error) {
      if (claimed) this.rows.delete(claimed);
      throw error;
    }
  }
}

function bridge() {
  const store = new MemoryConversions();
  const actions = {
    createOpportunityAndQueueConflict: vi.fn<OntologyActionAdapter<symbol>['createOpportunityAndQueueConflict']>()
      .mockResolvedValue({ targetRef: 'opportunity-1', conflictRef: 'conflict-1' }),
    registerCompetitorModel: vi.fn<OntologyActionAdapter<symbol>['registerCompetitorModel']>()
      .mockResolvedValue({ targetRef: 'benchmark-model-1' }),
    submitMarketGap: vi.fn<OntologyActionAdapter<symbol>['submitMarketGap']>()
      .mockResolvedValue({ targetRef: 'market-gap-1' }),
  };
  return { store, actions };
}

describe('ontology requests', () => {
  it('builds stable URNs with escaped IDs within the shared crosswalk bound', () => {
    expect(buildInsightsUrn('tenders', tender.sourceId)).toBe('urn:default:ins:tenders:global%3Aexample%3A01');
    expect(buildInsightsUrn('taxonomy', 'segments:SM-1')).toBe('urn:default:ins:taxonomy:segments%3ASM-1');
    expect(() => buildInsightsUrn('people', 'fixture')).toThrow();
    expect(() => buildInsightsUrn('products', '')).toThrow();
    expect(() => buildInsightsUrn('products', '界'.repeat(40))).toThrow();
    expect(ONTOLOGY_TABLES).toEqual([
      'ont_product_models', 'ont_product_sku_links', 'ont_entity_urn_crosswalk',
      'ont_entity_conflict_queue', 'ont_action_audit_logs', 'ont_mcp_confirmations',
    ]);
  });

  it('accepts TED notice IDs and escapes slash-separated IDs without applying phone redaction', () => {
    const ted = 'overseas:ted:notice:123456-2026';
    expect(buildInsightsUrn('tenders', ted)).toBe('urn:default:ins:tenders:overseas%3Ated%3Anotice%3A123456-2026');
    expect(buildInsightsUrn('tenders', `${ted}/award-1`)).toBe(
      'urn:default:ins:tenders:overseas%3Ated%3Anotice%3A123456-2026%2Faward-1',
    );
    expect(TenderOpportunitySchema.safeParse({ ...tender, sourceId: ted, projectNo: '123456-2026' }).success).toBe(true);
  });

  it('validates the three strict Zod payloads', () => {
    for (const input of [tender, competitor, market]) expect(ConversionRequestSchema.safeParse(input).success).toBe(true);
    expect(TenderOpportunitySchema.safeParse({ ...tender, amount: -10 }).success).toBe(false);
    expect(TenderOpportunitySchema.safeParse({ ...tender, currency: undefined }).success).toBe(false);
    expect(TenderOpportunitySchema.safeParse({ ...tender, contacts: {} }).success).toBe(false);
    expect(CompetitorModelSchema.safeParse({ ...competitor, parameters: [] }).success).toBe(false);
    expect(CompetitorModelSchema.safeParse({ ...competitor, parameters: [{ ...competitor.parameters[0], sourceUrl: 'http://example.org/spec' }] }).success).toBe(false);
    expect(MarketGapSchema.safeParse({ ...market, applicationNodeId: '名称' }).success).toBe(false);
  });

  it('joins tender creation and disambiguation and binds shared confirmation within the transaction', async () => {
    const { store, actions } = bridge();
    const result = await executeInsightsConversion(tender, review, store, actions);
    const reservation = store.rows.get(result.idempotencyKey);
    expect(reservation).toMatchObject({ status: 'completed', target_ref: 'opportunity-1', user_id: '7' });
    expect(actions.createOpportunityAndQueueConflict).toHaveBeenCalledWith(tender, {
      transaction: store.transactionRef, sourceUrn: reservation?.source_urn, proposerUserId: '4', ownerId: '7',
      operation: tender.action, targetRef: reservation?.source_urn, payloadHash: reservation?.payload_hash,
      idempotencyKey: result.idempotencyKey, confirmationToken: review.confirmationToken,
    });
    expect(JSON.stringify(reservation)).not.toContain(review.confirmationToken);
    const gap = await executeInsightsConversion(market, review, store, actions);
    expect(gap.targetRef).toBe('market-gap-1');
    expect(actions.submitMarketGap.mock.calls[0][1].sourceUrn).toBe('urn:default:ins:taxonomy:segments%3ASM-1');
  });

  it.each([tender, competitor])('rejects duplicate %s creation even when payload text changes', async (input) => {
    const { store, actions } = bridge();
    await executeInsightsConversion(input, review, store, actions);
    const amended = input.action === 'tender_to_opportunity'
      ? { ...input, title: '更新采购标题' }
      : { ...input, recommendation: '更新对标建议' };
    await expect(executeInsightsConversion(amended, review, store, actions)).rejects.toThrow('duplicate_conversion');
    expect(store.rows.size).toBe(1);
    expect(actions.createOpportunityAndQueueConflict.mock.calls.length + actions.registerCompetitorModel.mock.calls.length).toBe(1);
  });

  it('rejects concurrent duplicates, same-user approval and unconfirmed actions', async () => {
    const { store, actions } = bridge();
    await expect(executeInsightsConversion(tender, { ...review, reviewerUserId: review.proposerUserId }, store, actions))
      .rejects.toThrow('separation_of_duties');
    await expect(executeInsightsConversion(tender, { ...review, confirmationToken: '' }, store, actions))
      .rejects.toThrow('invalid_conversion');
    const calls = await Promise.allSettled([
      executeInsightsConversion(tender, review, store, actions),
      executeInsightsConversion(tender, review, store, actions),
    ]);
    expect(calls.map((call) => call.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(actions.createOpportunityAndQueueConflict).toHaveBeenCalledTimes(1);
  });

  it('rolls back unsuccessful actions and requires a conflict receipt for opportunities', async () => {
    const { store, actions } = bridge();
    actions.createOpportunityAndQueueConflict.mockRejectedValueOnce(new Error(review.confirmationToken));
    await expect(executeInsightsConversion(tender, review, store, actions)).rejects.toThrow('conversion_failed');
    expect(store.rows.size).toBe(0);
    actions.createOpportunityAndQueueConflict.mockResolvedValueOnce({ targetRef: 'opportunity-1', conflictRef: '' });
    await expect(executeInsightsConversion(tender, review, store, actions)).rejects.toThrow('conversion_failed');
    expect(store.rows.size).toBe(0);
    await expect(executeInsightsConversion(tender, review, store, actions)).resolves.toMatchObject({ targetRef: 'opportunity-1' });
  });
});
