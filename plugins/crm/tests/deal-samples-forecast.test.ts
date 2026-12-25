import type { Handler, Plugin } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpDatabase } from '../../workbench-shell/src/server/mcp-keys';
import { deliveryService } from '../../workbench-shell/src/server/notification-delivery';
import { notificationStore } from '../../workbench-shell/src/server/notification-store';
import {
  serverAttachments, serverNotifications, serverMcpRegistry, type NotificationMessage,
} from '../../workbench-shell/src/shared/server-registry';
import { DEFAULT_DEAL_SETTINGS } from '../src/shared/deal-domain';
import { createAccountStore } from '../src/server/account-store';
import { registerDealSettings } from '../src/server/deal-settings';
import { guardSamples, prepare } from '../src/server/modules/deal-samples-forecast';
import { loadConfig } from '../src/server/modules/deal-samples-forecast/config';
import { releaseTime, reminderTime } from '../src/server/modules/deal-samples-forecast/reminders';
import { ensureSamples } from '../src/server/modules/deal-samples-forecast/schema';
import { dealFixture, httpContext, policyRules, type DealFixture, type Row } from './deal-fixture';

const app = { resourceManager: {}, acl: { use: vi.fn(), allow: vi.fn() } } as unknown as Plugin['app'];
const files = serverAttachments(app);
const direct = vi.fn(async (_message: Readonly<NotificationMessage>) => 'sent' as const);
const actions: Record<string, Handler> = {};
let f: DealFixture;
let feature: Awaited<ReturnType<typeof prepare>>;
const cleanup: Array<() => void> = [];
const loan = { kind: 'loan', model: 'AB-2', quantity: 2, assigneeId: '4',
  loanDate: '2026-12-10', expectedReturnDate: '2026-12-30' };
const roles = new Map([[2,'crm_mgmt'], [3,'crm_team_lead'], [9,'crm_global_viewer']]);
const deny = { status: 403 };
const next = async () => {};
async function call(name: string, input: Row, id = 4) {
  const method = ['listDealSamples','listDeals','dealForecast','dealBoard'].includes(name) ? 'GET' : 'POST';
  const ctx = httpContext(method, id, roles.get(id) ?? 'crm_sales', input);
  await actions[name](ctx, next);
  return ctx.body as any;
}
async function policy() {
  const rules = policyRules().map(rule => ({ ...rule, allowedRoles: [...rule.allowedRoles, 'crm_global_viewer'] }));
  await f.configure('platform', 'rbac_policies', { rules: [...rules,
    { domain: 'crm', action: 'mcp.deals_read', allowedRoles: ['crm_sales', 'crm_global_viewer'] }] });
}

beforeAll(async () => {
  f = await dealFixture();
  await f.reset();
  f.state.tables.rolesUsers.find(r => r.userId === 9)!.roleName = 'crm_global_viewer';
  const db = {
    ...f.db, collection() {},
    getRepository: (name: string) => name === 'users'
      ? { ...f.db.getRepository(name), findOne: async ({ filterByTk }: { filterByTk: string }) =>
        f.state.tables.users.find(user => String(user.id) === filterByTk) }
      : f.db.getRepository(name),
  } as unknown as McpDatabase;
  await f.pg.exec(`CREATE TABLE sw_attachments (
    id text PRIMARY KEY,domain text,entity_type text,entity_id text,filename text,mime_type text,size_bytes integer,
    sha256 text,storage_key text,thumbnail_status text,encrypted_flag text,visibility text,uploaded_by text,
    created_at timestamptz,deleted_at timestamptz);
    CREATE TABLE sw_notification_deliveries (
    id text PRIMARY KEY,dedupe_key text UNIQUE,channel text,domain text,event_type text,object_id text,
    actor_user_id text,recipient_user_id text,effective_recipient_user_id text,title text,summary text,action_url text,
    payload_json json,status text,retry_count int,created_at timestamptz,sent_at timestamptz,next_attempt_at timestamptz,
    error_message text,claim_id text,decision text)`);
  const blobs = new Map<string, Uint8Array>();
  files.useStorage({
    async putIfAbsent(key, data) { if (blobs.has(key)) return false; blobs.set(key, data); return true; },
    async read(key) { return blobs.get(key); }, async remove(key) { blobs.delete(key); },
  });
  // Load the shell's real registrar at runtime. Each plugin declares its own host types.
  const shell = await vi.importActual<{ registerAttachments(host: typeof app, database: McpDatabase): unknown }>(
    '../../workbench-shell/src/server/attachments');
  shell.registerAttachments(app, db);
  deliveryService(app, db, notificationStore(db));
  feature = await prepare({ db: f.db, app }, f.read, f.deals, actions, () => f.state.clock);
  cleanup.push(registerDealSettings(f.db), feature.register(), serverNotifications(app).registerChannelAdapter('feishu', direct));
}, 30000);

