import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { requireAccess } from '../../workbench-shell/src/server/platform-config/service';
import { handlers } from '../src/server/modules/quotes';
import { operations, type Kind } from '../src/server/modules/quotes/common';
import { cityKey } from '../src/server/modules/quotes/geography';
import { calculate, registerSettings } from '../src/server/modules/quotes/pricing';
import { guardQuoteWrites, quoteIndexes, upgradeQuotes } from '../src/server/modules/quotes/schema';
import { createQuoteService, type QuoteService } from '../src/server/modules/quotes/service';
import type { Submission, Workflow } from '../src/server/modules/quotes/workflow';
import { dealFixture, httpContext, policyRules, type DealFixture, type Row } from './deal-fixture';

const product = { productCode: 'TEST-A', model: 'M-01', line: 'alpha', category: '组件', name: '示例产品' };
const rule = { currency: 'CNY', minDiscount: '0.75', approvalLevel: 2, toDealRate: 1,
  floors: [{ productCode: product.productCode, floor: '80' }] };
const policy = { currencies: [rule] };
const item = { productCode: product.productCode, qty: 1, unitPrice: '100', discount: '1', taxRate: '0.13' };
const expiresAt = '2027-01-10T00:00:00.000Z';
const draft = { currency: 'CNY', taxIncluded: false, expiresAt, items: [item] };
const registration = { customerName: 'ＡＢ 测试股份公司', countryCode: '中国', province: '浙江省', city: '杭州市',
  productCode: 'M-01', amount: '100.05', expiresAt };
const key = (record: Row) => ({ id: record.id, lockVersion: record.lockVersion });
const blocked = { status: 409, code: 'BLOCKED' };
const denied = { status: 403 };

describe('line pricing', () => {
  it('rounds each line before summing and converts tax in both directions', () => {
    const small = { ...item, unitPrice: '1.005', taxRate: 0 };
    expect(calculate({ ...draft, items: [small, small] }, [product], 'alpha', policy).preview)
      .toMatchObject({ netTotal: '2.02', grossTotal: '2.02', items: [{ subtotal: '1.01' }, { subtotal: '1.01' }] });
    expect(calculate({ ...draft, taxIncluded: true, items: [{ ...item, unitPrice: '113' }] }, [product], 'alpha', policy).preview)
      .toMatchObject({ netTotal: '100.00', grossTotal: '113.00' });
    expect(calculate({ ...draft, currency: 'JPY', items: [{ ...small, unitPrice: '90.5' }] }, [product], 'alpha',
      { currencies: [{ ...rule, currency: 'JPY' }] }).preview.netTotal).toBe('91');
  });

  it('routes equality, missing evidence and whole order discount to approval without disclosing rules', () => {
    const preview = (line: Row) => calculate({ ...draft, items: [line] }, [product], 'alpha', policy).preview;
    for (const line of [{ ...item, discount: '0.80' }, { ...item, unitPrice: 80 }, { ...item, unitPrice: 200, discount: '0.75' },
      { spec: '定制样件', qty: 1, unitPrice: 120, discount: 1, taxRate: 0 }]) {
      const result = preview(line);
      expect(result).toMatchObject({ requiresApproval: true, approvalLevel: 2 });
      expect(JSON.stringify(result)).not.toMatch(/floor|cost|margin|minDiscount|toDealRate/i);
    }
    expect(preview({ ...item, discount: '0.800001' }).requiresApproval).toBe(false);
    for (const patch of [{ unitPrice: 0 }, { qty: -1 }, { discount: 1.1 }, { taxRate: -1 }, { subtotal: '1' }]) {
      expect(() => preview({ ...item, ...patch })).toThrow('INVALID_ARGUMENTS');
    }
    expect(() => calculate(draft, [product], 'alpha', { currencies: [{ ...rule, floors: 'private' }] }))
      .toThrow('PRICING_UNAVAILABLE');
  });
});

