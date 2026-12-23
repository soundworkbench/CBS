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

function Route({ path = '/hub', navigateHost = vi.fn() }: { path?: string; navigateHost?: (path: string) => void }) {
  const stamp = useSyncExternalStore(subscribeIdentity, pageIdentity);
  return stamp == null ? null : <App identityStamp={stamp} hostRoute hostLocation={path} navigateHost={navigateHost} />;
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
  // H03: single-group layer hides group facet and group column.
  expect(screen.queryByRole('button', { name: '分组' })).toBeNull();
  expect(screen.queryByRole('columnheader', { name: '分组' })).toBeNull();
  // H04: no outer sw-card hub-catalog wrapper.
  expect(view.container.querySelector('.hub-catalog')).toBeNull();

  view.rerender(<Route path="/hub/ledger" />);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('治理台账');
  expect(screen.getByText(/^(?:共\s*)?1\s*[项条]$/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '分组' })).toBeNull();
  expect(screen.queryByRole('navigation', { name: /分页/ })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '交付' } });
  expect(screen.getByText(/^(?:筛选出\s*)?0\s*\/\s*1\s*[项条]$/)).toBeTruthy();
  expect(screen.getByText('没有匹配的记录')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });

  // H10: ?module= deep link opens DetailDrawer over the list without collapsing to 1-row page.
  view.rerender(<Route path={modulePath} />);
  expect(screen.getByRole('heading', { level: 1, hidden: true }).textContent).toBe('治理台账');
  expect(screen.getByRole('table', { name: '治理台账', hidden: true }).textContent).toContain('订单跟进');
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByText('订单跟进')).toBeTruthy();
  expect(screen.getByRole('button', { name: '显示', hidden: true })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '视图选项', hidden: true })).toBeNull();
});

it.each(['account', 'role', 'logout'])('keeps edits across views and clears the first render on %s change', async change => {
  const late = Promise.withResolvers<unknown>();
  let hold = false;
  const { login, logout } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? build :
    hold ? late.promise : summary('订单跟进'));
  const initial = login('one');
  const first = render(<Route />);
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: '订单' } });
  fireEvent.click(screen.getByRole('button', { name: '订单跟进' }));
  fireEvent.change(screen.getByRole('textbox', { name: '备注草稿' }), { target: { value: '需要复核' } });
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  first.rerender(<Route path="/hub/build" />);
  expect(screen.getByDisplayValue('订单')).toBeTruthy();
  first.unmount();
  exitHubVisit();
  hold = true;
  render(<Route />);
  expect(screen.getByDisplayValue('订单')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '订单跟进' }));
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
  fireEvent.click(screen.getByRole('button', { name: '新目录' }));
  expect((screen.getByRole('textbox', { name: '备注草稿' }) as HTMLTextAreaElement).value).toBe('');
});

it('preserves notes when another mounted overview filters the catalog and the first remounts', async () => {
  const { login } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? build : summary('订单跟进'));
  login('one');
  const run = render(<Block mode="run" />);
  const progressView = within(render(<Block mode="build" />).container);
  const openBtn = { name: '订单跟进' };
  const search = await progressView.findByRole('searchbox');
  fireEvent.click(await within(run.container).findByRole('button', openBtn));
  // H05: embedded block also uses shared DetailDrawer.
  expect(screen.getByRole('dialog').className).toContain('sw-detail-drawer');
  fireEvent.change(screen.getByRole('textbox', { name: '备注草稿' }), { target: { value: '需要复核' } });
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  fireEvent.change(search, { target: { value: '订单' } });
  run.unmount();

  const restored = within(render(<Block mode="run" />).container);
  expect(restored.getByDisplayValue('订单')).toBeTruthy();
  fireEvent.click(restored.getByRole('button', openBtn));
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
  edit(run, '订单跟进', '待复核');
  edit(progressView, '配送', '待跟进');
  expect(drafts.get(viewer, 'catalog')?.notes).toEqual({ orders: '待复核', delivery: '待跟进' });
  edit(run, '订单跟进', '');
  edit(progressView, '配送', '已跟进');
  expect(drafts.get(viewer, 'catalog')?.notes).toEqual({ delivery: '已跟进' });
});

