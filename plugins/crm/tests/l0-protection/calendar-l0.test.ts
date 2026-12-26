import type { Plugin } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { addWorkingDays, workingHoursBetween } from '../../../workbench-shell/src/shared/platform-config';
import { notificationBindings, type NotificationMessage } from '../../../workbench-shell/src/shared/server-registry';
import { createAccountStore } from '../../src/server/account-store';
import { createDealMonitor } from '../../src/server/deal-monitor';
import { createLeadSlaMonitor } from '../../src/server/lead-sla';
import { prepare } from '../../src/server/modules/deal-samples-forecast';
import { sampleAccess } from '../../src/server/modules/deal-samples-forecast/access';
import { loadConfig } from '../../src/server/modules/deal-samples-forecast/config';
import { reminderTime, releaseTime } from '../../src/server/modules/deal-samples-forecast/reminders';
import { createSamples, reportDomain, reportType } from '../../src/server/modules/deal-samples-forecast/samples';
import { httpContext } from '../deal-fixture';
import { businessFixture, calendar, dispatch, monday, type Business } from './fixture';

let f: Business;
beforeAll(async () => { f = await businessFixture(); }, 30000);
beforeEach(() => f.resetCase());
afterAll(() => f.close());
const at = (time: Date, delta: number) => { f.state.clock = new Date(time.getTime() + delta); };
const messages = () => f.notify.mock.calls.map(([message]) => message);
const edges = [-1, 0, 1];

it('uses local midnight for weekends, a holiday and a Saturday shift', async () => {
  expect(await f.pool.settings.calendar()).toEqual(calendar);
  expect(workingHoursBetween('2026-12-27T23:59:59+08:00', '2026-12-28T00:00:01+08:00', calendar)).toBeCloseTo(1 / 3600, 9);
  expect(addWorkingDays('2026-12-25T10:00:00+08:00', 1, calendar)).toEqual(new Date(monday));
  expect(addWorkingDays('2026-12-31T10:00:00+08:00', 1, calendar)).toEqual(new Date('2027-01-02T10:00:00+08:00'));
  expect(workingHoursBetween('2027-01-01T00:00:00+08:00', '2027-01-04T00:00:00+08:00', calendar)).toBe(24);
});

it('L0-C01 sends the 48 and 72 working hour messages once, privately, without reassigning', async () => {
  f.at('2026-12-30T10:00:00+08:00');
  const lead = await dispatch(f);
  const monitor = createLeadSlaMonitor(f.db, f.read, f.deps);
  for (const days of [2, 3]) {
    const due = addWorkingDays(lead.statusChangedAt, days, calendar);
    expect(workingHoursBetween(lead.statusChangedAt, due, calendar)).toBe(days * 24);
    for (const delta of edges) {
      at(due, delta);
      expect((await monitor.sweep()).failed).toBe(0);
      expect(messages().map(m => m.recipientUserId)).toEqual(['4', '3'].slice(0, days - 2 + Number(delta >= 0)));
    }
  }
  expect(messages()).toMatchObject([48, 72].map(hours => ({
    channel: 'feishu', eventType: 'status_change', actionUrl: '/crm/leads?leadId=' + lead.id,
    summary: expect.stringContaining(String(hours)),
  })));
  expect(await f.rows('SELECT status,version,owner_id FROM crm_leads'))
    .toEqual([{ status: 'assigned', version: lead.version, owner_id: 4 }]);
  expect(await f.rows("SELECT kind FROM crm_lead_events WHERE kind LIKE 'sla_%' ORDER BY id"))
    .toEqual([{ kind: 'sla_owner_reminder' }, { kind: 'sla_leader_reminder' }]);
});

it.each([14, 7])('L0-C03 delivers the %i workday warning only at its threshold', async days => {
  const monitor = createDealMonitor(f.db, f.read, f.deals, f.deps);
  const due = addWorkingDays(monday, days === 14 ? 14 : 1, calendar);
  const deal = await f.deal(4, days === 7 ? { expectedEndDate: addWorkingDays(due, 7, calendar).toISOString() } : {});
  for (const delta of edges) {
    at(due, delta);
    expect((await monitor.sweep()).health).toEqual({ sent: delta === 0 ? 1 : 0, failed: 0 });
  }
  expect(messages()).toMatchObject([{ recipientUserId: '4', objectId: 'deal-' + deal.id,
    title: days === 14 ? '商机停滞提醒' : '商机临期提醒' }]);
  expect(await f.stored(deal.id)).toMatchObject({ version: 1, owner_id: 4 });
});

