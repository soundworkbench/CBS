import type { ActionContext } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMcpRegistry } from '../../workbench-shell/src/shared/server-registry';
import { crmMcpProvider, guardResources, poolActions } from '../src/server/actions';
import { buildPoolDdlStatements, ensureCrmSchema, POOL_COLLECTIONS, verifyPoolSchema } from '../src/server/schema';
import { httpContext, type Row } from './deal-fixture';
import { handle, mail, mobile, poolFixture, poolRules, toolActor, type PoolFixture } from './pool-fixture';

const denied = { status: 403 };
let f: PoolFixture;
beforeAll(async () => { f = await poolFixture(); }, 30_000);
beforeEach(() => f.start());
afterAll(() => f.pg.close());

describe('schema', () => {
  it('keeps three tables with seven named indexes and a trigger on every repeat', async () => {
    const names = ['pk_crm_pool_records', 'idx_crm_pool_records_status_time', 'pk_crm_pool_cooldowns', 'pk_crm_pool_events',
      'uq_crm_pool_events_key', 'idx_crm_pool_events_action_time', 'idx_crm_pool_events_user_time'];
    expect(POOL_COLLECTIONS.flatMap(table => [table.pkName, ...table.indexes.map(index => index.name)])).toEqual(names);
    expect(names.every(name => Buffer.byteLength(name) <= 55 && name === name.toLowerCase())).toBe(true);
    for (let round = 0; round < 2; round++) for (const sql of buildPoolDdlStatements()) await f.pg.query(sql);
    const found = await f.rows("SELECT indexname FROM pg_indexes WHERE tablename LIKE 'crm_pool_%' AND tablename <> 'crm_pool_rules'");
    expect(found.map(row => row.indexname).sort()).toEqual([...names].sort());
    await expect(verifyPoolSchema(f.db)).resolves.toBeUndefined();
  });

  it('refuses every change to the events with 42501 and notices a disabled trigger', async () => {
    await f.pooled();
    for (const sql of ["UPDATE crm_pool_events SET action = 'x'", 'DELETE FROM crm_pool_events', 'TRUNCATE crm_pool_events']) {
      await expect(f.pg.exec(sql)).rejects.toMatchObject({ code: '42501' });
    }
    expect(await f.events('return')).toHaveLength(1);
    await f.pg.exec('ALTER TABLE crm_pool_events DISABLE TRIGGER USER');
    await expect(verifyPoolSchema(f.db)).rejects.toThrow('CRM_POOL_SCHEMA_INVALID');
    await ensureCrmSchema(f.db);
    await f.pg.exec('ALTER TABLE crm_pool_events ENABLE TRIGGER USER; DROP INDEX uq_crm_pool_events_key; ' +
      'CREATE INDEX uq_crm_pool_events_key ON crm_pool_events (event_key)');
    await expect(verifyPoolSchema(f.db)).rejects.toThrow('uq_crm_pool_events_key');
    await f.pg.exec('DROP INDEX uq_crm_pool_events_key');
    await ensureCrmSchema(f.db);
    await expect(verifyPoolSchema(f.db)).resolves.toBeUndefined();
  });
});