it('uses CollectionView native facets, hides note column by default, and pins stage facet with counts on build overview', async () => {
  const entries = [
    { id: 'orders', name: '订单跟进', group: '服务' },
    { id: 'delivery', name: '交付进度', group: '服务' },
    { id: 'training', name: '学习计划', group: '团队' },
  ];
  const stages = { orders: '已启用', delivery: '试运行', training: '筹备中' };
  const { login } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? { stages } : { entries });
  login('one');

  const view = render(<Route path="/hub" />);
  expect(await screen.findByText('订单跟进')).toBeTruthy();
  // H01+H02: native CollectionView facets + Display menu, no legacy view-options or select.
  const toolbar = within(screen.getByRole('search'));
  expect(toolbar.getByRole('button', { name: '分组' })).toBeTruthy();
  expect(toolbar.getByRole('button', { name: '仅看有草稿的模块' })).toBeTruthy();
  expect(toolbar.getByRole('button', { name: '显示' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '视图选项' })).toBeNull();
  expect(view.container.querySelector('select')).toBeNull();
  // H08: note column is hidden by default.
  expect(screen.queryByRole('columnheader', { name: '备注草稿' })).toBeNull();

  // H06: build overview pins stage facet with counts.
  view.rerender(<Route path="/hub/build" />);
  const buildToolbar = within(await screen.findByRole('search', { name: '查询建设进度' }));
  const stageTrigger = await buildToolbar.findByRole('button', { name: '建设阶段' });
  expect(stageTrigger.dataset.filter).toBe('stage');
  fireEvent.click(stageTrigger);
  const stageMenu = await screen.findByRole('dialog', { name: '建设阶段' });
  expect(stageMenu.textContent).toContain('已启用');
  expect(stageMenu.textContent).toContain('试运行');
  expect(stageMenu.textContent).toContain('筹备中');
  expect(stageMenu.textContent).toContain('1');
});

