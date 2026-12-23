import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calculateWorkingHours,
  isLeadOverdue48h,
  normalizePhone,
} from '../src/shared/leads';
import { CRM_WORKBENCH_REGISTRATION, searchCrm } from '../src/shared/shell-domain';
import { CrmDenied, createActorReader, type CrmActor } from '../src/server/access';
import { accessAction, leadActions } from '../src/server/actions';
import {
  createDbLeaderResolver,
  createDbOwnerScopeResolver,
  type LeadSqlAdapter,
  type LeadSqlClient,
} from '../src/server/lead-db';
import {
  assertLeadUniqueIndexes,
  buildLeadDdlStatements,
  CRM_LEAD_INDEX_NAMES,
  ensureLeadSchema,
} from '../src/server/lead-schema';
import {
  createLeadService,
  CrmLeadError,
  type DealCreatorAdapter,
  type RegistryLookup,
} from '../src/server/lead-service';
import { buildCrmDdlStatements } from '../src/server/schema';

const phone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

function makePgliteAdapter(pg: PGlite, onSql?: (sql: string) => void): LeadSqlAdapter {
  const wrap = (runner: { query: PGlite['query'] }): LeadSqlClient => ({
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      onSql?.(sql);
      const res = await runner.query<T>(sql, [...params]);
      return res.rows;
    },
  });
  return {
    query: (sql, params) => wrap(pg).query(sql, params),
    transaction: fn => pg.transaction(tx => fn(wrap(tx as unknown as { query: PGlite['query'] }))),
  };
}

