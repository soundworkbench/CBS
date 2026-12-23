import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createActorReader, CrmDenied, CrmHttpError, type CrmActor } from '../src/server/access';
import { guardResources, leadActions } from '../src/server/actions';
import { buildLeadDdlStatements } from '../src/server/leads-schema';
import { createLeadService, type LeadServiceDeps, type SqlClient } from '../src/server/leads-service';
import { computeWorkingHoursElapsed, hasContactData } from '../src/shared/leads';

const synthPhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

function makePgliteSql(pg: PGlite): SqlClient {
  const wrap = (runner: { query: PGlite['query'] }, inTx: boolean): SqlClient => ({
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<T[]> {
      const res = await runner.query<T>(sql, params ? [...params] : undefined);
      return res.rows;
    },
    async transaction<T>(fn: (tx: SqlClient) => Promise<T>): Promise<T> {
      if (inTx) return fn(wrap(runner, true));
      return pg.transaction(tx => fn(wrap(tx as unknown as { query: PGlite['query'] }, true)));
    },
  });
  return wrap(pg, false);
}

interface OrgFixture {
  pg: PGlite;
  sql: SqlClient;
  db: Database;
  read: ReturnType<typeof createActorReader>;
  tables: Record<string, Record<string, unknown>[]>;
  actors: Record<string, CrmActor>;
}

async function setupOrg(): Promise<OrgFixture> {
  const pg = new PGlite();
  await pg.exec(buildLeadDdlStatements().join(';'));
  const sql = makePgliteSql(pg);

  const tables: Record<string, Record<string, unknown>[]> = {
    users: [
      { id: 1 },
      { id: 10 },
      { id: 11 },
      { id: 12 },
      { id: 13 },
      { id: 20 },
      { id: 21 },
      { id: 30 },
      { id: 40 },
      { id: 50 },
    ],
    rolesUsers: [
      { userId: 1, roleName: 'crm_admin' },
      { userId: 10, roleName: 'crm_team_lead' },
      { userId: 11, roleName: 'crm_sales' },
      { userId: 12, roleName: 'crm_sales' },
      { userId: 13, roleName: 'crm_sales' },
      { userId: 20, roleName: 'crm_team_lead' },
      { userId: 21, roleName: 'crm_sales' },
      { userId: 30, roleName: 'crm_marketing' },
      { userId: 40, roleName: 'crm_viewer' },
      { userId: 50, roleName: 'crm_sales' },
    ],
    crm_user_scope_ext: [
      { user_id: 1, region: 'east', team_id: 'A', org_path: 'East/Sales', product_lines: ['alpha', 'beta'], enabled: true },
      { user_id: 10, region: 'east', team_id: 'A', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 11, region: 'east', team_id: 'A', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 12, region: 'east', team_id: 'A', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 13, region: 'east', team_id: 'B', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 20, region: 'west', team_id: 'W', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 21, region: 'west', team_id: 'W', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 30, region: 'east', team_id: 'M1', org_path: 'East/Marketing', product_lines: ['alpha'], enabled: true },
      { user_id: 40, region: 'east', team_id: 'A', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 50, region: 'east', team_id: 'A', org_path: 'East/Sales', product_lines: ['alpha'], enabled: false },
    ],
    crm_org_norm_rules: [
      { pattern: 'East/Sales', region: 'east', dept_id: 'sales', enabled: true },
      { pattern: 'West/Sales', region: 'west', dept_id: 'sales', enabled: true },
      { pattern: 'East/Marketing', region: 'east', dept_id: 'mkt', enabled: true },
    ],
    crm_routing_rules: [
      {
        code: 'R_EAST_ALPHA',
        type: 'matrix',
        priority: 10,
        conditions: { region: 'east', product_line: 'alpha' },
        target: { owner_id: '12' },
        enabled: true,
      },
    ],
  };

  const db = {
    getRepository: (name: string) => ({
      find: async ({ filter }: { filter?: Record<string, unknown> } = {}) =>
        (tables[name] ?? []).filter(row =>
          Object.entries(filter ?? {}).every(([k, v]) => String(row[k]) === String(v)),
        ),
    }),
  } as unknown as Database;

  const read = createActorReader(db, async uid => ({
    userId: uid,
    channel: 'feishu',
    externalId: `synth-id-${uid}`,
    externalIdType: 'open_id',
    source: 'users',
  }));

  const actors: Record<string, CrmActor> = {
    admin: await read('1'),
    eastLeadA: await read('10'),
    eastSalesA1: await read('11'),
    eastSalesA2: await read('12'),
    eastSalesB1: await read('13'),
    westLeadW: await read('20'),
    westSalesW1: await read('21'),
    eastMarket: await read('30'),
    eastViewer: await read('40'),
  };

  return { pg, sql, db, read, tables, actors };
}