let f: DealFixture, service: QuoteService, remove: () => void;
let submitted: Submission, decision: Awaited<ReturnType<Workflow['inspect']>>;
const send = vi.fn(async () => {});
let sequence = 0;
const workflow: Workflow = {
  async start(input) {
    submitted = input;
    return { workflowId: '1', instanceId: String(++sequence) };
  },
  async inspect() { return decision; },
  send,
};
const rules = () => (['quote', 'channel'] as const).flatMap(kind =>
  ['read', ...operations[kind].filter(action => !['get', 'list'].includes(action)), ...(kind === 'quote' ? ['approve'] : [])]
    .map(action => ({ domain: 'crm', action: kind + '.' + action, allowedRoles: ['crm_admin', 'crm_sales', 'crm_global_viewer'] })));
const request = async (kind: Kind, action: string, data: Row, by = 4): Promise<Row> =>
  service.execute(kind, action, await f.actor(by), data);
const quote = (action: string, raw: Row, by?: number) => request('quote', action, raw, by);
const channel = (action: string, raw: Row, by?: number) => request('channel', action, raw, by);
const save = async (extra: Row = {}) => quote('save', { dealId: (await f.deal(4)).id, ...draft, ...extra });

beforeAll(async () => {
  f = await dealFixture();
  await f.reset();
  await upgradeQuotes(f.db);
  remove = registerSettings(f.db);
  service = createQuoteService(f.db, f.read, {
    workflow, notify: f.notify, now: () => f.state.clock, effective: async id => f.state.delegates.get(id) ?? id,
  });
}, 30_000);
beforeEach(async () => {
  f.at('2026-12-16T02:00:00Z');
  decision = null;
  send.mockClear();
  f.notify.mockClear();
  f.state.delegates.clear();
  await f.pg.exec('TRUNCATE crm_quotes,crm_quote_items,crm_channel_registrations,sw_governance_audit_logs');
  await f.configure('platform', 'rbac_policies', { rules: [...policyRules(), ...rules()] });
  await f.configure('crm', 'quote_products', { items: [product, { ...product, line: 'beta', productCode: 'OTHER', model: null }] });
  await f.configure('crm', 'quote_pricing_policy', policy);
});
afterAll(async () => { remove(); await f.pg.close(); });

it('checks eight named keys on upgrade and guards the conflict target before writing', async () => {
  await upgradeQuotes(f.db);
  const names = quoteIndexes.map(([, name]) => name);
  expect(names).toHaveLength(8);
  expect(names.every(name => /^[a-z_0-9]{1,35}$/.test(name))).toBe(true);
  const indexes = await f.rows("SELECT indexname FROM pg_indexes WHERE schemaname='public'");
  expect(indexes.filter(r => names.includes(String(r.indexname)))).toHaveLength(8);
  expect(new Set(indexes.map(r => r.indexname)).size).toBe(indexes.length);
  await f.pg.exec('DROP INDEX uq_crm_q_no; CREATE UNIQUE INDEX uq_crm_q_no ON crm_quotes (version_no,quote_no)');
  try {
    await expect(upgradeQuotes(f.db)).rejects.toThrow('uq_crm_q_no');
    await expect(guardQuoteWrites(f.db)).rejects.toThrow('uq_crm_q_no');
  } finally {
    await f.pg.exec('DROP INDEX uq_crm_q_no');
    await guardQuoteWrites(f.db);
  }
});

it('keeps policy history restricted and rolls back through the shared config registry', async () => {
  const namespace = 'crm', module = 'quote_pricing_policy';
  const actor = { userId: '1', roles: ['crm_admin'] };
  const definition = f.config.definition(namespace, module);
  expect(() => requireAccess(definition, { userId: '4', roles: ['crm_sales'] })).toThrow('FORBIDDEN');
  await f.config.change({ namespace, module, operation: 'change', actor, expectedVersion: 1, payload: policy });
  await f.config.change({ namespace, module, operation: 'change', actor, expectedVersion: 2, payload: { currencies: [] } });
  await expect(f.config.rollback({ namespace, module, actor, targetVersion: 2, expectedVersion: 3 }))
    .resolves.toMatchObject({ version: 4, value: policy });
});

