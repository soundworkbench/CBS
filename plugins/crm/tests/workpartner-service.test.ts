import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMcpRegistry } from '../../workbench-shell/src/shared/server-registry';
import { crmMcpProvider, guardResources } from '../src/server/actions';
import { ensureCrmSchema, ensurePartnerKeys, PARTNER_COLLECTIONS, verifyLeadSchema, verifyPartnerSchema } from '../src/server/schema';
import { createPartnerService, type DraftView } from '../src/server/workpartner-service';
import { readFollowup } from '../src/server/workpartner-text';
import { httpContext, type Row } from './deal-fixture';
import { toolActor } from './pool-fixture';
import { partnerFixture, type PartnerFixture } from './workpartner-fixture';

let f: PartnerFixture;
beforeAll(async () => { f = await partnerFixture(); }, 30_000);
beforeEach(() => f.start());
afterAll(() => f.pg.close());

const denied = { status: 403 };
const conflict = (code: string) => ({ status: 409, code });
const draft = async (id: number, input: Row) => await f.service.prepare(f.as(id), input) as DraftView;
const confirm = (id: number, { draft_id }: { draft_id: string }, input: Row = {}) =>
  f.service.commit(f.as(id), { draft_id, mode: 'commit', explicit_confirm: true, ...input });
const committed = async (id: number, input: Row) => await confirm(id, await draft(id, input)) as { followup_id: string; draft_id: string; committed_at: string };
const text = '拜访晨光示例，沟通测试方案';
const notes = async (id: number, target: Row) => (await f.actions.timeline(await f.actor(id), target)).items.filter(item => item.source === 'note');

describe('schema', () => {
  it('adds two tables with the named keys and upgrades an earlier event table repeatedly', async () => {
    const names = PARTNER_COLLECTIONS.flatMap(table => [table.pkName, ...table.indexes.map(index => index.name)]);
    expect(names).toEqual(['pk_crm_wp_hmac_nonces', 'idx_crm_wp_nonce_expiry', 'pk_crm_wp_followup_drafts', 'uq_crm_wp_draft_request',
      'idx_crm_wp_draft_expiry']);
    expect(names.every(name => name === name.toLowerCase() && Buffer.byteLength(name) <= 55)).toBe(true);
    const actual = await f.rows("SELECT indexname FROM pg_indexes WHERE tablename LIKE 'crm_wp_%'");
    expect(actual.map(row => row.indexname).sort()).toEqual([...names].sort());

    await f.pg.exec('ALTER TABLE crm_lead_events DROP COLUMN wp_draft_id, DROP COLUMN wp_status, DROP COLUMN wp_undone_at;' +
      'ALTER TABLE crm_lead_events ALTER COLUMN lead_id SET NOT NULL');
    await expect(verifyPartnerSchema(f.db)).rejects.toThrow('uq_crm_wp_event_draft');
    for (let round = 0; round < 2; round++) await ensureCrmSchema(f.db);
    await verifyLeadSchema(f.db);
    await verifyPartnerSchema(f.db);
    await f.account(4, { name: '晨光示例有限公司' });
    await expect(committed(4, { text })).resolves.toMatchObject({ status: 'committed' });
  });

  it('restores a missing key before the first write and stops at a different one', async () => {
    const fresh = () => ({ ...f.db, sequelize: { ...f.db.sequelize } }) as typeof f.db;
    await f.pg.exec('DROP INDEX uq_crm_wp_draft_request; DROP INDEX uq_crm_wp_event_draft');
    await ensurePartnerKeys(fresh());
    await verifyPartnerSchema(f.db);
    await f.pg.exec('DROP INDEX uq_crm_wp_event_draft; CREATE INDEX uq_crm_wp_event_draft ON crm_lead_events (wp_draft_id)');
    await expect(ensurePartnerKeys(fresh())).rejects.toThrow('uq_crm_wp_event_draft');
    await f.pg.exec('DROP INDEX uq_crm_wp_event_draft');
    await ensurePartnerKeys(fresh());
  });
});

