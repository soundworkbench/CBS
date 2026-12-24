// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { chooseOption } from './rd-select';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { complaintRequest } from '../src/client/ipd-ops/ipdOpsApi';
import { complaintKeys } from '../src/shared/ipd-ops/complaints';

vi.mock('../src/client/ipd-ops/ipdOpsApi', async importOriginal => ({
  ...await importOriginal<typeof import('../src/client/ipd-ops/ipdOpsApi')>(), complaintRequest: vi.fn(),
}));
vi.mock('../src/client/collab-ops/index', () => ({ EntityCommentThread: () => null }));
const api = vi.mocked(complaintRequest);
afterEach(() => { cleanup(); api.mockReset(); });
const issue = { id: 42, issueCode: 'CC-42', title: '模拟故障', severity: 'S1', status: 'open',
  sourceType: 'customer_complaint', productLine: '电声异响', projectId: 'DEMO', productCode: 'UNIT',
  productModel: '样机甲', faultCategory: '信号异常', reportedOn: '2026-01-02', collaborators: ['3'],
  ownerName: '成员 #2', rootCause: '', reproSteps: '', lockVersion: 3 };
const initial = { items: [issue, { ...issue, id: 43, issueCode: 'CC-43', productLine: '声像噪声', title: '样例延迟' }] } as any;
const detail = { issue, fields: { ...Object.fromEntries(complaintKeys.map(k => [k, ''])),
  severity: 'S1', status: 'open', productLine: '电声异响', title: issue.title, projectId: 'DEMO', customerAlias: '样例甲' },
  customFields: {}, ownerUserId: '2', collaborators: ['3'], canEdit: true };

it('resolves a single complaint by URL and submits collaborator changes with its original version', async () => {
  const route = readInitialRoute(undefined, { pathname: '/rd/issues', search: '?tab=complaints&complaintId=42', hash: '' });
  expect(route.nav).toBe('issues');
  api.mockResolvedValue(detail);
  render(<UnifiedIssuesView complaintId={route.queryParams?.complaintId} initialData={initial} />);
  fireEvent.click(await screen.findByLabelText('移除协同人员 3'));
  expect(api).toHaveBeenCalledWith('complaintGet', { id: 42 });
  fireEvent.change(screen.getByLabelText('协同人员 ID'), { target: { value: '4' } });
  fireEvent.click(screen.getByText('添加'));
  fireEvent.change(screen.getByLabelText('D4 根因分析'), { target: { value: '测试原因' } });
  fireEvent.click(screen.getByText('保存 8D 进展'));
  await waitFor(() => expect(api).toHaveBeenCalledWith('complaintSave', expect.objectContaining({
    id: 42, lockVersion: 3, collaborators: ['4'], fields: expect.objectContaining({ rootCause: '测试原因' }),
  })));
});

it('searches the table and registers a complaint with line-specific extensions', async () => {
  api.mockResolvedValue(detail);
  render(<UnifiedIssuesView initialSubTab="customer_complaint" initialData={initial} />);
  await vi.waitFor(() => expect(document.querySelector('[data-slot="collection-grid-list"] [data-issue-row="CC-42"]')).toBeTruthy(), { timeout: 5000 });
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索问题' }), { target: { value: '声像噪声' } });
  await vi.waitFor(() => expect(screen.queryByText(issue.title)).toBeNull(), { timeout: 5000 });
  expect(await screen.findByText('样例延迟', undefined, { timeout: 5000 })).toBeTruthy();
  fireEvent.click(screen.getByText('登记客户投诉'));
  expect(screen.getByLabelText('异响特征')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('异响特征'), { target: { value: '振动' } });
  await chooseOption(screen.getByRole('combobox', { name: '产品线' }), '数采传感');
  expect(screen.queryByLabelText('异响特征')).toBeNull();
  expect(screen.getByLabelText('采样率（Hz）')).toBeTruthy();
  await chooseOption(screen.getByRole('combobox', { name: '产品线' }), '声像噪声');
  expect(screen.queryByLabelText('异响特征')).toBeNull();
  expect(screen.queryByLabelText('采样率（Hz）')).toBeNull();
  for (const [label, value] of [['D2 投诉标题', '样例'], ['客户代称', '代称甲'], ['项目 ID', 'DEMO'], ['阵列型号', 'v1']]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByText('提交投诉'));
  await waitFor(() => expect(api).toHaveBeenCalledWith('complaintSave', expect.objectContaining({
    customFields: { arrayModel: 'v1' }, fields: expect.objectContaining({ productLine: '声像噪声' }),
  })));
});

