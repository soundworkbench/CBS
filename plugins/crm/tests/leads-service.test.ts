import { PGlite } from '@electric-sql/pglite';
import type { ActionContext } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmDenied, type CrmActor } from '../src/server/access';
import { guardResources } from '../src/server/actions';
import { createLeadActions } from '../src/server/leads-actions';
import { buildLeadDdlStatements, type SqlExecutor } from '../src/server/leads-schema';
import { createLeadService, type LeadAdapters } from '../src/server/leads-service';
import { buildCrmDdlStatements } from '../src/server/schema';
import { calculateWorkingHours, hasContactData } from '../src/shared/leads';
import { searchCrm } from '../src/shared/shell-domain';

// Construct synthetic mobile numbers without embedding literal 11-digit phone strings.
const syntheticMobile = (tail: string) => ['138', '0000', tail].join('');

function makeExecutor(db: PGlite): SqlExecutor {
  const exec: SqlExecutor = {
    async query<T extends Record<string, unknown>>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
      const res = await db.query<T>(sql, [...params]);
      return res.rows;
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      return fn(exec);
    },
  };
  return exec;
}

const adminActor: CrmActor = {
  id: '1', roles: ['crm_admin'], department: 'sales', team: 'A', region: 'east',
  productLines: ['alpha'], impersonating: false,
};
const marketActor: CrmActor = {
  id: '2', roles: ['crm_marketing'], department: 'mkt', team: 'M1', region: 'east',
  productLines: ['alpha'], impersonating: false,
};
const leaderActor: CrmActor = {
  id: '3', roles: ['crm_team_lead'], department: 'sales', team: 'A', region: 'east',
  productLines: ['alpha'], impersonating: false,
};
const salesActor: CrmActor = {
  id: '4', roles: ['crm_sales'], department: 'sales', team: 'A', region: 'east',
  productLines: ['alpha'], impersonating: false,
};
const otherSalesActor: CrmActor = {
  id: '5', roles: ['crm_sales'], department: 'sales', team: 'B', region: 'west',
  productLines: ['beta'], impersonating: false,
};

let db: PGlite;
let exec: SqlExecutor;

beforeEach(async () => {
  db = new PGlite();
  await db.exec(buildLeadDdlStatements().join(';\n'));
  exec = makeExecutor(db);
});

afterEach(async () => {
  await db.close();
});

