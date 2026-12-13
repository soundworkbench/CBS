// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { errorMessage, planningApi, type HostApiClient } from '../src/client/api';
import { PlanningWorkbenchView } from '../src/client/Workbench';
import { prefetchPlanning } from '../src/client/viewer';
import { CATALOG_LINES } from '../src/shared/legacy/catalog-version';
import { filterPlanningSettings } from '../src/server/workbench/credentials';
import { workbenchRegistry, type PlanningViewer } from '../src/shared/shell/browser-registry';
import { createWorkbenchRegistry } from '../src/shared/shell/registry';
import { mcpSettingsPath, planningDomain, planningPath, planningRegistration, registerPlanning } from '../src/shared/workbench';

Object.defineProperty(window, 'matchMedia', {
  configurable: true, value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(workbenchRegistry, 'viewerV1');
});

function scope(viewerKey: string, settings = false) {
  const controller = new AbortController();
  const viewer: PlanningViewer = {
    viewerKey, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    permissions: [planningPath, ...(settings ? [mcpSettingsPath] : [])],
    bootstrap: { viewerKey, domains: [{ ...planningDomain, settings: settings ? planningDomain.settings : [] }] },
  };
  return { viewer, end: () => controller.abort() };
}

function publish(initial: PlanningViewer) {
  let active: PlanningViewer | null = initial;
  const listeners = new Set<() => void>();
  Object.defineProperty(workbenchRegistry, 'viewerV1', { configurable: true, value: {
    getSnapshot: () => active,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } });
  return (viewer: PlanningViewer | null) => act(() => {
    active = viewer;
    listeners.forEach(listener => listener());
  });
}

const page = (client: HostApiClient, pathname = planningPath) =>
  <PlanningWorkbenchView client={client} location={{ pathname, search: '', hash: '' }} />;
const response = (data: unknown) => ({ data: { data } });
const overview = (name: string) => response({ years: [2027], lines: [
  { id: 'A', name, sections: [], tiers: [], status: 'draft' },
] });

it('renders a prefetched overview synchronously, revalidates and discards a late response on a shared client', async () => {
  const first = scope('1');
  const second = scope('2');
  const change = publish(first.viewer);
  let finish!: (value: ReturnType<typeof overview>) => void;
  const late = new Promise<ReturnType<typeof overview>>(resolve => { finish = resolve; });
  const request = vi.fn<HostApiClient['request']>()
    .mockResolvedValueOnce(overview('甲单元')).mockReturnValueOnce(late).mockResolvedValue(overview('乙单元'));
  const client = { request };
  await Promise.all([prefetchPlanning(client, planningPath), prefetchPlanning(client, planningPath)]);
  expect(request).toHaveBeenCalledTimes(1);
  render(page(client));
  expect(screen.getByText('甲单元')).toBeTruthy();
  expect(screen.queryByLabelText('正在读取规划数据')).toBeNull();
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  first.end();
  change(second.viewer);
  expect(screen.queryByText('甲单元')).toBeNull();
  expect(planningApi(client, first.viewer).cached('overview', undefined)).toBeUndefined();
  await screen.findByText('乙单元');
  await act(async () => { finish(overview('旧响应')); await late; });
  expect(screen.queryByText('旧响应')).toBeNull();
  expect(screen.getByText('乙单元')).toBeTruthy();
  second.end();
  change(null);
  expect(screen.queryByText('乙单元')).toBeNull();
  expect(planningApi(client, scope('2').viewer).cached('overview', undefined)).toBeUndefined();
});

it('resets open input and blocks credential deep links without making a denied request', async () => {
  const first = scope('1', true);
  const change = publish(first.viewer);
  const request = vi.fn(async () => response([]));
  render(page({ request }, mcpSettingsPath));
  fireEvent.change(await screen.findByLabelText('凭证名称'), { target: { value: '未提交数据' } });
  first.end();
  change(scope('2').viewer);
  expect(screen.queryByDisplayValue('未提交数据')).toBeNull();
  expect(screen.queryByText('MCP 凭证管理')).toBeNull();
  expect(screen.getByRole('alert').dataset.state).toBe('forbidden');
  expect(request).toHaveBeenCalledTimes(1);
});

