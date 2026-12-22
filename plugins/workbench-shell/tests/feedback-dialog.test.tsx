// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { el } from './dom';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import { collectFeedbackContext, listenForFeedbackErrors } from '../src/client/feedback-diagnostics';
import type { ShellBootstrap, WorkbenchDomain } from '../src/shared/registration';

const domain: WorkbenchDomain = {
  id: 'rd', shortName: '研发', displayTitle: '产品工作台', group: 'core-process', basePath: '/rd', menus: [],
};
const session: ShellBootstrap = {
  domains: [domain], defaultLandingPath: '/rd', roles: ['member'], viewerKey: '1',
  preferences: { theme: 'dark', favorites: [], defaultHome: null }, pending: { count: 0, items: [] },
};
const response = (data: unknown) => ({ ok: true, json: async () => ({ data }) });
const button = (name: string) => screen.getByRole('button', { name });
const paste = (...files: File[]) => fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { files } });
const image = (name: string, type = 'image/png') => new File(['abc'], name, { type });

async function openFeedback() {
  const api = { signOut: vi.fn(), save: vi.fn(), search: vi.fn() };
  const request = vi.fn<(url: string, init: RequestInit) => Promise<ReturnType<typeof response>>>();
  vi.stubGlobal('fetch', request);
  history.replaceState(null, '', '/rd/tasks?filter=sample#section');
  const shell = (viewerKey: string) => <WorkbenchShell session={{ ...session, viewerKey }} api={api}
    location="/rd/tasks" locale="zh-CN"><article>原页面</article></WorkbenchShell>;
  const view = render(shell('1'));
  const trigger = el('.sw-nav-user');
  fireEvent.click(trigger);
  const entry = button('问题反馈');
  expect(entry.previousElementSibling?.textContent).toBe('MCP 接入');
  expect(entry.querySelector('.lucide-message-square-plus')).toBeTruthy();
  fireEvent.click(entry);
  expect(await screen.findByRole('dialog', { name: '问题反馈' })).toBeTruthy();
  expect(screen.getByText('原页面')).toBeTruthy();
  expect(screen.getByText(/已自动附带：产品工作台/)).toBeTruthy();
  const input = screen.getByPlaceholderText('描述遇到的问题或建议，可直接粘贴截图');
  return { request, input, trigger, switchUser: () => view.rerender(shell('2')) };
}

it('captures ten bounded, redacted error snapshots once and clears them on teardown', () => {
  const stop = listenForFeedbackErrors();
  const stopAgain = listenForFeedbackErrors();
  const report = (message: string) => window.dispatchEvent(new ErrorEvent('error', { message }));
  try {
    for (let i = 0; i < 9; i++) report('failure ' + i);
    report('long '.repeat(60));
    report('token=sample');
    report('api_key=sample');
    report('sample' + '@' + 'invalid.test');
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('load /rd?q=private') }));
    const { recentErrors } = collectFeedbackContext(domain, 'light');
    expect(recentErrors).toHaveLength(10);
    expect(recentErrors[0]).toBe('failure 4');
    expect(recentErrors[5]).toHaveLength(200);
    expect(recentErrors.slice(-4)).toEqual(['[redacted]', '[redacted]', '[redacted]', 'load /rd']);
    report('later');
    expect(recentErrors.at(-1)).toBe('load /rd');
  } finally {
    stop();
    stopAgain();
  }
  expect(collectFeedbackContext(domain, 'light').recentErrors).toEqual([]);
});