describe('Phase 1 Batch 2 Leads service & security', () => {
  it('handles concurrent same-phone creation, lead_code collision retry, and allows same-company different-phone', async () => {
    let codeCalls = 0;
    const service = createLeadService(exec, {
      generateLeadCode: attempt => {
        codeCalls++;
        if (codeCalls === 2 && attempt === 0) return 'LD-FIXED-001'; // force lead_code collision once
        return `LD-FIXED-00${codeCalls}`;
      },
    });
    const phone1 = syntheticMobile('1001');
    const phone2 = syntheticMobile('1002');

    // Concurrent creation with the exact same phone
    const [r1, r2] = await Promise.all([
      service.createLead(adminActor, { phone: phone1, terminalCompany: '声学科技' }),
      service.createLead(adminActor, { phone: phone1, terminalCompany: '声学科技' }),
    ]);
    expect([r1.created, r2.created].filter(Boolean)).toHaveLength(1);
    expect([r1.duplicate, r2.duplicate].filter(Boolean)).toHaveLength(1);
    expect(r1.lead.id).toBe(r2.lead.id);

    // Same company with a different phone MUST create a new independent lead
    const r3 = await service.createLead(adminActor, { phone: phone2, terminalCompany: '声学科技' });
    expect(r3.created).toBe(true);
    expect(r3.lead.id).not.toBe(r1.lead.id);
    expect(r3.dedup.canCreateNew).toBe(true);
    expect(r3.dedup.recommendedOwnerId).toBe(r1.lead.ownerId);
  });

  it('enforces 24h callback-merge boundary, preserves manual verified company/owner, and stops external write on read failure', async () => {
    let current = new Date('2026-12-20T08:00:00Z');
    const appendCallback = vi.fn(async () => ({ ok: true }));
    let readShouldFail = false;

    const service = createLeadService(exec, {
      now: () => current,
      externalTicketAdapter: {
        createTicket: async () => ({ ticketNo: 'EXT-9001' }),
        readTicket: async ticketNo => {
          if (readShouldFail) throw new Error('UPSTREAM_DOWN');
          return { ticketNo, ownerId: '3', notes: '人工备注' };
        },
        syncAssignee: async () => ({ ok: true }),
        appendCallback,
      },
    });

    const phone = syntheticMobile('2001');
    const created = await service.createLead(adminActor, {
      phone,
      terminalCompany: '已核定终端公司',
      terminalCompanyVerified: true,
      modelInterest: '待核实',
    });
    await service.marketConfirm(marketActor, {
      leadId: created.lead.id,
      version: created.lead.version,
      eventKey: 'mc-2001',
    });

    // Within 24h: fills placeholder modelInterest, preserves verified terminalCompany & ownerId
    current = new Date('2026-12-21T07:59:00Z');
    readShouldFail = true;
    const merged = await service.callbackMerge(adminActor, {
      leadId: created.lead.id,
      phone,
      eventKey: 'cb-1',
      terminalCompany: '新回电误识别公司',
      modelInterest: 'SW-800',
      summary: '二次回电确认型号',
    });
    expect(merged.merged).toBe(true);
    expect(merged.overWindow).toBe(false);
    expect(merged.syncStopped).toBe(true);
    expect(appendCallback).not.toHaveBeenCalled();
    expect(merged.lead.terminalCompany).toBe('已核定终端公司');
    expect(merged.lead.ownerId).toBe(created.lead.ownerId);
    expect(merged.lead.modelInterest).toBe('SW-800');

    // Beyond 24h: does NOT auto-merge, returns overWindow: true
    current = new Date('2026-12-21T08:01:00Z');
    const over = await service.callbackMerge(adminActor, {
      leadId: created.lead.id,
      phone,
      eventKey: 'cb-2',
      summary: '超时回电',
    });
    expect(over.merged).toBe(false);
    expect(over.overWindow).toBe(true);
  });

  it('routes proxy leads by terminal > caller > rules, excludes departed & key-account specialists, and forces customer_referral', async () => {
    const adapters: LeadAdapters = {
      erpOrderSource: {
        search: async ({ companyName }) => {
          if (companyName === '终端老客集团') {
            return [{ recordId: 'erp-1', companyName, ownerId: '10', orderCount: 3 }];
          }
          if (companyName === '渠道代采商') {
            return [{ recordId: 'erp-2', companyName, ownerId: '11', orderCount: 1 }];
          }
          return [];
        },
      },
      lookupStaff: async () => [
        { id: '10', region: 'south', department: 'sales', team: 'S1', productLines: ['beta'], active: true, leaderId: '3' },
        { id: '11', region: 'east', department: 'sales', team: 'A', productLines: ['alpha'], active: true, leaderId: '3' },
        { id: '12', region: 'east', department: 'sales', team: 'A', productLines: ['alpha'], active: false, leaderId: '3' },
        { id: '13', region: 'east', department: 'sales', team: 'A', productLines: ['alpha'], active: true, isKeyAccountSpecialist: true, leaderId: '3' },
        { id: '14', region: 'east', department: 'sales', team: 'A', productLines: ['alpha'], active: true, leaderId: '3' },
      ],
      lookupRoutingRules: async () => [
        { code: 'R-DEPARTED', type: 'matrix', priority: 1, conditions: { region: 'east', productLine: 'alpha' }, target: { ownerId: '12' }, enabled: true },
        { code: 'R-KA', type: 'matrix', priority: 2, conditions: { region: 'east', productLine: 'alpha' }, target: { ownerId: '13' }, enabled: true },
        { code: 'R-REG', type: 'matrix', priority: 3, conditions: { region: 'east', productLine: 'alpha' }, target: { ownerId: '14', leaderId: '3' }, enabled: true },
      ],
    };
    const service = createLeadService(exec, adapters);

    // 1. Terminal existing customer beats caller even across region/productLine, and channel proxy + brand/model forces customer_referral
    const proxyLead = await service.createLead(adminActor, {
      phone: syntheticMobile('3001'),
      terminalCompany: '终端老客集团',
      callerCompany: '渠道代采商',
      isChannelProxy: true,
      specifiesBrandOrModel: true,
      sourceChannel: 'exhibition',
      modelInterest: 'Pro-X1',
    });
    expect(proxyLead.lead.ownerId).toBe('10');
    expect(proxyLead.lead.sourceChannel).toBe('customer_referral');

    // 2. New customer skips departed (12) and KA specialist (13), picks regular rule (14)
    const newLead = await service.createLead(adminActor, {
      phone: syntheticMobile('3002'),
      terminalCompany: '全新制造企业',
    });
    expect(newLead.lead.ownerId).toBe('14');
    expect(newLead.lead.routeReason).toContain('R-REG');
  });

  it('enforces two-tier dispatch idempotency, preserves external notes, blocks privilege escalation, and handles conversion fail-safe', async () => {
    const syncAssignee = vi.fn(async () => ({ ok: true }));
    const notifyAssignee = vi.fn(async () => ({ delivered: true }));
    let converterReady = false;
    const convertMock = vi.fn(async () => ({ accountId: 'ACC-1', dealId: 'DEAL-1' }));

    const service = createLeadService(exec, {
      externalTicketAdapter: {
        createTicket: async () => ({ ticketNo: 'TK-555' }),
        readTicket: async () => ({ ticketNo: 'TK-555', ownerId: '3', notes: 'keep' }),
        syncAssignee,
      },
      imNotifier: { notifyAssignee },
      dealConverter: {
        isReady: () => converterReady,
        convert: convertMock,
      },
    });

    const { lead } = await service.createLead(marketActor, {
      phone: syntheticMobile('4001'),
      terminalCompany: '精密仪器厂',
    });

    // Sales cannot confirm triage (no privilege escalation)
    await expect(service.marketConfirm(salesActor, {
      leadId: lead.id, version: lead.version, eventKey: 'mc-denied',
    })).rejects.toThrow(CrmDenied);

    // Market confirms -> pending_dispatch with external ticket backfilled
    const confirmed = await service.marketConfirm(marketActor, {
      leadId: lead.id, version: lead.version, eventKey: 'mc-ok', leaderId: '3',
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.externalTicketNo).toBe('TK-555');

    // Leader reassigns (idempotent on duplicate eventKey)
    const firstReassign = await service.leaderReassign(leaderActor, {
      leadId: lead.id, version: confirmed.lead.version, eventKey: 'lr-1', targetOwnerId: '4', channel: 'im_card_notifier',
    });
    expect(firstReassign.lead.status).toBe('assigned');
    expect(firstReassign.lead.ownerId).toBe('4');
    expect(syncAssignee).toHaveBeenCalledWith(expect.objectContaining({ preserveNotes: true, ownerId: '4' }));
    expect(notifyAssignee).toHaveBeenCalledTimes(1);

    const dupReassign = await service.leaderReassign(leaderActor, {
      leadId: lead.id, version: confirmed.lead.version, eventKey: 'lr-1', targetOwnerId: '4', channel: 'web',
    });
    expect(dupReassign.idempotent).toBe(true);
    expect(notifyAssignee).toHaveBeenCalledTimes(1);

    // Conversion MUST fail when upstream interface is not ready (never fake success)
    await expect(service.convertToDeal(salesActor, {
      leadId: lead.id, version: firstReassign.lead.version, eventKey: 'cv-1',
    })).rejects.toMatchObject({ status: 503, code: 'CONVERSION_SERVICE_UNAVAILABLE' });

    // Once ready, converts atomically once and duplicate returns same account/deal
    converterReady = true;
    const conv1 = await service.convertToDeal(salesActor, {
      leadId: lead.id, version: firstReassign.lead.version, eventKey: 'cv-1',
    });
    expect(conv1.accountId).toBe('ACC-1');
    expect(conv1.dealId).toBe('DEAL-1');
    expect(conv1.lead.stage).toBe('converted');

    const conv2 = await service.convertToDeal(salesActor, {
      leadId: lead.id, version: conv1.lead.version, eventKey: 'cv-2',
    });
    expect(conv2.idempotent).toBe(true);
    expect(convertMock).toHaveBeenCalledTimes(1);
  });

  it('computes 48 working hours excluding weekends & holidays, deduplicates reminders, and validates ASR/registry/multimodal', async () => {
    // Fri 2026-12-18 00:00 -> Tue 2026-12-22 00:00 with Mon 2026-12-21 as holiday => only Fri = 24 working hours
    const holidays = new Set(['2026-12-21']);
    expect(calculateWorkingHours('2026-12-18T00:00:00Z', '2026-12-22T00:00:00Z', holidays)).toBe(24);
    // Add Tue 2026-12-22 full day -> 48 working hours
    expect(calculateWorkingHours('2026-12-18T00:00:00Z', '2026-12-23T00:00:00Z', holidays)).toBe(48);

    const notifyAssignee = vi.fn(async () => ({ delivered: true }));
    const verifyCompany = vi.fn(async (name: string) => [
      { name, creditCode: '91310000A', status: 'active' as const, entityType: 'university' as const, equityRelation: 'none' as const },
    ]);
    let current = new Date('2026-12-18T00:00:00Z');
    const service = createLeadService(exec, {
      holidays,
      now: () => current,
      imNotifier: { notifyAssignee },
      registryProvider: { verifyCompany },
      asrProvider: {
        transcribe: async () => new Promise(resolve => setTimeout(() => resolve({ requirementSummary: 'late', confidence: 0.9 }), 100)),
      },
    });

    // Registry skips placeholder and isolates university
    const skipped = await service.registryVerify(adminActor, '待核实');
    expect(skipped.skipped).toBe(true);
    expect(verifyCompany).not.toHaveBeenCalled();

    const uni = await service.registryVerify(adminActor, '某理工大学声学实验室');
    expect(uni.isolated).toBe(true);

    // ASR timeout falls back to offline
    const offline = await service.asrExtract(adminActor, { recordingId: 'rec-timeout', timeoutMs: 15 });
    expect(offline.mode).toBe('offline');

    // Multimodal rejects invalid MIME
    expect(() => service.validateMultimodalCapture(adminActor, {
      source: 'ocr_card',
      attachments: [{ filename: 'evil.exe', mimeType: 'application/x-msdownload', sizeBytes: 100 }],
    })).toThrow('UNSUPPORTED_ATTACHMENT_TYPE');

    // 48h reminder deduplicates and only notifies owner
    const { lead } = await service.createLead(adminActor, { phone: syntheticMobile('5001'), terminalCompany: '超时测试客户' });
    const confirmed = await service.marketConfirm(marketActor, { leadId: lead.id, version: lead.version, eventKey: 'mc-5001' });
    await service.leaderReassign(leaderActor, { leadId: lead.id, version: confirmed.lead.version, eventKey: 'lr-5001', targetOwnerId: '4' });

    current = new Date('2026-12-23T00:00:00Z');
    const rem1 = await service.sendOverdueReminder(adminActor, lead.id);
    const rem2 = await service.sendOverdueReminder(adminActor, lead.id);
    expect(rem1).toEqual({ sent: true, deduplicated: false, recipientUserId: '4' });
    expect(rem2).toEqual({ sent: false, deduplicated: true, recipientUserId: '4' });
    expect(notifyAssignee).toHaveBeenCalledTimes(2); // 1 for assign + 1 for overdue
  });

  it('enforces 401 anonymous, 403 timeout/IDOR/direct REST, and blocks contact data in global search', async () => {
    const service = createLeadService(exec);
    const { lead } = await service.createLead(adminActor, {
      phone: syntheticMobile('6001'),
      terminalCompany: '隔离测试企业',
    });

    // Cross-scope sales cannot read or mutate via IDOR
    await expect(service.getLead(otherSalesActor, lead.id)).rejects.toMatchObject({ status: 404, code: 'LEAD_NOT_FOUND' });
    expect(await service.listLeads(otherSalesActor)).toHaveLength(0);

    // Global search intercepts contact data
    expect(hasContactData(syntheticMobile('6001'))).toBe(true);
    expect(hasContactData('user@example.com')).toBe(true);
    expect(searchCrm(syntheticMobile('6001'))).toEqual([]);
    expect(await service.searchDesensitized(adminActor, syntheticMobile('6001'))).toEqual([]);

    // Direct REST on crm_leads & crm_lead_events returns 403
    const makeCtx = (overrides: Partial<ActionContext> = {}): ActionContext => ({
      state: { currentUser: { id: 1 }, currentRole: 'crm_admin' },
      request: { method: 'GET' },
      headers: {},
      set: vi.fn(),
      throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
      ...overrides,
    });
    for (const resourceName of ['crm_leads', 'crm_lead_events', 'users.crm_leads']) {
      await expect(guardResources(makeCtx({ action: { resourceName } }), vi.fn())).rejects.toMatchObject({ status: 403 });
    }

    // Anonymous -> 401; slow auth -> 403 timeout
    const slowActions = createLeadActions(
      () => new Promise(resolve => setTimeout(() => resolve(adminActor), 80)),
      service,
      { authTimeoutMs: 15 },
    );
    await expect(slowActions.list(makeCtx({ state: {} }), vi.fn())).rejects.toMatchObject({ status: 401 });
    await expect(slowActions.list(makeCtx(), vi.fn())).rejects.toMatchObject({ status: 403, code: 'CRM_AUTH_TIMEOUT' });
  });

  it('prevents cross-team visibility leak when admin reassigns a team B lead to team B sales', async () => {
    const teamBLeader: CrmActor = {
      id: '6', roles: ['crm_team_lead'], department: 'sales', team: 'B', region: 'east',
      productLines: ['alpha'], impersonating: false,
    };
    const teamBSales: CrmActor = {
      id: '7', roles: ['crm_sales'], department: 'sales', team: 'B', region: 'east',
      productLines: ['alpha'], impersonating: false,
    };

    // 1. With DB scope tables (production path without lookupStaff adapter)
    await db.exec(buildCrmDdlStatements().join(';\n'));
    await db.query(
      `INSERT INTO crm_org_norm_rules (pattern, region, dept_id, enabled, version)
       VALUES ('hq/sales', 'east', 'sales', TRUE, 1)`,
    );
    await db.query(
      `INSERT INTO crm_user_scope_ext (user_id, region, org_path, team_id, product_lines, enabled, version)
       VALUES
         (4, 'east', 'hq/sales', 'A', '["alpha"]'::jsonb, TRUE, 1),
         (7, 'east', 'hq/sales', 'B', '["alpha"]'::jsonb, TRUE, 1),
         (8, 'east', 'hq/sales', 'B', '["beta"]'::jsonb, TRUE, 1)`,
    );

    const service = createLeadService(exec);
    const { lead } = await service.createLead(teamBSales, {
      phone: syntheticMobile('7001'),
      terminalCompany: 'B组专属客户',
    });
    const confirmed = await service.marketConfirm(marketActor, {
      leadId: lead.id,
      version: lead.version,
      eventKey: 'mc-7001',
      leaderId: teamBLeader.id,
    });

    // Team A admin reassigns Team B's lead to Team B sales -> MUST stay in Team B
    const reassigned = await service.leaderReassign(adminActor, {
      leadId: lead.id,
      version: confirmed.lead.version,
      eventKey: 'lr-7001',
      targetOwnerId: teamBSales.id,
    });
    expect(reassigned.lead.departmentId).toBe('sales');
    expect(reassigned.lead.teamId).toBe('B');
    expect(reassigned.lead.ownerId).toBe(teamBSales.id);

    // Team A leader MUST NOT see Team B's lead or its contact info
    expect(await service.listLeads(leaderActor)).toHaveLength(0);
    await expect(service.getLead(leaderActor, lead.id)).rejects.toMatchObject({ status: 404, code: 'LEAD_NOT_FOUND' });

    // Team B leader MUST keep access
    const teamBList = await service.listLeads(teamBLeader);
    expect(teamBList.map(item => item.id)).toEqual([lead.id]);
    const teamBDetail = await service.getLead(teamBLeader, lead.id);
    expect(teamBDetail.lead.phoneNormalized).toBe(syntheticMobile('7001'));

    // Cross-team reassign from Team A to Team B clears stale Team A leader_id
    const teamALead = await service.createLead(salesActor, {
      phone: syntheticMobile('7002'),
      terminalCompany: 'A组转B组客户',
    });
    const teamAConfirmed = await service.marketConfirm(marketActor, {
      leadId: teamALead.lead.id,
      version: teamALead.lead.version,
      eventKey: 'mc-7002',
      leaderId: leaderActor.id,
    });
    const movedToB = await service.leaderReassign(adminActor, {
      leadId: teamALead.lead.id,
      version: teamAConfirmed.lead.version,
      eventKey: 'lr-7002',
      targetOwnerId: teamBSales.id,
    });
    expect(movedToB.lead.teamId).toBe('B');
    expect(movedToB.lead.leaderId).toBeNull();
    await expect(service.getLead(leaderActor, teamALead.lead.id)).rejects.toMatchObject({ status: 404, code: 'LEAD_NOT_FOUND' });
    expect((await service.getLead(teamBLeader, teamALead.lead.id)).lead.id).toBe(teamALead.lead.id);

    // Team A leader cannot reassign a lead to Team B sales (out of scope)
    const teamALead2 = await service.createLead(salesActor, {
      phone: syntheticMobile('7003'),
      terminalCompany: 'A组受限客户',
    });
    const teamAConfirmed2 = await service.marketConfirm(marketActor, {
      leadId: teamALead2.lead.id,
      version: teamALead2.lead.version,
      eventKey: 'mc-7003',
      leaderId: leaderActor.id,
    });
    await expect(service.leaderReassign(leaderActor, {
      leadId: teamALead2.lead.id,
      version: teamAConfirmed2.lead.version,
      eventKey: 'lr-7003-denied',
      targetOwnerId: teamBSales.id,
    })).rejects.toMatchObject({ status: 403, code: 'TARGET_OWNER_OUT_OF_SCOPE' });

    // Reassigning to user without matching product line or unknown user is rejected
    await expect(service.leaderReassign(adminActor, {
      leadId: teamALead2.lead.id,
      version: teamAConfirmed2.lead.version,
      eventKey: 'lr-7003-pl',
      targetOwnerId: '8',
    })).rejects.toMatchObject({ status: 403, code: 'PRODUCT_LINE_LOCKED' });

    await expect(service.leaderReassign(adminActor, {
      leadId: teamALead2.lead.id,
      version: teamAConfirmed2.lead.version,
      eventKey: 'lr-7003-unknown',
      targetOwnerId: '999',
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_TARGET_OWNER' });
  });
});