describe('text', () => {
  it('drops expenses and small talk, masks contacts and names what stays undecided', () => {
    expect(readFollowup('帮我把昨天拜访客户的打车费报销一下')).toMatchObject({ text: '', expense: true });
    expect(readFollowup('哈哈，中午吃什么')).toMatchObject({ relevant: false, changes: [] });
    expect(readFollowup('已拜访客户。餐费记得报销。下一步：明天发方案')).toMatchObject({
      text: '已拜访客户。下一步：明天发方案', relevant: true, nextAction: '明天发方案',
    });
    expect(readFollowup('推进到报价阶段，金额 20 万，签约主体换成分公司，再新建一个商机').changes)
      .toEqual(['new_deal', 'stage', 'amount', 'sign_entity']);
  });
});

describe('context', () => {
  it('offers only own or shared customers and open deals, masked', async () => {
    const account = await f.account(4, { name: '上海晨光示例科技有限公司' });
    const deal = await f.deal(4, { accountId: account.id, name: '产线检测商机' });
    await f.account(7, { name: '晨光示例科技股份有限公司' });
    const found = await f.service.resolve(f.as(4), { text: '晨光示例科技今天反馈' });
    expect(found).toMatchObject({ selected_entity_key: 'account:' + account.id, ambiguous: false });
    expect(found.candidates.map(item => item.entity_key)).toEqual(['account:' + account.id, 'deal:' + deal.id]);
    expect(JSON.stringify(found)).not.toMatch(/晨光|产线检测/);
    await expect(f.service.resolve(f.as(4), { text: '产线检测有进展' })).resolves.toMatchObject({ selected_entity_key: 'deal:' + deal.id });
    await expect(f.service.resolve(f.as(4), { entity_hint: '晨光' })).resolves.toMatchObject({ selected_entity_key: 'account:' + account.id });

    // Not even an administrator reaches the customers of others here.
    for (const id of [1, 5, 7]) {
      await expect(f.service.resolve(f.as(id), { entity_key: 'account:' + account.id })).rejects.toMatchObject(denied);
      await expect(f.service.resolve(f.as(id), { entity_key: 'deal:' + deal.id })).rejects.toMatchObject(denied);
    }
    const share = async (accessLevel: string) =>
      f.accounts.setCollaborator(await f.actor(4), { accountId: account.id, userId: 5, accessLevel });
    await share('readonly');
    await expect(f.service.resolve(f.as(5), { entity_key: 'account:' + account.id })).rejects.toMatchObject(denied);
    await share('collaborate');
    await expect(f.service.resolve(f.as(5), { entity_key: 'account:' + account.id })).resolves.toMatchObject({ ambiguous: false });
    await f.pg.exec("INSERT INTO crm_pool_records VALUES (" + account.id + ", 'available', 'no_demand', now(), 4, NULL, NULL, 1, now())");
    await expect(f.service.resolve(f.as(4), { text: '晨光示例科技今天反馈' })).resolves.toMatchObject({ candidates: [] });
  });
});