beforeEach(async () => {
  f.at('2026-12-16T02:00:00Z');
  await f.pg.exec('TRUNCATE crm_deal_samples,crm_deals,sw_governance_audit_logs,sw_notification_deliveries,wb_platform_configs CASCADE');
  await policy();
  await f.configure('platform','work_calendar',{ utcOffsetMinutes: 480, holidays: [], workdays: [] });
  direct.mockClear();
});
afterAll(async () => { cleanup.forEach(remove => remove()); await f.pg.close(); });

describe('sample records', () => {
  it('replays exactly three indexes and rejects a mismatched definition', async () => {
    const store = createAccountStore(f.db);
    await ensureSamples(store);
    expect((await f.rows("SELECT indexname FROM pg_indexes WHERE tablename='crm_deal_samples' ORDER BY indexname"))
      .map(row => row.indexname)).toEqual(['idx_crm_ds_sample_deal','idx_crm_ds_sample_due','pk_crm_ds_samples']);
    await f.pg.exec('DROP INDEX idx_crm_ds_sample_due; CREATE INDEX idx_crm_ds_sample_due ON crm_deal_samples(status)');
    try { await expect(ensureSamples(store)).rejects.toThrow('INVALID_SAMPLE_INDEX'); }
    finally { await f.pg.exec('DROP INDEX idx_crm_ds_sample_due'); await ensureSamples(store); }
  });

  it('requires login and live policy, and blocks native association paths', async () => {
    const dealId = (await f.deal(4)).id;
    await expect(call('listDealSamples', { dealId }, 0)).rejects.toMatchObject({ status: 401 });
    const ctx = httpContext('GET', 4);
    ctx.action = { resourceName: 'crm_deals.crm_deal_samples' };
    await expect(guardSamples(ctx, next)).rejects.toMatchObject(deny);
    await expect(call('listDealSamples', { dealId }, 7)).rejects.toMatchObject(deny);
    await expect(call('listDealSamples', { dealId }, 3)).resolves.toMatchObject({ items: [] });
    await f.configure('platform','rbac_policies',{ rules: [] });
    await expect(call('listDealSamples', { dealId }, 3)).rejects.toMatchObject(deny);
    await expect(call('dealForecast', {})).rejects.toMatchObject(deny);
  });

  it('rejects reversed and invalid dates, fractions, inactive members and out-of-scope assignees', async () => {
    const dealId = (await f.deal(4)).id;
    for (const patch of [{ quantity: 0 },{ quantity: 1.1 },{ loanDate: null },{ loanDate: '2026-12-31' },
      { expectedReturnDate: '2026-02-30' },{ kind: 'demo', demoDate: '2026-12-12' },{ reportId: '/file' }]) {
      await expect(call('createDealSample', { ...loan, dealId, ...patch })).rejects.toMatchObject({ status: 400 });
    }
    await expect(call('createDealSample', { ...loan, dealId, assigneeId: '7' })).rejects.toMatchObject(deny);
    const user = f.state.tables.users.find(row => row.id === 3)!;
    user.status = 'departed';
    try { await expect(call('createDealSample', { ...loan, dealId, assigneeId: '3' })).rejects.toMatchObject(deny); }
    finally { delete user.status; }
    expect(await f.rows('SELECT id FROM crm_deal_samples')).toHaveLength(0);
  });

  it('excludes standalone demos and keeps demonstrated loans overdue through a late demo', async () => {
    const dealId = (await f.deal(4)).id;
    const { sample: demo } = await call('createDealSample', { kind: 'demo', model: 'Z', assigneeId: '4',
      quantity: 1, demoDate: '2026-12-11', dealId });
    expect(demo).toMatchObject({ status: 'demonstrated', expectedReturnDate: null });
    await expect(call('returnDealSample', { dealId, sampleId: demo.id, version: 1 })).rejects.toMatchObject({ status: 400 });
    const { sample } = await call('createDealSample', { ...loan, dealId });
    const target = { dealId, sampleId: sample.id };
    const result = await call('demonstrateDealSample', { ...target, version: 1, demoDate: '2026-12-16' });
    expect(result.sample).toMatchObject({ status: 'demonstrated', demonstratedAt: f.state.clock.toISOString() });
    f.at('2026-12-30T16:00:00Z');
    await feature.reminders.sweep();
    expect((await call('demonstrateDealSample', { ...target, version: 3, demoDate: '2026-12-18' })).sample.status).toBe('overdue');
    expect(direct).not.toHaveBeenCalled();
  });

  it('rolls back on audit failure, then serializes concurrent returns with one event on both timelines', async () => {
    const { id: dealId, accountId } = await f.deal(4);
    const { sample } = await call('createDealSample', { ...loan, dealId });
    const request = { dealId, sampleId: sample.id, version: 1 };
    await expect(call('returnDealSample', { ...request, version: 4 })).rejects.toMatchObject({ status: 409 });
    await f.pg.exec("ALTER TABLE sw_governance_audit_logs ADD CONSTRAINT fail_return CHECK(action <> 'crm.deal.sample_return')");
    try { await expect(call('returnDealSample', request)).rejects.toMatchObject({ status: 503 }); }
    finally { await f.pg.exec('ALTER TABLE sw_governance_audit_logs DROP CONSTRAINT fail_return'); }
    expect((await call('listDealSamples', { dealId })).items[0].status).toBe('loaned');
    const results = await Promise.all([call('returnDealSample', request),call('returnDealSample', request)]);
    expect(results.map(r => r.replayed).sort()).toEqual([false,true]);
    expect(await f.audits('sample_return')).toHaveLength(1);
    for (const target of [{ dealId },{ accountId }]) {
      const { items } = await f.actions.timeline(await f.actor(4), target);
      expect(items.filter(entry => entry.eventKey === results[0].eventKey)).toHaveLength(1);
    }
  });

  it('binds real shell uploads only to their own deal and denies native reads and previews to a global viewer', async () => {
    const dealId = (await f.deal(4)).id;
    const other = (await f.deal(4)).id;
    const seller = httpContext('POST', 4);
    const viewer = httpContext('GET', 9, 'crm_global_viewer');
    const upload = { domain: 'crm_deal_samples', entityType: 'deal_report', entityId: dealId, visibility: 'domain' as const,
      filename: 'report.txt', mimeType: 'text/plain', contentBase64: Buffer.from('synthetic').toString('base64') };
    await expect(files.register(viewer, upload)).rejects.toMatchObject(deny);
    const { id } = await files.register(seller, upload);
    expect(Buffer.from((await files.get(seller, { id })).content).toString()).toBe('synthetic');
    await expect(call('createDealSample', { ...loan, dealId: other, reportId: id })).rejects.toMatchObject(deny);
    await call('createDealSample', { ...loan, dealId, reportId: id });
    const before = await f.rows('SELECT id FROM sw_governance_audit_logs');
    for (const action of ['createDealSample','returnDealSample','bindDealSampleReport','demonstrateDealSample','rescheduleDealSample']) {
      await expect(call(action, { dealId }, 9)).rejects.toMatchObject(deny);
    }
    await expect(files.get(viewer, { id })).rejects.toMatchObject(deny);
    await expect(files.thumbnail(viewer, { id })).rejects.toMatchObject(deny);
    const result = await call('listDealSamples', { dealId }, 9);
    expect(JSON.stringify(result)).not.toMatch(/reportId|report.txt|assigneeId|AB-2/);
    expect(await f.rows('SELECT id FROM sw_governance_audit_logs')).toEqual(before);
    await f.configure('platform','rbac_policies',{ rules: [] });
    await expect(files.get(seller, { id })).rejects.toMatchObject(deny);
  });
});

