// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PoolPage, ReturnToPoolDialog } from '../src/client/DealsPage';
import { returnBlocker } from '../src/client/components/ReturnToPoolDialog';
import { returnToPool, type AccountRecord, type PoolItem } from '../src/client/api';
import { DEFAULT_POOL_POLICY, RETURN_REASONS } from '../src/shared/pool-domain';

const date = '2026-01-10T12:00:00Z';
const examples: PoolItem[] = [
  {
    accountId: '21', accountCode: 'hidden-code', name: '上海样本声学仪器有限公司', grade: 'A', ownershipType: 'independent',
    region: '东区', productLine: '甲类', dormantDays: 200, lastDealMonth: '2022-01', dealBand: '100 万以上',
    contactCount: 3, reason: 'dormant_unowned', reasonLabel: '无负责人且长期沉睡', enteredAt: date, version: 4, claimableAt: null,
  },
  {
    accountId: '22', accountCode: 'hidden-code', name: '深圳示例精密科技有限公司', grade: 'D', ownershipType: 'independent',
    region: '西区', productLine: '乙类', dormantDays: 10, lastDealMonth: null, dealBand: '无历史成交',
    contactCount: 0, reason: 'no_demand', reasonLabel: RETURN_REASONS.no_demand, enteredAt: date, version: 2, claimableAt: null,
  },
];
const account = {
  id: '21', name: '样本客户', version: 8,
  erpSummary: { hasOverseasDeal: false, poolLocks: [], activeDealCount: 0, lastDealAt: date },
} as unknown as AccountRecord;

const meta = {
  quota: { holding: 3, claimedThisMonth: 2 }, policy: DEFAULT_POOL_POLICY, dormantDays: 90, entry: { paused: false },
  actions: ['pool.read', 'pool.claim', 'pool.return', 'pool.insights_read', 'pool.audit_read', 'pool.assign'],
  productLines: ['甲类', '乙类'], returnReasons: Object.entries(RETURN_REASONS).map(([key, label]) => ({ key, label })),
};
const json = (data: unknown, status = 200) => Response.json(status === 200 ? { data } : data, { status });
const detail = (item: PoolItem) => ({
  item: { ...item, version: item.version + 1 }, claimableAt: null,
  history: [{ action: 'return', actorName: '成员甲', at: date, reasonLabel: null, detail: 'private-data' }],
});

type Call = { action: string; query: URLSearchParams; method: string; body?: unknown };
function serve(override?: (request: Call) => Response | Promise<Response> | undefined) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const [url, query] = input.split('?');
    expect(url.startsWith('/api/crmWorkbench:')).toBe(true);
    const action = url.split(':')[1];
    const request = { action, query: new URLSearchParams(query), method: init.method!, body: init.body && JSON.parse(String(init.body)) };
    calls.push(request);
    const result = override?.(request);
    if (result) return result;
    switch (action) {
      case 'access': return json({ roles: ['crm_sales'], readOnly: false });
      case 'poolMetadata': return json(meta);
      case 'listPool': return json({ items: examples, total: 2, page: 1, pageSize: 20 });
      case 'getPoolAccount': return json(detail(examples.find(row => row.accountId === request.query.get('accountId'))!));
      case 'poolInsights': return json({ summary: { claimed: 4, activated: 1, activationRate: 0.25, deals: 1, protectedAtEnd: 8 } });
      case 'getPoolPolicy': return json({ value: DEFAULT_POOL_POLICY, editable: true });
      case 'poolReminders': return json({ items: [] });
      case 'listAccounts': return json({ items: [], total: 0, page: 1, pageSize: 20 });
      case 'returnToPool': return json({ accountId: '21', version: 9 });
      case 'claimPoolAccount': return json({ account });
      case 'addTimelineNote': return json({ accountId: '21', replayed: false });
      default: throw new Error('Unexpected action ' + action);
    }
  }));
  return (action: string) => calls.filter(call => call.action === action);
}

async function start() {
  const onOpenBlueprint = vi.fn(), onOpenAccount = vi.fn();
  render(<PoolPage onOpenBlueprint={onOpenBlueprint} onOpenAccount={onOpenAccount} />);
  const table = await screen.findByRole('table', { name: '国内公海' });
  return { table, onOpenBlueprint, onOpenAccount };
}
async function choose(label: string, name: string | RegExp) {
  fireEvent.keyDown(await screen.findByRole('combobox', { name: label }), { key: 'ArrowDown' });
  fireEvent.click(await screen.findByRole('option', { name }));
}

