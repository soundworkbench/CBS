import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { crmMcpProvider, dealActions, guardResources, leadActions } from '../src/server/actions';
import { createDealMonitor } from '../src/server/deal-monitor';
import { deliveryTime, isPastDue } from '../src/server/deal-settings';
import { DEAL_COLLECTIONS } from '../src/server/schema';
import { dealFixture, httpContext, WON, type DealFixture, type Row } from './deal-fixture';

const denied = { status: 403 };
const conflict = (code: string) => ({ status: 409, code });
let f: DealFixture;
let monitor: ReturnType<typeof createDealMonitor>;
beforeAll(async () => {
  f = await dealFixture();
  monitor = createDealMonitor(f.db, f.read, f.deals, { notify: f.notify, now: () => f.state.clock });
}, 30_000);
beforeEach(() => f.reset());
afterAll(() => f.pg.close());

const block = async (dealId: string, input: Row = {}) => f.actions.createBlocker(await f.actor(4), {
  dealId, title: '接口协议待确认', targetDepartment: '研发', assigneeId: 20, dueDate: '2026-12-17', ...input,
});
const nudge = async (blockerId: string, by = 4) => f.actions.nudgeBlocker(await f.actor(by), { blockerId });
const messages = () => f.notify.mock.calls.map(([message]) => message);

