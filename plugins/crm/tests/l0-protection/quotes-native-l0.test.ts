import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handlers, upgradeQuotes } from '../../src/server/modules/quotes';
import { operations, reads, type Kind } from '../../src/server/modules/quotes/common';
import { registerSettings } from '../../src/server/modules/quotes/pricing';
import { createQuoteService, type QuoteService } from '../../src/server/modules/quotes/service';
import { nativeWorkflow, type Workflow } from '../../src/server/modules/quotes/workflow';
import { CRM_ROLES } from '../../src/shared/roles';
import { dealFixture, httpContext, policyRules, type DealFixture, type Row } from '../deal-fixture';
import { monday, viewer } from './fixture';
import { catalog, draft, expiresAt, key, pricing, publicOnly, registration, special } from './quote-fixture';

let f: DealFixture;
let service: QuoteService;
let workflow: Workflow;
let remove: () => void;
const missing = { status: 503, code: 'WORKFLOW_UNAVAILABLE' };
const denied = { status: 403 };
const registries = (kind: Kind) => handlers(kind, f.read, service);
const rules = (['quote', 'channel'] as const).flatMap(kind =>
  [...new Set(['read', ...operations[kind].filter(name => !reads.includes(name)), 'approve'])]
    .map(name => ({ domain: 'crm', action: kind + '.' + name, allowedRoles: [...CRM_ROLES] })));

beforeAll(async () => {
  f = await dealFixture();
  await f.reset();
  viewer(f);
  await upgradeQuotes(f.db);
  remove = registerSettings(f.db);
  // There is no native task executor in PGlite. Any unexpected dispatch must fail this suite.
  const app = { pm: { get: () => ({ trigger() { throw new Error('Unexpected native dispatch'); } }) } };
  workflow = nativeWorkflow(app as unknown as Parameters<typeof nativeWorkflow>[0], f.db);
  service = createQuoteService(f.db, f.read, {
    workflow, notify: f.notify, now: () => f.state.clock, effective: async id => f.state.delegates.get(id) ?? id,
  });
}, 30000);
beforeEach(async () => {
  f.at(monday);
  f.notify.mockClear();
  f.state.delegates.clear();
  Object.assign(f.state.tables, { workflows: [], executions: [], jobs: [] });
  await f.pg.exec(`TRUNCATE crm_quotes,crm_quote_items,crm_channel_registrations,crm_deals,crm_accounts,
    sw_governance_audit_logs RESTART IDENTITY CASCADE`);
  await f.configure('platform', 'rbac_policies', { rules: [...policyRules(), ...rules] });
  await f.configure('crm', 'quote_products', catalog);
  await f.configure('crm', 'quote_pricing_policy', pricing);
});
afterAll(async () => { remove(); await f.pg.close(); });

async function call(kind: Kind, action: string, input: Row, by = 4) {
  const method = reads.includes(action) || action === 'products' ? 'GET' : 'POST';
  const ctx = httpContext(method, by, by === 1 ? 'crm_admin' : by === 9 ? 'crm_global_viewer' : 'crm_sales', input);
  try {
    await registries(kind)[action](ctx, async () => {});
    expect(ctx.set).toHaveBeenCalledWith('Cache-Control', 'no-store');
    publicOnly(ctx.body);
    return ctx.body as Row;
  } catch (error) {
    publicOnly([error, String(error)]);
    throw error;
  }
}
const crmQuotes = (action: string, input: Row, by?: number) => call('quote', action, input, by);
const save = async () => crmQuotes('save', { ...draft, dealId: (await f.deal(4)).id });
const read = (row: Row) => crmQuotes('get', { id: row.id });
const blocked = async (row: Row) => {
  for (const action of ['export', 'send']) {
    await expect(crmQuotes(action, key(row))).rejects.toMatchObject({ status: 409, code: 'BLOCKED' });
  }
};
const audit = () => f.rows('SELECT action,after_json FROM sw_governance_audit_logs ORDER BY id');

