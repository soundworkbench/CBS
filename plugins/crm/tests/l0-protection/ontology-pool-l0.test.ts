import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ONTOLOGY_COLLECTIONS } from '../../../ontology-core/src/server/collections';
import { createLeadStore } from '../../src/server/lead-store';
import { readLedgerFeed } from '../../src/server/pool-settings';
import { DAY } from '../../src/server/pool-store';
import { DEFAULT_POOL_POLICY } from '../../src/shared/pool-domain';
import { businessFixture, contact, masked, monday, type Business } from './fixture';
import { batch, customer, ingest, interrupt, migrateLocal } from './ontology';
import { scanDefects } from './replay';

let f: Business;
const now = () => f.state.clock;
const feed = () => readLedgerFeed(createLeadStore(f.db).run, now());
const sync = (delta = 0) => ingest(f.pg, new Date(now().getTime() + delta));
const events = () => f.rows("SELECT action,user_id FROM crm_pool_events WHERE action <> 'blocked' ORDER BY id");

beforeAll(async () => {
  f = await businessFixture();
  await migrateLocal(f.pg);
}, 30000);
beforeEach(async () => {
  await f.resetCase();
  await f.pg.exec('TRUNCATE ' + ONTOLOGY_COLLECTIONS.map(c => c.name).join(','));
});
afterAll(() => f.close());

async function paused(reason: string) {
  const account = await f.account(4);
  const before = await f.ownership();
  expect(await feed()).toMatchObject({ ready: false, reason });
  await expect(f.giveBack(account)).rejects.toMatchObject({ status: 503, code: 'POOL_ENTRY_PAUSED', detail: { feed: reason } });
  expect(await f.pool.scan()).toEqual({ paused: true, entered: 0, released: 0 });
  expect(await f.ownership()).toEqual(before);
  expect(await events()).toEqual([]);
  expect(await f.rows("SELECT id FROM sw_governance_audit_logs WHERE action='crm.pool.return'")).toEqual([]);
  expect(f.notify).not.toHaveBeenCalled();
}

