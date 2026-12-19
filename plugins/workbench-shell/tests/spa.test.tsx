// @vitest-environment jsdom
import React, { useEffect } from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createBrowserRouter, MemoryRouter, RouterProvider, useNavigate, type RouteObject } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { hostProfile } from './host-client';
import type { HostProfile } from '../src/client/viewer';
import { el, setMobile } from './dom';
import WorkbenchShellClient, { workbenchRegistry, type ClientHost } from '../src/client';
import { personalWorkbench } from './legacy';
import type { ShellBootstrap, WorkbenchDomain } from '../src/shared/registration';

const hub: WorkbenchDomain = { id: 'hub', shortName: 'Operations', displayTitle: 'Operations Workbench',
  group: 'strategy', layoutMode: 'inset', basePath: '/hub', legacyPaths: ['/hub-workbench'],
  menus: [{ key: 'overview', label: 'Overview', path: '/hub' }, { key: 'build', label: 'Build', path: '/hub/build' }] };
const session: ShellBootstrap = {
  viewerKey: '1', domains: [personalWorkbench, hub], defaultLandingPath: '/my',
  preferences: { defaultHome: null, favorites: ['/hub/build', '/hidden'], theme: 'light' },
  pending: { count: 12, items: [
    { id: 'yes', label: 'Review', path: '/hub/build', count: 2 },
    { id: 'no', label: 'Denied', path: '/hidden', count: 10 },
  ] },
};
const viewer = (id: number) => ({ id, roles: [{ name: 'viewer' }] });
const dispose: Array<() => void> = [];
afterEach(() => {
  dispose.splice(0).forEach(clean => clean());
  sessionStorage.clear();
});

const bootUrl = 'workbenchShell:bootstrap';
const pendingUrl = 'workbenchShell:pending';
type Options = Parameters<ClientHost['apiClient']['request']>[0];
async function setup(start = '/my', respond: (options: Options) => unknown = () => session, profile?: HostProfile,
  flowEngine?: ClientHost['flowEngine']) {
  history.replaceState(null, '', start);
  let Provider: React.ComponentType<React.PropsWithChildren> = React.Fragment;
  const routes: RouteObject[] = [];
  const mount = vi.fn();
  const leave = vi.fn();
  function Business() {
    useEffect(() => { mount(); return () => { leave(); }; }, []);
    return <article data-business>Business</article>;
  }
  const bus = new EventTarget();
  let revision = 1;
  let role: string | null = 'viewer';
  const request = vi.fn(async (options: Options) => ({
    data: { data: options.url === pendingUrl ? session.pending : await respond(options) },
  }));
  const urls = () => request.mock.calls.map(([options]) => options.url);
  const auth = {
    getToken: () => revision ? String(revision) : null, getRole: () => role,
    setRole: (value: string | null) => { role = value; }, setToken: vi.fn(),
  };
  const host: ClientHost = {
    flowEngine, eventBus: bus, apiClient: { auth, request },
    router: { add: (_key, definition) => { routes.push(definition); } },
    addProvider: value => { Provider = value; }, addComponents: vi.fn(),
  };
  await Object.assign(new WorkbenchShellClient(), { app: host }).load();
  const router = createBrowserRouter([...routes, { path: '*', Component: Business }]);
  host.router.router = router;
  dispose.push(() => router.dispose());
  const tree = <Provider><RouterProvider router={router} future={{ v7_startTransition: true }} /></Provider>;
  const renderProfile = (value: HostProfile) => <hostProfile.Provider value={value}>{tree}</hostProfile.Provider>;
  const view = render(profile ? renderProfile(profile) : tree);
  const publish = (value: HostProfile) => view.rerender(renderProfile(value));
  const storage = (next: number) => act(() => {
    revision = next;
    window.dispatchEvent(new Event('storage'));
  });
  const change = (next: number) => act(() => { revision = next; bus.dispatchEvent(new Event('auth:tokenChanged')); });
  return { request, urls, router, mount, leave, change, auth, view, storage, publish, silent: (next: number) => { revision = next; } };
}

it('keeps old personal bookmarks closed when no business domain is granted', async () => {
  const { request, mount } = await setup('/my', () => ({ ...session, domains: [personalWorkbench] }));
  await waitFor(() => el('.sw-forbidden'));
  expect(mount).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  expect(location.pathname).toBe('/my');
});

it('keeps the same document, provider, header and collapsed sidebar through /my, /hub and history traversal', async () => {
  const user = userEvent.setup();
  const rd: WorkbenchDomain = { id: 'rd', shortName: 'Research', group: 'core-process', basePath: '/rd',
    displayTitle: 'Research Workbench', menus: [{ key: 'projects', label: 'Projects', path: '/rd' }] };
  const { urls, mount } = await setup('/my', () => ({ ...session, domains: [...session.domains, rd] }));
  const original = document;
  await waitFor(() => el('[data-business]'));
  const persistent = ['.sw-shell-root', '[data-slot="sidebar-wrapper"]', '[data-slot="sidebar"]',
    '[data-slot="sidebar-inset"]', '.sw-inset-header', '#sw-inset-sidebar-slot'].map(el);
  let shellMounts = 1;
  const observer = new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
    if (node instanceof HTMLElement && (node.matches('.sw-shell-root') || node.querySelector('.sw-shell-root'))) shellMounts++;
  })));
  observer.observe(document.body, { childList: true, subtree: true });
  dispose.push(() => observer.disconnect());
  const check = async (path: string) => {
    await waitFor(() => {
      expect(location.pathname).toBe(path);
      expect(el('.sw-shell-root').dataset.swDomain).toBe(path.slice(1));
      expect(document.title).toContain(path === '/rd' ? 'Research Workbench' : 'Operations Workbench');
    });
    expect(document).toBe(original);
    expect(persistent.every(node => node.isConnected)).toBe(true);
    expect(shellMounts).toBe(1);
    expect(document.querySelectorAll('.sw-topbar, .sw-inset-header')).toHaveLength(1);
    expect(el('.sw-sidebar-nav').textContent).toContain(path === '/rd' ? 'Projects' : 'Overview');
    expect(el('#sw-inset-sidebar-slot').dataset.collapsed).toBe('true');
  };
  await user.click(el('.sw-sidebar-toggle'));
  await check('/hub');
  expect(mount).toHaveBeenCalledOnce();
  document.title = 'Late page';
  await waitFor(() => expect(document.title).toContain('Operations Workbench'));
  await user.click(el('.sw-team-switcher'));
  expect(document.querySelector('#sw-workbench-switcher a[href="/my"]')).toBeNull();
  await user.click(el('#sw-workbench-switcher a[href="/rd"]'));
  await check('/rd');
  history.back();
  await check('/hub');
  history.forward();
  await check('/rd');
  expect(urls()).toEqual([bootUrl, pendingUrl]);
});

