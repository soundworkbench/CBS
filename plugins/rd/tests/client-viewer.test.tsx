// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN, rdSettingsNavigation, type RdViewer } from '../src/shared/shell-domain';
import { cachedOverview, refreshOverview, refreshSnapshot, routeData } from '../src/client/api/overviewCache';
import { canceled, errorText } from '../src/client/api/feedback';
import { RdWorkbenchApp, preloadRoute } from '../src/client/components/RdWorkbenchApp';
import { TimesheetView } from '../src/client/ipd-ops/TimesheetView';
import { ViewerContext } from '../src/client/viewer';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';

const client = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({
  useAPIClient: () => client,
  useCurrentUserContext: () => ({ data: { data: { id: current?.viewerKey } } }),
}));

function login(viewerKey: string) {
  const controller = new AbortController();
  const viewer: RdViewer = {
    viewerKey, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    roles: ['rd_member'], permissions: ['/rd'],
    bootstrap: { viewerKey, domains: [RD_SHELL_DOMAIN] },
  };
  return { viewer, retire: () => controller.abort() };
}

let current: RdViewer | null;
const subscribers = new Set<() => void>();
function publish(viewer: RdViewer | null) {
  current = viewer;
  subscribers.forEach(fn => fn());
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  client.request.mockReset();
  current = null;
  subscribers.clear();
});

it('keeps the shell menu visible and the roadmap full width throughout a cold /rd mount', async () => {
  const { viewer } = login('sample-inset');
  const domain = { ...RD_SHELL_DOMAIN, ...rdSettingsNavigation({ canManageAccess: false }) };
  publish({ ...viewer, bootstrap: { viewerKey: viewer.viewerKey, domains: [domain] } });
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', { viewerV1: {
    getSnapshot: () => current,
    subscribe(fn: () => void) { subscribers.add(fn); return () => subscribers.delete(fn); },
  } });
  let resolveProfile!: () => void;
  const pendingProfile = new Promise<void>(resolve => { resolveProfile = resolve; });
  client.request.mockImplementation(async ({ url }) => {
    if (url.endsWith('accessProfileMe')) {
      await pendingProfile;
      return { data: { data: { userId: viewer.viewerKey, roles: viewer.roles, ...computeWorkbenchCapabilities(viewer.roles) } } };
    }
    return { data: { data: url.endsWith('snapshot')
      ? { projects: [], workflows: {}, roadmap: [], today: '2026-01-01' }
      : url.endsWith('planningBundle') ? { lines: [], products: [] } : { summary: { openP0P1: 0 } } } };
  });
  window.history.replaceState(null, '', '/rd/ipd/projects');
  await preloadRoute('/rd/ipd/projects');
  const { container } = render(<div className="sw-shell-root sw-shell-inset">
    <aside className="sw-inset-sidebar" data-collapsed="false">
      <div className="sw-portal-dock"><div id="sw-inset-sidebar-slot" data-collapsed="false" /></div>
      <nav className="sw-sidebar-nav"><button aria-expanded="true">开发</button></nav>
    </aside>
    <RdWorkbenchApp />
  </div>);
  const slot = container.querySelector('#sw-inset-sidebar-slot')!;
  const group = container.querySelector('.sw-sidebar-nav button')!;
  expect(slot.childNodes).toHaveLength(0);
  await act(async () => { resolveProfile(); });
  expect(slot.childNodes).toHaveLength(0);
  expect(group.getAttribute('aria-expanded')).toBe('true');
  expect(container.querySelector('.ops-sidebar')).toBeNull();
  const app = container.querySelector('.cs-app[data-shell-inset="true"]')!;
  expect(getComputedStyle(app).gridTemplateColumns).toBe('minmax(0, 1fr)');
  for (const node of [app, ...app.querySelectorAll('.ops-main, .ops-content, .rm-scroll')]) {
    expect(getComputedStyle(node).width).toBe('100%');
    expect(getComputedStyle(node).minWidth).toBe('0');
  }
  const title = app.querySelector('.ops-content > .sw-page-header')!;
  expect(title.querySelector('h1')?.textContent).toBe('项目清单');
  const tabs = title.nextElementSibling!;
  expect(tabs.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('项目视图');
  expect(tabs.querySelector('[data-slot="data-card"] [role="tabpanel"][data-state="active"] [data-slot="collection-view"][data-mode="list"] [data-slot="record-collection-empty"]')).toBeTruthy();
  fireEvent.mouseDown(tabs.querySelector('[data-ptab="gantt"]')!, {button:0});
  await screen.findByRole('region', {name:'项目甘特图'});
  const scroll = app.querySelector('.ops-main .ops-content .rm-scroll')!;
  expect(getComputedStyle(scroll).overflowX).toBe('auto');
  expect(getComputedStyle(scroll.querySelector('.rm-canvas')!).minWidth).toBe('100%');
  await act(async () => {
    container.querySelector('aside')!.dataset.collapsed = 'true';
    slot.setAttribute('data-collapsed', 'true');
  });
  expect(app.getAttribute('data-collapsed')).toBe('true');
  expect(getComputedStyle(app).gridTemplateColumns).toBe('minmax(0, 1fr)');
  expect(client.request.mock.calls.map(([config]) => config.url)).not.toContain('workbenchShell:bootstrap');
});

