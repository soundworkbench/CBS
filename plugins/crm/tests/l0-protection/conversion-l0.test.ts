import type { Handler } from '@nocobase/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accessAction, accountActions, dealActions, leadActions, poolActions } from '../../src/server/actions';
import { install } from '../../src/server/modules/account-governance';
import { DEFAULT_POOL_POLICY } from '../../src/shared/pool-domain';
import { httpContext, LOST, WON, type Row } from '../deal-fixture';
import { businessFixture, contact, dispatch, masked, phone, type Business } from './fixture';

let f: Business;
let api: Record<string, Handler>;
let unregister: () => void;
const next = async () => {};
const denied = { status: 403 };
const conflict = { status: 409 };
const role = (id: number) => id === 1 ? 'crm_admin' : id === 9 ? 'crm_global_viewer' : 'crm_sales';
async function request(name: string, id: number, input: Row, method = 'POST') {
  const ctx = httpContext(method, id, role(id), input);
  await api[name](ctx, next);
  return ctx.body as Row;
}
const get = (name: string, id: number, input: Row) => request(name, id, input, 'GET');

beforeAll(async () => {
  f = await businessFixture();
  api = { access: accessAction(f.read), ...leadActions(f.read, f.leads), ...accountActions(f.read, f.accounts),
    ...dealActions(f.read, f.colleague, f.deals), ...poolActions(f.read, f.pool) };
  const register = await install(f.db, { use() {} }, api, f.accounts, f.deals, f.read,
    async id => ['on', 'member-' + id].join('_'), f.deps.now);
  unregister = register();
  await f.pg.exec(`CREATE TABLE sw_attachments (id TEXT,domain TEXT,entity_type TEXT,entity_id TEXT,
    mime_type TEXT,deleted_at TIMESTAMPTZ,created_at TIMESTAMPTZ)`);
}, 30000);
beforeEach(async () => {
  await f.resetCase();
  await f.pg.exec('TRUNCATE sw_attachments');
});
afterAll(async () => { unregister(); await f.close(); });