describe('draft and confirmation', () => {
  it('ignores what is no follow-up and asks for a customer it cannot find', async () => {
    await expect(draft(4, { text: '差旅费报销' })).resolves.toEqual({ status: 'skipped', reason: 'expense' });
    await expect(draft(4, { text: '早上好' })).resolves.toEqual({ status: 'skipped', reason: 'chitchat' });
    await expect(draft(4, { text: '拜访客户' })).rejects.toMatchObject({ status: 422, code: 'ENTITY_NOT_FOUND' });
    expect(await f.rows('SELECT * FROM crm_wp_followup_drafts')).toEqual([]);
  });

  it('keeps read-only members out and leaves no trace without the audit entry', async () => {
    const account = await f.account(4, { name: '晨光示例有限公司' });
    await expect(draft(9, { text })).rejects.toMatchObject(denied);
    expect((await f.log()).at(-1)).toMatchObject({ actor_user_id: 9, status: 'denied', after_json: { code: 'CRM_ACTION_DENIED' } });
    const made = await draft(4, { text });
    await f.pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO audit_away');
    try {
      await expect(confirm(4, made)).rejects.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    } finally {
      await f.pg.exec('ALTER TABLE audit_away RENAME TO sw_governance_audit_logs');
    }
    expect(await f.rows('SELECT id FROM crm_lead_events')).toEqual([]);
    expect(await f.follow(account.id)).toBeNull();
    await expect(confirm(4, made)).resolves.toMatchObject({ status: 'committed', replayed: false });
  });

  it('writes one event for concurrent drafts and confirmations and repeats the first answer', async () => {
    const account = await f.account(4, { name: '晨光示例有限公司' });
    const input = { text, idempotency_key: 'stable-0001' };
    const drafts = await Promise.all([draft(4, input), draft(4, input), draft(4, input)]);
    expect(new Set(drafts.map(item => item.draft_id)).size).toBe(1);
    expect(Date.parse(drafts[0].expires_at) - Date.now()).toBeGreaterThan(23.9 * 3_600_000);
    expect(await f.follow(account.id)).toBeNull();
    const results = await Promise.all([1, 2, 3].map(() => confirm(4, drafts[0]))) as Row[];
    expect(new Set(results.map(item => item.followup_id)).size).toBe(1);
    expect(results.filter(item => !item.replayed)).toHaveLength(1);
    expect(await f.rows('SELECT id FROM crm_lead_events')).toHaveLength(1);
    expect((await f.follow(account.id))!.toISOString()).toBe(results[0].committed_at);
    await expect(confirm(4, drafts[0], { mode: 'followup_only' })).rejects.toMatchObject(conflict('DRAFT_ALREADY_COMMITTED'));
    await expect(confirm(4, drafts[0], { selected_entity_key: 'account:999' })).rejects.toMatchObject(conflict('DRAFT_ALREADY_COMMITTED'));
    // The same key of another member is another key.
    await f.account(5, { name: '晨光示例分部有限公司' });
    expect((await draft(5, { ...input, entity_hint: '晨光示例分部' })).draft_id).not.toBe(drafts[0].draft_id);
  });

  it('shows the follow-up on the shared timeline and in the customer list', async () => {
    const deal = await f.deal(4, { name: '产线检测', accountId: (await f.account(4, { name: '晨光示例有限公司' })).id });
    await committed(4, { text: '产线检测已演示，后续安排试用' });
    for (const target of [{ dealId: deal.id }, { accountId: deal.accountId }]) {
      expect(await notes(4, target)).toMatchObject([{ kind: 'note', dealId: deal.id, actorId: '4', note: expect.stringContaining('下一步：后续安排试用') }]);
    }
    const listed = (await f.accounts.listAccounts(await f.actor(4), {})).items.find(item => item.id === deal.accountId);
    expect(listed!.lastNote).toContain('产线检测已演示');
    await f.accounts.setCollaborator(await f.actor(4), { accountId: deal.accountId, userId: 7, accessLevel: 'readonly' });
    expect(await notes(7, { accountId: deal.accountId })).toEqual([]);
  });

  it('demands an explicit confirmation, never touches the deal and allows a plain follow-up', async () => {
    const deal = await f.deal(4, { name: '产线检测' });
    const made = await draft(4, { text: '产线检测推进到报价阶段，金额 20 万' });
    expect(made).toMatchObject({ business_changes: ['stage', 'amount'], selected_entity_key: 'deal:' + deal.id });
    for (const explicit_confirm of [undefined, false]) {
      await expect(confirm(4, made, { explicit_confirm })).rejects.toMatchObject(conflict('CONFIRMATION_REQUIRED'));
    }
    await expect(confirm(4, made, { explicit_confirm: 'true' })).rejects.toMatchObject({ status: 400 });
    await expect(confirm(4, made, { mode: 'followup_only', explicit_confirm: false }))
      .resolves.toMatchObject({ mode: 'followup_only', business_changes: { applied: false } });
    expect(await f.stored(deal.id)).toMatchObject({ stage: 'discovery', version: 1, amount: '0.00' });
  });

  it('refuses foreign, forged, expired and discarded drafts and lost grants', async () => {
    const account = await f.account(4, { name: '晨光示例有限公司' });
    const hidden = await f.account(7, { name: '他人示例有限公司' });
    const made = await draft(4, { text });
    await expect(confirm(1, made)).rejects.toMatchObject(denied);
    await expect(confirm(4, { draft_id: 'wpd_' + 'a'.repeat(32) })).rejects.toMatchObject(denied);
    await expect(confirm(4, made, { overrides: { selected_entity_key: 'account:' + hidden.id } })).rejects.toMatchObject(denied);
    await f.pg.exec('UPDATE crm_accounts SET owner_id = 7 WHERE id = ' + account.id);
    await expect(confirm(4, made)).rejects.toMatchObject(denied);
    await f.pg.exec('UPDATE crm_accounts SET owner_id = 4 WHERE id = ' + account.id);
    await f.pg.exec("UPDATE crm_wp_followup_drafts SET expires_at = now() - interval '1 second'");
    await expect(confirm(4, made)).rejects.toMatchObject(conflict('DRAFT_EXPIRED'));
    const second = await draft(4, { text });
    const discard = { mode: 'discard', explicit_confirm: false };
    await expect(confirm(4, second, discard)).resolves.toMatchObject({ status: 'discarded', replayed: false });
    await expect(confirm(4, second, discard)).resolves.toMatchObject({ replayed: true });
    await expect(confirm(4, second)).rejects.toMatchObject(conflict('DRAFT_DISCARDED'));
    expect(await f.rows('SELECT id FROM crm_lead_events')).toEqual([]);
  });
});