it('preloads the roadmap, renders cached data immediately, then clears it on retirement before another login', async () => {
  const session = login('sample-a');
  publish(session.viewer);
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', { viewerV1: {
    getSnapshot: () => current,
    subscribe(fn: () => void) { subscribers.add(fn); return () => subscribers.delete(fn); },
  } });
  const roles = ['rd_member'];
  client.request.mockImplementation(async ({ url }) => ({ data: { data:
    url.endsWith('snapshot') ? { projects: [], workflows: {}, roadmap: [], today: '2026-01-01' }
    : url.endsWith('planningBundle') ? { lines: [], products: [] }
    : url.endsWith('accessProfileMe') ? { userId: current?.viewerKey, roles, ...computeWorkbenchCapabilities(roles) }
    : { summary: { openP0P1: 0 } },
  } }));
  window.history.replaceState(null, '', '/rd/ipd/projects');
  await Promise.all([preloadRoute('/rd/ipd/projects'), refreshOverview(session.viewer, client), refreshOverview(session.viewer, client)]);
  expect(client.request).toHaveBeenCalledTimes(2);
  expect(client.request).toHaveBeenCalledWith(expect.objectContaining({ signal: session.viewer.signal }));
  const first = render(<RdWorkbenchApp />);
  expect(first.container.querySelector('[data-ptab="list"]')).toBeTruthy();
  await act(async () => {});
  first.unmount();
  client.request.mockImplementation(() => new Promise(() => {}));
  const again = render(<RdWorkbenchApp />);
  expect(again.container.querySelector('[data-ptab="list"]')).toBeTruthy();
  expect(again.container.querySelector('[data-rd-panel-loading],.rd-overview-loading')).toBeNull();
  expect(client.request.mock.calls.map(([config]) => config.url)).not.toContain('auth:check');
  act(() => { session.retire(); publish(null); });
  expect(again.container.childElementCount).toBe(0);
  act(() => publish(login('sample-b').viewer));
  expect(again.container.querySelector('[data-ptab="list"]')).toBeNull();
  expect(cachedOverview(session.viewer)).toBeUndefined();
});

it('rejects late reads even when the same viewer key logs back in', async () => {
  const old = login('sample');
  let release!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  client.request.mockImplementation(async () => { await wait; return { data: { data: {} } }; });
  const reading = refreshOverview(old.viewer, client);
  await Promise.resolve();
  old.retire();
  const next = login('sample');
  release();
  await expect(reading).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(cachedOverview(next.viewer)).toBeUndefined();
});