describe('P0-R11 /crm/leads to /crm/deals', () => {
  it('L0-C01 serializes two requests and replays by business key with only live lead attachments', async () => {
    const assigned = await dispatch(f, 4, { phone });
    const leadId = assigned.id;
    const step = (version: number, toStatus: string) => request('advanceStage', 4, { leadId, eventKey: f.key(), version, toStatus });
    const { lead } = await step(assigned.version, 'following');
    const version = (lead as Row).version;
    await expect(step(Number(version), 'converted')).rejects.toMatchObject({ ...conflict, code: 'ILLEGAL_TRANSITION' });
    await f.pg.query(`INSERT INTO sw_attachments VALUES
      ('live-file','crm','lead',$1,'image/png',NULL,now()),
      ('archived-file','crm','lead',$1,'image/png',now(),now()),
      ('foreign-file','crm','lead','999','image/png',NULL,now())`, [leadId]);
    const first = { leadId, version, eventKey: f.key() };
    const results = await Promise.all([first, { ...first, eventKey: f.key() }].map(input => request('convertToDeal', 4, input)));
    const { dealId } = results[0];
    expect(dealId).toEqual(expect.any(String));
    expect(results.map(r => r.replayed).sort()).toEqual([false, true]);
    expect(results[1].dealId).toBe(dealId);
    expect(await request('convertToDeal', 4, first)).toMatchObject({ replayed: true, dealId });
    const [account] = await f.ownership();
    expect(await f.ownership()).toHaveLength(1);
    expect(await f.rows('SELECT source_lead_id,account_id FROM crm_deals'))
      .toEqual([{ source_lead_id: Number(leadId), account_id: account.id }]);
    expect(await get('getDeal', 4, { dealId })).toMatchObject({ deal: { sourceLeadId: leadId,
      accountId: String(account.id), attachments: [{ reference: 'live-file', leadId }] } });
    expect(await f.rows('SELECT status,account_id,owner_id FROM crm_leads'))
      .toEqual([{ status: 'converted', account_id: account.id, owner_id: 4 }]);
    expect((await f.rows('SELECT kind FROM crm_lead_events ORDER BY id')).map(row => row.kind))
      .toEqual(['create', 'market_confirm', 'leader_reassign', 'stage', 'convert']);
    await expect(get('getDeal', 8, { dealId })).rejects.toMatchObject(denied);
  });

  it('L0-C02 invalidates changed, expired and stale previews before one atomic migration', async () => {
    const parentGroupId = (await f.account(4)).id;
    const profile = { parentGroupId, ownershipType: 'wholly_owned', legalEntityName: '合成法人' };
    const sourceId = (await f.account(4, { ...profile, erpBpCode: 'BP-A' })).id;
    const targetId = (await f.account(4, profile)).id;
    const pair = { sourceId, targetId };
    expect(await request('checkAccountDedup', 4, { erpBpCode: 'BP-A' })).toMatchObject({ duplicate: true });
    const preview = async () => {
      const { previewDigest, expiresAt, sourceVersion, targetVersion } = await request('previewMergeAccounts', 1, pair);
      return { ...pair, previewDigest, expiresAt, sourceVersion, targetVersion, confirmed: true };
    };
    for (const [change, code] of [["erp_bp_code='BP-B'", 'ERP_CODE_MISMATCH'], ['entity_isolated=true', 'ENTITY_ISOLATED']]) {
      await f.pg.query('UPDATE crm_accounts SET ' + change + ' WHERE id=$1', [targetId]);
      await expect(preview()).rejects.toMatchObject({ ...conflict, code });
      await f.pg.query('UPDATE crm_accounts SET erp_bp_code=NULL,entity_isolated=false WHERE id=$1', [targetId]);
    }
    for (const accountId of [sourceId, targetId]) {
      const lead = await f.lead(4);
      await f.pg.query("UPDATE crm_leads SET registry_status='verified',company='合成法人',account_id=$1 WHERE id=$2", [accountId, lead.id]);
      await f.pg.query(`INSERT INTO crm_lead_events (lead_id,event_key,kind,actor_id,request_hash,payload,created_at)
        VALUES ($1,$2,'registry_verify',4,'synthetic','{"registryStatus":"verified","registeredName":"合成法人"}',$3)`,
      [lead.id, f.key(), f.state.clock.toISOString()]);
    }
    const deal = await f.deal(4, { accountId: sourceId });
    await f.pg.query(`UPDATE crm_deals SET attachments_json='[{"reference":"synthetic-doc"}]' WHERE id=$1`, [deal.id]);
    await f.pg.query(`INSERT INTO sw_attachments VALUES
      ('account-file','crm','account',$1,'image/png',NULL,now()),
      ('other-file','crm','account',$2,'image/png',NULL,now())`, [sourceId, parentGroupId]);
    const files = () => f.rows('SELECT id,entity_id FROM sw_attachments ORDER BY id');
    const originalFiles = await files();
    await request('setCollaborator', 4, { accountId: sourceId, userId: 7, accessLevel: 'readonly' });
    const stale = await preview();
    await request('createContact', 4, { accountId: sourceId, name: contact.name, decisionRole: '决策人' });
    const refs = async () => Promise.all(['crm_contacts', 'crm_deals', 'crm_leads', 'crm_account_collaborators']
      .map(table => f.rows('SELECT account_id FROM ' + table + ' ORDER BY account_id')));
    const before = await refs();
    const merge = (input: Row) => request('mergeAccounts', 1, input);
    await expect(merge(stale)).rejects.toMatchObject(conflict);
    const expired = await preview();
    f.state.clock = new Date(f.state.clock.getTime() + 301000);
    await expect(merge(expired)).rejects.toMatchObject(conflict);
    const valid = await preview();
    await expect(merge({ ...valid, targetVersion: 99 })).rejects.toMatchObject({ ...conflict, code: 'VERSION_CONFLICT' });
    const impersonating = httpContext('POST', 1, role(1), valid);
    impersonating.state.impersonating = true;
    await expect(api.mergeAccounts(impersonating, next)).rejects.toMatchObject(denied);
    expect(await refs()).toEqual(before);
    expect(await files()).toEqual(originalFiles);
    expect(await f.rows("SELECT id FROM sw_governance_audit_logs WHERE action='crm.account.merge'")).toEqual([]);
    expect(await merge(valid)).toMatchObject({ migrated: { contacts: 1, attachments: 2, leads: 1, deals: 1, collaborators: 1 } });
    expect(await files()).toEqual([{ id: 'account-file', entity_id: targetId }, { id: 'other-file', entity_id: parentGroupId }]);
    await expect(merge(valid)).rejects.toMatchObject(conflict);
    expect((await refs()).flat()).toEqual(Array(5).fill({ account_id: Number(targetId) }));
    expect(await f.rows(`SELECT target_account_id FROM crm_account_merge_snapshots s JOIN sw_governance_audit_logs a
      ON s.audit_id=a.id WHERE a.action='crm.account.merge'`)).toEqual([{ target_account_id: Number(targetId) }]);
    expect(await get('getDeal', 4, { dealId: deal.id })).toMatchObject({ deal: { accountId: targetId,
      attachments: [{ reference: 'synthetic-doc' }] } });
    expect(await get('listAccounts', 4, {})).toMatchObject({ total: 2 });
    expect(await get('getAccount', 7, { accountId: targetId })).toMatchObject({ canManageCollaborators: false });
    await expect(get('getAccount', 8, { accountId: targetId })).rejects.toMatchObject(denied);
  });

  it('L0-C02 revokes one grant on the original session before the next read', async () => {
    const accountId = (await f.account(4)).id;
    const retained = (await f.account(4)).id;
    for (const id of [accountId, retained]) await request('setCollaborator', 4, { accountId: id, userId: 7, accessLevel: 'collaborate' });
    const current = httpContext('GET', 7, role(7), { accountId });
    await api.getAccount(current, next);
    expect(current.body).toMatchObject({ account: { id: accountId } });
    expect(await get('listAccounts', 7, {})).toMatchObject({ total: 2 });
    await request('removeCollaborator', 4, { accountId, userId: 7 });
    const start = performance.now();
    current.body = undefined;
    await expect(api.getAccount(current, next)).rejects.toMatchObject(denied);
    expect(performance.now() - start).toBeLessThan(1000);
    expect(current.body).toBeUndefined();
    expect(await get('listAccounts', 7, {})).toMatchObject({ total: 1, items: [{ id: retained }] });
    await expect(request('addTimelineNote', 7, { accountId, eventKey: f.key(), note: '撤权后' })).rejects.toMatchObject(denied);
    await expect(get('getAccount', 7, { accountId: retained })).resolves.toMatchObject({ account: { id: retained } });
  });

  it.each(['won', 'lost'])('L0-C03 protects pricing gates, blockers and the terminal %s stage', async stage => {
    const actor = await f.actor(4);
    let deal = await f.advance(4, await f.deal(4), 'solution');
    const dealId = deal.id;
    for (const code of ['DEAL_ITEMS_REQUIRED', 'DEAL_AMOUNT_REQUIRED']) {
      const before = await f.stored(dealId);
      await expect(f.advance(4, deal, 'quote')).rejects.toMatchObject({ ...conflict, code });
      expect(await f.stored(dealId)).toEqual(before);
      expect(await f.audits('stage')).toHaveLength(1);
      deal = code === 'DEAL_ITEMS_REQUIRED' ? await f.items(4, deal)
        : (await f.actions.updateDeal(actor, { dealId, version: deal.version, amount: 100000 })).deal;
    }
    deal = await f.advance(4, deal, 'quote');
    const issue = { dealId, title: '方案复核', targetDepartment: '研发', assigneeId: 20, dueDate: '2026-12-30' };
    const { blocker } = await f.actions.createBlocker(actor, issue);
    expect(await f.actions.createBlocker(actor, issue)).toMatchObject({ replayed: true });
    expect(await f.audits('blocker_create')).toMatchObject([{ after_json: { blockerId: blocker.id } }]);
    await f.actions.resolveBlocker(await f.guest(20), { blockerId: blocker.id, version: blocker.version, resolution: '完成复核' });
    expect(await f.audits('blocker_resolve')).toHaveLength(1);
    deal = await f.advance(4, deal, 'negotiation');
    deal = await f.advance(4, deal, stage, stage === 'won' ? WON : LOST);
    await expect(f.advance(4, deal, 'negotiation')).rejects.toMatchObject({ ...conflict, code: 'DEAL_CLOSED' });
    expect(await f.stored(dealId)).toMatchObject({ version: deal.version, stage });
  });
});