describe('L0-C05 / P0-R10 ERP ledger and domestic pool', () => {
  it('accepts a completed empty delta after a stale import and preserves the entity on replay', async () => {
    const first = await sync(-2 * DAY);
    expect(first.sync_run).toMatchObject({ status: 'completed', scanned_count: 1, linked_count: 1 });
    const empty = await ingest(f.pg, now(), batch('erp', 'customer', []));
    expect(empty.sync_run).toMatchObject({ status: 'completed', scanned_count: 0 });
    expect(await feed()).toEqual({ ready: true, reason: null, syncedAt: empty.sync_run.finished_at });
    await expect(f.giveBack(await f.account(4))).resolves.toMatchObject({ version: 1 });
    expect((await sync()).skipped_duplicates).toBe(1);
    expect(await f.rows('SELECT canonical_code FROM ont_entities WHERE expired_at IS NULL'))
      .toEqual([{ canonical_code: customer.canonical_code }]);
  });

  it.each([-1, 0, 1])('checks the exact 24 hour freshness boundary plus %i ms', async delta => {
    const run = await sync(-DAY - delta);
    if (delta > 0) return paused('STALE');
    expect(await feed()).toEqual({ ready: true, reason: null, syncedAt: run.sync_run.finished_at });
    await expect(f.giveBack(await f.account(4))).resolves.toMatchObject({ version: 1 });
  });

  it('cannot substitute another entity or source for a missing or failed run', async () => {
    await ingest(f.pg, now(), batch('erp', 'product_model', []));
    await ingest(f.pg, now(), batch('plm', 'customer', []));
    await paused('MISSING');
    await sync(-5000);
    await interrupt(f.pg, new Date(now().getTime() - 1000), 'failed');
    await paused('INTERRUPTED');
  });

  it('pauses when the migrated table is unavailable', async () => {
    await sync();
    await f.pg.exec('ALTER TABLE ont_sync_runs RENAME TO unavailable_runs');
    try { await paused('MISSING'); }
    finally { await f.pg.exec('ALTER TABLE unavailable_runs RENAME TO ont_sync_runs'); }
  });

  it('rolls back an incomplete page and never falls back past the open scheduler run', async () => {
    await sync(-DAY);
    await interrupt(f.pg, now(), 'running');
    const next = { ...customer, native_id: 'next', urn: 'urn:erp:customer:next', canonical_code: 'NEW', display_name: '另一家企业' };
    await expect(ingest(f.pg, now(), batch('erp', 'customer', [next, { ...customer, invalid_at: now().toISOString() }])))
      .rejects.toThrow('validity end');
    expect(await f.rows('SELECT native_id FROM ont_entity_urn_crosswalk')).toEqual([{ native_id: 'l0' }]);
    expect(await f.rows('SELECT status FROM ont_sync_runs ORDER BY started_at')).toEqual([{ status: 'completed' }, { status: 'running' }]);
    await paused('INTERRUPTED');
  });

  it.each([-1, 0, 1])('protects external sales through day 730 plus %i ms and isolates overseas sales', async delta => {
    const last = new Date(now().getTime() - 730 * DAY - delta).toISOString();
    const account = await f.account(4, { erpBpCode: customer.canonical_code });
    const foreign = await f.account(4, { erpBpCode: 'BP-OVERSEAS' });
    await ingest(f.pg, now(), batch('erp', 'customer', [
      { ...customer, attrs_json: { last_deal_at: last, has_overseas_deal: false } },
      { ...customer, canonical_code: 'BP-OVERSEAS', urn: 'urn:erp:customer:away', native_id: 'away',
        display_name: '合成海外企业', attrs_json: { last_deal_at: null, has_overseas_deal: true } },
    ]));
    // Mirror the two upstream projections by ERP business key. CRM reads freshness and sale facts separately.
    const projection = await f.rows(`UPDATE crm_accounts a SET last_deal_at=(e.attrs_json->>'last_deal_at')::timestamptz,
      historical_deal_amount=100, has_overseas_deal=(e.attrs_json->>'has_overseas_deal')::boolean
      FROM ont_entities e WHERE e.canonical_code=a.erp_bp_code AND e.expired_at IS NULL RETURNING a.id`);
    expect(projection).toHaveLength(2);
    const before = await f.ownership();
    await expect(f.giveBack(foreign)).rejects.toMatchObject({ code: 'OVERSEAS_ISOLATED' });
    if (delta > 0) await expect(f.giveBack(account)).resolves.toMatchObject({ version: 1 });
    else {
      await expect(f.giveBack(account)).rejects.toMatchObject({ code: 'RECENT_DEAL_PROTECTED' });
      expect(await f.ownership()).toEqual(before);
      expect(await events()).toEqual([]);
    }
  });

  it('binds a single concurrent winner to the returned account, event and audit', async () => {
    await sync();
    const account = await f.account(4);
    await f.accounts.createContact(await f.actor(4), { accountId: account.id, ...contact });
    const entry = await f.giveBack(account);
    const reader = await f.actor(5);
    const list = await f.pool.actions.listPool(reader, { keyword: account.name });
    expect(list).toMatchObject({ total: 1, items: [{ accountId: account.id, contactCount: 1 }] });
    masked([list, await f.pool.actions.getPoolAccount(reader, { accountId: account.id })]);
    await expect(f.claim(4, entry)).rejects.toMatchObject({ code: 'CLAIM_COOLDOWN' });
    const results = await Promise.allSettled([f.claim(5, entry), f.claim(7, entry)]);
    const conflict = { status: 409, code: 'POOL_ALREADY_CLAIMED' };
    expect(results.filter(r => r.status === 'rejected')).toMatchObject([{ reason: conflict }]);
    const winner = results[0].status === 'fulfilled' ? 5 : 7;
    const before = await f.ownership();
    await expect(f.claim(winner, entry)).rejects.toMatchObject(conflict);
    expect(await f.ownership()).toEqual(before);
    expect(before).toMatchObject([{ id: Number(account.id), owner_id: winner, version: 3 }]);
    expect(await events()).toMatchObject([{ action: 'return' }, { action: 'claim', user_id: winner }]);
    expect(await f.rows("SELECT actor_user_id,after_json FROM sw_governance_audit_logs WHERE action='crm.pool.claim'"))
      .toMatchObject([{ actor_user_id: winner, after_json: { ownerId: String(winner), version: 3 } }]);
  });

  it('limits claims independently of direct creation and conversion', async () => {
    await sync();
    const first = await f.giveBack(await f.account(4));
    const next = await f.giveBack(await f.account(4));
    await f.configure('crm', 'pool_policy', { ...DEFAULT_POOL_POLICY, holdingLimit: 1 });
    await f.claim(5, first);
    await expect(f.claim(5, next)).rejects.toMatchObject({ code: 'HOLDING_LIMIT' });
    expect((await f.account(5)).ownerId).toBe('5');
    const lead = await f.lead(5);
    await expect(f.leads.convertToDeal(await f.actor(5), { leadId: lead.id, version: lead.version, eventKey: f.key() }))
      .resolves.toMatchObject({ replayed: false, lead: { status: 'converted' } });
    await f.configure('crm', 'pool_policy', { ...DEFAULT_POOL_POLICY, monthlyClaimLimit: 1 });
    await expect(f.claim(5, next)).rejects.toMatchObject({ code: 'MONTHLY_CLAIM_LIMIT' });
    expect(await f.rows("SELECT id FROM crm_pool_events WHERE action='claim'")).toHaveLength(1);
  });

  it('records the weekend scan gap independently from the Monday business clock', async () => {
    f.at('2026-12-27T23:59:59+08:00');
    await sync();
    await f.account(4);
    await f.pg.exec("UPDATE crm_accounts SET owner_id=0,created_at='2026-01-01'");
    const sunday = await f.pool.scan();
    expect(sunday).toMatchObject({ entered: 1, paused: false });
    f.at('2026-12-28T00:00:01+08:00');
    await f.account(4);
    await f.pg.exec("UPDATE crm_accounts SET owner_id=0,created_at='2026-01-01' WHERE owner_id=4");
    const next = await f.pool.scan();
    expect(next).toMatchObject({ entered: 1, paused: false });
    expect(scanDefects({ sunday: sunday.entered, monday: next.entered })).toEqual(['weekend scan']);
    f.at(monday);
    expect(await f.pool.scan()).toMatchObject({ entered: 0, paused: false });
  });

  it('G13 off keeps the seven-day reminder and no-reclaim wording together', async () => {
    const account = await f.account(4);
    await f.pg.query('UPDATE crm_accounts SET created_at=$1 WHERE id=$2',
      [new Date(now().getTime() - 83 * DAY).toISOString(), account.id]);
    const before = await f.ownership();
    await sync(-DAY);
    for (const delta of [-1, 0, 1]) {
      f.state.clock = new Date(Date.parse(monday) + delta);
      const result = await f.monitor.sweep();
      expect(result.reminders).toEqual({ sent: delta === 0 ? 1 : 0, failed: 0 });
    }
    expect(f.notify.mock.calls).toMatchObject([[{ recipientUserId: '4', channel: 'feishu',
      summary: expect.stringContaining('到期不会自动收回客户') }]]);
    f.state.clock = new Date(Date.parse(monday) + 7 * DAY);
    await sync();
    await f.monitor.sweep();
    expect(await f.ownership()).toEqual(before);
    expect(f.notify).toHaveBeenCalledTimes(1);
  });
});