describe('undo', () => {
  const undo = (id: number, followup_id: string) => f.service.undo(f.as(id), { followup_id });

  it('hides the event once, for its author only', async () => {
    const account = await f.account(4, { name: '晨光示例有限公司' });
    const { followup_id, draft_id } = await committed(4, { text });
    for (const id of [1, 5]) await expect(undo(id, followup_id)).rejects.toMatchObject(denied);
    await expect(undo(4, '999')).rejects.toMatchObject(denied);
    const answers = await Promise.allSettled([undo(4, followup_id), undo(4, followup_id)]);
    expect(answers.map(answer => answer.status).sort()).toEqual(['fulfilled', 'rejected']);
    await expect(undo(4, followup_id)).rejects.toMatchObject(conflict('FOLLOWUP_ALREADY_UNDONE'));
    await expect(confirm(4, { draft_id })).rejects.toMatchObject(conflict('DRAFT_UNDONE'));
    expect(await notes(4, { accountId: account.id })).toEqual([]);
    expect(await f.follow(account.id)).toBeNull();
    // The row itself stays, and so does the record of both steps.
    expect(await f.rows('SELECT wp_status, wp_undone_at IS NOT NULL AS timed FROM crm_lead_events')).toEqual([{ wp_status: 'undone', timed: true }]);
    expect((await f.log()).filter(row => row.status === 'ok').map(row => row.action))
      .toEqual(['prepare', 'commit', 'undo'].map(name => 'crm.workpartner.' + name));
  });

  it('closes after thirty minutes without any effect', async () => {
    const account = await f.account(4, { name: '晨光示例有限公司' });
    const { followup_id } = await committed(4, { text });
    const before = await f.follow(account.id);
    const age = (interval: string) => f.pg.exec("UPDATE crm_lead_events SET created_at = now() - interval '" + interval + "'");
    await age('30 minutes 1 second');
    await expect(undo(4, followup_id)).rejects.toMatchObject(conflict('UNDO_WINDOW_CLOSED'));
    expect(await f.follow(account.id)).toEqual(before);
    expect(await f.rows('SELECT wp_status FROM crm_lead_events')).toEqual([{ wp_status: 'active' }]);
    await age('29 minutes');
    await expect(undo(4, followup_id)).resolves.toMatchObject({ status: 'undone' });
  });

  it('puts the last contact back to what is left, in any order', async () => {
    const account = await f.account(4, { name: '晨光示例有限公司' });
    const imported = '2026-01-05T00:00:00.000Z';
    await f.pg.exec("UPDATE crm_accounts SET last_follow_at = '" + imported + "' WHERE id = " + account.id);
    const seen = async () => (await f.follow(account.id))!.toISOString();
    const first = await committed(4, { text });
    await new Promise(done => setTimeout(done, 5));
    const second = await committed(4, { text });
    await undo(4, first.followup_id);
    expect(await seen()).toBe(second.committed_at);
    await undo(4, second.followup_id);
    expect(await seen()).toBe(imported);

    const third = await committed(4, { text });
    await f.actions.addTimelineNote(await f.actor(4), { accountId: account.id, eventKey: 'note-0001', note: '网页备注' });
    await undo(4, third.followup_id);
    expect(await seen()).toBe(f.state.clock.toISOString());
  });
});