it('renders routed modules as clickable links and opens ?module= deep links in DetailDrawer over full list', async () => {
  const entries = [
    { id: 'planning', name: '产品规划', group: '策略' },
    { id: 'orders', name: '订单跟进', group: '服务' },
    { id: 'training', name: '学习计划', group: '团队' },
  ];
  const shell = createDisplayIdentity();
  const root = {};
  shell.claim(root);
  const registry = Object.assign(createWorkbenchRegistry(), { identityV1: shell.api, viewerV1: shell.viewerV1 });
  window.__SW_WORKBENCH_SHELL__ = registry;
  const request = vi.fn(async () => ({ data: { entries } }));
  const client = { request: request as NonNullable<Parameters<typeof setHubApiClient>[0]>['request'] };
  setHubApiClient(client);
  registerHub(registry, clientHubRegistration(client));
  shell.publish(root, {}, () => true, vi.fn(), {
    viewerKey: 'one',
    roles: [],
    domains: [
      {
        ...hubWorkbenchRegistration,
        menus: [
          ...hubWorkbenchRegistration.menus,
          { key: 'ledger', label: '治理台账', path: '/hub/ledger',
            children: [{ key: 'orders', label: '订单跟进', path: '/hub?module=orders' }] },
        ],
      },
      {
        id: 'planning', layoutMode: 'inset', displayTitle: '规划工作台', shortName: '规划',
        group: 'strategy', basePath: '/planning', legacyPaths: [], requiredRoles: ['admin'],
        menus: [{ key: 'roadmap', label: '路线图', path: '/planning' }],
      },
    ],
    defaultLandingPath: '/hub',
    preferences: { favorites: [], theme: 'system', defaultHome: null },
    pending: { count: 0, items: [] },
  });

  const navigateHost = vi.fn();
  const view = render(<Route path="/hub?module=training" navigateHost={navigateHost} />);
  expect(await screen.findByText('产品规划')).toBeTruthy();
  // H10: full list remains visible when ?module= opens DetailDrawer.
  const table = screen.getByRole('table', { name: '经营模块', hidden: true });
  expect(table.textContent).toContain('产品规划');
  expect(table.textContent).toContain('订单跟进');
  expect(table.textContent).toContain('学习计划');
  expect(within(screen.getByRole('dialog')).getByText('学习计划')).toBeTruthy();

  // Close drawer navigates back to listPath.
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  expect(navigateHost).toHaveBeenCalledWith('/hub');

  // H09: routed modules render as clickable links.
  const planningLink = screen.getByRole('link', { name: '产品规划' });
  expect(planningLink.getAttribute('href')).toBe('/planning');
  fireEvent.click(planningLink);
  expect(navigateHost).toHaveBeenCalledWith('/planning');

  const ordersLink = screen.getByRole('link', { name: '订单跟进' });
  expect(ordersLink.getAttribute('href')).toBe('/hub?module=orders');
  fireEvent.click(ordersLink);
  expect(navigateHost).toHaveBeenCalledWith('/hub?module=orders');
  expect(within(screen.getByRole('dialog')).getByText('订单跟进')).toBeTruthy();
  view.unmount();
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

it('uses shared primary button typography without nested strong, renders real stages as StatusPill and unset stage as plain muted text across table and drawer', async () => {
  const entries = [
    { id: 'orders', name: '订单跟进', group: '服务' },
    { id: 'delivery', name: '交付进度', group: '服务' },
    { id: 'training', name: '学习计划', group: '团队' },
    { id: 'pending-mod', name: '待规划模块', group: '团队' },
  ];
  const stages = { orders: '已启用', delivery: '试运行', training: '筹备中' };
  const { login } = fixture(async ({ url }) => url === 'hubWorkbench:build' ? { stages } : { entries });
  login('one');

  const view = render(<Route path="/hub/build" />);
  expect(await screen.findByText('订单跟进')).toBeTruthy();

  // Primary .sw-cv-open button uses shared font weight without nested <strong>.
  const openButtons = view.container.querySelectorAll('button.sw-cv-open');
  expect(openButtons.length).toBe(4);
  for (const button of openButtons) {
    expect(button.querySelector('strong')).toBeNull();
  }

  // Table uses StatusPill for real stages, plain muted text for 未设置, and no Badge.
  const table = screen.getByRole('table', { name: '建设进度' });
  expect(table.querySelectorAll('[data-slot="badge"]').length).toBe(0);

  const pills = Array.from(table.querySelectorAll('[data-slot="status-pill"]'));
  expect(pills.map(el => [el.textContent, el.getAttribute('data-tone')])).toEqual([
    ['已启用', 'ok'],
    ['试运行', 'info'],
    ['筹备中', 'neutral'],
  ]);

  const emptyStages = Array.from(table.querySelectorAll('.hub-stage-empty'));
  expect(emptyStages.map(el => el.textContent)).toEqual(['未设置']);
  expect(emptyStages[0]?.closest('[data-slot="status-pill"], [data-slot="badge"]')).toBeNull();

  // DetailDrawer status matches table: StatusPill for real stage.
  fireEvent.click(screen.getByRole('button', { name: '订单跟进' }));
  const drawerWithStage = screen.getByRole('dialog');
  const stageStatus = drawerWithStage.querySelector('[data-slot="detail-drawer-status"]');
  expect(stageStatus?.querySelector('[data-slot="badge"]')).toBeNull();
  const drawerPill = stageStatus?.querySelector('[data-slot="status-pill"]');
  expect(drawerPill?.textContent).toBe('已启用');
  expect(drawerPill?.getAttribute('data-tone')).toBe('ok');
  fireEvent.click(screen.getByRole('button', { name: '完成' }));

  // DetailDrawer status matches table: plain muted text for 未设置.
  fireEvent.click(screen.getByRole('button', { name: '待规划模块' }));
  const drawerUnset = screen.getByRole('dialog');
  const unsetStatus = drawerUnset.querySelector('[data-slot="detail-drawer-status"]');
  expect(unsetStatus?.querySelector('[data-slot="badge"]')).toBeNull();
  expect(unsetStatus?.querySelector('[data-slot="status-pill"]')).toBeNull();
  expect(unsetStatus?.querySelector('.hub-stage-empty')?.textContent).toBe('未设置');
});
