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
  fireEvent.change(screen.getByLabelText('搜索问题'), { target: { value: '声像噪声' } });
  expect(screen.queryByText(issue.title)).toBeNull();
  expect(screen.getByText('样例延迟')).toBeTruthy();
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
  for (const name of ['客诉编号', '产品线', '产品型号', '故障分类', '严重度', '脱敏客户', '责任人', '协同人员', '反馈日期', '状态']) {
    expect(screen.getByRole('columnheader', { name })).toBeTruthy();
  }
  expect(screen.queryByText('来源分类')).toBeNull();
  expect(screen.queryByText('CC-44')).toBeNull();
  for (const text of ['电声', '样机甲', '信号异常', '成员 #2', '成员 #3', '样＊＊＊', '2026-01-02']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  fireEvent.click(screen.getByText('CC-42'));
  expect(await screen.findByDisplayValue('共振')).toBeTruthy();
  await chooseOption(screen.getByRole('combobox', { name: '产品线' }), '数采传感');
  expect(screen.queryByLabelText('异响特征')).toBeNull();
  expect(screen.getByLabelText('传感器型号')).toBeTruthy();
  expect(screen.getByDisplayValue('说明')).toBeTruthy();
  await chooseOption(screen.getByRole('combobox', { name: '产品线' }), '电声');
  expect(screen.getByDisplayValue('共振')).toBeTruthy();
});
