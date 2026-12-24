import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { platformConfigRegistry } from '../../workbench-shell/src/shared/server-registry';
import {
  centsText, controlLevelOf, DEFAULT_DEAL_SETTINGS, ensureMilestones, toCents, validDealSettings, weightedCents,
} from '../src/shared/deal-domain';
import { registerDealSettings } from '../src/server/deal-settings';
import { buildDealDdlStatements, DEAL_COLLECTIONS, ensureDealKeys, verifyDealSchema } from '../src/server/schema';
import { dealFixture, LOST, policyRules, WON, type DealFixture, type Row } from './deal-fixture';

const denied = { status: 403 };
const conflict = (code: string) => ({ status: 409, code });
const invalid = (code: string) => ({ status: 400, code });
let f: DealFixture;
beforeAll(async () => { f = await dealFixture(); }, 30_000);
beforeEach(() => f.reset());
afterAll(() => f.pg.close());

describe('schema', () => {
  it('adds five tables with short unique names and can run again over records', async () => {
    expect(DEAL_COLLECTIONS.map(table => table.name)).toEqual(
      ['crm_deals', 'crm_deal_line_items', 'crm_deal_blockers', 'crm_deal_stars', 'crm_deal_contacts']);
    const names = DEAL_COLLECTIONS.flatMap(table => [table.pkName, ...table.indexes.map(index => index.name)]);
    expect(names).toEqual(['pk_crm_deals', 'uq_crm_deals_lead', 'idx_crm_deals_pipeline', 'idx_crm_deals_account', 'pk_crm_deal_items',
      'idx_crm_deal_items_deal', 'pk_crm_deal_blockers', 'idx_crm_blockers_due', 'idx_crm_blockers_deal', 'pk_crm_deal_stars', 'pk_crm_deal_contacts']);
    expect(names.every(name => Buffer.byteLength(name) <= 55 && name === name.toLowerCase())).toBe(true);
    const actual = await f.rows("SELECT indexname FROM pg_indexes WHERE tablename LIKE 'crm_deal%'");
    expect(actual.map(row => row.indexname).sort()).toEqual([...names].sort());
    expect(new Set((await f.rows('SELECT indexname FROM pg_indexes')).map(row => row.indexname)).size)
      .toBe((await f.rows('SELECT indexname FROM pg_indexes')).length);
    const columns = await f.rows("SELECT column_name, numeric_precision, numeric_scale FROM information_schema.columns WHERE table_name = 'crm_deals' " +
      "AND data_type = 'numeric' ORDER BY column_name");
    expect(columns).toEqual(['amount', 'contract_amount', 'weighted_amount'].map(column_name => ({ column_name, numeric_precision: 14, numeric_scale: 2 })));

    const deal = await f.deal(4, { amount: '1.10' });
    const before = await f.stored(deal.id);
    for (let round = 0; round < 2; round++) for (const sql of buildDealDdlStatements()) await f.pg.query(sql);
    await verifyDealSchema(f.db);
    expect(await f.stored(deal.id)).toEqual(before);
  });

  it('creates a missing key before the first write and refuses a different one of the same name', async () => {
    const other = { ...f.db, sequelize: { ...f.db.sequelize } } as typeof f.db;
    await f.pg.exec('DROP INDEX uq_crm_deals_lead');
    await expect(verifyDealSchema(f.db)).rejects.toThrow('uq_crm_deals_lead');
    await ensureDealKeys(other);
    await verifyDealSchema(f.db);
    await f.pg.exec('DROP INDEX uq_crm_deals_lead; CREATE INDEX uq_crm_deals_lead ON crm_deals (source_lead_id)');
    const drifted = { ...f.db, sequelize: { ...f.db.sequelize } } as typeof f.db;
    await expect(ensureDealKeys(drifted)).rejects.toThrow('CRM_DEAL_SCHEMA_INVALID');
    await f.pg.exec('DROP INDEX uq_crm_deals_lead');
    // A failed check is not remembered.
    await ensureDealKeys(drifted);
  });
});

