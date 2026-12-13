// @vitest-environment jsdom
import React, { useSyncExternalStore } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createDisplayIdentity } from '../../workbench-shell/src/client/display-identity.js';
import { createWorkbenchRegistry } from '../../workbench-shell/src/shared/registry.js';
import { hubWorkbenchRegistration, registerHub } from '../src/shared/shell-registration.js';
import { App } from '../src/client/App.js';
import { pageIdentity, subscribeIdentity } from '../src/client/lib/page-identity.js';
import { exitHubVisit } from '../src/client/lib/hub-visit.js';
import { setHubApiClient } from '../src/client/lib/nocobase-api.js';
import { clientHubRegistration } from '../src/client/lib/shell-adapters.js';
import { catalog, drafts, progress } from '../src/client/lib/viewer.js';
import { scanForPii } from '../src/shared/privacy.js';

const previous = window.__SW_WORKBENCH_SHELL__;
const summary = (name: string) => ({ entries: [{ id: 'orders', name, group: '服务' }] });
const build = { stages: { orders: '试运行' } };
type Request = { url: string; signal?: AbortSignal; skipNotify?: boolean };

function fixture(load: (request: Request) => Promise<unknown>) {
  const shell = createDisplayIdentity();
  const root = {};
  shell.claim(root);
  const registry = Object.assign(createWorkbenchRegistry(), { identityV1: shell.api, viewerV1: shell.viewerV1 });
  window.__SW_WORKBENCH_SHELL__ = registry;
  const request = vi.fn(async (config: Request) => ({ data: await load(config) }));
  const client = { request: request as NonNullable<Parameters<typeof setHubApiClient>[0]>['request'] };
  setHubApiClient(client);
  registerHub(registry, clientHubRegistration(client));
  let owner = {};
  function login(viewerKey: string, roles: string[] = [], menus = hubWorkbenchRegistration.menus) {
    owner = {};
    shell.publish(root, owner, () => true, vi.fn(), {
      viewerKey, roles, domains: [{ ...hubWorkbenchRegistration, menus }], defaultLandingPath: '/hub',
      preferences: { favorites: [], theme: 'system', defaultHome: null }, pending: { count: 0, items: [] },
    });
    return shell.viewerV1.getSnapshot()!;
  }
  return { login, logout: () => shell.withdraw(root, owner), request, prefetch: registry.getSnapshot()[0].prefetch! };
}

function Route({ path = '/hub' }: { path?: string }) {
  const stamp = useSyncExternalStore(subscribeIdentity, pageIdentity);
  return stamp == null ? null : <App identityStamp={stamp} hostRoute hostLocation={path} navigateHost={vi.fn()} />;
}

function Block({ mode }: { mode: 'run' | 'build' }) {
  const stamp = useSyncExternalStore(subscribeIdentity, pageIdentity);
  return stamp == null ? null : <App identityStamp={stamp} embeddedMode={mode} />;
}

