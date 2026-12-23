import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateWorkingHours, normalizePhone } from '../src/shared/leads';
import { searchCrm } from '../src/shared/shell-domain';
import { CrmDenied, createActorReader, type CrmActor } from '../src/server/access';
import { createLeadActions } from '../src/server/actions';
import { createLeadService, type LeadServiceDeps } from '../src/server/leads-service';
import { buildCrmDdlStatements } from '../src/server/schema';

const makePhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

interface TestHarness {
  pg: PGlite;
  db: Database;
  tables: Record<string, Record<string, unknown>[]>;
  read: ReturnType<typeof createActorReader>;
  actors: {
    marketingEast: CrmActor;
    teamLeadEastA: CrmActor;
    salesEastA1: CrmActor;
    salesEastA2: CrmActor;
    teamLeadEastB: CrmActor;
    salesEastB1: CrmActor;
    salesWestBeta: CrmActor;
    adminAlpha: CrmActor;
    viewerEastA: CrmActor;
  };
}

async function createHarness(): Promise<TestHarness> {
  const pg = new PGlite();
  await pg.exec(buildCrmDdlStatements().join(';'));

  const tables: Record<string, Record<string, unknown>[]> = {
    users: [
      { id: 10 }, // marketingEast
      { id: 20 }, // teamLeadEastA
      { id: 21 }, // salesEastA1
      { id: 22 }, // salesEastA2
      { id: 30 }, // teamLeadEastB (region east, product_line gamma — different product line so teamLeadEastA is unique for east+alpha)
      { id: 31 }, // salesEastB1
      { id: 40 }, // salesWestBeta
      { id: 50 }, // adminAlpha
      { id: 60 }, // viewerEastA
    ],
    rolesUsers: [
      { userId: 10, roleName: 'crm_marketing' },
      { userId: 20, roleName: 'crm_team_lead' },
      { userId: 21, roleName: 'crm_sales' },
      { userId: 22, roleName: 'crm_sales' },
      { userId: 30, roleName: 'crm_team_lead' },
      { userId: 31, roleName: 'crm_sales' },
      { userId: 40, roleName: 'crm_sales' },
      { userId: 50, roleName: 'crm_admin' },
      { userId: 60, roleName: 'crm_viewer' },
    ],
    crm_user_scope_ext: [
      { user_id: 10, region: 'east', team_id: 'mkt-1', org_path: 'East/Marketing', product_lines: ['alpha', 'gamma'], enabled: true },
      { user_id: 20, region: 'east', team_id: 'team-a', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 21, region: 'east', team_id: 'team-a', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 22, region: 'east', team_id: 'team-a', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
      { user_id: 30, region: 'east', team_id: 'team-b', org_path: 'East/Sales', product_lines: ['gamma'], enabled: true },
      { user_id: 31, region: 'east', team_id: 'team-b', org_path: 'East/Sales', product_lines: ['alpha', 'gamma'], enabled: true },
      { user_id: 40, region: 'west', team_id: 'team-w', org_path: 'West/Sales', product_lines: ['beta'], enabled: true },
      { user_id: 50, region: 'east', team_id: 'hq', org_path: 'East/Sales', product_lines: ['alpha', 'beta', 'gamma'], enabled: true },
      { user_id: 60, region: 'east', team_id: 'team-a', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true },
    ],
    crm_org_norm_rules: [
      { pattern: 'East/Marketing', region: 'east', dept_id: 'marketing', enabled: true },
      { pattern: 'East/Sales', region: 'east', dept_id: 'sales-east', enabled: true },
      { pattern: 'West/Sales', region: 'west', dept_id: 'sales-west', enabled: true },
    ],
  };

  let txQueue = Promise.resolve();
  const db = {
    getRepository: (name: string) => ({
      find: async ({ filter }: { filter: Record<string, unknown> }) =>
        (tables[name] ?? []).filter(row =>
          Object.entries(filter).every(([k, v]) => String(row[k]) === String(v)),
        ),
      findOne: async ({ filter }: { filter: Record<string, unknown> }) =>
        (tables[name] ?? []).find(row =>
          Object.entries(filter).every(([k, v]) => String(row[k]) === String(v)),
        ) ?? null,
      create: async ({ values }: { values: Record<string, unknown> }) => {
        (tables[name] ??= []).push(values);
        return values;
      },
    }),
    sequelize: {
      transaction: async <T>(fn: (tx: object) => Promise<T>): Promise<T> => {
        const run = async () => {
          await pg.exec('BEGIN');
          try {
            const res = await fn({});
            await pg.exec('COMMIT');
            return res;
          } catch (error) {
            await pg.exec('ROLLBACK');
            throw error;
          }
        };
        const next = txQueue.then(run, run);
        txQueue = next.then(() => undefined, () => undefined);
        return next;
      },
      query: async (sql: string, options?: { bind?: unknown[] }) => {
        const res = await pg.query(sql, options?.bind ?? []);
        return [res.rows, res];
      },
    },
  } as unknown as Database;

  const read = createActorReader(db, async uid => ({
    userId: uid,
    channel: 'feishu',
    externalId: 'synthetic-' + uid,
    externalIdType: 'open_id',
    source: 'users',
  }));

  const actors = {
    marketingEast: await read(10),
    teamLeadEastA: await read(20),
    salesEastA1: await read(21),
    salesEastA2: await read(22),
    teamLeadEastB: await read(30),
    salesEastB1: await read(31),
    salesWestBeta: await read(40),
    adminAlpha: await read(50),
    viewerEastA: await read(60),
  };

  return { pg, db, tables, read, actors };
}

function makeCtx(overrides: Partial<ActionContext> = {}): ActionContext {
  return {
    state: { currentUser: { id: 10 }, currentRole: 'crm_marketing' },
    request: { method: 'GET' },
    headers: {},
    query: {},
    set: vi.fn(),
    throw(status, code) {
      throw Object.assign(new Error(code), { status, code });
    },
    ...overrides,
  };
}

describe('CRM Leads Phase 1A Backend & Contracts', () => {
  let harness: TestHarness;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    await harness.pg.close();
  });

  it('runs full two-tier dispatch without leaderId: market-confirm resolves real sales leader -> leader reassigns & clears leader_id -> marketing gets 403', async () => {
    const service = createLeadService(harness.db);
    const { marketingEast, teamLeadEastA, salesEastA1, salesEastB1 } = harness.actors;

    // 1. Marketing captures a lead (starts in marketing department, pending_triage).
    const captured = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'card.png', mimeType: 'image/png', sizeBytes: 2048 }],
      fields: {
        phone: makePhone(101),
        terminalCompany: '星辰精密制造有限公司',
        intentSummary: '咨询工业声学检测设备采购方案',
        productLine: 'alpha',
        regionCode: 'east',
      },
      fieldSources: { terminalCompany: 'ocr_card', phone: 'ocr_card' },
      eventKey: 'evt-capture-101',
    });
    expect(captured.created).toBe(true);
    const leadId = captured.lead!.id;
    expect(captured.lead!.department).toBe('marketing');
    expect(captured.lead!.status).toBe('pending_triage');

    // 2. Marketing confirms WITHOUT passing leaderId -> DB resolver finds teamLeadEastA (id=20, sales-east, team-a).
    const confirmed = await service.marketConfirm(marketingEast, {
      leadId,
      decision: 'confirm',
      expectedVersion: captured.lead!.version,
      eventKey: 'evt-confirm-101',
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.leaderId).toBe(teamLeadEastA.id);
    expect(confirmed.lead.leaderId).not.toBe(marketingEast.id);
    expect(confirmed.lead.department).toBe('sales-east');
    expect(confirmed.lead.department).not.toBe('marketing');
    expect(confirmed.lead.team).toBe('team-a');

    // 3. Sales team lead sees the lead in scoped list & detail.
    const visibleToLeader = await service.listLeads(teamLeadEastA);
    expect(visibleToLeader.items.map(i => i.id)).toContain(leadId);

    // 4. Marketing attempting leader-reassign gets 403!
    await expect(service.leaderReassign(marketingEast, {
      leadId,
      targetOwnerId: salesEastA1.id,
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-mkt-illegal-reassign',
    })).rejects.toThrow(CrmDenied);

    // 5. Sales team lead attempting cross-team reassignment (to salesEastB1 in team-b) gets 403!
    await expect(service.leaderReassign(teamLeadEastA, {
      leadId,
      targetOwnerId: salesEastB1.id,
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-cross-team-reassign',
    })).rejects.toThrow(CrmDenied);

    // 6. Sales team lead reassigns to salesEastA1 in team-a -> status becomes assigned & old leader_id is cleared!
    const assigned = await service.leaderReassign(teamLeadEastA, {
      leadId,
      targetOwnerId: salesEastA1.id,
      reason: '按区域与行业经验分配',
      expectedVersion: confirmed.lead.version,
      eventKey: 'evt-reassign-101',
    });
    expect(assigned.lead.status).toBe('assigned');
    expect(assigned.lead.ownerId).toBe(salesEastA1.id);
    expect(assigned.lead.leaderId).toBeNull();

    // 7. Replaying same eventKey is idempotent for authorized actor, but 403 for out-of-scope actor!
    const replay = await service.leaderReassign(teamLeadEastA, {
      leadId,
      targetOwnerId: salesEastA1.id,
      eventKey: 'evt-reassign-101',
    });
    expect(replay.idempotent).toBe(true);
    expect(replay.lead.id).toBe(leadId);

    await expect(service.leaderReassign(harness.actors.teamLeadEastB, {
      leadId,
      targetOwnerId: salesEastA1.id,
      eventKey: 'evt-reassign-101',
    })).rejects.toThrow(CrmDenied);
  });

  it('market-confirm errors explicitly on missing or ambiguous sales leaders and archives non-inquiry without external write', async () => {
    const service = createLeadService(harness.db);
    const { marketingEast } = harness.actors;

    // Non-inquiry archive does not write externally.
    const nonInquiry = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'note.txt', mimeType: 'text/plain', sizeBytes: 120 }],
      fields: { phone: '无效号码', terminalCompany: '广告推销', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { terminalCompany: 'manual' },
    });
    expect(nonInquiry.lead!.phoneNormalized).toBeNull();
    const archived = await service.marketConfirm(marketingEast, {
      leadId: nonInquiry.lead!.id,
      decision: 'archive_non_inquiry',
      archiveReason: '非业务询盘',
    });
    expect(archived.lead.status).toBe('archived_non_inquiry');
    expect(archived.event.syncStatus).toBe('skipped');
    expect(archived.event.payload.externalWrite).toBe(false);

    // Ambiguous leader: add a second crm_team_lead in east + alpha.
    const lead2 = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'card2.png', mimeType: 'image/png', sizeBytes: 1000 }],
      fields: { phone: makePhone(102), terminalCompany: '海蓝仪器有限公司', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { terminalCompany: 'ocr_card' },
    });
    harness.tables.users.push({ id: 29 });
    harness.tables.rolesUsers.push({ userId: 29, roleName: 'crm_team_lead' });
    harness.tables.crm_user_scope_ext.push({
      user_id: 29, region: 'east', team_id: 'team-c', org_path: 'East/Sales', product_lines: ['alpha'], enabled: true,
    });
    await expect(service.marketConfirm(marketingEast, {
      leadId: lead2.lead!.id,
      decision: 'confirm',
    })).rejects.toMatchObject({ status: 409, code: 'LEADER_AMBIGUOUS' });

    // Missing leader: remove all team leads for east + alpha.
    harness.tables.rolesUsers = harness.tables.rolesUsers.filter(r => r.roleName !== 'crm_team_lead');
    await expect(service.marketConfirm(marketingEast, {
      leadId: lead2.lead!.id,
      decision: 'confirm',
    })).rejects.toMatchObject({ status: 422, code: 'LEADER_NOT_FOUND' });
  });

  it('handles concurrent same-phone insert, lead_code collision retry, and allows independent leads for same company with different phones', async () => {
    let codeSeq = 0;
    const codes = ['LD-COLLIDE-1', 'LD-COLLIDE-1', 'LD-UNIQUE-2', 'LD-UNIQUE-3'];
    const service = createLeadService(harness.db, {
      generateLeadCode: () => codes[codeSeq++] ?? `LD-AUTO-${codeSeq}`,
    });
    const { marketingEast } = harness.actors;
    const sharedPhone = makePhone(201);

    const [r1, r2] = await Promise.all([
      service.multimodalCapture(marketingEast, {
        attachments: [{ filename: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 500 }],
        fields: { phone: sharedPhone, terminalCompany: '同号科技', productLine: 'alpha', regionCode: 'east' },
        fieldSources: { phone: 'ocr_card' },
      }),
      service.multimodalCapture(marketingEast, {
        attachments: [{ filename: 'b.jpg', mimeType: 'image/jpeg', sizeBytes: 500 }],
        fields: { phone: sharedPhone, terminalCompany: '同号科技', productLine: 'alpha', regionCode: 'east' },
        fieldSources: { phone: 'ocr_card' },
      }),
    ]);
    const createdCount = [r1, r2].filter(r => r.created).length;
    expect(createdCount).toBe(1);
    const deduped = [r1, r2].find(r => !r.created)!;
    expect(deduped.duplicateLeadId).toBeTruthy();

    // Same company with a different phone creates an independent lead (and retries past collided lead_code).
    const r3 = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'c.jpg', mimeType: 'image/jpeg', sizeBytes: 500 }],
      fields: { phone: makePhone(202), terminalCompany: '同号科技', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { phone: 'ocr_card' },
    });
    expect(r3.created).toBe(true);
    expect(r3.lead!.id).not.toBe(r1.lead!.id);
    expect(r3.lead!.leadCode).toBe('LD-UNIQUE-2');
  });

  it('enforces 24h callback-merge boundary, preserves verified company & owner, and verifies reassignment permission', async () => {
    const baseTime = new Date('2026-12-20T02:00:00.000Z');
    const service = createLeadService(harness.db, { now: () => baseTime });
    const { marketingEast, teamLeadEastA, salesEastA1, salesEastA2 } = harness.actors;
    const targetPhone = makePhone(301);

    const created = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'c.png', mimeType: 'image/png', sizeBytes: 400 }],
      fields: {
        phone: targetPhone,
        terminalCompany: '人工核定科技有限公司',
        callerCompany: '未知',
        intentSummary: '待确认',
        productLine: 'alpha',
        regionCode: 'east',
      },
      fieldSources: { terminalCompany: 'manual' },
    });
    const confirmed = await service.marketConfirm(marketingEast, { leadId: created.lead!.id, decision: 'confirm' });
    await service.leaderReassign(teamLeadEastA, {
      leadId: created.lead!.id,
      targetOwnerId: salesEastA1.id,
      expectedVersion: confirmed.lead.version,
    });

    // At exact 24h boundary -> merges only placeholder fields, preserves terminalCompany and ownerId.
    const at24h = new Date(baseTime.getTime() + 24 * 60 * 60 * 1000).toISOString();
    const merged = await service.callbackMerge(salesEastA1, {
      phone: targetPhone,
      callbackAt: at24h,
      terminalCompany: '试图覆盖的新名称',
      callerCompany: '渠道商甲公司',
      intentSummary: '补充完整采购需求清单',
      eventKey: 'evt-cb-24h',
    });
    expect(merged.merged).toBe(true);
    expect(merged.lead.terminalCompany).toBe('人工核定科技有限公司');
    expect(merged.lead.callerCompany).toBe('渠道商甲公司');
    expect(merged.lead.intentSummary).toBe('补充完整采购需求清单');
    expect(merged.lead.ownerId).toBe(salesEastA1.id);

    // Sales rep trying to reassign owner during callback merge -> 403!
    await expect(service.callbackMerge(salesEastA1, {
      phone: targetPhone,
      callbackAt: at24h,
      reassignOwnerId: salesEastA2.id,
    })).rejects.toThrow(CrmDenied);

    // At 24h + 1 second from lastActivityAt -> windowExpired: true, review_required!
    const beyond24h = new Date(Date.parse(merged.lead.lastActivityAt) + 24 * 60 * 60 * 1000 + 1000).toISOString();
    const expired = await service.callbackMerge(salesEastA1, {
      phone: targetPhone,
      callbackAt: beyond24h,
      intentSummary: '超窗回电',
    });
    expect(expired.merged).toBe(false);
    expect(expired.windowExpired).toBe(true);
    expect(expired.action).toBe('review_required');
  });

  it('handles asr-extract deduplication with permission re-check and timeout offline fallback', async () => {
    const asrTranscriber: LeadServiceDeps['asrTranscriber'] = {
      async transcribe({ recordingId }) {
        if (recordingId === 'rec-slow') {
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        return {
          transcript: '客户需要高端声学测试箱',
          confidence: 0.92,
          fields: {
            phone: makePhone(401),
            terminalCompany: '声学创新中心',
            callerRole: 'channel_proxy',
            brandModelSpecified: true,
            source: '电话咨询',
            intentSummary: '采购高精度声学测试箱两台',
            productLine: 'alpha',
            regionCode: 'east',
          },
          lowConfidenceFields: ['terminalContact'],
        };
      },
    };
    const service = createLeadService(harness.db, { asrTranscriber, defaultAsrTimeoutMs: 50 });
    const { marketingEast, salesWestBeta } = harness.actors;

    // Normal ASR extract + forced source '客户介绍' for channel_proxy with specified brand/model.
    const first = await service.asrExtract(marketingEast, { recordingId: 'rec-001', timeoutMs: 500 });
    expect(first.mode).toBe('created');
    expect(first.lead!.source).toBe('客户介绍');

    // Same actor replays recordingId -> deduplicated.
    const replay = await service.asrExtract(marketingEast, { recordingId: 'rec-001', timeoutMs: 500 });
    expect(replay.mode).toBe('deduplicated');
    expect(replay.deduplicated).toBe(true);
    expect(replay.lead!.id).toBe(first.lead!.id);

    // Out-of-scope actor replays same recordingId -> 403 (核权回读 prevents leak!).
    await expect(service.asrExtract(salesWestBeta, {
      recordingId: 'rec-001',
      productLine: 'beta',
      timeoutMs: 500,
    })).rejects.toThrow(CrmDenied);

    // Slow ASR -> timeout offline fallback.
    const offline = await service.asrExtract(marketingEast, { recordingId: 'rec-slow', timeoutMs: 25 });
    expect(offline.mode).toBe('offline_fallback');
    expect(offline.event!.syncStatus).toBe('pending');
  });

  it('redacts cross-scope hits in four-source-dedup and flags out-of-window review', async () => {
    const nowTime = new Date('2026-12-20T12:00:00.000Z');
    const sharedPhone = makePhone(501);
    const service = createLeadService(harness.db, {
      now: () => nowTime,
      erpOrderSource: {
        async findByPhone() {
          return [{
            source: 'erp_order_source',
            recordRef: 'ERP-SECRET-01',
            companyName: '绝密西区客户公司',
            ownerId: '40',
            status: 'active',
            lastActivityAt: '2026-12-10T00:00:00.000Z',
            scope: { ownerId: '40', department: 'sales-west', team: 'team-w', regionCode: 'west', productLine: 'beta' },
          }];
        },
      },
      legacyCrmAdapter: {
        async findByPhone() {
          return [{
            source: 'legacy_crm_adapter',
            recordRef: 'LEG-EAST-01',
            companyName: '东区老客公司',
            ownerId: '21',
            status: 'active',
            lastActivityAt: '2026-12-20T10:00:00.000Z',
            scope: { ownerId: '21', department: 'sales-east', team: 'team-a', regionCode: 'east', productLine: 'alpha' },
          }];
        },
      },
    });

    const dedup = await service.fourSourceDedup(harness.actors.salesEastA1, { phone: sharedPhone });
    expect(dedup.matched).toBe(true);
    expect(dedup.reviewRequired).toBe(true);

    const erpHit = dedup.hits.find(h => h.source === 'erp_order_source')!;
    expect(erpHit.crossScope).toBe(true);
    expect(erpHit.windowExceeded).toBe(true);
    expect(JSON.stringify(erpHit)).not.toContain('绝密西区客户公司');
    expect(JSON.stringify(erpHit)).not.toContain('ERP-SECRET-01');
    expect(JSON.stringify(erpHit)).not.toContain(sharedPhone);

    const legacyHit = dedup.hits.find(h => h.source === 'legacy_crm_adapter')!;
    expect(legacyHit.crossScope).toBe(false);
    expect(legacyHit.companyName).toBe('东区老客公司');

    // Invalid phone -> clean, allows creation.
    const invalidRes = await service.fourSourceDedup(harness.actors.salesEastA1, { phone: '待确认', terminalCompany: '东区老客公司' });
    expect(invalidRes.matched).toBe(false);
    expect(invalidRes.allowCreate).toBe(true);
  });

  it('validates multimodal attachments, skips placeholder registry queries, isolates homonymous university/enterprise, and computes explainable scores & routing', async () => {
    const lookupSpy = vi.fn(async (name: string) => {
      if (name === '清江实验主体') {
        return [
          { legalName: '清江实验主体大学', creditCode: 'U-001', registrationStatus: 'active' as const, entityType: 'university' as const },
          { legalName: '清江实验主体科技有限公司', creditCode: 'E-001', registrationStatus: 'active' as const, entityType: 'enterprise' as const },
        ];
      }
      return [
        { legalName: name, creditCode: 'E-999', registrationStatus: 'active' as const, entityType: 'enterprise' as const },
      ];
    });

    const service = createLeadService(harness.db, {
      externalRegistryProvider: { lookup: lookupSpy },
      customerOwnerLookup: {
        async findOwnerByCompany(company) {
          if (company === '终端老客公司') return { ownerId: '21', customerRef: 'CUST-1', active: true };
          return null;
        },
      },
    });
    const { marketingEast } = harness.actors;

    // Attachment validation rejects bad MIME and oversized files.
    await expect(service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'evil.svg', mimeType: 'image/svg+xml', sizeBytes: 100 }],
      fields: { productLine: 'alpha' },
      fieldSources: {},
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_ATTACHMENT_TYPE' });

    await expect(service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'huge.pdf', mimeType: 'application/pdf', sizeBytes: 20 * 1024 * 1024 }],
      fields: { productLine: 'alpha' },
      fieldSources: {},
    })).rejects.toMatchObject({ status: 400, code: 'ATTACHMENT_TOO_LARGE' });

    // Placeholder registry verify skips provider & cache.
    const placeholderLead = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'card.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: { terminalCompany: '未知', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { terminalCompany: 'manual' },
    });
    const skipped = await service.registryVerify(marketingEast, { leadId: placeholderLead.lead!.id });
    expect(skipped.status).toBe('skipped_placeholder');
    expect(skipped.providerCalled).toBe(false);
    expect(lookupSpy).not.toHaveBeenCalled();

    // Homonymous enterprise + university without equity link -> isolated_homonym.
    const homonym = await service.registryVerify(marketingEast, {
      leadId: placeholderLead.lead!.id,
      companyName: '清江实验主体',
    });
    expect(homonym.status).toBe('isolated_homonym');
    expect(homonym.isolated).toBe(true);
    expect(lookupSpy).toHaveBeenCalledTimes(1);

    // Second lookup for same name uses cache.
    const homonymCached = await service.registryVerify(marketingEast, {
      leadId: placeholderLead.lead!.id,
      companyName: '清江实验主体',
    });
    expect(homonymCached.cached).toBe(true);
    expect(lookupSpy).toHaveBeenCalledTimes(1);

    // Proxy-owner-route: terminal existing owner takes priority; routing rules exclude resigned & key-account specialists.
    const routeLead = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'card.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: {
        phone: makePhone(601),
        terminalCompany: '终端老客公司',
        callerCompany: '某代理商',
        callerRole: 'channel_proxy',
        brandModelSpecified: true,
        source: '渠道报备',
        intentSummary: '明确需要指定型号音频分析仪',
        productLine: 'alpha',
        regionCode: 'east',
      },
      fieldSources: { phone: 'ocr_card' },
    });
    const routed = await service.proxyOwnerRoute(marketingEast, { leadId: routeLead.lead!.id });
    expect(routed.strategy).toBe('terminal_existing_owner');
    expect(routed.routedOwnerId).toBe('21');
    expect(routed.lead.source).toBe('客户介绍');

    // Routing rules matrix: excludes resigned & key account specialist; conflict -> manual_review.
    await harness.pg.query(
      `INSERT INTO crm_routing_rules (code, type, priority, conditions, target, enabled, version)
       VALUES
         ('R1', 'matrix', 10, '{"region":"east","product_line":"alpha"}', '{"candidates":[{"owner_id":"999","resigned":true},{"owner_id":"21","isKeyAccountSpecialist":true}]}', TRUE, 1),
         ('R2', 'matrix', 20, '{"region":"east","product_line":"alpha"}', '{"candidates":[{"owner_id":"21"},{"owner_id":"22"}]}', TRUE, 1)`,
    );
    const conflictLead = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'card.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: { phone: makePhone(602), terminalCompany: '全新无老客公司', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { phone: 'ocr_card' },
    });
    const conflictRoute = await service.proxyOwnerRoute(marketingEast, { leadId: conflictLead.lead!.id });
    expect(conflictRoute.resolution).toBe('manual_review');
    expect(conflictRoute.reason).toBe('ROUTING_CONFLICT');

    // Explainable score produces S/A/B/C and explicit factors.
    const scored = await service.explainableScore(marketingEast, { leadId: routeLead.lead!.id });
    expect(['S', 'A', 'B', 'C']).toContain(scored.grade);
    expect(scored.factors.length).toBeGreaterThanOrEqual(5);
  });

  it('computes 48 working hours SLA excluding weekends & holidays, enforces stage optimistic locks, and refuses deal conversion when module not ready', async () => {
    const holidays = new Set(['2026-12-21']); // Monday holiday
    // Fri 2026-12-18 10:00+08:00 -> Wed 2026-12-23 10:00+08:00:
    // Fri(14h) + Sat(0) + Sun(0) + Mon holiday(0) + Tue(24h) + Wed(10h) = 48h!
    expect(calculateWorkingHours('2026-12-18T02:00:00.000Z', '2026-12-23T02:00:00.000Z', holidays)).toBe(48);
    expect(calculateWorkingHours('2026-12-18T02:00:00.000Z', '2026-12-23T03:00:00.000Z', holidays)).toBe(49);

    let currentNow = new Date('2026-12-18T02:00:00.000Z');
    const service = createLeadService(harness.db, { holidays, now: () => currentNow });
    const { marketingEast, teamLeadEastA, salesEastA1 } = harness.actors;

    const captured = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'c.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: { phone: makePhone(701), terminalCompany: '精测科技', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { phone: 'ocr_card' },
    });
    const confirmed = await service.marketConfirm(marketingEast, { leadId: captured.lead!.id, decision: 'confirm' });
    const assigned = await service.leaderReassign(teamLeadEastA, {
      leadId: captured.lead!.id,
      targetOwnerId: salesEastA1.id,
      expectedVersion: confirmed.lead.version,
    });

    // Advance clock to 49 working hours later -> overdue48h = true!
    currentNow = new Date('2026-12-23T03:00:00.000Z');
    const analytics = await service.analyticsDrilldown(salesEastA1, { overdueOnly: true });
    expect(analytics.summary.overdue48hCount).toBe(1);
    expect(analytics.items[0].overdue48h).toBe(true);

    // Stage board & optimistic lock.
    const board = await service.getStageBoard(salesEastA1);
    expect(board.total).toBe(1);
    expect(board.emptyReason).toBeNull();

    // Illegal transition assigned -> proposal fails with 409.
    await expect(service.advanceStage(salesEastA1, {
      leadId: assigned.lead.id,
      targetStage: 'proposal',
      expectedVersion: assigned.lead.version,
    })).rejects.toMatchObject({ status: 409, code: 'INVALID_STAGE_TRANSITION' });

    // Stale version fails with 409 VERSION_CONFLICT.
    await expect(service.advanceStage(salesEastA1, {
      leadId: assigned.lead.id,
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version - 1,
    })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });

    // Valid progression assigned -> contacted -> qualified.
    const contacted = await service.advanceStage(salesEastA1, {
      leadId: assigned.lead.id,
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version,
    });
    const qualified = await service.advanceStage(salesEastA1, {
      leadId: assigned.lead.id,
      targetStage: 'qualified',
      expectedVersion: contacted.lead.version,
    });

    // Default deal gateway honestly refuses with 501 DEAL_MODULE_NOT_READY (no fake success!).
    await expect(service.convertToDeal(salesEastA1, {
      leadId: qualified.lead.id,
      expectedVersion: qualified.lead.version,
    })).rejects.toMatchObject({ status: 501, code: 'DEAL_MODULE_NOT_READY' });
    const afterRefusal = await service.getLead(salesEastA1, qualified.lead.id);
    expect(afterRefusal.lead.status).toBe('qualified');

    // Ready deal gateway converts uniquely (idempotent on repeat call).
    const createDealSpy = vi.fn(async () => ({ accountId: 'ACC-1', dealId: 'DEAL-1' }));
    const readyService = createLeadService(harness.db, {
      dealConversionGateway: {
        async isReady() { return { ready: true }; },
        createAccountAndDeal: createDealSpy,
      },
    });
    const converted = await readyService.convertToDeal(salesEastA1, {
      leadId: qualified.lead.id,
      expectedVersion: qualified.lead.version,
    });
    expect(converted.alreadyConverted).toBe(false);
    expect(converted.dealId).toBe('DEAL-1');
    expect(converted.lead.status).toBe('converted');

    const convertedAgain = await readyService.convertToDeal(salesEastA1, { leadId: qualified.lead.id });
    expect(convertedAgain.alreadyConverted).toBe(true);
    expect(convertedAgain.dealId).toBe('DEAL-1');
    expect(createDealSpy).toHaveBeenCalledTimes(1);
  });

  it('enforces HTTP auth (401/403), SQL WHERE IDOR isolation, metadata productLines, and hasContactData search blocking', async () => {
    const service = createLeadService(harness.db);
    const actions = createLeadActions(harness.read, service);
    const { marketingEast, salesWestBeta } = harness.actors;

    // Anonymous -> 401
    const anonCtx = makeCtx({ state: {} });
    await expect(actions.meta(anonCtx, vi.fn())).rejects.toMatchObject({ status: 401 });

    // Meta returns authorized productLines for frontend dynamic selection.
    const metaCtx = makeCtx({ state: { currentUser: { id: 10 }, currentRole: 'crm_marketing' } });
    await actions.meta(metaCtx, vi.fn());
    expect(metaCtx.body).toMatchObject({ productLines: ['alpha', 'gamma'], readOnly: false });

    // Capture a lead in east + alpha.
    const created = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'c.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: { phone: makePhone(801), terminalCompany: '量子声学实验室', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { phone: 'ocr_card' },
    });

    // IDOR check: west+beta sales rep cannot read east+alpha lead via getLead or listLeads.
    await expect(service.getLead(salesWestBeta, created.lead!.id)).rejects.toThrow(CrmDenied);
    const westList = await service.listLeads(salesWestBeta);
    expect(westList.items).toHaveLength(0);
    expect(westList.emptyReason).toBe('no_data');

    // Global search blocks contact data (email / formatted phone) via hasContactData().
    expect(searchCrm('user@example.com')).toEqual([]);
    expect(await service.searchLeads(marketingEast, 'user@example.com')).toEqual([]);
    expect(await service.searchLeads(marketingEast, ['+86 139', '0000', '0801'].join('-'))).toEqual([]);
    const found = await service.searchLeads(marketingEast, '量子声学');
    expect(found).toHaveLength(1);
    expect(found[0].path).toContain('/crm/leads?lead=');
    expect(normalizePhone(makePhone(801))).toBe(makePhone(801));
  });

  it('blocks advanceStage bypass from pending_dispatch to assigned and enforces sales role & owner presence', async () => {
    const service = createLeadService(harness.db);
    const { marketingEast, teamLeadEastA, salesEastA1 } = harness.actors;

    const captured = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'c.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: { phone: makePhone(901), terminalCompany: '风控测试科技', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { phone: 'ocr_card' },
    });
    const confirmed = await service.marketConfirm(marketingEast, {
      leadId: captured.lead!.id,
      decision: 'confirm',
      expectedVersion: captured.lead!.version,
    });
    expect(confirmed.lead.status).toBe('pending_dispatch');
    expect(confirmed.lead.ownerId).toBeNull();

    // Marketing cannot use advanceStage to bypass leaderReassign (403).
    await expect(service.advanceStage(marketingEast, {
      leadId: confirmed.lead.id,
      targetStage: 'assigned',
      expectedVersion: confirmed.lead.version,
    })).rejects.toMatchObject({ status: 403, code: 'STAGE_ADVANCE_FORBIDDEN' });

    // Even team lead cannot use advanceStage to transition to assigned (must use leaderReassign, 409).
    await expect(service.advanceStage(teamLeadEastA, {
      leadId: confirmed.lead.id,
      targetStage: 'assigned',
      expectedVersion: confirmed.lead.version,
    })).rejects.toMatchObject({ status: 409, code: 'USE_LEADER_REASSIGN_ACTION' });

    // Lead remains pending_dispatch with no owner, so leaderReassign still succeeds.
    const assigned = await service.leaderReassign(teamLeadEastA, {
      leadId: confirmed.lead.id,
      targetOwnerId: salesEastA1.id,
      expectedVersion: confirmed.lead.version,
    });
    expect(assigned.lead.status).toBe('assigned');
    expect(assigned.lead.ownerId).toBe(salesEastA1.id);

    // Marketing still cannot advance sales stages after assignment.
    await expect(service.advanceStage(marketingEast, {
      leadId: assigned.lead.id,
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version,
    })).rejects.toMatchObject({ status: 403, code: 'STAGE_ADVANCE_FORBIDDEN' });

    // Defensive check: an ownerless assigned lead cannot advance to contacted.
    await harness.pg.query('UPDATE crm_leads SET owner_id = NULL WHERE id = $1::bigint', [assigned.lead.id]);
    await expect(service.advanceStage(teamLeadEastA, {
      leadId: assigned.lead.id,
      targetStage: 'contacted',
      expectedVersion: assigned.lead.version,
    })).rejects.toMatchObject({ status: 409, code: 'LEAD_OWNER_REQUIRED' });
  });

  it('re-checks lead access inside transaction during registryVerify so mid-flight reassignment blocks update and RETURNING leak', async () => {
    const { marketingEast, teamLeadEastA, salesEastA1, salesEastA2 } = harness.actors;
    let serviceRef: ReturnType<typeof createLeadService>;
    let leadIdToReassign = '';
    let expectedVersionToReassign = 0;

    const service = createLeadService(harness.db, {
      externalRegistryProvider: {
        async lookup(companyName: string) {
          // Simulate team lead reassigning the lead to salesEastA2 while registry lookup is in flight.
          await serviceRef.leaderReassign(teamLeadEastA, {
            leadId: leadIdToReassign,
            targetOwnerId: salesEastA2.id,
            expectedVersion: expectedVersionToReassign,
            reason: '并发改派测试',
          });
          return [{
            legalName: companyName,
            creditCode: '91310000SYNTH00099',
            registrationStatus: 'active',
            entityType: 'enterprise',
          }];
        },
      },
    });
    serviceRef = service;

    const captured = await service.multimodalCapture(marketingEast, {
      attachments: [{ filename: 'c.png', mimeType: 'image/png', sizeBytes: 100 }],
      fields: { phone: makePhone(902), terminalCompany: '竞态核验科技', productLine: 'alpha', regionCode: 'east' },
      fieldSources: { phone: 'ocr_card' },
    });
    const confirmed = await service.marketConfirm(marketingEast, {
      leadId: captured.lead!.id,
      decision: 'confirm',
      expectedVersion: captured.lead!.version,
    });
    const assigned = await service.leaderReassign(teamLeadEastA, {
      leadId: confirmed.lead.id,
      targetOwnerId: salesEastA1.id,
      expectedVersion: confirmed.lead.version,
    });
    leadIdToReassign = assigned.lead.id;
    expectedVersionToReassign = assigned.lead.version;

    // Original owner (salesEastA1) starts registryVerify; mid-flight lead moves to salesEastA2 -> must throw 403!
    await expect(service.registryVerify(salesEastA1, {
      leadId: assigned.lead.id,
      companyName: '竞态核验科技',
    })).rejects.toThrow(CrmDenied);

    // Verify no unauthorized overwrite occurred and new owner still holds unverified lead.
    const latest = await service.getLead(salesEastA2, assigned.lead.id);
    expect(latest.lead.ownerId).toBe(salesEastA2.id);
    expect(latest.lead.registryStatus).toBe('unverified');
  });
});
