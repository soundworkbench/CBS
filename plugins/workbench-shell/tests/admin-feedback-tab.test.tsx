// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import type { FeedbackItem } from '../src/shared/feedback';
import type { ShellBootstrap } from '../src/shared/registration';
import { el } from './dom';

const session: ShellBootstrap = {
  viewerKey: '1', roles: ['admin'], defaultLandingPath: '/rd',
  domains: [{ id: 'rd', shortName: '产品研发', basePath: '/rd', menus: [], group: 'core-process' }],
  preferences: { defaultHome: null, theme: 'system', favorites: [] }, pending: { count: 0, items: [] },
};
const feedback: FeedbackItem = {
  id: 'a1', code: 'FB-001', reporterUserId: '42', reporterRoles: ['member'], domainId: 'rd',
  category: 'bug', status: 'open', description: '导出报表后页面空白', resolutionNote: null,
  context: { path: '/rd/reports', viewport: { width: 1280, height: 800 }, theme: 'dark',
    recentErrors: ['Load failed', { message: '[redacted]' }] },
  attachmentIds: [], assigneeUserId: null, resolvedAt: null, resolvedBy: null,
  createdAt: '2026-12-10T10:00:00.000Z', updatedAt: '2026-12-11T11:00:00.000Z',
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => fireEvent.click(button(name));
const endpoint = '/api/workbenchShell:';
const reply = (data: unknown, status = 200) => ({ ok: status === 200, status, json: async () => ({ data }) });

async function openFeedback({ conflict = false, screenshots = false } = {}) {
  let item = { ...feedback, attachmentIds: screenshots ? ['image-a'] : [] };
  const list = vi.fn(() => {
    const items = screenshots ? [item, { ...feedback, id: 'a2', code: 'FB-002', attachmentIds: ['image-b'] }] : [item];
    const resolved = Number(item.status === 'resolved');
    return reply({ items, total: items.length, summary: { open: items.length - resolved, in_progress: 0, resolved, closed: 0 } });
  });
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (url.startsWith(endpoint + 'feedbackList?')) return list();
    if (url.startsWith(endpoint + 'attachmentsGet?')) return { ok: true, blob: async () => new Blob(['png'], { type: 'image/png' }) };
    if (url === endpoint + 'feedbackTriage') {
      if (conflict) return reply({}, 409);
      item = { ...item, ...JSON.parse(String(init.body)), updatedAt: '2026-12-12T12:00:00.000Z' };
      return reply(item);
    }
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', request);
  const api = {
    signOut: vi.fn(), save: vi.fn(), search: vi.fn(), adminAuditOverview: vi.fn(),
    adminListRoles: async () => ({ items: [], groups: {} }),
    adminListMembers: async () => ({ items: [], total: 0 }),
  };
  const view = render(<WorkbenchShell session={session} api={api} location="/rd" locale="zh-CN">
    <article>工作台</article>
  </WorkbenchShell>);
  fireEvent.click(el('.sw-nav-user'));
  click('系统管理');
  const dialog = await screen.findByRole('dialog', { name: '系统管理' });
  const tabs = within(dialog).getAllByRole('tab');
  expect(tabs.map(tab => tab.textContent)).toEqual(['成员与权限', '登录白名单', '安全审计', '问题反馈', '平台配置', '底座能力']);
  expect(dialog.querySelector('select')).toBeNull();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(tabs[3]!);
  await screen.findByText('FB-001');
  expect(api.adminAuditOverview).not.toHaveBeenCalled();
  expect(dialog.querySelector('select')).toBeNull();
  return { request, list, unmount: view.unmount };
}

it('loads four status counts and combines registered workbench, status, category and search filters', async () => {
  const { request } = await openFeedback();
  expect(request).toHaveBeenCalledWith(endpoint + 'feedbackList?limit=20', expect.objectContaining({ method: 'GET' }));
  for (const text of ['待处理 1', '处理中 0', '已解决 0', '已关闭 0']) expect(screen.getByText(text)).toBeTruthy();
  for (const [label, name] of [['按工作台筛选', '产品研发'], ['按状态筛选', '待处理'], ['按类型筛选', '功能缺陷']] as const) {
    click(label);
    const menu = within(screen.getByRole('listbox', { name: label }));
    if (label === '按工作台筛选') expect(menu.getAllByRole('option')).toHaveLength(2);
    fireEvent.click(menu.getByRole('option', { name }));
    await screen.findByText('FB-001');
  }
  fireEvent.change(screen.getByLabelText('搜索反馈'), { target: { value: ' 报表 ' } });
  await screen.findByText('FB-001');
  const url = request.mock.calls.at(-1)![0];
  expect(Object.fromEntries(new URLSearchParams(url.split('?')[1]))).toEqual({
    domainId: 'rd', status: 'open', category: 'bug', q: '报表', limit: '20',
  });
});

it('shows sanitized context, loads authenticated blobs and releases them on selection change and unmount', async () => {
  const create = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke; });
  localStorage.setItem('NOCOBASE_TOKEN', 'test-session');
  const { request, unmount } = await openFeedback({ screenshots: true });
  click(/FB-001/);
  const panel = screen.getByRole('region', { name: '受理反馈' });
  for (const text of [feedback.description, '提报人 ID 42', '/rd/reports', '1280 × 800', 'dark', 'Load failed', '[redacted]']) {
    expect(panel.textContent).toContain(text);
  }
  expect(panel.querySelector('time')?.dateTime).toBe(feedback.createdAt);
  expect((await screen.findByAltText('截图 1')).getAttribute('src')).toBe('blob:first');
  expect(request).toHaveBeenCalledWith(endpoint + 'attachmentsGet?id=image-a', expect.objectContaining({
    method: 'GET', headers: expect.objectContaining({ Authorization: 'Bearer test-session' }),
  }));
  expect(create).toHaveBeenCalledWith(expect.any(Blob));
  click(/FB-002/);
  expect(revoke).toHaveBeenCalledWith('blob:first');
  expect((await screen.findByAltText('截图 1')).getAttribute('src')).toBe('blob:second');
  unmount();
  expect(revoke).toHaveBeenCalledWith('blob:second');
  expect(revoke).toHaveBeenCalledTimes(2);
});