describe('amounts', () => {
  it('counts whole cents and rounds the weighted amount half up', () => {
    expect(['0', '1', '1.1', '299999.99', 300000.01, '999999999999.99'].map(toCents)).toEqual([0, 100, 110, 29_999_999, 30_000_001, 99_999_999_999_999]);
    for (const raw of ['-1', '1.001', '1e5', '', ' 1', NaN, Infinity, null, {}, '1000000000000']) expect(toCents(raw)).toBeUndefined();
    expect(centsText(30_000_001)).toBe('300000.01');
    expect([weightedCents(1, 50), weightedCents(33_333, 10), weightedCents(99_999_999_999_999, 100)]).toEqual([1, 3_333, 99_999_999_999_999]);
    expect([29_999_999, 30_000_000, 99_999_999, 100_000_000].map(cents => controlLevelOf(cents, DEFAULT_DEAL_SETTINGS.gradeThresholds)))
      .toEqual(['self', 'department', 'department', 'company']);
    expect(ensureMilestones([], 30_000_000, DEFAULT_DEAL_SETTINGS.playbook)).toEqual([]);
  });

  it.each([['299999.99', 'self', 0], ['300000', 'department', 0], ['300000.01', 'department', 6], ['1000000', 'company', 6]])(
    'files %s as %s with %i steps', async (amount, controlLevel, steps) => {
      const deal = await f.deal(4, { amount });
      expect(deal).toMatchObject({ controlLevel, amount: Number(amount), probability: 10, stage: 'discovery', version: 1 });
      expect(deal.milestones.map(step => step.label)).toEqual(['资料', '内线', '市场', '技术', '高层', '成单'].slice(0, steps));
      expect(deal.weightedAmount).toBe(weightedCents(toCents(amount)!, 10) / 100);
      expect((await f.stored(deal.id)).amount).toBe(Number(amount).toFixed(2));
    });

  it('adds the steps when the amount crosses the line and keeps their history when it falls', async () => {
    const actor = await f.actor(4);
    const change = async (deal: { id: string; version: number }, amount: string) =>
      (await f.actions.updateDeal(actor, { dealId: deal.id, version: deal.version, amount })).deal;
    let deal = await f.deal(4, { amount: '300000' });
    await expect(f.actions.updateMilestone(actor, { dealId: deal.id, version: 1, key: 'material', done: true })).rejects.toMatchObject(conflict('MILESTONE_NOT_FOUND'));
    deal = await change(deal, '300000.01');
    expect(deal.milestones).toHaveLength(6);
    ({ deal } = await f.actions.updateMilestone(actor, { dealId: deal.id, version: deal.version, key: 'material', done: true, note: '资料已齐' }));
    deal = await change(deal, '100');
    expect(deal).toMatchObject({ controlLevel: 'self' });
    expect(deal.milestones[0]).toMatchObject({ key: 'material', done: true, note: '资料已齐' });
    deal = await change(deal, '2000000');
    expect(deal.milestones).toHaveLength(6);
    expect(deal.milestones[0]).toMatchObject({ done: true });
  });

  it('computes the score from its factors and refuses every computed field as input', async () => {
    const actor = await f.actor(4);
    const deal = await f.deal(4, { amount: 1000 });
    const sum = (factors: { points: number }[]) => factors.reduce((total, item) => total + item.points, 0);
    expect(sum(deal.aiScoreFactors)).toBe(deal.aiScore);
    const { deal: planned } = await f.actions.updateDeal(actor, {
      dealId: deal.id, version: 1, nextAction: '安排演示', nextActionDueAt: '2026-12-18',
    });
    expect(planned.aiScore).toBe(deal.aiScore + 15);
    for (const field of ['aiScore', 'aiScoreFactors', 'weightedAmount', 'probability', 'controlLevel', 'milestones', 'stage', 'ownerId']) {
      await expect(f.actions.updateDeal(actor, { dealId: deal.id, version: planned.version, name: '改名', [field]: 99 }), field)
        .rejects.toMatchObject(invalid('INVALID_ARGUMENTS'));
    }
    await expect(f.deal(4, { amount: '1.234' })).rejects.toMatchObject(invalid('INVALID_AMOUNT'));
  });
});

