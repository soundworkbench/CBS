import { PGlite } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CrmRole } from '../src/shared/roles';
import { channelCatalog, defaultChannels } from '../src/shared/lead-channels';
import { addWorkdays, hasContactData, isReferralSource, normalizePhone, scoreLead, workingHoursBetween } from '../src/shared/lead-domain';
import { createActorReader, type CrmActor } from '../src/server/access';
import { guardResources, leadActions } from '../src/server/actions';
import { suggestChannel } from '../src/server/lead-advice';
import { createLeadService, type LeadDependencies } from '../src/server/lead-service';
import { Binds, scopeFilter } from '../src/server/lead-store';
import { buildLeadDdlStatements, ensureCrmSchema, LEAD_COLLECTIONS, verifyLeadSchema } from '../src/server/schema';

type Row = Record<string, unknown>;
interface LeadRow extends Row { id: string; company: string; owner_id: string; status: string; version: number }

const phone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');
const members: [id: number, roles: CrmRole[], region: string, department: string, team: string, lines: string[]][] = [
  [1, ['crm_admin'], 'east', 'sales', 'HQ', ['alpha', 'beta']],
  [2, ['crm_marketing'], 'east', 'market', 'M', ['alpha', 'beta']],
  [3, ['crm_team_lead'], 'east', 'sales', 'A', ['alpha']],
  [4, ['crm_sales'], 'east', 'sales', 'A', ['alpha']],
  [5, ['crm_sales'], 'east', 'sales', 'A', ['alpha', 'beta']],
  [6, ['crm_team_lead'], 'east', 'sales', 'B', ['alpha']],
  [7, ['crm_sales'], 'east', 'sales', 'B', ['alpha']],
  [8, ['crm_sales'], 'west', 'field', 'W', ['alpha']],
  [9, ['crm_viewer'], 'east', 'sales', 'A', ['alpha']],
  [10, ['crm_admin', 'crm_sales'], 'east', 'sales', 'A', ['alpha']],
  [11, ['crm_dept_head', 'crm_sales'], 'east', 'sales', 'B', ['alpha']],
  [12, ['crm_marketing', 'crm_team_lead'], 'east', 'sales', 'C', ['beta']],
];

const pg = new PGlite();
let tables: Record<string, Row[]>;
let clock: Date;
let sequence = 0;
const statements: string[] = [];
const key = () => 'event-' + ++sequence;

function matches(row: Row, filter: Row) {
  return Object.entries(filter).every(([name, value]) => {
    const listed = (value as { $in?: unknown[] } | null)?.$in;
    return listed ? listed.map(String).includes(String(row[name])) : String(row[name]) === String(value);
  });
}

const db = {
  getRepository: (name: string) => ({
    find: async ({ filter }: { filter: Row }) => tables[name].filter(row => matches(row, filter)),
    findOne: async ({ filter }: { filter: Row }) => tables[name].find(row => matches(row, filter)),
    create: async ({ values }: { values: Row }) => tables[name].push(values),
  }),
  sequelize: {
    transaction: (run: (tx: object) => Promise<unknown>) => pg.transaction(tx => run(tx)),
    query: async (sql: string, options: { bind?: unknown[]; transaction?: object }) => {
      statements.push(sql);
      const target = (options.transaction ?? pg) as PGlite;
      const result = await target.query(sql, options.bind);
      return [result.rows, result];
    },
  },
} as unknown as Database;

const read = createActorReader(db, async userId => ({
  userId, channel: 'feishu', externalId: 'synthetic', externalIdType: 'open_id', source: 'users',
}));
const actor = (id: number): Promise<CrmActor> => read(id);
const build = (deps: LeadDependencies = {}) => createLeadService(db, read, { now: () => clock, ...deps });
const service = build();
const rows = async (sql: string) => (await pg.query<LeadRow>(sql)).rows;
const lead = async (id: string) => (await rows('SELECT * FROM crm_leads WHERE id = ' + id))[0];
const events = (id: string) => rows('SELECT * FROM crm_lead_events WHERE lead_id = ' + id + ' ORDER BY id');
const later = (hours: number) => { clock = new Date(clock.getTime() + hours * 3_600_000); };
const denied = { status: 403 };

async function create(by: number, input: Row = {}) {
  const result = await service.createLead(await actor(by), {
    eventKey: key(), productLine: 'alpha', company: '示例科技有限公司', ...input,
  });
  return result.lead!;
}

async function dispatch(ownerId: number, input: Row = {}) {
  const created = await create(2, input);
  const leaderId = ownerId === 7 ? 6 : 3;
  const confirmed = await service.marketConfirm(await actor(2), { leadId: created.id, version: 1, eventKey: key(), leaderId });
  const assigned = await service.leaderReassign(await actor(leaderId), {
    leadId: created.id, version: confirmed.lead.version, eventKey: key(), ownerId, reason: '按团队分派',
  });
  return assigned.lead;
}

beforeAll(async () => {
  tables = { roles: [] };
  await ensureCrmSchema(db);
}, 30_000);

beforeEach(async () => {
  clock = new Date('2026-12-16T02:00:00.000Z');
  await pg.exec('TRUNCATE crm_leads, crm_lead_events, crm_routing_rules RESTART IDENTITY');
  tables = {
    users: members.map(([id]) => ({ id })),
    rolesUsers: members.flatMap(([userId, roles]) => roles.map(roleName => ({ userId, roleName }))),
    crm_user_scope_ext: members.map(([user_id, , region, department, team_id, product_lines]) =>
      ({ user_id, region, org_path: region + '/' + department, team_id, product_lines, enabled: true })),
    crm_org_norm_rules: [['east', 'sales'], ['east', 'market'], ['west', 'field']].map(([region, dept_id]) =>
      ({ pattern: region + '/' + dept_id, region, dept_id, enabled: true })),
  };
});

afterAll(() => pg.close());

describe('schema', () => {
  it('creates the named keys once, renames a synced key and detects a drifted index', async () => {
    const names = ['uq_crm_leads_lead_code', 'uq_crm_leads_phone_normalized', 'idx_crm_leads_scope_status',
      'uq_crm_lead_events_event_key', 'uq_crm_lead_events_recording', 'uq_crm_lead_events_conversion',
      'idx_crm_lead_events_timeline', 'uq_crm_wp_event_draft'];
    expect(LEAD_COLLECTIONS.flatMap(table => table.indexes.map(index => index.name))).toEqual(names);
    expect(names.every(name => Buffer.byteLength(name) <= 29 && name === name.toLowerCase())).toBe(true);
    const actual = await rows("SELECT indexname FROM pg_indexes WHERE tablename IN ('crm_leads', 'crm_lead_events')");
    expect(actual.map(row => row.indexname).sort()).toEqual([...names, 'pk_crm_leads', 'pk_crm_lead_events'].sort());

    await pg.exec('ALTER TABLE crm_leads RENAME CONSTRAINT pk_crm_leads TO crm_leads_pkey');
    await expect(verifyLeadSchema(db)).rejects.toThrow('pk_crm_leads');
    for (const sql of buildLeadDdlStatements()) await pg.query(sql);
    await expect(verifyLeadSchema(db)).resolves.toBeUndefined();

    await pg.exec('DROP INDEX uq_crm_lead_events_conversion;' +
      'CREATE UNIQUE INDEX uq_crm_lead_events_conversion ON crm_lead_events (lead_id)');
    await expect(verifyLeadSchema(db)).rejects.toThrow('uq_crm_lead_events_conversion');
    await pg.exec('DROP INDEX uq_crm_lead_events_conversion');
    for (const sql of buildLeadDdlStatements()) await pg.query(sql);
    await verifyLeadSchema(db);
  });

  it('never runs DDL in a business write', async () => {
    statements.length = 0;
    await create(4, { phone: phone(1) });
    expect(statements.some(sql => sql.includes('ON CONFLICT DO NOTHING'))).toBe(true);
    expect(statements.filter(sql => /^\s*(?:CREATE|ALTER|DROP|DO)\b/i.test(sql))).toEqual([]);
  });
});