beforeEach(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

it('shows six columns with outline action buttons and loads insights, advanced filters and admin data only when appropriate', async () => {
  const calls = serve();
  const { table, onOpenBlueprint } = await start();
  expect(within(table).getAllByRole('columnheader')).toHaveLength(6);
  expect(within(table).getByText('上海样本声学仪器有限公司')).toBeTruthy();
  expect(table.textContent).not.toContain('***');
  const buttons = within(table).getAllByRole('button', { name: '认领跟进' });
  expect(buttons).toHaveLength(2);
  expect(buttons.every(btn => btn.getAttribute('data-variant') === 'outline')).toBe(true);
  expect(screen.getByText('本月认领 2 / 20')).toBeTruthy();
  expect(screen.queryByText('管理治理')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(calls('poolInsights')).toHaveLength(0);
  fireEvent.click(screen.getByText('系统蓝图'));
  expect(onOpenBlueprint).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('展开洞察 ▾'));
  expect(await screen.findByText('25.0%')).toBeTruthy();
  expect(document.querySelector('[data-slot="trend-chart"]')).toBeTruthy();
  expect(calls('poolInsights')).toHaveLength(1);
  fireEvent.click(screen.getByText('筛选 ▾'));
  expect(screen.getAllByRole('combobox')).toHaveLength(4);
  expect(document.querySelector('select')).toBeNull();
  await choose('入池原因', '客户暂无需求');
  await waitFor(() => expect(calls('listPool').at(-1)?.query.get('reason')).toBe('no_demand'));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '样本' } });
  await waitFor(() => expect(calls('listPool').at(-1)?.query.get('keyword')).toBe('样本'));
  expect(calls('listPoolEvents')).toHaveLength(0);
  expect(calls('getPoolPolicy')).toHaveLength(0);
});

it('counts quick filters, disables cooldown action buttons and identifies my returns by personal cooldown', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-01-12T12:00:00Z'));
  const cooldownAt = '2026-02-10T12:00:00Z';
  serve(call => {
    if (call.action === 'listPool') {
      return json({ items: [examples[0], { ...examples[1], claimableAt: cooldownAt }], total: 2, page: 1, pageSize: 20 });
    }
    if (call.action === 'getPoolAccount' && call.query.get('accountId') === '22') {
      return json({ ...detail(examples[1]), claimableAt: cooldownAt });
    }
  });
  const { table } = await start();
  await waitFor(() => expect(screen.getByText('我曾释放').closest('button')?.textContent).toContain('1'));
  expect(screen.getByText('新释放').closest('button')?.textContent).toContain('2');
  const cooldownBtn = within(table).getByRole('button', { name: '冷却剩 29 天' }) as HTMLButtonElement;
  expect(cooldownBtn.disabled).toBe(true);
  expect(cooldownBtn.getAttribute('data-variant')).toBe('outline');
  expect(within(table).getAllByRole('button', { name: '认领跟进' })).toHaveLength(1);
  fireEvent.click(screen.getByText('沉睡老客'));
  expect(table.textContent).not.toContain('深圳示例精密科技有限公司');
  fireEvent.click(screen.getByText('我曾释放'));
  expect(table.textContent).not.toContain('上海样本声学仪器有限公司');
  fireEvent.click(within(table).getByText('深圳示例精密科技有限公司'));
  expect(await screen.findByText(/起可再次认领/)).toBeTruthy();
  expect(screen.getByText('确认认领到我的客户').closest('button')?.disabled).toBe(true);
});

