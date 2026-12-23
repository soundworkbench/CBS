import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { platformConfigRegistry, type NotificationInput } from '../../workbench-shell/src/shared/server-registry';
import type { CrmRole } from '../src/shared/roles';
import { EXIT_REASONS } from '../src/shared/lead-domain';
import { createActorReader, type CrmActor } from '../src/server/access';
import { createLeadService } from '../src/server/lead-service';
import { registerLeadSla } from '../src/server/lead-settings';
import { createLeadSlaMonitor, isQuietTime } from '../src/server/lead-sla';
import { buildLeadDdlStatements, ensureCrmSchema, verifyLeadSchema } from '../src/server/schema';

type Row = Record<string, unknown>;
const phone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');
const members: [id: number, roles: CrmRole[], team: string][] = [
  [1, ['crm_admin'], 'HQ'], [2, ['crm_marketing'], 'M'], [3, ['crm_team_lead'], 'A'], [4, ['crm_sales'], 'A'],
  [5, ['crm_sales'], 'A'], [6, ['crm_mgmt'], 'HQ'], [9, ['crm_viewer'], 'A'],
];
const pg = new PGlite();
let tables: Record<string, Row[]>;
let clock: Date;
let sequence = 0;
const key = () => 'event-' + ++sequence;
const matches = (row: Row, filter: Row) => Object.entries(filter).every(([name, value]) => String(row[name]) === String(value));

const db = {
  getRepository: (name: string) => ({
    find: async ({ filter }: { filter: Row }) => tables[name].filter(row => matches(row, filter)),
    findOne: async ({ filter }: { filter: Row }) => tables[name].find(row => matches(row, filter)),
    create: async ({ values }: { values: Row }) => tables[name].push(values),
  }),
  sequelize: {
    transaction: (run: (tx: object) => Promise<unknown>) => pg.transaction(tx => run(tx)),
    query: async (sql: string, options: { bind?: unknown[]; transaction?: object }) => {
      const result = await ((options.transaction ?? pg) as PGlite).query(sql, options.bind);
      return [result.rows, result];
    },
  },
} as unknown as Database;

const read = createActorReader(db, async userId => ({
  userId, channel: 'feishu', externalId: 'synthetic', externalIdType: 'open_id', source: 'users',
}));
const actor = (id: number): Promise<CrmActor> => read(id);
const service = createLeadService(db, read, { now: () => clock, createDeal: async () => ({ dealId: 'DEAL-1' }) });
const notify = vi.fn(async (_message: NotificationInput): Promise<unknown> => undefined);
const monitor = createLeadSlaMonitor(db, read, { notify, now: () => clock });
const rows = async (sql: string) => (await pg.query<Row>(sql)).rows;
const stored = async (id: string) => (await rows('SELECT * FROM crm_leads WHERE id = ' + id))[0];
const kinds = async (id: string) => (await rows('SELECT kind FROM crm_lead_events WHERE lead_id = ' + id + ' ORDER BY id')).map(row => row.kind);
const audits = () => rows('SELECT * FROM sw_governance_audit_logs ORDER BY id');
const denied = { status: 403 };

async function create(by: number, input: Row = {}) {
  return (await service.createLead(await actor(by), {
    eventKey: key(), productLine: 'alpha', company: '示例科技有限公司', ...input,
  })).lead!;
}

async function assign(ownerId = 4, input: Row = {}) {
  const created = await create(2, input);
  const confirmed = await service.marketConfirm(await actor(2), { leadId: created.id, version: 1, eventKey: key(), leaderId: 3 });
  return (await service.leaderReassign(await actor(3), {
    leadId: created.id, version: confirmed.lead.version, eventKey: key(), ownerId, reason: '按团队分派',
  })).lead;
}

const step = async (by: number, lead: { id: string; version: number }, toStatus: string, extra: Row = {}) =>
  (await service.advanceStage(await actor(by), { leadId: lead.id, version: lead.version, toStatus, eventKey: key(), ...extra })).lead;