describe('intake', () => {
  it('extracts a recording into a draft and leaves uncertain fields for confirmation', async () => {
    const input = {
      eventKey: key(), recordingId: 'rec-0001', productLine: 'alpha',
      transcript: '我是华东示例科技有限公司的，想采购设备，明天联系，电话' + phone(1),
    };
    const result = await service.asrExtract(await actor(4), input);
    expect(result).toMatchObject({ created: true, lead: { company: '华东示例科技有限公司', phone: phone(1), intent: 'high' } });
    expect(result.lead!.needsConfirmation.sort()).toEqual(['company', 'nextFollowAt']);
    const [event] = await events(result.lead!.id);
    expect(event).toMatchObject({ kind: 'asr_extract', recording_id: 'rec-0001' });
    expect(hasContactData(event.payload)).toBe(false);
    await expect(service.asrExtract(await actor(4), input)).resolves.toMatchObject({ created: false, replayed: true });
    await expect(service.asrExtract(await actor(4), { ...input, eventKey: key() }))
      .rejects.toMatchObject({ status: 409, code: 'RECORDING_ALREADY_USED' });
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(1);
  });

  it('collects text, image and voice parts in one draft in their stated order', async () => {
    const result = await service.multimodalCapture(await actor(4), {
      eventKey: key(), productLine: 'alpha', parts: [
        { seq: 2, type: 'voice', text: '电话' + phone(2) },
        { seq: 1, type: 'text', text: '咨询方案' },
        { seq: 3, type: 'image', reference: 'image-0001' },
      ],
    });
    expect(result.lead).toMatchObject({ phone: phone(2), intent: 'medium', status: 'pending_triage' });
    expect(result.lead!.needsConfirmation).toContain('unrecognizedMedia');
    const [event] = await events(result.lead!.id);
    expect((event.payload as { fragments: Row[] }).fragments.map(part => part.seq)).toEqual([1, 2, 3]);
  });

  it('stores NULL for an unusable phone and creates a new lead for another phone of the same company', async () => {
    const first = await create(4, { phone: '12345' });
    const second = await create(4, { phone: '021-12345678' });
    const third = await create(4, { phone: phone(3) });
    const fourth = await create(4, { phone: phone(4) });
    expect([first.phone, second.phone]).toEqual([null, null]);
    expect(new Set([first.id, second.id, third.id, fourth.id]).size).toBe(4);
    expect(normalizePhone('+86 ' + phone(3))).toBe(phone(3));
    expect(normalizePhone('1390' + '0'.repeat(7))).toBeUndefined();
  });

  it('rejects client supplied organization fields and contact data in ordinary text', async () => {
    const sales = await actor(4);
    for (const field of ['department', 'team', 'leader_id', 'owner_id', 'leaderId', 'status', 'score']) {
      await expect(service.createLead(sales, { eventKey: key(), productLine: 'alpha', company: '示例公司', [field]: '1' }))
        .rejects.toMatchObject({ status: 400, code: 'INVALID_ARGUMENTS' });
    }
    await expect(create(4, { company: '示例公司 ' + phone(5) })).rejects.toMatchObject({ code: 'CONTACT_DATA_FORBIDDEN' });
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(0);
  });

  it('applies the same create scope to every entry point', async () => {
    const calls = async (id: number, extra: Row) => {
      const member = await actor(id);
      const base = { eventKey: key(), productLine: 'alpha', phone: phone(6), ...extra };
      return [
        () => service.createLead(member, base),
        () => service.asrExtract(member, { ...base, transcript: '咨询' }),
        () => service.multimodalCapture(member, { ...base, parts: [{ text: '咨询' }] }),
        () => service.callbackMerge(member, base),
      ];
    };
    const cases: [number, Row][] = [
      [4, { productLine: 'beta' }], [4, { region: 'west' }], [9, {}], // line, region, read-only member
      [4, { ownerId: 7 }], [3, { ownerId: 7 }], [2, { ownerId: 8 }], [1, { ownerId: 4, productLine: 'beta' }],
    ];
    for (const [id, extra] of cases) for (const call of await calls(id, extra)) await expect(call()).rejects.toMatchObject(denied);
    tables.crm_user_scope_ext.find(row => row.user_id === 4)!.enabled = false;
    for (const call of await calls(3, { ownerId: 4 })) await expect(call()).rejects.toMatchObject(denied);
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(0);
  });

  it('derives the owner scope on the server', async () => {
    expect(await create(4)).toMatchObject({ ownerId: '4', department: 'sales', team: 'A', region: 'east', leaderId: null });
    expect(await create(2, { ownerId: 7 })).toMatchObject({ ownerId: '7', department: 'sales', team: 'B', createdBy: '2' });
    expect(await create(1, { ownerId: 8, region: 'west' })).toMatchObject({ ownerId: '8', department: 'field', region: 'west' });
    await expect(create(1, { region: 'west' })).rejects.toMatchObject({ code: 'OWNER_REQUIRED' });
  });
});

