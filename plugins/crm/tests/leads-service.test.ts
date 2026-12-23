import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasContactData } from '../../workbench-shell/src/shared/validation-lite';
import { createActorReader, type CrmActor } from '../src/server/access';
import { createLeadActions } from '../src/server/actions';
import { calculateWorkingHours } from '../src/server/leads-domain';
import { buildLeadDdlStatements } from '../src/server/leads-schema';
import { createLeadService, type LeadServiceDeps } from '../src/server/leads-service';
import type { SqlClient, SqlRunner } from '../src/server/sql';

const phone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

function createPgliteSqlClient(pg: PGlite, ddlGuard?: { writing: boolean }): SqlClient {
  let txChain = Promise.resolve();
  const checkDdl = (sql: string) => {
    if (ddlGuard?.writing && /\bCREATE\s+(?:TABLE|UNIQUE\s+INDEX|INDEX)\b/i.test(sql)) {
      throw new Error('FORBIDDEN_DDL_IN_WRITE_TRANSACTION');
    }
  };
  const runner: SqlRunner = {
    async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
      checkDdl(sql);
      const res = await pg.query<T>(sql, params);
      return { rows: res.rows };
    },
  };
  return {
    query: runner.query,
    async transaction<T>(fn: (tx: SqlRunner) => Promise<T>): Promise<T> {
      let release!: () => void;
      const prev = txChain;
      txChain = new Promise<void>(resolve => { release = resolve; });
      await prev;
      try {
        await pg.exec('BEGIN');
        if (ddlGuard) ddlGuard.writing = true;
        try {
          const result = await fn(runner);
          await pg.exec('COMMIT');
          return result;
        } catch (err) {
          await pg.exec('ROLLBACK');
          throw err;
        } finally {
          if (ddlGuard) ddlGuard.writing = false;
        }
      } finally {
        release();
      }
    },
  };
}

function createFixtureDb() {
  const tables: Record<string, Record<string, unknown>[]> = {
    users: [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }, { id: 5 }, { id: 6 }, { id: 7 }, { id: 8 }],
    rolesUsers: [
      { userId: 1, roleName: 'crm_admin' },
      { userId: 2, roleName: 'crm_marketing' },
      { userId: 3, roleName: 'crm_team_lead' },
      { userId: 4, roleName: 'crm_sales' },
      { userId: 5, roleName: 'crm_sales' },
      { userId: 6, roleName: 'crm_team_lead' },
      { userId: 7, roleName: 'crm_viewer' },
      { userId: 8, roleName: 'crm_sales' },
    ],
    crm_user_scope_ext: [
      { user_id: 1, region: 'east', team_id: 'T1', org_path: 'East/Sales', product_lines: ['alpha', 'beta'], enabled: true },
      { user_id: 2, region: 'east', team_id: 'MKT', org_path: 'East/Marketing', product_lines: ['alpha'], enabled: true },
      { user_id: 3, region: 'east', team_id: 'T1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 4, region: 'east', team_id: 'T1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 5, region: 'west', team_id: 'T2', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 6, region: 'west', team_id: 'T2', org_path: 'West/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 7, region: 'east', team_id: 'T1', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 8, region: 'east', team_id: 'T2', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
    ],
    crm_org_norm_rules: [
      { pattern: 'East/Sales', region: 'east', dept_id: 'sales', enabled: true },
      { pattern: 'East/Marketing', region: 'east', dept_id: 'mkt', enabled: true },
      { pattern: 'West/Sales', region: 'west', dept_id: 'sales', enabled: true },
    ],
    crm_routing_rules: [
      {
        code: 'R-EAST-ALPHA',
        type: 'lead',
        priority: 10,
        conditions: { region: 'east', productLine: 'alpha' },
        target: { ownerId: '4', department: 'sales', team: 'T1' },
        enabled: true,
        version: 1,
      },
    ],
  };

  const db = {
    getRepository: (name: string) => ({
      find: async ({ filter = {} }: { filter?: Record<string, unknown> }) =>
        (tables[name] ?? []).filter(row =>
          Object.entries(filter).every(([k, v]) => String(row[k]) === String(v))),
    }),
  } as unknown as Database;

  const read = createActorReader(db, async uid => ({
    userId: uid, channel: 'feishu', externalId: 'ext-' + uid, externalIdType: 'open_id', source: 'users',
  }));

  return { tables, db, read };
}