beforeEach(() => {
  history.replaceState({}, '', '/hub');
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => {
  cleanup();
  exitHubVisit();
  setHubApiClient(undefined);
  window.__SW_WORKBENCH_SHELL__ = previous;
  vi.unstubAllGlobals();
});

it('shares hover reads with mount, shows the cached model synchronously and revalidates without a session waterfall', async () => {
  const pending = Promise.withResolvers<unknown>();
  let next = false;
  const { login, prefetch, request } = fixture(async ({ url }) => {
    if (url === 'hubWorkbench:build') return build;
    return next ? summary('更新后') : pending.promise;
  });
  login('one');
  await prefetch('/elsewhere');
  expect(request).not.toHaveBeenCalled();
  const hover = prefetch('/hub/build');
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  const first = render(<Route path="/hub/build" />);
  await act(async () => { pending.resolve(summary('更新前')); await hover; });
  expect(await screen.findByText('试运行')).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('建设总览');
  expect(screen.getByText('更新前')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(2);
  first.unmount();
  exitHubVisit();
  next = true;
  render(<Route />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('经营总览');
  expect(screen.getByText('更新前')).toBeTruthy();
  expect(await screen.findByText('更新后')).toBeTruthy();
  expect(request.mock.calls.every(([call]) => call.skipNotify && /^hubWorkbench:(summary|build)$/.test(call.url))).toBe(true);
});

it('keeps one header and a scoped, filterable table across layer and module links', async () => {
  const entries = [...summary('订单跟进').entries, { id: 'delivery', name: '交付进度', group: '核心护城河' }];
  const { login } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? build : { entries });
  const modulePath = '/hub?module=orders';
  login('one', [], [
    ...hubWorkbenchRegistration.menus,
    { key: 'strengths', label: '核心护城河', path: '/hub/strengths' },
    { key: 'ledger', label: '治理台账', path: '/hub/ledger',
      children: [{ key: 'orders', label: '订单跟进', path: modulePath }] },
  ]);
  const view = render(<Route path="/hub/strengths" />);
  expect(await screen.findByText('交付进度')).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('核心护城河');
  expect(screen.queryByText('订单跟进')).toBeNull();
  view.rerender(<Route path="/hub/ledger" />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('治理台账');
  expect(screen.getByText('共 1 个模块')).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: '分页' })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '交付' } });
  expect(screen.getByText('匹配 0 / 1 个模块')).toBeTruthy();
  expect(screen.getByText('没有匹配的模块')).toBeTruthy();
  view.rerender(<Route path={modulePath} />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('订单跟进');
  expect(screen.getByRole('table', { name: '模块明细' }).textContent).toContain('订单跟进');
  expect(screen.getByRole('button', { name: '视图选项' })).toBeTruthy();
});

it.each(['account', 'role', 'logout'])('keeps edits across views and clears the first render on %s change', async change => {
  const late = Promise.withResolvers<unknown>();
  let hold = false;
  const { login, logout } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? build :
    hold ? late.promise : summary('订单跟进'));
  const initial = login('one');
  const first = render(<Route />);
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: '订单' } });
  fireEvent.click(screen.getByRole('button', { name: '订单跟进备注' }));
  fireEvent.change(screen.getByRole('textbox', { name: '备注草稿' }), { target: { value: '需要复核' } });
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  first.rerender(<Route path="/hub/build" />);
  expect(screen.getByDisplayValue('订单')).toBeTruthy();
  first.unmount();
  exitHubVisit();
  hold = true;
  render(<Route />);
  expect(screen.getByDisplayValue('订单')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '订单跟进备注' }));
  expect(screen.getByDisplayValue('需要复核')).toBeTruthy();
  expect(localStorage.length + sessionStorage.length).toBe(0);
  await act(async () => { await Promise.resolve(); });
  act(() => {
    if (change === 'logout') logout();
    else login(change === 'account' ? 'two' : 'one', ['member']);
  });
  expect(initial.signal.aborted).toBe(true);
  expect(screen.queryByDisplayValue('需要复核')).toBeNull();
  expect(screen.queryByDisplayValue('订单')).toBeNull();
  expect(screen.queryByText('订单跟进')).toBeNull();
  expect(drafts.get(initial, 'catalog')).toBeUndefined();
  expect(catalog.peek(initial)).toBeUndefined();
  expect(progress.peek(initial)).toBeUndefined();
  if (change === 'logout') act(() => { login('one'); });
  await act(async () => { late.resolve(summary('新目录')); });
  expect(await screen.findByText('新目录')).toBeTruthy();
  expect(screen.getByDisplayValue('')).toBeTruthy();
  expect(screen.getByText('写备注')).toBeTruthy();
});