describe('callbacks', () => {
  it('merges a recent callback and keeps the segment order', async () => {
    const created = await create(4, { phone: phone(10) });
    later(2);
    const input = {
      eventKey: key(), productLine: 'alpha', phone: phone(10), intent: 'high',
      segments: [{ seq: 2, text: '第二段' }, { seq: 1, text: '第一段' }],
    };
    const result = await service.callbackMerge(await actor(4), input);
    expect(result).toMatchObject({ merged: true, reviewRequired: false, lead: { id: created.id, intent: 'high', version: 2 } });
    const stored = (await events(created.id))[1];
    expect((stored.payload as { fragments: Row[] }).fragments.map(part => part.text)).toEqual(['第一段', '第二段']);
    await expect(service.callbackMerge(await actor(4), input)).resolves.toMatchObject({ merged: true, replayed: true });
    expect(await events(created.id)).toHaveLength(2);
  });

  it('persists a callback after 24 hours for review without touching the lead', async () => {
    const created = await create(4, { phone: phone(11) });
    const before = await lead(created.id);
    later(24.1);
    const input = { eventKey: key(), productLine: 'alpha', phone: phone(11), company: '另一家示例公司' };
    const sales = await actor(4);
    await expect(service.callbackMerge(sales, input)).resolves.toMatchObject({
      created: false, merged: false, reviewRequired: true, eventPersisted: true, masked: false, lead: { id: created.id },
    });
    await expect(service.callbackMerge(sales, input)).resolves.toMatchObject({ reviewRequired: true, eventPersisted: true, replayed: true });
    await service.callbackMerge(sales, { ...input, eventKey: key() });
    expect(await lead(created.id)).toEqual(before);
    const stored = await events(created.id);
    expect(stored.map(event => event.kind)).toEqual(['create', 'callback_review_required', 'callback_review_required']);
    expect(stored[1].event_key).toBe(input.eventKey);
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(1);
    const list = await service.leadList(sales, {});
    expect(list.items[0].reviewCount).toBe(2);
  });

  it('masks a lead outside the visible scope but still persists the callback', async () => {
    const created = await create(4, { phone: phone(12) });
    const before = await lead(created.id);
    for (const hours of [1, 30]) {
      later(hours);
      const input = { eventKey: key(), productLine: 'alpha', phone: phone(12) };
      for (const replayed of [false, true]) {
        const result = await service.callbackMerge(await actor(8), input);
        expect(result).toEqual({
          created: false, merged: false, reviewRequired: true, eventPersisted: true, replayed, masked: true, lead: null,
        });
      }
    }
    expect(await lead(created.id)).toEqual(before);
    expect((await events(created.id)).map(event => event.actor_id).map(String)).toEqual(['4', '8', '8']);
  });

  it('keeps the event when another entry point meets a known phone', async () => {
    const created = await create(4, { phone: phone(13) });
    const result = await service.createLead(await actor(7), { eventKey: key(), productLine: 'alpha', phone: phone(13) });
    expect(result).toMatchObject({ created: false, eventPersisted: true, reviewRequired: true, masked: true, lead: null });
    expect((await events(created.id))[1].kind).toBe('duplicate_review_required');
  });

  it('allows a callback reassignment only inside the leader scope', async () => {
    const assigned = await dispatch(4, { phone: phone(14) });
    const call = async (by: number, ownerId: number, extra: Row = {}) => service.callbackMerge(await actor(by), {
      eventKey: key(), productLine: 'alpha', phone: phone(14), ownerId, ...extra,
    });
    await expect(call(4, 5)).rejects.toMatchObject(denied);
    await expect(call(3, 7)).rejects.toMatchObject(denied);
    await expect(call(6, 7)).rejects.toMatchObject(denied);
    await expect(call(1, 8, { region: 'west' })).rejects.toMatchObject(denied);
    await expect(call(2, 5, { productLine: 'beta' })).rejects.toMatchObject(denied);
    expect(String((await lead(assigned.id)).owner_id)).toBe('4');
    await expect(call(3, 5)).resolves.toMatchObject({ merged: true, lead: { ownerId: '5', team: 'A', leaderId: '3' } });
  });

  it('recovers from concurrent requests with the same phone', async () => {
    const results = await Promise.all([4, 5].map(async id => service.createLead(await actor(id), {
      eventKey: key(), productLine: 'alpha', phone: phone(15),
    })));
    expect(results.filter(result => result.created)).toHaveLength(1);
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(1);
    expect(await rows('SELECT id FROM crm_lead_events')).toHaveLength(2);
  });
});

describe('event keys', () => {
  it('never replays an event across leads, requests or members', async () => {
    const first = await create(4);
    const second = await create(4);
    const eventKey = key();
    const sales = await actor(4);
    await service.scoreLead(sales, { leadId: first.id, eventKey });
    await expect(service.scoreLead(sales, { leadId: first.id, eventKey })).resolves.toMatchObject({ replayed: true });
    await expect(service.scoreLead(sales, { leadId: second.id, eventKey }))
      .rejects.toMatchObject({ status: 409, code: 'EVENT_KEY_CONFLICT' });
    await expect(service.scoreLead(await actor(7), { leadId: first.id, eventKey })).rejects.toMatchObject(denied);

    const input = { eventKey: key(), productLine: 'alpha', phone: phone(20) };
    await service.createLead(sales, input);
    await expect(service.createLead(await actor(7), input)).rejects.toMatchObject(denied);
    await expect(service.createLead(sales, { ...input, phone: phone(21) })).rejects.toMatchObject({ code: 'EVENT_KEY_CONFLICT' });
  });
});

