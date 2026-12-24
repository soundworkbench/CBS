import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { platformConfigRegistry, type NotificationInput } from '../../workbench-shell/src/shared/server-registry';
import type { CrmRole } from '../src/shared/roles';
import { EXIT_REASONS } from '../src/shared/lead-domain';
import { createActorReader, type CrmActor } from '../src/server/access';
import { createLeadService } from '../src/server/lead-service';
import { registerLeadChannels, registerLeadSla } from '../src/server/lead-settings';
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

  it('logs a failed message without contact data and goes on with the next lead', async () => {
    const mail = ['demo', 'example.test'].join('@');
    await assign();
    await assign();
    at('2026-12-18T02:00:00Z');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      notify.mockRejectedValueOnce(Object.assign(new Error('rejected ' + phone(7) + ' ' + mail), { code: 'CHANNEL_DOWN' }));
      await expect(monitor.sweep()).resolves.toEqual({ owner: 1, leader: 0, failed: 1 });
      expect(notify).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledTimes(1);
      const line = warn.mock.calls[0].join(' ');
      expect(line).toContain('[crm] lead reminder failed (owner, lead ');
      expect(line).toContain('Error [CHANNEL_DOWN] rejected');
      expect(line).not.toContain(phone(7));
      expect(line).not.toContain(mail);
    } finally {
      warn.mockRestore();
    }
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

  it('batch-checks reminder event keys in a single query and prevents duplicate reminders across sweeps', async () => {
    for (let i = 0; i < 5; i++) await assign();
    at('2026-12-18T02:00:00Z');
    const querySpy = vi.spyOn(db.sequelize, 'query');
    const eventKeyQueries = () => querySpy.mock.calls.map(([sql]) => String(sql)).filter(sql => sql.includes('crm_lead_events') && sql.includes('event_key'));
    try {
      await expect(monitor.sweep()).resolves.toEqual({ owner: 5, leader: 0, failed: 0 });
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = ANY($1::text[])'))).toHaveLength(1);
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = $1'))).toHaveLength(0);

      querySpy.mockClear();
      notify.mockClear();
      await expect(monitor.sweep()).resolves.toEqual({ owner: 0, leader: 0, failed: 0 });
      expect(notify).not.toHaveBeenCalled();
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = ANY($1::text[])'))).toHaveLength(1);
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = $1'))).toHaveLength(0);

      at('2026-12-21T02:00:00Z');
      querySpy.mockClear();
      notify.mockClear();
      await expect(monitor.sweep()).resolves.toEqual({ owner: 0, leader: 5, failed: 0 });
      expect(recipients()).toEqual(['3', '3', '3', '3', '3']);
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = ANY($1::text[])'))).toHaveLength(1);
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = $1'))).toHaveLength(0);

      querySpy.mockClear();
      notify.mockClear();
      await expect(monitor.sweep()).resolves.toEqual({ owner: 0, leader: 0, failed: 0 });
      expect(notify).not.toHaveBeenCalled();
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = ANY($1::text[])'))).toHaveLength(1);
      expect(eventKeyQueries().filter(sql => sql.includes('event_key = $1'))).toHaveLength(0);
    } finally {
      querySpy.mockRestore();
    }
  });
});

