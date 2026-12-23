import { PGlite } from '@electric-sql/pglite';
import type { ActionContext } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calcWorkingHours, hasContactData } from '../src/shared/leads';
import { CrmDenied, type CrmActor } from '../src/server/access';
import { guardResources } from '../src/server/actions';
import { createLeadsActions } from '../src/server/leads-actions';
import { ensureLeadSchema, type SqlExecutor } from '../src/server/leads-schema';
import { CrmLeadError, CrmLeadsService, type LeadsServiceDeps, type StaffProfile } from '../src/server/leads-service';
import { buildCrmDdlStatements } from '../src/server/schema';

const makePhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

function createPgliteExecutor(db: PGlite): SqlExecutor {
  return {
    query: (sql, params) => db.query(sql, params),
  };
}

const marketingActor: CrmActor = {
  id: '10',
  roles: ['crm_marketing'],
  department: 'sales',
  team: 'A',
  region: 'east',
  productLines: ['alpha'],
  impersonating: false,
};

const leaderTeamA: CrmActor = {
  id: '20',
  roles: ['crm_team_lead'],
  department: 'sales',
  team: 'A',
  region: 'east',
  productLines: ['alpha'],
  impersonating: false,
};

const leaderTeamB: CrmActor = {
  id: '21',
  roles: ['crm_team_lead'],
  department: 'sales',
  team: 'B',
  region: 'east',
  productLines: ['alpha'],
  impersonating: false,
};

const salesTeamA: CrmActor = {
  id: '30',
  roles: ['crm_sales'],
  department: 'sales',
  team: 'A',
  region: 'east',
  productLines: ['alpha'],
  impersonating: false,
};

const salesTeamB: CrmActor = {
  id: '31',
  roles: ['crm_sales'],
  department: 'sales',
  team: 'B',
  region: 'east',
  productLines: ['alpha'],
  impersonating: false,
};

const adminActor: CrmActor = {
  id: '1',
  roles: ['crm_admin'],
  department: 'sales',
  team: 'A',
  region: 'east',
  productLines: ['alpha', 'beta'],
  impersonating: false,
};