it('uses live membership, scoped reads and a masked global projection even with overbroad grants', async () => {
  const api = handlers('quote', f.read, service);
  const next = async () => {};
  await expect(api.list(httpContext('GET'), next)).rejects.toMatchObject({ status: 401 });
  await expect(api.list(httpContext('GET', 4, 'crm_admin'), next)).rejects.toMatchObject(denied);
  await expect(api.save(httpContext('POST', 4, 'crm_sales', {}), next)).rejects.toMatchObject({ status: 422 });
  await expect(quote('products', { line: 'alpha', category: '组件' })).resolves.toEqual({ rows: [product], total: 1 });
  const saved = await save();
  await expect(quote('get', { id: saved.id }, 7)).rejects.toMatchObject(denied);
  await expect(quote('list', {}, 7)).resolves.toMatchObject({ total: 0 });
  const registered = await channel('submit', registration);
  const viewer = { ...await f.actor(9), roles: ['crm_global_viewer' as const], productLines: ['beta'] };
  const summary = await service.execute('quote', 'get', viewer, { id: saved.id });
  expect(summary).toMatchObject({ allowedActions: ['get'], status: 'draft' });
  expect(JSON.stringify(summary)).not.toMatch(/items|approval|reason|lockVersion|dealId|TEST-A/i);
  await expect(service.execute('channel', 'get', viewer, { id: registered.id }))
    .resolves.toEqual({ id: registered.id, status: 'pending', allowedActions: ['get'] });
  await expect(service.execute('quote', 'export', viewer, key(saved))).rejects.toMatchObject(denied);
  await expect(service.execute('channel', 'submit', viewer, registration)).rejects.toMatchObject(denied);
  await f.configure('platform', 'rbac_policies', { rules: [] });
  await expect(quote('get', { id: saved.id })).rejects.toMatchObject(denied);
});

it('separates business revisions and stale locks, confirms once and expires the previous approved version', async () => {
  const first = await save();
  const saved = await quote('save', { ...key(first), dealId: first.dealId, ...draft });
  expect(saved).toMatchObject({ versionNo: 1, lockVersion: 2 });
  await expect(quote('submit', key(first))).rejects.toMatchObject({ status: 409, code: 'STALE' });
  const approved = await quote('submit', key(saved));
  expect(approved.status).toBe('approved');
  expect(await f.stored(String(saved.dealId))).toMatchObject({ amount: '113.00', weighted_amount: '11.30' });
  await expect(quote('submit', key(approved))).rejects.toMatchObject(blocked);
  expect(await f.audits('quote_approved')).toHaveLength(1);
  const actor = await f.actor(4);
  const offset = f.state.statements.length;
  await expect(service.preflight('send', actor, key(approved))).resolves.toMatchObject({ eligible: true });
  expect(f.state.statements.slice(offset).some(sql => /^\s*(INSERT|UPDATE|DELETE|CREATE)\b/i.test(sql))).toBe(false);
  expect(send).not.toHaveBeenCalled();
  const document = await quote('export', key(approved));
  expect(document).toMatchObject({ items: [{ subtotal: '100.00' }] });
  expect(JSON.stringify(document)).not.toMatch(/approval|floor|policy|cost|margin/i);
  await quote('send', key(approved));
  expect(send).toHaveBeenCalledOnce();
  const revised = await quote('revise', key(approved));
  expect(revised).toMatchObject({ quoteNo: approved.quoteNo, versionNo: 2, lockVersion: 1, status: 'draft' });
  await expect(quote('get', { id: first.id })).resolves.toMatchObject({ status: 'approved' });
  const latest = await quote('submit', key(revised));
  await expect(quote('get', { id: first.id })).resolves.toMatchObject({ status: 'expired' });
  await expect(quote('void', { ...key(latest), reason: '' })).rejects.toMatchObject({ status: 422 });
  const cancelled = await quote('void', { ...key(latest), reason: '撤回' });
  await expect(quote('send', key(cancelled))).rejects.toMatchObject(blocked);
});