describe('private delivery through the shell queue', () => {
  it('counts make-up days and holidays and releases quiet reminders at 09:05', async () => {
    await f.configure('platform','work_calendar',{ utcOffsetMinutes: 480, holidays: ['2026-12-21'], workdays: ['2026-12-19'] });
    const config = await loadConfig(createAccountStore(f.db));
    expect(reminderTime('2026-12-23', config).toISOString()).toBe('2026-12-17T16:00:00.000Z');
    expect(releaseTime(new Date('2026-12-17T13:00:00Z'), config).toISOString()).toBe('2026-12-18T01:05:00.000Z');
    const nine = new Date('2026-12-18T01:00:00Z');
    expect(releaseTime(nine, config)).toEqual(nine);
    const dealId = (await f.deal(4)).id;
    const { sample } = await call('createDealSample', { ...loan, dealId, assigneeId: '3', expectedReturnDate: '2026-12-23' });
    f.at('2026-12-18T01:04:59Z');
    await feature.reminders.sweep();
    expect(direct).not.toHaveBeenCalled();
    f.at('2026-12-18T01:05:00Z');
    await Promise.all([feature.reminders.sweep(), feature.reminders.sweep()]);
    expect(direct).toHaveBeenCalledTimes(1);
    expect(direct.mock.calls[0][0]).toMatchObject({ recipientUserId: '4', effectiveRecipientUserId: '4',
      eventType: 'status_change', actionUrl: '/crm/deals?dealId=' + dealId });
    f.at('2026-12-21T01:04:59Z');
    await feature.reminders.sweep();
    expect(direct).toHaveBeenCalledTimes(1);
    f.at('2026-12-21T01:05:00Z');
    await feature.reminders.sweep();
    expect(direct).toHaveBeenCalledTimes(2);
    const queued = direct.mock.calls[1][0];
    await call('returnDealSample', { dealId, sampleId: sample.id, version: 1 });
    f.at('2026-12-25T02:00:00Z');
    expect(await feature.reminders.deliver(queued)).toBe('suppressed');
    await feature.reminders.sweep();
    expect(direct).toHaveBeenCalledTimes(2);
  });

  it('catches up at registration, invalidates old dates, rechecks ownership and audits denied delivery', async () => {
    const dealId = (await f.deal(4)).id;
    const { sample } = await call('createDealSample', { ...loan, dealId, expectedReturnDate: '2026-12-17' });
    expect(direct).toHaveBeenCalledTimes(1);
    const queued = direct.mock.calls[0][0];
    await call('rescheduleDealSample', { dealId, sampleId: sample.id, version: 1, expectedReturnDate: '2026-12-22' });
    f.at('2026-12-21T02:00:00Z');
    expect(await feature.reminders.deliver(queued)).toBe('suppressed');
    await f.pg.query('UPDATE crm_deals SET owner_id=5 WHERE id=$1', [dealId]);
    await feature.reminders.sweep();
    expect(direct.mock.calls.map(([m]) => m.recipientUserId)).toEqual(['4','5']);
    const latest = direct.mock.calls[1][0];
    await f.pg.query('UPDATE crm_deals SET owner_id=4 WHERE id=$1', [dealId]);
    expect(await feature.reminders.deliver(latest)).toBe('suppressed');
    await f.configure('platform','rbac_policies',{ rules: [] });
    await feature.reminders.sweep();
    expect(direct).toHaveBeenCalledTimes(2);
    expect(await f.rows("SELECT id FROM sw_governance_audit_logs WHERE action='crm.sample.reminder_denied'")).not.toHaveLength(0);
  });
});