describe('CRM Phase 1 Batch 2 · 1A Leads Backend & Security Rules', () => {
  let org: OrgFixture;

  beforeEach(async () => {
    org = await setupOrg();
  }, 15000);

  afterEach(async () => {
    await org.pg.close();
  });

  function makeService(overrides: Partial<LeadServiceDeps> = {}) {
    return createLeadService({
      db: org.db,
      sql: org.sql,
      ...overrides,
    });
  }

  it('never trusts client department/team/owner_id and rejects cross-region/cross-team/disabled owner with 403 and zero rows', async () => {
    const service = makeService();

    // East team lead specifying west sales rep -> 403 & zero DB writes.
    await expect(
      service.createLead(org.actors.eastLeadA, {
        companyName: '东区客户甲',
        phoneRaw: synthPhone(201),
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '21',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_REGION_MISMATCH' });

    // East team lead specifying east sales rep in team B -> 403 & zero DB writes.
    await expect(
      service.createLead(org.actors.eastLeadA, {
        companyName: '东区客户乙',
        phoneRaw: synthPhone(202),
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '13',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_OWNER_OUT_OF_SCOPE' });

    // Disabled user -> 403 & zero DB writes.
    await expect(
      service.createLead(org.actors.eastLeadA, {
        companyName: '东区客户丙',
        phoneRaw: synthPhone(203),
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '50',
      }),
    ).rejects.toBeInstanceOf(CrmDenied);

    // Sales rep specifying another sales rep -> 403 & zero DB writes.
    await expect(
      service.createLead(org.actors.eastSalesA1, {
        companyName: '东区客户丁',
        phoneRaw: synthPhone(204),
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '12',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_OWNER_OUT_OF_SCOPE' });

    // Wrong product line across all creation entries -> 403.
    await expect(
      service.asrExtract(org.actors.eastLeadA, {
        recordingId: 'rec-forbidden-1',
        companyName: '越权产线客户',
        regionCode: 'east',
        productLine: 'beta',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'PRODUCT_LINE_LOCKED' });

    await expect(
      service.multimodalCapture(org.actors.eastLeadA, {
        companyName: '越权区域客户',
        attachments: [{ kind: 'image', refId: 'img-1' }],
        regionCode: 'west',
        productLine: 'alpha',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'REGION_OUT_OF_SCOPE' });

    // Confirm zero rows persisted from all rejected attempts.
    const countRows = await org.sql.query<{ cnt: string }>('SELECT COUNT(*)::text AS cnt FROM crm_leads');
    expect(Number(countRows[0].cnt)).toBe(0);

    // Spoofed department/team on payload are completely ignored; server derives from verified owner scope.
    const spoofedPayload = {
      companyName: '合规东区客户',
      phoneRaw: synthPhone(205),
      regionCode: 'east',
      productLine: 'alpha',
      ownerId: '11',
      department: 'spoofed_dept',
      team: 'spoofed_team',
    };
    const { lead } = await service.createLead(org.actors.eastLeadA, spoofedPayload);
    expect(lead.ownerId).toBe('11');
    expect(lead.department).toBe('sales');
    expect(lead.team).toBe('A');
    expect(lead.ownerManual).toBe(true);
  });

  it('supports asr-extract, multimodal-capture, and callback-merge (24h lock, preserves manual fields, blocks cross-team reassign)', async () => {
    let clock = new Date('2026-12-21T02:00:00.000Z');
    const service = makeService({ now: () => clock });
    const phone = synthPhone(301);

    const extracted = await service.asrExtract(org.actors.eastSalesA1, {
      recordingId: 'rec-301',
      companyName: '语音提取客户',
      phoneRaw: phone,
      intentSummary: '初步咨询采购需求',
      fieldConfidences: { companyName: 0.62, phoneRaw: 0.95 },
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(extracted.created).toBe(true);
    expect(extracted.lowConfidenceFields).toContain('companyName');

    // Recording idempotency returns same lead.
    const repeat = await service.asrExtract(org.actors.eastSalesA1, {
      recordingId: 'rec-301',
      companyName: '语音提取客户',
      phoneRaw: phone,
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(repeat.created).toBe(false);
    expect(repeat.lead.id).toBe(extracted.lead.id);

    // Simulate manual company name + manual owner set on lead.
    await org.sql.query(
      "UPDATE crm_leads SET company_name = '人工确认公司名', company_name_manual = TRUE, owner_manual = TRUE WHERE id = $1::bigint",
      [extracted.lead.id],
    );

    // Cross-team callback reassignment by team lead -> 403!
    await expect(
      service.callbackMerge(org.actors.eastLeadA, {
        leadId: extracted.lead.id,
        eventKey: 'cb-cross-team',
        transcript: '客户二次回访',
        phoneRaw: phone,
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '13',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_OWNER_OUT_OF_SCOPE' });

    // Sales rep attempting callback reassignment -> 403!
    await expect(
      service.callbackMerge(org.actors.eastSalesA1, {
        leadId: extracted.lead.id,
        eventKey: 'cb-sales-reassign',
        transcript: '客户二次回访',
        phoneRaw: phone,
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '12',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'CALLBACK_REASSIGN_FORBIDDEN' });

    // Valid callback merge within 24h preserves manual company name & manual owner.
    clock = new Date('2026-12-21T08:00:00.000Z');
    const merged = await service.callbackMerge(org.actors.eastSalesA1, {
      eventKey: 'cb-ok-1',
      transcript: '确认需要二十套样机',
      sourceLabel: '回访2',
      companyName: 'ASR误识别公司名',
      phoneRaw: phone,
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(merged.merged).toBe(true);
    expect(merged.lead.id).toBe(extracted.lead.id);
    expect(merged.lead.companyName).toBe('人工确认公司名');
    expect(merged.lead.ownerId).toBe('11');
    expect(merged.lead.intentSummary).toContain('初步咨询采购需求');
    expect(merged.lead.intentSummary).toContain('[回访2] 确认需要二十套样机');

    // Multimodal capture appends attachments to triage draft.
    const captured = await service.multimodalCapture(org.actors.eastSalesA1, {
      leadId: extracted.lead.id,
      attachments: [
        { kind: 'image', refId: 'img-spec-1', summary: '名片照片' },
        { kind: 'text', refId: 'txt-1', summary: '微信聊天记录' },
      ],
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(captured.lead.attachments).toHaveLength(2);
  });

  it('enforces cross-lead eventKey isolation across idempotent operations', async () => {
    const service = makeService();
    const { lead: leadA } = await service.createLead(org.actors.eastLeadA, {
      companyName: '线索甲公司',
      phoneRaw: synthPhone(401),
      regionCode: 'east',
      productLine: 'alpha',
    });
    const { lead: leadB } = await service.createLead(org.actors.eastLeadA, {
      companyName: '线索乙公司',
      phoneRaw: synthPhone(402),
      regionCode: 'east',
      productLine: 'alpha',
    });

    const first = await service.leaderReassign(org.actors.eastLeadA, {
      leadId: leadA.id,
      targetOwnerId: '11',
      reason: '组内分派',
      eventKey: 'shared-ev-key-1',
      expectedVersion: leadA.version,
    });
    expect(first.idempotent).toBe(false);
    expect(first.lead.ownerId).toBe('11');

    // Same eventKey on same lead -> idempotent replay.
    const replay = await service.leaderReassign(org.actors.eastLeadA, {
      leadId: leadA.id,
      targetOwnerId: '11',
      reason: '组内分派',
      eventKey: 'shared-ev-key-1',
    });
    expect(replay.idempotent).toBe(true);

    // Same eventKey on DIFFERENT lead -> 409 EVENT_KEY_CROSS_LEAD_CONFLICT & zero mutation to leadB!
    await expect(
      service.leaderReassign(org.actors.eastLeadA, {
        leadId: leadB.id,
        targetOwnerId: '12',
        reason: '误复用键',
        eventKey: 'shared-ev-key-1',
        expectedVersion: leadB.version,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CROSS_LEAD_CONFLICT' });

    const checkB = await org.sql.query<{ owner_id: string }>('SELECT owner_id FROM crm_leads WHERE id = $1::bigint', [leadB.id]);
    expect(String(checkB[0].owner_id)).toBe(org.actors.eastLeadA.id);
  });

  it('returns honest 503 on unconfigured registryVerify while preserving state, skips placeholder names, and scores when verified', async () => {
    const unconfigured = makeService();
    const { lead: placeholderLead } = await unconfigured.createLead(org.actors.eastSalesA1, {
      companyName: '待补充',
      regionCode: 'east',
      productLine: 'alpha',
    });
    const skipped = await unconfigured.registryVerify(org.actors.eastSalesA1, {
      leadId: placeholderLead.id,
    });
    expect(skipped.skipped).toBe(true);
    expect(skipped.lead.registryStatus).toBe('skipped');

    const { lead: realLead } = await unconfigured.createLead(org.actors.eastSalesA1, {
      companyName: '星辰精密制造有限公司',
      phoneRaw: synthPhone(501),
      intentSummary: '计划下月采购批量传感器模块',
      regionCode: 'east',
      productLine: 'alpha',
    });
    const scoreBefore = realLead.scoreTotal;

    await expect(
      unconfigured.registryVerify(org.actors.eastSalesA1, { leadId: realLead.id }),
    ).rejects.toMatchObject({ status: 503, code: 'REGISTRY_SOURCE_UNAVAILABLE' });

    // Confirm original registryStatus and score are untouched (never written as mismatch or boosted).
    const after503 = await org.sql.query<{ registry_status: string; score_total: number }>(
      'SELECT registry_status, score_total FROM crm_leads WHERE id = $1::bigint',
      [realLead.id],
    );
    expect(after503[0].registry_status).toBe('unverified');
    expect(Number(after503[0].score_total)).toBe(scoreBefore);

    // Configured registryLookup verifies and updates score cleanly.
    const configured = makeService({
      registryLookup: async name => ({
        matched: true,
        officialName: name,
        registrationStatus: '存续',
      }),
    });
    const verified = await configured.registryVerify(org.actors.eastSalesA1, { leadId: realLead.id });
    expect(verified.skipped).toBe(false);
    expect(verified.lead.registryStatus).toBe('matched');
    expect(verified.lead.scoreTotal).toBe(scoreBefore + 20);
  });

  it('runs four-source-dedup with valid-phone-only matching, cross-scope masking (zero contact data), and same-company-different-phone creation', async () => {
    const phoneA = synthPhone(601);
    const phoneB = synthPhone(602);
    const phoneWest = synthPhone(603);

    const service = makeService({
      externalDedupSources: {
        accounts: async () => [
          {
            id: 'acc-west-1',
            companyName: '西区保密客户有限公司',
            phoneRaw: phoneWest,
            status: 'active',
            scope: { ownerId: '21', department: 'sales', team: 'W', region: 'west', productLine: 'alpha' },
          },
        ],
        pool: async () => [],
        upstream: async () => [],
      },
    });

    await service.createLead(org.actors.eastSalesA1, {
      companyName: '华东电子有限公司',
      phoneRaw: phoneA,
      regionCode: 'east',
      productLine: 'alpha',
    });
    await service.createLead(org.actors.westSalesW1, {
      companyName: '西区保密客户有限公司',
      phoneRaw: phoneWest,
      regionCode: 'west',
      productLine: 'alpha',
    });

    // Invalid phone -> normalized to NULL, never triggers phone dedup.
    const invalidDedup = await service.fourSourceDedup(org.actors.eastSalesA1, {
      phoneRaw: 'not-a-phone',
    });
    expect(invalidDedup.phoneNormalized).toBeNull();
    expect(invalidDedup.isPhoneDuplicate).toBe(false);
    expect(invalidDedup.canCreateNew).toBe(true);

    // Cross-scope match (eastSalesA1 querying west phone) -> masked, zero contact/company data!
    const crossScope = await service.fourSourceDedup(org.actors.eastSalesA1, {
      phoneRaw: phoneWest,
    });
    expect(crossScope.isPhoneDuplicate).toBe(true);
    expect(crossScope.candidates.length).toBeGreaterThanOrEqual(2);
    for (const c of crossScope.candidates) {
      expect(c.inScope).toBe(false);
      expect(c.masked).toBe(true);
      expect(hasContactData(c)).toBe(false);
      expect('companyName' in c).toBe(false);
    }

    // Same company with a different valid phone -> allowed to create a new lead!
    const sameCompanyDiffPhone = await service.fourSourceDedup(org.actors.eastSalesA1, {
      companyName: '华东电子有限公司',
      phoneRaw: phoneB,
    });
    expect(sameCompanyDiffPhone.isPhoneDuplicate).toBe(false);
    expect(sameCompanyDiffPhone.canCreateNew).toBe(true);
    expect(sameCompanyDiffPhone.candidates.some(c => c.matchType === 'company' && c.inScope)).toBe(true);

    const second = await service.createLead(org.actors.eastSalesA1, {
      companyName: '华东电子有限公司',
      phoneRaw: phoneB,
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(second.created).toBe(true);

    // Verify hasContactData detector itself.
    expect(hasContactData({ phone: phoneA })).toBe(true);
    expect(hasContactData({ note: `call ${phoneA}` })).toBe(true);
    expect(hasContactData({ source: 'leads', masked: true, matchType: 'phone' })).toBe(false);
  });

  it('enforces proxy-owner-route priorities, proxy-brand source override, role/stage guards, and two-tier dispatch without deadlock', async () => {
    const service = makeService();
    const { lead } = await service.createLead(org.actors.eastMarket, {
      companyName: '代采目标客户有限公司',
      phoneRaw: synthPhone(701),
      isProxyPurchase: true,
      specifiedBrand: 'BrandX',
      regionCode: 'east',
      productLine: 'alpha',
    });
    // Proxy purchase + specified brand forces sourceChannel = '客户介绍'.
    expect(lead.sourceChannel).toBe('客户介绍');

    // crm_sales forbidden from calling route -> 403.
    await expect(
      service.proxyOwnerRoute(org.actors.eastSalesA1, {
        leadId: lead.id,
        endCustomerOwnerId: '11',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'ROUTE_FORBIDDEN' });

    // Routing priority: end-customer owner > caller owner > matrix.
    const routed = await service.proxyOwnerRoute(org.actors.eastMarket, {
      leadId: lead.id,
      endCustomerOwnerId: '11',
      callerOwnerId: '12',
    });
    expect(routed.targetOwnerId).toBe('11');
    expect(routed.routeReason).toBe('end_customer_existing_owner');
    expect(routed.lead.department).toBe('sales');
    expect(routed.lead.team).toBe('A');

    // Market confirm with cross-region explicit leaderId -> 403!
    await expect(
      service.marketConfirm(org.actors.eastMarket, {
        leadId: lead.id,
        leaderId: '20',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'LEADER_REGION_MISMATCH' });

    // Market confirm with market-only user as leaderId -> 403!
    await expect(
      service.marketConfirm(org.actors.eastMarket, {
        leadId: lead.id,
        leaderId: '30',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'INVALID_LEADER_ROLE' });

    // Market confirm without explicit leaderId resolves real DB team leader (eastLeadA = '10'), never market user ('30').
    const confirmed = await service.marketConfirm(org.actors.eastMarket, {
      leadId: lead.id,
    });
    expect(confirmed.leaderId).toBe('10');
    expect(confirmed.lead.status).toBe('pending_assign');
    expect(confirmed.lead.leaderId).toBe('10');

    // Team lead reassigns within team A -> moves to 'assigned'.
    const reassigned = await service.leaderReassign(org.actors.eastLeadA, {
      leadId: lead.id,
      targetOwnerId: '12',
      reason: '团队负载均衡',
      eventKey: 'reassign-701',
      expectedVersion: confirmed.lead.version,
    });
    expect(reassigned.lead.status).toBe('assigned');
    expect(reassigned.lead.ownerId).toBe('12');

    // Route on already-assigned lead is forbidden (409) so owner_id cannot be overwritten.
    await expect(
      service.proxyOwnerRoute(org.actors.admin, {
        leadId: lead.id,
        endCustomerOwnerId: '11',
      }),
    ).rejects.toMatchObject({ status: 409, code: 'INVALID_LEAD_STAGE' });
  });

  it('computes 48 working-hour overdue excluding weekends/holidays, enforces stage optimistic lock, and converts uniquely with honest 503', async () => {
    // Friday 2026-12-18 10:00 +08:00 (02:00Z) -> Tuesday 2026-12-22 10:00 +08:00 (02:00Z)
    // Sat 12-19 & Sun 12-20 excluded => exactly 48 working hours (not overdue).
    // With Monday 12-21 as holiday => only 24 working hours.
    const fri = '2026-12-18T02:00:00.000Z';
    const tue = '2026-12-22T02:00:00.000Z';
    const tuePlus1h = '2026-12-22T03:00:00.000Z';
    expect(computeWorkingHoursElapsed(fri, tue)).toBe(48);
    expect(computeWorkingHoursElapsed(fri, tue, new Set(['2026-12-21']))).toBe(24);
    expect(computeWorkingHoursElapsed(fri, tuePlus1h)).toBe(49);

    let clock = new Date(fri);
    const noDealService = makeService({ now: () => clock });
    const { lead } = await noDealService.createLead(org.actors.eastLeadA, {
      companyName: '转化测试企业',
      phoneRaw: synthPhone(801),
      intentSummary: '明确年度采购计划与交付周期',
      ownerId: '11',
      regionCode: 'east',
      productLine: 'alpha',
    });

    // Advance triage -> assigned by team lead.
    const assigned = await noDealService.advanceStage(org.actors.eastLeadA, {
      leadId: lead.id,
      targetStage: 'assigned',
      expectedVersion: lead.version,
    });
    expect(assigned.lead.status).toBe('assigned');

    // Stale expectedVersion -> 409 VERSION_CONFLICT.
    await expect(
      noDealService.advanceStage(org.actors.eastSalesA1, {
        leadId: lead.id,
        targetStage: 'qualified',
        expectedVersion: lead.version,
      }),
    ).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

    // Non-owner sales rep cannot advance another sales rep's lead -> 403.
    await expect(
      noDealService.advanceStage(org.actors.eastSalesA2, {
        leadId: lead.id,
        targetStage: 'qualified',
        expectedVersion: assigned.lead.version,
      }),
    ).rejects.toBeInstanceOf(CrmDenied);

    // Owner sales rep advances assigned -> qualified.
    const qualified = await noDealService.advanceStage(org.actors.eastSalesA1, {
      leadId: lead.id,
      targetStage: 'qualified',
      expectedVersion: assigned.lead.version,
    });
    expect(qualified.lead.status).toBe('qualified');

    // Analytics drilldown & dual-view-toggle & empty-fallback.
    clock = new Date(tuePlus1h);
    const drill = await noDealService.analyticsDrilldown(org.actors.eastLeadA, { view: 'management' });
    expect(drill.summary.total).toBe(1);
    expect(drill.summary.byStage.qualified).toBe(1);
    // West sales cannot see East lead (SQL WHERE IDOR guard).
    const westList = await noDealService.listLeads(org.actors.westSalesW1, { view: 'personal' });
    expect(westList.items).toHaveLength(0);
    expect(westList.emptyReason).toBe('no_data');
    // East lead searching non-matching keyword gets 'no_match'.
    const noMatch = await noDealService.listLeads(org.actors.eastLeadA, { search: '不存在关键字' });
    expect(noMatch.items).toHaveLength(0);
    expect(noMatch.emptyReason).toBe('no_match');

    // Convert without downstream dealCreator -> honest 503 & stays qualified.
    await expect(
      noDealService.convertToDeal(org.actors.eastSalesA1, { leadId: lead.id }),
    ).rejects.toMatchObject({ status: 503, code: 'DEAL_SERVICE_UNAVAILABLE' });

    // Convert with downstream dealCreator -> unique conversion + idempotent repeat.
    const dealCreator = vi.fn(async () => ({ dealId: 'DEAL-801' }));
    const withDealService = makeService({ now: () => clock, dealCreator });
    const conv1 = await withDealService.convertToDeal(org.actors.eastSalesA1, { leadId: lead.id });
    expect(conv1.alreadyConverted).toBe(false);
    expect(conv1.dealId).toBe('DEAL-801');
    expect(conv1.lead.status).toBe('converted');

    const conv2 = await withDealService.convertToDeal(org.actors.eastSalesA1, { leadId: lead.id });
    expect(conv2.alreadyConverted).toBe(true);
    expect(conv2.dealId).toBe('DEAL-801');
    expect(dealCreator).toHaveBeenCalledTimes(1);
  });

  it('enforces HTTP action fail-closed 401/403, returns productLines in meta, and blocks direct REST on lead tables', async () => {
    const service = makeService();
    const handlers = leadActions(org.read, service);

    const makeCtx = (overrides: Partial<ActionContext> = {}): ActionContext => ({
      state: { currentUser: { id: 10 }, currentRole: 'crm_team_lead' },
      request: { method: 'GET' },
      headers: {},
      set: vi.fn(),
      throw(status, code) {
        throw new CrmHttpError(status, code);
      },
      ...overrides,
    });

    // Anonymous -> 401.
    await expect(
      handlers.meta(makeCtx({ state: { currentRole: 'anonymous' } }), vi.fn()),
    ).rejects.toMatchObject({ status: 401, code: 'CRM_UNAUTHENTICATED' });

    // Authenticated meta returns authorized productLines.
    const metaCtx = makeCtx();
    await handlers.meta(metaCtx, vi.fn());
    expect(metaCtx.body).toMatchObject({
      roles: ['crm_team_lead'],
      readOnly: false,
      productLines: ['alpha'],
      region: 'east',
    });

    // Impersonating write -> 403 IMPERSONATE_READONLY.
    await expect(
      handlers.create(
        makeCtx({
          state: { currentUser: { id: 10 }, currentRole: 'crm_team_lead', impersonating: true },
          request: { method: 'POST' },
        }),
        vi.fn(),
      ),
    ).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });

    // Direct REST on crm_leads / crm_lead_events -> 403.
    for (const resourceName of ['crm_leads', 'crm_lead_events']) {
      const ctx = makeCtx({ action: { resourceName } });
      await expect(guardResources(ctx, vi.fn())).rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });
    }
  });

  it('rejects cross-region/cross-product-line owner reassignment on callbackMerge and isolates personal view by region', async () => {
    let clock = new Date('2026-12-21T02:00:00.000Z');
    const service = makeService({ now: () => clock });
    const phone = synthPhone(901);

    // East alpha lead created within 24h window.
    const { lead: eastLead } = await service.createLead(org.actors.eastSalesA1, {
      companyName: '东区隔离客户',
      phoneRaw: phone,
      regionCode: 'east',
      productLine: 'alpha',
    });

    clock = new Date('2026-12-21T06:00:00.000Z');

    // Admin submits request claiming west/alpha + west sales 21 targeting the locked east/alpha lead by leadId -> 403 TARGET_REGION_MISMATCH!
    await expect(
      service.callbackMerge(org.actors.admin, {
        leadId: eastLead.id,
        eventKey: 'cb-admin-cross-region-id',
        transcript: '管理员误提交西区销售',
        regionCode: 'west',
        productLine: 'alpha',
        ownerId: '21',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_REGION_MISMATCH' });

    // Same attack via phoneNormalized 24h match without leadId -> 403 TARGET_REGION_MISMATCH!
    await expect(
      service.callbackMerge(org.actors.admin, {
        eventKey: 'cb-admin-cross-region-phone',
        transcript: '管理员按手机号合并并误提交西区销售',
        phoneRaw: phone,
        regionCode: 'west',
        productLine: 'alpha',
        ownerId: '21',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_REGION_MISMATCH' });

    // Admin submitting east/alpha + east sales 11 targeting an east/beta lead -> 403 TARGET_PRODUCT_LINE_LOCKED!
    const { lead: eastBetaLead } = await service.createLead(org.actors.admin, {
      companyName: '东区Beta客户',
      phoneRaw: synthPhone(902),
      regionCode: 'east',
      productLine: 'beta',
    });
    await expect(
      service.callbackMerge(org.actors.admin, {
        leadId: eastBetaLead.id,
        eventKey: 'cb-admin-cross-pl',
        transcript: '管理员误提交无Beta权限销售',
        regionCode: 'east',
        productLine: 'alpha',
        ownerId: '11',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_PRODUCT_LINE_LOCKED' });

    // Confirm eastLead was never mutated (still owned by 11 in east/sales/A).
    const rows = await org.sql.query<{ owner_id: string; department: string; team: string; region_code: string }>(
      'SELECT owner_id, department, team, region_code FROM crm_leads WHERE id = $1::bigint',
      [eastLead.id],
    );
    expect(String(rows[0].owner_id)).toBe('11');
    expect(rows[0].region_code).toBe('east');
    expect(rows[0].team).toBe('A');

    // Defense-in-depth: even if DB had a corrupted cross-region owner_id, personal view and sales management view still block west sales from reading east lead.
    await org.sql.query('UPDATE crm_leads SET owner_id = 21 WHERE id = $1::bigint', [eastLead.id]);
    const westPersonal = await service.listLeads(org.actors.westSalesW1, { view: 'personal' });
    expect(westPersonal.items).toHaveLength(0);
    const westMgmt = await service.listLeads(org.actors.westSalesW1, { view: 'management' });
    expect(westMgmt.items).toHaveLength(0);
    const westDrill = await service.analyticsDrilldown(org.actors.westSalesW1, { view: 'personal' });
    expect(westDrill.summary.total).toBe(0);
    const westBoard = await service.stageBoard(org.actors.westSalesW1, { view: 'personal' });
    expect(westBoard.total).toBe(0);
  });
});