it('submits the displayed version and resolution, then reloads rows and summary', async () => {
  const { request, list } = await openFeedback();
  click(/FB-001/);
  click('已解决');
  fireEvent.change(screen.getByLabelText('处理回复'), { target: { value: '已修复导出' } });
  click('保存处理');
  await screen.findByText('已解决 1');
  const [url, init] = request.mock.calls[1]!;
  expect(url).toBe(endpoint + 'feedbackTriage');
  expect(init.method).toBe('POST');
  expect(JSON.parse(String(init.body))).toEqual({
    id: feedback.id, status: 'resolved', resolutionNote: '已修复导出', expectedUpdatedAt: feedback.updatedAt,
  });
  expect(list).toHaveBeenCalledTimes(2);
  expect(screen.getByText('待处理 0')).toBeTruthy();
  click(/FB-001/);
  expect(button('已解决').getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByDisplayValue('已修复导出')).toBeTruthy();
});

it('keeps the draft on conflict and asks the administrator to refresh before retrying', async () => {
  const { list } = await openFeedback({ conflict: true });
  click(/FB-001/);
  click('处理中');
  fireEvent.change(screen.getByLabelText('处理回复'), { target: { value: '正在核实' } });
  click('保存处理');
  expect((await screen.findByRole('alert')).textContent).toContain('请刷新后再处理');
  expect(screen.getByDisplayValue('正在核实')).toBeTruthy();
  expect(list).toHaveBeenCalledTimes(1);
  click('刷新');
  await screen.findByText('FB-001');
  expect(list).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
});