describe('CRM Leads Phase 1 Batch 2 backend', () => {
  let pg: PGlite;
  let ddlGuard: { writing: boolean };
  let sql: SqlClient;
  let db: Database;
  let read: ReturnType<typeof createActorReader>;
  let actors: Record<string, CrmActor>;
  let currentNow: Date;

  beforeEach(async () => {
    pg = new PGlite();
    await pg.exec(buildLeadDdlStatements().join(';\n'));
    ddlGuard = { writing: false };
    sql = createPgliteSqlClient(pg, ddlGuard);
    const fix = createFixtureDb();
    db = fix.db;
    read = fix.read;
    currentNow = new Date('2026-05-04T02:00:00.000Z'); // Monday 10:00 +08:00
    actors = {
      admin: await read('1'),
      eastMkt: await read('2'),
      eastLead: await read('3'),
      eastSales: await read('4'),
      westSales: await read('5'),
      westLead: await read('6'),
      viewer: await read('7'),
      eastSalesT2: await read('8'),
    };
  });

  afterEach(async () => {
    await pg.close();
  });

  function makeService(extra: Partial<LeadServiceDeps> = {}) {
    return createLeadService({
      db,
      sql,
      now: () => currentNow,
      ...extra,
    });
  }

  it('enforces unified requireCreateScope on ALL creation entrypoints (0 rows on cross-region write)', async () => {
    const svc = makeService();

    // East marketing attempting to write to west region must 403 on every creation entrypoint.
    await expect(svc.createLead(actors.eastMkt, {
      companyName: 'West Corp', regionCode: 'west', productLine: 'alpha', eventKey: 'ev-cr-1',
    })).rejects.toMatchObject({ status: 403, code: 'REGION_SCOPE_DENIED' });

    await expect(svc.asrExtract(actors.eastMkt, {
      transcript: '客户：West Corp 咨询产品', recordingId: 'rec-w-1', eventKey: 'ev-asr-1',
      regionCode: 'west', productLine: 'alpha',
    })).rejects.toMatchObject({ status: 403, code: 'REGION_SCOPE_DENIED' });

    await expect(svc.multimodalCapture(actors.eastMkt, {
      items: [{ modality: 'image', content: '名片截图' }],
      companyName: 'West Corp', regionCode: 'west', productLine: 'alpha', eventKey: 'ev-mm-1',
    })).rejects.toMatchObject({ status: 403, code: 'REGION_SCOPE_DENIED' });

    await expect(svc.callbackMerge(actors.eastMkt, {
      transcript: '回访记录', regionCode: 'west', productLine: 'alpha', eventKey: 'ev-cb-1',
    })).rejects.toMatchObject({ status: 403, code: 'REGION_SCOPE_DENIED' });

    // Unauthorized product line also blocked.
    await expect(svc.multimodalCapture(actors.eastMkt, {
      items: [{ modality: 'text', content: '需求' }],
      companyName: 'East Corp', regionCode: 'east', productLine: 'beta', eventKey: 'ev-mm-2',
    })).rejects.toMatchObject({ status: 403, code: 'PRODUCT_LINE_LOCKED' });

    expect((await pg.query('SELECT * FROM crm_leads')).rows).toHaveLength(0);
    expect((await pg.query('SELECT * FROM crm_lead_events')).rows).toHaveLength(0);
  });

  it('enforces cross-lead eventKey isolation and blocks cross-lead reuse', async () => {
    const svc = makeService();
    const leadA = await svc.createLead(actors.eastLead, {
      companyName: 'Alpha Tech', phone: phone(10), regionCode: 'east', productLine: 'alpha', eventKey: 'ev-shared-key',
    });
    const leadB = await svc.createLead(actors.eastLead, {
      companyName: 'Beta Tech', phone: phone(11), regionCode: 'east', productLine: 'alpha', eventKey: 'ev-lead-b',
    });

    // Reusing leadA's eventKey on leadB must reject with 409 EVENT_KEY_CONFLICT and never return leadA's event.
    await expect(svc.multimodalCapture(actors.eastLead, {
      leadId: leadB.lead.id,
      items: [{ modality: 'text', content: '补充' }],
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-shared-key',
    })).rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CONFLICT' });

    await expect(svc.scoreLead(actors.eastLead, {
      leadId: leadB.lead.id,
      eventKey: 'ev-shared-key',
    })).rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CONFLICT' });

    // Out-of-scope actor replaying leadA's eventKey must get 403!
    await expect(svc.createLead(actors.westSales, {
      companyName: 'West Attempt', regionCode: 'west', productLine: 'alpha', eventKey: 'ev-shared-key',
    })).rejects.toMatchObject({ status: 403 });

    expect(leadA.lead.id).not.toBe(leadB.lead.id);
  });

  it('handles asrExtract, invalid phone as NULL, and 24h callbackMerge preserving manual company/owner', async () => {
    const svc = makeService();
    const p20 = phone(20);

    // ASR extract with invalid phone stores NULL and flags low-confidence fields.
    const noPhone = await svc.asrExtract(actors.eastMkt, {
      transcript: '客户：待确认 想了解报价', recordingId: 'rec-001', eventKey: 'ev-asr-nophone',
      regionCode: 'east', productLine: 'alpha', phone: '12345',
    });
    expect(noPhone.lead.phoneNormalized).toBeNull();
    expect(noPhone.lowConfidenceFields).toContain('phone');
    expect(noPhone.lowConfidenceFields).toContain('companyName');

    // Manual lead with valid phone + manual company & owner.
    const manual = await svc.createLead(actors.eastLead, {
      companyName: '精密制造有限公司',
      companyNameManual: true,
      phone: p20,
      ownerId: '4',
      ownerManual: true,
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-manual-1',
    });

    // Callback within 24h merges transcript while preserving manual company name & owner.
    currentNow = new Date('2026-05-04T10:00:00.000Z');
    const merged = await svc.callbackMerge(actors.eastLead, {
      phone: p20,
      transcript: '二次回访确认采购50套',
      companyName: 'ASR误识别公司',
      recordingId: 'rec-cb-1',
      eventKey: 'ev-cb-merge-1',
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(merged.merged).toBe(true);
    expect(merged.lead.id).toBe(manual.lead.id);
    expect(merged.lead.companyName).toBe('精密制造有限公司');
    expect(merged.lead.ownerId).toBe('4');

    // Non-leader attempting callback reassign gets 403.
    await expect(svc.callbackMerge(actors.eastSales, {
      phone: p20,
      transcript: '试图改派',
      reassignOwnerId: '3',
      eventKey: 'ev-cb-reassign-deny',
      regionCode: 'east',
      productLine: 'alpha',
    })).rejects.toMatchObject({ status: 403, code: 'CALLBACK_REASSIGN_FORBIDDEN' });

    // Callback after 24h window expires cleanly.
    currentNow = new Date('2026-05-06T03:00:00.000Z');
    await expect(svc.callbackMerge(actors.eastLead, {
      phone: p20,
      transcript: '超时回访',
      eventKey: 'ev-cb-expired',
      regionCode: 'east',
      productLine: 'alpha',
    })).rejects.toMatchObject({ status: 409, code: 'CALLBACK_WINDOW_EXPIRED' });
  });

  it('blocks cross-team reassign in callbackMerge for crm_team_lead while allowing same-team and admin reassign', async () => {
    const svc = makeService();
    const p21 = phone(21);

    // Lead in east / sales / T1 without manual owner.
    const created = await svc.createLead(actors.eastLead, {
      companyName: '华东传感有限公司',
      phone: p21,
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-cb-team-1',
    });
    expect(created.lead.ownerId).toBeNull();
    expect(created.lead.team).toBe('T1');

    // Same-region, same-product-line, different-team sales (user 8, T2) must be rejected for crm_team_lead.
    currentNow = new Date('2026-05-04T06:00:00.000Z');
    await expect(svc.callbackMerge(actors.eastLead, {
      phone: p21,
      transcript: '尝试跨组改派给T2销售',
      reassignOwnerId: '8',
      eventKey: 'ev-cb-cross-team-deny',
      regionCode: 'east',
      productLine: 'alpha',
    })).rejects.toMatchObject({ status: 403, code: 'CROSS_TEAM_REASSIGN_TARGET' });

    // Other-team sales must still not see the lead in personal list.
    const t2List = await svc.listLeads(actors.eastSalesT2, { view: 'personal' });
    expect(t2List.items.some(item => item.id === created.lead.id)).toBe(false);

    // Same-team reassign by eastLead succeeds.
    const sameTeam = await svc.callbackMerge(actors.eastLead, {
      phone: p21,
      transcript: '组内正常改派给T1销售',
      reassignOwnerId: '4',
      eventKey: 'ev-cb-same-team-ok',
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(sameTeam.merged).toBe(true);
    expect(sameTeam.lead.ownerId).toBe('4');
    expect(sameTeam.lead.team).toBe('T1');

    // Admin can still cross-team reassign a non-manual-owner lead and syncs team.
    const p22 = phone(22);
    await svc.createLead(actors.eastLead, {
      companyName: '华东自动化有限公司',
      phone: p22,
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-cb-team-2',
    });
    const adminReassigned = await svc.callbackMerge(actors.admin, {
      phone: p22,
      transcript: '管理员跨组改派给T2销售',
      reassignOwnerId: '8',
      eventKey: 'ev-cb-admin-cross-team-ok',
      regionCode: 'east',
      productLine: 'alpha',
    });
    expect(adminReassigned.lead.ownerId).toBe('8');
    expect(adminReassigned.lead.team).toBe('T2');
  });

  it('returns honest 503 on default registryVerify without mutating status/score, skips placeholders, and verifies with FOR UPDATE', async () => {
    const defaultSvc = makeService(); // No registryLookup configured!
    const created = await defaultSvc.createLead(actors.eastLead, {
      companyName: '星辰工业有限公司',
      phone: phone(30),
      intentSummary: '采购十台高端检测设备',
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-reg-lead-1',
    });
    const origScore = created.lead.score;
    const origGrade = created.lead.grade;

    // Default service returns honest 503 and preserves original registry_status & score!
    await expect(defaultSvc.registryVerify(actors.eastLead, {
      leadId: created.lead.id,
      eventKey: 'ev-reg-503',
    })).rejects.toMatchObject({ status: 503, code: 'REGISTRY_UNAVAILABLE' });

    const after503 = await pg.query<{ registry_status: string; score: number; grade: string }>(
      'SELECT registry_status, score, grade FROM crm_leads WHERE id = $1',
      [created.lead.id],
    );
    expect(after503.rows[0]).toEqual({ registry_status: 'unverified', score: origScore, grade: origGrade });

    // Placeholder company name skips lookup without 503.
    const placeholder = await defaultSvc.createLead(actors.eastLead, {
      companyName: '待确认',
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-reg-placeholder',
    });
    const skipped = await defaultSvc.registryVerify(actors.eastLead, {
      leadId: placeholder.lead.id,
      eventKey: 'ev-reg-skip',
    });
    expect(skipped.skipped).toBe(true);
    expect(skipped.lead.registryStatus).toBe('skipped_placeholder');

    // Configured lookup verifies and adds 25 score points.
    const configuredSvc = makeService({
      registryLookup: async () => ({ matched: true, registeredName: '星辰工业有限公司', status: '存续' }),
    });
    const verified = await configuredSvc.registryVerify(actors.eastLead, {
      leadId: created.lead.id,
      eventKey: 'ev-reg-ok',
    });
    expect(verified.lead.registryStatus).toBe('verified');
    expect(verified.lead.score).toBe(origScore + 25);
    expect(verified.lead.scoreFactors.find(f => f.key === 'registry_verified')?.matched).toBe(true);
  });

  it('runs fourSourceDedup with valid-phone-only blocking, same-company diff-phone allowed, and masked cross-scope', async () => {
    const p40 = phone(40);
    const p41 = phone(41);
    const svc = makeService({
      externalDedupProviders: {
        accounts: async () => [{
          id: 'acc-9', code: 'ACC-009', companyName: '华东电子有限公司', phoneNormalized: p40,
          status: 'active', regionCode: 'west', productLine: 'alpha', department: 'sales', team: 'T2', ownerId: '5',
        }],
        pool: async () => [],
        erp: async () => [],
      },
    });

    await svc.createLead(actors.eastLead, {
      companyName: '华东电子有限公司', phone: p40, regionCode: 'east', productLine: 'alpha', eventKey: 'ev-dd-1',
    });

    // Exact phone match blocks creation; cross-scope account match is masked with zero PII/contact leak.
    const dup = await svc.fourSourceDedup(actors.eastLead, { companyName: '华东电子有限公司', phone: p40 });
    expect(dup.hasBlockingDuplicate).toBe(true);
    expect(dup.allowCreate).toBe(false);
    const accMatch = dup.matches.find(m => m.source === 'accounts');
    expect(accMatch).toMatchObject({ source: 'accounts', matchType: 'exact_phone', masked: true, regionHint: 'other_scope' });
    expect(hasContactData(JSON.stringify(accMatch))).toBe(false);

    // Same company with a DIFFERENT valid phone allows creation!
    const diffPhone = await svc.fourSourceDedup(actors.eastLead, { companyName: '华东电子有限公司', phone: p41 });
    expect(diffPhone.hasBlockingDuplicate).toBe(false);
    expect(diffPhone.allowCreate).toBe(true);
    expect(diffPhone.matches.some(m => m.matchType === 'same_company_diff_phone')).toBe(true);

    // Invalid phone does NOT match NULL phones as exact_phone.
    const invalidPhone = await svc.fourSourceDedup(actors.eastLead, { companyName: '全新公司', phone: 'not-a-phone' });
    expect(invalidPhone.phoneNormalized).toBeNull();
    expect(invalidPhone.allowCreate).toBe(true);
  });

  it('enforces proxy-owner-route priority, forced proxy brand source, and blocks sales/assigned route overwrites', async () => {
    const svc = makeService({
      existingOwnerLookup: async q => {
        if (q.endCustomer === '终端老客集团') return { ownerId: '4', source: 'end_customer', department: 'sales', team: 'T1' };
        return null;
      },
    });

    const proxyLead = await svc.createLead(actors.eastMkt, {
      companyName: '某代采贸易商',
      phone: phone(50),
      sourceChannel: '官网',
      isProxyPurchase: true,
      proxyBrand: '旗舰品牌X',
      proxyEndCustomer: '终端老客集团',
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-proxy-1',
    });
    expect(proxyLead.lead.sourceChannel).toBe('客户介绍');

    // crm_sales is strictly forbidden from calling routeLead.
    await expect(svc.routeLead(actors.eastSales, {
      leadId: proxyLead.lead.id,
      eventKey: 'ev-route-sales-deny',
    })).rejects.toMatchObject({ status: 403, code: 'ROUTE_ROLE_FORBIDDEN' });

    // Marketing routes pending_triage lead -> end_customer owner wins.
    const routed = await svc.routeLead(actors.eastMkt, {
      leadId: proxyLead.lead.id,
      eventKey: 'ev-route-1',
    });
    expect(routed.routeSource).toBe('end_customer');
    expect(routed.lead.ownerId).toBe('4');
    expect(routed.lead.status).toBe('assigned');

    // Calling routeLead again on an already-assigned lead must 409 and NOT overwrite owner_id!
    await expect(svc.routeLead(actors.admin, {
      leadId: proxyLead.lead.id,
      eventKey: 'ev-route-overwrite-deny',
    })).rejects.toMatchObject({ status: 409, code: 'INVALID_STAGE_FOR_ROUTE' });

    // Fallback to routing_matrix when no existing owner match.
    const matrixLead = await svc.createLead(actors.eastMkt, {
      companyName: '新来电企业',
      phone: phone(51),
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-matrix-1',
    });
    const matrixRouted = await svc.routeLead(actors.eastMkt, {
      leadId: matrixLead.lead.id,
      eventKey: 'ev-route-matrix',
    });
    expect(matrixRouted.routeSource).toBe('routing_matrix');
    expect(matrixRouted.lead.ownerId).toBe('4');
  });

  it('resolves real DB team leader in marketConfirm, blocks cross-region leader, and supports leaderReassign with version/idempotency', async () => {
    const svc = makeService();
    const lead = await svc.createLead(actors.eastMkt, {
      companyName: '华东新能源',
      phone: phone(60),
      regionCode: 'east',
      productLine: 'alpha',
      eventKey: 'ev-mc-create',
    });

    // Explicit cross-region leader (user 6 is west team lead) -> 403!
    await expect(svc.marketConfirm(actors.eastMkt, {
      leadId: lead.lead.id,
      leaderId: '6',
      eventKey: 'ev-mc-cross-region',
    })).rejects.toMatchObject({ status: 403, code: 'CROSS_SCOPE_LEADER' });

    // Explicit marketing user as leader -> 403!
    await expect(svc.marketConfirm(actors.eastMkt, {
      leadId: lead.lead.id,
      leaderId: '2',
      eventKey: 'ev-mc-mkt-leader',
    })).rejects.toMatchObject({ status: 403, code: 'INVALID_LEADER_ROLE' });

    // Without leaderId -> resolves real DB sales team leader (user 3), never sets marketer (user 2).
    const confirmed = await svc.marketConfirm(actors.eastMkt, {
      leadId: lead.lead.id,
      eventKey: 'ev-mc-ok',
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.leaderId).toBe('3');
    expect(confirmed.lead.leaderId).not.toBe(actors.eastMkt.id);

    // Leader reassign with stale version -> 409.
    await expect(svc.leaderReassign(actors.eastLead, {
      leadId: lead.lead.id,
      newOwnerId: '4',
      reason: '分派华东销售跟进',
      eventKey: 'ev-lr-stale',
      expectedVersion: 1,
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

    // Leader reassign with valid version -> assigned to user 4; idempotent replay returns same result.
    const reassigned = await svc.leaderReassign(actors.eastLead, {
      leadId: lead.lead.id,
      newOwnerId: '4',
      reason: '分派华东销售跟进',
      eventKey: 'ev-lr-ok',
      expectedVersion: confirmed.lead.version,
    });
    expect(reassigned.lead.ownerId).toBe('4');
    expect(reassigned.lead.status).toBe('assigned');

    const replay = await svc.leaderReassign(actors.eastLead, {
      leadId: lead.lead.id,
      newOwnerId: '4',
      reason: '分派华东销售跟进',
      eventKey: 'ev-lr-ok',
      expectedVersion: confirmed.lead.version,
    });
    expect(replay.idempotent).toBe(true);
    expect(replay.lead.ownerId).toBe('4');
  });

  it('computes 48 working-hour SLA excluding weekends/holidays, enforces SQL WHERE anti-IDOR, stageBoard, and convertToDeal', async () => {
    // Verify 48 working-hour SLA math: Fri 10:00 -> Tue 10:00 with Sat+Sun excluded = 48h (not overdue);
    // plus a holiday on Mon -> only 24h; Wed 11:00 without holiday = 73h (overdue).
    const fri = new Date('2026-05-01T02:00:00.000Z'); // Fri 10:00 +08:00
    const tue = new Date('2026-05-05T02:00:00.000Z'); // Tue 10:00 +08:00
    expect(calculateWorkingHours(fri, tue)).toBe(48);
    expect(calculateWorkingHours(fri, tue, new Set(['2026-05-04']))).toBe(24);
    expect(calculateWorkingHours(fri, new Date('2026-05-05T03:00:00.000Z'))).toBe(49);

    const holidays = new Set(['2026-05-05']);
    const defaultSvc = makeService({ holidays });

    currentNow = new Date('2026-05-04T02:00:00.000Z'); // Mon 10:00 +08:00
    const eastLeadRec = await defaultSvc.createLead(actors.eastLead, {
      companyName: '华东智造', phone: phone(70), ownerId: '4', regionCode: 'east', productLine: 'alpha', eventKey: 'ev-sla-1',
    });
    await defaultSvc.createLead(actors.westLead, {
      companyName: '华西能源', phone: phone(71), ownerId: '5', regionCode: 'west', productLine: 'alpha', eventKey: 'ev-sla-2',
    });

    // Advance time to Thu 11:00 +08:00 (Mon 14h + Tue holiday 0h + Wed 24h + Thu 11h = 49h > 48h -> overdue!)
    currentNow = new Date('2026-05-07T03:00:00.000Z');
    const drill = await defaultSvc.analyticsDrilldown(actors.eastSales, { view: 'management' });
    // Anti-IDOR: eastSales only sees own lead even in management view!
    expect(drill.summary.total).toBe(1);
    expect(drill.summary.overdueCount).toBe(1);
    expect(drill.items[0].id).toBe(eastLeadRec.lead.id);
    expect(drill.items[0].overdue).toBe(true);

    // Empty fallback distinguishes no_filter_match vs no_data.
    const noMatch = await defaultSvc.listLeads(actors.eastSales, { status: 'converted' });
    expect(noMatch.emptyState).toBe('no_filter_match');
    const noData = await defaultSvc.listLeads(actors.viewer, { view: 'personal' });
    expect(noData.emptyState).toBe('no_data');

    // Stage board & advanceStage: sales cannot advance pending_triage; leader can move to pending_dispatch -> assigned.
    await expect(defaultSvc.advanceStage(actors.eastSales, {
      leadId: eastLeadRec.lead.id, targetStatus: 'pending_dispatch', expectedVersion: 1, eventKey: 'ev-st-deny',
    })).rejects.toMatchObject({ status: 403, code: 'STAGE_ROLE_OR_OWNER_FORBIDDEN' });

    const s1 = await defaultSvc.advanceStage(actors.eastLead, {
      leadId: eastLeadRec.lead.id, targetStatus: 'pending_dispatch', expectedVersion: 1, eventKey: 'ev-st-1',
    });
    const s2 = await defaultSvc.advanceStage(actors.eastLead, {
      leadId: eastLeadRec.lead.id, targetStatus: 'assigned', expectedVersion: s1.lead.version, eventKey: 'ev-st-2',
    });
    // Optimistic lock conflict
    await expect(defaultSvc.advanceStage(actors.eastSales, {
      leadId: eastLeadRec.lead.id, targetStatus: 'qualified', expectedVersion: 1, eventKey: 'ev-st-conflict',
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    // Illegal transition
    await expect(defaultSvc.advanceStage(actors.eastLead, {
      leadId: eastLeadRec.lead.id, targetStatus: 'converted', expectedVersion: s2.lead.version, eventKey: 'ev-st-illegal',
    })).rejects.toMatchObject({ status: 409, code: 'INVALID_TRANSITION' });

    const board = await defaultSvc.getStageBoard(actors.eastSales, { view: 'personal' });
    expect(board.columns.find(c => c.status === 'assigned')?.count).toBe(1);

    // convertToDeal without downstream dealCreator -> honest 503 with zero mutation!
    await expect(defaultSvc.convertToDeal(actors.eastSales, {
      leadId: eastLeadRec.lead.id, eventKey: 'ev-conv-503',
    })).rejects.toMatchObject({ status: 503, code: 'DEAL_DOWNSTREAM_NOT_READY' });

    // With dealCreator injected -> converts once; second call with new eventKey returns same dealId idempotently.
    let createdCount = 0;
    const readySvc = makeService({
      holidays,
      dealCreator: async () => ({ dealId: `DEAL-${++createdCount}` }),
    });
    const conv1 = await readySvc.convertToDeal(actors.eastSales, {
      leadId: eastLeadRec.lead.id, eventKey: 'ev-conv-ok-1',
    });
    expect(conv1.dealId).toBe('DEAL-1');
    expect(conv1.lead.status).toBe('converted');

    const conv2 = await readySvc.convertToDeal(actors.eastSales, {
      leadId: eastLeadRec.lead.id, eventKey: 'ev-conv-ok-2',
    });
    expect(conv2.dealId).toBe('DEAL-1');
    expect(conv2.idempotent).toBe(true);
    expect(createdCount).toBe(1);
  });

  it('exposes productLines in leadMetadata and enforces 401 anonymous / 403 impersonating on actions', async () => {
    const svc = makeService();
    const actions = createLeadActions(read, svc);

    const makeCtx = (overrides: Partial<ActionContext> = {}): ActionContext => ({
      state: { currentUser: { id: 1 }, currentRole: 'crm_admin' },
      request: { method: 'GET' },
      headers: {},
      set: vi.fn(),
      throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
      ...overrides,
    });

    // Authorized metadata includes productLines.
    const metaCtx = makeCtx();
    await actions.leadMetadata(metaCtx, vi.fn());
    expect(metaCtx.body).toMatchObject({ roles: ['crm_admin'], productLines: ['alpha', 'beta'], readOnly: false });

    // Anonymous -> 401.
    const anonCtx = makeCtx({ state: {} });
    await expect(actions.leadMetadata(anonCtx, vi.fn())).rejects.toMatchObject({ status: 401, code: 'UNAUTHORIZED' });

    // Impersonating POST -> 403.
    const impCtx = makeCtx({
      state: { currentUser: { id: 1 }, currentRole: 'crm_admin', impersonating: true },
      request: { method: 'POST' },
    });
    await expect(actions.createLead(impCtx, vi.fn())).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
  });
});