describe('CrmLeadsService PG16 integration', () => {
  let db: PGlite;
  let exec: SqlExecutor;

  beforeEach(async () => {
    db = new PGlite();
    exec = createPgliteExecutor(db);
    // Bootstrap Batch 1 tables + host rolesUsers table for DB leader resolver tests
    await db.exec(buildCrmDdlStatements().join(';'));
    await db.exec(`
      CREATE TABLE IF NOT EXISTS "rolesUsers" (
        "userId" BIGINT NOT NULL,
        "roleName" VARCHAR(128) NOT NULL,
        "default" BOOLEAN NOT NULL DEFAULT FALSE
      );
    `);
    await ensureLeadSchema(exec);

    // Seed org norm rules, scopes & rolesUsers
    await db.query(
      `INSERT INTO crm_org_norm_rules (pattern, region, dept_id, enabled, version)
       VALUES ('East/Sales', 'east', 'sales', TRUE, 1)`,
    );
    await db.query(
      `INSERT INTO crm_user_scope_ext (user_id, region, org_path, team_id, product_lines, enabled, version)
       VALUES (10, 'east', 'East/Sales', 'A', '["alpha"]', TRUE, 1),
              (20, 'east', 'East/Sales', 'A', '["alpha"]', TRUE, 1),
              (21, 'east', 'East/Sales', 'B', '["alpha"]', TRUE, 1),
              (30, 'east', 'East/Sales', 'A', '["alpha"]', TRUE, 1),
              (31, 'east', 'East/Sales', 'B', '["alpha"]', TRUE, 1)`,
    );
    await db.query(
      `INSERT INTO "rolesUsers" ("userId", "roleName")
       VALUES (10, 'crm_marketing'),
              (20, 'crm_team_lead'),
              (21, 'crm_team_lead'),
              (30, 'crm_sales'),
              (31, 'crm_sales')`,
    );
  }, 20000);

  afterEach(async () => {
    await db.close();
  });

  it('dedups concurrent same-phone creation and allows same-company different-phone independent leads', async () => {
    const service = new CrmLeadsService({ executor: exec });
    const phone1 = makePhone(1001);
    const phone2 = makePhone(1002);

    const [r1, r2] = await Promise.all([
      service.createLead(marketingActor, { companyName: '华东智造科技', phone: phone1, productLine: 'alpha' }),
      service.createLead(marketingActor, { companyName: '华东智造科技', phone: phone1, productLine: 'alpha' }),
    ]);

    expect([r1.created, r2.created].filter(Boolean)).toHaveLength(1);
    expect([r1.duplicate, r2.duplicate].filter(Boolean)).toHaveLength(1);

    // Same company with different phone MUST create a new independent lead
    const r3 = await service.createLead(marketingActor, {
      companyName: '华东智造科技',
      phone: phone2,
      productLine: 'alpha',
    });
    expect(r3.created).toBe(true);
    expect(r3.lead?.company_name).toBe('华东智造科技');
    expect(r3.matches?.some(m => m.matchType === 'company_recommend_owner' && m.canCreateNew)).toBe(true);

    const count = await db.query<{ id: number }>(`SELECT id FROM crm_leads`);
    expect(count.rows).toHaveLength(2);
  });

  it('enforces 24h callback-merge boundary, preserves verified company & owner, and stops external write on readback failure', async () => {
    let clock = new Date('2026-12-20T08:00:00Z');
    const updateLead = vi.fn(async () => undefined);
    const readByCode = vi.fn(async () => null);
    const service = new CrmLeadsService({
      executor: exec,
      now: () => clock,
      externalLeadAdapter: { readByCode, updateLead },
    });

    const created = await service.createLead(marketingActor, {
      companyName: '已核定精密设备有限公司',
      companyVerified: true,
      phone: makePhone(1010),
      productLine: 'alpha',
    });
    const leadId = created.lead!.id;

    // Attach external_code and owner_id manually to simulate assigned lead
    await db.query(
      `UPDATE crm_leads SET owner_id = 30, owner_locked = TRUE, external_code = 'EXT-900' WHERE id = $1::bigint`,
      [leadId],
    );

    // Within 24h: fills empty requirement, preserves verified company & locked owner; readback fails => updateLead NOT called!
    clock = new Date('2026-12-21T07:00:00Z');
    const merged = await service.callbackMerge(marketingActor, {
      leadId,
      companyName: '误覆盖公司名',
      requirement: '需要高频声学测试仪报价',
      ownerId: '31',
    });
    expect(merged.merged).toBe(true);
    expect(merged.lead.company_name).toBe('已核定精密设备有限公司');
    expect(merged.lead.owner_id).toBe('30');
    expect(merged.lead.requirement).toBe('需要高频声学测试仪报价');
    expect(merged.syncStatus).toBe('failed');
    expect(readByCode).toHaveBeenCalledWith('EXT-900');
    expect(updateLead).not.toHaveBeenCalled();

    // Beyond 24h: does NOT auto-merge, prompts manual review
    clock = new Date('2026-12-21T09:00:00Z');
    const outOfWindow = await service.callbackMerge(marketingActor, {
      leadId,
      modelHint: 'X-99',
    });
    expect(outOfWindow.merged).toBe(false);
    expect(outOfWindow.outOfWindow).toBe(true);
    expect(outOfWindow.reviewRequired).toBe(true);
  });

  it('routes terminal existing rep > caller rep > crm_routing_rules excluding resigned & key-account specialists, and forces source for channel proxy', async () => {
    await db.query(
      `INSERT INTO crm_routing_rules (code, type, priority, conditions, target, enabled, version)
       VALUES ('R-EAST-ALPHA', 'matrix', 10, '{"region":"east","productLine":"alpha"}', '{"ownerIds":["40","41","30"]}', TRUE, 1)`,
    );

    const profiles: Record<string, StaffProfile> = {
      '40': { userId: '40', resigned: true, department: 'sales', team: 'A', productLines: ['alpha'] },
      '41': { userId: '41', resigned: false, isKeyAccountSpecialist: true, department: 'sales', team: 'A', productLines: ['alpha'] },
      '30': { userId: '30', resigned: false, isKeyAccountSpecialist: false, department: 'sales', team: 'A', productLines: ['alpha'] },
      '88': { userId: '88', resigned: false, department: 'other', team: 'Z', region: 'west', productLines: ['beta'] },
      '89': { userId: '89', resigned: false, department: 'sales', team: 'A', productLines: ['alpha'] },
    };

    const service = new CrmLeadsService({
      executor: exec,
      staffDirectory: { getProfile: async id => profiles[id] ?? null },
      erpOrderSource: {
        findByPhone: async () => [],
        findByCompany: async name => {
          if (name === '终端老客集团') return [{ companyName: name, ownerId: '88' }];
          if (name === '代采渠道商') return [{ companyName: name, ownerId: '89' }];
          return [];
        },
      },
    });

    // 1. Terminal existing rep beats caller existing rep (even across region/productLine), and channel proxy + brand/model => '客户介绍'
    const route1 = await service.proxyOwnerRoute({
      terminalCompany: '终端老客集团',
      callerCompany: '代采渠道商',
      isChannelProxy: true,
      brandOrModelSpecified: true,
      source: '渠道代采',
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(route1.routedOwnerId).toBe('88');
    expect(route1.effectiveSource).toBe('客户介绍');

    // 2. New customer: skips resigned (40) and key-account specialist (41), picks regular rep (30)
    const route2 = await service.proxyOwnerRoute({
      terminalCompany: '全新制造厂',
      source: '官网表单',
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(route2.routedOwnerId).toBe('30');
    expect(route2.effectiveSource).toBe('官网表单');
  });

  it('resolves sales team leader from DB without leaderId: marketConfirm -> leader可见并改派 -> marketing 403, plus cross-team isolation & leader_id clearing', async () => {
    const syncOwner = vi.fn(async () => undefined);
    const notifyAssignee = vi.fn(async () => undefined);
    const service = new CrmLeadsService({
      executor: exec,
      externalLeadAdapter: {
        readByCode: async code => ({ externalCode: code }),
        createPendingDispatch: async () => ({ externalCode: 'EXT-DISPATCH-1' }),
        syncOwner,
      },
      imCardNotifier: { notifyAssignee },
    });

    const created = await service.createLead(marketingActor, {
      companyName: '苏州声学电子',
      phone: makePhone(2001),
      productLine: 'alpha',
      department: 'sales',
      teamId: 'A',
    });
    const leadId = created.lead!.id;

    // 1. Market confirms WITHOUT passing leaderId -> DB resolves leaderTeamA (id 20), NEVER marketingActor (id 10)
    const confirmed = await service.marketConfirm(marketingActor, {
      leadId,
      decision: 'confirm',
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.leader_id).toBe('20');
    expect(confirmed.lead.leader_id).not.toBe(marketingActor.id);
    expect(confirmed.lead.external_code).toBe('EXT-DISPATCH-1');

    // 2. Marketing attempting leaderReassign gets 403!
    await expect(
      service.leaderReassign(marketingActor, {
        leadId,
        targetOwnerId: '30',
        version: confirmed.lead.version,
        eventKey: 'ev-mkt-forbidden',
      }),
    ).rejects.toThrow(CrmDenied);

    // 3. Leader of Team B cannot see or reassign Team A's lead (cross-team isolation!)
    const teamBList = await service.listLeads(leaderTeamB);
    expect(teamBList.items.map(i => i.id)).not.toContain(leadId);
    await expect(
      service.leaderReassign(leaderTeamB, {
        leadId,
        targetOwnerId: '31',
        version: confirmed.lead.version,
        eventKey: 'ev-cross-team',
      }),
    ).rejects.toThrow(CrmDenied);

    // 4. Leader of Team A sees the lead, but cannot reassign to Team B sales rep (target out of scope!)
    const teamAList = await service.listLeads(leaderTeamA);
    expect(teamAList.items.map(i => i.id)).toContain(leadId);
    await expect(
      service.leaderReassign(leaderTeamA, {
        leadId,
        targetOwnerId: '31',
        version: confirmed.lead.version,
        eventKey: 'ev-target-team-b',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_OUT_OF_SCOPE' });

    // 5. Leader of Team A reassigns to Team A sales rep (30) -> clears old leader_id, sets assigned, syncs preserveNotes=true, notifies assignee
    const reassigned = await service.leaderReassign(leaderTeamA, {
      leadId,
      targetOwnerId: '30',
      version: confirmed.lead.version,
      eventKey: 'ev-reassign-ok',
      channel: 'im_card',
    });
    expect(reassigned.idempotent).toBe(false);
    expect(reassigned.lead.status).toBe('assigned');
    expect(reassigned.lead.owner_id).toBe('30');
    expect(reassigned.lead.leader_id).toBeNull();
    expect(syncOwner).toHaveBeenCalledWith({
      externalCode: 'EXT-DISPATCH-1',
      ownerId: '30',
      followerId: '30',
      preserveNotes: true,
    });
    expect(notifyAssignee).toHaveBeenCalledWith({
      userId: '30',
      leadId,
      leadCode: reassigned.lead.lead_code,
      channel: 'im_card',
    });

    // 6. Duplicate eventKey is idempotent
    const replay = await service.leaderReassign(leaderTeamA, {
      leadId,
      targetOwnerId: '30',
      version: confirmed.lead.version,
      eventKey: 'ev-reassign-ok',
      channel: 'web',
    });
    expect(replay.idempotent).toBe(true);
    expect(replay.lead.owner_id).toBe('30');
  });

  it('rejects marketConfirm when DB leader is missing or conflicting', async () => {
    const service = new CrmLeadsService({ executor: exec });
    const leadMissing = await service.createLead(marketingActor, {
      companyName: '无组长团队客户',
      phone: makePhone(2010),
      productLine: 'alpha',
      department: 'sales',
      teamId: 'C',
    });
    await expect(
      service.marketConfirm(marketingActor, { leadId: leadMissing.lead!.id, decision: 'confirm' }),
    ).rejects.toMatchObject({ status: 409, code: 'LEADER_NOT_FOUND' });

    // Add a second team leader to Team A to trigger LEADER_CONFLICT
    await db.query(
      `INSERT INTO crm_user_scope_ext (user_id, region, org_path, team_id, product_lines, enabled, version)
       VALUES (22, 'east', 'East/Sales', 'A', '["alpha"]', TRUE, 1)`,
    );
    await db.query(`INSERT INTO "rolesUsers" ("userId", "roleName") VALUES (22, 'crm_team_lead')`);

    const leadConflict = await service.createLead(marketingActor, {
      companyName: '双组长冲突客户',
      phone: makePhone(2011),
      productLine: 'alpha',
      department: 'sales',
      teamId: 'A',
    });
    await expect(
      service.marketConfirm(marketingActor, { leadId: leadConflict.lead!.id, decision: 'confirm' }),
    ).rejects.toMatchObject({ status: 409, code: 'LEADER_CONFLICT' });
  });

  it('supports ASR dedup & timeout fallback, registry placeholder skip & university isolation, and multimodal validation', async () => {
    const verify = vi.fn(async () => ({ matched: true, canonicalName: '核验公司' }));
    const service = new CrmLeadsService({
      executor: exec,
      asrTimeoutMs: 30,
      asrProvider: {
        transcribe: async (recordingId) => {
          if (recordingId === 'rec-slow') {
            await new Promise(resolve => setTimeout(resolve, 100));
          }
          return { requirement: '需要样机测试', companyName: '测试科技', modelHint: 'M-200' };
        },
      },
      registryProvider: { verify },
    });

    const lead = (await service.createLead(marketingActor, {
      companyName: '待核实',
      phone: makePhone(3001),
      productLine: 'alpha',
    })).lead!;
    // Placeholder skipped registry provider completely
    expect(lead.registry_status).toBe('skipped_placeholder');
    expect(verify).not.toHaveBeenCalled();

    // University isolated without merging
    const uni = await service.registryVerify('华东科技大学声学实验室');
    expect(uni.registryStatus).toBe('conflict_isolated');
    expect(verify).not.toHaveBeenCalled();

    // ASR extract + recording dedup
    const asr1 = await service.asrExtract(marketingActor, {
      recordingId: 'rec-001',
      audioUrl: 'https://example.com/audio/1.mp3',
      leadId: lead.id,
    });
    expect(asr1.status).toBe('extracted');
    expect(asr1.prefill?.modelHint).toBe('M-200');

    const asrDup = await service.asrExtract(marketingActor, {
      recordingId: 'rec-001',
      audioUrl: 'https://example.com/audio/1.mp3',
      leadId: lead.id,
    });
    expect(asrDup.status).toBe('deduplicated');

    // Timeout falls back to offline_queued
    const asrSlow = await service.asrExtract(marketingActor, {
      recordingId: 'rec-slow',
      audioUrl: 'https://example.com/audio/slow.mp3',
    });
    expect(asrSlow.status).toBe('offline_queued');

    // Multimodal rejects invalid MIME
    expect(() =>
      service.multimodalCapture(marketingActor, {
        channel: 'work_partner_bridge',
        attachments: [{ name: 'bad.exe', mimeType: 'application/x-msdownload', sizeBytes: 1024 }],
        extractedFields: {},
      }),
    ).toThrow(CrmLeadError);
  });

  it('calculates 48 working hours excluding weekends & holidays, deduplicates watchdog reminders, and guards convertToDeal readiness', async () => {
    const holidays = new Set(['2026-12-25']);
    // Thu 2026-12-24 00:00 -> Tue 2026-12-29 00:00:
    // Thu (24h) + Fri holiday (0h) + Sat (0h) + Sun (0h) + Mon (24h) = 48h!
    expect(calcWorkingHours('2026-12-24T00:00:00Z', '2026-12-29T00:00:00Z', holidays)).toBe(48);

    const notifyWatchdog = vi.fn(async () => undefined);
    const deps: LeadsServiceDeps = {
      executor: exec,
      now: () => new Date('2026-12-29T00:00:00Z'),
      holidays,
      imCardNotifier: { notifyAssignee: async () => undefined, notifyWatchdog },
    };
    const serviceNotReady = new CrmLeadsService(deps);

    const lead = (await serviceNotReady.createLead(adminActor, {
      companyName: '转化验证企业',
      phone: makePhone(4001),
      productLine: 'alpha',
    })).lead!;
    await db.query(
      `UPDATE crm_leads SET status = 'assigned', owner_id = 30, assigned_at = '2026-12-24T00:00:00Z' WHERE id = $1::bigint`,
      [lead.id],
    );

    // Watchdog reminds owner_id privately and deduplicates second run
    const w1 = await serviceNotReady.triggerOverdueWatchdog(adminActor, '2026-12-29');
    expect(w1.reminded).toHaveLength(1);
    expect(w1.reminded[0].ownerId).toBe('30');
    expect(notifyWatchdog).toHaveBeenCalledTimes(1);

    const w2 = await serviceNotReady.triggerOverdueWatchdog(adminActor, '2026-12-29');
    expect(w2.reminded).toHaveLength(0);
    expect(w2.skipped).toBe(1);

    // ConvertToDeal fails with 503 when account/deal services are not ready (no fake success)
    await expect(
      serviceNotReady.convertToDeal(adminActor, { leadId: lead.id, version: lead.version }),
    ).rejects.toMatchObject({ status: 503, code: 'CONVERSION_SERVICE_UNAVAILABLE' });

    // When ready, convertToDeal succeeds atomically and is idempotent on repeat
    const serviceReady = new CrmLeadsService({
      ...deps,
      accountService: { ready: true, bindOrCreateAccount: async () => ({ accountId: '701' }) },
      dealService: { ready: true, createDealFromLead: async () => ({ dealId: '801' }) },
    });
    const conv1 = await serviceReady.convertToDeal(adminActor, { leadId: lead.id, version: lead.version });
    expect(conv1.converted).toBe(true);
    expect(conv1.idempotent).toBe(false);
    expect(conv1.accountId).toBe('701');
    expect(conv1.dealId).toBe('801');

    const conv2 = await serviceReady.convertToDeal(adminActor, { leadId: lead.id, version: conv1.lead.version });
    expect(conv2.idempotent).toBe(true);
    expect(conv2.dealId).toBe('801');
  });

  it('enforces anonymous 401, direct REST 403, IDOR protection, and blocks contact data in global search', async () => {
    const service = new CrmLeadsService({ executor: exec });
    const actions = createLeadsActions(async () => salesTeamA, service);

    // Anonymous gets 401
    const anonCtx: ActionContext = {
      state: { currentRole: 'anonymous' },
      request: { method: 'GET' },
      headers: {},
      set: vi.fn(),
      throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
    };
    await expect(actions.list(anonCtx, vi.fn())).rejects.toMatchObject({ status: 401, code: 'CRM_AUTH_REQUIRED' });

    // Direct native REST to crm_leads or crm_lead_events gets 403
    for (const resourceName of ['crm_leads', 'crm_lead_events', 'users.crm_leads']) {
      const restCtx: ActionContext = {
        state: { currentUser: { id: 1 }, currentRole: 'crm_admin' },
        action: { resourceName },
        request: { method: 'GET' },
        headers: {},
        set: vi.fn(),
        throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
      };
      await expect(guardResources(restCtx, vi.fn())).rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });
    }

    // IDOR: salesTeamA cannot read salesTeamB's lead
    const created = await service.createLead(adminActor, {
      companyName: '隔离验证企业',
      phone: makePhone(5001),
      productLine: 'alpha',
    });
    await db.query(`UPDATE crm_leads SET owner_id = 31, status = 'assigned' WHERE id = $1::bigint`, [created.lead!.id]);
    await expect(service.getLeadById(salesTeamA, created.lead!.id)).rejects.toThrow(CrmDenied);

    // Global search blocks contact data
    const dynamicPhone = makePhone(5001);
    expect(hasContactData(dynamicPhone)).toBe(true);
    await expect(service.searchLeadsMasked(adminActor, dynamicPhone)).rejects.toThrow(CrmDenied);
  });

  it('prevents cross-scope phone dedup leaks, callbackMerge privilege escalation, and cross-lead event/recording idempotency leaks', async () => {
    const service = new CrmLeadsService({
      executor: exec,
      asrProvider: {
        transcribe: async () => ({ requirement: '机密需求', companyName: '华东核心客户', modelHint: 'SW-900' }),
      },
    });

    const phoneA = makePhone(6001);
    const phoneB = makePhone(6002);

    // Seed Team A lead (owned by salesTeamA=30) and Team B lead (unassigned)
    const createdA = await service.createLead(marketingActor, {
      companyName: '华东机密精密科技',
      phone: phoneA,
      productLine: 'alpha',
      department: 'sales',
      teamId: 'A',
    });
    const leadAId = createdA.lead!.id;
    await db.query(
      `UPDATE crm_leads SET owner_id = 30, owner_locked = TRUE, status = 'assigned' WHERE id = $1::bigint`,
      [leadAId],
    );

    // 1. Cross-scope phone dedup: salesTeamB MUST NOT receive companyName, leadCode, leadId, or ownerId
    const crossDedup = await service.fourSourceDedup(salesTeamB, { phone: phoneA });
    expect(crossDedup.blocked).toBe(true);
    expect(crossDedup.recommendedOwnerId).toBeNull();
    expect(crossDedup.matches).toHaveLength(1);
    expect(crossDedup.matches[0].masked).toBe(true);
    expect(crossDedup.matches[0].companyName).toBeUndefined();
    expect(crossDedup.matches[0].leadCode).toBeUndefined();
    expect(crossDedup.matches[0].leadId).toBeUndefined();
    expect(crossDedup.matches[0].ownerId).toBeUndefined();
    expect(crossDedup.matches[0].chatTargetOwnerId).toBeUndefined();

    // Same-scope actor (salesTeamA) still sees full match info
    const ownDedup = await service.fourSourceDedup(salesTeamA, { phone: phoneA });
    expect(ownDedup.blocked).toBe(true);
    expect(ownDedup.matches[0].masked).toBeUndefined();
    expect(ownDedup.matches[0].companyName).toBe('华东机密精密科技');
    expect(ownDedup.matches[0].leadCode).toBe(createdA.lead!.lead_code);

    // 2. callbackMerge: marketingActor MUST NOT assign ownerId to an unassigned unlocked lead
    const createdUnassigned = await service.createLead(marketingActor, {
      companyName: '待分拣客户A',
      phone: phoneB,
      productLine: 'alpha',
      department: 'sales',
      teamId: 'A',
    });
    const unassignedId = createdUnassigned.lead!.id;

    await expect(
      service.callbackMerge(marketingActor, {
        leadId: unassignedId,
        requirement: '补充需求',
        ownerId: '31',
      }),
    ).rejects.toThrow(CrmDenied);

    // Team A leader also MUST NOT assign Team B sales rep via callbackMerge
    await expect(
      service.callbackMerge(leaderTeamA, {
        leadId: unassignedId,
        ownerId: '31',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'TARGET_OUT_OF_SCOPE' });

    // Confirm owner_id remained NULL and salesTeamB still cannot read the lead
    const checkUnassigned = await service.getLeadById(leaderTeamA, unassignedId);
    expect(checkUnassigned.owner_id).toBeNull();
    await expect(service.getLeadById(salesTeamB, unassignedId)).rejects.toThrow(CrmDenied);

    // 3a. asrExtract recording_id idempotency MUST check access to the event's lead
    const asrOk = await service.asrExtract(salesTeamA, {
      recordingId: 'rec-secret-team-a',
      audioUrl: 'https://example.com/audio/secret.mp3',
      leadId: leadAId,
    });
    expect(asrOk.status).toBe('extracted');

    // Out-of-scope actor (salesTeamB / leaderTeamB) probing the recording_id gets 403
    await expect(
      service.asrExtract(salesTeamB, {
        recordingId: 'rec-secret-team-a',
        audioUrl: 'https://example.com/audio/secret.mp3',
      }),
    ).rejects.toThrow(CrmDenied);
    await expect(
      service.asrExtract(leaderTeamB, {
        recordingId: 'rec-secret-team-a',
        audioUrl: 'https://example.com/audio/secret.mp3',
      }),
    ).rejects.toThrow(CrmDenied);

    // Even an in-scope actor passing a different leadId cannot replay another lead's recording
    await expect(
      service.asrExtract(marketingActor, {
        recordingId: 'rec-secret-team-a',
        audioUrl: 'https://example.com/audio/secret.mp3',
        leadId: unassignedId,
      }),
    ).rejects.toThrow(CrmDenied);

    // 3b. marketConfirm & leaderReassign event_key idempotency MUST reject cross-lead / out-of-scope replay
    const leadTeamB = (await service.createLead(marketingActor, {
      companyName: '团队B独立线索',
      phone: makePhone(6003),
      productLine: 'alpha',
      department: 'sales',
      teamId: 'B',
    })).lead!;

    const mcA = await service.marketConfirm(marketingActor, {
      leadId: unassignedId,
      decision: 'confirm',
      eventKey: 'mc-key-team-a',
    });
    expect(mcA.lead.status).toBe('pending_dispatch');

    // Replaying Team A's marketConfirm eventKey against Team B's lead MUST be rejected
    await expect(
      service.marketConfirm(marketingActor, {
        leadId: leadTeamB.id,
        decision: 'confirm',
        eventKey: 'mc-key-team-a',
      }),
    ).rejects.toThrow(CrmDenied);

    // Confirm Team B's lead properly, reassign Team A's lead, then attempt cross-team eventKey replay
    const mcB = await service.marketConfirm(marketingActor, {
      leadId: leadTeamB.id,
      decision: 'confirm',
      eventKey: 'mc-key-team-b',
    });
    await service.leaderReassign(leaderTeamA, {
      leadId: unassignedId,
      targetOwnerId: '30',
      version: mcA.lead.version,
      eventKey: 'reassign-key-team-a',
    });

    // leaderTeamB passing their own leadTeamB.id + Team A's eventKey MUST get 403 (not Team A's event!)
    await expect(
      service.leaderReassign(leaderTeamB, {
        leadId: leadTeamB.id,
        targetOwnerId: '31',
        version: mcB.lead.version,
        eventKey: 'reassign-key-team-a',
      }),
    ).rejects.toThrow(CrmDenied);
  });
});