it('uploads pasted and picked images, removes one, submits with Ctrl+Enter and opens newest feedback first', async () => {
  const { request, input } = await openFeedback();
  const rows = ['closed', 'resolved', 'in_progress', 'open'].map((status, i) => ({
    id: String(i), status, code: 'FB-' + i, category: 'suggestion', description: '建议 ' + i,
    createdAt: '2026-01-0' + (i + 1) + 'T09:00:00Z', resolutionNote: i === 1 ? '已更新' : null,
  }));
  request.mockImplementation(async (url, init) => {
    if (url.endsWith('attachmentsRegister')) return response({ id: 'id-' + JSON.parse(String(init.body)).filename });
    if (url.endsWith('feedbackCreate')) return response({ code: 'FB-3' });
    return response({ items: rows });
  });
  expect(button('功能缺陷').getAttribute('aria-pressed')).toBe('true');
  expect((button('提交反馈') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button('体验建议'));
  fireEvent.change(input, { target: { value: ' 建议 3 ' } });
  paste(image('one.png'));
  expect((button('上传中…') as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
  expect(request).not.toHaveBeenCalled();
  expect((await screen.findByAltText('one.png')).getAttribute('src')).toBe('data:image/png;base64,YWJj');
  fireEvent.change(el('input[type=file]'), { target: { files: [
    image('two.jpg', 'image/jpeg'), image('three.webp', 'image/webp'),
  ] } });
  await screen.findByAltText('three.webp');
  await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  const payloads = request.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
  expect(payloads[0]).toEqual({
    domain: 'feedback', entityType: 'feedback_item', entityId: expect.any(String), filename: 'one.png',
    mimeType: 'image/png', contentBase64: 'YWJj', visibility: 'domain',
  });
  expect(new Set(payloads.map(data => data.entityId)).size).toBe(1);
  paste(image('four.png'));
  expect(screen.getByRole('alert').textContent).toContain('最多 3 张');
  fireEvent.click(button('移除 two.jpg'));
  expect(screen.queryByAltText('two.jpg')).toBeNull();
  fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
  expect((await screen.findByRole('status')).textContent).toContain('FB-3');
  expect(request).toHaveBeenNthCalledWith(4, '/api/workbenchShell:feedbackCreate', expect.objectContaining({ method: 'POST' }));
  expect(JSON.parse(String(request.mock.calls[3]![1].body))).toEqual({
    domainId: 'rd', description: '建议 3', category: 'suggestion', attachmentIds: ['id-one.png', 'id-three.webp'],
    context: {
      path: '/rd/tasks', workbenchTitle: '产品工作台', theme: 'dark', userAgent: navigator.userAgent,
      viewport: { width: window.innerWidth, height: window.innerHeight }, recentErrors: [],
    },
  });
  fireEvent.click(button('查看我的反馈'));
  await screen.findByText('已更新', { exact: false });
  expect(request).toHaveBeenLastCalledWith('/api/workbenchShell:feedbackListMine?limit=20', expect.objectContaining({ method: 'GET' }));
  const articles = screen.getAllByRole('article');
  expect(articles.map(node => node.querySelector('strong')?.textContent)).toEqual(['FB-3', 'FB-2', 'FB-1', 'FB-0']);
  expect(articles.map(node => node.querySelector('[data-slot=badge]')?.textContent)).toEqual(['待处理', '处理中', '已解决', '已关闭']);
  expect(articles[0]?.textContent).toContain('体验建议');
  expect(articles[0]?.textContent).toContain('建议 3');
  expect(articles[0]?.querySelector('time')?.dateTime).toBe(rows[3]?.createdAt);
});

it('validates images before upload and keeps the draft after failed upload and submission', async () => {
  const { request, input } = await openFeedback();
  fireEvent.change(input, { target: { value: '数量不符' } });
  fireEvent.click(button('数据异常'));
  paste(image('bad.gif', 'image/gif'));
  expect(screen.getByRole('alert').textContent).toContain('PNG');
  const large = image('large.png');
  Object.defineProperty(large, 'size', { value: 5 * 1024 * 1024 + 1 });
  paste(large);
  expect(screen.getByRole('alert').textContent).toContain('5 MB');
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValueOnce(new Error()).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(response({ code: 'FB-4' }));
  paste(image('failed.png'));
  await screen.findByText(/截图上传失败/);
  fireEvent.keyDown(input, { key: 'Enter', metaKey: true });
  await screen.findByText(/提交失败/);
  expect(screen.getByDisplayValue('数量不符')).toBe(input);
  fireEvent.click(button('提交反馈'));
  await screen.findByText(/FB-4/);
  expect(JSON.parse(String(request.mock.calls[2]![1].body))).toMatchObject({ category: 'data_issue', attachmentIds: [] });
});

it('protects drafts across tabs, global shortcuts and close requests and restores focus on discard', async () => {
  const { request, input, trigger } = await openFeedback();
  fireEvent.change(input, { target: { value: '保留文字' } });
  fireEvent.keyDown(input, { key: 'k', ctrlKey: true });
  request.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(response({ items: [] }));
  fireEvent.click(screen.getByRole('tab', { name: '我的反馈' }));
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  await screen.findByText('暂无反馈');
  fireEvent.click(screen.getByRole('tab', { name: '提交反馈' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.click(button('继续编辑'));
  expect(screen.getByDisplayValue('保留文字')).toBeTruthy();
  fireEvent.click(button('关闭'));
  fireEvent.click(button('放弃草稿'));
  expect(screen.queryByRole('dialog')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('resets drafts and diagnostics on viewer changes', async () => {
  const { input, switchUser } = await openFeedback();
  fireEvent.change(input, { target: { value: '旧草稿' } });
  window.dispatchEvent(new ErrorEvent('error', { message: 'previous view' }));
  expect(collectFeedbackContext(domain, 'dark').recentErrors).toEqual(['previous view']);
  switchUser();
  expect(screen.queryByDisplayValue('旧草稿')).toBeNull();
  expect(collectFeedbackContext(domain, 'dark').recentErrors).toEqual([]);
});