const remove = async (by: number, lead: { id: string; version: number }, eventKey = key()) =>
  service.softDeleteLead(await actor(by), { leadId: lead.id, version: lead.version, eventKey });

async function withoutAudit(run: () => Promise<void>) {
  await pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO audit_offline');
  try {
    await run();
  } finally {
    await pg.exec('ALTER TABLE audit_offline RENAME TO sw_governance_audit_logs');
  }
}

beforeAll(async () => {
  tables = { roles: [] };
  await ensureCrmSchema(db);
  await pg.exec(`CREATE TABLE sw_governance_audit_logs (id SERIAL PRIMARY KEY, actor_user_id BIGINT NOT NULL,
      action VARCHAR(255) NOT NULL, target_type VARCHAR(255) NOT NULL, target_id VARCHAR(255) NOT NULL,
      status VARCHAR(255) NOT NULL, before_json JSON, after_json JSON, created_at TIMESTAMPTZ NOT NULL);
    CREATE TABLE wb_platform_configs (namespace VARCHAR(64), module VARCHAR(64), version INTEGER, payload JSONB);`);
}, 30_000);

beforeEach(async () => {
  // Wednesday, 10:00 local time.
  clock = new Date('2026-12-16T02:00:00.000Z');
  notify.mockReset();
  await pg.exec('TRUNCATE crm_leads, crm_lead_events, crm_routing_rules, sw_governance_audit_logs, wb_platform_configs RESTART IDENTITY');
  tables = {
    users: members.map(([id]) => ({ id })),
    rolesUsers: members.flatMap(([userId, roles]) => roles.map(roleName => ({ userId, roleName }))),
    crm_user_scope_ext: members.map(([user_id, , team_id]) =>
      ({ user_id, region: 'east', org_path: 'east/sales', team_id, product_lines: ['alpha'], enabled: true })),
    crm_org_norm_rules: [{ pattern: 'east/sales', region: 'east', dept_id: 'sales', enabled: true }],
  };
});

afterAll(() => pg.close());

describe('lifecycle', () => {
  it('walks from triage to a deal and pauses and resumes on the way', async () => {
    const assigned = await assign();
    expect(assigned.status).toBe('assigned');
    const following = await step(4, assigned, 'following');
    const paused = await step(4, following, 'nurturing');
    await expect(step(4, paused, 'qualified')).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });
    const resumed = await step(4, paused, 'following');
    await expect(service.convertToDeal(await actor(4), { leadId: resumed.id, version: resumed.version, eventKey: key() }))
      .resolves.toMatchObject({ lead: { status: 'converted' } });
    expect(await audits()).toHaveLength(0);
  });

  it('requires a reason for an invalid or voided lead and records it with the audit entry', async () => {
    const lead = await assign();
    for (const status of ['invalid', 'voided']) {
      await expect(step(4, lead, status)).rejects.toMatchObject({ status: 400, code: 'REASON_REQUIRED' });
      await expect(step(9, lead, status, { reason: EXIT_REASONS[0] })).rejects.toMatchObject(denied);
    }
    await withoutAudit(async () => {
      await expect(step(4, lead, 'invalid', { reason: EXIT_REASONS[0] })).rejects.toMatchObject({ code: 'AUDIT_UNAVAILABLE' });
    });
    expect((await stored(lead.id)).status).toBe('assigned');

    const invalid = await step(4, lead, 'invalid', { reason: EXIT_REASONS[0] });
    expect(invalid).toMatchObject({ status: 'invalid', invalidReason: EXIT_REASONS[0], voidReason: null });
    await expect(step(4, invalid, 'following')).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });
    const voided = await step(4, invalid, 'voided', { reason: '录入错误' });
    expect(voided).toMatchObject({ status: 'voided', invalidReason: EXIT_REASONS[0], voidReason: '录入错误' });
    expect(await audits()).toMatchObject([
      { action: 'crm.lead.invalidate', target_id: lead.id, after_json: { status: 'invalid', reason: EXIT_REASONS[0] } },
      { action: 'crm.lead.void', target_id: lead.id, after_json: { status: 'voided', reason: '录入错误' } },
    ]);
    expect((await kinds(lead.id)).slice(-2)).toEqual(['stage', 'stage']);
    await expect(service.updateLead(await actor(4), { leadId: lead.id, version: voided.version, eventKey: key(), firstCallAdvice: '改' }))
      .rejects.toMatchObject({ code: 'STATUS_CONFLICT' });
  });

  it('hides voided leads by default, keeps invalid ones and finds both by status', async () => {
    const [open, invalid, voided] = [await assign(), await assign(), await assign()];
    await step(4, invalid, 'invalid', { reason: EXIT_REASONS[1] });
    await step(4, voided, 'voided', { reason: EXIT_REASONS[3] });
    const sales = await actor(4);
    const ids = async (query: Row = {}) => (await service.leadList(sales, query)).items.map(item => item.id).sort();
    expect(await ids()).toEqual([open.id, invalid.id].sort());
    expect(await ids({ status: 'invalid' })).toEqual([invalid.id]);
    expect(await ids({ status: 'voided' })).toEqual([voided.id]);
    await expect(service.leadAnalytics(sales, {})).resolves.toMatchObject({ total: 2, byStatus: { assigned: 1, invalid: 1 } });
    const board = await service.stageBoard(sales, {});
    expect(board.stages.some(stage => stage.status === 'voided')).toBe(false);
    expect((await service.stageBoard(sales, { status: 'voided' })).stages.find(stage => stage.status === 'voided')?.count).toBe(1);
  });
});