it('holds a deep link until bootstrap and restores preferences on fresh document initialization', async () => {
  let release!: (value: ShellBootstrap) => void;
  localStorage.setItem('sw.shell.sidebar.collapsed', 'true');
  const first = await setup('/hub/build?q=test#row', () => new Promise(done => { release = done; }));
  expect(el('[aria-busy]').textContent).toContain('Loading');
  expect(first.mount).not.toHaveBeenCalled();
  await act(async () => release(session));
  expect(first.mount).toHaveBeenCalledOnce();
  expect(el('.sw-sidebar-nav [aria-current]').textContent).toContain('Build');
  expect(el('[data-slot="sidebar"]').dataset.state).toBe('collapsed');
  first.view.unmount();
  first.router.dispose();
  await setup(location.pathname + location.search + location.hash);
  await waitFor(() => el('[data-business]'));
  expect(el('[data-slot="sidebar"]').dataset.state).toBe('collapsed');
  expect(location.search + location.hash).toBe('?q=test#row');
});

it('uses the same bootstrap retry budget for equivalent landing URLs and blocks ungranted content', async () => {
  vi.useFakeTimers();
  const { router, request, mount } = await setup('/admin', () => { throw { request: {}, code: 'ERR_NETWORK' }; });
  await act(async () => {
    for (const path of ['/admin/', '/', '/workbench?tab=one', '/admin#two']) await router.navigate(path);
  });
  expect(request).toHaveBeenCalledOnce();
  expect(mount).not.toHaveBeenCalled();
  await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
  expect(request).toHaveBeenCalledTimes(4);
  vi.useRealTimers();
  await act(async () => { await router.navigate('/rd'); });
  expect(el('[aria-busy]')).toBeTruthy();
});

it('drops stale bootstrap, pending, favorites and command results across role, session and sign-out', async () => {
  const user = userEvent.setup();
  const limited = { ...session, domains: [], defaultLandingPath: '/', preferences: { ...session.preferences, favorites: [] },
    pending: { count: 0, items: [] } };
  let phase = 0;
  let late!: (value: unknown) => void;
  const { auth, change, request, urls, router } = await setup('/my', ({ url }) => {
    if (url.endsWith('search') || phase === 1) return new Promise(done => { late = done; });
    return phase ? limited : session;
  });
  await waitFor(() => el('[data-business]'));
  expect(el('.sw-badge').textContent).toBe('2');
  expect(document.querySelector('a[href="/hidden"]')).toBeNull();
  await user.click(el('.sw-search-trigger'));
  fireEvent.change(el('[cmdk-input]'), { target: { value: 'old' } });
  await waitFor(() => expect(urls())
    .toEqual([bootUrl, pendingUrl, 'workbenchShell:search']));
  const oldSearch = late;
  phase = 1;
  act(() => auth.setRole('limited'));
  expect(request.mock.calls[2]![0].signal?.aborted).toBe(true);
  expect(document.querySelector('.sw-shell-root')).toBeNull();
  const stale = late;
  phase = 2;
  change(2);
  await waitFor(() => el('.sw-forbidden'));
  expect(request.mock.calls[3]![0].signal?.aborted).toBe(true);
  await act(async () => { stale(session); oldSearch([{ id: 'old', label: 'Old', path: '/hub' }]); });
  expect(document.querySelector('.sw-badge, .sw-home-card, [cmdk-root]')).toBeNull();
  await act(async () => { await router.navigate('/hub'); });
  expect(el('[role="alert"]').textContent).toContain('permission');
  expect(document.querySelector('[data-business]')).toBeNull();
  change(0);
  expect(document.querySelector('.sw-shell-root')).toBeNull();
});