describe('blockers', () => {
  it('sends one task to the assignee and a repeated click none', async () => {
    const deal = await f.deal(4);
    const { blocker, notice } = await block(deal.id);
    expect(notice).toEqual({ status: 'sent' });
    await expect(block(deal.id)).resolves.toMatchObject({ replayed: true, blocker: { id: blocker.id } });
    expect(messages()).toMatchObject([{ recipientUserId: '20', eventType: 'reminder', domain: 'crm', objectId: 'blocker-' + blocker.id }]);
    expect(messages()[0].summary).not.toContain(deal.name);
    await expect(block(deal.id, { title: '过期', dueDate: '2026-12-15' })).rejects.toMatchObject({ status: 400, code: 'DUE_DATE_PAST' });
    // Someone without the right to resolve it cannot be made responsible.
    await expect(block(deal.id, { assigneeId: 22 })).rejects.toMatchObject({ status: 403, code: 'ASSIGNEE_NOT_ELIGIBLE' });
    await expect(block(deal.id, { assigneeId: 99 })).rejects.toMatchObject({ code: 'ASSIGNEE_NOT_ELIGIBLE' });
  });

  it('shows a colleague the own tasks only and reports the result to the owner', async () => {
    const deal = await f.deal(4, { amount: 5_000 });
    const { blocker } = await block(deal.id);
    await block(deal.id, { title: '他人事项', assigneeId: 21 });
    f.notify.mockClear();
    const { items } = await f.actions.myBlockers(await f.guest(20), {});
    expect(items.map(item => item.id)).toEqual([blocker.id]);
    expect(Object.keys(items[0])).not.toContain('dealId');
    expect(JSON.stringify(items)).not.toContain(deal.name);
    await expect(f.actions.myBlockers(await f.guest(22), {})).rejects.toMatchObject(denied);

    const resolve = async (id: number, input: Row = {}) => f.actions.resolveBlocker(await f.guest(id), { blockerId: blocker.id, version: 1, resolution: '协议已确认', ...input });
    await expect(resolve(21)).rejects.toMatchObject(denied);
    await expect(resolve(7)).rejects.toMatchObject(denied);
    await expect(resolve(20, { resolution: ' ' })).rejects.toMatchObject({ status: 400, code: 'RESOLUTION_REQUIRED' });
    await expect(resolve(20, { version: 2 })).rejects.toMatchObject(conflict('VERSION_CONFLICT'));
    await expect(resolve(20)).resolves.toMatchObject({ blocker: { status: 'resolved', resolvedBy: '20' }, notice: { status: 'sent' } });
    expect(messages()).toMatchObject([{ recipientUserId: '4', eventType: 'status_change' }]);
    expect(messages()[0].summary).toContain('协议已确认');
    await expect(resolve(20, { version: 2 })).rejects.toMatchObject(conflict('STATUS_CONFLICT'));
  });

  it('opens a task to the delegate for as long as the delegation lasts', async () => {
    const { blocker } = await block((await f.deal(4)).id);
    const delegate = await f.guest(21);
    expect((await f.actions.myBlockers(delegate, {})).items).toHaveLength(0);
    f.state.delegates.set('20', '21');
    expect((await f.actions.myBlockers(delegate, {})).items.map(item => item.id)).toEqual([blocker.id]);
    f.state.delegates.clear();
    await expect(f.actions.resolveBlocker(delegate, { blockerId: blocker.id, version: 1, resolution: '代办' })).rejects.toMatchObject(denied);
    f.state.delegates.set('20', '21');
    await expect(f.actions.resolveBlocker(delegate, { blockerId: blocker.id, version: 1, resolution: '代办' })).resolves.toMatchObject({ blocker: { resolvedBy: '21' } });
  });

  it('nudges an overdue task once in 24 hours, whoever asks', async () => {
    const { blocker } = await block((await f.deal(4)).id);
    await expect(nudge(blocker.id)).rejects.toMatchObject(conflict('BLOCKER_NOT_OVERDUE'));
    f.at('2026-12-18T02:00:00Z');
    f.notify.mockClear();
    const settled = await Promise.allSettled([nudge(blocker.id), nudge(blocker.id, 3), nudge(blocker.id, 1)]);
    expect(settled.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    for (const item of settled) if (item.status === 'rejected') expect(item.reason).toMatchObject({ status: 429, code: 'NUDGE_LIMIT' });
    expect(messages()).toMatchObject([{ recipientUserId: '20', eventType: 'reminder' }]);
    f.at('2026-12-19T01:59:59Z');
    await expect(nudge(blocker.id)).rejects.toMatchObject({ status: 429 });
    f.at('2026-12-19T02:00:00Z');
    await expect(nudge(blocker.id)).resolves.toMatchObject({ notice: { status: 'sent' } });
    await expect(nudge(blocker.id, 7)).rejects.toMatchObject(denied);
  });

  it('holds a message of the night back until 09:05', async () => {
    const calendar = { utcOffsetMinutes: 480 };
    const release = (local: string) => deliveryTime(new Date(local + '+08:00'), calendar).toISOString();
    expect(release('2026-12-18T20:59:59')).toBe('2026-12-18T12:59:59.000Z');
    expect(release('2026-12-18T21:00:00')).toBe('2026-12-19T01:05:00.000Z');
    expect(release('2026-12-19T00:30:00')).toBe('2026-12-19T01:05:00.000Z');
    expect(release('2026-12-19T08:59:59')).toBe('2026-12-19T01:05:00.000Z');
    expect(release('2026-12-19T09:00:00')).toBe('2026-12-19T01:00:00.000Z');
    expect(isPastDue('2026-12-17T00:00:00Z', new Date('2026-12-17T15:59:59Z'), calendar)).toBe(false);
    expect(isPastDue('2026-12-17T00:00:00Z', new Date('2026-12-17T16:00:00Z'), calendar)).toBe(true);

    const { blocker } = await block((await f.deal(4)).id);
    f.notify.mockClear();
    f.at('2026-12-18T14:00:00Z');
    await expect(nudge(blocker.id)).resolves.toMatchObject({ notice: { status: 'deferred', deliverAt: '2026-12-19T01:05:00.000Z' } });
    await expect(nudge(blocker.id)).rejects.toMatchObject({ status: 429 });
    for (const early of ['2026-12-18T20:00:00Z', '2026-12-19T01:04:00Z']) {
      f.at(early);
      await monitor.sweep();
    }
    expect(f.notify).not.toHaveBeenCalled();
    f.at('2026-12-19T01:05:00Z');
    await expect(monitor.sweep()).resolves.toMatchObject({ notices: { sent: 1, failed: 0 } });
    await monitor.sweep();
    expect(messages()).toMatchObject([{ recipientUserId: '20', title: '工程卡点超期催办' }]);
  });

  it('repeats a failed message with the same key and drops one that is settled', async () => {
    f.notify.mockRejectedValueOnce(new Error('offline'));
    const deal = await f.deal(4);
    await expect(block(deal.id)).resolves.toMatchObject({ notice: { status: 'queued' } });
    await monitor.sweep();
    await monitor.sweep();
    expect(messages()).toHaveLength(2);
    expect(messages()[0].dedupeKey).toBe(messages()[1].dedupeKey);

    f.at('2026-12-18T14:00:00Z');
    const [{ id }] = await f.rows('SELECT id FROM crm_deal_blockers');
    await nudge(String(id));
    // The owner of the deal settles it, so nobody has to be told in the morning.
    await f.actions.resolveBlocker(await f.guest(4), { blockerId: String(id), version: 1, resolution: '不再需要' });
    f.notify.mockClear();
    f.at('2026-12-19T02:00:00Z');
    await monitor.sweep();
    expect(f.notify).not.toHaveBeenCalled();
  });
});

describe('health', () => {
  it('writes to the owner alone after 14 working days and again after 72 hours', async () => {
    const deal = await f.deal(4);
    // Fourteen working days after Wednesday the 16th at 10:00 is Tuesday the 5th.
    f.at('2027-01-05T01:59:00Z');
    await monitor.sweep();
    expect(f.notify).not.toHaveBeenCalled();
    f.at('2027-01-05T02:00:00Z');
    await expect(monitor.sweep()).resolves.toMatchObject({ health: { sent: 1, failed: 0 } });
    await monitor.sweep();
    expect(messages()).toMatchObject([{ recipientUserId: '4', eventType: 'status_change', title: '商机停滞提醒', channel: 'feishu' }]);
    f.at('2027-01-08T01:59:00Z');
    await monitor.sweep();
    expect(messages()).toHaveLength(1);
    f.at('2027-01-08T02:00:00Z');
    await monitor.sweep();
    expect(messages()).toHaveLength(2);
    expect(messages()[0].dedupeKey).not.toBe(messages()[1].dedupeKey);
    expect(await f.stored(deal.id)).toMatchObject({ version: 1 });
    await expect(f.actions.listDeals(await f.actor(4), { health: 'stagnant' })).resolves.toMatchObject({ total: 1, items: [{ health: { stagnant: true, closing: false } }] });
  });

  it('follows the shared calendar and the configured thresholds', async () => {
    await f.deal(4);
    f.at('2027-01-05T02:00:00Z');
    await f.configure('platform', 'work_calendar', { utcOffsetMinutes: 480, holidays: ['2027-01-01'], workdays: [] });
    await monitor.sweep();
    expect(f.notify).not.toHaveBeenCalled();
    await f.configure('platform', 'work_calendar', { utcOffsetMinutes: 480, holidays: ['2027-01-01'], workdays: ['2026-12-19'] });
    await monitor.sweep();
    expect(messages()).toHaveLength(1);
  });

  it('warns 7 working days before the closing date and stays silent at night or after the end', async () => {
    const due = await f.deal(4, { expectedEndDate: '2026-12-25' });
    await f.deal(4, { expectedEndDate: '2026-12-28' });
    f.at('2026-12-16T14:00:00Z');
    await monitor.sweep();
    expect(f.notify).not.toHaveBeenCalled();
    f.at('2026-12-16T02:00:00Z');
    await monitor.sweep();
    expect(messages()).toMatchObject([{ title: '商机临期提醒', objectId: 'deal-' + due.id }]);
    const closed = await f.advance(4, await f.negotiated(4), 'won', WON);
    f.notify.mockClear();
    f.at('2027-03-02T02:00:00Z');
    await monitor.sweep();
    expect(messages().map(message => message.objectId)).not.toContain('deal-' + closed.id);
  });

  it('skips an owner without access, limits a backlog and tries a failure again', async () => {
    for (let i = 0; i < 12; i++) await f.deal(4, { accountId: i ? (await f.rows('SELECT id FROM crm_accounts'))[0].id : undefined });
    await f.deal(8);
    f.at('2027-01-05T02:00:00Z');
    f.state.tables.crm_user_scope_ext.find(row => row.user_id === 8)!.enabled = false;
    const mobile = ['138', '0013', '8000'].join('');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    f.notify.mockRejectedValueOnce(Object.assign(new Error('offline ' + mobile), { code: 'ECONNRESET' }));
    try {
      await expect(monitor.sweep()).resolves.toMatchObject({ health: { sent: 10, failed: 1 } });
      expect(warn).toHaveBeenCalledTimes(1);
      const line = warn.mock.calls[0].join(' ');
      expect(line).toContain('Error [ECONNRESET] offline');
      expect(line).not.toContain(mobile);
    } finally {
      warn.mockRestore();
    }
    expect(new Set(messages().map(message => message.recipientUserId))).toEqual(new Set(['4']));
    await monitor.sweep();
    expect(messages()).toHaveLength(11);
    f.at('2027-01-06T02:00:01Z');
    await expect(monitor.sweep()).resolves.toMatchObject({ health: { sent: 2, failed: 0 } });
  });
});

describe('timeline', () => {
  it('shares notes between deal and customer by their event key', async () => {
    const seller = await f.actor(4);
    const lead = await f.lead(4);
    const { dealId } = await f.leads.convertToDeal(seller, { leadId: lead.id, version: 1, eventKey: 'convert-key' });
    const accountId = (await f.leads.leadGet(seller, { leadId: lead.id })).lead.accountId!;
    const add = (input: Row) => f.actions.addTimelineNote(seller, { note: '已电话沟通', ...input });
    await expect(add({ dealId, eventKey: 'call-0001' })).resolves.toMatchObject({ accountId, replayed: false });
    await expect(add({ accountId, eventKey: 'call-0001' })).resolves.toMatchObject({ replayed: true });
    await expect(add({ accountId, eventKey: 'visit-0001' })).resolves.toMatchObject({ replayed: false });
    await expect(add({ dealId, eventKey: 'visit-0001' })).resolves.toMatchObject({ replayed: true });
    await expect(add({ dealId, eventKey: 'visit-0001', note: '另一内容' })).rejects.toMatchObject(conflict('EVENT_KEY_CONFLICT'));
    // The lead has recorded this event already.
    await expect(add({ dealId, eventKey: 'convert-key' })).resolves.toMatchObject({ replayed: true });

    for (const target of [{ dealId }, { accountId }]) {
      const keys = (await f.actions.timeline(seller, target)).items.map(item => item.eventKey);
      expect(new Set(keys).size).toBe(keys.length);
      expect(keys).toEqual(expect.arrayContaining(['call-0001', 'visit-0001', 'convert-key']));
    }
    expect((await f.rows('SELECT last_follow_at FROM crm_accounts'))[0].last_follow_at).toEqual(f.state.clock);
    await expect(f.actions.timeline(seller, { dealId, accountId })).rejects.toMatchObject({ status: 400 });
    await expect(f.actions.timeline(await f.actor(7), { accountId })).rejects.toMatchObject(denied);
  });

  it('keeps notes and changes of a foreign deal away from a reader of the customer', async () => {
    const deal = await f.deal(4);
    await f.actions.addTimelineNote(await f.actor(4), { dealId: deal.id, eventKey: 'secret-note', note: '底价策略' });
    await f.accounts.setCollaborator(await f.actor(4), { accountId: deal.accountId, userId: 7, accessLevel: 'readonly' });
    const { items } = await f.actions.timeline(await f.actor(7), { accountId: deal.accountId });
    expect(items).toEqual([]);
  });

  it('sums up open deals and the latest note per customer, for those who may read the deal', async () => {
    f.state.tables.users.find(row => row.id === 4)!.nickname = '示例销售';
    const deal = await f.deal(4, { amount: 5_000 });
    await f.deal(4, { accountId: deal.accountId, amount: 2_500 });
    await f.actions.addTimelineNote(await f.actor(4), { dealId: deal.id, eventKey: 'digest-0001', note: '已确认  测试方案' });
    await f.accounts.setCollaborator(await f.actor(4), { accountId: deal.accountId, userId: 7, accessLevel: 'readonly' });
    const seen = async (id: number) =>
      (await f.accounts.listAccounts(await f.actor(id), {})).items.find(item => item.id === deal.accountId);
    const digest = { openDeals: { count: 2, amount: 7_500 }, lastNote: '已确认 测试方案', lastNoteBy: '示例销售' };
    expect(await seen(4)).toMatchObject(digest);
    await expect(f.accounts.getAccount(await f.actor(4), { accountId: deal.accountId })).resolves.toMatchObject({ account: digest });
    expect(await seen(7)).toMatchObject({ openDeals: { count: 0, amount: 0 }, lastNote: null, lastNoteBy: null });
    // Without the right to read deals there is nothing to sum up, yet the list stays available.
    await f.configure('platform', 'rbac_policies', { rules: [] });
    expect(await seen(4)).toMatchObject({ openDeals: null, lastNote: null });
  });

  it('allows self-retracting a timeline note within 30 minutes and rejects foreign or expired retracts', async () => {
    const seller = await f.actor(4);
    const deal = await f.deal(4);
    await f.actions.addTimelineNote(seller, { accountId: deal.accountId, eventKey: 'retract-ok', note: '临时跟进记录' });
    const before = await f.actions.timeline(seller, { accountId: deal.accountId });
    const added = before.items.find(item => item.eventKey === 'retract-ok');
    expect(added?.retractable).toBe(true);

    // Another member cannot retract someone else's note
    const admin = await f.actor(1);
    await expect(
      f.actions.retractTimelineNote(admin, { accountId: deal.accountId, eventKey: 'retract-ok' }),
    ).rejects.toMatchObject({ status: 403, code: 'CRM_ACTION_DENIED' });

    // Author retracts within 30 minutes -> hidden from timeline
    const retracted = await f.actions.retractTimelineNote(seller, { accountId: deal.accountId, eventKey: 'retract-ok' });
    expect(retracted).toMatchObject({ accountId: deal.accountId, eventKey: 'retract-ok', retracted: true, replayed: false });
    const after = await f.actions.timeline(seller, { accountId: deal.accountId });
    expect(after.items.some(item => item.eventKey === 'retract-ok')).toBe(false);

    // Past 30 minutes -> 409 RETRACT_WINDOW_EXPIRED
    await f.actions.addTimelineNote(seller, { accountId: deal.accountId, eventKey: 'retract-late', note: '超时跟进记录' });
    f.state.clock = new Date(f.state.clock.getTime() + 31 * 60_000);
    await expect(
      f.actions.retractTimelineNote(seller, { accountId: deal.accountId, eventKey: 'retract-late' }),
    ).rejects.toMatchObject({ status: 409, code: 'RETRACT_WINDOW_EXPIRED' });
  });

  it('enforces deal scope and excludes retracted notes in askAccountAi', async () => {
    const seller = await f.actor(4);
    const deal = await f.deal(4);
    await f.actions.addTimelineNote(seller, { accountId: deal.accountId, eventKey: 'acct-public-note', note: '客户公开跟进' });
    f.state.clock = new Date(f.state.clock.getTime() + 1_000);
    await f.actions.addTimelineNote(seller, { dealId: deal.id, eventKey: 'deal-secret-note', note: '底价保密策略' });
    await f.accounts.setCollaborator(seller, { accountId: deal.accountId, userId: 7, accessLevel: 'readonly' });

    // Owner sees the latest deal-scoped note
    const ownerReply = await f.accounts.askAccountAi(seller, { accountId: deal.accountId, question: '近况如何' });
    expect(ownerReply.answer).toContain('底价保密策略');

    // Collaborator can read the account and has deal.read, but deal is out of dealScope -> must not see deal note, sees account-level note instead
    const collabReply = await f.accounts.askAccountAi(await f.actor(7), { accountId: deal.accountId, question: '近况如何' });
    expect(collabReply.answer).not.toContain('底价保密策略');
    expect(collabReply.answer).toContain('客户公开跟进');

    // Retracted note must not appear in askAccountAi for either author or another readable member
    f.state.clock = new Date(f.state.clock.getTime() + 1_000);
    await f.actions.addTimelineNote(seller, { accountId: deal.accountId, eventKey: 'acct-retracted-note', note: '误发敏感跟进' });
    await f.actions.retractTimelineNote(seller, { accountId: deal.accountId, eventKey: 'acct-retracted-note' });

    const ownerAfterRetract = await f.accounts.askAccountAi(seller, { accountId: deal.accountId, question: '近况如何' });
    expect(ownerAfterRetract.answer).not.toContain('误发敏感跟进');
    expect(ownerAfterRetract.answer).toContain('底价保密策略');

    const collabAfterRetract = await f.accounts.askAccountAi(await f.actor(7), { accountId: deal.accountId, question: '近况如何' });
    expect(collabAfterRetract.answer).not.toContain('误发敏感跟进');
    expect(collabAfterRetract.answer).not.toContain('底价保密策略');
    expect(collabAfterRetract.answer).toContain('客户公开跟进');
  });
});

describe('HTTP', () => {
  const next = vi.fn(async () => {});
  const actions = () => dealActions(f.read, f.colleague, f.deals);

  it('answers anonymous requests with 401 and foreign, forged or previewed ones with 403', async () => {
    const reads = ['dealMetadata', 'listDeals', 'dealBoard', 'getDeal', 'searchDeals', 'timeline', 'myBlockers'];
    const entries = Object.entries(actions());
    expect(entries).toHaveLength(21);
    for (const [name, handler] of entries) {
      const method = reads.includes(name) ? 'GET' : 'POST';
      await expect(handler(httpContext(method), next), name).rejects.toMatchObject({ status: 401 });
      await expect(handler(httpContext(method, 4, 'crm_admin'), next), name).rejects.toMatchObject(denied);
      await expect(handler(httpContext(method === 'GET' ? 'POST' : 'GET', 4), next), name).rejects.toMatchObject({ status: 405 });
      const key = httpContext(method, 4);
      key.state.isApiKey = true;
      await expect(handler(key, next), name).rejects.toMatchObject(denied);
      if (method === 'GET') continue;
      const viewed = httpContext('POST', 4);
      viewed.state.impersonating = true;
      await expect(handler(viewed, next), name).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
    }
    for (const { name } of DEAL_COLLECTIONS) {
      for (const resourceName of [name, 'users.' + name]) {
        const direct = httpContext('GET', 1, 'crm_admin');
        direct.action = { resourceName };
        await expect(guardResources(direct, next)).rejects.toMatchObject(denied);
        const anonymous = httpContext('GET');
        anonymous.action = { resourceName };
        await expect(guardResources(anonymous, next)).rejects.toMatchObject({ status: 401 });
      }
    }
    expect(next).not.toHaveBeenCalled();
  });

  it('serves members, engineers without a sales role and previews', async () => {
    const account = await f.account(4);
    const post = httpContext('POST', 4, 'crm_sales', { accountId: account.id, name: '接口示例', eventKey: 'http-create', amount: '10' });
    await actions().createDeal(post, next);
    const { deal } = post.body as { deal: { id: string } };
    await block(deal.id);
    const mine = httpContext('GET', 20, 'rd_member');
    await actions().myBlockers(mine, next);
    expect((mine.body as { items: unknown[] }).items).toHaveLength(1);
    await expect(actions().listDeals(httpContext('GET', 20, 'rd_member'), next)).rejects.toMatchObject(denied);
    // A host administrator without a sales role keeps out of the records.
    await expect(actions().listDeals(httpContext('GET', 22, 'admin'), next)).rejects.toMatchObject(denied);

    await f.actions.starDeal(await f.actor(4), { dealId: deal.id, starred: true });
    const preview = httpContext('GET', 1, 'crm_admin', { previewUserId: '4' });
    await actions().listDeals(preview, next);
    expect(preview.body).toMatchObject({ total: 1, items: [{ id: deal.id, starred: false }] });
    const metadata = httpContext('GET', 9, 'crm_viewer');
    await actions().dealMetadata(metadata, next);
    expect(metadata.body).toMatchObject({ actions: ['deal.read', 'deal.mcp_read'], views: ['personal'], settings: { health: { stagnantWorkdays: 14 } } });
  });

  it('offers the conversion on the lead page only while the policy allows it', async () => {
    const offered = async () => {
      const ctx = httpContext('GET', 4);
      await leadActions(f.read, f.leads, f.deals.canConvert).leadMetadata(ctx, next);
      return (ctx.body as { capabilities: { convertToDeal: boolean } }).capabilities.convertToDeal;
    };
    expect(await offered()).toBe(true);
    await f.configure('platform', 'rbac_policies', { rules: [] });
    expect(await offered()).toBe(false);
  });
});

describe('tools', () => {
  const call = (name: string, args: Record<string, unknown>, userId = 4, roles = ['crm_sales']) => {
    const registry = createMcpRegistry();
    registry.register(crmMcpProvider(f.read, f.deals));
    const actor = { userId: String(userId), roles } as unknown as McpToolActor;
    const resolution = registry.resolveTool(name, actor);
    if (resolution.status !== 'ok') return Promise.reject(Object.assign(new Error(resolution.status), denied));
    return resolution.tool.execute(args, { actor, signal: new AbortController().signal });
  };

  it('changes a stage after an explicit confirmation only', async () => {
    const deal = await f.deal(4, { amount: 100 });
    const input = { deal_id: deal.id, version: 1, to_stage: 'solution' };
    for (const explicit_confirm of [undefined, false, 'true', 1]) {
      await expect(call('crm_deals_advance', { ...input, explicit_confirm })).rejects.toMatchObject(conflict('CONFIRMATION_REQUIRED'));
    }
    expect(await f.stored(deal.id)).toMatchObject({ stage: 'discovery', version: 1 });
    await expect(call('crm_deals_advance', { ...input, explicit_confirm: true }, 7)).rejects.toMatchObject(denied);
    await expect(call('crm_deals_advance', { ...input, explicit_confirm: true }, 9, ['crm_viewer'])).rejects.toMatchObject(denied);
    await expect(call('crm_deals_advance', { ...input, explicit_confirm: true })).resolves.toEqual({ id: deal.id, stage: 'solution', probability: 30, version: 2 });
    await expect(call('crm_deals_advance', { ...input, to_stage: 'discovery', explicit_confirm: true })).rejects.toMatchObject(conflict('VERSION_CONFLICT'));
  });

  it('returns masked projections within the scope of the key owner', async () => {
    const deal = await f.deal(4, { amount: 1_234_567, requirementSummary: '内部需求' });
    const answers = JSON.stringify([await call('crm_deals_search', { keyword: '示例' }), await call('crm_deals_get', { deal_id: deal.id })]);
    for (const secret of [deal.name, '1234567', '内部需求', '示例客户', 'accountId']) expect(answers).not.toContain(secret);
    await expect(call('crm_deals_search', { keyword: '示例' }, 7)).resolves.toEqual({ items: [] });
    await expect(call('crm_deals_get', { deal_id: deal.id }, 7)).rejects.toMatchObject(denied);
    await expect(call('crm_deals_get', { deal_id: deal.id }, 20, ['rd_member'])).rejects.toMatchObject(denied);
    await f.pg.exec('DELETE FROM wb_platform_configs');
    await expect(call('crm_deals_search', { keyword: '示例' })).rejects.toMatchObject(denied);
  });

  it('shares the 24 hour limit with the page', async () => {
    const { blocker } = await block((await f.deal(4)).id);
    f.at('2026-12-18T02:00:00Z');
    await nudge(blocker.id);
    await expect(call('crm_deals_nudge_blocker', { blocker_id: blocker.id })).rejects.toMatchObject(conflict('CONFIRMATION_REQUIRED'));
    await expect(call('crm_deals_nudge_blocker', { blocker_id: blocker.id, explicit_confirm: true })).rejects.toMatchObject({ status: 429, code: 'NUDGE_LIMIT' });
  });
});