it('narrows only planning settings for unbound, scoped or unauthorized members', () => {
  const original = { ...planningDomain, settings: [...planningDomain.settings, { path: '/planning/other' }] };
  const project = (user: { id: string; union_id?: string }, roles = ['planning_reader'], scoped = false, binding?: string) => {
    const body = { data: { viewerKey: user.id, roles, domains: [original] } };
    filterPlanningSettings({ currentUser: user, isApiKey: scoped }, body, () => binding);
    return body.data.domains[0].settings.map(entry => entry.path);
  };
  const linked = { id: '1', union_id: 'fixture' };
  expect(project({ id: '1' })).toEqual(['/planning/other']);
  expect(project({ id: '1', union_id: 'guest:1' })).not.toContain(mcpSettingsPath);
  expect(project(linked, ['member'])).not.toContain(mcpSettingsPath);
  expect(project(linked, ['root'], true)).not.toContain(mcpSettingsPath);
  expect(project(linked)).toContain(mcpSettingsPath);
  expect(project({ id: '1' }, ['root'], false, 'fixture')).toContain(mcpSettingsPath);
  expect(original.settings).toHaveLength(2);
});

it('shows a Chinese network message and silently handles a canceled retry', async () => {
  const request = vi.fn<HostApiClient['request']>().mockRejectedValueOnce(new Error('Network Error'))
    .mockRejectedValueOnce({ code: 'ERR_CANCELED', message: 'canceled' });
  render(page({ request }));
  expect((await screen.findByRole('alert')).textContent).toContain('网络连接失败');
  expect(screen.queryByText(/network error/i)).toBeNull();
  expect(request.mock.calls[0][0].skipNotify?.()).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(screen.queryByLabelText('正在读取规划数据')).toBeNull());
  expect(request).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(errorMessage({ name: 'AbortError' })).toBe('');
  expect(errorMessage('cancelled')).toBe('');
  expect(errorMessage({ response: { status: 500, data: { errors: [{ message: 'canceled' }] } } })).toBe('请求失败，请重试');
  expect(errorMessage({ response: { status: 409, data: { errors: [{ message: '修订冲突' }] } } })).toBe('修订冲突');
});

it('warms every permitted sidebar destination, including the budget chapter, for one login only', async () => {
  const login = scope('shared');
  const menus = planningDomain.menus.map(item => item.path);
  const subviews = ['/planning?tab=my', '/planning?tab=comparison', '/planning?tab=materials',
    '/planning/growth', '/planning/products/catalog/cbb'];
  const viewer = { ...login.viewer, permissions: [...menus, ...subviews] };
  const publishViewer = publish({ ...login.viewer, permissions: menus });
  const payloads: Record<string, unknown> = {
    overview: { company: { id: 'CO' } }, units: [{ id: 'U' }],
    budget: { sections: [{ number: '1', title: '指引' }, { number: '5', title: '年度预算' }] },
  };
  const request = vi.fn<HostApiClient['request']>(async ({ url }) => response(payloads[url.split(':')[1]] ?? []));
  const client = { request };
  for (const path of subviews) await prefetchPlanning(client, path);
  expect(request).not.toHaveBeenCalled();
  publishViewer(viewer);
  const registry = createWorkbenchRegistry();
  registerPlanning(registry, planningRegistration({ prefetch: path => prefetchPlanning(client, path) }));
  const [entry] = registry.getSnapshot();
  expect(entry.prefetch).toBeTypeOf('function');
  for (const path of viewer.permissions) await entry.prefetch!(path);
  const api = planningApi(client, viewer);
  for (const action of ['overview', 'annualMy', 'annualMaterials', 'targetComparison', 'companyArchitecture',
    'cbb', 'techTree', 'units'] as const) expect(api.cached(action, undefined)).toBeDefined();
  for (const action of ['targets', 'growth', 'budget'] as const) expect(api.cached(action, { line: 'U' })).toBeDefined();
  expect(api.cached('annualState', { line: 'CO' })).toBeDefined();
  expect(api.cached('chapter', { line: 'U', section: '5' })).toBeDefined();
  expect(api.cached('marketCells', { level: 1 })).toBeDefined();
  expect(api.cached('marketCells', { level: 2 })).toBeDefined();
  expect(request.mock.calls.some(([options]) => options.url === 'planningWorkbench:catalog')).toBe(true);
  expect(request.mock.calls.every(([options]) => options.method === 'get' && options.signal === viewer.signal)).toBe(true);
  login.end();
  expect(api.cached('annualMy', undefined)).toBeUndefined();
  expect(planningApi(client, scope('shared').viewer).cached('budget', { line: 'U' })).toBeUndefined();
});