it('shows a masked card in dry run and saves a versioned reminder rule', async () => {
  const rule = { enabled: false, dryRun: true, hour: 9, version: 2, writeback: false };
  api.mockResolvedValueOnce(rule).mockResolvedValueOnce({ cards: [{
    id: 42, customer: '样＊＊＊', severity: 'S1', href: '/rd/issues?tab=complaints&complaintId=42',
  }] }).mockResolvedValueOnce(rule);
  render(<UnifiedIssuesView complaintAdmin initialSubTab="customer_complaint" initialData={initial} />);
  fireEvent.click(screen.getByText('每日提醒规则'));
  expect(await screen.findByText(/样＊＊＊/)).toBeTruthy();
  expect(screen.getByRole('combobox', { name: '每日提醒时间' }).textContent).toContain('09:30');
  expect(api).toHaveBeenCalledWith('complaintScan', { dryRun: true });
  expect(screen.getByText('查看投诉详情')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('启用每日提醒'));
  fireEvent.click(screen.getByText('保存规则'));
  await waitFor(() => expect(api).toHaveBeenCalledWith('complaintConfigure', { ...rule, enabled: true }));
});

it('isolates the complaint ledger and opens a legacy line in the matching template', async () => {
  const data = { ...initial, items: [{ ...issue, maskedCustomer: '样＊＊＊' },
    { ...issue, id: 44, sourceSystem: 'meegle', issueCode: 'CC-44' }] };
  api.mockResolvedValue({ ...detail, customFields: { abnormalSound: '共振', extraNote: '说明' } });
  render(<UnifiedIssuesView initialSubTab="customer_complaint" initialData={data} />);
  await vi.waitFor(() => expect(document.querySelector('[data-slot="collection-grid-list"] [data-issue-row="CC-42"]')).toBeTruthy(), { timeout: 5000 });
  const headers = Array.from(document.querySelectorAll('[data-slot="collection-grid-list"] [role="columnheader"]'), el => el.textContent?.trim());
  for (const name of ['序号', '客诉内容', '产品线', '产品型号', '故障分类', '严重度', '脱敏客户', '责任人', '协同人员', '反馈日期', '状态']) {
    expect(headers).toContain(name);
  }
  expect(screen.queryByText('来源分类')).toBeNull();
  expect(screen.queryByText('CC-44')).toBeNull();
  for (const text of ['电声', '样机甲', '信号异常', '成员 #2', '成员 #3', '样＊＊＊', '2026-01-02']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  expect(screen.queryByText('客诉编号')).toBeNull();
  expect(screen.queryByText('CC-42')).toBeNull();
  const content = screen.getByRole('button', { name: issue.title });
  expect(content.querySelector('[data-issue-row]')?.getAttribute('data-issue-row')).toBe('CC-42');
  expect(content.closest('[role="row"]')?.querySelector('[col-id="sequence"]')?.textContent).toBe('1');
  fireEvent.click(content);
  await waitFor(() => expect(api).toHaveBeenCalledWith('complaintGet', { id: 42 }));
  expect(await screen.findByDisplayValue('共振')).toBeTruthy();
  await chooseOption(screen.getByRole('combobox', { name: '产品线' }), '数采传感');
  expect(screen.queryByLabelText('异响特征')).toBeNull();
  expect(screen.getByLabelText('传感器型号')).toBeTruthy();
  expect(screen.getByDisplayValue('说明')).toBeTruthy();
  await chooseOption(screen.getByRole('combobox', { name: '产品线' }), '电声');
  expect(screen.getByDisplayValue('共振')).toBeTruthy();
});

it('uses the server total only in the footer, numbers consecutive pages and keeps the original detail id', async () => {
  const first = Array.from({ length: 20 }, (_, index) => ({
    ...issue, id: index + 1, issueCode: 'CC-' + (index + 1), title: '样例 ' + (index + 1),
  }));
  const last = [
    { ...issue, title: 'CC-42：模拟故障' },
    { ...issue, id: 43, issueCode: 'CC-43', title: '【CC-2026-003】 延迟' },
    { ...issue, id: 44, issueCode: 'CC-44', title: 'CC-44', reproSteps: '重启后信号中断' },
    { ...issue, id: 45, issueCode: 'ISS-45', title: 'ISS-45 | 按键失效' },
  ];
  const load = vi.fn().mockResolvedValueOnce({ total: 24, items: first })
    .mockResolvedValueOnce({ total: 24, items: last })
    .mockResolvedValueOnce({ total: 1, items: [last[0]] });
  api.mockResolvedValue(detail);
  render(<UnifiedIssuesView initialSubTab="customer_complaint" onFetchIssues={load} />);
  const footer = (await screen.findByText('共 2 页')).closest('[data-ledger-footer]');
  expect(load).toHaveBeenCalledWith(expect.objectContaining({ sourceType: 'customer_complaint', page: 1, pageSize: 20 }));
  expect(footer?.contains(screen.getByRole('navigation', { name: '问题分页' }))).toBe(true);
  await vi.waitFor(() => expect(document.querySelector('[data-slot="collection-grid-list"] [data-issue-row="CC-1"]')).toBeTruthy(), { timeout: 5000 });
  expect(screen.getByText('样例 1').closest('[role="row"]')?.querySelector('[col-id="sequence"]')?.textContent).toBe('1');
  fireEvent.click(screen.getByRole('button', { name: '下一页' }));
  const content = await screen.findByRole('button', { name: '模拟故障' }, { timeout: 5000 });
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 20 }));
  const grid = document.querySelector('[data-slot="collection-grid-list"]')!;
  expect(grid.textContent).not.toMatch(/CC-|ISS-/);
  expect(Array.from(grid.querySelectorAll('[role="row"][row-index] [col-id="sequence"]'), cell => cell.textContent))
    .toEqual(['21', '22', '23', '24']);
  for (const title of ['延迟', '重启后信号中断', '按键失效']) expect(screen.getByText(title)).toBeTruthy();
  expect(footer?.textContent).toContain('共 24 条客诉');
  expect(footer?.textContent).toContain('共 2 页');
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索问题' }), { target: { value: '模拟' } });
  await screen.findByText('共 1 条客诉');
  expect(load).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, q: '模拟' }));
  expect(screen.getByText('共 1 页')).toBeTruthy();
  expect(screen.queryByText('下一页')).toBeNull();
  const filtered = await screen.findByRole('button', { name: '模拟故障' }, { timeout: 5000 });
  expect(filtered.querySelector('[data-issue-row]')?.getAttribute('data-issue-row')).toBe('CC-42');
  expect(filtered.closest('[role="row"]')?.querySelector('[col-id="sequence"]')?.textContent).toBe('1');
  fireEvent.click(filtered);
  await waitFor(() => expect(api).toHaveBeenCalledWith('complaintGet', { id: 42 }));
});