describe('forecast and drill-down', () => {
  it('counts actual visits, skips absent stages, rounds once and restores the scoped list after clearing filters', async () => {
    await f.configure('crm','deal_settings',DEFAULT_DEAL_SETTINGS);
    const base = { name: '范围内', amount: '0.05', expectedEndDate: '2026-03-31T16:00:00Z' };
    const deal = await f.deal(4, base);
    const first = await f.advance(4, deal, 'solution');
    const back = await f.advance(4, first, 'discovery');
    await f.advance(4, back, 'solution');
    await f.deal(4, base);
    await f.deal(4, base);
    await f.deal(5, { ...base, amount: 100, expectedEndDate: '2026-03-31T15:59:59Z' });
    await f.deal(5, { ...base, amount: 30, expectedEndDate: null });
    await f.deal(5, { ...base, productLine: 'beta' });
    await f.deal(7, base);
    await f.deal(8, base);
    await f.deal(4, { name: '其他' });
    const input = { view: 'management', keyword: '范围内' };
    const response = await call('dealForecast', input, 3);
    expect(response.funnel.map((s: Row) => s.count)).toEqual([5,1,0,0,0,0]);
    expect(response.funnel[1].conversionRate).toBe(0.2);
    expect(response.funnel[3].conversionRate).toBeNull();
    expect(response.periods).toMatchObject([
      { period: '2026-03', count: 1, amount: '100.00', weightedAmount: '10.00' },
      { period: '2026-04', count: 3, amount: '0.15', weightedAmount: '0.03' },
      { period: 'undated', count: 1, amount: '30.00', weightedAmount: '3.00' },
    ]);
    const quarter = await call('dealForecast', { ...input, unit: 'quarter' }, 3);
    expect(quarter.periods.map((r: Row) => r.period)).toEqual(['2026-Q1','2026-Q2','undated']);
    expect((await call('listDeals', { ...input, ...quarter.periods[1].filter }, 3)).total).toBe(3);
    expect((await call('listDeals', { ...input, ...response.funnel[1].filter }, 3)).total).toBe(1);
    expect((await call('listDeals', { ...input, pageSize: 1 }, 3))).toMatchObject({ total: 5, filterVersion: response.filterVersion });
    expect((await call('listDeals', input, 9)).total).toBe(7);
    expect((await call('dealForecast', input, 2)).funnel[0].count).toBe(8);
    await expect(call('dealForecast', input, 4)).rejects.toMatchObject(deny);
    await f.configure('platform','rbac_policies',{ rules: [] });
    await expect(call('listDeals', { ...input, ...response.funnel[1].filter }, 3)).rejects.toMatchObject(deny);
  });

  it('does not manufacture visits for skipped stages or sum repeated line items', async () => {
    await f.configure('crm','deal_settings',DEFAULT_DEAL_SETTINGS);
    const deal = await f.deal(4, { amount: 1000 });
    const priced = await f.items(4, deal, ['x','y'].map(product => ({ productLine: 'alpha', product, quantity: 1, unitPrice: '500' })));
    const quote = await f.advance(4, await f.advance(4, priced, 'solution'), 'quote');
    expect((await call('dealForecast', {})).periods[0]).toMatchObject({ count: 1, amount: '1000.00', weightedAmount: '500.00' });
    await f.advance(4, quote, 'won', { reason: '技术领先', reviewSummary: '已确认', reviewConfirmed: true,
      contractAmount: '1000', orderNo: 'SO-001' });
    const result = await call('dealForecast', {});
    expect(result.periods).toHaveLength(0);
    expect(result.funnel.map((stage: Row) => stage.count)).toEqual([1,1,1,0,1,0]);
    expect(result.funnel[4].conversionRate).toBeNull();
    expect((await call('listDeals', { reachedStage: 'solution' })).total).toBe(1);
    expect((await call('listDeals', { period: 'undated' })).total).toBe(0);
  });

  it('uses current platform versions after changes and rollback and suspends invalid odds', async () => {
    for (let i = 0; i < 3; i++) await f.deal(4, { amount: '0.05' });
    expect((await call('dealForecast', {})).periods[0].weightedAmount).toBeNull();
    const key = { namespace: 'crm', module: 'deal_settings', actor: { userId: '1', roles: ['crm_admin'] } };
    await f.config.change({ ...key, expectedVersion: 0, operation: 'change', payload: DEFAULT_DEAL_SETTINGS });
    const first = await call('dealForecast', {});
    expect(first.periods[0].weightedAmount).toBe('0.02');
    await f.config.change({ ...key, expectedVersion: 1, operation: 'change', payload: { ...DEFAULT_DEAL_SETTINGS,
      stageProbabilities: { ...DEFAULT_DEAL_SETTINGS.stageProbabilities, discovery: 40 } } });
    expect((await call('dealBoard', {})).stages[0].weightedAmount).toBe(0.06);
    await f.config.rollback({ ...key, expectedVersion: 2, targetVersion: 1 });
    const restored = await call('dealForecast', {});
    expect(restored.periods).toEqual(first.periods);
    expect(restored.configVersion).not.toBe(first.configVersion);
    await f.configure('crm','deal_settings',{ stageProbabilities: { discovery: 101 } });
    const invalid = await call('dealForecast', {});
    expect(invalid.warning).toBeTruthy();
    expect(invalid.periods[0].weightedAmount).toBeNull();
  });

  it('honors both live MCP and business grants with masked results', async () => {
    await f.configure('crm','deal_settings',DEFAULT_DEAL_SETTINGS);
    const dealId = (await f.deal(4)).id;
    await call('createDealSample', { dealId, ...loan });
    const actor = { userId: '4', numericUserId: 4, roles: ['crm_sales'], displayName: '', keyName: '', keyId: '', keyPrefix: '' };
    const tool = serverMcpRegistry(app).resolveTool('crm_list_deal_samples', actor);
    if (tool.status !== 'ok') throw new Error('Missing sample tool');
    const get = (id: string) => tool.tool.execute({ dealId: id }, { actor, signal: new AbortController().signal });
    expect(JSON.stringify(await get(dealId))).not.toMatch(/assigneeId|reportId|AB-2/);
    await expect(get((await f.deal(7)).id)).rejects.toMatchObject(deny);
    await f.configure('platform','rbac_policies',{ rules: policyRules() });
    await expect(get(dealId)).rejects.toMatchObject(deny);
  });
});