describe('verification, dedup and scoring', () => {
  it('answers 503 without a registry and changes nothing', async () => {
    const created = await create(4);
    const before = await lead(created.id);
    const sales = await actor(4);
    await expect(service.registryVerify(sales, { leadId: created.id, eventKey: key() }))
      .rejects.toMatchObject({ status: 503, code: 'REGISTRY_NOT_CONFIGURED' });
    expect(await lead(created.id)).toEqual(before);
    expect(await events(created.id)).toHaveLength(1);
    const placeholder = await create(4, { company: '待确认' });
    await expect(service.registryVerify(sales, { leadId: placeholder.id, eventKey: key() })).resolves.toMatchObject({ skipped: true });
  });

  it('stores a registry result and rechecks access after the lookup', async () => {
    const created = await create(4);
    const verify = build({ registryLookup: async name => ({ name, active: true }) });
    await expect(verify.registryVerify(await actor(4), { leadId: created.id, eventKey: key() }))
      .resolves.toMatchObject({ lead: { registryStatus: 'verified', score: created.score + 20 } });

    const other = await create(4);
    const revoked = build({
      registryLookup: async name => {
        await pg.exec('UPDATE crm_leads SET owner_id = 7 WHERE id = ' + other.id);
        return { name, active: true };
      },
    });
    await expect(revoked.registryVerify(await actor(4), { leadId: other.id, eventKey: key() })).rejects.toMatchObject(denied);
    expect((await lead(other.id)).registry_status).toBe('unverified');
    const failing = build({ registryLookup: async () => { throw new Error('offline'); } });
    await expect(failing.registryVerify(await actor(7), { leadId: other.id, eventKey: key() }))
      .rejects.toMatchObject({ status: 503, code: 'REGISTRY_UNAVAILABLE' });
  });

  it('checks four sources by phone only and masks matches outside the scope', async () => {
    const created = await create(4, { phone: phone(30) });
    const record = { ownerId: '7', department: 'sales', team: 'B', region: 'east', productLine: 'alpha' };
    const dedup = build({ dedupSources: { accounts: async () => ({ scope: record, reference: 'ACC-1' }), pool: async () => null } });
    const own = await dedup.dedupCheck(await actor(4), { phone: phone(30) });
    expect(own).toMatchObject({ checked: true, duplicate: true, complete: false });
    expect(own.sources).toMatchObject([
      { source: 'leads', matched: true, masked: false, reference: { id: created.id } },
      { source: 'accounts', matched: true, masked: true, reference: null },
      { source: 'pool', matched: false }, { source: 'upstream', status: 'unavailable', matched: null },
    ]);
    const outside = await dedup.dedupCheck(await actor(8), { phone: phone(30) });
    expect(outside.sources[0]).toEqual({ source: 'leads', status: 'checked', matched: true, masked: true, reference: null });
    expect(JSON.stringify(outside)).not.toContain('示例科技');
    await expect(dedup.dedupCheck(await actor(4), { phone: '12345' })).resolves.toMatchObject({ checked: false, duplicate: false });
  });

  it('explains every point of the score', () => {
    const best = { company: '示例公司', phone: phone(1), source: '客户介绍', intent: 'high', nextFollowAt: 'x', registryStatus: 'verified' };
    const grade = (change: Partial<Omit<typeof best, 'phone'>> & { phone?: null }) => scoreLead({ ...best, ...change }).grade;
    expect(scoreLead(best)).toMatchObject({ score: 100, grade: 'S' });
    expect(grade({ registryStatus: 'unverified' })).toBe('A');
    expect(grade({ registryStatus: 'unverified', intent: 'low' })).toBe('B');
    expect(grade({ registryStatus: 'mismatch', intent: 'low', phone: null })).toBe('C');
    const { score, factors } = scoreLead({ ...best, intent: 'medium' });
    expect(factors.reduce((sum, item) => sum + item.points, 0)).toBe(score);
    expect(factors.reduce((sum, item) => sum + item.weight, 0)).toBe(100);
    expect(factors.every(item => item.reason)).toBe(true);
  });

  it('awards 10 source points for legacy and configured referral channels and 0 for non-referral channels', () => {
    const base = { company: '示例公司', phone: phone(2), intent: 'high', nextFollowAt: 'x', registryStatus: 'verified' };
    const configured = channelCatalog([
      {
        groupCode: 'referral', groupLabel: '老客转介', enabled: true, sortOrder: 1,
        items: [
          { code: 'customer_referral', label: '客户介绍', enabled: true, sortOrder: 1 },
          { code: 'partner_referral', label: '生态推荐', enabled: true, sortOrder: 2 },
          { code: 'vip_intro', label: '老客直推', enabled: true, sortOrder: 3 },
        ],
      },
      {
        groupCode: 'search_engine', groupLabel: '搜索引擎', enabled: true, sortOrder: 2,
        items: [
          { code: 'baidu', label: '搜索投放', enabled: true, sortOrder: 1 },
          { code: 'doubao', label: '智能问答', enabled: true, sortOrder: 2 },
          { code: 'website_direct', label: '官网直连', enabled: true, sortOrder: 3 },
        ],
      },
    ]);
    const sourcePoints = (source: string, channels = configured) =>
      scoreLead({ ...base, source }, channels).factors.find(item => item.key === 'source')?.points;

    for (const referral of ['客户介绍', '老客转介', 'customer_referral', 'partner_referral', 'employee_referral', 'referral', 'vip_intro']) {
      expect(isReferralSource(referral, configured)).toBe(true);
      expect(sourcePoints(referral, configured)).toBe(10);
    }
    expect(scoreLead({ ...base, source: 'customer_referral' }).score).toBe(100);
    expect(scoreLead({ ...base, source: 'partner_referral' }).score).toBe(100);
    expect(isReferralSource('vip_intro')).toBe(false);

    for (const regular of ['baidu', 'doubao', 'website_direct', 'outbound_general', '展会']) {
      expect(isReferralSource(regular, configured)).toBe(false);
      expect(sourcePoints(regular, configured)).toBe(0);
      expect(scoreLead({ ...base, source: regular }, configured).score).toBe(90);
    }
  });
});

const rule = (priority: number, conditions: Row, target: Row, type = 'lead_owner') => pg.query(
  'INSERT INTO crm_routing_rules (code, type, priority, conditions, target, enabled, version) VALUES ($1, $2, $3, $4, $5, TRUE, 1)',
  ['rule-' + priority, type, priority, JSON.stringify(conditions), JSON.stringify(target)]);