it('L0-C05 holds private reminders from 21:00 through 09:04:59.999 and deduplicates the release', async () => {
  await f.account(4);
  await f.pg.exec("UPDATE crm_accounts SET created_at='2026-10-05T21:00:00+08:00'");
  for (const time of ['2026-12-27T21:00:00','2026-12-28T08:59:59','2026-12-28T09:00:00','2026-12-28T09:04:59.999']) {
    f.at(time + '+08:00');
    expect((await f.monitor.sweep()).reminders).toEqual({ sent: 0, failed: 0 });
  }
  expect(messages()).toEqual([]);
  f.at('2026-12-28T09:05:00+08:00');
  await f.monitor.sweep();
  await f.monitor.sweep();
  expect(messages()).toMatchObject([{ recipientUserId: '4', summary: expect.stringContaining('到期不会自动收回客户') }]);
});

it('releases the three-workday sample notice to its owner and rechecks delivery on replay', async () => {
  const app = { resourceManager: {}, acl: { use() {} } } as unknown as Plugin['app'];
  const bindings = notificationBindings(app);
  const feature = await prepare({ app, db: f.db }, f.read, f.deals, {}, f.deps.now);
  const delivered = vi.fn(async (_message: Readonly<NotificationMessage>) => 'sent' as const);
  bindings.channels.set('feishu', delivered);
  const unavailable = async (): Promise<never> => { throw new Error('Outside local delivery'); };
  bindings.service = {
    resolveEffectiveApprover: unavailable, resolveUserChannelIdentity: unavailable, upsertUserChannelIdentity: unavailable,
    dispatchDue: unavailable, handleApproval: unavailable,
    async send(input) {
      const owner = String(input.recipientUserId);
      const message = { ...input, id: input.dedupeKey, channel: input.channel!, recipientUserId: owner, effectiveRecipientUserId: owner };
      const result = await feature.reminders.deliver(message);
      return { id: message.id, status: result === 'sent' ? 'sent' : 'suppressed', retryCount: 0 };
    },
  };
  try {
    const config = await loadConfig(createAccountStore(f.db));
    const due = '2027-01-05';
    const trigger = reminderTime(due, config);
    expect(trigger).toEqual(new Date('2026-12-31T00:00:00+08:00'));
    const release = releaseTime(trigger, config);
    expect(release).toEqual(new Date('2026-12-31T09:05:00+08:00'));
    const dealId = (await f.deal(4)).id;
    const store = createAccountStore(f.db);
    const { attachmentPolicy } = createSamples(store, sampleAccess(f.db, f.read, store), f.deps.now);
    const file = { domain: reportDomain, entityType: reportType, entityId: dealId, visibility: 'domain' as const, id: 'synthetic-file' };
    for (const action of ['list', 'get', 'thumbnail', 'register'] as const) {
      const access = { action, source: 'session' as const };
      expect(await attachmentPolicy.canAccess({ ...access, userId: '4', roles: ['crm_sales'] }, file)).toBe(true);
      expect(await attachmentPolicy.canAccess({ ...access, userId: '9', roles: ['crm_global_viewer'] }, file)).toBe(false);
    }
    const ctx = httpContext('POST', 4, 'crm_sales', { dealId, kind: 'loan', model: 'L0-A', quantity: 1,
      assigneeId: '3', loanDate: '2026-12-28', expectedReturnDate: due });
    await feature.handlers.createDealSample(ctx, async () => {});
    const list = httpContext('GET', 9, 'crm_global_viewer', { dealId });
    await feature.handlers.listDealSamples(list, async () => {});
    expect(list.body).toMatchObject({ items: [{ model: '***' }] });
    expect(JSON.stringify(list.body)).not.toMatch(/reportId|assigneeId|L0-A/);
    for (const point of [trigger, release]) for (const delta of edges) {
      at(point, delta);
      expect(await feature.reminders.sweep()).toEqual({ sent: point === release && delta === 0 ? 1 : 0, failed: 0 });
    }
    expect(delivered.mock.calls).toMatchObject([[{ recipientUserId: '4', effectiveRecipientUserId: '4',
      actionUrl: '/crm/deals?dealId=' + dealId }]]);
    expect(await feature.reminders.deliver(delivered.mock.calls[0][0])).toBe('suppressed');
    expect(delivered).toHaveBeenCalledTimes(1);
    for (const [name, handler] of Object.entries(feature.handlers)) {
      if (/^(create|return|reschedule|demonstrate|bind)/.test(name)) {
        await expect(handler(httpContext('POST', 9, 'crm_global_viewer', { dealId }), async () => {}))
          .rejects.toMatchObject({ status: 403 });
      }
    }
    expect(await f.rows('SELECT version,status FROM crm_deal_samples')).toEqual([{ version: 1, status: 'loaned' }]);
  } finally {
    bindings.channels.clear();
    delete bindings.service;
    await f.pg.exec('DROP TABLE crm_deal_samples');
  }
});