function makeHostFixture() {
  const tables: Record<string, Record<string, unknown>[]> = {
    users: [
      { id: 1 }, // admin
      { id: 10 }, // marketing east alpha
      { id: 20 }, // sales team lead east alpha team-east-1
      { id: 21 }, // sales team lead west beta team-west-1
      { id: 30 }, // sales rep east alpha team-east-1
      { id: 31 }, // sales rep east alpha team-east-1 (peer)
      { id: 32 }, // sales rep east alpha team-east-2 (other team)
      { id: 40 }, // viewer east alpha
    ],
    rolesUsers: [
      { userId: 1, roleName: 'crm_admin' },
      { userId: 10, roleName: 'crm_marketing' },
      { userId: 20, roleName: 'crm_team_lead' },
      { userId: 21, roleName: 'crm_team_lead' },
      { userId: 30, roleName: 'crm_sales' },
      { userId: 31, roleName: 'crm_sales' },
      { userId: 32, roleName: 'crm_sales' },
      { userId: 40, roleName: 'crm_viewer' },
    ],
    crm_user_scope_ext: [
      { user_id: 1, region: 'east', team_id: 'hq', org_path: 'HQ/Admin', product_lines: ['alpha', 'beta'], enabled: true },
      { user_id: 10, region: 'east', team_id: 'mkt-east', org_path: 'East/Marketing', product_lines: ['alpha'], enabled: true },
      { user_id: 20, region: 'east', team_id: 'team-east-1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 21, region: 'west', team_id: 'team-west-1', org_path: 'West/Sales', product_lines: ['beta'], enabled: true },
      { user_id: 30, region: 'east', team_id: 'team-east-1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 31, region: 'east', team_id: 'team-east-1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 32, region: 'east', team_id: 'team-east-2', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 40, region: 'east', team_id: 'team-east-1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
    ],
    crm_org_norm_rules: [
      { pattern: 'HQ/Admin', region: 'east', dept_id: 'hq', enabled: true },
      { pattern: 'East/Marketing', region: 'east', dept_id: 'marketing', enabled: true },
      { pattern: 'East/Sales', region: 'east', dept_id: 'sales', enabled: true },
      { pattern: 'West/Sales', region: 'west', dept_id: 'sales', enabled: true },
    ],
  };

  const db = {
    getRepository: (name: string) => ({
      find: async ({ filter }: { filter: Record<string, unknown> }) =>
        (tables[name] ?? []).filter(row =>
          Object.entries(filter).every(([k, v]) => String(row[k]) === String(v))),
    }),
  } as unknown as Database;

  const read = createActorReader(db, async uid => ({
    userId: uid,
    channel: 'feishu',
    externalId: 'syn-' + uid,
    externalIdType: 'open_id',
    source: 'users',
  }));

  return { tables, db, read };
}

describe('CRM Phase 1 Batch 2 · 1A Leads Backend & Security Hardlines', () => {
  let pg: PGlite;
  let executedSql: string[] = [];

  beforeAll(async () => {
    pg = new PGlite();
    await pg.exec(buildCrmDdlStatements().join(';'));
    await pg.exec(buildLeadDdlStatements().join(';'));
  }, 20000);

  afterAll(async () => {
    await pg.close();
  });

  beforeEach(async () => {
    executedSql = [];
    await pg.exec('TRUNCATE crm_lead_events, crm_leads, crm_routing_rules RESTART IDENTITY CASCADE');
  });

  it('creates exact PG16 lowercase indexes <= 29B idempotently and never runs DDL during business writes', async () => {
    expect(CRM_LEAD_INDEX_NAMES.every(name => name === name.toLowerCase() && Buffer.byteLength(name) <= 29)).toBe(true);

    // Repeat bootstrap via ensureLeadSchema using a Database wrapper over PGlite
    const pgDb = {
      sequelize: {
        transaction: <T>(fn: (tx: object) => Promise<T>) => pg.transaction(tx => fn(tx as unknown as object)),
        query: (sql: string, opts?: { transaction?: { query: PGlite['query'] } }) =>
          opts?.transaction ? opts.transaction.query(sql) : pg.query(sql),
      },
    } as unknown as Database;

    await ensureLeadSchema(pgDb);
    await ensureLeadSchema(pgDb);

    const idxRes = await pg.query<{ indexname: string; indexdef: string }>(
      "SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('crm_leads', 'crm_lead_events')",
    );
    expect(idxRes.rows.map(r => r.indexname).sort()).toEqual([...CRM_LEAD_INDEX_NAMES].sort());
    expect(() => assertLeadUniqueIndexes(idxRes.rows)).not.toThrow();

    // Verify ZERO DDL statements occur during business write transactions
    const { db, read } = makeHostFixture();
    const marketing = await read('10');
    const service = createLeadService({
      sql: makePgliteAdapter(pg, sql => executedSql.push(sql)),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
    });

    await service.asrExtract(marketing, {
      eventKey: 'evt-no-ddl-1',
      recordingId: 'rec-no-ddl-1',
      companyName: '星辰声学科技有限公司',
      phone: phone(1),
      productLine: 'alpha',
      intentSummary: '咨询工业声学检测系统',
    });

    const ddlHits = executedSql.filter(s => /\b(?:CREATE|ALTER|DROP)\s+(?:TABLE|UNIQUE|INDEX)\b/i.test(s));
    expect(ddlHits).toEqual([]);
  });

  it('handles asr-extract (low confidence, null invalid phone, idempotency), callback-merge (24h, manual preservation, reassign auth), and multimodal-capture', async () => {
    const { db, read } = makeHostFixture();
    const marketing = await read('10');
    const teamLead = await read('20');
    const sales = await read('30');
    let clock = new Date('2026-12-20T02:00:00.000Z');

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
      now: () => clock,
    });

    // Invalid phones normalize to NULL and do not collide
    expect(normalizePhone('invalid-phone')).toBeNull();
    expect(normalizePhone(['139', '0000', '0000'].join(''))).toBeNull();

    const asr1 = await service.asrExtract(marketing, {
      eventKey: 'asr-1',
      recordingId: 'rec-1',
      companyName: '待确认',
      phone: 'bad-phone',
      productLine: 'alpha',
      fieldConfidences: { companyName: 0.4, intentSummary: 0.9 },
      intentSummary: '初步语音询价',
    });
    expect(asr1.lead.phoneNormalized).toBeNull();
    expect(asr1.lowConfidenceFields).toEqual(['companyName']);

    // Second lead with NULL phone succeeds without unique collision
    const asr2 = await service.asrExtract(marketing, {
      eventKey: 'asr-2',
      recordingId: 'rec-2',
      companyName: '第二家无号客户',
      phone: null,
      productLine: 'alpha',
    });
    expect(asr2.lead.id).not.toBe(asr1.lead.id);

    // Recording idempotency
    const asr1Repeat = await service.asrExtract(marketing, {
      eventKey: 'asr-1-other-key',
      recordingId: 'rec-1',
      companyName: '重复录音',
      phone: null,
      productLine: 'alpha',
    });
    expect(asr1Repeat.idempotent).toBe(true);
    expect(asr1Repeat.lead.id).toBe(asr1.lead.id);

    // Multimodal capture with manual company name
    const mm = await service.multimodalCapture(teamLead, {
      eventKey: 'mm-1',
      companyName: '人工确认精密仪器有限公司',
      companyNameManual: true,
      phone: phone(10),
      productLine: 'alpha',
      inputs: [
        { kind: 'image', content: '名片图片摘要' },
        { kind: 'text', content: '微信文字需求' },
        { kind: 'voice', content: '语音补充说明' },
      ],
    });
    expect(mm.lead.intakeModality).toBe('mixed');
    expect(mm.lead.companyNameManual).toBe(true);

    // Callback merge within 24h preserves manual company name and owner
    clock = new Date('2026-12-20T10:00:00.000Z');
    const merged = await service.callbackMerge(teamLead, {
      eventKey: 'cb-1',
      recordingId: 'rec-cb-1',
      leadId: mm.lead.id,
      transcript: '二次回访确认测试台架参数',
      extractedCompanyName: 'ASR误识别公司名',
      intentAppend: '需要两套演示样机',
    });
    expect(merged.lead.companyName).toBe('人工确认精密仪器有限公司');
    expect(merged.lead.ownerId).toBe(teamLead.id);

    // Callback merge reassign permission check: sales rep gets 403, team lead succeeds
    await pg.query('UPDATE crm_leads SET owner_id = $1::bigint WHERE id = $2::bigint', [sales.id, mm.lead.id]);
    await expect(service.callbackMerge(sales, {
      eventKey: 'cb-sales-reassign',
      leadId: mm.lead.id,
      transcript: '销售尝试通过回访改派',
      reassignOwnerId: '31',
    })).rejects.toThrow(CrmDenied);

    const reassignedCb = await service.callbackMerge(teamLead, {
      eventKey: 'cb-lead-reassign',
      leadId: mm.lead.id,
      transcript: '组长回访改派给同组同事',
      reassignOwnerId: '31',
      reassignReason: '主跟进人出差',
    });
    expect(reassignedCb.lead.ownerId).toBe('31');

    // >24h callback rejected
    clock = new Date('2026-12-22T12:00:00.000Z');
    await expect(service.callbackMerge(teamLead, {
      eventKey: 'cb-expired',
      leadId: mm.lead.id,
      transcript: '超窗回访',
    })).rejects.toMatchObject({ status: 409, code: 'CALLBACK_WINDOW_EXPIRED' });
  });

  it('enforces registryVerify in-tx FOR UPDATE re-auth, placeholder skip, and enterprise/university isolation', async () => {
    const { db, read } = makeHostFixture();
    const salesA = await read('30');
    const salesB = await read('31');

    const registryLookup: RegistryLookup = async name => {
      if (name === '华东声学研究院') {
        return [
          { registeredName: '华东声学研究院有限公司', entityType: 'enterprise', operatingStatus: 'active', creditCode: 'ENT-01' },
          { registeredName: '华东声学研究院（高校重点实验室）', entityType: 'university', operatingStatus: 'active', creditCode: 'UNI-01' },
        ];
      }
      return [{ registeredName: name, entityType: 'enterprise', operatingStatus: 'active', creditCode: 'ENT-99' }];
    };

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
      registryLookup,
    });

    // Placeholder skip
    const ph = await service.asrExtract(salesA, {
      eventKey: 'reg-ph-create',
      recordingId: 'rec-reg-ph',
      companyName: '待确认',
      productLine: 'alpha',
    });
    const phVerify = await service.registryVerify(salesA, { leadId: ph.lead.id, eventKey: 'reg-ph-verify' });
    expect(phVerify.skipped).toBe(true);
    expect(phVerify.lead.registryStatus).toBe('skipped_placeholder');

    // Same-name enterprise vs university isolation
    const dual = await service.asrExtract(salesA, {
      eventKey: 'reg-dual-create',
      recordingId: 'rec-reg-dual',
      companyName: '华东声学研究院',
      phone: phone(20),
      productLine: 'alpha',
    });
    const dualVerify = await service.registryVerify(salesA, { leadId: dual.lead.id, eventKey: 'reg-dual-verify' });
    expect(dualVerify.isolated).toBe(true);
    expect(dualVerify.lead.registryStatus).toBe('mismatch');
    expect(dualVerify.lead.registryPayload).toMatchObject({
      isolated: true,
      reason: 'same_name_entity_type_isolation',
    });

    // In-transaction FOR UPDATE re-authorization: simulate owner transfer before verify commits
    await pg.query('UPDATE crm_leads SET owner_id = $1::bigint WHERE id = $2::bigint', [salesB.id, dual.lead.id]);
    await expect(service.registryVerify(salesA, {
      leadId: dual.lead.id,
      eventKey: 'reg-reauth-denied',
    })).rejects.toThrow(CrmDenied);
  });

  it('runs four-source dedup with valid-phone-only matching, cross-scope masking, and same-company-diff-phone create', async () => {
    const { db, read } = makeHostFixture();
    const teamLeadEast = await read('20');
    const teamLeadWest = await read('21');

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
      dedupProviders: {
        accounts: async () => [{
          id: 'acc-900',
          companyName: '跨区保密制造公司',
          phoneNormalized: phone(30),
          ownerId: '21',
          department: 'sales',
          team: 'team-west-1',
          region: 'west',
          productLine: 'beta',
        }],
        pool: async () => [],
        upstream: async () => [],
      },
    });

    // Create an east alpha lead with valid phone(31) and another with NULL phone
    await service.asrExtract(teamLeadEast, {
      eventKey: 'dedup-seed-1',
      recordingId: 'rec-dedup-1',
      companyName: '同城精密制造有限公司',
      phone: phone(31),
      productLine: 'alpha',
    });
    await service.asrExtract(teamLeadEast, {
      eventKey: 'dedup-seed-null',
      recordingId: 'rec-dedup-null',
      companyName: '待确认',
      phone: null,
      productLine: 'alpha',
    });

    // Invalid phone never matches NULL phones in DB
    const invalidCheck = await service.fourSourceDedup(teamLeadEast, { phone: 'not-a-phone', productLine: 'alpha' });
    expect(invalidCheck.hasHardDuplicate).toBe(false);
    expect(invalidCheck.candidates).toEqual([]);

    // Cross-scope phone match is masked with zero PII leaked
    const crossScope = await service.fourSourceDedup(teamLeadEast, { phone: phone(30), productLine: 'alpha' });
    expect(crossScope.hasHardDuplicate).toBe(true);
    expect(crossScope.candidates).toHaveLength(1);
    expect(crossScope.candidates[0]).toMatchObject({
      source: 'accounts',
      matchType: 'phone',
      inScope: false,
      masked: true,
    });
    expect(crossScope.candidates[0].companyName).toBeUndefined();
    expect(crossScope.candidates[0].ownerId).toBeUndefined();
    expect(crossScope.candidates[0].recordId).toBeUndefined();

    // West lead checking east phone also gets masked result
    const westCheck = await service.fourSourceDedup(teamLeadWest, { phone: phone(31), productLine: 'beta' });
    expect(westCheck.candidates[0].masked).toBe(true);

    // Same company with different valid phone -> allowed to create new lead
    const diffPhone = await service.fourSourceDedup(teamLeadEast, {
      companyName: '同城精密制造有限公司',
      phone: phone(32),
      productLine: 'alpha',
    });
    expect(diffPhone.hasHardDuplicate).toBe(false);
    expect(diffPhone.suggestion).toBe('create_new_same_company_diff_phone');
  });

  it('blocks crm_sales from route, blocks route on assigned/converted leads, and enforces proxy brand source override', async () => {
    const { db, read } = makeHostFixture();
    const marketing = await read('10');
    const teamLead = await read('20');
    const sales = await read('30');

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
    });

    const created = await service.asrExtract(marketing, {
      eventKey: 'route-seed',
      recordingId: 'rec-route-seed',
      companyName: '代采测试客户有限公司',
      phone: phone(40),
      productLine: 'alpha',
      intentSummary: '明确指定品牌代采需求，预算充足',
    });

    // Hardline 1: crm_sales calling route is blocked with 403
    await expect(service.proxyOwnerRoute(sales, {
      leadId: created.lead.id,
      eventKey: 'route-by-sales',
      terminalCustomerOwnerId: '30',
    })).rejects.toMatchObject({ status: 403, code: 'ROUTE_ROLE_DENIED' });

    // Marketing routes during pending_triage: terminal owner priority + proxy brand forces '客户介绍'
    const routed = await service.proxyOwnerRoute(marketing, {
      leadId: created.lead.id,
      eventKey: 'route-by-mkt',
      terminalCustomerOwnerId: '30',
      callerOwnerId: '31',
      proxyBrandSpecified: true,
    });
    expect(routed.routeReason).toBe('terminal_customer_owner');
    expect(routed.lead.ownerId).toBe('30');
    expect(routed.lead.originalOwnerId).toBe(marketing.id);
    expect(routed.lead.sourceChannel).toBe('客户介绍');
    expect(routed.lead.proxyBrandSpecified).toBe(true);

    // Explainable score produces S/A/B/C and explicit factors
    const scored = await service.explainableScore(marketing, {
      leadId: created.lead.id,
      eventKey: 'score-1',
      budgetSignal: 'high',
    });
    expect(['S', 'A', 'B', 'C']).toContain(scored.score.grade);
    expect(scored.score.factors.length).toBeGreaterThanOrEqual(5);

    // Confirm & assign via leaderReassign -> lead becomes 'assigned'
    const confirmed = await service.marketConfirm(marketing, {
      leadId: created.lead.id,
      eventKey: 'mc-route-test',
      decision: 'confirm',
    });
    const assigned = await service.leaderReassign(teamLead, {
      leadId: confirmed.lead.id,
      eventKey: 'lr-route-test',
      targetOwnerId: '30',
      expectedVersion: confirmed.lead.version,
      reason: '正常分派',
    });
    expect(assigned.lead.status).toBe('assigned');

    // Hardline 2: calling route on an already-assigned lead is strictly rejected!
    await expect(service.proxyOwnerRoute(teamLead, {
      leadId: assigned.lead.id,
      eventKey: 'route-after-assigned',
      terminalCustomerOwnerId: '31',
    })).rejects.toMatchObject({ status: 403, code: 'ROUTE_ALREADY_ASSIGNED' });
  });

  it('completes two-tier dispatch WITHOUT leaderId (marketConfirm -> leader visible & reassign -> market 403) and rejects missing/ambiguous leaders', async () => {
    const { tables, db, read } = makeHostFixture();
    const marketing = await read('10');
    const teamLead = await read('20');
    const salesA = await read('30');

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
    });

    // Non-inquiry traceable archive
    const junk = await service.asrExtract(marketing, {
      eventKey: 'junk-1',
      recordingId: 'rec-junk-1',
      companyName: '推销电话',
      phone: phone(50),
      productLine: 'alpha',
    });
    const archived = await service.marketConfirm(marketing, {
      leadId: junk.lead.id,
      eventKey: 'mc-archive-1',
      decision: 'archive_non_inquiry',
      archiveReason: '非询盘推销来电',
    });
    expect(archived.lead.status).toBe('archived_non_inquiry');
    expect(archived.lead.archiveReason).toBe('非询盘推销来电');

    // Real inquiry: marketConfirm WITHOUT leaderId resolves sales team lead (20), NEVER marketing (10)
    const inquiry = await service.asrExtract(marketing, {
      eventKey: 'inq-1',
      recordingId: 'rec-inq-1',
      companyName: '目标声学实验室',
      phone: phone(51),
      productLine: 'alpha',
    });
    const confirmed = await service.marketConfirm(marketing, {
      leadId: inquiry.lead.id,
      eventKey: 'mc-confirm-1',
      decision: 'confirm',
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.leaderId).toBe('20');
    expect(confirmed.lead.leaderId).not.toBe(marketing.id);
    expect(confirmed.lead.department).toBe('sales');
    expect(confirmed.lead.team).toBe('team-east-1');

    // Sales team lead sees it immediately in analytics/detail
    const visibleToLeader = await service.analyticsDrilldown(teamLead, { status: 'pending_dispatch' });
    expect(visibleToLeader.items.map(i => i.id)).toContain(confirmed.lead.id);

    // Marketing trying leaderReassign gets 403!
    await expect(service.leaderReassign(marketing, {
      leadId: confirmed.lead.id,
      eventKey: 'lr-mkt-forbid',
      targetOwnerId: salesA.id,
      expectedVersion: confirmed.lead.version,
      reason: '市场尝试越权改派',
    })).rejects.toMatchObject({ status: 403, code: 'REASSIGN_ROLE_DENIED' });

    // Team lead cross-team reassign (to team-east-2 user 32) gets 403!
    await expect(service.leaderReassign(teamLead, {
      leadId: confirmed.lead.id,
      eventKey: 'lr-cross-team',
      targetOwnerId: '32',
      expectedVersion: confirmed.lead.version,
      reason: '跨组改派应拦截',
    })).rejects.toMatchObject({ status: 403, code: 'TARGET_OUT_OF_JURISDICTION' });

    // Team lead reassigns within team-east-1 + idempotency by eventKey
    const assigned = await service.leaderReassign(teamLead, {
      leadId: confirmed.lead.id,
      eventKey: 'lr-ok-1',
      targetOwnerId: salesA.id,
      expectedVersion: confirmed.lead.version,
      reason: '分配给片区主责销售',
    });
    expect(assigned.lead.status).toBe('assigned');
    expect(assigned.lead.ownerId).toBe(salesA.id);

    const assignedRepeat = await service.leaderReassign(teamLead, {
      leadId: confirmed.lead.id,
      eventKey: 'lr-ok-1',
      targetOwnerId: salesA.id,
      expectedVersion: confirmed.lead.version,
      reason: '重复提交幂等',
    });
    expect(assignedRepeat.idempotent).toBe(true);
    expect(assignedRepeat.lead.ownerId).toBe(salesA.id);

    // Version conflict check
    await expect(service.leaderReassign(teamLead, {
      leadId: confirmed.lead.id,
      eventKey: 'lr-stale-ver',
      targetOwnerId: '31',
      expectedVersion: 1,
      reason: '过期版本',
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

    // Ambiguous leaders -> 409 LEADER_CONFLICT
    tables.users.push({ id: 22 });
    tables.rolesUsers.push({ userId: 22, roleName: 'crm_team_lead' });
    tables.crm_user_scope_ext.push({
      user_id: 22, region: 'east', team_id: 'team-east-2', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true,
    });
    const inqConflict = await service.asrExtract(marketing, {
      eventKey: 'inq-conflict',
      recordingId: 'rec-inq-conflict',
      companyName: '冲突测试客户',
      phone: phone(52),
      productLine: 'alpha',
    });
    await expect(service.marketConfirm(marketing, {
      leadId: inqConflict.lead.id,
      eventKey: 'mc-conflict',
      decision: 'confirm',
    })).rejects.toMatchObject({ status: 409, code: 'LEADER_CONFLICT' });

    // Missing leader -> 422 LEADER_NOT_FOUND
    tables.rolesUsers = tables.rolesUsers.filter(r => r.roleName !== 'crm_team_lead');
    await expect(service.marketConfirm(marketing, {
      leadId: inqConflict.lead.id,
      eventKey: 'mc-missing',
      decision: 'confirm',
    })).rejects.toMatchObject({ status: 422, code: 'LEADER_NOT_FOUND' });
  });

  it('blocks cross-region explicit leaderId in marketConfirm even when productLine matches, preventing cross-region privacy leak', async () => {
    const { tables, db, read } = makeHostFixture();
    // Add a West sales team lead sharing the same product line ('alpha') as East marketing
    tables.users.push({ id: 23 });
    tables.rolesUsers.push({ userId: 23, roleName: 'crm_team_lead' });
    tables.crm_user_scope_ext.push({
      user_id: 23, region: 'west', team_id: 'team-west-alpha', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true,
    });

    const marketingEast = await read('10');
    const teamLeadWestAlpha = await read('23');

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
    });

    const eastLead = await service.asrExtract(marketingEast, {
      eventKey: 'cross-region-seed',
      recordingId: 'rec-cross-region',
      companyName: '东区保密声学客户',
      contactName: '东区联系人',
      phone: phone(55),
      productLine: 'alpha',
      intentSummary: '东区敏感询价与回访内容',
    });

    // East marketing attempting to dispatch East lead to West team lead (same productLine 'alpha') must fail
    await expect(service.marketConfirm(marketingEast, {
      leadId: eastLead.lead.id,
      eventKey: 'mc-cross-region-denied',
      decision: 'confirm',
      leaderId: '23',
    })).rejects.toMatchObject({ status: 422, code: 'LEADER_SCOPE_INVALID' });

    // West team lead must still be denied access to the East lead & its event timeline
    await expect(service.getLeadDetail(teamLeadWestAlpha, eastLead.lead.id))
      .rejects.toThrow(CrmDenied);
    const westAnalytics = await service.analyticsDrilldown(teamLeadWestAlpha);
    expect(westAnalytics.total).toBe(0);

    // Same-region explicit leaderId ('20') succeeds
    const confirmedSameRegion = await service.marketConfirm(marketingEast, {
      leadId: eastLead.lead.id,
      eventKey: 'mc-same-region-ok',
      decision: 'confirm',
      leaderId: '20',
    });
    expect(confirmedSameRegion.lead.status).toBe('pending_dispatch');
    expect(confirmedSameRegion.lead.leaderId).toBe('20');
    expect(confirmedSameRegion.lead.team).toBe('team-east-1');
  });

  it('enforces advanceStage RBAC & optimistic lock, 48h working-hours SLA, convert-to-deal uniqueness & honest refusal', async () => {
    const { db, read } = makeHostFixture();
    const marketing = await read('10');
    const teamLead = await read('20');
    const salesA = await read('30');
    const salesB = await read('31');

    // Pure 48 working hours test: Fri 2026-12-18 02:00Z (10:00 +08) -> Tue 2026-12-22 02:00Z (10:00 +08)
    // Sat 12-19 & Sun 12-20 excluded = 48 working hours (not overdue). Adding holiday 2026-12-21 = 24 working hours.
    const start = new Date('2026-12-18T02:00:00.000Z');
    const endTue = new Date('2026-12-22T02:00:00.000Z');
    const endWed = new Date('2026-12-23T03:00:00.000Z');
    expect(calculateWorkingHours(start, endTue)).toBe(48);
    expect(isLeadOverdue48h(start, null, endTue)).toBe(false);
    expect(calculateWorkingHours(start, endTue, new Set(['2026-12-21']))).toBe(24);
    expect(isLeadOverdue48h(start, null, endWed, new Set(['2026-12-21']))).toBe(true);

    let downstreamReady = false;
    let dealSeq = 0;
    const dealCreator: DealCreatorAdapter = {
      isReady: async () => downstreamReady,
      createDeal: async ({ lead }) => ({ ready: true, dealId: `DEAL-${lead.id}-${++dealSeq}` }),
    };

    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
      dealCreator,
      holidays: new Set(['2026-12-21']),
      now: () => endWed,
    });

    const created = await service.asrExtract(marketing, {
      eventKey: 'stage-seed',
      recordingId: 'rec-stage-seed',
      companyName: '商机转化客户有限公司',
      phone: phone(60),
      productLine: 'alpha',
    });
    const confirmed = await service.marketConfirm(marketing, {
      leadId: created.lead.id,
      eventKey: 'stage-mc',
      decision: 'confirm',
    });
    const assigned = await service.leaderReassign(teamLead, {
      leadId: confirmed.lead.id,
      eventKey: 'stage-lr',
      targetOwnerId: salesA.id,
      expectedVersion: confirmed.lead.version,
      reason: '分派销售A',
    });

    // Backdate dispatched_at to Friday so analytics marks overdue48h = true
    await pg.query('UPDATE crm_leads SET dispatched_at = $1::timestamptz WHERE id = $2::bigint', [start.toISOString(), assigned.lead.id]);
    const analytics = await service.analyticsDrilldown(salesA, { overdueOnly: true });
    expect(analytics.summary.overdue48hCount).toBe(1);
    expect(analytics.items[0].overdue48h).toBe(true);

    // SQL WHERE anti-IDOR: salesB cannot see salesA's lead
    const salesBView = await service.analyticsDrilldown(salesB);
    expect(salesBView.total).toBe(0);
    expect(salesBView.emptyKind).toBe('no_data');

    // Hardline: advanceStage denies non-owner salesB AND marketing (403)
    await expect(service.advanceStage(salesB, {
      leadId: assigned.lead.id,
      eventKey: 'adv-salesB',
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version,
    })).rejects.toMatchObject({ status: 403 });

    await expect(service.advanceStage(marketing, {
      leadId: assigned.lead.id,
      eventKey: 'adv-mkt',
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version,
    })).rejects.toMatchObject({ status: 403, code: 'STAGE_ADVANCE_DENIED' });

    // Optimistic lock conflict on stale version
    await expect(service.advanceStage(salesA, {
      leadId: assigned.lead.id,
      eventKey: 'adv-stale',
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version - 1,
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

    // Owner advances dispatched -> contacted -> qualified
    const contacted = await service.advanceStage(salesA, {
      leadId: assigned.lead.id,
      eventKey: 'adv-1',
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version,
    });
    expect(contacted.lead.stage).toBe('contacted');
    expect(contacted.lead.firstResponseAt).not.toBeNull();

    // Downstream not ready -> honest 503 refusal, lead stays assigned
    await expect(service.convertToDeal(salesA, {
      leadId: contacted.lead.id,
      eventKey: 'conv-not-ready',
    })).rejects.toMatchObject({ status: 503, code: 'DEAL_SERVICE_NOT_READY' });

    // Downstream ready -> unique conversion + repeat returns exact same dealId
    downstreamReady = true;
    const conv1 = await service.convertToDeal(salesA, {
      leadId: contacted.lead.id,
      eventKey: 'conv-ok-1',
    });
    expect(conv1.lead.status).toBe('converted');
    expect(conv1.idempotent).toBe(false);
    expect(conv1.dealId).toBe(`DEAL-${contacted.lead.id}-1`);

    const conv2 = await service.convertToDeal(salesA, {
      leadId: contacted.lead.id,
      eventKey: 'conv-ok-2',
    });
    expect(conv2.idempotent).toBe(true);
    expect(conv2.dealId).toBe(conv1.dealId);
  });

  it('guards global search with hasContactData() and returns productLines in access & leadMeta', async () => {
    const samplePhone = phone(77);
    const formattedPhone = ['+86', '139', '0000', '0077'].join('-');
    expect(searchCrm(samplePhone)).toEqual([]);
    expect(searchCrm(formattedPhone)).toEqual([]);
    expect(searchCrm('user@example.com')).toEqual([]);
    expect(await CRM_WORKBENCH_REGISTRATION.searchAdapter!(formattedPhone)).toEqual([]);
    expect(await CRM_WORKBENCH_REGISTRATION.searchAdapter!('user@example.com')).toEqual([]);
    expect(searchCrm('线索').length).toBeGreaterThan(0);

    const { db, read } = makeHostFixture();
    const service = createLeadService({
      sql: makePgliteAdapter(pg),
      leaderResolver: createDbLeaderResolver(db),
      ownerScopeResolver: createDbOwnerScopeResolver(db),
    });

    const makeCtx = (userIdVal: number | undefined, role: string): ActionContext => ({
      state: { currentUser: userIdVal ? { id: userIdVal } : undefined, currentRole: role },
      request: { method: 'GET' },
      headers: {},
      set: vi.fn(),
      throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
    });

    const accessCtx = makeCtx(1, 'crm_admin');
    await accessAction(read)(accessCtx, vi.fn());
    expect(accessCtx.body).toEqual({
      roles: ['crm_admin'],
      readOnly: false,
      productLines: ['alpha', 'beta'],
    });

    const metaCtx = makeCtx(10, 'crm_marketing');
    await leadActions(read, service).leadMeta(metaCtx, vi.fn());
    expect(metaCtx.body).toMatchObject({
      roles: ['crm_marketing'],
      productLines: ['alpha'],
      readOnly: false,
    });

    const anonMetaCtx = makeCtx(undefined, 'anonymous');
    await expect(leadActions(read, service).leadMeta(anonMetaCtx, vi.fn()))
      .rejects.toMatchObject({ status: 401, code: 'CRM_UNAUTHENTICATED' });
  });
});