it('crm_global_viewer has masked projections and cannot mutate through any workbench write action', async () => {
  const accountId = (await f.account(4)).id;
  const targetId = (await f.account(4)).id;
  const leadId = (await f.lead(4, { phone })).id;
  const deal = await f.deal(4, { accountId });
  const dealId = deal.id;
  const contactId = (await f.accounts.createContact(await f.actor(4), { accountId, ...contact })).contact.id;
  await f.pg.query("UPDATE crm_leads SET contact_email=$1,contact_im=$2 WHERE id=$3", [contact.email, contact.imHandle, leadId]);
  const viewer = (name: string, input: Row) => get(name, 9, input);
  expect(await viewer('access', {})).toMatchObject({ readOnly: true });
  const view = { view: 'management' };
  const contacts = await viewer('listContacts', { accountId });
  expect(contacts).toMatchObject({ total: 1, items: [{ phoneMasked: null, emailMasked: null, imHandleMasked: null }] });
  masked([contacts, await viewer('listAccounts', view), await viewer('getAccount', { accountId }),
    await viewer('leadGet', { leadId }), await viewer('leadList', view), await viewer('getDeal', { dealId }),
    await viewer('searchDeals', { keyword: deal.dealCode }), await viewer('timeline', { dealId })]);
  expect(await viewer('dealMetadata', {})).toMatchObject({ actions: ['deal.read', 'deal.mcp_read'] });
  expect(await viewer('poolMetadata', {})).toMatchObject({ actions: ['pool.read', 'pool.insights_read', 'pool.audit_read', 'pool.mcp_read'] });
  const eventKey = f.key(), version = 1;
  const l = { leadId, eventKey, version }, d = { dealId, version }, a = { accountId, version };
  const pair = { sourceId: accountId, targetId };
  const inputs: Record<string, Row> = {
    prefillLeadFromMedia: {}, suggestLead: { requirementSummary: '合成需求' }, createLead: { eventKey, company: '示例', productLine: 'alpha' },
    updateLead: { ...l, requirementSummary: '修订' }, asrExtract: { eventKey, transcript: '合成示例' },
    multimodalCapture: { eventKey, parts: [{ type: 'text', text: '合成示例' }] }, callbackMerge: { eventKey, phone },
    registryVerify: { leadId, eventKey }, dedupCheck: { phone }, scoreLead: { leadId, eventKey }, routeLead: l,
    marketConfirm: l, leaderReassign: { ...l, ownerId: '5', reason: '改派' }, advanceStage: { ...l, toStatus: 'qualified' },
    convertToDeal: l, softDeleteLead: l, softDeleteLeads: { eventKey, leads: [{ leadId, version }] },
    checkAccountDedup: { name: '合成示例' }, createAccount: { name: '合成公司', productLine: 'alpha' },
    updateAccount: { ...a, name: '合成公司' }, createContact: { accountId, name: contact.name },
    updateContact: { contactId, version, name: contact.name }, revealContact: { contactId },
    setCollaborator: { accountId, userId: 7, accessLevel: 'readonly' }, removeCollaborator: { accountId, userId: 7 },
    linkPartner: { accountId, partnerId: targetId }, previewMergeAccounts: pair, mergeAccounts: pair,
    batchTransferAccounts: { items: [a], ownerId: '5', reason: '转交' }, exportAccounts: {},
    createDeal: { accountId, eventKey, name: '示例' }, updateDeal: { ...d, name: '修订' }, markDeal: { ...d, isKeyDeal: true },
    setDealItems: { ...d, items: [] }, setDealContacts: { ...d, contactIds: [contactId] },
    updateMilestone: { ...d, key: 'demo', done: true }, advanceDeal: { ...d, toStage: 'solution' },
    reopenDeal: { ...d, toStage: 'solution', reason: '重启' }, starDeal: { dealId, starred: true },
    addTimelineNote: { dealId, eventKey, note: '示例' },
    createBlocker: { dealId, title: '复核', targetDepartment: '研发', assigneeId: 20, dueDate: '2026-12-31' },
    nudgeBlocker: { blockerId: '1' }, resolveBlocker: { blockerId: '1', version, resolution: '完成' },
    claimPoolAccount: a, returnToPool: { ...a, reason: 'no_budget' }, forcePoolEntry: { ...a, reason: 'owner_left' },
    assignPoolAccount: { ...a, ownerId: '5' }, updatePoolPolicy: { ...DEFAULT_POOL_POLICY, expectedVersion: 0 },
    rollbackPoolPolicy: { targetVersion: 1, expectedVersion: 2, reason: '回滚' },
  };
  const snapshot = () => Promise.all(['crm_accounts','crm_contacts','crm_leads','crm_lead_events','crm_deals',
    'crm_deal_stars','crm_deal_contacts','crm_deal_line_items','crm_account_collaborators','crm_deal_blockers',
    'crm_pool_records','crm_pool_events','wb_platform_configs','sw_governance_audit_logs']
    .map(table => f.rows('SELECT * FROM ' + table + ' ORDER BY 1')));
  const before = await snapshot();
  for (const [name, input] of Object.entries(inputs)) await expect(request(name, 9, input), name).rejects.toMatchObject(denied);
  expect(await snapshot()).toEqual(before);
  expect(f.notify).not.toHaveBeenCalled();
});