describe('soft delete', () => {
  it('is reserved for administrators', async () => {
    const lead = await assign();
    for (const by of [2, 3, 4, 6, 9]) {
      await expect(remove(by, lead)).rejects.toMatchObject(denied);
      await expect(service.softDeleteLeads(await actor(by), { eventKey: key(), leads: [{ leadId: lead.id, version: lead.version }] }))
        .rejects.toMatchObject(denied);
    }
    expect((await stored(lead.id)).deleted_at).toBeNull();
    expect(await audits()).toHaveLength(0);
  });

  it('keeps the row, writes the audit entry first and hides the lead everywhere', async () => {
    const lead = await assign(4, { phone: phone(1) });
    await withoutAudit(async () => {
      await expect(remove(1, lead)).rejects.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    });
    expect((await stored(lead.id)).deleted_at).toBeNull();
    await expect(remove(1, { ...lead, version: 1 })).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });

    const eventKey = key();
    await expect(remove(1, lead, eventKey)).resolves.toEqual({ replayed: false, leadId: lead.id });
    await expect(remove(1, lead, eventKey)).resolves.toEqual({ replayed: true, leadId: lead.id });
    const row = await stored(lead.id);
    expect(row).toMatchObject({ phone_normalized: phone(1), status: 'assigned' });
    expect(row.deleted_at).toEqual(clock);
    expect(String(row.deleted_by)).toBe('1');
    const [entry] = await audits();
    expect(entry).toMatchObject({ action: 'crm.lead.soft_delete', target_type: 'crm_lead', after_json: { deletedBy: '1' } });
    expect(JSON.stringify(entry)).not.toContain(phone(1));

    for (const [by, view] of [[4, 'personal'], [3, 'management'], [1, 'management']] as const) {
      await expect(service.leadList(await actor(by), { view })).resolves.toMatchObject({ total: 0, emptyReason: 'NO_DATA' });
      await expect(service.leadGet(await actor(by), { leadId: lead.id })).rejects.toMatchObject(denied);
    }
    await expect(step(4, { ...lead, version: lead.version + 1 }, 'following')).rejects.toMatchObject(denied);
    // The customer may call again. The hidden lead must neither block the number nor swallow the inquiry.
    const again = await service.createLead(await actor(5), { eventKey: key(), productLine: 'alpha', phone: phone(1) });
    expect(again).toMatchObject({ created: true });
    expect(again.lead!.id).not.toBe(lead.id);
  });

  it('deletes a batch lead by lead and reports what was refused', async () => {
    const [a, b] = [await assign(), await assign()];
    const admin = await actor(1);
    const leads = [{ leadId: a.id, version: a.version }, { leadId: b.id, version: 1 }];
    await expect(service.softDeleteLeads(admin, { eventKey: key(), leads: [leads[0], leads[0]] })).rejects.toMatchObject({ status: 400 });
    await expect(service.softDeleteLeads(admin, { eventKey: key(), leads })).resolves.toEqual({
      deleted: [a.id], failed: [{ leadId: b.id, code: 'VERSION_CONFLICT' }],
    });
    expect((await stored(b.id)).deleted_at).toBeNull();
  });

  it('upgrades a table of the previous release without touching its records', async () => {
    const lead = await create(4, { phone: phone(2) });
    const before = await stored(lead.id);
    await pg.exec('DROP INDEX uq_crm_leads_phone_normalized; ALTER TABLE crm_leads DROP COLUMN invalid_reason, ' +
      'DROP COLUMN void_reason, DROP COLUMN deleted_at, DROP COLUMN deleted_by; ' +
      'CREATE UNIQUE INDEX uq_crm_leads_phone_normalized ON crm_leads (phone_normalized)');
    for (let round = 0; round < 2; round++) for (const sql of buildLeadDdlStatements()) await pg.query(sql);
    await verifyLeadSchema(db);
    expect(await stored(lead.id)).toEqual(before);
  });
});