describe('dispatch', () => {
  const route = async (by: number, target: { id: string; version: number }) =>
    service.routeLead(await actor(by), { leadId: target.id, version: target.version, eventKey: key() });

  it('prefers the terminal customer, then the caller, then the routing matrix', async () => {
    await pg.exec("UPDATE crm_leads SET status = 'converted' WHERE id IN (" +
      (await create(4, { company: '终端示例公司' })).id + ',' + (await create(7, { company: '来电示例公司' })).id + ')');
    await rule(2, { region: 'east', unknown: 'x' }, { ownerId: 7 });
    await rule(3, { region: 'east', productLine: ['alpha'] }, { ownerId: 5 });
    const both = await create(2, { company: '来电示例公司', terminalCompany: '终端示例公司' });
    await expect(route(2, both)).resolves.toMatchObject({ lead: { ownerId: '4', leaderId: '3' }, detail: { basis: 'terminal_customer' } });
    const caller = await create(2, { company: '来电示例公司', terminalCompany: '新终端公司' });
    await expect(route(2, caller)).resolves.toMatchObject({ lead: { ownerId: '7', team: 'B' }, detail: { basis: 'caller_customer' } });
    const fresh = await create(2, { company: '全新示例公司', proxyPurchase: true, designatedBrand: '示例品牌', source: '展会' });
    expect(fresh.source).toBe('客户介绍');
    await expect(route(2, fresh)).resolves.toMatchObject({
      lead: { ownerId: '5', source: '客户介绍', status: 'pending_triage' }, detail: { basis: 'routing_rule', rule: 'rule-3', fromOwnerId: '2' },
    });
  });

  it('refuses routing by sales, after assignment and into another team', async () => {
    await rule(1, { region: 'east' }, { ownerId: 7 });
    const own = await create(4);
    await expect(route(4, own)).rejects.toMatchObject(denied);
    await expect(route(3, own)).rejects.toMatchObject(denied);
    const assigned = await dispatch(4);
    await expect(route(2, assigned)).rejects.toMatchObject({ status: 409, code: 'STATUS_CONFLICT' });
    await pg.exec("UPDATE crm_leads SET status = 'converted' WHERE id = " + assigned.id);
    await expect(route(1, assigned)).rejects.toMatchObject({ status: 409, code: 'STATUS_CONFLICT' });
  });

  it('resolves a sales leader and lets that leader finish the dispatch', async () => {
    const own = await create(3);
    const confirm = async (by: number, target: { id: string; version: number }, extra: Row = {}) =>
      service.marketConfirm(await actor(by), { leadId: target.id, version: target.version, eventKey: key(), ...extra });
    await expect(confirm(4, own)).rejects.toMatchObject(denied);
    await expect(confirm(3, own)).rejects.toMatchObject(denied);
    for (const leaderId of [2, 4, 8, 12]) await expect(confirm(2, own, { leaderId })).rejects.toMatchObject(denied);
    const confirmed = await confirm(2, own);
    expect(confirmed.lead).toMatchObject({ status: 'pending_dispatch', leaderId: '3', ownerId: '3', department: 'sales', team: 'A' });
    await expect(service.leaderReassign(await actor(3), {
      leadId: own.id, version: confirmed.lead.version, eventKey: key(), ownerId: 4, reason: '分派给成员',
    })).resolves.toMatchObject({ lead: { status: 'assigned', ownerId: '4' } });

    const market = await confirm(2, await create(2));
    expect(market.lead).toMatchObject({ leaderId: '3', ownerId: '3', department: 'sales' });
    const beta = await create(2, { productLine: 'beta' });
    await expect(confirm(2, beta)).rejects.toMatchObject({ code: 'LEADER_NOT_FOUND' });
    expect((await lead(beta.id)).status).toBe('pending_triage');
  });

  it('serializes reassignment by version, status and event key', async () => {
    const assigned = await dispatch(4);
    const input = { leadId: assigned.id, version: assigned.version, eventKey: key(), ownerId: 5, reason: '负载调整' };
    const leader = await actor(3);
    for (const [by, ownerId] of [[4, 5], [2, 5], [6, 7], [3, 7], [3, 8], [3, 9]]) {
      await expect(service.leaderReassign(await actor(by), { ...input, eventKey: key(), ownerId })).rejects.toMatchObject(denied);
    }
    const results = await Promise.allSettled([
      service.leaderReassign(leader, input), service.leaderReassign(leader, { ...input, eventKey: key(), ownerId: 3 }),
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'VERSION_CONFLICT' } });
    await expect(service.leaderReassign(leader, input)).resolves.toMatchObject({ replayed: true, lead: { ownerId: '5' } });
    await expect(service.leaderReassign(leader, { ...input, eventKey: key(), version: assigned.version + 1, status: 'following' }))
      .rejects.toMatchObject({ code: 'STATUS_CONFLICT' });
  });

  it('advances stages with an optimistic lock and a role check', async () => {
    const assigned = await dispatch(4);
    const step = async (by: number, toStatus: string, version: number, extra: Row = {}) =>
      service.advanceStage(await actor(by), { leadId: assigned.id, toStatus, version, eventKey: key(), ...extra });
    for (const by of [2, 5, 6, 9]) await expect(step(by, 'following', assigned.version)).rejects.toMatchObject(denied);
    await expect(step(4, 'converted', assigned.version)).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });
    await expect(step(4, 'following', assigned.version)).resolves.toMatchObject({ lead: { status: 'following' } });
    await expect(step(3, 'qualified', assigned.version)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
    await expect(step(3, 'closed', assigned.version + 1)).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
    const pending = await create(4);
    await expect(service.advanceStage(await actor(4), {
      leadId: pending.id, toStatus: 'closed', reason: '无效', version: 1, eventKey: key(),
    })).rejects.toMatchObject(denied);
  });

  it('converts a lead once and refuses honestly without a downstream', async () => {
    const assigned = await dispatch(4);
    const sales = await actor(4);
    const following = await service.advanceStage(sales, {
      leadId: assigned.id, toStatus: 'following', version: assigned.version, eventKey: key(),
    });
    const input = { leadId: assigned.id, version: following.lead.version };
    await expect(service.convertToDeal(sales, { ...input, eventKey: key() })).rejects.toMatchObject({ status: 503, code: 'DEAL_NOT_READY' });
    expect((await lead(assigned.id)).status).toBe('following');
    const createDeal = vi.fn(async () => ({ dealId: 'DEAL-1' }));
    const ready = build({ createDeal });
    const results = await Promise.all([1, 2].map(() => ready.convertToDeal(sales, { ...input, eventKey: key() })));
    expect(results.map(result => result.dealId)).toEqual(['DEAL-1', 'DEAL-1']);
    expect(createDeal).toHaveBeenCalledTimes(1);
    expect(await rows("SELECT id FROM crm_lead_events WHERE kind = 'convert'")).toHaveLength(1);
    await expect(ready.convertToDeal(await actor(7), { ...input, eventKey: key() })).rejects.toMatchObject(denied);
  });
});

describe('views', () => {
  it('aligns SQL parameters for combined global and ordinary roles', async () => {
    const a = await create(4);
    const b = await create(7);
    const own = await create(10);
    const west = await create(8);
    const beta = await create(5, { productLine: 'beta' });
    const ids = async (id: number, query: Row = {}) => (await service.leadList(await actor(id), { view: 'management', ...query }))
      .items.map(item => item.id).sort();
    expect(await ids(10)).toEqual([a.id, b.id, own.id, west.id].sort());
    expect(await ids(10, { view: 'personal' })).toEqual([own.id]);
    expect(await ids(10, { status: 'pending_triage', keyword: '示例', source: '主动录入', pageSize: '10' }))
      .toEqual([a.id, b.id, own.id, west.id].sort());
    expect(await ids(1)).toContain(beta.id);
    expect(await ids(11)).toEqual([a.id, b.id, own.id].sort());
    expect(await ids(3)).toEqual([a.id, own.id].sort());
    expect(await ids(2)).toEqual([a.id, b.id, own.id, beta.id].sort());
    await expect(ids(4)).rejects.toMatchObject(denied);

    for (const roles of [['crm_admin', 'crm_sales'], ['crm_sales', 'crm_mgmt'], ['crm_dept_head', 'crm_team_lead', 'crm_marketing', 'crm_sales']] as CrmRole[][]) {
      const binds = new Binds();
      const sql = scopeFilter({ ...await actor(10), roles }, 'management', binds);
      const used = [...sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1]));
      expect(used).toEqual(binds.values.map((_, index) => index + 1));
      if (roles.length === 2) expect(binds.values).toEqual([['alpha']]);
    }
  });

  it('counts working hours without weekends and configured holidays', async () => {
    const friday = new Date('2026-12-18T02:00:00Z');
    const monday = new Date('2026-12-21T02:00:00Z');
    expect(workingHoursBetween(friday, monday)).toBe(24);
    expect(workingHoursBetween(friday, monday, { holidays: ['2026-12-21'], workdays: ['2026-12-19'], utcOffsetMinutes: 480 })).toBe(38);

    clock = friday;
    const created = await create(4);
    clock = new Date('2026-12-22T01:00:00Z');
    const sales = await actor(4);
    expect((await service.leadList(sales, { overdue: 'true' })).total).toBe(0);
    clock = new Date('2026-12-22T03:00:00Z');
    const late = await service.leadList(sales, { overdue: 'true' });
    expect(late.items).toMatchObject([{ id: created.id, overdue: true }]);
    await expect(service.leadAnalytics(sales, {})).resolves.toMatchObject({
      total: 1, overdue: 1, byStatus: { pending_triage: 1 }, overdueRule: { holidaysConfigured: false },
    });
    await rule(9, { region: 'east' }, { holidays: ['2026-12-21'] }, 'work_calendar');
    await expect(service.leadAnalytics(sales, {})).resolves.toMatchObject({ overdue: 0, overdueRule: { holidaysConfigured: true } });
  });

  it('keeps counts, board and detail consistent and explains an empty result', async () => {
    const sales = await actor(4);
    await expect(service.leadList(sales, {})).resolves.toMatchObject({ total: 0, emptyReason: 'NO_DATA' });
    const created = await create(4, { phone: phone(40) });
    await expect(service.leadList(sales, { status: 'closed' })).resolves.toMatchObject({ total: 0, emptyReason: 'NO_MATCH' });
    const list = await service.leadList(sales, {});
    expect(list.items[0].phone).toBe('139****0040');
    const board = await service.stageBoard(sales, {});
    expect(board.stages[0]).toMatchObject({ status: 'pending_triage', count: 1, items: [{ id: created.id }] });
    await expect(service.leadGet(sales, { leadId: created.id })).resolves.toMatchObject({ lead: { phone: phone(40) }, events: [{ kind: 'create' }] });
    await expect(service.leadGet(await actor(7), { leadId: created.id })).rejects.toMatchObject(denied);
  });
});