it.each([
  { names: ['示例甲'], owner: '示例甲', summary: '示例甲', others: '—' },
  { names: ['示例乙', '示例甲', '示例丙'], owner: '示例乙', summary: '示例乙 +2 协同', others: '示例甲、示例丙' },
  { names: [], owner: '待分配', summary: '待分配', others: '—' },
  { names: ['示例甲', 'ou_' + 'x'.repeat(16)], owner: '待分配', summary: '待分配', others: '—' },
])('shows ordered follow-ups in the complaint ledger and drawer for $summary', async ({ names, owner, summary, others }) => {
  const item = { ...issue, followUpNames: names, ownerName: '硬件工程师', maskedCustomer: '样＊＊＊' };
  api.mockResolvedValue({ ...detail, issue: item });
  render(<UnifiedIssuesView readOnly initialSubTab="customer_complaint" initialData={{ ...initial, items: [item] }} />);
  const button = await screen.findByRole('button', { name: issue.title }, { timeout: 5000 });
  const row = button.closest('[role="row"]')!;
  expect(row.querySelector('[col-id="ownerName"]')?.textContent).toBe(summary);
  expect(row.querySelector('[col-id="collaborators"]')?.textContent).toBe(others);
  expect(row.textContent).toContain('样＊＊＊');
  fireEvent.click(button);
  const alias = await screen.findByLabelText('客户代称') as HTMLInputElement;
  expect(alias.value).toBe('样＊＊＊');
  const form = alias.closest('form')!;
  expect(form.textContent).toContain('责任人' + owner);
  expect(form.textContent).toContain('协同人员' + others);
  expect(document.body.textContent).not.toMatch(/成员 #|硬件工程师|示＊＊＊|ou_|样例甲/);
});