it('rechecks policy on submit, ignores obsolete callbacks and applies a delegated decision only once', async () => {
  const first = await save();
  await f.configure('crm', 'quote_pricing_policy', { currencies: [{ ...rule, minDiscount: 1 }] });
  const pending = await quote('submit', key(first));
  expect(pending.status).toBe('pending');
  for (const action of ['export', 'send']) await expect(quote(action, key(pending))).rejects.toMatchObject(blocked);
  expect(send).not.toHaveBeenCalled();
  const original = submitted;
  f.state.delegates.set('3', '1');
  const assignment = { context: original, nodeId: '2', approverId: '3' };
  decision = assignment;
  await service.sweep();
  await service.sweep();
  expect(f.notify).toHaveBeenCalledOnce();
  expect(JSON.stringify(f.notify.mock.calls)).not.toMatch(/floor|price|discount|cost/i);
  decision = { ...assignment, decision: 'reject', decidedBy: '1', reason: '补充说明' };
  await service.sweep();
  const returned = await quote('get', { id: first.id });
  expect(returned).toMatchObject({ status: 'draft', reason: '补充说明' });
  await quote('submit', key(returned));
  decision = { ...assignment, decision: 'approve', decidedBy: '1' };
  await service.sweep();
  expect(await f.audits('quote_approved')).toHaveLength(0);
  decision = { ...decision, context: submitted };
  await service.sweep();
  await service.sweep();
  expect(await f.audits('quote_approved')).toHaveLength(1);
  await expect(quote('get', { id: first.id })).resolves.toMatchObject({ status: 'approved' });
});

it('does not write back over a closed deal or release expired quotes', async () => {
  const saved = await save();
  await f.pg.query("UPDATE crm_deals SET stage='lost' WHERE id=$1", [saved.dealId]);
  await expect(quote('submit', key(saved))).rejects.toMatchObject(blocked);
  expect(await f.audits('quote_approved')).toHaveLength(0);
  const approved = await quote('submit', key(await save()));
  f.at(expiresAt);
  await expect(quote('export', key(approved))).rejects.toMatchObject(blocked);
});

it('matches all four dimensions under a transaction lock and exposes only the conflict level', async () => {
  const equivalent = { ...registration, customerName: 'ab测试股份公司', countryCode: 'cn', city: '杭州', productCode: 'test-a' };
  const results = await Promise.allSettled([channel('submit', registration), channel('submit', equivalent, 5)]);
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409, code: 'DUPLICATE' } });
  await expect(channel('check', equivalent, 7)).resolves.toEqual({ conflict: 'hard' });
  const other = { ...registration, customerName: '另一家企业' };
  await expect(channel('check', other)).resolves.toEqual({ conflict: 'soft' });
  await expect(channel('submit', other)).resolves.toMatchObject({ status: 'pending' });
  await expect(channel('check', { ...registration, city: '宁波', customerName: 'AB测试股份公司甲' }))
    .resolves.toEqual({ conflict: 'soft' });
  await expect(channel('check', { ...registration, city: '广州' })).rejects.toMatchObject({ status: 422 });
  await expect(cityKey('浙江', '杭州', async () => { throw new Error('offline'); })).resolves.toBe('浙江/杭州');
  await expect(cityKey('浙江', '杭州', async () => [{ province: '浙江', city: '杭州' }, { province: '浙江', city: '宁波' }]))
    .rejects.toMatchObject({ status: 422 });
});

it('requires an independent reviewer and a reason, releases occupancy and privately reminds the owner once', async () => {
  const first = await channel('submit', registration);
  await expect(channel('approve', { id: first.id })).rejects.toMatchObject(denied);
  await expect(channel('reject', { id: first.id }, 1)).rejects.toMatchObject({ status: 422 });
  await expect(channel('reject', { id: first.id, reason: '材料不足' }, 1)).resolves.toMatchObject({ status: 'rejected', reason: '材料不足' });
  const second = await channel('submit', registration);
  await expect(channel('approve', { id: second.id }, 1)).resolves.toMatchObject({
    status: 'approved', startsAt: f.state.clock.toISOString(), expiresAt,
  });
  f.at('2027-01-03T00:00:00Z');
  await service.sweep();
  await service.sweep();
  expect(f.notify).toHaveBeenCalledOnce();
  expect(f.notify.mock.calls[0][0]).toMatchObject({ recipientUserId: '4', eventType: 'status_change' });
  f.at(expiresAt);
  await expect(channel('check', { ...registration, expiresAt: '2027-03-01' })).resolves.toEqual({ conflict: 'none' });
});