it('preserves notes when another mounted overview filters the catalog and the first remounts', async () => {
  const { login } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? build : summary('订单跟进'));
  login('one');
  const run = render(<Block mode="run" />);
  const progressView = within(render(<Block mode="build" />).container);
  const note = { name: '订单跟进备注' };
  const search = await progressView.findByRole('searchbox');
  fireEvent.click(await within(run.container).findByRole('button', note));
  fireEvent.change(screen.getByRole('textbox', { name: '备注草稿' }), { target: { value: '需要复核' } });
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  fireEvent.change(search, { target: { value: '订单' } });
  run.unmount();

  const restored = within(render(<Block mode="run" />).container);
  expect(restored.getByDisplayValue('订单')).toBeTruthy();
  fireEvent.click(restored.getByRole('button', note));
  expect(screen.getByDisplayValue('需要复核')).toBeTruthy();
});

it('shares individual note edits and never restores deleted text from another block', async () => {
  const entries = [...summary('订单跟进').entries, { id: 'delivery', name: '配送', group: '服务' }];
  const { login } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? build : { entries });
  const viewer = login('one');
  const run = within(render(<Block mode="run" />).container);
  const progressView = within(render(<Block mode="build" />).container);
  await progressView.findByText('试运行');
  await run.findByRole('searchbox');
  function edit(block: typeof run, name: string, value: string) {
    fireEvent.click(block.getByRole('button', { name }));
    fireEvent.change(screen.getByRole('textbox', { name: '备注草稿' }), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
  }
  edit(run, '订单跟进备注', '待复核');
  expect(progressView.getByRole('button', { name: '订单跟进备注' }).textContent).toBe('继续编辑');
  edit(progressView, '配送备注', '待跟进');
  expect(drafts.get(viewer, 'catalog')?.notes).toEqual({ orders: '待复核', delivery: '待跟进' });
  edit(run, '订单跟进备注', '');
  edit(progressView, '配送备注', '已跟进');
  expect(drafts.get(viewer, 'catalog')?.notes).toEqual({ delivery: '已跟进' });
  expect(progressView.getByRole('button', { name: '订单跟进备注' }).textContent).toBe('写备注');
});

it('drops a late response from a previous viewer even when the transport ignores abort', async () => {
  const late = Promise.withResolvers<unknown>();
  let old = true;
  const { login, request, prefetch } = fixture(async () => old ? late.promise : summary('新目录'));
  login('one');
  const pending = prefetch('/hub');
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  old = false;
  const viewer = login('two');
  await prefetch('/hub');
  late.resolve(summary('旧目录'));
  await expect(pending).rejects.toBeDefined();
  expect(request.mock.calls[0][0].signal?.aborted).toBe(true);
  expect(catalog.peek(viewer)).toEqual(summary('新目录'));
  expect(scanForPii(catalog.peek(viewer))).toEqual([]);
});

it('rejects personal fields before caching or rendering the response', async () => {
  const { login, prefetch } = fixture(async () => ({
    entries: [{ ...summary('订单跟进').entries[0], employeeId: 1 }],
  }));
  const viewer = login('one');
  await expect(prefetch('/hub')).rejects.toBeDefined();
  expect(catalog.peek(viewer)).toBeUndefined();
});

it('keeps cancellation quiet, localizes a network failure and allows recovery', async () => {
  let failure = 'canceled';
  const { login } = fixture(async ({ url }) => {
    if (url === 'hubWorkbench:build') return build;
    if (failure) throw new Error(failure);
    return summary('订单跟进');
  });
  login('one');
  render(<Route />);
  const retry = await screen.findByText('重新加载');
  expect(screen.queryByRole('alert')).toBeNull();
  failure = 'Network Error';
  fireEvent.click(retry);
  expect((await screen.findByRole('alert')).textContent).toContain('检查网络连接');
  expect(document.body.textContent).not.toMatch(/canceled|Network Error/i);
  failure = '';
  fireEvent.click(screen.getByText('重试'));
  expect(await screen.findByText('订单跟进')).toBeTruthy();
});
