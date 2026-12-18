import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { WorkbenchAppShell } from '../src/App';
import { preloadView } from '../src/view-loaders';

vi.mock('../src/view-loaders', () => ({
  preloadView: vi.fn(async () => {}),
  HubView: () => <div>Ready</div>,
  RdView: () => null,
  PlanningView: () => null,
  InsightsView: () => null,
  PlatformView: () => null,
}));

const hub: WorkbenchDomain = {
  id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub',
  menus: [
    { key: 'home', label: 'Home', path: '/hub' },
    { key: 'one', label: 'One', path: '/hub/one' },
    { key: 'two', label: 'Two', path: '/hub/two' },
    { key: 'three', label: 'Three', path: '/hub/three', children: [
      { key: 'child', label: 'Child', path: '/hub/three/child' },
    ] },
  ],
};
const rd: WorkbenchDomain = { id: 'rd', shortName: 'RD', group: 'core-process', basePath: '/rd', menus: [] };
const session: ShellBootstrap = {
  viewerKey: 'member-a', domains: [hub, rd], defaultLandingPath: '/hub',
  preferences: { favorites: [], theme: 'light', defaultHome: null },
  pending: { count: 0, items: [] },
};
const dispose: Array<() => void> = [];
const element = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const link = (key: string) => element(`.sw-sidebar-nav a[href="/hub/${key}"]`);
const advance = async (ms: number) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('requestIdleCallback', undefined);
});

afterEach(() => {
  cleanup();
  for (const unregister of dispose.splice(0)) unregister();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function mount(prefetch = vi.fn(async (_path: string) => {})) {
  const client = new APIClient({ onUnauthorized: vi.fn() });
  let account = 'member-a';
  dispose.push(workbenchRegistry.register({ ...hub, prefetch }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('auth:signOut')) return new Promise<Response>(() => {});
    const data = url.endsWith('auth:check') ? { id: account } : { ...session, viewerKey: account };
    return Response.json({ data });
  }));
  const { unmount } = render(
    <APIClientProvider client={client}>
      <CurrentUserProvider>
        <MemoryRouter initialEntries={['/hub?from=entry']}>
          <WorkbenchAppShell />
        </MemoryRouter>
      </CurrentUserProvider>
    </APIClientProvider>,
  );
  await advance(0);
  expect(link('one')).toBeTruthy();
  return { client, prefetch, unmount, switchAccount() {
    account = 'member-b';
    client.auth.setToken('synthetic-session-b');
  } };
}

it('debounces sidebar hover and focus for 60 ms and dispatches one chunk and one adapter read', async () => {
  const { prefetch } = await mount();
  fireEvent.mouseEnter(link('one'));
  await advance(40);
  fireEvent.mouseEnter(link('two'));
  await advance(30);
  fireEvent.focus(link('two'));
  await advance(29);
  expect(preloadView).not.toHaveBeenCalled();
  expect(prefetch).not.toHaveBeenCalled();
  await advance(1);
  fireEvent.mouseEnter(link('two'));
  await advance(60);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('hub');
  expect(prefetch).toHaveBeenCalledExactlyOnceWith('/hub/two');
});

it('routes switcher focus through the same callback and absorbs speculative failures', async () => {
  const other = vi.fn(async () => { throw new Error('unavailable'); });
  dispose.push(workbenchRegistry.register({ ...rd, prefetch: other }));
  const { prefetch } = await mount();
  vi.mocked(preloadView).mockRejectedValueOnce(new Error('chunk unavailable'));
  fireEvent.keyDown(element('.sw-team-switcher'), { key: 'Enter' });
  await advance(1);
  fireEvent.focus(element('.sw-domain-link[href="/rd"]'));
  await advance(59);
  expect(other).not.toHaveBeenCalled();
  await advance(1);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('rd');
  expect(other).toHaveBeenCalledExactlyOnceWith('/rd');
  expect(prefetch).not.toHaveBeenCalled();
  expect(element('[role="alert"]')).toBeNull();
});

it('preloads an authorized switcher chunk even without a registered data adapter', async () => {
  const { prefetch } = await mount();
  fireEvent.keyDown(element('.sw-team-switcher'), { key: 'Enter' });
  await advance(1);
  const target = element('.sw-domain-link[href="/rd"]');
  fireEvent.mouseEnter(target);
  await advance(60);
  fireEvent.focus(target);
  await advance(60);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('rd');
  expect(prefetch).not.toHaveBeenCalled();
});

it('waits for idle after 300 ms, limits data reads to two and only loads static code across domains', async () => {
  const idle: Array<() => void> = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => idle.push(callback));
  const other = vi.fn(async () => {});
  dispose.push(workbenchRegistry.register({ ...rd, prefetch: other }));
  const pending: Array<() => void> = [];
  const { prefetch } = await mount(vi.fn((_path: string) => new Promise<void>(resolve => pending.push(resolve))));
  await advance(299);
  expect(idle).toHaveLength(0);
  await advance(1);
  expect(prefetch).not.toHaveBeenCalled();
  expect(preloadView).not.toHaveBeenCalled();
  idle.shift()!();
  await advance(0);
  expect(preloadView).toHaveBeenCalledExactlyOnceWith('rd');
  expect(prefetch.mock.calls).toEqual([['/hub/one'], ['/hub/two']]);
  expect(idle).toHaveLength(0);
  for (const path of ['/hub/three', '/hub/three/child']) {
    pending.shift()!();
    await advance(0);
    idle.shift()!();
    await advance(0);
    expect(prefetch).toHaveBeenLastCalledWith(path);
    expect(pending).toHaveLength(2);
  }
  expect(prefetch).toHaveBeenCalledTimes(4);
  expect(other).not.toHaveBeenCalled();
  pending.forEach(finish => finish());
});