it('keeps unsaved time and summary on return and discards both on account change', () => {
  const first = login('sample-a');
  function open(viewer: RdViewer) {
    return render(<ViewerContext.Provider value={viewer}>
      <TimesheetView currentUserId={viewer.viewerKey}
        onFetchTimesheets={() => new Promise(() => {})} onFetchSummary={() => new Promise(() => {})} />
    </ViewerContext.Provider>);
  }
  const summary = () => screen.getByLabelText<HTMLInputElement>('工作内容摘要');
  const hours = () => screen.getByLabelText<HTMLInputElement>('实际工时');
  const form = open(first.viewer);
  fireEvent.change(summary(), { target: { value: '验证交互' } });
  fireEvent.change(hours(), { target: { value: '3' } });
  form.unmount();
  const again = open(first.viewer);
  expect(summary().value).toBe('验证交互');
  expect(hours().value).toBe('3');
  again.unmount();
  first.retire();
  open(login('sample-b').viewer);
  expect(summary().value).toBe('');
  expect(hours().value).toBe('8');
});

it('localizes transport errors and suppresses cancellations without hiding response errors', () => {
  expect(errorText(new Error('Network Error'))).toContain('网络连接失败');
  expect(errorText(new Error('Failed to fetch'))).toContain('网络连接失败');
  expect(errorText({ code: 'ERR_CANCELED' })).toBe('');
  expect(errorText(new Error('canceled'))).toBe('');
  expect(canceled({ name: 'AbortError' })).toBe(true);
  expect(errorText({ response: { status: 409 }, message: 'canceled' })).toContain('操作失败');
  expect(errorText(new Error('版本冲突'))).toBe('版本冲突');
});

it('provides four distinct shell icons only at the top level', () => {
  expect(RD_SHELL_DOMAIN.menus.map(menu => menu.icon)).toEqual(['dashboard', 'compass', 'ipd', 'plm']);
  expect(new Set(RD_SHELL_DOMAIN.menus.map(menu => menu.icon)).size).toBe(4);
  for (const menu of RD_SHELL_DOMAIN.menus) {
    expect(menu).not.toHaveProperty('group');
    for (const item of ('children' in menu ? menu.children : [])) expect(item).not.toHaveProperty('icon');
  }
});

it.each([{ name: 'AbortError' }, { code: 'ERR_CANCELED' }])('replaces a current viewer cancellation with a working retry (%o)', async error => {
  const { viewer } = login('retry-session');
  publish(viewer);
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', { viewerV1: {
    getSnapshot: () => current,
    subscribe(fn: () => void) { subscribers.add(fn); return () => subscribers.delete(fn); },
  } });
  let attempts = 0;
  client.request.mockImplementation(async ({ url }) => {
    if (url.endsWith('snapshot') && ++attempts === 1) throw error;
    return { data: { data: url.endsWith('snapshot')
      ? { projects: [], workflows: {}, roadmap: [], today: '2026-01-01' }
      : url.endsWith('accessProfileMe')
        ? { userId: viewer.viewerKey, roles: viewer.roles, ...computeWorkbenchCapabilities(viewer.roles) }
        : { summary: { openP0P1: 0 } } } };
  });
  await preloadRoute('/rd');
  const { container } = render(<RdWorkbenchApp initialNav="projects" />);
  expect((await screen.findByRole('alert')).textContent).toContain('请求已取消');
  expect(container.querySelector('.rd-overview-loading')).toBeNull();
  await act(async () => { fireEvent.click(screen.getByText('重试')); });
  expect(attempts).toBe(2);
  expect(container.querySelector('.sw-page-shell [data-ptab="list"]')).toBeTruthy();
  expect(client.request.mock.calls.some(([config]) => config.url.endsWith('planningBundle'))).toBe(false);
});