it('opens the 720px preview via action button without double-triggering, claims with latest version and refreshes', async () => {
  let finish!: (result: Response) => void;
  const calls = serve(call => call.action === 'getPoolAccount' && call.query.get('accountId') === '21'
    ? new Promise<Response>(resolve => { finish = resolve; }) : undefined);
  const { table } = await start();
  fireEvent.click(within(table).getAllByRole('button', { name: '认领跟进' })[0]);
  const drawer = await screen.findByRole('dialog');
  expect(drawer.getAttribute('data-size')).toBe('lg');
  expect(calls('getPoolAccount').filter(c => c.query.get('accountId') === '21')).toHaveLength(1);
  const chrome = drawer.querySelector('[data-slot="detail-drawer-chrome"]')!;
  expect(chrome.textContent).toContain('认领前速览');
  expect(drawer.textContent).toContain('上海样本声学仪器有限公司');
  expect(drawer.textContent).toContain('1 / 2');
  expect(within(drawer).getByRole('button', { name: '关闭' })).toBeTruthy();
  fireEvent.click(within(drawer).getByRole('button', { name: '下一家' }));
  await within(drawer).findByText('联系方式认领后解锁');
  await act(async () => finish(json(detail(examples[0]))));
  expect(drawer.textContent).toContain('2 / 2');
  expect(drawer.textContent).toContain('深圳示例精密科技有限公司');
  expect(drawer.textContent).toContain('认领后本月还可认领 17 家');
  expect(drawer.textContent).not.toMatch(/最近成交月|未填写|private-data|hidden-code|样本/);
  fireEvent.click(screen.getByText('确认认领到我的客户'));
  await screen.findByText(/认领成功/);
  expect(calls('claimPoolAccount')).toMatchObject([{ method: 'POST', body: { accountId: '22', version: 3 } }]);
  await waitFor(() => expect(calls('listPool')).toHaveLength(2));
  expect(calls('poolMetadata')).toHaveLength(2);
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes a contested claim and refreshes the list on conflict', async () => {
  const calls = serve(call => call.action === 'claimPoolAccount' ? json({ errors: [{ code: 'POOL_ALREADY_CLAIMED' }] }, 409) : undefined);
  const { table } = await start();
  fireEvent.click(within(table).getByText('上海样本声学仪器有限公司'));
  await screen.findByText('客户画像');
  fireEvent.click(screen.getByText('确认认领到我的客户'));
  expect(await screen.findByText(/已被认领/)).toBeTruthy();
  await waitFor(() => expect(calls('listPool')).toHaveLength(2));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('preserves the preview scope on reads and account links and prevents writes', async () => {
  window.history.replaceState({}, '', '/crm/pool?previewUserId=32');
  const calls = serve(call => call.action === 'poolReminders'
    ? json({ items: [{ accountId: '22', name: '临期客户', workdaysLeft: 3, dueAt: date }] }) : undefined);
  const { table, onOpenAccount } = await start();
  fireEvent.click(within(table).getByText('上海样本声学仪器有限公司'));
  await screen.findByText('客户画像');
  expect(screen.getByText('确认认领到我的客户').closest('button')?.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  expect(calls('getPoolAccount').every(c => c.query.get('previewUserId') === '32')).toBe(true);
  expect(calls('claimPoolAccount')).toHaveLength(0);
  fireEvent.click(screen.getByText('保护与温柔提醒'));
  fireEvent.click(await screen.findByText('查看客户全景 →'));
  expect(onOpenAccount).toHaveBeenCalledWith('/crm/accounts/22?previewUserId=32');
  expect(screen.queryByText('记一条跟进')).toBeNull();
});

it('shows a 730-day lock and renews reminders after a follow-up', async () => {
  let saved = false;
  const calls = serve(({ action }) => {
    if (action === 'listAccounts') return json({ items: [account], total: 1, page: 1, pageSize: 20 });
    if (action === 'poolReminders') return json({ items: saved ? [] : [{ accountId: '22', name: '临期客户', workdaysLeft: 3, dueAt: date }] });
    if (action === 'addTimelineNote') saved = true;
  });
  const { onOpenAccount } = await start();
  fireEvent.click(screen.getByText('保护与温柔提醒'));
  await screen.findByText('730 天成交硬锁保护');
  expect(screen.getByText(/最近成交/).textContent).toContain('2028-01-10');
  expect(calls('listAccounts')[0].query.get('segment')).toBe('protected');
  expect(calls('listAccounts')[0].query.get('view')).toBe('personal');
  const row = (await screen.findByText('距温柔提醒剩 3 天')).closest('.sw-crm-surface') as HTMLElement;
  fireEvent.click(within(row).getByText('查看客户全景 →'));
  expect(onOpenAccount).toHaveBeenCalledWith('/crm/accounts/22');
  fireEvent.click(within(row).getByText('记一条跟进'));
  fireEvent.change(screen.getByLabelText('跟进内容'), { target: { value: '下周继续沟通' } });
  fireEvent.click(screen.getByText('保存跟进'));
  await waitFor(() => expect(calls('poolReminders')).toHaveLength(2));
  expect(calls('addTimelineNote')).toMatchObject([{ method: 'POST', body: { note: '下周继续沟通', accountId: '22', eventKey: expect.any(String) } }]);
  expect(screen.queryByText('距温柔提醒剩 3 天')).toBeNull();
  expect(screen.getByText(/09:05/)).toBeTruthy();
});

it('limits governance to administrators and assigns by member name without exposing event details', async () => {
  const calls = serve(({ action, query }) => {
    if (action === 'access') return json({ roles: ['crm_admin'], readOnly: false });
    if (action === 'listPool' && query.has('grade')) return json({ items: examples.slice(0, 1), total: 1, page: 1, pageSize: 5 });
    if (action === 'listPoolEvents') return json({ items: [{
      id: 'event-hidden', action: 'assign', maskedName: '样本***', actorName: '成员甲', memberName: '成员乙',
      detail: { note: 'private-data' }, at: date,
    }], hasMore: false, page: 1, pageSize: 20 });
    if (action === 'poolAssignees') return json({ items: [
      { name: '成员丙', id: '42', available: true, holding: 1, holdingLimit: 20, claimedThisMonth: 1, monthlyClaimLimit: 10 },
    ] });
    if (action === 'assignPoolAccount') return json({ ownerName: '成员丙', notified: false });
  });
  await start();
  fireEvent.click(screen.getByText('管理治理'));
  await screen.findByText('成员甲');
  expect(document.body.textContent).toContain('成员乙');
  expect(document.body.textContent).not.toMatch(/private-data|event-hidden/);
  expect(screen.getByText('前往平台配置中心 →')).toBeTruthy();
  expect(screen.getByText('公海治理规则')).toBeTruthy();
  expect(calls('listPool').at(-1)?.query.get('grade')).toBe('A');
  await choose('审计动作', '认领');
  await waitFor(() => expect(calls('listPoolEvents').at(-1)?.query.get('action')).toBe('claim'));
  fireEvent.click(screen.getByRole('button', { name: '定向指派' }));
  await choose('接收成员', /成员丙/);
  fireEvent.click(screen.getByText('确认指派'));
  await screen.findByText(/通知发送失败/);
  expect(calls('assignPoolAccount')).toMatchObject([{ method: 'POST', body: { accountId: '21', ownerId: '42', version: 4 } }]);
});

it('requires a return reason and a separate danger confirmation, with cancellation before writing', async () => {
  const calls = serve();
  const returned = vi.fn();
  render(<ReturnToPoolDialog account={account} onClose={vi.fn()} onReturned={returned} />);
  expect(screen.getByText('下一步').closest('button')?.disabled).toBe(true);
  await choose('退回原因', '客户暂无需求');
  fireEvent.click(screen.getByText('下一步'));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('30 天');
  fireEvent.click(within(dialog).getByText('取消'));
  expect(calls('returnToPool')).toHaveLength(0);
  fireEvent.click(screen.getByText('下一步'));
  fireEvent.click(await screen.findByRole('button', { name: '确认退回' }));
  await waitFor(() => expect(returned).toHaveBeenCalledOnce());
  expect(calls('returnToPool')).toMatchObject([{ method: 'POST', body: { accountId: '21', version: 8, reason: 'no_demand' } }]);
});

it('explains ledger, overseas and open-deal locks before confirmation', () => {
  const blocked = (facts: Partial<AccountRecord['erpSummary']>) => returnBlocker({ ...account, erpSummary: { ...account.erpSummary, ...facts } });
  expect(blocked({ poolLocks: ['RECENT_DEAL'] })).toContain('730 天');
  expect(blocked({ hasOverseasDeal: true })).toContain('海外');
  expect(blocked({ activeDealCount: 1 })).toContain('在途商机');
});

it.each([
  [400, 'OPEN_DEAL', '在途商机'], [400, 'OVERSEAS_ISOLATED', '海外'], [403, 'RETURN_OWNER_ONLY', '负责人'],
  [409, 'VERSION_CONFLICT', '客户状态'], [503, 'POOL_ENTRY_PAUSED', '同步'],
] as const)('translates pool error %s %s', async (status, code, text) => {
  serve(() => json({ errors: [{ message: code }] }, status));
  await expect(returnToPool({ accountId: '21', version: 8, reason: 'no_budget' })).rejects.toMatchObject({
    status, code, message: expect.stringContaining(text),
  });
});

it('retains the backend protection deadline', async () => {
  const message = '该客户近 730 天内有成交，保护截止 2028-01-10。';
  serve(() => json({ error: { code: 'RECENT_DEAL_PROTECTED', message } }, 400));
  await expect(returnToPool({ accountId: '21', version: 8, reason: 'no_demand' })).rejects.toThrow(message);
});
