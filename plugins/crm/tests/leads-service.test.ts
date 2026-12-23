import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasContactData } from '../../workbench-shell/src/shared/registration';
import { calculateWorkingHours, normalizePhone } from '../src/shared/leads';
import { searchCrm } from '../src/shared/shell-domain';
import { CrmDenied, createActorReader, type CrmActor } from '../src/server/access';
import { createLeadActions } from '../src/server/actions';
import { ensureLeadSchema } from '../src/server/lead-schema';
import { createLeadService, CrmHttpError, type LeadServiceOptions } from '../src/server/lead-service';

const synthPhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

interface TestHarness {
  pg: PGlite;
  db: Database;
  readActor: ReturnType<typeof createActorReader>;
  sqlLog: string[];
  tables: Record<string, Record<string, unknown>[]>;
}

async function createHarness(): Promise<TestHarness> {
  const pg = new PGlite();
  const sqlLog: string[] = [];

  const tables: Record<string, Record<string, unknown>[]> = {
    users: [
      { id: 1 }, // admin
      { id: 10 }, // marketing east
      { id: 20 }, // team_lead east (sales)
      { id: 21 }, // sales east team_1
      { id: 22 }, // sales east team_1 (second rep)
      { id: 30 }, // team_lead west (sales)
      { id: 31 }, // sales west team_2
      { id: 40 }, // viewer east
    ],
    rolesUsers: [
      { userId: 1, roleName: 'crm_admin' },
      { userId: 10, roleName: 'crm_marketing' },
      { userId: 20, roleName: 'crm_team_lead' },
      { userId: 21, roleName: 'crm_sales' },
      { userId: 22, roleName: 'crm_sales' },
      { userId: 30, roleName: 'crm_team_lead' },
      { userId: 31, roleName: 'crm_sales' },
      { userId: 40, roleName: 'crm_viewer' },
    ],
    crm_user_scope_ext: [
      { user_id: 1, region: 'east', team_id: 'hq', org_path: 'East/HQ', product_lines: ['alpha', 'beta'], enabled: true },
      { user_id: 10, region: 'east', team_id: 'mkt_east', org_path: 'East/Marketing', product_lines: ['alpha'], enabled: true },
      { user_id: 20, region: 'east', team_id: 'sales_t1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 21, region: 'east', team_id: 'sales_t1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 22, region: 'east', team_id: 'sales_t1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 30, region: 'west', team_id: 'sales_t2', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 31, region: 'west', team_id: 'sales_t2', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 40, region: 'east', team_id: 'sales_t1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
    ],
    crm_org_norm_rules: [
      { pattern: 'East/HQ', region: 'east', dept_id: 'dept_hq', enabled: true },
      { pattern: 'East/Marketing', region: 'east', dept_id: 'dept_mkt', enabled: true },
      { pattern: 'East/Sales', region: 'east', dept_id: 'dept_sales', enabled: true },
      { pattern: 'West/Sales', region: 'west', dept_id: 'dept_sales', enabled: true },
    ],
    crm_routing_rules: [
      {
        code: 'RULE-EAST-ALPHA',
        type: 'matrix',
        priority: 10,
        conditions: { region: 'east', productLine: 'alpha' },
        target: { ownerId: '21' },
        enabled: true,
        version: 1,
      },
    ],
  };

  const db = {
    getRepository: (name: string) => ({
      find: async ({ filter = {} }: { filter?: Record<string, unknown> } = {}) =>
        (tables[name] ?? []).filter(row =>
          Object.entries(filter).every(([k, v]) => String(row[k]) === String(v))),
      findOne: async ({ filter = {} }: { filter?: Record<string, unknown> } = {}) =>
        (tables[name] ?? []).find(row =>
          Object.entries(filter).every(([k, v]) => String(row[k]) === String(v))) ?? null,
      create: async ({ values }: { values: Record<string, unknown> }) => {
        (tables[name] ??= []).push(values);
        return values;
      },
    }),
    sequelize: {
      transaction: async <T>(fn: (tx: object) => Promise<T>): Promise<T> => {
        await pg.exec('BEGIN');
        try {
          const result = await fn({ id: 'tx' });
          await pg.exec('COMMIT');
          return result;
        } catch (err) {
          await pg.exec('ROLLBACK');
          throw err;
        }
      },
      query: async (sql: string, opts?: { bind?: unknown[] }) => {
        sqlLog.push(sql);
        const res = await pg.query(sql, opts?.bind ?? []);
        return [res.rows, res];
      },
    },
  } as unknown as Database;

  await ensureLeadSchema(db);
  sqlLog.length = 0;

  const readActor = createActorReader(db, async uid => ({
    userId: uid,
    channel: 'feishu',
    externalId: `ext-${uid}`,
    externalIdType: 'open_id',
    source: 'users',
  }));

  return { pg, db, readActor, sqlLog, tables };
}

function makeActionCtx(overrides: Partial<ActionContext> & { body?: unknown } = {}): ActionContext {
  const { body, ...rest } = overrides;
  return {
    state: { currentUser: { id: 10 }, currentRole: 'crm_marketing' },
    request: { method: 'GET', ...(body !== undefined ? { body } : {}) } as ActionContext['request'],
    headers: {},
    query: {},
    set: vi.fn(),
    throw(status: number, code: string): never {
      throw Object.assign(new Error(code), { status, code });
    },
    ...rest,
  };
}

describe('Phase 1 Batch 2 · 1A Leads Backend', () => {
  let h: TestHarness;
  let admin: CrmActor;
  let marketing: CrmActor;
  let eastLeader: CrmActor;
  let eastSales1: CrmActor;
  let eastSales2: CrmActor;
  let westLeader: CrmActor;

  beforeEach(async () => {
    h = await createHarness();
    admin = await h.readActor(1);
    marketing = await h.readActor(10);
    eastLeader = await h.readActor(20);
    eastSales1 = await h.readActor(21);
    eastSales2 = await h.readActor(22);
    westLeader = await h.readActor(30);
  });

  afterEach(async () => {
    await h.pg.close();
  });

  it('asr-extract stores NULL for invalid phone, records low-confidence fields, computes score, and issues zero DDL in write tx', async () => {
    const svc = createLeadService({ db: h.db });
    const res = await svc.asrExtract(marketing, {
      eventKey: 'evt-asr-1',
      recordingId: 'rec-001',
      companyName: '星辰精密制造有限公司',
      contactName: '林工',
      phone: 'invalid-phone',
      intentSummary: '咨询产线自动化升级方案，预计下月采购',
      intentLevel: 'high',
      nextFollowupAt: '2026-12-25T10:00:00Z',
      fieldConfidences: { contactName: 0.62, companyName: 0.95 },
      productLine: 'alpha',
    });

    expect(res.lead.phoneNormalized).toBeNull();
    expect(res.lead.lowConfidenceFields).toEqual(['contactName']);
    expect(res.lead.scoreTotal).toBeGreaterThan(0);
    expect(res.lead.scoreFactors.length).toBe(5);
    expect(['S', 'A', 'B', 'C']).toContain(res.lead.scoreGrade);

    // Idempotent replay on recordingId
    const replay = await svc.asrExtract(marketing, {
      eventKey: 'evt-asr-1-retry',
      recordingId: 'rec-001',
      companyName: '星辰精密制造有限公司',
      productLine: 'alpha',
    });
    expect(replay.idempotent).toBe(true);
    expect(replay.lead.id).toBe(res.lead.id);

    // Strict no-DDL in business write transactions
    expect(h.sqlLog.some(sql => /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|INDEX)\b/i.test(sql))).toBe(false);
  });

  it('callback-merge preserves manual company/owner, checks reassign permission, and enforces 24h window', async () => {
    let clock = new Date('2026-12-20T08:00:00Z');
    const svc = createLeadService({ db: h.db, now: () => clock });

    const created = await svc.asrExtract(eastSales1, {
      eventKey: 'evt-cb-init',
      companyName: '人工确认企业名称有限公司',
      companyNameManual: true,
      phone: synthPhone(201),
      productLine: 'alpha',
    });
    expect(created.lead.ownerId).toBe(eastSales1.id);
    expect(created.lead.ownerManual).toBe(true);

    // 2 hours later: callback merge with ASR company name must NOT overwrite manual company name
    clock = new Date('2026-12-20T10:00:00Z');
    const merged = await svc.callbackMerge(eastSales1, {
      leadId: created.lead.id,
      eventKey: 'evt-cb-1',
      recordingId: 'rec-cb-1',
      sequence: 1,
      source: 'phone_callback',
      transcript: '客户补充了交付周期要求',
      extractedCompanyName: '语音误识别公司',
    });
    expect(merged.lead.companyName).toBe('人工确认企业名称有限公司');
    expect(merged.lead.ownerId).toBe(eastSales1.id);

    // crm_sales attempting to reassign owner via callback-merge -> 403
    await expect(svc.callbackMerge(eastSales1, {
      leadId: created.lead.id,
      eventKey: 'evt-cb-2',
      transcript: '尝试改派',
      reassignOwnerId: eastSales2.id,
    })).rejects.toThrow(CrmDenied);

    // Team lead CAN reassign via callback-merge
    const reassigned = await svc.callbackMerge(eastLeader, {
      leadId: created.lead.id,
      eventKey: 'evt-cb-3',
      transcript: '组长确认改派给同组同事',
      reassignOwnerId: eastSales2.id,
    });
    expect(reassigned.lead.ownerId).toBe(eastSales2.id);

    // After 24h window -> 409 CALLBACK_WINDOW_EXPIRED
    clock = new Date('2026-12-22T12:00:00Z');
    await expect(svc.callbackMerge(eastLeader, {
      leadId: created.lead.id,
      eventKey: 'evt-cb-expired',
      transcript: '超时回访',
    })).rejects.toMatchObject({ status: 409, code: 'CALLBACK_WINDOW_EXPIRED' });
  });

  it('multimodal-capture merges image/text/audio into draft and rejects unsafe sources', async () => {
    const svc = createLeadService({ db: h.db });
    await expect(svc.multimodalCapture(marketing, {
      companyName: '海川科技',
      productLine: 'alpha',
      attachments: [{ kind: 'image', source: 'http://127.0.0.1/internal', refId: 'img-1' }],
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_ATTACHMENT_ITEM' });

    const created = await svc.multimodalCapture(marketing, {
      eventKey: 'evt-mm-1',
      companyName: '海川科技',
      productLine: 'alpha',
      attachments: [
        { kind: 'image', source: 'oss://bucket/card-1.png', refId: 'img-1', summary: '名片扫描' },
        { kind: 'text', source: 'feishu://msg/1', refId: 'txt-1', summary: '咨询报价' },
      ],
    });
    expect(created.lead.attachments).toHaveLength(2);

    const appended = await svc.multimodalCapture(marketing, {
      leadId: created.lead.id,
      eventKey: 'evt-mm-2',
      attachments: [{ kind: 'audio', source: 'oss://bucket/voice-1.wav', refId: 'aud-1' }],
    });
    expect(appended.lead.attachments).toHaveLength(3);
  });

  it('Hard Guardrail #2: registryVerify skips placeholders, returns 503 with zero DB mutation when default provider unconfigured, and verifies when injected', async () => {
    // Default service config: NO registryLookup injected!
    const defaultSvc = createLeadService({ db: h.db });

    // 1. Placeholder company name -> skip lookup & skip DB write
    const placeholder = await defaultSvc.asrExtract(marketing, {
      eventKey: 'evt-reg-placeholder',
      companyName: '未知客户',
      productLine: 'alpha',
    });
    const skipped = await defaultSvc.registryVerify(marketing, { leadId: placeholder.lead.id });
    expect(skipped.skipped).toBe(true);
    expect(skipped.lead.registryStatus).toBe('unverified');
    expect(skipped.lead.version).toBe(1);

    // 2. Real company name with default service (no mock registryLookup) -> 503 & NO DB write!
    const realLead = await defaultSvc.asrExtract(marketing, {
      eventKey: 'evt-reg-real',
      companyName: '华东智造科技有限公司',
      phone: synthPhone(301),
      productLine: 'alpha',
    });
    const scoreBefore = realLead.lead.scoreTotal;
    const gradeBefore = realLead.lead.scoreGrade;
    const versionBefore = realLead.lead.version;

    await expect(
      defaultSvc.registryVerify(marketing, { leadId: realLead.lead.id }),
    ).rejects.toMatchObject({ status: 503, code: 'REGISTRY_PROVIDER_UNAVAILABLE' });

    const after503 = await defaultSvc.getLead(marketing, realLead.lead.id);
    expect(after503.lead.registryStatus).toBe('unverified');
    expect(after503.lead.scoreTotal).toBe(scoreBefore);
    expect(after503.lead.scoreGrade).toBe(gradeBefore);
    expect(after503.lead.version).toBe(versionBefore);
    expect(after503.events.filter(e => e.kind === 'registry_verify')).toHaveLength(0);

    // 3. When registryLookup IS injected -> updates status & score in FOR UPDATE transaction
    const configuredSvc = createLeadService({
      db: h.db,
      registryLookup: async name => ({
        provider: 'test_registry',
        registeredName: name,
        registrationStatus: '存续',
      }),
    });
    const verified = await configuredSvc.registryVerify(marketing, { leadId: realLead.lead.id });
    expect(verified.skipped).toBe(false);
    expect(verified.lead.registryStatus).toBe('verified');
    expect(verified.lead.scoreTotal).toBe(scoreBefore + 20);
    expect(verified.lead.version).toBe(versionBefore + 1);

    // Cross-region user cannot verify -> 403
    await expect(
      configuredSvc.registryVerify(westLeader, { leadId: realLead.lead.id }),
    ).rejects.toThrow(CrmDenied);
  });

  it('four-source-dedup matches only valid phones, masks cross-scope duplicates without PII leak, and allows same company with different phone', async () => {
    const phone1 = synthPhone(401);
    const phone2 = synthPhone(402);
    const svc = createLeadService({
      db: h.db,
      dedupSources: {
        accounts: async () => [{
          recordId: 'acc-west-1',
          companyName: '华西机密客户有限公司',
          phoneNormalized: phone1,
          regionCode: 'west',
          productLine: 'alpha',
          department: 'dept_sales',
          team: 'sales_t2',
        }],
        pool: async () => [{
          recordId: 'pool-east-1',
          companyName: '华东公海客户',
          phoneNormalized: phone1,
          regionCode: 'east',
          productLine: 'alpha',
          department: 'dept_sales',
          team: 'sales_t1',
        }],
        upstream: async () => [],
      },
    });

    await svc.asrExtract(marketing, {
      eventKey: 'evt-dedup-1',
      companyName: '同城精密机械',
      phone: phone1,
      productLine: 'alpha',
    });

    // Invalid phone -> no dedup match
    const invalidReport = await svc.fourSourceDedup(marketing, { phone: 'not-a-phone', companyName: '同城精密机械' });
    expect(invalidReport.phoneNormalized).toBeNull();
    expect(invalidReport.hasDuplicate).toBe(false);
    expect(invalidReport.matches).toEqual([]);

    // Same company with DIFFERENT valid phone -> allowed new lead (not duplicate)
    const diffPhoneReport = await svc.fourSourceDedup(marketing, { phone: phone2, companyName: '同城精密机械' });
    expect(diffPhoneReport.hasDuplicate).toBe(false);
    expect(diffPhoneReport.sameCompanyDifferentPhone).toBe(true);
    const newLead = await svc.asrExtract(marketing, {
      eventKey: 'evt-dedup-2',
      companyName: '同城精密机械',
      phone: phone2,
      productLine: 'alpha',
    });
    expect(newLead.duplicate).toBe(false);
    expect(newLead.lead.phoneNormalized).toBe(phone2);

    // Cross-scope match is strictly masked with zero PII leakage
    const report = await svc.fourSourceDedup(marketing, { phone: phone1 });
    expect(report.hasDuplicate).toBe(true);
    const westMatch = report.matches.find(m => m.source === 'accounts');
    expect(westMatch).toEqual({
      source: 'accounts',
      recordId: null,
      masked: true,
      matchType: 'phone_exact',
      reason: 'cross_scope_duplicate',
    });
    expect(hasContactData(JSON.stringify(westMatch))).toBe(false);
    expect(JSON.stringify(westMatch)).not.toContain('华西机密客户');
  });

  it('proxy-owner-route follows terminal->caller->matrix priority, forces 客户介绍 on proxy+brand, and enforces Hard Guardrail #3', async () => {
    const svc = createLeadService({
      db: h.db,
      existingCustomerLookup: async ({ terminalCompanyName }) =>
        terminalCompanyName === '终端大客户'
          ? { terminalOwnerId: eastSales1.id, callerOwnerId: eastSales2.id }
          : { callerOwnerId: eastSales2.id },
      proxyLookup: async ownerId =>
        ownerId === eastSales1.id ? { proxyOwnerId: eastSales2.id, reason: 'annual_leave' } : null,
    });

    const lead1 = await svc.asrExtract(marketing, {
      eventKey: 'evt-rt-1',
      companyName: '代采商甲',
      phone: synthPhone(501),
      productLine: 'alpha',
    });

    // Hard Guardrail #3: crm_sales MUST NOT call route -> 403
    await expect(svc.routeLead(eastSales1, { leadId: lead1.lead.id })).rejects.toMatchObject({
      status: 403,
      code: 'ROUTE_FORBIDDEN',
    });

    // Terminal customer wins over caller, proxy redirects 21 -> 22, proxy+brand forces 客户介绍
    const routed = await svc.routeLead(marketing, {
      leadId: lead1.lead.id,
      terminalCompanyName: '终端大客户',
      isProxyPurchase: true,
      specifiedBrand: true,
    });
    expect(routed.lead.sourceChannel).toBe('客户介绍');
    expect(routed.lead.ownerId).toBe(eastSales2.id);
    expect(routed.lead.proxyFromOwnerId).toBe(eastSales1.id);
    expect(routed.lead.routingReason).toBe('terminal_existing_customer:proxy');
    expect(routed.lead.status).toBe('assigned');

    // Hard Guardrail #3: once assigned, even admin/marketing CANNOT call route to overwrite owner_id!
    await expect(svc.routeLead(admin, { leadId: lead1.lead.id })).rejects.toMatchObject({
      status: 403,
      code: 'ROUTE_STAGE_FORBIDDEN',
    });
    await expect(svc.routeLead(marketing, { leadId: lead1.lead.id })).rejects.toMatchObject({
      status: 403,
      code: 'ROUTE_STAGE_FORBIDDEN',
    });
  });

  it('Hard Guardrail #4: two-tier dispatch without leaderId resolves real DB sales leader, prevents deadlock, blocks marketing reassign and cross-region leaderId', async () => {
    const svc = createLeadService({ db: h.db });

    const created = await svc.asrExtract(marketing, {
      eventKey: 'evt-2tier-1',
      companyName: '长三角电子有限公司',
      phone: synthPhone(601),
      productLine: 'alpha',
    });
    expect(created.lead.department).toBe('dept_mkt');
    expect(created.lead.team).toBe('mkt_east');

    // Cross-region leaderId MUST be rejected with 403
    await expect(svc.marketConfirm(marketing, {
      leadId: created.lead.id,
      leaderId: westLeader.id,
    })).rejects.toMatchObject({ status: 403, code: 'CROSS_SCOPE_LEADER_DENIED' });

    // Omit leaderId: real DB resolver finds eastLeader (20) in dept_sales / sales_t1 (NOT marketing!)
    const confirmed = await svc.marketConfirm(marketing, {
      leadId: created.lead.id,
      eventKey: 'evt-2tier-confirm',
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.leaderId).toBe(eastLeader.id);
    expect(confirmed.lead.leaderId).not.toBe(marketing.id);
    expect(confirmed.lead.department).toBe('dept_sales');
    expect(confirmed.lead.team).toBe('sales_t1');

    // East sales team leader can now see the lead!
    const leaderList = await svc.listLeads(eastLeader);
    expect(leaderList.items.map(l => l.id)).toContain(created.lead.id);

    // Marketing calling leaderReassign -> 403!
    await expect(svc.leaderReassign(marketing, {
      leadId: created.lead.id,
      ownerId: eastSales1.id,
      reason: '越权改派',
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-2tier-mkt-fail',
    })).rejects.toMatchObject({ status: 403, code: 'REASSIGN_FORBIDDEN' });

    // East leader reassigns to eastSales1 with optimistic lock & idempotency
    const assigned = await svc.leaderReassign(eastLeader, {
      leadId: created.lead.id,
      ownerId: eastSales1.id,
      reason: '按区域分配给跟进销售',
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-2tier-reassign-1',
    });
    expect(assigned.lead.status).toBe('assigned');
    expect(assigned.lead.ownerId).toBe(eastSales1.id);

    // Idempotent replay with same eventKey
    const replay = await svc.leaderReassign(eastLeader, {
      leadId: created.lead.id,
      ownerId: eastSales1.id,
      reason: '按区域分配给跟进销售',
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-2tier-reassign-1',
    });
    expect(replay.idempotent).toBe(true);

    // Stale version rejected with 409
    await expect(svc.leaderReassign(eastLeader, {
      leadId: created.lead.id,
      ownerId: eastSales2.id,
      reason: '二次改派',
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-2tier-reassign-2',
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
  });

  it('Hard Guardrail #5: advanceStage enforces ownership/role/optimistic-lock, and convertToDeal enforces 503 when unconfigured & single conversion when ready', async () => {
    const defaultSvc = createLeadService({ db: h.db });
    const created = await defaultSvc.asrExtract(eastSales1, {
      eventKey: 'evt-stg-1',
      companyName: '鼎盛机电有限公司',
      phone: synthPhone(701),
      productLine: 'alpha',
    });

    // Non-owner sales rep cannot advance stage -> 403
    await expect(defaultSvc.advanceStage(eastSales2, {
      leadId: created.lead.id,
      targetStage: 'qualified',
      expectedVersion: created.lead.version,
    })).rejects.toThrow(CrmDenied);

    // Marketing cannot advance sales stage -> 403
    await expect(defaultSvc.advanceStage(marketing, {
      leadId: created.lead.id,
      targetStage: 'qualified',
      expectedVersion: created.lead.version,
    })).rejects.toMatchObject({ status: 403, code: 'STAGE_ADVANCE_FORBIDDEN' });

    // Jumping directly to converted via advanceStage is rejected -> 409
    await expect(defaultSvc.advanceStage(eastSales1, {
      leadId: created.lead.id,
      targetStage: 'converted',
      expectedVersion: created.lead.version,
    })).rejects.toMatchObject({ status: 409, code: 'INVALID_STAGE_TRANSITION' });

    // Owner advances assigned -> qualified
    const qualified = await defaultSvc.advanceStage(eastSales1, {
      leadId: created.lead.id,
      targetStage: 'qualified',
      expectedVersion: created.lead.version,
    });
    expect(qualified.lead.status).toBe('qualified');

    // Stale version rejected -> 409
    await expect(defaultSvc.advanceStage(eastSales1, {
      leadId: created.lead.id,
      targetStage: 'disqualified',
      expectedVersion: created.lead.version,
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

    // convertToDeal without downstream dealCreator -> honest 503, no mutation
    await expect(defaultSvc.convertToDeal(eastSales1, {
      leadId: created.lead.id,
      expectedVersion: qualified.lead.version,
    })).rejects.toMatchObject({ status: 503, code: 'DEAL_SERVICE_UNAVAILABLE' });
    expect((await defaultSvc.getLead(eastSales1, created.lead.id)).lead.status).toBe('qualified');

    // With dealCreator configured -> single conversion & idempotent repeat
    const dealCreator = vi.fn(async () => ({ dealId: 'DEAL-2026-001' }));
    const readySvc = createLeadService({ db: h.db, dealCreator });
    const conv1 = await readySvc.convertToDeal(eastSales1, {
      leadId: created.lead.id,
      expectedVersion: qualified.lead.version,
    });
    expect(conv1.dealId).toBe('DEAL-2026-001');
    expect(conv1.alreadyConverted).toBe(false);
    expect(conv1.lead.status).toBe('converted');

    const conv2 = await readySvc.convertToDeal(eastSales1, {
      leadId: created.lead.id,
      eventKey: 'evt-conv-second',
    });
    expect(conv2.dealId).toBe('DEAL-2026-001');
    expect(conv2.alreadyConverted).toBe(true);
    expect(dealCreator).toHaveBeenCalledTimes(1);
  });

  it('analytics-drilldown 48h working hours SLA skips weekends & holidays, SQL WHERE blocks IDOR, empty-fallback & HTTP actions work', async () => {
    // Working hours calculation: Friday 10:00 UTC+8 -> Tuesday 11:00 UTC+8
    // Fri(14h) + Sat(0) + Sun(0) + Mon(24h) + Tue(11h) = 49h (> 48h)
    const fri = new Date('2026-12-18T02:00:00Z'); // 2026-12-18 10:00 UTC+8 (Friday)
    const tue = new Date('2026-12-22T03:00:00Z'); // 2026-12-22 11:00 UTC+8 (Tuesday)
    expect(calculateWorkingHours(fri, tue)).toBe(49);
    // If Monday 2026-12-21 is a holiday: Fri(14h) + Tue(11h) = 25h (<= 48h)
    expect(calculateWorkingHours(fri, tue, new Set(['2026-12-21']))).toBe(25);

    let clock = fri;
    const svc = createLeadService({ db: h.db, now: () => clock });
    const overdueLead = await svc.asrExtract(marketing, {
      eventKey: 'evt-sla-1',
      companyName: '超时待处理企业',
      phone: synthPhone(801),
      productLine: 'alpha',
    });
    await svc.asrExtract(eastSales1, {
      eventKey: 'evt-sla-2',
      companyName: '销售本人线索',
      phone: synthPhone(802),
      productLine: 'alpha',
    });

    clock = tue;
    const analytics = await svc.getAnalytics(marketing);
    expect(analytics.overdue48hCount).toBe(1);
    expect(analytics.items.find(i => i.id === overdueLead.lead.id)?.isOverdue48h).toBe(true);
    expect(analytics.emptyReason).toBeNull();

    // SQL WHERE anti-IDOR: eastSales1 requesting management view still only sees own lead
    const salesBoard = await svc.getBoard(eastSales1, { view: 'management' });
    expect(salesBoard.total).toBe(1);
    expect(salesBoard.columns.find(c => c.stage === 'assigned')?.count).toBe(1);

    // Empty-fallback: filter mismatch vs no_data
    const noMatch = await svc.listLeads(eastSales1, { status: 'converted' });
    expect(noMatch.emptyReason).toBe('no_filter_match');
    const noData = await svc.listLeads(westLeader);
    expect(noData.emptyReason).toBe('no_data');

    // HTTP actions: anonymous -> 401, metadata returns productLines, searchCrm blocks contact data
    const actions = createLeadActions(h.readActor, svc);
    const anonCtx = makeActionCtx({ state: { currentRole: 'anonymous' } });
    await expect(actions.metadata(anonCtx, vi.fn())).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });

    const metaCtx = makeActionCtx({ state: { currentUser: { id: 10 }, currentRole: 'crm_marketing' } });
    await actions.metadata(metaCtx, vi.fn());
    expect(metaCtx.body).toMatchObject({ roles: ['crm_marketing'], productLines: ['alpha'], readOnly: false });

    expect(searchCrm('test@example.com')).toEqual([]);
    expect(normalizePhone('+86 ' + synthPhone(999))).toBe(synthPhone(999));
    expect(normalizePhone('abc')).toBeNull();
  });

  it('rejects cross-lead eventKey reuse in multimodalCapture, marketConfirm, and appendEvent conflict branch without leaking cross-scope payloads', async () => {
    const svc = createLeadService({ db: h.db });
    const westSales = await h.readActor(31);

    // Lead B in west region with a sensitive callback transcript stored under a global eventKey
    const westLead = await svc.asrExtract(westSales, {
      eventKey: 'evt-west-init',
      companyName: '华西机密装备有限公司',
      phone: synthPhone(901),
      regionCode: 'west',
      productLine: 'alpha',
    });
    const secretEventKey = 'evt-cross-lead-shared';
    await svc.callbackMerge(westSales, {
      leadId: westLead.lead.id,
      eventKey: secretEventKey,
      transcript: '华西机密报价与回访转写内容',
    });

    // Lead A in east region accessible to marketing
    const eastLead = await svc.asrExtract(marketing, {
      eventKey: 'evt-east-init',
      companyName: '华东普通客户有限公司',
      phone: synthPhone(902),
      regionCode: 'east',
      productLine: 'alpha',
    });
    const eastVersionBefore = eastLead.lead.version;

    // 1. multimodalCapture on Lead A reusing Lead B's eventKey -> 409 EVENT_KEY_CONFLICT, no leak, no mutation
    await expect(svc.multimodalCapture(marketing, {
      leadId: eastLead.lead.id,
      eventKey: secretEventKey,
      attachments: [{ kind: 'text', source: 'feishu://msg/cross', refId: 'txt-cross' }],
    })).rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CONFLICT' });

    // 2. marketConfirm on Lead A reusing Lead B's eventKey -> 409 EVENT_KEY_CONFLICT, no leak, no mutation
    await expect(svc.marketConfirm(marketing, {
      leadId: eastLead.lead.id,
      eventKey: secretEventKey,
    })).rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CONFLICT' });

    // 3. Common appendEvent conflict path (via recalculateScore) -> 409 EVENT_KEY_CONFLICT and tx rollback
    await expect(svc.recalculateScore(marketing, {
      leadId: eastLead.lead.id,
      intentLevel: 'high',
      eventKey: secretEventKey,
    })).rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CONFLICT' });

    const eastAfterConflicts = await svc.getLead(marketing, eastLead.lead.id);
    expect(eastAfterConflicts.lead.version).toBe(eastVersionBefore);
    expect(eastAfterConflicts.lead.status).toBe('pending_triage');
    expect(eastAfterConflicts.lead.attachments).toEqual([]);

    // 4. Same-lead idempotency still works for multimodalCapture and marketConfirm
    const mm1 = await svc.multimodalCapture(marketing, {
      leadId: eastLead.lead.id,
      eventKey: 'evt-east-mm-idem',
      attachments: [{ kind: 'text', source: 'feishu://msg/ok', refId: 'txt-ok' }],
    });
    const mm2 = await svc.multimodalCapture(marketing, {
      leadId: eastLead.lead.id,
      eventKey: 'evt-east-mm-idem',
      attachments: [{ kind: 'text', source: 'feishu://msg/ok', refId: 'txt-ok' }],
    });
    expect(mm2.idempotent).toBe(true);
    expect(mm2.event.id).toBe(mm1.event.id);
    expect(mm2.event.leadId).toBe(eastLead.lead.id);

    const mc1 = await svc.marketConfirm(marketing, {
      leadId: eastLead.lead.id,
      eventKey: 'evt-east-mc-idem',
    });
    const mc2 = await svc.marketConfirm(marketing, {
      leadId: eastLead.lead.id,
      eventKey: 'evt-east-mc-idem',
    });
    expect(mc2.idempotent).toBe(true);
    expect(mc2.event.id).toBe(mc1.event.id);
    expect(mc2.event.leadId).toBe(eastLead.lead.id);
  });
});