describe('requirement and advice', () => {
  const need = '工厂想采购一批检测设备，预算已批；希望尽快到货（含培训）。';
  const short = { companyName: '示例科技有限公司', contactName: '示例联系人', requirementSummary: need };
  const reply = { recommendedSolution: '标准方案，含培训。', firstCallAdvice: '您好，方便聊聊现场情况吗？' };

  it('adds the three columns to an existing table without touching its records', async () => {
    const created = await create(4, { phone: phone(60) });
    const before = await lead(created.id);
    await pg.exec('ALTER TABLE crm_leads DROP COLUMN requirement_summary, DROP COLUMN recommended_solution, DROP COLUMN first_call_advice');
    for (let round = 0; round < 2; round++) for (const sql of buildLeadDdlStatements()) await pg.query(sql);
    await verifyLeadSchema(db);
    expect(await lead(created.id)).toEqual(before);
    const columns = await rows("SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'crm_leads' " +
      "AND column_name IN ('requirement_summary', 'recommended_solution', 'first_call_advice')");
    expect(columns).toHaveLength(3);
    expect(columns.every(column => column.data_type === 'text' && column.is_nullable === 'YES')).toBe(true);
  });

  it('plans working days around weekends, holidays and adjusted days', () => {
    const friday = new Date('2026-12-18T02:00:00Z');
    expect(addWorkdays(friday, 1).toISOString()).toBe('2026-12-21T02:00:00.000Z');
    expect(addWorkdays(friday, 3).toISOString()).toBe('2026-12-23T02:00:00.000Z');
    const calendar = { holidays: ['2026-12-21'], workdays: ['2026-12-20'], utcOffsetMinutes: 480 };
    expect(addWorkdays(friday, 1, calendar).toISOString()).toBe('2026-12-20T02:00:00.000Z');
    expect(addWorkdays(friday, 2, calendar).toISOString()).toBe('2026-12-22T02:00:00.000Z');
    // Friday evening in UTC is already Saturday locally.
    expect(addWorkdays(new Date('2026-12-18T17:00:00Z'), 1).toISOString()).toBe('2026-12-20T17:00:00.000Z');
  });

  it('suggests every field by rules, keeps the wording and writes nothing', async () => {
    await rule(8, { region: 'east' }, { holidays: ['2026-12-17'] }, 'work_calendar');
    const result = await service.suggestLead(await actor(5), {
      requirementSummary: need, companyName: '示例公司', source: '展会', proxyPurchase: true, designatedBrand: '示例品牌',
    });
    expect(result).toMatchObject({
      productLine: 'alpha', source: '客户介绍', intent: 'high', score: 80, grade: 'A', requirementSummary: need,
      nextFollowAt: '2026-12-18T02:00:00.000Z', fallbackUsed: true,
    });
    expect(result.recommendedSolution && result.firstCallAdvice).toBeTruthy();
    expect(result.factors.reduce((sum, item) => sum + item.points, 0)).toBe(result.score);
    const mild = await service.suggestLead(await actor(5), { requirementSummary: '先了解 BETA 方案' });
    expect(mild).toMatchObject({ productLine: 'beta', intent: 'medium', source: '主动录入', grade: 'B', nextFollowAt: '2026-12-22T02:00:00.000Z' });
    await expect(service.suggestLead(await actor(4), { requirementSummary: '先了解 BETA 方案' })).resolves.toMatchObject({ productLine: 'alpha' });
    await expect(service.suggestLead(await actor(4), { requirementSummary: '暂不考虑' })).resolves.toMatchObject({ intent: 'low' });
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(0);
  });

  it('rejects suggestions without access, without a requirement or with contact data', async () => {
    const advisor = vi.fn(async () => reply);
    const advised = build({ advisor });
    const call = async (id: number, input: Row, change: Partial<CrmActor> = {}) =>
      advised.suggestLead({ ...await actor(id), ...change }, input);
    await expect(call(9, { requirementSummary: need })).rejects.toMatchObject(denied);
    await expect(call(4, { requirementSummary: need }, { impersonating: true })).rejects.toMatchObject({ code: 'IMPERSONATE_READONLY' });
    await expect(call(4, { requirementSummary: need, productLine: 'beta' })).rejects.toMatchObject({ code: 'PRODUCT_LINE_LOCKED' });
    await expect(call(4, {})).rejects.toMatchObject({ status: 400, code: 'REQUIREMENT_REQUIRED' });
    await expect(call(4, { requirementSummary: need, phone: phone(61) })).rejects.toMatchObject({ status: 400 });
    await expect(call(4, { requirementSummary: '请联系' + phone(61) })).rejects.toMatchObject({ code: 'CONTACT_DATA_FORBIDDEN' });
    expect(advisor).not.toHaveBeenCalled();
  });

  it('uses a valid advisor reply within the member scope and never forwards contact fields', async () => {
    const advisor = vi.fn(async (_request: object) => ({ ...reply, productLine: 'beta', intent: 'medium' as const, source: '展会' }));
    const advised = build({ advisor });
    await expect(advised.suggestLead(await actor(5), { requirementSummary: need, companyName: '示例公司' }))
      .resolves.toMatchObject({ ...reply, productLine: 'beta', intent: 'medium', source: '展会', fallbackUsed: false });
    await expect(advised.suggestLead(await actor(4), { requirementSummary: need })).resolves.toMatchObject({ productLine: 'alpha' });
    const created = await advised.createLead(await actor(4), { ...short, phone: phone(62), source: '官网咨询' });
    expect(created.lead).toMatchObject({ ...reply, source: '官网咨询', productLine: 'alpha', intent: 'medium' });
    for (const [request] of advisor.mock.calls) {
      expect(Object.keys(request).sort()).toEqual(['designatedBrand', 'productLine', 'productLines', 'proxyPurchase', 'requirementSummary', 'source']);
      expect(JSON.stringify(request)).not.toMatch(/示例联系人|示例公司|示例科技|139/);
    }
  });

  it('falls back to rules when the advisor fails, hangs or answers nonsense', async () => {
    const advisors: NonNullable<LeadDependencies['advisor']>[] = [
      async () => { throw new Error('offline'); }, () => { throw new Error('sync'); }, () => new Promise(() => {}),
      async () => null, async () => ({ ...reply, firstCallAdvice: '' }),
      async () => ({ ...reply, recommendedSolution: '请拨打' + phone(63) }),
    ];
    for (const advisor of advisors) {
      const result = await build({ advisor, advisorTimeoutMs: 20 }).suggestLead(await actor(4), { requirementSummary: need });
      expect(result).toMatchObject({ fallbackUsed: true, intent: 'high' });
      expect(result.recommendedSolution && result.firstCallAdvice).toBeTruthy();
      expect(hasContactData(result.recommendedSolution)).toBe(false);
    }
  });

  it('creates a lead from the four required fields and shows the texts in every view', async () => {
    const sales = await actor(5);
    const result = await service.createLead(sales, { ...short, phone: phone(64) });
    expect(result).toMatchObject({ created: true, lead: {
      company: '示例科技有限公司', contactName: '示例联系人', phone: phone(64), requirementSummary: need, productLine: 'alpha',
      source: '主动录入', intent: 'high', score: 70, grade: 'A', nextFollowAt: '2026-12-17T02:00:00.000Z', needsConfirmation: [],
    } });
    const { id, requirementSummary, recommendedSolution, firstCallAdvice } = result.lead!;
    const texts = { requirementSummary, recommendedSolution, firstCallAdvice };
    expect(Object.values(texts).every(Boolean)).toBe(true);
    const views = async () => [
      (await service.leadGet(sales, { leadId: id })).lead, (await service.leadList(sales, {})).items[0],
      (await service.stageBoard(sales, {})).stages[0].items[0],
    ];
    for (const view of await views()) expect(view).toMatchObject(texts);
    // A value written outside the service is still masked on the way out.
    await pg.query('UPDATE crm_leads SET requirement_summary = $1 WHERE id = $2', ['需求如下，电话' + phone(64) + '。', id]);
    for (const view of await views()) expect(view.requirementSummary).toBe('需求如下，电话[已脱敏]。');
  });

  it('keeps stated values, the create scope and idempotency in the short form', async () => {
    const sales = await actor(5);
    const input = {
      ...short, phone: phone(65), eventKey: key(), productLine: 'beta', source: '展会', intent: 'low',
      nextFollowAt: '2026-12-30', recommendedSolution: '自定方案', firstCallAdvice: '自定话术',
    };
    const first = await service.createLead(sales, input);
    expect(first.lead).toMatchObject({
      productLine: 'beta', source: '展会', intent: 'low', nextFollowAt: '2026-12-30T00:00:00.000Z',
      recommendedSolution: '自定方案', firstCallAdvice: '自定话术',
    });
    later(30);
    await expect(service.createLead(sales, input)).resolves.toMatchObject({ created: false, replayed: true, lead: { id: first.lead!.id } });
    await expect(service.createLead(await actor(4), { ...short, productLine: 'beta' })).rejects.toMatchObject({ code: 'PRODUCT_LINE_LOCKED' });
    await expect(service.createLead(await actor(4), { ...short, region: 'west' })).rejects.toMatchObject({ code: 'REGION_LOCKED' });
    await expect(service.createLead(await actor(9), short)).rejects.toMatchObject(denied);
    await expect(service.createLead(sales, { ...short, company: '另一家公司' })).rejects.toMatchObject({ status: 400 });
    const revoked = build({ advisor: async () => {
      tables.crm_user_scope_ext.find(row => row.user_id === 4)!.enabled = false;
      return reply;
    } });
    await expect(revoked.createLead(await actor(4), short)).rejects.toMatchObject(denied);
    expect(await rows('SELECT id FROM crm_leads')).toHaveLength(1);
  });

  it('passes the texts through recordings and mixed media', async () => {
    const texts = { requirementSummary: need, ...reply };
    const base = { productLine: 'alpha', ...texts };
    await expect(service.asrExtract(await actor(4), { ...base, eventKey: key(), transcript: '咨询' })).resolves.toMatchObject({ lead: texts });
    await expect(service.multimodalCapture(await actor(4), { ...base, eventKey: key(), parts: [{ text: '咨询' }] }))
      .resolves.toMatchObject({ lead: texts });
  });

  it('edits the texts with an optimistic lock and a role check', async () => {
    const created = (await service.createLead(await actor(4), { ...short, phone: phone(66) })).lead!;
    const edit = async (by: number, version: number, change: Row, eventKey = key()) =>
      service.updateLead(await actor(by), { leadId: created.id, version, eventKey, ...change });
    for (const by of [7, 8, 9]) await expect(edit(by, 1, { recommendedSolution: '改' })).rejects.toMatchObject(denied);
    await expect(edit(4, 1, {})).rejects.toMatchObject({ status: 400 });
    await expect(edit(4, 1, { company: '改名' })).rejects.toMatchObject({ status: 400 });
    await expect(edit(4, 1, { requirementSummary: '电话' + phone(66) })).rejects.toMatchObject({ code: 'CONTACT_DATA_FORBIDDEN' });
    const eventKey = key();
    const change = { recommendedSolution: '方案一，含培训。', firstCallAdvice: null };
    await expect(edit(4, 1, change, eventKey)).resolves.toMatchObject({
      replayed: false, lead: { version: 2, requirementSummary: need, ...change },
    });
    await expect(edit(4, 1, change, eventKey)).resolves.toMatchObject({ replayed: true, lead: { version: 2 } });
    await expect(edit(3, 1, { recommendedSolution: '旧版本' })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect((await events(created.id)).map(event => event.kind)).toEqual(['create', 'lead_update']);
    await pg.exec("UPDATE crm_leads SET status = 'closed' WHERE id = " + created.id);
    await expect(edit(4, 2, { recommendedSolution: '已关闭' })).rejects.toMatchObject({ code: 'STATUS_CONFLICT' });
  });
});

describe('names and contact details', () => {
  const nickname = (id: number, value: Row) => Object.assign(tables.users.find(row => row.id === id)!, value);

  it('shows the native name of an owner and never the bare ID', async () => {
    const sales = await actor(4);
    const created = await create(4);
    const name = async () => (await service.leadGet(sales, { leadId: created.id })).lead.ownerName;
    expect(created).toMatchObject({ ownerName: null });
    nickname(4, { nickname: ' ', username: 'demo-seller' });
    expect(await name()).toBe('demo-seller');
    nickname(4, { nickname: '示例销售' });
    expect(await name()).toBe('示例销售');
    expect((await service.leadList(sales, {})).items[0].ownerName).toBe('示例销售');
    expect((await service.stageBoard(sales, {})).stages[0].items[0].ownerName).toBe('示例销售');
    expect((await service.leadGet(sales, { leadId: created.id })).events[0]).toMatchObject({ actorName: '示例销售' });
    for (const value of ['32', '#32', phone(80)]) {
      nickname(4, { nickname: value, username: value });
      expect(await name()).toBeNull();
    }
  });

  it('offers only members the lead can really go to, by name', async () => {
    const assigned = await dispatch(4);
    nickname(5, { nickname: '示例同事' });
    const offered = await service.leadAssignees(await actor(3), { leadId: assigned.id, purpose: 'owner' });
    const ids = offered.items.map(item => item.id);
    expect(offered.items).toContainEqual({ id: '5', name: '示例同事' });
    for (const id of ['4', '7', '8', '9']) expect(ids).not.toContain(id);
    expect(offered.items.every(item => !/^#?\d+$/.test(item.name))).toBe(true);
    const moved = await service.leaderReassign(await actor(3), {
      leadId: assigned.id, version: assigned.version, eventKey: key(), ownerId: 5, reason: '调整分工',
    });
    expect(moved.lead).toMatchObject({ ownerId: '5', ownerName: '示例同事' });
    const { events: timeline } = await service.leadGet(await actor(3), { leadId: assigned.id });
    expect(timeline.some(event => event.receiverName === '示例同事')).toBe(true);
    await expect(service.leadAssignees(await actor(4), { leadId: assigned.id, purpose: 'owner' })).rejects.toMatchObject(denied);
    await expect(service.leadAssignees(await actor(6), { leadId: assigned.id, purpose: 'owner' })).rejects.toMatchObject(denied);

    const fresh = await create(2);
    const leaders = await service.leadAssignees(await actor(2), { leadId: fresh.id, purpose: 'leader' });
    expect(leaders.items.map(item => item.id)).toEqual(expect.arrayContaining(['3', '6']));
    expect(leaders.items.map(item => item.id)).not.toContain('4');
  });

  it('adds missing contact details without copying them to the timeline', async () => {
    const email = ['demo', 'example.test'].join('@');
    const created = await create(4);
    await create(4, { phone: phone(81) });
    const edit = async (version: number, change: Row, by = 4) =>
      service.updateLead(await actor(by), { leadId: created.id, version, eventKey: key(), ...change });
    await expect(edit(1, { email }, 7)).rejects.toMatchObject(denied);
    await expect(edit(1, { email: 'demo' })).rejects.toMatchObject({ status: 400 });
    await expect(edit(1, { phone: phone(81) })).rejects.toMatchObject({ status: 409, code: 'PHONE_DUPLICATE' });
    const change = { contactTitle: '采购经理', phone: phone(82), wechat: 'demo_handle', email };
    await expect(edit(1, change)).resolves.toMatchObject({ lead: { ...change, version: 2 } });
    await expect(edit(2, { phone: phone(83) })).rejects.toMatchObject({ status: 409, code: 'PHONE_LOCKED' });
    const stored = (await events(created.id)).at(-1)!;
    expect(stored.payload).toMatchObject({ contactFields: ['contactTitle', 'phone', 'wechat', 'email'] });
    for (const secret of [phone(82), 'demo_handle', email]) expect(JSON.stringify(stored.payload)).not.toContain(secret);
    const listed = (await service.leadList(await actor(4), {})).items.find(item => item.id === created.id);
    expect(JSON.stringify(listed)).not.toContain(email);
    expect(JSON.stringify(listed)).not.toContain('demo_handle');
  });
});

describe('channel suggestion', () => {
  const custom = channelCatalog(([
    ['campaign', '市场活动', [['expo', '行业大会']]],
    ['web', '自有渠道', [['website', '品牌官网 / Website']]],
    ['stores', '线上店铺', [['shop_ab', '甲象店/乙象店']]],
    ['outbound_other', '主动开发与其他', [['cold_call', '电话开发'], ['other', '其他']]],
  ] as [string, string, [string, string][]][]).map(([groupCode, groupLabel, items], sortOrder) => ({
    groupCode, groupLabel, sortOrder, enabled: true,
    items: items.map(([code, label], order) => ({ code, label, sortOrder: order, enabled: true })),
  })));
  const pick = (text: string) => suggestChannel(custom, text)?.code;

  it('matches Latin words as a whole and each part of a combined label', () => {
    expect(pick('need exposure testing equipment')).not.toBe('expo');
    expect(pick('met you at EXPO, please call')).toBe('expo');
    expect(pick('在expo现场聊过')).toBe('expo');
    expect(pick('甲象店下单')).toBe('shop_ab');
    expect(pick('乙象店看到的')).toBe('shop_ab');
  });

  it('finds the website and the catch-all in groups with their own codes', () => {
    for (const text of ['官网看到的', '网站留言', 'saw it on your website']) expect(pick(text), text).toBe('website');
    for (const text of ['其他设备也要测', '想采购一批设备']) expect(suggestChannel(custom, text)?.groupCode, text).toBe('outbound_other');
    expect(suggestChannel(defaultChannels, '其他设备也要测')?.groupCode).toBe('outbound');
    expect(suggestChannel(defaultChannels, '展会采购设备')?.groupCode).toBe('offline_event');
    expect(suggestChannel(defaultChannels, '网站留言')?.groupCode).toBe('online_inquiry');
  });
});

describe('HTTP actions', () => {
  const actions = leadActions(read, service);
  function context(method: string, id?: number, role = 'crm_sales'): ActionContext {
    return {
      state: { currentUser: id ? { id } : undefined, currentRole: role }, request: { method }, headers: {}, set: vi.fn(),
      throw(status, code) { throw Object.assign(new Error(code), { status, code }); },
    };
  }

  it('fails closed for anonymous, forged, read-only and impersonated requests', async () => {
    const next = vi.fn(async () => {});
    for (const [name, handler] of Object.entries(actions)) {
      const method = /^(?:leadGet|leadAssignees|leadList|leadAnalytics|stageBoard|leadMetadata)$/.test(name) ? 'GET' : 'POST';
      await expect(handler(context(method), next)).rejects.toMatchObject({ status: 401 });
      await expect(handler(context(method, 4, 'crm_admin'), next)).rejects.toMatchObject(denied);
      await expect(handler(context(method === 'GET' ? 'POST' : 'GET', 4), next)).rejects.toMatchObject({ status: 405 });
      if (method === 'GET') continue;
      const viewed = context('POST', 4);
      viewed.state.impersonating = true;
      await expect(handler(viewed, next)).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
    }
    const anonymous = context('GET');
    anonymous.action = { resourceName: 'crm_leads' };
    await expect(guardResources(anonymous, next)).rejects.toMatchObject({ status: 401 });
    expect(next).not.toHaveBeenCalled();
  });

  it('reads the request body and returns the authorized product lines', async () => {
    const next = vi.fn(async () => {});
    const post = context('POST', 5);
    Object.assign(post.request, { body: { eventKey: key(), productLine: 'alpha', phone: phone(50) } });
    await actions.createLead(post, next);
    expect(post.body).toMatchObject({ created: true });
    const get = context('GET', 5);
    await actions.leadMetadata(get, next);
    expect(get.body).toMatchObject({ productLines: ['alpha', 'beta'], views: ['personal'], capabilities: { registryVerify: false } });
    expect(next).toHaveBeenCalledTimes(2);
    const preview = context('GET', 1, 'crm_admin');
    preview.query = { previewUserId: '5' };
    await actions.leadList(preview, next);
    expect(preview.body).toMatchObject({ total: 1 });
  });
});