it('cancels preference writes on leave and routes settings, pending, command and menu links via the host', async () => {
  const user = userEvent.setup();
  let complete!: (value: unknown) => void;
  const { request } = await setup('/my', options => {
    if (options.method === 'post') return new Promise(done => { complete = done; });
    if (options.url.endsWith('search')) return [{ id: 'one', label: 'Locate', path: '/hub?found=1' }];
    return session;
  });
  await waitFor(() => el('[data-business]'));
  await user.click(el('.sw-sidebar-nav a[href="/hub/build"]'));
  expect(location.pathname).toBe('/hub/build');
  await user.click(el('.sw-nav-user'));
  await user.click(el('.sw-user-menu button[aria-haspopup="dialog"]'));
  await user.click(el('.sw-preferences input[value="/hub"]'));
  await user.keyboard('{Escape}');
  await user.click(el('.sw-sidebar-nav a[href="/hub"]'));
  expect(request.mock.calls.at(-1)![0].signal?.aborted).toBe(true);
  await act(async () => complete({ ...session.preferences, theme: 'dark' }));
  expect(el('.sw-shell-root').dataset.theme).toBe('light');
  await user.click(el('.sw-inbox-trigger'));
  expect(el('[data-slot="sheet-content"]').textContent).not.toContain('Denied');
  await user.click(el('.sw-pending-list a'));
  expect(location.pathname).toBe('/hub/build');
  await user.keyboard('{Control>}k{/Control}');
  await user.type(el('[cmdk-input]'), 'locate');
  await waitFor(() => expect(el('[cmdk-item]').textContent).toContain('Locate'));
  await user.keyboard('{Enter}');
  expect(location.search).toBe('?found=1');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('retains the same slot in the mobile Sheet and dismisses it on route change', async () => {
  setMobile(true);
  const user = userEvent.setup();
  await setup();
  await waitFor(() => el('[data-business]'));
  const slot = el('#sw-inset-sidebar-slot');
  await user.click(el('.sw-sidebar-toggle'));
  expect(el('[role="dialog"] #sw-inset-sidebar-slot')).toBe(slot);
  await user.click(el('.sw-sidebar-nav a[href="/hub/build"]'));
  expect(location.pathname).toBe('/hub/build');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(el('#sw-inset-sidebar-slot')).toBe(slot);
});

it('keeps one frame across all five granted domains and canonical aliases', async () => {
  const others = ['planning', 'rd', 'insights', 'platform'].map(id => ({
    ...hub, id, basePath: '/' + id, legacyPaths: [], shortName: id, displayTitle: id + ' Workbench',
    menus: [{ key: 'home', label: id + ' menu', path: '/' + id }],
  }));
  dispose.push(workbenchRegistry.register(hub));
  const { router, urls } = await setup('/my', () => ({ ...session, domains: [...session.domains, ...others] }));
  await waitFor(() => el('[data-business]'));
  const header = el('.sw-inset-header');
  const rail = el('[data-slot="sidebar"]');
  fireEvent.click(el('.sw-sidebar-toggle'));
  for (const domain of [hub, ...others]) {
    await act(async () => { await router.navigate(domain.basePath); });
    expect(el('.sw-inset-header')).toBe(header);
    expect(el('[data-slot="sidebar"]')).toBe(rail);
    expect(rail.dataset.state).toBe('collapsed');
    expect(el('.sw-sidebar-nav').textContent).toContain(domain.menus[0]?.label);
    expect(el('.sw-team-title').textContent).toBe(domain.displayTitle);
    expect(document.title).toContain(domain.displayTitle);
  }
  await act(async () => { await router.navigate('/hub-workbench/build?x=1#y'); });
  expect(location.pathname + location.search + location.hash).toBe('/hub/build?x=1#y');
  expect(el('.sw-inset-header')).toBe(header);
  expect(urls()).toEqual([bootUrl, pendingUrl]);
});

it('does not replay late browser pending values after leaving a route', async () => {
  let release!: (summary: ShellBootstrap['pending']) => void;
  let calls = 0;
  dispose.push(workbenchRegistry.register({ ...hub, pendingCountAdapter: async () => {
    if (++calls === 1) return new Promise(done => { release = done; });
    return { count: 0, items: [] };
  } }));
  const { router } = await setup();
  await waitFor(() => el('[data-business]'));
  await act(async () => { await router.navigate('/hub/build'); });
  await act(async () => release({ count: 8, items: [{ id: 'late', label: 'Late', count: 8, path: '/hub' }] }));
  expect(el('.sw-badge').textContent).toBe('2');
  expect(calls).toBe(2);
});

it('keeps the host on the same document for ordinary links and leaves modified clicks alone', async () => {
  const { router } = await setup();
  await waitFor(() => el('[data-business]'));
  const go = vi.spyOn(router, 'navigate');
  for (const attribute of ['target', 'download', 'modified', 'outside']) {
    const anchor = el('.sw-sidebar-nav a[href="/hub"]') as HTMLAnchorElement;
    if (attribute === 'target') anchor.target = '_blank';
    if (attribute === 'download') anchor.download = 'local';
    if (attribute === 'outside') anchor.href = 'https://example.com/outside';
    document.addEventListener('click', event => event.preventDefault(), { once: true });
    fireEvent.click(anchor, { ctrlKey: attribute === 'modified' });
    anchor.removeAttribute('target');
    anchor.removeAttribute('download');
    anchor.setAttribute('href', '/hub');
  }
  expect(go).not.toHaveBeenCalled();
});

for (const status of [401, 403]) {
  it.each(['/my', '/hub', '/workbench', '/workbench/', '/admin', '/'])(
    'blocks %s and owns the title on HTTP ' + status, async path => {
      vi.useFakeTimers();
      document.title = 'Loading...';
      const { request, mount } = await setup(path, () => { throw { response: { status } }; });
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      const expected = status === 401 ? 'session has expired' : 'permission';
      expect(el('[role="alert"]').textContent).toContain(expected);
      expect(document.title).toContain(expected);
      expect(document.querySelector('a[href="/signin"]') !== null).toBe(status === 401);
      document.title = 'Loading...';
      window.dispatchEvent(new Event('online'));
      await act(async () => { await vi.advanceTimersByTimeAsync(600000); });
      expect(document.title).toContain(expected);
      expect(document.querySelector('button, .sw-home, .sw-shell-root, [data-business]')).toBeNull();
      expect(request).toHaveBeenCalledOnce();
      expect(mount).not.toHaveBeenCalled();
    });
}

it.each(['/workbench', '/admin'])('shares one budget across four %s slash changes and permits manual restart', async base => {
  vi.useFakeTimers();
  let available = false;
  const { router, request, urls, mount } = await setup(base, () => {
    if (!available) throw { response: { status: 503 } };
    return { ...session, defaultLandingPath: '/hub' };
  });
  for (let step = 0; step < 4; step++) {
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { await router.navigate(base + (step % 2 ? '' : '/') + '?step=' + step + '#row'); });
    expect(request).toHaveBeenCalledTimes(step === 3 ? 2 : 1);
  }
  await act(async () => { await vi.advanceTimersByTimeAsync(600000); });
  expect(request).toHaveBeenCalledTimes(4);
  expect(mount).not.toHaveBeenCalled();
  expect(document.title).toContain('unavailable');
  available = true;
  await act(async () => { fireEvent.click(el('[role="alert"] button')); });
  expect(urls()).toEqual([...Array(5).fill(bootUrl), pendingUrl]);
  expect(location.pathname + location.search + location.hash).toBe('/hub?step=3#row');
  expect(mount).toHaveBeenCalledOnce();
});

it.each(['/my', '/my/', '/workbench', '/workbench/', '/admin', '/admin/'])('resolves %s with untouched query and hash', async path => {
  const suffix = '?next=/x/#row/';
  await setup(path + suffix, () => ({ ...session, defaultLandingPath: '/hub' }));
  await waitFor(() => el('[data-business]'));
  expect(location.pathname + location.search + location.hash).toBe('/hub' + suffix);
});

it('settles an empty object as failed, holds children and supports explicit retry', async () => {
  let malformed = true;
  const { request, urls } = await setup('/workbench', () => malformed ? {} : session);
  await waitFor(() => el('[role="alert"]'));
  expect(document.title).toContain('Failed to load');
  expect(document.querySelector('.sw-home')).toBeNull();
  expect(request).toHaveBeenCalledOnce();
  malformed = false;
  fireEvent.click(el('[role="alert"] button'));
  await waitFor(() => el('[data-business]'));
  expect(urls()).toEqual([bootUrl, bootUrl, pendingUrl]);
});

it('restores confirmed theme after rejection and prevents cross-viewer inheritance', async () => {
  let dark = true;
  localStorage.setItem('sw.shell.theme', 'dark');
  const { change, urls } = await setup('/my', ({ method }) => {
    if (method === 'post') throw { code: 'ERR_NETWORK' };
    return dark ? { ...session, preferences: { ...session.preferences, theme: 'dark' } } : session;
  });
  await waitFor(() => el('[data-business]'));
  expect(document.documentElement.dataset.theme).toBe('dark');
  const user = userEvent.setup();
  await user.click(el('.sw-nav-user'));
  await user.click(el('.sw-user-menu button[role="tab"][data-value="light"]'));
  await waitFor(() => el('.sw-toast'));
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(el('.sw-shell-root').dataset.theme).toBe('dark');
  expect(urls()).toEqual([bootUrl, pendingUrl, 'workbenchShell:preferences']);
  dark = false;
  change(2);
  await waitFor(() => el('[data-business]'));
  expect(document.documentElement.dataset.theme).toBe('light');
  expect(el('.sw-shell-root').dataset.theme).toBe('light');
});

it('drops unconfirmed theme on navigation and ignores a late successful write', async () => {
  let complete!: (value: unknown) => void;
  const { router } = await setup('/my', options => options.method === 'post' ?
    new Promise(done => { complete = done; }) : session);
  await waitFor(() => el('[data-business]'));
  const user = userEvent.setup();
  await user.click(el('.sw-nav-user'));
  await user.click(el('.sw-user-menu button[role="tab"][data-value="dark"]'));
  expect(document.documentElement.dataset.theme).toBe('dark');
  await act(async () => { await router.navigate('/hub/build'); });
  expect(document.documentElement.dataset.theme).toBe('light');
  await act(async () => complete({ ...session.preferences, theme: 'dark' }));
  expect(document.documentElement.dataset.theme).toBe('light');
});

it('leaves local fragments to the browser while routing a different query through the host', async () => {
  const { router } = await setup('/hub?mode=one');
  await waitFor(() => el('[data-business]'));
  const navigate = vi.spyOn(router, 'navigate');
  const link = el('.sw-sidebar-nav a[href="/hub"]') as HTMLAnchorElement;
  for (const href of ['#section', '/hub?mode=one#section', location.origin + '/hub?mode=one#section']) {
    link.href = href;
    document.addEventListener('click', event => event.preventDefault(), { once: true });
    fireEvent.click(link);
  }
  expect(navigate).not.toHaveBeenCalled();
  link.href = '/hub?mode=two#section';
  fireEvent.click(link);
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/hub?mode=two#section', { replace: false });
});

it.each(['refreshAsync', 'refresh'])('gates cross-tab business content on a matching %s context commit', async method => {
  let finish!: () => void;
  const refresh = vi.fn(() => new Promise<void>(done => { finish = done; }));
  const profile = { data: { data: viewer(1) }, [method]: refresh };
  let viewerKey = '1';
  const { mount, leave, storage, publish, urls } = await setup('/hub', () => ({ ...session, viewerKey }), profile);
  await waitFor(() => el('[data-business]'));
  expect(refresh).not.toHaveBeenCalled();
  viewerKey = '2';
  storage(2);
  expect(document.querySelector('.sw-shell-root, [data-business]')).toBeNull();
  expect(leave).toHaveBeenCalledOnce();
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  await act(async () => { finish(); });
  expect(el('[aria-busy]')).toBeTruthy();
  expect(mount).toHaveBeenCalledOnce();
  publish({ ...profile, data: { data: viewer(2) } });
  await waitFor(() => el('[data-business]'));
  expect(mount).toHaveBeenCalledTimes(2);
  expect(urls()).toEqual([bootUrl, pendingUrl, bootUrl, pendingUrl]);
  storage(0);
  expect(document.querySelector('.sw-shell-root, [data-business]')).toBeNull();
  expect(el('[role="alert"]').textContent).toContain('expired');
});

it('ignores stale refresh completion and requires fresh confirmation after same-account login', async () => {
  const done: Array<() => void> = [];
  const refreshAsync = vi.fn(() => new Promise<void>(resolve => done.push(resolve)));
  const { storage, mount, publish } = await setup('/hub', () => session, { data: { data: viewer(1) }, refreshAsync });
  await waitFor(() => el('[data-business]'));
  storage(2);
  await waitFor(() => expect(refreshAsync).toHaveBeenCalledOnce());
  storage(3);
  await act(async () => {});
  expect(refreshAsync).toHaveBeenCalledOnce();
  await act(async () => { done[0]!(); });
  await waitFor(() => expect(refreshAsync).toHaveBeenCalledTimes(2));
  expect(document.querySelector('[data-business]')).toBeNull();
  await act(async () => { done[1]!(); });
  expect(document.querySelector('[data-business]')).toBeNull();
  publish({ data: { data: viewer(1) }, refreshAsync });
  await waitFor(() => el('[data-business]'));
  expect(mount).toHaveBeenCalledTimes(2);
});

it.each(['reject', 'stale', 'missing', 'hang'])('fails closed if host confirmation is %s', async mode => {
  vi.useFakeTimers();
  let finish!: () => void;
  const profile = { data: { data: viewer(9) }, refreshAsync: mode === 'missing' ? undefined : async () => {
    if (mode === 'reject') throw new Error('denied');
    if (mode === 'hang') await new Promise<void>(done => { finish = done; });
  } };
  const { mount, publish } = await setup('/hub', () => session, profile);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(el('[role="alert"] button').textContent).toBe('Retry');
  if (mode === 'hang') {
    publish({ ...profile, data: { data: viewer(1) } });
    await act(async () => { finish(); });
  }
  expect(mount).not.toHaveBeenCalled();
  expect(document.querySelector('.sw-shell-root, [data-business]')).toBeNull();
});

it('allows cancelling sign-out and reports a failed single POST without leaving the page', async () => {
  const { request, urls, auth } = await setup('/my', options => {
    if (options.method === 'post') throw { code: 'ERR_NETWORK' };
    return session;
  });
  await waitFor(() => el('[data-business]'));
  const user = userEvent.setup();
  await user.click(el('.sw-nav-user'));
  await user.click(el('.sw-signout'));
  await user.click(el('.sw-confirm button'));
  expect(urls()).toEqual([bootUrl, pendingUrl]);
  await user.click(el('.sw-signout'));
  await user.click(el('.sw-confirm button:nth-child(2)'));
  expect(el('.sw-confirm [role="alert"]').textContent).toContain('Could not sign out');
  expect(urls()).toEqual([bootUrl, pendingUrl, 'auth:signOut']);
  expect(request.mock.calls.at(-1)?.[0].method).toBe('post');
  expect(request.mock.calls.at(-1)?.[0].url).toBe('auth:signOut');
  expect(auth.setToken).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/hub');
});

it.each(['unchanged', 'wrapper-only', 'flow-mismatch'])('requires new profile and matching flow context for %s', async mode => {
  vi.useFakeTimers();
  const user = viewer(1);
  const profile = { data: { data: user }, refreshAsync: vi.fn(async () => {}) };
  const flow = { context: { user } };
  const { storage, mount, publish } = await setup('/hub', () => session, profile, flow);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(mount).toHaveBeenCalledOnce();
  storage(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(profile.refreshAsync).toHaveBeenCalledOnce();
  if (mode === 'flow-mismatch') flow.context.user = viewer(2);
  if (mode !== 'unchanged') publish({ ...profile, data: { data: mode === 'wrapper-only' ? user : viewer(1) } });
  await act(async () => { await vi.advanceTimersByTimeAsync(5001); });
  expect(el('[role="alert"] button').textContent).toBe('Retry');
  expect(document.querySelector('[data-business], .sw-shell-root')).toBeNull();
  expect(mount).toHaveBeenCalledOnce();
});

it('retains the previous barrier through timeout and manual retry until refresh really settles', async () => {
  vi.useFakeTimers();
  const done: Array<() => void> = [];
  const profile = { data: { data: viewer(1) }, refreshAsync: vi.fn(() => new Promise<void>(resolve => done.push(resolve))) };
  let viewerKey = '1';
  const flow = { context: { user: { id: 1 } } };
  const { storage, mount, publish, urls } = await setup('/hub', () => ({ ...session, viewerKey }), profile, flow);
  const advance = async (ms = 1) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await advance();
  viewerKey = '2';
  storage(2);
  await advance();
  viewerKey = '3';
  storage(3);
  await advance();
  await advance(5001);
  fireEvent.click(el('[role="alert"] button'));
  await advance();
  expect(urls()).toEqual([bootUrl, pendingUrl, bootUrl, bootUrl, bootUrl]);
  expect(done).toHaveLength(1);
  expect(mount).toHaveBeenCalledOnce();
  await act(async () => { done[0]!(); });
  expect(done).toHaveLength(2);
  expect(document.querySelector('.sw-shell-root')).toBeNull();
  flow.context.user = { id: 3 };
  publish({ ...profile, data: { data: viewer(3) } });
  expect(document.querySelector('.sw-shell-root')).toBeNull();
  await act(async () => { done[1]!(); });
  await advance(60000);
  expect(mount).toHaveBeenCalledTimes(2);
  expect(el('[data-business]')).toBeTruthy();
});

it.each(['visible', 'both', 'focus'])('withdraws the old shell at the first %s notification', async mode => {
  const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  let viewerKey = '1';
  const profile = { data: { data: viewer(1) }, refreshAsync: vi.fn(async () => {}) };
  const { urls, auth, publish } = await setup('/hub', () => ({ ...session, viewerKey }), profile);
  await waitFor(() => el('[data-business]'));
  viewerKey = '2';
  auth.getToken = () => String(2);
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(el('[data-business]')).toBeTruthy();
  state.mockReturnValue('visible');
  const visible = () => { document.dispatchEvent(new Event('visibilitychange')); };
  const focus = () => { window.dispatchEvent(new Event('focus')); };
  act(mode === 'focus' ? focus : visible);
  expect(document.querySelector('.sw-shell-root, [data-business]')).toBeNull();
  if (mode === 'both') act(focus);
  await waitFor(() => expect(profile.refreshAsync).toHaveBeenCalledOnce());
  publish({ ...profile, data: { data: viewer(2) } });
  await waitFor(() => el('[data-business]'));
  act(() => { visible(); visible(); focus(); });
  expect(urls()).toEqual([bootUrl, pendingUrl, bootUrl, pendingUrl]);
  expect(profile.refreshAsync).toHaveBeenCalledOnce();
});

it.each(['bootstrap', 'profile', 'render'])('prevents a stale mount during %s without a storage event', async edge => {
  let generation = 1;
  let record = viewer(1);
  let write!: (next: number) => void;
  const profile = {
    get data() {
      if (edge === 'render' && record.id === 2 && generation === 2) write(3);
      return { data: record };
    },
    async refreshAsync() {
      record = viewer(generation);
      if (edge === 'profile' && generation === 2) write(3);
    },
  };
  const pending: number[] = [];
  dispose.push(workbenchRegistry.register({ ...hub, pendingCountAdapter: async () => {
    pending.push(record.id);
    return { count: 0, items: [] };
  } }));
  const t = await setup('/hub', () => {
    const id = generation;
    if (edge === 'bootstrap' && id === 2) write(3);
    return { ...session, viewerKey: String(id), preferences: { ...session.preferences, theme: id === 2 ? 'dark' : 'light' } };
  }, profile);
  write = next => { generation = next; t.silent(next); };
  await waitFor(() => el('[data-business]'));
  generation = 2;
  t.storage(2);
  await waitFor(() => expect(t.urls()).toEqual([bootUrl, pendingUrl, bootUrl, bootUrl, pendingUrl]));
  await waitFor(() => el('[data-business]'));
  expect(record.id).toBe(3);
  expect(t.mount).toHaveBeenCalledTimes(2);
  expect(pending).toEqual([1, 3]);
  expect(el('.sw-shell-root').dataset.theme).toBe('light');
  t.storage(3);
  expect(t.urls()).toEqual([bootUrl, pendingUrl, bootUrl, bootUrl, pendingUrl]);
});

it.each(['search', 'preferences'])('does not start a stale %s before the event arrives', async action => {
  const adapter = vi.fn(async () => []);
  dispose.push(workbenchRegistry.register({ ...hub, searchAdapter: adapter }));
  const t = await setup();
  await waitFor(() => el('[data-business]'));
  if (action === 'search') {
    await userEvent.setup().click(el('.sw-search-trigger'));
    fireEvent.change(el('[cmdk-input]'), { target: { value: 'queued' } });
    t.silent(2);
  } else {
    const user = userEvent.setup();
    await user.click(el('.sw-nav-user'));
    t.silent(2);
    fireEvent.click(el('.sw-user-menu button[role="tab"][data-value="dark"]'));
  }
  await waitFor(() => expect(t.request).toHaveBeenCalledTimes(4));
  expect(t.urls()).toEqual([bootUrl, pendingUrl, bootUrl, pendingUrl]);
  expect(adapter).not.toHaveBeenCalled();
});

it('ties display validity to committed host and shared profiles as well as the mounted provider', async () => {
  const api = window.__SW_WORKBENCH_SHELL__!.identityV1!;
  const profile = { data: { data: viewer(1) } };
  const flow = { context: { user: { id: 1 } } };
  const t = await setup('/hub', () => session, profile, flow);
  await waitFor(() => el('[data-business]'));
  const valid = api.capture()!;
  expect(valid()).toBe(true);
  t.publish({ ...profile, loading: true });
  expect(api.capture()).toBeNull();
  t.publish(profile);
  await waitFor(() => expect(api.capture()?.()).toBe(true));
  expect(valid()).toBe(false);
  const next = api.capture()!;
  flow.context.user = { id: 2 };
  expect(next()).toBe(false);
  flow.context.user = { id: 1 };
  expect(next()).toBe(false);
  t.view.unmount();
  expect(api.capture()).toBeNull();
});

it('holds display confirmation if an explicit role is absent from the current profile', async () => {
  const profile = { data: { data: { id: 1, roles: [{ name: 'other' }] } } };
  const t = await setup('/hub', () => session, profile);
  await waitFor(() => el('[role=alert]'));
  expect(window.__SW_WORKBENCH_SHELL__!.identityV1!.capture()).toBeNull();
  expect(t.mount).not.toHaveBeenCalled();
});

const adminRoles = ['planning_admin', 'rd_builder', 'root'].map(name => ({ name }));

async function roleFixture(selected: string | null, roles: unknown, mode = 'normal', failures = 0) {
  vi.useFakeTimers();
  let current = 1;
  let role = selected;
  const user = () => ({ id: current, roles: current === 1 ? roles : [{ name: current === 2 ? 'root' : 'editor' }] });
  const flow = { context: { user: user() } };
  const calls: Array<[string, string | null]> = [];
  let unreadable = 0;
  let faults = 0;
  const set = vi.fn((value: string | null) => {
    if (mode === 'throws') throw new Error('blocked');
    role = mode === 'blocked' ? selected : value;
    if (mode === 'restore') {
      role = selected;
      if (!faults) unreadable = failures;
    }
    if (mode === 'rewrite') queueMicrotask(() => { role = selected; window.dispatchEvent(new Event('storage')); });
  });
  let release!: () => void;
  const auth = {
    getToken() {
      if (unreadable > 0) {
        unreadable--;
        faults++;
        throw new Error('temporarily unavailable');
      }
      return String(current);
    },
    getRole: () => role, setRole: mode === 'missing' ? undefined : set,
  };
  const request: ClientHost['apiClient']['request'] = async ({ url }) => {
    calls.push([url, role]);
    if (url === pendingUrl) return { data: { data: session.pending }, status: 200 };
    const data = url === '/auth:check' ? user() : { ...session, viewerKey: String(current) };
    if (mode === 'wrong' && url === '/auth:check') return { data: { data: { ...user(), id: 2 } }, status: 200 };
    if (mode === 'late' && url === '/auth:check' && current === 1) await new Promise<void>(done => { release = done; });
    return { data: { data }, status: mode === 'rejected' && url === '/auth:check' ? 403 : 200 };
  };
  const host: ClientHost = {
    apiClient: { auth, request }, flowEngine: flow, router: { add: vi.fn() },
    addProvider: component => { Provider = component; }, addComponents: vi.fn(),
  };
  const profile: HostProfile = {
    data: { data: user() },
    async refreshAsync() {
      const response = await host.apiClient.request({ url: '/auth:check', method: 'get' });
      const next = response.data.data as ReturnType<typeof user>;
      if (mode !== 'flow') flow.context.user = next;
      else flow.context.user = { ...next, id: 9 };
      this.data = { data: mode === 'clone' ? { ...next } : next };
      this.loading = mode === 'loading';
      this.error = mode === 'error';
    },
  };
  let Provider: React.ComponentType<React.PropsWithChildren> = React.Fragment;
  await Object.assign(new WorkbenchShellClient(), { app: host }).load();
  history.replaceState(null, '', '/hub');
  const mounts: number[] = [];
  function Business() {
    mounts.push(flow.context.user.id);
    return <article data-business />;
  }
  const tree = <hostProfile.Provider value={profile}><Provider><Business /></Provider></hostProfile.Provider>;
  let commit!: () => void;
  function HostRoute() {
    const navigate = useNavigate();
    commit = () => navigate('/hub');
    return tree;
  }
  // The router store already points to /hub. Simulate React still rendering
  // the native / route, whose mount would navigate back to /admin.
  if (mode === 'index') render(<MemoryRouter initialEntries={['/']}><HostRoute /></MemoryRouter>);
  else render(tree);
  const tick = async (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await tick();
  return { set, calls, mounts, tick, commit, faults: () => faults, release: () => release(), capture: workbenchRegistry.identityV1!.capture,
    switchTo: async (id: number) => {
      current = id;
      role = id === 2 ? 'root' : 'editor';
      act(() => { window.dispatchEvent(new Event('storage')); });
      await tick();
    },
  };
}

it('clears only a freshly confirmed stale preference and reboots without the old role', async () => {
  const t = await roleFixture('member', adminRoles);
  expect(t.set.mock.calls).toEqual([[null]]);
  expect(t.capture()?.()).toBe(true);
  await t.tick(60000);
  expect(t.calls).toEqual([
    ['workbenchShell:bootstrap', 'member'], ['/auth:check', 'member'],
    ['workbenchShell:bootstrap', null], ['/auth:check', null], [pendingUrl, null],
  ]);
  expect(t.capture()?.()).toBe(true);
  expect(t.mounts).toEqual([1]);
});

it.each(['root', '__union__', '', null])('preserves the fast path for %s', async selected => {
  const t = await roleFixture(selected, adminRoles);
  expect(t.capture()?.()).toBe(true);
  expect(t.calls).toEqual([[bootUrl, selected], [pendingUrl, selected]]);
  expect(t.set).not.toHaveBeenCalled();
});

it.each(['missing', 'throws', 'blocked', 'rewrite', 'rejected', 'wrong', 'flow', 'clone', 'loading', 'error'])(
  'bounds stale role recovery when %s', async mode => {
    const t = await roleFixture('member', adminRoles, mode);
    await t.tick(60000);
    expect(t.capture()).toBeNull();
    expect(t.mounts).toEqual([]);
    expect(el('[role=alert] button').textContent).toBe('Retry');
    expect(t.set).toHaveBeenCalledTimes(['throws', 'blocked', 'rewrite'].includes(mode) ? 1 : 0);
    // A rewrite interrupts the blank-role bootstrap, then starts one final generation.
    expect(t.calls.map(([, role]) => role)).toEqual(mode === 'rewrite'
      ? ['member', 'member', null, 'member', 'member'] : ['member', 'member']);
    const settled = t.calls.length;
    await t.tick(60000);
    expect(t.calls).toHaveLength(settled);
  });

it.each([1, 3])('keeps the repair limit across %i transient login read errors during role restoration', async failures => {
  const t = await roleFixture('member', adminRoles, 'restore', failures);
  await t.tick(5001);
  expect(t.faults()).toBe(failures);
  expect(t.set.mock.calls).toEqual([[null]]);
  expect(t.mounts).toEqual([]);
  expect(t.capture()).toBeNull();
  expect(el('[role=alert] button').textContent).toBe('Retry');
  const settled = t.calls.length;
  await t.tick(60000);
  expect(t.calls).toHaveLength(settled);
  expect(t.set).toHaveBeenCalledTimes(1);
  expect(el('[role=alert] button').textContent).toBe('Retry');
});

it.each([[], Array(1), null, undefined, 'root', ['root'], [{}]].map(roles => ({ roles })))(
  'rejects invalid grants $roles even without an explicit selection', async ({ roles }) => {
    const t = await roleFixture(null, roles);
    await t.tick(5001);
    expect(t.mounts).toEqual([]);
    expect(t.set).not.toHaveBeenCalled();
    expect(t.capture()).toBeNull();
    expect(el('[role=alert] button')).toBeTruthy();
  });

it.each([2, 3])('never clears a new login during a stale check ending at viewer %i', async last => {
  const t = await roleFixture('member', adminRoles, 'late');
  expect(t.set).not.toHaveBeenCalled();
  await t.switchTo(2);
  if (last === 3) await t.switchTo(3);
  expect(t.capture()).toBeNull();
  expect(t.mounts).toEqual([]);
  await act(async () => t.release());
  await t.tick();
  expect(t.set).not.toHaveBeenCalled();
  const role = last === 2 ? 'root' : 'editor';
  expect(t.calls.slice(-2)).toEqual([['/auth:check', role], [pendingUrl, role]]);
  expect(t.mounts).toEqual([last]);
  expect(t.capture()?.()).toBe(true);
});

it('does not repair from a retired root even when its own check completes successfully', async () => {
  const old = await roleFixture('member', adminRoles, 'late');
  const current = await roleFixture('root', adminRoles);
  await act(async () => old.release());
  await old.tick(5001);
  expect(old.set).not.toHaveBeenCalled();
  expect(old.mounts).toEqual([]);
  expect(current.capture()?.()).toBe(true);
  expect(current.mounts).toEqual([1]);
});

it.each(['ready', 'failed'])('retires the %s tree and its title observer when another root takes over', async phase => {
  const old = await roleFixture('root', phase === 'ready' ? adminRoles : []);
  await old.tick(5001);
  const previous = el(phase === 'ready' ? '[data-business]' : '[role=alert]');
  const handle = old.capture();
  expect(!!handle).toBe(phase === 'ready');
  const current = await roleFixture('root', adminRoles);
  const title = document.title;
  expect(title).toContain('Operations');
  document.title = 'Native';
  await current.tick(6000);
  expect(document.title).toBe(title);
  expect(previous.isConnected).toBe(false);
  expect(document.querySelectorAll('[data-business]')).toHaveLength(1);
  expect(document.querySelector('[role=alert]')).toBeNull();
  if (handle) expect(handle()).toBe(false);
  expect(current.capture()?.()).toBe(true);
});

it('withholds the obsolete native index until the host commits the destination', async () => {
  const t = await roleFixture('member', adminRoles, 'index');
  expect(t.set.mock.calls).toEqual([[null]]);
  expect(t.mounts).toEqual([]);
  await act(async () => t.commit());
  expect(t.mounts).toEqual([1]);
  expect(t.capture()?.()).toBe(true);
});

it('reuses one confirmed viewer for throttled menu and switcher prefetch and revokes it on logout', async () => {
  const prefetch = vi.fn(async (_path: string) => {});
  dispose.push(workbenchRegistry.register({ ...hub, prefetch }));
  const { change, request, urls } = await setup('/hub', () => ({ ...session, roles: ['viewer'] }));
  await waitFor(() => el('[data-business]'));
  const viewer = workbenchRegistry.viewerV1!.getSnapshot()!;
  expect(viewer.viewerKey).toBe('1');
  expect(viewer.roles).toEqual(['viewer']);
  const menu = el('.sw-sidebar-nav a[href="/hub/build"]');
  fireEvent.mouseEnter(menu);
  fireEvent.focus(menu);
  await waitFor(() => expect(prefetch).toHaveBeenCalledWith('/hub/build'));
  const user = userEvent.setup();
  await user.click(el('.sw-team-switcher'));
  const link = el('.sw-domain-link[href="/hub"]');
  fireEvent.focus(link);
  fireEvent.mouseEnter(link);
  await waitFor(() => expect(prefetch).toHaveBeenCalledWith('/hub'));
  expect(prefetch).toHaveBeenCalledTimes(2);
  await user.keyboard('{Escape}');
  await user.click(menu);
  expect(workbenchRegistry.viewerV1!.getSnapshot()).toBe(viewer);
  expect(urls()).toEqual([bootUrl, pendingUrl]);
  expect(request.mock.calls[1]![0]).toMatchObject({ method: 'get', skipNotify: true });
  expect(request.mock.calls[0]![0].skipNotify).toBe(true);
  change(0);
  expect(request.mock.calls[1]![0].signal?.aborted).toBe(true);
  expect(viewer.signal.aborted).toBe(true);
  expect(workbenchRegistry.viewerV1!.getSnapshot()).toBeNull();
});

it('keeps the native shell on a denied deep link without mounting the route until navigation', async () => {
  const { mount } = await setup('/rd/ipd/projects/42', () => ({ ...session, defaultLandingPath: '/hub' }));
  const button = await waitFor(() => el('main [role="alert"] button'));
  expect(el('.sw-shell-root').dataset.swDomain).toBe('hub');
  expect(mount).not.toHaveBeenCalled();
  await userEvent.setup().click(button);
  await waitFor(() => el('[data-business]'));
  expect(location.pathname).toBe('/hub');
  expect(mount).toHaveBeenCalledOnce();
});