describe('entries', () => {
  it('registers three tools that share the service and hides both tables', async () => {
    await f.account(4, { name: '晨光示例有限公司' });
    const registry = createMcpRegistry();
    registry.register(crmMcpProvider(f.read, undefined, undefined, f.service));
    const actor = toolActor(4, ['crm_sales']);
    const tools = registry.listToolsForActor(actor).filter(tool => tool.legacyAliases?.length);
    expect(tools.map(tool => [tool.name, tool.tier])).toEqual([['crm_resolve_context', 'read'], ['crm_prepare_followup_draft', 'controlled_write'],
      ['crm_commit_or_undo_followup', 'controlled_write']]);
    const call = async (name: string, args: Row, by = actor) => {
      const found = registry.resolveTool(name, by);
      if (found.status !== 'ok') throw new Error(found.status);
      return found.tool.execute(args, { actor: by, signal: new AbortController().signal }) as Promise<Row>;
    };
    const { draft_id } = await call('prepare_followup_draft', { text });
    const { followup_id } = await call('commit_or_undo_followup', { action: 'commit', draft_id, explicit_confirm: true });
    await expect(call('crm_commit_or_undo_followup', { action: 'undo', followup_id })).resolves.toMatchObject({ status: 'undone' });
    await expect(call('crm_commit_or_undo_followup', { action: 'erase', followup_id })).rejects.toMatchObject({ status: 400 });
    // A key that is limited to the read-only role cannot use the other roles of its owner.
    await expect(call('crm_prepare_followup_draft', { text }, toolActor(4, ['crm_viewer']))).rejects.toMatchObject(denied);
    for (const { name } of PARTNER_COLLECTIONS) {
      const direct = httpContext('GET', 1, 'crm_admin');
      direct.action = { resourceName: name };
      await expect(guardResources(direct, vi.fn())).rejects.toMatchObject(denied);
    }
  });

  it('keeps references of a transfer once an issuer exists', async () => {
    await f.account(4, { name: '晨光示例有限公司' });
    const transfer = vi.fn(async () => [{ reference: 'stored-1', type: 'image/png' }]);
    const service = createPartnerService(f.db, f.read, { transfer });
    const attachments = [{ url: 'https://files.example.com/a.png', name: 'a.png' }];
    const { draft_id } = await service.prepare(f.as(4), { text, attachments }) as DraftView;
    await service.commit(f.as(4), { draft_id, explicit_confirm: true });
    expect(transfer).toHaveBeenCalledWith(attachments, '4');
    expect((await f.rows('SELECT payload FROM crm_lead_events'))[0].payload).toMatchObject({ attachments: [{ reference: 'stored-1' }] });
  });
});