describe('lead channel catalog and media prefill', () => {
  const active = { code: 'expo_desk', label: '展台咨询', enabled: true, sortOrder: 1 };
  const retired = { code: 'old_booth', label: '往届展台', enabled: false, sortOrder: 2 };
  const group = { groupCode: 'offline_event', groupLabel: '线下会展', enabled: true, sortOrder: 1, items: [retired, active] };
  const groups = [{ ...group, enabled: false, groupCode: 'past', groupLabel: '旧渠道', sortOrder: 2,
    items: [{ ...active, code: 'old_group_item' }] }, group];
  const configure = (namespace: string, name: string, payload: unknown) =>
    pg.query('INSERT INTO wb_platform_configs VALUES ($1, $2, 1, $3)', [namespace, name, JSON.stringify(payload)]);
  const mediaEnv = {
    CBS_AI_GATEWAY_BASE_URL: 'https://gateway.example.invalid/v1/', CBS_AI_GATEWAY_API_KEY: 'test-only',
    CBS_AI_ASR_MODEL: 'test-asr', CBS_AI_VISION_MODEL: 'test-vision',
  };
  const image = { mediaKind: 'image', mimeType: 'image/png', dataBase64: 'YWJj' };

  it('registers strict organization-neutral settings and removes them on disable', () => {
    const unregister = registerLeadChannels(db);
    const registry = platformConfigRegistry(db);
    try {
      const def = registry.get('crm', 'lead_channels')!;
      expect(def.title).toBe('线索获知渠道');
      expect(def.editableRoles).toEqual(['root', 'admin', 'crm_admin', 'crm_marketing']);
      expect(def.readRoles).toContain('crm_viewer');
      expect((def.defaultValue as { groups: unknown[] }).groups).toHaveLength(9);
      expect(def.validate({ groups })).toBe(true);
      for (const bad of [
        { groups, extra: true }, { groups: [group, { ...group, items: [{ ...active, code: 'unique' }] }] },
        { groups: [group, { ...group, groupCode: 'second' }] },
        ...[{ code: 'x'.repeat(61) }, { label: phone(20) }, { label: 'a@b' }, { enabled: 1 }, { sortOrder: 1.5 },
          { extra: true }].map(change => ({ groups: [{ ...group, items: [{ ...active, ...change }] }] })),
      ]) expect(def.validate(bad)).toBe(false);
    } finally {
      unregister();
    }
    expect(registry.get('crm', 'lead_channels')).toBeUndefined();
  });

  it('keeps disabled labels and filters while new, edited and inferred values use enabled children', async () => {
    const member = await actor(4);
    await configure('crm', 'lead_channels', { groups });
    const { leadChannels } = await service.metadata(member);
    expect(leadChannels.groups[0].items).toEqual([active, retired]);
    expect(leadChannels.labelByCode).toMatchObject({ old_booth: '往届展台', old_group_item: '展台咨询' });
    expect(await service.suggestLead(member, { requirementSummary: '展会咨询' })).toMatchObject({ source: active.code });
    for (const source of [retired.code, 'old_group_item']) {
      await expect(create(4, { source })).rejects.toMatchObject({ status: 400 });
    }
    const lead = await create(4, { source: active.code });
    await expect(service.updateLead(member, { leadId: lead.id, eventKey: key(), version: 1, source: retired.code }))
      .rejects.toMatchObject({ status: 400 });
    await pg.query('UPDATE wb_platform_configs SET payload = $1', [JSON.stringify({ groups: [{ ...group,
      items: [{ ...active, enabled: false }, { ...retired, enabled: true }] }] })]);
    expect(await service.leadList(member, { source: active.code })).toMatchObject({ total: 1 });
    expect(await service.updateLead(member, { leadId: lead.id, eventKey: key(), version: 1, source: retired.code }))
      .toMatchObject({ lead: { version: 2, source: retired.code }, detail: { changes: { source: { from: active.code, to: retired.code } } } });
  });

  it('keeps 10 referral source points on create, update and rescore for configured referral codes only', async () => {
    const member = await actor(4);
    await configure('crm', 'lead_channels', {
      groups: [
        {
          groupCode: 'referral', groupLabel: '老客转介', enabled: true, sortOrder: 1,
          items: [
            { code: 'customer_referral', label: '客户介绍', enabled: true, sortOrder: 1 },
            { code: 'partner_referral', label: '合作伙伴推荐', enabled: true, sortOrder: 2 },
            { code: 'vip_intro', label: '老客直推', enabled: true, sortOrder: 3 },
          ],
        },
        {
          groupCode: 'online_inquiry', groupLabel: '线上获客', enabled: true, sortOrder: 2,
          items: [
            { code: 'baidu', label: '搜索引擎', enabled: true, sortOrder: 1 },
            { code: 'doubao', label: '智能检索', enabled: true, sortOrder: 2 },
            { code: 'website_direct', label: '官网直连', enabled: true, sortOrder: 3 },
          ],
        },
      ],
    });
    const sourceFactor = (factors: Array<{ key: string; points: number }>) =>
      factors.find(item => item.key === 'source')?.points;

    const referralLead = await create(4, { company: '示例转介公司', phone: phone(41), source: 'customer_referral', intent: 'high' });
    expect(sourceFactor(referralLead.factors)).toBe(10);
    const rescored = await service.scoreLead(member, { leadId: referralLead.id, eventKey: key() });
    expect(sourceFactor(rescored.lead.factors)).toBe(10);

    const customReferral = await service.updateLead(member, {
      leadId: referralLead.id, eventKey: key(), version: rescored.lead.version, source: 'vip_intro',
    });
    expect(sourceFactor(customReferral.lead.factors)).toBe(10);

    for (const [idx, code] of (['baidu', 'doubao', 'website_direct'] as const).entries()) {
      const regular = await create(4, { company: '示例常规公司' + idx, phone: phone(42 + idx), source: code, intent: 'high' });
      expect(sourceFactor(regular.factors)).toBe(0);
    }
  });

  it('limits image prompts to active codes and masks matches owned by others without creating leads', async () => {
    await configure('crm', 'lead_channels', { groups });
    await configure('platform', 'product_lines', { items: ['alpha', 'beta', 'gamma'].map((code, order) =>
      ({ code, order, enabled: code !== 'beta', label: code })) });
    await create(5, { phone: phone(23), company: '不可见主体' });
    const gateway = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ choices: [{ message: {
      content: JSON.stringify({ companyName: '示例公司', phone: '+86 ' + phone(23), requirementText: '采购设备',
        productLine: 'gamma', channelCode: 'old_booth', confidence: 0.8, warnings: [] }),
    } }] }));
    try {
      const member = { ...await actor(4), productLines: ['alpha', 'beta'] };
      const result = await createLeadService(db, read, { mediaEnv }).prefillLeadFromMedia(member, image);
      const [url, init] = gateway.mock.calls[0];
      expect(url).toBe(mediaEnv.CBS_AI_GATEWAY_BASE_URL + 'chat/completions');
      const body = JSON.parse(String(init?.body));
      const [prompt, part] = body.messages[0].content;
      expect(prompt.text).toContain('expo_desk');
      expect(prompt.text).toContain('alpha');
      expect(prompt.text).not.toMatch(/old_booth|old_group_item|gamma|beta/);
      expect(part.image_url.url).toBe('data:image/png;base64,YWJj');
      expect(result).toMatchObject({ ok: true, phone: phone(23), productLine: '', channelCode: '',
        dedup: { duplicate: true, sources: expect.arrayContaining([expect.objectContaining({ masked: true, reference: null })]) } });
      expect(JSON.stringify(result)).not.toMatch(/不可见主体|test-only|test-vision|gateway/);
      expect(await rows('SELECT id FROM crm_leads')).toHaveLength(1);
    } finally {
      gateway.mockRestore();
    }
  });

  it('transcribes multipart audio, extracts fields and redacts numbers from notes', async () => {
    const gateway = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
      text: '示例科技有限公司，联系人：林工，电话' + phone(13) + '，展会采购设备',
    }));
    try {
      const result = await createLeadService(db, read, { mediaEnv }).prefillLeadFromMedia(await actor(4),
        { ...image, mediaKind: 'audio', mimeType: 'audio/webm' });
      const [url, init] = gateway.mock.calls[0];
      expect(url).toBe(mediaEnv.CBS_AI_GATEWAY_BASE_URL + 'audio/transcriptions');
      const form = init?.body as FormData;
      expect(form.get('model')).toBe(mediaEnv.CBS_AI_ASR_MODEL);
      expect(await (form.get('file') as Blob).text()).toBe('abc');
      expect(result).toMatchObject({ ok: true, phone: phone(13), companyName: '示例科技有限公司',
        contactName: '林工', productLine: 'alpha', channelCode: 'offline_event_general', dedup: { duplicate: false } });
      expect(result.ok && result.requirementText).not.toContain(phone(13));
    } finally {
      gateway.mockRestore();
    }
  });

  it('refuses non-editors and malformed or oversized media before recognition', async () => {
    const member = await actor(4);
    const api = createLeadService(db, read, { mediaEnv: {} });
    for (const user of [await actor(9), { ...member, impersonating: true }, { ...member, roles: ['crm_product_lead' as const] }]) {
      await expect(api.prefillLeadFromMedia(user, image)).rejects.toMatchObject(denied);
    }
    for (const patch of [{ extra: true }, { hintText: 2 }, { fileName: {} }, { dataBase64: 'YQ!=' }, { dataBase64: '' },
      { mediaKind: 'audio' }, { mimeType: 'image/gif' }, { mediaKind: 'video' },
      { dataBase64: 'A'.repeat(8 * 1024 ** 2 + 4) },
      { mediaKind: 'audio', mimeType: 'audio/mp4', dataBase64: 'A'.repeat(8 * 1024 ** 2 + 4) }]) {
      await expect(api.prefillLeadFromMedia(member, { ...image, ...patch })).rejects.toMatchObject({ status: 400 });
    }
    await expect(api.prefillLeadFromMedia(member, image)).resolves.toMatchObject({
      ok: false, degraded: true, code: 'AI_GATEWAY_NOT_CONFIGURED', message: expect.stringContaining('手动填写'),
    });
  });

  it('degrades on upstream errors, malformed content and a stalled response without echoing errors', async () => {
    const member = await actor(4);
    const api = createLeadService(db, read, { mediaEnv: { ...mediaEnv, CBS_AI_TIMEOUT_MS: '15' } });
    const gateway = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('private detail'))
      .mockResolvedValueOnce(new Response('private detail', { status: 502 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'invalid' } }] }))
      .mockImplementationOnce(() => new Promise(() => {}));
    try {
      for (const code of ['AI_PARSE_FAILED', 'AI_PARSE_FAILED', 'AI_PARSE_FAILED', 'AI_TIMEOUT']) {
        const result = await api.prefillLeadFromMedia(member, image);
        expect(result).toMatchObject({ ok: false, degraded: true, code, message: expect.stringContaining('手动补充') });
        expect(JSON.stringify(result)).not.toContain('private detail');
      }
      expect(gateway.mock.calls[3][1]?.signal?.aborted).toBe(true);
    } finally {
      gateway.mockRestore();
    }
  });
});