describe('L0-C04 / P0-R12 native workflow boundary', () => {
  it.each(special)('routes $label to level two and rolls back without an enabled native approval flow', async ({ items }) => {
    const input = { ...draft, dealId: (await f.deal(4)).id, items };
    const saved = await crmQuotes('save', input);
    expect(saved).toMatchObject({ status: 'draft', versionNo: 1, lockVersion: 1, requiresApproval: true, approvalLevel: 2 });
    const before = await audit();
    const start = vi.spyOn(workflow, 'start');
    try {
      await expect(crmQuotes('submit', key(saved))).rejects.toMatchObject(missing);
      expect(start).toHaveBeenCalledTimes(1);
      expect(start.mock.calls[0][0]).toEqual({ quoteId: saved.id, quoteNo: saved.quoteNo, actorId: '4',
        versionNo: 1, lockVersion: 2, policyVersion: 1, approvalLevel: 2 });
      publicOnly(start.mock.calls[0][0]);
    } finally { start.mockRestore(); }
    await blocked(saved);
    expect(await read(saved)).toMatchObject(saved);
    expect(await audit()).toEqual(before);
    publicOnly(before);
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('does not expose approval actions or trust partial, stale or unrelated native jobs', async () => {
    expect(Object.keys(registries('quote')).sort()).toEqual(
      ['export', 'get', 'list', 'preview', 'products', 'revise', 'save', 'send', 'submit', 'void']);
    const binding = { workflowId: '1', instanceId: '11' };
    const assignment = { executionId: '11', status: 1, nodeId: '7', node: { title: 'crm-quote-assignment' }, result: { approverId: '3' } };
    const final = { executionId: '11', status: 1, nodeId: '8', node: { title: 'crm-quote-decision' },
      result: { decision: 'approve', decidedBy: '1' } };
    const execution = { id: '11', workflowId: '1', status: 1, context: { quoteId: '2' } };
    f.state.tables.executions = [execution];
    for (const jobs of [[assignment], [final], [assignment, { ...final, status: 0 }],
      [assignment, { ...final, executionId: '10' }], [assignment, { ...final, node: { title: 'unrelated' } }],
      [assignment, { ...final, result: { decision: 'received' } }]]) {
      f.state.tables.jobs = jobs;
      expect(await workflow.inspect(binding)).toBeNull();
    }
    f.state.tables.jobs = [assignment, final];
    expect(await workflow.inspect({ ...binding, workflowId: '9' })).toBeNull();
    expect(await workflow.inspect({ ...binding, instanceId: '10' })).toBeNull();
    execution.status = 0;
    expect(await workflow.inspect(binding)).toEqual({ context: execution.context, nodeId: '7', approverId: '3' });
    execution.status = -1;
    expect(await workflow.inspect(binding)).toBeNull();
  });

  it('keeps stale edits separate and expires the old approval only on replacement', async () => {
    const initial = await save();
    const edit = { ...draft, ...key(initial), dealId: initial.dealId };
    const saved = await crmQuotes('save', edit);
    await expect(crmQuotes('save', edit)).rejects.toMatchObject({ status: 409, code: 'STALE' });
    expect(await read(initial)).toMatchObject({ lockVersion: 2, status: 'draft' });
    const approved = await crmQuotes('submit', key(saved));
    expect(approved.status).toBe('approved');
    expect(await crmQuotes('export', key(approved))).toMatchObject({ items: [{ subtotal: '100.00' }] });
    const revision = await crmQuotes('revise', key(approved));
    expect(revision).toMatchObject({ quoteNo: approved.quoteNo, status: 'draft', versionNo: 2 });
    await blocked(revision);
    expect((await read(approved)).status).toBe('approved');
    const replacement = await crmQuotes('submit', key(revision));
    const old = await read(approved);
    expect(old.status).toBe('expired');
    await blocked(old);
    const cancelled = await crmQuotes('void', { ...key(replacement), reason: '撤回' });
    expect(cancelled.status).toBe('void');
    await blocked(cancelled);
    expect(await f.audits('quote_approved')).toHaveLength(2);
    publicOnly(await audit());
  });

  it('rejects disabled and asynchronous sends without a success audit and blocks natural expiry', async () => {
    const approved = await crmQuotes('submit', key(await save()));
    const before = await audit();
    for (const settings of [{ enabled: false, sync: true }, { enabled: true, sync: false }]) {
      f.state.tables.workflows = [{ id: '2', key: 'crm-quote-send', ...settings }];
      await expect(crmQuotes('send', key(approved))).rejects.toMatchObject(missing);
      expect(await audit()).toEqual(before);
    }
    f.at(expiresAt);
    await service.sweep();
    const expired = await read(approved);
    expect(expired.status).toBe('expired');
    await blocked(expired);
    expect(f.notify).not.toHaveBeenCalled();
  });

  it('keeps the channel reviewer and protection window separate from quote approvals', async () => {
    const channel = (action: string, input: Row, by?: number) => call('channel', action, input, by);
    const { id } = await channel('submit', registration);
    await expect(channel('approve', { id })).rejects.toMatchObject(denied);
    expect(await channel('approve', { id }, 1)).toMatchObject({ startsAt: f.state.clock.toISOString(), expiresAt });
    expect(await channel('get', { id })).toMatchObject({ status: 'approved', expiresAt });
    expect(await channel('check', registration, 5)).toEqual({ conflict: 'hard' });
    expect(await f.audits('quote_approved')).toEqual([]);
    for (const delta of [-1, 0, 1]) {
      f.state.clock = new Date(Date.parse(expiresAt) - 7 * 86400000 + delta);
      await service.sweep();
      expect(f.notify).toHaveBeenCalledTimes(Number(delta >= 0));
    }
    publicOnly(f.notify.mock.calls);
    expect(f.notify.mock.calls[0][0]).toMatchObject({ recipientUserId: '4', objectId: 'channel-' + id });
    f.at(expiresAt);
    expect(await channel('check', { ...registration, expiresAt: '2027-03-01' })).toEqual({ conflict: 'none' });
  });

  it('restricts the global viewer to masked read actions even with permissive policy', async () => {
    const saved = await save();
    const channel = await call('channel', 'submit', registration);
    const before = await audit();
    for (const kind of ['quote', 'channel'] as const) {
      const row = kind === 'quote' ? saved : channel;
      const detail = await call(kind, 'get', { id: row.id }, 9);
      const list = await call(kind, 'list', {}, 9);
      expect(detail.allowedActions).toEqual(['get']);
      expect(list.allowedActions).toEqual(['list', 'get']);
      expect(JSON.stringify([list, detail])).not.toMatch(/items|lockVersion|approvalLevel|customerName|dealId|ownerId|TEST-A/);
      for (const action of operations[kind].filter(name => !reads.includes(name))) {
        await expect(call(kind, action, key(row), 9)).rejects.toMatchObject(denied);
      }
    }
    expect(await audit()).toEqual(before);
    expect(await read(saved)).toMatchObject(saved);
    expect(await call('channel', 'get', { id: channel.id })).toMatchObject({ status: 'pending', ownerId: '4' });
  });
});