it.each(['signOut', 'switch', 'unmount'] as const)('cancels pending hover and idle work on %s', async action => {
  const cancelIdle = vi.fn();
  let runIdle!: () => void;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { runIdle = callback; return 17; });
  vi.stubGlobal('cancelIdleCallback', cancelIdle);
  const { client, prefetch, unmount, switchAccount } = await mount();
  await advance(300);
  fireEvent.mouseEnter(link('one'));
  const viewer = workbenchRegistry.viewerV1!.getSnapshot()!;
  act(() => {
    if (action === 'switch') switchAccount();
    if (action === 'signOut') void client.auth.signOut();
    if (action === 'unmount') unmount();
    expect(cancelIdle).toHaveBeenCalledWith(17);
    runIdle(); // Simulate an already dispatched callback.
  });
  await advance(100);
  expect(prefetch).not.toHaveBeenCalled();
  expect(preloadView).not.toHaveBeenCalled();
  if (action === 'switch') {
    expect(viewer.signal.aborted).toBe(true);
    expect(workbenchRegistry.viewerV1?.getSnapshot()?.viewerKey).toBe('member-b');
    fireEvent.focus(link('one'));
    await advance(60);
    expect(prefetch).toHaveBeenCalledExactlyOnceWith('/hub/one');
  }
});

it('does not resume the fallback queue when an in-flight batch settles after sign-out', async () => {
  const pending: Array<() => void> = [];
  const { client, prefetch } = await mount(vi.fn((_path: string) => new Promise<void>(resolve => pending.push(resolve))));
  await advance(310);
  expect(pending).toHaveLength(2);
  void client.auth.signOut();
  pending.forEach(finish => finish());
  await advance(1000);
  expect(prefetch).toHaveBeenCalledTimes(2);
});

it('treats /rd/biz/overview as active RD root when present and falls back to /rd/ipd/projects', async () => {
  const runRdRoot = async (rdMenus: WorkbenchDomain['menus']) => {
    cleanup();
    for (const unregister of dispose.splice(0)) unregister();
    const rdDomain: WorkbenchDomain = {
      id: 'rd', shortName: '产品', group: 'core-process', basePath: '/rd', menus: rdMenus,
    };
    const rdPrefetch = vi.fn(async (_path: string) => {});
    dispose.push(workbenchRegistry.register({ ...rdDomain, prefetch: rdPrefetch }));
    const rdSession: ShellBootstrap = {
      viewerKey: 'member-a', domains: [rdDomain], defaultLandingPath: '/rd',
      preferences: { favorites: [], theme: 'light', defaultHome: null },
      pending: { count: 0, items: [] },
    };
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const data = url.endsWith('auth:check') ? { id: 'member-a' } : rdSession;
      return Response.json({ data });
    }));
    const client = new APIClient({ onUnauthorized: vi.fn() });
    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/rd']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );
    await advance(0);
    await advance(300);
    await advance(10);
    await advance(10);
    return rdPrefetch.mock.calls.map(([path]) => path);
  };

  const withOverview = await runRdRoot([
    {
      key: 'biz', label: '经营', path: '/rd/biz',
      children: [{ key: 'overview', label: '总览', path: '/rd/biz/overview' }],
    },
    {
      key: 'dev', label: '开发', path: '/rd/ipd',
      children: [{ key: 'projects', label: '项目', path: '/rd/ipd/projects' }],
    },
  ]);
  expect(withOverview).not.toContain('/rd/biz/overview');
  expect(withOverview).toContain('/rd/ipd/projects');

  const legacyOnly = await runRdRoot([
    {
      key: 'dev', label: '开发', path: '/rd/ipd',
      children: [
        { key: 'projects', label: '项目', path: '/rd/ipd/projects' },
        { key: 'tasks', label: '任务', path: '/rd/ipd/tasks' },
      ],
    },
  ]);
  expect(legacyOnly).not.toContain('/rd/ipd/projects');
  expect(legacyOnly).toContain('/rd/ipd/tasks');
});

it('suppresses repeated idle warmup during the 30 s cooldown on in-domain navigation while preserving 60 ms hover prefetch', async () => {
  const { prefetch } = await mount();
  // Initial idle warmup after 300 ms warms all sibling routes in /hub.
  await advance(350);
  expect(prefetch.mock.calls).toEqual([
    ['/hub/one'],
    ['/hub/two'],
    ['/hub/three'],
    ['/hub/three/child'],
  ]);
  prefetch.mockClear();

  // Navigate to a sibling route within the same domain inside the 30 s cooldown.
  fireEvent.click(link('one'));
  await advance(1_500);
  expect(prefetch).not.toHaveBeenCalled();

  // Explicit hover (60 ms debounce) still works after the 800 ms hover dedup window.
  fireEvent.mouseEnter(link('two'));
  await advance(59);
  expect(prefetch).not.toHaveBeenCalled();
  await advance(1);
  expect(prefetch).toHaveBeenCalledExactlyOnceWith('/hub/two');
  prefetch.mockClear();

  // Another in-domain switch still inside the 30 s cooldown does not re-trigger idle warmup.
  fireEvent.click(link('two'));
  await advance(1_000);
  expect(prefetch).not.toHaveBeenCalled();

  // After the 30 s cooldown expires, navigating triggers idle warmup again.
  await advance(30_000);
  fireEvent.click(link('one'));
  await advance(350);
  expect(prefetch.mock.calls.map(([path]) => path)).toContain('/hub/two');
  expect(prefetch.mock.calls.map(([path]) => path)).toContain('/hub/three');
});