describe('first call deadline', () => {
  const at = (iso: string) => { clock = new Date(iso); };
  const recipients = () => notify.mock.calls.map(([message]) => message.recipientUserId);

  it('reminds the owner after 48 and the leader after 72 working hours, once each', async () => {
    const lead = await assign();
    at('2026-12-18T01:30:00Z');
    await monitor.sweep();
    expect(notify).not.toHaveBeenCalled();
    at('2026-12-18T02:00:00Z');
    await monitor.sweep();
    await monitor.sweep();
    expect(recipients()).toEqual(['4']);
    expect(notify.mock.calls[0][0]).toMatchObject({
      channel: 'feishu', eventType: 'status_change', actionUrl: '/crm/leads?leadId=' + lead.id,
    });
    // The weekend does not count.
    at('2026-12-20T06:00:00Z');
    await monitor.sweep();
    expect(recipients()).toEqual(['4']);
    at('2026-12-21T02:00:00Z');
    await monitor.sweep();
    await monitor.sweep();
    expect(recipients()).toEqual(['4', '3']);
    expect(notify.mock.calls[1][0].summary).toContain('示例科技有限公司');
    expect((await kinds(lead.id)).slice(-2)).toEqual(['sla_owner_reminder', 'sla_leader_reminder']);
    expect(await stored(lead.id)).toMatchObject({ version: lead.version, status: 'assigned' });
    expect(String((await stored(lead.id)).owner_id)).toBe('4');
  });

  it('stays silent from 21:00 to 09:00 and catches up in the morning', async () => {
    const calendar = { utcOffsetMinutes: 480 };
    const quiet = (time: string) => isQuietTime(new Date('2026-12-18T' + time + ':00+08:00'), calendar);
    expect(['20:59', '21:00', '23:30', '00:00', '08:59', '09:00'].map(quiet)).toEqual([false, true, true, true, true, false]);
    await assign();
    at('2026-12-18T14:00:00Z');
    await monitor.sweep();
    expect(notify).not.toHaveBeenCalled();
    at('2026-12-21T01:00:00Z');
    await monitor.sweep();
    expect(recipients()).toEqual(['4']);
  });

  it('clears the alarm on contact, disposition, deletion and conversion', async () => {
    const leads = [];
    for (let i = 0; i < 6; i++) leads.push(await assign());
    at('2026-12-16T03:00:00Z');
    const [called, paused, invalid, voided, deleted, noted] = leads;
    await step(4, called, 'following');
    await step(4, paused, 'nurturing');
    await step(4, invalid, 'invalid', { reason: EXIT_REASONS[2] });
    await step(4, voided, 'voided', { reason: EXIT_REASONS[3] });
    await remove(1, deleted);
    await service.updateLead(await actor(4), { leadId: noted.id, version: noted.version, eventKey: key(), requirementSummary: '首通纪要：已沟通' });
    at('2026-12-22T02:00:00Z');
    await expect(monitor.sweep()).resolves.toEqual({ owner: 0, leader: 0, failed: 0 });
    await expect(service.leadList(await actor(4), { overdue: 'true' })).resolves.toMatchObject({ total: 0 });
    await expect(service.leadGet(await actor(4), { leadId: noted.id })).resolves.toMatchObject({ lead: { overdue: false } });
  });

  it('retries a failed message, spreads a backlog and skips members without access', async () => {
    const lead = await assign();
    at('2026-12-18T02:00:00Z');
    notify.mockRejectedValueOnce(new Error('offline'));
    await expect(monitor.sweep()).resolves.toMatchObject({ owner: 0, failed: 1 });
    await expect(monitor.sweep()).resolves.toMatchObject({ owner: 1, failed: 0 });
    expect(notify.mock.calls[0][0].dedupeKey).toBe(notify.mock.calls[1][0].dedupeKey);

    // A handover starts a new period for the new owner.
    const moved = await service.leaderReassign(await actor(3), {
      leadId: lead.id, version: lead.version, eventKey: key(), ownerId: 5, reason: '负载调整',
    });
    expect(moved.lead.ownerId).toBe('5');
    await expect(monitor.sweep()).resolves.toMatchObject({ owner: 0 });
    for (let i = 0; i < 12; i++) await create(5);
    tables.crm_user_scope_ext.find(row => row.user_id === 3)!.enabled = false;
    notify.mockClear();
    at('2026-12-23T03:00:00Z');
    await expect(monitor.sweep()).resolves.toEqual({ owner: 10, leader: 0, failed: 0 });
    expect(new Set(recipients())).toEqual(new Set(['5']));
  });

  it('reads thresholds and holidays from the platform configuration and falls back to 48 and 72', async () => {
    const unregister = registerLeadSla(db);
    expect(platformConfigRegistry(db).get('crm', 'lead_sla')?.defaultValue).toEqual({ ownerHours: 48, leaderHours: 72 });
    unregister();
    const store = (namespace: string, module: string, payload: object) =>
      pg.query('INSERT INTO wb_platform_configs VALUES ($1, $2, 1, $3)', [namespace, module, JSON.stringify(payload)]);
    await assign();
    await store('platform', 'work_calendar', { utcOffsetMinutes: 480, holidays: ['2026-12-17'], workdays: [] });
    at('2026-12-18T03:00:00Z');
    await monitor.sweep();
    expect(notify).not.toHaveBeenCalled();
    await store('crm', 'lead_sla', { ownerHours: 24, leaderHours: 30 });
    await monitor.sweep();
    expect(recipients()).toEqual(['4']);
    await expect(service.leadAnalytics(await actor(4), {})).resolves.toMatchObject({
      overdue: 1, overdueRule: { workHours: 24, holidaysConfigured: true },
    });
    await pg.exec("UPDATE wb_platform_configs SET payload = '{\"ownerHours\": 0, \"leaderHours\": 1}' WHERE module = 'lead_sla'");
    await expect(service.leadAnalytics(await actor(4), {})).resolves.toMatchObject({ overdue: 0, overdueRule: { workHours: 48 } });
  });
});