describe('writes', () => {
  it('answers a repeated request with the same deal and a stale version with 409', async () => {
    const actor = await f.actor(4);
    const input = { accountId: (await f.account(4)).id, name: '重复提交', eventKey: 'create-once', amount: 1 };
    const results = await Promise.all([1, 2, 3].map(() => f.actions.createDeal(actor, input)));
    expect(new Set(results.map(result => result.deal.id)).size).toBe(1);
    expect(results.filter(result => !result.replayed)).toHaveLength(1);
    await expect(f.actions.createDeal(actor, { ...input, accountId: (await f.account(4)).id })).rejects.toMatchObject(conflict('EVENT_KEY_CONFLICT'));

    const { id } = results[0].deal;
    const change = (name: string) => f.actions.updateDeal(actor, { dealId: id, version: 1, name });
    const settled = await Promise.allSettled([change('甲'), change('乙')]);
    expect(settled.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(settled.find(item => item.status === 'rejected')).toMatchObject({ reason: conflict('VERSION_CONFLICT') });
    await expect(f.actions.updateDeal(actor, { dealId: id, name: '无版本' })).rejects.toMatchObject(invalid('VERSION_REQUIRED'));
  });

  it('keeps nothing without the audit entry and runs no DDL in a write', async () => {
    const deal = await f.deal(4);
    f.state.statements.length = 0;
    await f.items(4, deal);
    expect(f.state.statements.filter(sql => /^\s*(?:CREATE|ALTER|DROP|DO)\b/i.test(sql))).toEqual([]);
    await f.pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO audit_offline');
    try {
      await expect(f.advance(4, { id: deal.id, version: 2 }, 'solution')).rejects.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    } finally {
      await f.pg.exec('ALTER TABLE audit_offline RENAME TO sw_governance_audit_logs');
    }
    expect(await f.stored(deal.id)).toMatchObject({ stage: 'discovery', version: 2 });
  });

  it('keeps products of several lines apart and never drops a hidden one', async () => {
    const deal = await f.deal(5, { amount: 10 });
    const items = [{ productLine: 'alpha', product: 'MX-1', quantity: 3, unitPrice: '0.10' },
      { productLine: 'beta', product: '定制支架', isNonstandard: true, spec: '加长 20mm', quantity: 1, unitPrice: 99.99 }];
    const updated = await f.items(5, deal, items);
    await expect(f.actions.getDeal(await f.actor(5), { dealId: deal.id })).resolves.toMatchObject({
      itemsTotal: 100.29, items: [{ subtotal: 0.3 }, { subtotal: 99.99, isNonstandard: true }],
    });
    // The leader of the team holds the first line only.
    const seen = await f.actions.getDeal(await f.actor(3), { dealId: deal.id });
    expect(seen.items.map(item => item.productLine)).toEqual(['alpha']);
    await expect(f.items(3, updated)).rejects.toMatchObject({ status: 403, code: 'PRODUCT_LINE_LOCKED' });
    await expect(f.items(4, await f.deal(4), [items[1]])).rejects.toMatchObject({ code: 'PRODUCT_LINE_LOCKED' });
    await expect(f.items(5, updated, [{ ...items[1], spec: undefined }])).rejects.toMatchObject(invalid('SPEC_REQUIRED'));
    await expect(f.items(5, updated, [{ ...items[0], quantity: 0 }])).rejects.toMatchObject(invalid('INVALID_ITEM'));
  });

  it('links contacts of the same customer only and shows them masked', async () => {
    const actor = await f.actor(4);
    const deal = await f.deal(4);
    const add = async (accountId: string) => (await f.accounts.createContact(actor, {
      accountId, name: '示例联系人', phone: ['139', '0000', '0001'].join(''),
    })).contact.id;
    const [own, foreign] = [await add(deal.accountId), await add((await f.account(4)).id)];
    const link = (version: number, contactIds: string[]) => f.actions.setDealContacts(actor, { dealId: deal.id, version, contactIds });
    await expect(link(1, [own, foreign])).rejects.toMatchObject(conflict('CONTACT_ACCOUNT_MISMATCH'));
    await link(1, [own, own]);
    const detail = await f.actions.getDeal(actor, { dealId: deal.id });
    expect(detail.contacts).toMatchObject([{ id: own, phoneMasked: '139****0001' }]);
    expect(JSON.stringify(detail)).not.toContain(['139', '0000', '0001'].join(''));
    await link(2, []);
    expect(await f.rows('SELECT * FROM crm_deal_contacts')).toHaveLength(0);
  });
});

describe('stages', () => {
  it('needs products and an amount from the quotation on and records how long each stage took', async () => {
    let deal = await f.deal(4);
    f.at('2026-12-18T02:00:00Z');
    deal = await f.advance(4, deal, 'solution');
    expect(deal).toMatchObject({ probability: 30, stageEnteredAt: '2026-12-18T02:00:00.000Z' });
    expect((await f.audits('stage'))[0].after_json).toMatchObject({ from: 'discovery', to: 'solution', elapsedHours: 48, workHours: 48 });
    await expect(f.advance(4, deal, 'negotiation')).rejects.toMatchObject(conflict('ILLEGAL_TRANSITION'));
    await expect(f.advance(4, deal, 'quote')).rejects.toMatchObject(conflict('DEAL_ITEMS_REQUIRED'));
    deal = await f.items(4, deal);
    await expect(f.advance(4, deal, 'quote')).rejects.toMatchObject(conflict('DEAL_AMOUNT_REQUIRED'));
    ({ deal } = await f.actions.updateDeal(await f.actor(4), { dealId: deal.id, version: deal.version, amount: 100 }));
    deal = await f.advance(4, deal, 'quote');
    expect(deal).toMatchObject({ probability: 50, weightedAmount: 50 });
    await expect(f.items(4, deal, [])).rejects.toMatchObject(conflict('DEAL_ITEMS_REQUIRED'));
  });

  it('closes with a listed reason, a confirmed review and the contract', async () => {
    const deal = await f.negotiated(4);
    const close = (stage: string, input: Row) => f.advance(4, deal, stage, input);
    await expect(close('won', { ...WON, reason: undefined })).rejects.toMatchObject(invalid('REASON_REQUIRED'));
    await expect(close('won', { ...WON, reason: '价格偏高' })).rejects.toMatchObject(invalid('REASON_INVALID'));
    await expect(close('won', { ...WON, reviewConfirmed: false })).rejects.toMatchObject(invalid('REVIEW_REQUIRED'));
    await expect(close('won', { ...WON, orderNo: undefined })).rejects.toMatchObject(invalid('CONTRACT_REQUIRED'));
    await expect(close('won', { ...WON, contractAmount: 0 })).rejects.toMatchObject(invalid('CONTRACT_REQUIRED'));
    await expect(close('lost', { ...LOST, reviewSummary: undefined })).rejects.toMatchObject(invalid('REVIEW_REQUIRED'));
    await expect(close('won', WON)).resolves.toMatchObject({
      stage: 'won', probability: 100, weightedAmount: 100_000, contractAmount: 98_000.5, orderNo: WON.orderNo, winLossReason: WON.reason,
    });
    // A deal may be lost at any time, also before anything is priced.
    await expect(f.advance(4, await f.deal(4), 'lost', LOST)).resolves.toMatchObject({ stage: 'lost', weightedAmount: 0 });
  });

  it('locks stage and amount at the end and reopens with approval and an audit entry only', async () => {
    const won = await f.advance(4, await f.negotiated(4), 'won', WON);
    const seller = await f.actor(4);
    const locked = conflict('DEAL_CLOSED');
    await expect(f.advance(4, won, 'negotiation')).rejects.toMatchObject(locked);
    await expect(f.items(4, won)).rejects.toMatchObject(locked);
    await expect(f.actions.updateDeal(seller, { dealId: won.id, version: won.version, amount: 1 })).rejects.toMatchObject(locked);
    // Notes stay editable, and the figures do not follow a later change of the settings.
    await f.configure('crm', 'deal_settings', { ...DEFAULT_DEAL_SETTINGS, gradeThresholds: { company: 100, department: 50 } });
    const { deal: noted } = await f.actions.updateDeal(seller, { dealId: won.id, version: won.version, nextAction: '回访' });
    expect(noted).toMatchObject({ controlLevel: 'self', amount: 100_000, stage: 'won' });

    const reopen = async (by: number, input: Row = {}) => f.actions.reopenDeal(await f.actor(by), {
      dealId: won.id, version: noted.version, toStage: 'negotiation', reason: '合同条款调整', ...input,
    });
    await expect(reopen(4)).rejects.toMatchObject({ status: 403, code: 'CRM_ACTION_DENIED' });
    await expect(reopen(6)).rejects.toMatchObject(denied);
    await expect(reopen(3, { reason: undefined })).rejects.toMatchObject({ status: 400 });
    await expect(reopen(3)).resolves.toMatchObject({ deal: { stage: 'negotiation', probability: 70, orderNo: null, winLossReason: null } });
    expect(await f.audits('reopen')).toMatchObject([{
      actor_user_id: 3, before_json: { stage: 'won', contractAmount: 98_000.5, orderNo: WON.orderNo },
      after_json: { from: 'won', to: 'negotiation', reason: '合同条款调整' },
    }]);
    // Nobody approves the exception for a deal of their own.
    const own = await f.advance(3, await f.deal(3), 'lost', LOST);
    await expect(f.actions.reopenDeal(await f.actor(3), { dealId: own.id, version: own.version, toStage: 'discovery', reason: '重启' }))
      .rejects.toMatchObject({ status: 403, code: 'SELF_APPROVAL' });
  });
});

describe('conversion', () => {
  const convert = async (lead: { id: string }, by = 4, eventKey = f.key()) =>
    f.leads.convertToDeal(await f.actor(by), { leadId: lead.id, version: 1, eventKey });

  it('files customer and deal once under parallel requests and inherits the attachments', async () => {
    const lead = await f.lead(4, { requirementSummary: '需要两台检测设备' });
    await f.pg.query("UPDATE crm_lead_events SET payload = payload || $2::jsonb WHERE lead_id = $1", [lead.id, JSON.stringify({
      fragments: [{ seq: 0, type: 'image', text: '', reference: 'file-a1' }, { seq: 1, type: 'voice', text: '会议', reference: null }],
    })]);
    await f.pg.exec('CREATE TABLE sw_attachments (id TEXT, domain TEXT, entity_type TEXT, entity_id TEXT, mime_type TEXT, deleted_at TIMESTAMPTZ, created_at TIMESTAMPTZ)');
    await f.pg.query("INSERT INTO sw_attachments VALUES ('file-b2', 'crm', 'lead', $1, 'image/png', NULL, now()), ('file-c3', 'crm', 'lead', $1, 'image/png', now(), now()), " +
      "('file-d4', 'crm', 'lead', '999', 'image/png', NULL, now())", [lead.id]);
    try {
      const results = await Promise.all([1, 2, 3].map(() => convert(lead)));
      const [dealId] = new Set(results.map(result => result.dealId));
      expect(results.every(result => result.dealId === dealId)).toBe(true);
      expect(results.filter(result => !result.replayed)).toHaveLength(1);
      expect(await f.rows('SELECT id FROM crm_deals')).toHaveLength(1);
      const { deal } = await f.actions.getDeal(await f.actor(4), { dealId: dealId! });
      expect(deal).toMatchObject({
        sourceLeadId: lead.id, ownerId: '4', team: 'A', region: 'east', productLine: 'alpha', requirementSummary: '需要两台检测设备',
        attachments: [{ reference: 'file-a1', type: 'image', leadId: lead.id }, { reference: 'file-b2', type: 'image/png', leadId: lead.id }],
        account: { name: lead.company },
      });
    } finally {
      await f.pg.exec('DROP TABLE sw_attachments');
    }
  });

  it('is held by the unique key, while deals without a lead stay free', async () => {
    const lead = await f.lead(4);
    const { dealId } = await convert(lead);
    // A second conversion that lost sight of the first one still ends at the same deal.
    await f.pg.exec("DELETE FROM crm_lead_events WHERE kind = 'convert'; UPDATE crm_leads SET status = 'following', version = 1");
    await expect(convert(lead)).resolves.toMatchObject({ dealId });
    await f.deal(4);
    await f.deal(4);
    expect(await f.rows('SELECT id FROM crm_deals')).toHaveLength(3);
    await expect(f.pg.query('UPDATE crm_deals SET source_lead_id = $1', [lead.id])).rejects.toThrow('uq_crm_deals_lead');
  });

  it('leaves nothing behind when it fails and needs the policy', async () => {
    const lead = await f.lead(4);
    await f.pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO audit_offline');
    try {
      await expect(convert(lead)).rejects.toMatchObject({ status: 503 });
    } finally {
      await f.pg.exec('ALTER TABLE audit_offline RENAME TO sw_governance_audit_logs');
    }
    await expect(convert(lead, 7)).rejects.toMatchObject(denied);
    await f.configure('platform', 'rbac_policies', { rules: [] });
    await expect(convert(lead)).rejects.toMatchObject({ status: 403, code: 'CRM_ACTION_DENIED' });
    expect(await f.deals.canConvert(await f.actor(4))).toBe(false);
    for (const table of ['crm_deals', 'crm_accounts']) expect(await f.rows('SELECT id FROM ' + table)).toHaveLength(0);
    expect((await f.rows('SELECT status FROM crm_leads'))[0].status).toBe('following');
  });

  it('moves the deals of a customer along when two files are merged', async () => {
    const group = await f.account(1);
    const base = { parentGroupId: group.id, legalEntityName: '示例法人', ownershipType: 'wholly_owned' };
    const [a, b] = [await f.account(1, { ownerId: 4, ...base }), await f.account(1, { ownerId: 4, ...base })];
    const deal = await f.deal(4, { accountId: a.id });
    await f.accounts.mergeAccounts(await f.actor(1), { sourceId: a.id, targetId: b.id, sourceVersion: a.version, targetVersion: b.version });
    expect(String((await f.stored(deal.id)).account_id)).toBe(b.id);
  });
});

describe('scope', () => {
  it('separates owner, team, region and product line in lists, totals, details and search', async () => {
    const [own, mate, other, west, beta] = [await f.deal(4, { amount: 100 }), await f.deal(5, { amount: 200 }), await f.deal(7, { amount: 400 }),
      await f.deal(8, { amount: 800 }), await f.deal(5, { amount: 1600, productLine: 'beta' })];
    const visible = async (by: number, view = 'management') => {
      const actor = await f.actor(by);
      const list = await f.actions.listDeals(actor, { view });
      const { stages } = await f.actions.dealBoard(actor, { view });
      const sum = list.items.reduce((total, item) => total + item.amount, 0);
      expect(stages[0]).toMatchObject({ count: list.total, amount: sum });
      return list.items.map(item => item.id).sort();
    };
    expect(await visible(4, 'personal')).toEqual([own.id]);
    expect(await visible(3)).toEqual([own.id, mate.id].sort());
    expect(await visible(6)).toEqual([other.id]);
    expect(await visible(10)).toEqual([own.id, mate.id, other.id].sort());
    expect(await visible(11)).toEqual([west.id]);
    expect(await visible(2)).toEqual([own.id, mate.id, other.id, west.id, beta.id].sort());
    await expect(f.actions.listDeals(await f.actor(4), { view: 'management' })).rejects.toMatchObject(denied);

    const foreign = await f.actor(7);
    const target = { dealId: own.id, version: 1 };
    const attempts: [string, Row][] = [['getDeal', { dealId: own.id }], ['updateDeal', { ...target, name: '越权' }], ['advanceDeal', { ...target, toStage: 'solution' }],
      ['setDealItems', { ...target, items: [] }], ['setDealContacts', { ...target, contactIds: [] }], ['starDeal', { dealId: own.id, starred: true }],
      ['updateMilestone', { ...target, key: 'material', done: true }], ['timeline', { dealId: own.id }], ['addTimelineNote', { dealId: own.id, eventKey: 'foreign-note', note: '越权' }],
      ['createBlocker', { dealId: own.id, title: '卡点', targetDepartment: '研发', assigneeId: 20, dueDate: '2026-12-20' }]];
    const actions = f.actions as unknown as Record<string, (actor: object, input: Row) => Promise<unknown>>;
    for (const [name, input] of attempts) {
      await expect(actions[name](foreign, input), name).rejects.toMatchObject(denied);
      // A deal that does not exist answers the same.
      await expect(actions[name](foreign, { ...input, dealId: '99999' }), name).rejects.toMatchObject(denied);
    }
    expect((await f.actions.searchDeals(foreign, { keyword: '示例' })).items.map(item => item.id)).toEqual([other.id]);
    const viewer = await f.actor(9);
    await expect(f.actions.updateDeal(viewer, { ...target, name: '只读' })).rejects.toMatchObject(denied);
    expect(await f.stored(own.id)).toMatchObject({ version: 1, name: own.name });
  });

  it('masks the search and hides a customer outside the scope', async () => {
    const deal = await f.deal(4, { amount: 1_234_567 });
    const { items: [found] } = await f.actions.searchDeals(await f.actor(3), { keyword: deal.dealCode });
    expect(found).toEqual({
      id: deal.id, dealCode: deal.dealCode, name: '示例***', stage: 'discovery', controlLevel: 'company', priorityGrade: null, isKeyDeal: false,
      expectedEndDate: null, version: 1,
    });
    await f.pg.query('UPDATE crm_accounts SET owner_id = 7, team = $1', ['B']);
    await expect(f.actions.getDeal(await f.actor(4), { dealId: deal.id })).resolves.toMatchObject({ deal: { account: { name: null, masked: true } } });
  });

  it('lets the narrower role decide when only that one holds the action', async () => {
    const deal = await f.deal(4);
    f.state.tables.rolesUsers.push({ userId: 7, roleName: 'crm_mgmt' });
    await f.configure('platform', 'rbac_policies', {
      rules: [{ domain: 'crm', action: 'deal.read', allowedRoles: ['crm_mgmt'] }, { domain: 'crm', action: 'deal.write', allowedRoles: ['crm_sales'] }],
    });
    const mixed = await f.actor(7);
    await expect(f.actions.getDeal(mixed, { dealId: deal.id })).resolves.toMatchObject({ deal: { id: deal.id } });
    await expect(f.actions.updateDeal(mixed, { dealId: deal.id, version: 1, name: '越权' })).rejects.toMatchObject(denied);
  });
});

describe('stars and marks', () => {
  it('keeps a private star apart from the marks of the team', async () => {
    const [deal, other] = [await f.deal(4, { amount: 2_000_000 }), await f.deal(5)];
    const [seller, leader] = [await f.actor(4), await f.actor(3)];
    for (let i = 0; i < 2; i++) await f.actions.starDeal(seller, { dealId: deal.id, starred: true });
    expect(await f.rows('SELECT * FROM crm_deal_stars')).toHaveLength(1);
    const ids = async (actor: typeof seller, query: Row) => (await f.actions.listDeals(actor, query)).items.map(item => item.id);
    expect(await ids(seller, { starred: 'true' })).toEqual([deal.id]);
    expect(await ids(leader, { view: 'management', starred: 'true' })).toEqual([]);
    expect(await ids(leader, { view: 'management', starred: 'false' })).toHaveLength(2);

    await expect(f.actions.markDeal(seller, { dealId: deal.id, version: 1, isKeyDeal: true })).rejects.toMatchObject(denied);
    const { deal: marked } = await f.actions.markDeal(leader, {
      dealId: other.id, version: 1, isKeyDeal: true, priorityGrade: 'A', strategicTags: ['标杆', '标杆'],
    });
    expect(marked).toMatchObject({ isKeyDeal: true, priorityGrade: 'A', strategicTags: ['标杆'] });
    expect(await ids(leader, { view: 'management', keyDeal: 'true' })).toEqual([other.id]);
    expect(await ids(leader, { view: 'management', priorityGrade: 'A' })).toEqual([other.id]);
    expect(await ids(leader, { view: 'management', controlLevel: 'company' })).toEqual([deal.id]);
    expect(await f.stored(deal.id)).toMatchObject({ is_key_deal: false, version: 1 });
    await f.actions.starDeal(seller, { dealId: deal.id, starred: false });
    expect(await f.rows('SELECT * FROM crm_deal_stars')).toHaveLength(0);
  });

  it('adds up count, amount and weighted amount deal by deal', async () => {
    for (const amount of ['0.05', '0.05', '0.05']) await f.deal(4, { amount });
    await f.advance(4, await f.deal(4, { amount: '1000.55' }), 'solution');
    const { stages } = await f.actions.dealBoard(await f.actor(4), {});
    // Three times 0.005 is rounded per deal, not once at the end.
    expect(stages.slice(0, 2)).toMatchObject([{ key: 'discovery', count: 3, amount: 0.15, weightedAmount: 0.03 },
      { key: 'solution', count: 1, amount: 1000.55, weightedAmount: 300.17 }]);
    expect(stages.slice(2).every(stage => stage.count === 0 && stage.amount === 0)).toBe(true);
  });
});

describe('platform configuration', () => {
  it('validates, versions and rolls back the settings through the shared service', async () => {
    const unregister = registerDealSettings(f.db);
    try {
      const definition = platformConfigRegistry(f.db).get('crm', 'deal_settings')!;
      expect(definition.defaultValue).toEqual(DEFAULT_DEAL_SETTINGS);
      expect(await f.config.get('crm', 'deal_settings')).toMatchObject({ version: 0, source: 'default' });
      const actor = { userId: '1', roles: ['crm_admin'] };
      const next = { ...DEFAULT_DEAL_SETTINGS, gradeThresholds: { company: 500, department: 100 }, stageProbabilities: { ...DEFAULT_DEAL_SETTINGS.stageProbabilities, discovery: 20 } };
      const key = { namespace: 'crm', module: 'deal_settings', actor };
      await f.config.change({ ...key, expectedVersion: 0, payload: next, operation: 'change' });
      await expect(f.config.change({ ...key, expectedVersion: 0, payload: next, operation: 'change' })).rejects.toMatchObject(conflict('VERSION_CONFLICT'));
      await expect(f.config.change({ ...key, expectedVersion: 1, payload: { ...next, winReasons: [] }, operation: 'change' })).rejects.toMatchObject({ status: 400 });
      await expect(f.config.change({ ...key, actor: { userId: '4', roles: ['crm_sales'] }, expectedVersion: 1, payload: next, operation: 'change' })).rejects.toMatchObject(denied);
      expect(await f.deal(4, { amount: 500 })).toMatchObject({ controlLevel: 'company', probability: 20, weightedAmount: 100 });

      await f.config.change({ ...key, expectedVersion: 1, payload: DEFAULT_DEAL_SETTINGS, operation: 'change' });
      expect(await f.deal(4, { amount: 500 })).toMatchObject({ controlLevel: 'self' });
      await f.config.rollback({ ...key, expectedVersion: 2, targetVersion: 1 });
      expect(await f.config.get('crm', 'deal_settings')).toMatchObject({ version: 3, value: next });
      await expect(f.pg.exec('DELETE FROM wb_platform_config_snapshots')).rejects.toThrow('immutable');
    } finally {
      unregister();
    }
  });

  it('falls back to the defaults for a missing or broken payload', async () => {
    const broken = [null, {}, { ...DEFAULT_DEAL_SETTINGS, extra: 1 }, { ...DEFAULT_DEAL_SETTINGS, gradeThresholds: { company: 1, department: 2 } },
      { ...DEFAULT_DEAL_SETTINGS, stageProbabilities: { ...DEFAULT_DEAL_SETTINGS.stageProbabilities, won: 90 } }, { ...DEFAULT_DEAL_SETTINGS, defaultColumns: ['unknown'] }];
    expect(broken.map(validDealSettings)).toEqual(broken.map(() => false));
    await f.configure('crm', 'deal_settings', broken[3]);
    await expect(f.deals.settings.deal()).resolves.toEqual(DEFAULT_DEAL_SETTINGS);
    await f.pg.exec('ALTER TABLE wb_platform_configs RENAME TO configs_offline');
    try {
      await expect(f.deals.settings.deal()).resolves.toEqual(DEFAULT_DEAL_SETTINGS);
    } finally {
      await f.pg.exec('ALTER TABLE configs_offline RENAME TO wb_platform_configs');
    }
  });

  it('refuses every action without a readable rule', async () => {
    const deal = await f.deal(4);
    const actor = await f.actor(4);
    const refused = async (code: string) => {
      await expect(f.actions.listDeals(actor, {})).rejects.toMatchObject({ status: 403, code });
      await expect(f.actions.updateDeal(actor, { dealId: deal.id, version: 1, name: '改' })).rejects.toMatchObject({ status: 403, code });
    };
    for (const payload of [{ rules: [] }, { rules: 'broken' }, { rules: policyRules().map(rule => ({ ...rule, domain: 'other' })) },
      { rules: policyRules().map(rule => ({ ...rule, allowedRoles: [] })) }]) {
      await f.configure('platform', 'rbac_policies', payload);
      await refused('CRM_ACTION_DENIED');
    }
    await f.pg.exec('DELETE FROM wb_platform_configs');
    await refused('CRM_ACTION_DENIED');
    await f.pg.exec('ALTER TABLE wb_platform_configs RENAME TO configs_offline');
    try {
      await refused('POLICY_UNAVAILABLE');
    } finally {
      await f.pg.exec('ALTER TABLE configs_offline RENAME TO wb_platform_configs');
    }
  });

  it('accepts lines switched on in the shared catalog only', async () => {
    const account = await f.account(4);
    const items = [{ code: 'alpha', label: 'Alpha', enabled: false, order: 1 }];
    await f.configure('platform', 'product_lines', { items });
    await expect(f.deal(4, { accountId: account.id })).rejects.toMatchObject(invalid('PRODUCT_LINE_DISABLED'));
    await f.configure('platform', 'product_lines', { items: [{ ...items[0], enabled: true }] });
    await expect(f.deal(4, { accountId: account.id })).resolves.toMatchObject({ productLine: 'alpha' });
    await f.configure('platform', 'product_lines', { items: 'broken' });
    await expect(f.deal(4, { accountId: account.id })).rejects.toMatchObject({ status: 503 });
  });

  it('resolves display names for deal owners, timeline actors, and blocker assignees from host users', async () => {
    const ownerRow = f.state.tables.users.find(row => row.id === 4)!;
    const assigneeRow = f.state.tables.users.find(row => row.id === 20)!;
    ownerRow.nickname = '示例销售';
    assigneeRow.username = '示例工程';

    const sales = await f.actor(4);
    const deal = await f.deal(4);
    expect(deal.ownerName).toBe('示例销售');

    const listed = await f.actions.listDeals(sales, {});
    expect(listed.items[0].ownerName).toBe('示例销售');

    const board = await f.actions.dealBoard(sales, {});
    expect(board.stages[0].items[0].ownerName).toBe('示例销售');

    await f.actions.createBlocker(sales, {
      dealId: deal.id,
      title: '示例卡点',
      targetDepartment: '技术支持部',
      assigneeId: '20',
      dueDate: '2026-12-20T00:00:00.000Z',
    });

    const detail = await f.actions.getDeal(sales, { dealId: deal.id });
    expect(detail.deal.ownerName).toBe('示例销售');
    expect(detail.blockers[0].assigneeName).toBe('示例工程');

    const timeline = await f.actions.timeline(sales, { dealId: deal.id });
    expect(timeline.items[0].actorName).toBe('示例销售');
  });
});