it('keeps project options separate from the workflow snapshot and clears both when switching sessions', async () => {
  const first = login('options');
  const next = login('other');
  client.request.mockResolvedValue({ data: { data: { projects: [{ id: 'synthetic' }], workflows: {}, roadmap: [] } } });
  await refreshSnapshot(first.viewer, client, false, 'projects');
  expect(client.request).toHaveBeenCalledWith(expect.objectContaining({ params: { view: 'projects' } }));
  expect(cachedOverview(first.viewer, 'projects')?.snapshot?.projects[0]?.id).toBe('synthetic');
  expect(cachedOverview(first.viewer)).toBeUndefined();
  await refreshSnapshot(first.viewer, client);
  expect(cachedOverview(first.viewer)?.snapshot).toBeTruthy();
  first.retire();
  expect(cachedOverview(next.viewer, 'projects')).toBeUndefined();
  expect(cachedOverview(next.viewer)).toBeUndefined();
});

it('requests planning only for consumers and skips snapshots for self-contained panels', () => {
  for (const nav of ['tasks', 'issues', 'timesheet', 'insights'] as const) {
    expect(routeData(nav)).toEqual({ planning: false, view: 'projects' });
  }
  for (const nav of ['gtm', 'plm'] as const) expect(routeData(nav)).toEqual({ planning: false, view: undefined });
  for (const nav of ['waist', 'ptree', 'ttree'] as const) expect(routeData(nav).planning).toBe(true);
});

it('registers guarded prefetch for all eleven routes and rejects late data after retirement', async () => {
  const { registerRdNavigation } = await import('../src/shared/shell-domain');
  const { createPrefetch } = await import('../src/client/api/prefetch');
  const { pages } = await import('../src/client/api/routeCache');
  const paths = ['insights', 'sunset', 'ipd/projects', 'ipd/flow', 'ipd/tasks', 'ipd/issues', 'ipd/timesheet',
    'gtm/gtm-launch', 'plm/parts', 'plm/bom', 'plm/cad'].map(path => '/rd/' + path);
  const a = login('demo-a');
  const viewer = { ...a.viewer, permissions: paths };
  publish(viewer);
  const preload = vi.fn(async () => {});
  const source = { getSnapshot: () => current, subscribe: () => () => {} };
  const register = vi.fn(() => () => {});
  const shell = { getSnapshot: () => [], viewerV1: source, register };
  const adapter = createPrefetch(source, client, preload);
  registerRdNavigation(shell, { prefetch: adapter });
  expect(register).toHaveBeenCalledWith(expect.objectContaining({ prefetch: adapter }));
  client.request.mockImplementation(async ({ url, params }) => ({
    data: { data: { url, params, items: [], projects: [], roadmap: [], workflows: {} } },
  }));
  await adapter('/rd/plm/ecn');
  expect(client.request).not.toHaveBeenCalled();
  await Promise.all(paths.map(path => adapter(path + '?source=test')));
  expect(preload.mock.calls).toHaveLength(11);
  expect(client.request.mock.calls.every(([config]) => config.signal === viewer.signal)).toBe(true);
  expect(routeData('projects').view).toBe('full');
  expect(cachedOverview(viewer, 'roadmap')?.snapshot).toBe(cachedOverview(viewer)?.snapshot);
  expect(cachedOverview(viewer)?.snapshot).toMatchObject({ url: 'rdWorkbench:snapshot' });
  expect(cachedOverview(viewer, 'projects')?.snapshot).toMatchObject({ params: { view: 'projects' } });
  expect(pages.sunset.get(viewer)).toMatchObject({ url: 'rdWorkbench:feishuSunsetReadiness' });
  expect(pages.timesheet.get(viewer)).toMatchObject({ params: { submittedByUserId: viewer.viewerKey } });
  for (const page of Object.values(pages)) expect(page.get(viewer)).toBeDefined();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  client.request.mockImplementation(async () => { await pending; return { data: { data: { items: ['old'] } } }; });
  pages.parts.invalidate(viewer);
  const late = adapter('/rd/plm/parts');
  await Promise.resolve();
  a.retire();
  publish(null);
  for (const page of Object.values(pages)) expect(page.get(viewer)).toBeUndefined();
  const next = { ...login('demo-b').viewer, permissions: paths };
  publish(next);
  finish();
  await expect(late).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(cachedOverview(next)).toBeUndefined();
  for (const page of Object.values(pages)) expect(page.get(next)).toBeUndefined();
});