describe('return', () => {
  it('belongs to the owner alone and needs a reason', async () => {
    const account = await f.account(4);
    for (const other of [1, 3, 5]) await expect(f.giveBack(other, account)).rejects.toMatchObject(denied);
    await expect(f.giveBack(4, account, { reason: undefined })).rejects.toMatchObject({ status: 400, code: 'REASON_REQUIRED' });
    await expect(f.giveBack(4, account, { reason: 'because' })).rejects.toMatchObject({ status: 400 });
    await expect(f.giveBack(4, { ...account, version: 9 })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    expect(await f.stored(account.id)).toMatchObject({ version: 1 });
  });

  it('is refused by both locks and by an open deal, with a sentence, a date and an entry of its own', async () => {
    const recent = await f.account(4);
    await f.set(recent.id, "last_deal_at = '2025-01-10T00:00:00Z', historical_deal_amount = 1000");
    await expect(f.giveBack(4, recent)).rejects.toMatchObject({
      status: 400, code: 'RECENT_DEAL_PROTECTED', message: expect.stringContaining('2027-01-10'), detail: { protectedUntil: '2027-01-10' },
    });
    const overseas = await f.account(4);
    await f.set(overseas.id, 'has_overseas_deal = TRUE');
    const unknown = await f.account(4);
    await f.set(unknown.id, "region_code = 'north'");
    for (const account of [overseas, unknown]) await expect(f.giveBack(4, account)).rejects.toMatchObject({ status: 400, code: 'OVERSEAS_ISOLATED' });
    const gap = await f.account(4);
    await f.set(gap.id, 'historical_deal_amount = 1000');
    await expect(f.giveBack(4, gap)).rejects.toMatchObject({ status: 400, code: 'LEDGER_INCOMPLETE' });
    const deal = await f.deal(4);
    await expect(f.giveBack(4, { id: deal.accountId, version: 1 })).rejects.toMatchObject({ status: 400, code: 'OPEN_DEAL' });
    expect((await f.events('blocked')).map(row => (row.detail as Row).code))
      .toEqual(['RECENT_DEAL_PROTECTED', 'OVERSEAS_ISOLATED', 'OVERSEAS_ISOLATED', 'LEDGER_INCOMPLETE', 'OPEN_DEAL']);
    expect(await f.events('return')).toHaveLength(0);
    expect(await f.stored(recent.id)).toMatchObject({ owner_id: 4 });
    // One day after the protection has run out.
    f.at('2027-01-11T02:00:00Z');
    await f.synced();
    await expect(f.giveBack(4, recent)).resolves.toMatchObject({ accountId: recent.id });
  });

  it('pauses while the ledger is missing, interrupted or older than a day', async () => {
    const account = await f.account(4);
    const paused = { status: 503, code: 'POOL_ENTRY_PAUSED' };
    await f.synced('completed', '2026-12-15T01:59:00Z');
    await expect(f.giveBack(4, account)).rejects.toMatchObject(paused);
    await f.synced('failed');
    await expect(f.giveBack(4, account)).rejects.toMatchObject(paused);
    await f.pg.exec('ALTER TABLE ont_sync_runs RENAME TO ont_sync_runs_away');
    try {
      await expect(f.giveBack(4, account)).rejects.toMatchObject(paused);
    } finally {
      await f.pg.exec('ALTER TABLE ont_sync_runs_away RENAME TO ont_sync_runs');
    }
    await f.synced();
    await expect(f.giveBack(4, account)).resolves.toMatchObject({ version: 1 });
  });

  it('closes the file, its contacts and its leads for everybody at once', async () => {
    const account = await f.account(4);
    const lead = await f.lead(4, { phone: mobile });
    await f.pg.query('UPDATE crm_leads SET account_id = $1 WHERE id = $2', [account.id, lead.id]);
    const { contact } = await f.accounts.createContact(await f.actor(4), { accountId: account.id, name: '示例联系人', phone: mobile });
    await f.accounts.setCollaborator(await f.actor(4), { accountId: account.id, userId: '5', accessLevel: 'collaborate' });
    await f.accounts.revealContact(await f.actor(4), { contactId: contact.id });
    await f.giveBack(4, account);
    for (const id of [1, 3, 4, 5]) {
      const actor = await f.actor(id);
      await expect(f.accounts.getAccount(actor, { accountId: account.id })).rejects.toMatchObject(denied);
      await expect(f.accounts.listContacts(actor, { accountId: account.id })).rejects.toMatchObject(denied);
      await expect(f.accounts.revealContact(actor, { contactId: contact.id })).rejects.toMatchObject(denied);
      await expect(f.leads.leadGet(actor, { leadId: lead.id })).rejects.toMatchObject(denied);
      expect((await f.accounts.listAccounts(actor, {})).total).toBe(0);
    }
    expect((await f.leads.leadList(await f.actor(1), { view: 'management' })).total).toBe(0);
    // The number is known to be taken, but not by whom.
    expect(await f.accounts.matchPhone(mobile)).toEqual({});
    const check = await f.leads.dedupCheck(await f.actor(1), { phone: mobile });
    expect(check.sources[0]).toMatchObject({ matched: true, masked: true, reference: null });

    const [{ version }] = (await f.pool.listPool(await f.actor(5), {})).items;
    await f.claim(5, { accountId: account.id, version });
    await expect(f.leads.leadGet(await f.actor(4), { leadId: lead.id })).rejects.toMatchObject(denied);
    await expect(f.leads.leadGet(await f.actor(5), { leadId: lead.id })).resolves.toMatchObject({ lead: { phone: mobile } });
  });
});

describe('browsing', () => {
  it('shows full company name on every way in while keeping contacts and notes Zero-PII', async () => {
    const { accountId, contactId, account } = await f.pooled();
    const actor = await f.actor(5);
    const list = await f.pool.listPool(actor, { keyword: account.name });
    expect(list).toMatchObject({
      total: 1,
      items: [{ accountId, name: account.name, contactCount: 1, dealBand: '无历史成交', reasonLabel: '客户暂无需求', version: 1, claimableAt: null }],
    });
    expect(list.items[0].name).not.toContain('***');
    const returnedList = await f.pool.listPool(await f.actor(4), { keyword: account.name });
    expect(returnedList.items[0].claimableAt).toBeTruthy();

    const registry = createMcpRegistry();
    registry.register(crmMcpProvider(f.read, f.deals, f.service));
    const tool = (name: string, args: Row) => {
      const who = toolActor(5, ['crm_sales']);
      const found = registry.resolveTool(name, who);
      if (found.status !== 'ok') throw new Error(found.status);
      return found.tool.execute(args, { actor: who, signal: new AbortController().signal });
    };
    const detail = await f.pool.getPoolAccount(actor, { accountId });
    expect(detail.item.name).toBe(account.name);
    const search = await tool('crm_pool_search', { keyword: '示例' });
    const fetched = await tool('crm_pool_get', { account_id: accountId });
    const answers = JSON.stringify([list, detail, await f.pool.listPool(await f.actor(1), {}), search, fetched]);
    expect(answers).toContain(account.name);
    for (const secret of [mobile, mobile.slice(-4), mail, handle, '示例联系人']) expect(answers).not.toContain(secret);
    for (const key of ['phone', 'mobile', 'wechat', 'email', 'imHandle', 'recording', 'requirementSummary']) expect(answers).not.toContain('"' + key);
    for (const keyword of [mobile, mail]) await expect(f.pool.listPool(actor, { keyword })).rejects.toMatchObject({ status: 400, code: 'CONTACT_DATA_FORBIDDEN' });
    expect((await f.pool.listPool(actor, { keyword: handle })).total).toBe(0);

    await expect(tool('crm_pool_claim', { account_id: accountId, version: 1 })).rejects.toMatchObject({ status: 409, code: 'CONFIRMATION_REQUIRED' });
    const claimed = await tool('crm_pool_claim', { account_id: accountId, version: 1, explicit_confirm: true });
    expect(claimed).toMatchObject({ accountId, quota: { holding: 1, claimedThisMonth: 1 } });
    await expect(f.accounts.revealContact(actor, { contactId })).resolves.toMatchObject({ phone: mobile });
    await expect(f.accounts.revealContact(await f.actor(4), { contactId })).rejects.toMatchObject(denied);
    await expect(tool('crm_pool_return', { account_id: accountId, version: (claimed as { accountVersion: number }).accountVersion, reason: 'no_budget', explicit_confirm: true }))
      .resolves.toMatchObject({ accountId });
  });

  it('keeps to region, product line and market in every read', async () => {
    const { accountId, version } = await f.pooled();
    await expect(f.pool.getPoolAccount(await f.actor(8), { accountId })).rejects.toMatchObject(denied);
    await expect(f.claim(8, { accountId, version })).rejects.toMatchObject(denied);
    expect((await f.pool.listPool(await f.actor(8), {})).total).toBe(0);
    await f.set(accountId, "product_line = 'beta'");
    expect((await f.pool.listPool(await f.actor(7), {})).total).toBe(0);
    await expect(f.claim(7, { accountId, version })).rejects.toMatchObject(denied);
    expect((await f.pool.listPool(await f.actor(5), {})).total).toBe(1);
    // A line switched off in the shared catalog is closed for everybody.
    await f.configure('platform', 'product_lines', { items: [{ code: 'alpha', label: '甲线', enabled: true, order: 1 }, { code: 'beta', label: '乙线', enabled: false, order: 2 }] });
    expect((await f.pool.listPool(await f.actor(5), {})).total).toBe(0);
    await f.set(accountId, "product_line = 'alpha', has_overseas_deal = TRUE");
    expect((await f.pool.listPool(await f.actor(1), {})).total).toBe(0);
    await expect(f.pool.getPoolAccount(await f.actor(1), { accountId })).rejects.toMatchObject(denied);
    await expect(f.claim(5, { accountId, version })).rejects.toMatchObject(denied);
    await expect(f.pool.assignPoolAccount(await f.actor(1), { accountId, version, ownerId: '5' })).rejects.toMatchObject(denied);
  });
});

describe('claim', () => {
  it('goes to one of two members, locks the member first and commits everything together', async () => {
    const { accountId, version } = await f.pooled();
    f.state.statements.length = 0;
    const results = await Promise.allSettled([f.claim(5, { accountId, version }), f.claim(7, { accountId, version })]);
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({
      reason: { status: 409, code: 'POOL_ALREADY_CLAIMED', message: expect.stringContaining('已被认领') },
    });
    const locks = f.state.statements.filter(sql => sql.endsWith('FOR UPDATE'));
    expect(locks[0]).toContain('crm_user_scope_ext');
    expect(locks.findIndex(sql => sql.includes('crm_accounts'))).toBeGreaterThan(0);
    const [event] = await f.events('claim');
    expect(await f.stored(accountId)).toMatchObject({ owner_id: event.user_id });
    expect(await f.events('claim')).toHaveLength(1);
    expect(await f.rows("SELECT * FROM sw_governance_audit_logs WHERE action = 'crm.pool.claim'")).toHaveLength(1);
  });

  it('rolls back completely when the audit entry cannot be written', async () => {
    const { accountId, version } = await f.pooled();
    await f.pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO sw_logs_away');
    try {
      await expect(f.claim(5, { accountId, version })).rejects.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    } finally {
      await f.pg.exec('ALTER TABLE sw_logs_away RENAME TO sw_governance_audit_logs');
    }
    expect(await f.stored(accountId)).toMatchObject({ owner_id: 0 });
    expect(await f.events('claim')).toHaveLength(0);
    await expect(f.claim(5, { accountId, version })).resolves.toMatchObject({ account: { ownerId: '5' } });
  });

  it('respects holdings, the month and the cooldown and says what is left', async () => {
    const [first, second] = [await f.pooled(), await f.pooled()];
    await expect(f.claim(4, first)).rejects.toMatchObject({ status: 400, code: 'CLAIM_COOLDOWN', message: expect.stringContaining('还剩 30 天') });
    await f.policy({ holdingLimit: 1 });
    await f.claim(5, first);
    await expect(f.claim(5, second)).rejects.toMatchObject({ status: 400, code: 'HOLDING_LIMIT', message: expect.stringContaining('剩余额度 0') });
    await f.policy({ monthlyClaimLimit: 1 });
    await expect(f.claim(5, second)).rejects.toMatchObject({ status: 400, code: 'MONTHLY_CLAIM_LIMIT' });
    // The month turns at midnight local time, eight hours ahead.
    f.at('2026-12-31T15:59:00Z');
    await expect(f.claim(5, second)).rejects.toMatchObject({ code: 'MONTHLY_CLAIM_LIMIT' });
    f.at('2026-12-31T16:01:00Z');
    await expect(f.claim(5, second)).resolves.toMatchObject({ quota: { claimedThisMonth: 1, holding: 2, monthlyLeft: 0 } });
    expect((await f.events('blocked')).map(row => row.user_id)).toEqual([4, 5, 5, 5]);
  });

  it('is refused for a sale that arrived after the customer had entered', async () => {
    const { accountId, version } = await f.pooled();
    await f.set(accountId, "last_deal_at = '2026-12-01T00:00:00Z', historical_deal_amount = 5");
    expect((await f.pool.listPool(await f.actor(5), {})).total).toBe(0);
    await expect(f.claim(5, { accountId, version })).rejects.toMatchObject({ status: 400, code: 'RECENT_DEAL_PROTECTED' });
    await expect(f.claim(5, { accountId, version: 7 })).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    await expect(f.service.scan()).resolves.toEqual({ entered: 0, released: 1, paused: false });
    expect((await f.accounts.listAccounts(await f.actor(1), { view: 'management' })).total).toBe(1);
  });
});

describe('administration', () => {
  it('assigns to a live seller, once, and tells that member', async () => {
    const { accountId, version, account } = await f.pooled();
    const assign = async (by: number, ownerId: string) => f.pool.assignPoolAccount(await f.actor(by), { accountId, version, ownerId });
    await expect(assign(4, '5')).rejects.toMatchObject({ status: 403, code: 'CRM_ACTION_DENIED' });
    for (const ownerId of ['9', '8', '20', '99']) await expect(assign(1, ownerId)).rejects.toMatchObject(denied);
    await f.pg.exec('UPDATE crm_user_scope_ext SET enabled = FALSE WHERE user_id = 7');
    await expect(assign(1, '7')).rejects.toMatchObject(denied);
    await expect(assign(1, '4')).rejects.toMatchObject({ status: 400, code: 'CLAIM_COOLDOWN' });

    const { items } = await f.pool.poolAssignees(await f.actor(1), { accountId });
    expect(items.find(item => item.id === '5')).toMatchObject({ name: '成员己', holding: 0, holdingLimit: 200, available: true });
    expect(items.map(item => item.id)).not.toContain('9');
    expect(f.notify).not.toHaveBeenCalled();
    await expect(assign(1, '5')).resolves.toMatchObject({ ownerId: '5', ownerName: '成员己', notified: true });
    expect(f.notify).toHaveBeenCalledTimes(1);
    expect(f.notify.mock.calls[0][0]).toMatchObject({ recipientUserId: '5', eventType: 'status_change', channel: 'feishu', summary: expect.stringContaining(account.name) });
    await expect(assign(1, '3')).rejects.toMatchObject({ status: 409 });
    expect(await f.stored(accountId)).toMatchObject({ owner_id: 5 });
    expect(await f.events('assign')).toMatchObject([{ user_id: 5, actor_id: 1 }]);

    const log = await f.pool.listPoolEvents(await f.actor(1), {});
    expect(log.items.map(item => item.action)).toContain('assign');
    expect(JSON.stringify(log)).not.toContain(account.name);
    await expect(f.pool.listPoolEvents(await f.actor(4), {})).rejects.toMatchObject(denied);
  });

  it('cannot force a protected customer into the pool', async () => {
    const account = await f.account(4);
    const force = async (by: number) => f.pool.forcePoolEntry(await f.actor(by), { accountId: account.id, version: account.version, reason: 'long_inactive' });
    await expect(force(4)).rejects.toMatchObject(denied);
    await f.set(account.id, "last_deal_at = '2026-06-01T00:00:00Z'");
    await expect(force(1)).rejects.toMatchObject({ status: 409, code: 'RECENT_DEAL_PROTECTED', message: expect.stringContaining('2028-05-31') });
    expect(await f.stored(account.id)).toMatchObject({ owner_id: 4 });
    await f.set(account.id, 'last_deal_at = NULL');
    await expect(force(1)).resolves.toMatchObject({ version: 1 });
    expect(await f.stored(account.id)).toMatchObject({ owner_id: 0 });
  });

  it('scans in dormant customers without an owner and nothing else', async () => {
    const created = [];
    for (let index = 0; index < 6; index++) created.push((await f.account(4)).id);
    const [dormant, owned, recent, overseas, unknown, fresh] = created;
    await f.pg.exec("UPDATE crm_accounts SET owner_id = 0, created_at = '2026-01-01T00:00:00Z'");
    await f.set(owned, 'owner_id = 4');
    await f.set(recent, "last_deal_at = '2026-02-01T00:00:00Z'");
    await f.set(overseas, 'has_overseas_deal = TRUE');
    await f.set(unknown, "region_code = 'north'");
    await f.set(fresh, "last_follow_at = '2026-12-01T00:00:00Z'");
    await f.synced('failed');
    await expect(f.service.scan()).resolves.toEqual({ entered: 0, released: 0, paused: true });
    await f.synced();
    await expect(f.service.scan()).resolves.toEqual({ entered: 1, released: 0, paused: false });
    await expect(f.service.scan()).resolves.toEqual({ entered: 0, released: 0, paused: false });
    expect((await f.pool.listPool(await f.actor(1), {})).items.map(item => item.accountId)).toEqual([dormant]);
    expect(await f.stored(owned)).toMatchObject({ owner_id: 4 });
  });

  it('changes the figures at once, with a reason, a version and a way back, but never the locks', async () => {
    const figures = { holdingLimit: 50, monthlyClaimLimit: 5, cooldownDays: 10, reminderDays: 7 };
    const change = async (by: number, input: Row) => f.pool.updatePoolPolicy(await f.actor(by), { ...figures, expectedVersion: 0, reason: '季度调整', ...input });
    await expect(change(4, {})).rejects.toMatchObject(denied);
    for (const input of [{ reason: '' }, { holdingLimit: 0 }, { cooldownDays: 1.5 }, { monthlyClaimLimit: '5' }, { recentDealDays: 0 }, { overseasIsolated: false }]) {
      await expect(change(1, input)).rejects.toMatchObject({ status: 400 });
    }
    const direct = { namespace: 'crm', module: 'pool_policy', operation: 'change' as const, expectedVersion: 0, actor: { userId: '1', roles: ['crm_admin'] } };
    for (const payload of [{ ...figures, reason: '绕过', recentDealLock: false }, figures]) {
      await expect(f.config.change({ ...direct, payload })).rejects.toMatchObject({ status: 400 });
    }
    await expect(change(1, {})).resolves.toMatchObject({ version: 1, value: figures });
    await expect(change(1, {})).rejects.toMatchObject({ status: 409, code: 'VERSION_CONFLICT' });
    const { claimableAt } = await f.pooled();
    expect(claimableAt).toBe('2026-12-26T02:00:00.000Z');
    await change(1, { expectedVersion: 1, cooldownDays: 20 });
    await expect(f.pool.rollbackPoolPolicy(await f.actor(1), { expectedVersion: 2, targetVersion: 1, reason: '恢复' }))
      .resolves.toMatchObject({ version: 3, value: { cooldownDays: 10 } });
    const { history, editable } = await f.pool.getPoolPolicy(await f.actor(1), {});
    expect(editable).toBe(true);
    expect(history.map(entry => [entry.version, entry.operation, entry.actorName])).toEqual([[3, 'rollback', '成员乙'], [2, 'change', '成员乙'], [1, 'change', '成员乙']]);
    await expect(f.pg.exec("DELETE FROM wb_platform_config_snapshots")).rejects.toMatchObject({ code: '42501' });
    expect((await f.pool.getPoolPolicy(await f.actor(4), {})).history).toEqual([]);
  });
});

describe('reminder', () => {
  const messages = () => f.notify.mock.calls.map(([message]) => message);

  it('reaches the owner alone, once per period and only by day', async () => {
    const account = await f.account(4);
    f.at('2027-03-08T02:00:00Z');
    expect((await f.monitor.sweep()).reminders.sent).toBe(0);
    for (const quiet of ['2027-03-09T13:00:00Z', '2027-03-09T18:00:00Z', '2027-03-10T00:59:00Z', '2027-03-10T01:04:00Z']) {
      f.at(quiet);
      expect((await f.monitor.sweep()).reminders.sent).toBe(0);
    }
    f.at('2027-03-10T01:05:00Z');
    expect((await f.monitor.sweep()).reminders).toEqual({ sent: 1, failed: 0 });
    expect(messages()).toMatchObject([{ recipientUserId: '4', eventType: 'status_change', channel: 'feishu', domain: 'crm' }]);
    expect(messages()[0].summary).toContain('2027-03-16');
    expect((await f.pool.poolReminders(await f.actor(4), {})).items).toMatchObject([{ accountId: account.id }]);
    expect((await f.pool.poolReminders(await f.actor(5), {})).items).toEqual([]);
    f.at('2027-03-15T02:00:00Z');
    expect((await f.monitor.sweep()).reminders.sent).toBe(0);
    // The period ends and the customer stays where it is.
    f.at('2027-04-15T02:00:00Z');
    await f.synced();
    expect(await f.monitor.sweep()).toEqual({ scan: { entered: 0, released: 0, paused: false }, reminders: { sent: 0, failed: 0 } });
    expect(await f.stored(account.id)).toMatchObject({ owner_id: 4 });
  });

  it('is withdrawn by a note, also while the round is running', async () => {
    const account = await f.account(4);
    const other = await f.account(5);
    f.at('2027-03-10T02:00:00Z');
    const note = async (by: number, accountId: string) =>
      f.actions.addTimelineNote(await f.actor(by), { accountId, eventKey: f.key(), note: '已沟通近期计划' });
    f.notify.mockImplementationOnce(async () => note(5, other.id));
    expect((await f.monitor.sweep()).reminders).toEqual({ sent: 1, failed: 0 });
    await note(4, account.id);
    expect((await f.pool.poolReminders(await f.actor(4), {})).items).toEqual([]);
    expect((await f.monitor.sweep()).reminders.sent).toBe(0);
  });

  it('waits 72 hours between two periods and tries a failed message again', async () => {
    const account = await f.account(4);
    f.at('2027-03-10T02:00:00Z');
    const earlier = (key: string, at: string) => f.pg.query('INSERT INTO crm_pool_events (event_key, action, account_id, user_id, actor_id, detail, created_at) ' +
      "VALUES ($1, 'remind', $2, 5, 0, '{}', $3)", [key, account.id, at]);
    await earlier('remind:earlier', '2027-03-08T02:00:00Z');
    expect((await f.monitor.sweep()).reminders.sent).toBe(0);
    f.at('2027-03-11T03:00:00Z');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    f.notify.mockRejectedValueOnce(new Error('offline'));
    expect((await f.monitor.sweep()).reminders).toEqual({ sent: 0, failed: 1 });
    expect((await f.monitor.sweep()).reminders).toEqual({ sent: 1, failed: 0 });
    warn.mockRestore();
  });
});

describe('insights', () => {
  it('relates follow-ups and deals to claims within the scope of the reader', async () => {
    const [first, second] = [await f.pooled(), await f.pooled()];
    await f.claim(5, first);
    await f.claim(7, second);
    const kept = await f.account(4);
    await f.set(kept.id, "last_deal_at = '2026-06-01T00:00:00Z'");
    f.at('2026-12-17T02:00:00Z');
    await f.actions.addTimelineNote(await f.actor(5), { accountId: first.accountId, eventKey: f.key(), note: '恢复联系' });
    await f.deal(5, { accountId: first.accountId });
    f.at('2026-12-18T02:00:00Z');
    const all = await f.pool.poolInsights(await f.actor(1), { drill: 'activated' });
    expect(all).toMatchObject({
      summary: { claimed: 2, activated: 1, activationRate: 0.5, deals: 1, protectedAtEnd: 1 },
      window: { from: '2026-11-18T02:00:00.000Z', to: '2026-12-18T02:00:00.000Z' }, items: [{ accountId: first.accountId, ownerName: '成员己' }],
    });
    expect(all.teams.map(team => [team.team, team.claimed, team.activationRate])).toEqual([['A', 1, 1], ['B', 1, 0]]);
    await expect(f.pool.poolInsights(await f.actor(6), { drill: 'claimed' })).resolves.toMatchObject({
      summary: { claimed: 1, activated: 0, protectedAtEnd: 0 }, items: [{ accountId: second.accountId }],
    });
    await expect(f.pool.poolInsights(await f.actor(4), { drill: 'protected' })).resolves.toMatchObject({
      view: 'personal', summary: { claimed: 0, activationRate: null, protectedAtEnd: 1 }, items: [{ accountId: kept.id }],
    });
    await f.set(first.accountId, 'has_overseas_deal = TRUE');
    await expect(f.pool.poolInsights(await f.actor(1), {})).resolves.toMatchObject({ summary: { claimed: 1 } });
    await expect(f.pool.poolInsights(await f.actor(1), { from: '2027-01-01', to: '2026-01-01' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('http', () => {
  const next = async () => {};
  const actions = () => poolActions(f.read, f.service);

  it('answers 401 without a session and 403 without a right, on the tables as well', async () => {
    const { accountId, version } = await f.pooled();
    for (const name of Object.keys(actions())) {
      const method = /^(?:claim|return|force|assign|update|rollback)/.test(name) ? 'POST' : 'GET';
      await expect(actions()[name](httpContext(method), next)).rejects.toMatchObject({ status: 401 });
      await expect(actions()[name](httpContext(method, 20, 'rd_member'), next)).rejects.toMatchObject(denied);
      await expect(actions()[name](httpContext(method === 'GET' ? 'POST' : 'GET', 1, 'crm_admin'), next)).rejects.toMatchObject({ status: 405 });
    }
    for (const { name } of POOL_COLLECTIONS) {
      const ctx = { ...httpContext('GET', 1, 'crm_admin'), action: { resourceName: name } };
      await expect(guardResources(ctx, next)).rejects.toMatchObject(denied);
      await expect(guardResources({ ...ctx, state: {} }, next)).rejects.toMatchObject({ status: 401 });
    }
    await expect(actions().claimPoolAccount(httpContext('POST', 9, 'crm_viewer', { accountId, version }), next)).rejects.toMatchObject(denied);
    await f.configure('platform', 'rbac_policies', { rules: poolRules().filter(rule => !rule.action.startsWith('pool.')) });
    await expect(actions().listPool(httpContext('GET', 1, 'crm_admin'), next)).rejects.toMatchObject(denied);
    await expect(actions().claimPoolAccount(httpContext('POST', 5, 'crm_sales', { accountId, version }), next)).rejects.toMatchObject(denied);
  });

  it('passes the sentence, the code and the date of a lock on to the page', async () => {
    const account = await f.account(4);
    await f.set(account.id, "last_deal_at = '2025-01-10T00:00:00Z'");
    const ctx = httpContext('POST', 4, 'crm_sales', { accountId: account.id, version: 1, reason: 'no_demand' });
    const fail = vi.fn((status: number, message: string, more: object) => { throw Object.assign(new Error(message), { status }, more); });
    ctx.throw = fail as unknown as ActionContext['throw'];
    await expect(actions().returnToPool(ctx, next)).rejects.toMatchObject({
      status: 400, code: 'RECENT_DEAL_PROTECTED', message: expect.stringContaining('保护截止 2027-01-10'), detail: { protectedUntil: '2027-01-10' },
    });
    const metadata = httpContext('GET', 4, 'crm_sales');
    await actions().poolMetadata(metadata, next);
    expect(metadata.body).toMatchObject({
      hardLocks: { recentDealDays: 730, overseasIsolated: true, maskedBeforeClaim: true }, entry: { paused: false },
      actions: ['pool.read', 'pool.claim', 'pool.return', 'pool.insights_read', 'pool.mcp_read', 'pool.mcp_write'],
    });
  });
});