it('shows cached data on return, survives a failed background refresh and evicts on write', async () => {
  const { viewer } = scope('viewer');
  publish(viewer);
  const client = { request: vi.fn<HostApiClient['request']>()
    .mockResolvedValueOnce(overview('已读单元'))
    .mockRejectedValueOnce(new Error('Network Error'))
    .mockResolvedValueOnce(response({ id: '1' })) };
  const api = planningApi(client, viewer);
  await api.read('overview', undefined);
  render(page(client));
  expect(screen.getByText('已读单元')).toBeTruthy();
  await act(async () => { await api.read('overview', undefined).catch(() => undefined); });
  expect(client.request).toHaveBeenCalledTimes(2);
  expect(screen.getByText('已读单元')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  await api('saveBudgetVersion', { line: 'U', phase: 'budget' });
  expect(api.cached('overview', undefined)).toBeUndefined();
});

it('runs the seven registered menu prefetches on idle and clears every projection on viewer retirement', async () => {
  const first = scope('one');
  const permissions = planningDomain.menus.map(menu => menu.path);
  const viewer = { ...first.viewer, permissions };
  const change = publish(viewer);
  let idle!: IdleRequestCallback;
  vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback) => { idle = callback; return 1; });
  vi.stubGlobal('cancelIdleCallback', vi.fn());
  try {
    const payloads: Record<string, unknown> = {
      units: [{ id: 'U' }], budget: { sections: [{ number: '5', title: '费用包' }] },
      techTree: { domains: [], platforms: [] }, cbb: { items: [] },
    };
    const request = vi.fn<HostApiClient['request']>(async ({ url }) =>
      url.endsWith(':overview') ? overview('甲计划') : response(payloads[url.split(':')[1]] ?? []));
    const client = { request };
    const view = render(page(client));
    await screen.findByText('甲计划');
    expect(request).toHaveBeenCalledTimes(1);
    act(() => idle({ didTimeout: false, timeRemaining: () => 20 }));
    const api = planningApi(client, viewer);
    await waitFor(() => expect(api.cached('chapter', { line: 'U', section: '5' })).toBeDefined());
    const snapshots = (source: typeof api) => [
      source.cached('overview', undefined), source.cached('targets', { line: 'U' }),
      source.cached('companyArchitecture', undefined), source.cached('catalog', { productLine: CATALOG_LINES[0].code }),
      source.cached('techTree', undefined), source.cached('cbb', undefined),
      source.cached('marketCells', { level: 1 }), source.cached('marketCells', { level: 2 }),
      source.cached('budget', { line: 'U' }), source.cached('chapter', { line: 'U', section: '5' }),
    ];
    await waitFor(() => expect(snapshots(api).every(value => value !== undefined)).toBe(true));
    view.rerender(page(client, '/planning/tech-tree'));
    expect(screen.getByText('暂无技术领域。')).toBeTruthy();
    expect(screen.queryByLabelText('正在读取规划数据')).toBeNull();
    await waitFor(() => expect(request.mock.calls.filter(([options]) => options.url.endsWith(':techTree'))).toHaveLength(2));
    first.end();
    change(null);
    expect(screen.queryByText('暂无技术领域。')).toBeNull();
    expect(snapshots(api).every(value => value === undefined)).toBe(true);
    const next = scope('two');
    expect(snapshots(planningApi(client, next.viewer)).every(value => value === undefined)).toBe(true);
  } finally { cleanup(); vi.unstubAllGlobals(); }
});
