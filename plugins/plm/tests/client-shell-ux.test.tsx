// @vitest-environment jsdom
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { Sidebar } from '../src/client/components/Sidebar';
import { scrollIntoNearestView } from '../src/client/hooks/motionPreferences';
import { buildRdShellDomain, RD_SHELL_DOMAIN, rdSettingsNavigation } from '../src/shared/shell-domain';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { setAccessControlApiClient } from '../src/client/access-control';
import { governanceItems, NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from '../src/client/styles/overrides.theme';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';

const hostContext = vi.hoisted(() => ({
  client: null as null | { request: ReturnType<typeof vi.fn> },
  userId: '',
}));
vi.mock('@nocobase/client', () => ({
  useAPIClient: () => hostContext.client,
  useCurrentUserContext: () => ({ data: { data: { id: hostContext.userId } } }),
}));

vi.mock('../src/client/components/useWorkbenchData', () => ({
  useWorkbenchData: () => ({ snapshot: null, planning: null }),
  useWorkbenchDismissListeners: () => {},
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('研发工作台搜索与导航', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({
      data: String(url).includes('accessProfileMe')
        ? { roles: ['rd_member'], ...computeWorkbenchCapabilities(['rd_member']) }
        : { items: [], total: 0, avg_readiness_score: 0, total_blocking_count: 0 },
    })));
  });
  afterEach(() => {
    clearSwrCache();
    hostContext.client = null;
    hostContext.userId = '';
    setAccessControlApiClient(null);
    vi.unstubAllGlobals();
  });

  it.each([true, false])('gives the shared shell exclusive ownership of the shortcut when mounted=%s', async (mounted) => {
    const host = document.createElement('div');
    if (mounted) host.className = 'sw-shell-root';
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<RdWorkbenchApp initialNav="projects" />));
      expect(Boolean(host.querySelector('[data-cmdk-trigger]'))).toBe(!mounted);
      for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
        const shortcut = new KeyboardEvent('keydown', { key: 'k', ...modifier, cancelable: true });
        await act(async () => { window.dispatchEvent(shortcut); });
        expect(shortcut.defaultPrevented).toBe(!mounted);
        // Flush the lazy palette import triggered by the shortcut before checking its dialog.
        await act(async () => { await vi.dynamicImportSettled(); });
        await vi.waitFor(() => {
          expect(Boolean(host.querySelector('[aria-label="全局快捷命令面板"]'))).toBe(!mounted);
        });
        await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
      }
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it.each([true, false])('renders the appropriate sidebar header when mounted=%s', async (mounted) => {
    const host = document.createElement('div');
    if (mounted) host.className = 'sw-shell-root';
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<RdWorkbenchApp initialNav="projects" />));
      const head = host.querySelector('.ops-sidebar-head')!;
      expect(head.textContent?.trim()).toBe(mounted ? '产品' : '产品工作台');
      expect(host.querySelectorAll('svg.ops-logo-mark')).toHaveLength(mounted ? 0 : 1);
      if (!mounted) {
        expect(head.querySelector('#brandHome')?.getAttribute('aria-label')).toBe('产品工作台');
        expect(head.querySelector('svg.ops-logo-mark')?.getAttribute('viewBox')).toBe('0 0 24 24');
      }
      expect(Boolean(head.querySelector('#brandHome'))).toBe(!mounted);
      const toggle = head.querySelector<HTMLButtonElement>('#btnToggleSide')!;
      expect(toggle.getAttribute('aria-label')).toBe('收起或展开侧栏');
      await act(async () => toggle.click());
      expect(host.querySelector('.cs-app')?.getAttribute('data-collapsed')).toBe('true');
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('moves navigation into a late inset slot and follows collapse and theme changes', async () => {
    const rootTheme = document.documentElement.getAttribute('data-theme');
    const shell = document.createElement('div');
    shell.className = 'sw-shell-root sw-shell-inset';
    shell.dataset.theme = 'light';
    const mount = shell.appendChild(document.createElement('div'));
    document.body.append(shell);
    const reactRoot = createRoot(mount);
    try {
      await act(async () => reactRoot.render(<RdWorkbenchApp initialNav="projects" />));
      expect(mount.querySelector('.ops-sidebar')).not.toBeNull();
      expect(mount.querySelector('header#topBar')).not.toBeNull();
      expect(mount.querySelectorAll('[data-nav-group][aria-expanded="true"]')).toHaveLength(4);
      const sidebar = document.createElement('aside');
      sidebar.className = 'sw-inset-sidebar';
      sidebar.dataset.collapsed = 'false';
      const switcher = sidebar.appendChild(document.createElement('button'));
      switcher.className = 'sw-team-switcher';
      switcher.innerHTML = '<span class="sw-team-mark"></span>产品工作台';
      const slot = sidebar.appendChild(document.createElement('div'));
      slot.id = 'sw-inset-sidebar-slot';
      await act(async () => shell.prepend(sidebar));
      expect(mount.querySelector('.ops-sidebar, #topBar, .ops-topbar')).toBeNull();
      expect(switcher.childElementCount).toBe(1);
      expect(shell.querySelectorAll('.sw-team-mark, .rd-shell-brand, .ops-logo-mark')).toHaveLength(1);
      expect(slot.querySelectorAll('[data-nav-group][aria-expanded="true"]')).toHaveLength(4);
      expect(mount.querySelector('main h1')?.textContent).toBe('项目清单');
      expect(slot.querySelector('#sideNav')?.getAttribute('data-narrow')).toBe('false');

      await act(async () => {
        sidebar.dataset.collapsed = 'true';
        document.documentElement.dataset.theme = 'dark';
      });
      expect(slot.querySelector('#sideNav')?.getAttribute('data-narrow')).toBe('true');
      expect(mount.querySelector('.cs-app')?.getAttribute('data-theme')).toBe('dark');
      expect(slot.querySelector('#sideNav')?.getAttribute('data-theme')).toBe('dark');
      const eng = slot.querySelector<HTMLButtonElement>('[data-nav-group="eng"]')!;
      await act(async () => eng.click());
      const first = slot.querySelector<HTMLButtonElement>('[data-nav-id="plm:parts"]')!;
      expect(document.activeElement).toBe(first);
      expect(first.closest('ul')?.hidden).toBe(false);
      await act(async () => { first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
      expect(first.closest('ul')?.hidden).toBe(true);
      expect(document.activeElement).toBe(eng);
      await act(async () => {
        window.dispatchEvent(new CustomEvent('sw:sidebar-collapse', { detail: { collapsed: false } }));
      });
      expect(slot.querySelector('#sideNav')?.getAttribute('data-narrow')).toBe('false');
      expect([...slot.querySelectorAll<HTMLElement>('[data-nav-group][aria-expanded="true"]')]
        .map((button) => button.dataset.navGroup)).toEqual(['biz', 'plan', 'dev', 'eng']);
      await act(async () => sidebar.remove());
      expect(mount.querySelectorAll('[data-nav-group][aria-expanded="true"]')).toHaveLength(4);
      expect(mount.querySelector('.cs-app')?.hasAttribute('data-shell-inset')).toBe(false);
      expect(getComputedStyle(mount.querySelector('.cs-app')!).gridTemplateColumns).toBe('196px minmax(0, 1fr)');
      expect(mount.querySelector('header#topBar .ops-topbar-title')?.textContent).toBe('项目清单');
    } finally {
      await act(async () => reactRoot.unmount());
      if (rootTheme === null) document.documentElement.removeAttribute('data-theme');
      else document.documentElement.setAttribute('data-theme', rootTheme);
      shell.remove();
    }
  });

  function mountInset(owner = false) {
    const shell = document.body.appendChild(document.createElement('div'));
    shell.className = 'sw-shell-root sw-shell-inset';
    const sidebar = shell.appendChild(document.createElement('aside'));
    sidebar.className = 'sw-inset-sidebar';
    const slot = sidebar.appendChild(document.createElement('div'));
    slot.id = 'sw-inset-sidebar-slot';
    const root = createRoot(shell.appendChild(document.createElement('div')));
    const bootstrap = vi.fn();
    let roles: string[] = [];
    const request = vi.fn(async (config: { url: string }) => {
      const id = hostContext.userId;
      if (config.url === 'workbenchShell:bootstrap') return bootstrap(config);
      if (config.url === 'plmWorkbench:preResearchAccess') return { data: { data: { allowed: owner } } };
      if (config.url === 'auth:check') return { data: { data: { id, roles } } };
      return { data: { data: { userId: id, roles, ...computeWorkbenchCapabilities(roles) } } };
    });
    hostContext.client = { request };
    const render = async (id: string, role: string) => {
      roles = [role];
      hostContext.userId = id;
      await act(async () => root.render(<RdWorkbenchApp initialNav="projects" />));
    };
    return { slot, bootstrap, request, render, close() { act(() => root.unmount()); shell.remove(); } };
  }

  function responseFor(role: string, viewerKey = 'opaque-viewer') {
    const settings = RD_SHELL_DOMAIN.settings.filter((item) =>
      !('requiredRoles' in item) || item.requiredRoles.some((required) => required === role));
    return { data: { data: { viewerKey, domains: [{ id: 'rd', menus: RD_SHELL_DOMAIN.menus, settings }] } } };
  }

  it('leaves an existing legacy shell menu visible while checking bootstrap and falls back on failure', async () => {
    const host = mountInset();
    const menu = document.createElement('nav');
    menu.className = 'sw-sidebar-nav';
    menu.innerHTML = '<a href="/rd/planning">规划</a>';
    host.slot.after(menu);
    let reject!: (error: Error) => void;
    host.bootstrap.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    try {
      await host.render('7', 'rd_member');
      expect(host.bootstrap).toHaveBeenCalledOnce();
      expect(host.slot.childNodes).toHaveLength(0);
      await act(async () => reject(new Error('unavailable')));
      expect(host.slot.querySelectorAll('[data-nav-group]')).toHaveLength(4);
      expect(host.slot.querySelector('[data-nav-id="insights"]')).not.toBeNull();
      expect(host.slot.querySelector('[data-nav-id="admin"]')).toBeNull();
    } finally {
      host.close();
    }
  });

  it.each(['admin', 'rd_builder', 'rd_member', 'rd_viewer', 'member', 'insights_viewer'])(
    'yields the entire inset slot only after authorized bootstrap (%s)',
    async (role) => {
      const host = mountInset();
      let finish!: (value: unknown) => void;
      host.bootstrap.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
      try {
        await host.render('7', role);
        expect(host.bootstrap).toHaveBeenCalledWith({ url: 'workbenchShell:bootstrap', method: 'GET' });
        expect(host.slot.querySelectorAll('[data-nav-group]')).toHaveLength(4);
        expect(host.slot.querySelector('[data-nav-id="insights"]')).not.toBeNull();
        expect(host.slot.querySelector('.ops-sidebar-foot')).toBeNull();
        await act(async () => finish(responseFor(role)));
        expect(host.slot.childNodes).toHaveLength(0);
        expect(document.querySelector('#sideNav, .ops-sidebar-foot, .ops-logo-mark')).toBeNull();
        expect(host.bootstrap).toHaveBeenCalledOnce();
      } finally {
        host.close();
      }
    },
  );

  it.each(['admin', 'rd_member'])('keeps native navigation for a confirmed owner with role %s', async role => {
    const host = mountInset(true);
    const response = responseFor(role);
    response.data.data.domains[0]!.menus = buildRdShellDomain(true).menus;
    host.bootstrap.mockResolvedValueOnce(response);
    try {
      await host.render('17', role);
      expect(host.request).toHaveBeenCalledWith({ url: 'plmWorkbench:preResearchAccess', method: 'get' });
      expect(host.bootstrap).toHaveBeenCalledOnce();
      expect(host.slot.childNodes).toHaveLength(0);
      expect(document.querySelector('#sideNav')).toBeNull();
    } finally {
      host.close();
    }
  });

  it('keeps authorized fallback on missing settings, missing children, rejected or stale bootstrap', async () => {
    const host = mountInset();
    let finish!: (value: unknown) => void;
    host.bootstrap.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }))
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(responseFor('rd_member'))
      .mockResolvedValueOnce(responseFor('admin', ''))
      .mockResolvedValueOnce({ data: { data: { viewerKey: 'legacy', domains: [{
        ...RD_SHELL_DOMAIN, menus: RD_SHELL_DOMAIN.menus.map(({ key, label, path }) => ({ key, label, path })),
      }] } } })
      .mockResolvedValueOnce(responseFor('admin'));
    try {
      await host.render('7', 'admin');
      await host.render('8', 'rd_member');
      await act(async () => finish(responseFor('admin')));
      expect(host.slot.querySelector('#sideNav')).not.toBeNull();
      expect(host.slot.querySelector('.ops-sidebar-foot')).toBeNull();
      for (const id of ['9', '10', '11']) {
        await host.render(id, 'rd_builder');
        expect(host.slot.querySelector('#sideNav')).not.toBeNull();
        expect(host.slot.querySelector('.ops-sidebar-foot')).toBeNull();
      }
      await host.render('12', 'admin');
      expect(host.slot.childNodes).toHaveLength(0);
      const replacement = host.slot.cloneNode(false) as HTMLElement;
      host.bootstrap.mockResolvedValueOnce(responseFor('rd_member'));
      await act(async () => host.slot.replaceWith(replacement));
      expect(replacement.querySelector('#sideNav')).not.toBeNull();
      expect(replacement.querySelector('.ops-sidebar-foot')).toBeNull();
      expect(host.bootstrap).toHaveBeenCalledTimes(7);
    } finally {
      host.close();
    }
  });

  it('discards bootstrap that completes after unmount', async () => {
    const host = mountInset();
    let finish!: (value: unknown) => void;
    host.bootstrap.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    try {
      await host.render('7', 'admin');
      expect(host.slot.querySelector('#sideNav')).not.toBeNull();
    } finally {
      host.close();
    }
    await act(async () => finish(responseFor('admin')));
    expect(host.slot.childNodes).toHaveLength(0);
  });

  it('follows document theme without an inset slot', async () => {
    const html = document.documentElement;
    const original = html.getAttribute('data-theme');
    const dark = html.classList.contains('dark');
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    try {
      html.removeAttribute('data-theme');
      html.classList.add('dark');
      await act(async () => root.render(<RdWorkbenchApp initialNav="flow" />));
      expect(host.querySelector('.cs-app')?.getAttribute('data-theme')).toBe('dark');
      await act(async () => { html.dataset.theme = 'light'; });
      expect(host.querySelector('.cs-app')?.getAttribute('data-theme')).toBe('light');
      expect(host.querySelector('#topBar .ops-topbar-title')?.textContent).toBe('项目清单');
      expect(host.querySelector('#topBar #projSwitcher')).toBeNull();
    } finally {
      act(() => root.unmount());
      html.classList.toggle('dark', dark);
      if (original === null) html.removeAttribute('data-theme');
      else html.setAttribute('data-theme', original);
      host.remove();
    }
  });

  it('keeps sibling groups independent across deep links, route changes and compact mode', () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const group = (id: string) => host.querySelector<HTMLButtonElement>(`[data-nav-group="${id}"]`)!;
    const openGroups = () => [...host.querySelectorAll<HTMLButtonElement>('[data-nav-group][aria-expanded="true"]')]
      .map((button) => button.dataset.navGroup);
    function render(pathname: string, collapsed = false) {
      const route = readInitialRoute(undefined, { pathname, hash: '' });
      act(() => root.render(<Sidebar activeNav={route.nav} activePlmTab={route.plmTab}
        activeGtmSubTab={route.gtmSubTab} collapsed={collapsed} onSelectNav={vi.fn()}
        onToggleSide={vi.fn()} onBrandHome={vi.fn()} />));
    }
    try {
      render('/rd/plm/ecn');
      expect(openGroups()).toEqual(['biz', 'plan', 'dev', 'eng']);
      act(() => group('dev').click());
      expect(openGroups()).toEqual(['biz', 'plan', 'eng']);
      expect(host.querySelector('[aria-current="page"]')?.getAttribute('data-nav-id')).toBe('plm:ecn');
      act(() => { group('dev').click(); });
      expect(openGroups()).toEqual(['biz', 'plan', 'dev', 'eng']);
      act(() => group('eng').click());
      expect(openGroups()).toEqual(['biz', 'plan', 'dev']);
      render('/rd/plm/ecn', true);
      expect(openGroups()).toEqual([]);
      render('/rd/plm/ecn');
      expect(openGroups()).toEqual(['biz', 'plan', 'dev']);
      render('/rd/plm/parts');
      expect(openGroups()).toEqual(['biz', 'plan', 'dev', 'eng']);
      render('/rd/biz/growth');
      expect(openGroups()).toEqual(['biz', 'plan', 'dev', 'eng']);
      expect(host.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
      expect(host.querySelector('[aria-current="page"]')?.getAttribute('data-nav-id')).toBe('biz-growth');
      act(() => group('dev').click());
      expect(openGroups()).toEqual(['biz', 'plan', 'eng']);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('replaces a planning deep link before loading the RD workspace', async () => {
    const replace = vi.fn();
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    vi.stubGlobal('window', Object.create(window, {
      location: { value: { pathname: '/rd/planning/ptree', hash: '#ptree', replace } },
    }));
    try {
      await act(async () => root.render(<RdWorkbenchApp />));
      expect(replace).toHaveBeenCalledExactlyOnceWith('/planning');
      expect(host.querySelector('[role="status"] a')?.getAttribute('href')).toBe('/planning');
      expect(host.querySelector('.cs-app')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('follows host navigation when the same route component is reused', async () => {
    const previous = window.location.href;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    try {
      for (const [path, nav] of [['/rd/ipd/tasks', 'tasks'], ['/rd/access', 'admin'], ['/rd/ipd/workbox?old=1#workbox', 'projects'], ['/rd/ipd/flow', 'projects'], ['/rd-workbench/flow', 'projects']]) {
        window.history.replaceState(null, '', path);
        await act(async () => root.render(<RdWorkbenchApp />));
        expect(host.querySelector('.cs-app')?.getAttribute('data-nav-view')).toBe(nav);
        if (nav === 'projects') {
          expect(window.location.pathname).toBe('/plm/ipd/projects');
          expect(window.location.search + window.location.hash).toBe('');
          expect(host.querySelector('[data-workbox-mount]')).toBeNull();
          expect(host.querySelector('[aria-current="page"]')?.getAttribute('data-nav-id')).toBe('projects');
        }
        if (nav === 'admin') expect(host.querySelector('[data-testid="access-control-panel"]')).toBeNull();
      }
    } finally {
      act(() => root.unmount());
      host.remove();
      window.history.replaceState(null, '', previous);
    }
  });

  it('keeps a member out of the management panel even when directly routed to access', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    try {
      await act(async () => root.render(<RdWorkbenchApp initialNav="access" />));
      expect(host.querySelector('[data-nav-id="admin"], [data-testid="access-control-panel"]')).toBeNull();
      expect(host.querySelector('main [role="alert"]')?.textContent).toContain('无权限访问');
      expect(host.querySelector('[data-nav-id="overview"]')).not.toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('registers unique, routable menu children and separate workbench settings', () => {
    expect(RD_SHELL_DOMAIN.menus.length).toBeLessThanOrEqual(7);
    for (const menu of RD_SHELL_DOMAIN.menus) {
      const local = NAV_GROUPS.find((group) => group.key === menu.key)!;
      const children = 'children' in menu ? menu.children : [];
      expect(children.length).toBeLessThanOrEqual(30);
      expect(children.map((child) => child.label)).toEqual(local.items.map((item) => item.label));
      children.forEach((child, index) => {
        const route = readInitialRoute(undefined, { pathname: child.path, hash: '' });
        const item = local.items[index]!;
        expect(route.nav).toBe(item.navKey);
        if (item.plmTab) expect(route.plmTab).toBe(item.plmTab);
        if (item.gtmSubTab) expect(route.gtmSubTab).toBe(item.gtmSubTab);
        if (item.insightsSubTab) expect(route.queryParams?.tab).toBe(item.insightsSubTab);
      });
    }
    for (const [canManageAccess, canViewBlueprint, expectedKeys] of [
      [false, false, []],
      [false, true, []],
      [true, true, ['admin']],
    ] as const) {
      const { menus, settings } = rdSettingsNavigation({ canManageAccess, canViewBlueprint });
      expect(menus.map(({ key }) => key)).toEqual(['biz', 'plan', 'dev', 'eng']);
      expect(settings.map(({ key }) => key)).toEqual([...expectedKeys]);
      const entries = [...menus, ...menus.flatMap((menu) => ('children' in menu ? menu.children : [])), ...settings];
      for (const { key, path } of entries) {
        expect(key).toMatch(/^[a-z][a-z0-9-]{0,47}$/);
        expect(path.startsWith('/plm/')).toBe(true);
      }
      expect(new Set(entries.map(({ key }) => key)).size).toBe(entries.length);
      expect(new Set(entries.map(({ path }) => path)).size).toBe(entries.length);
      for (const { key, path, scope } of settings) {
        expect(scope).toBe('workbench');
        for (const loc of [
          { pathname: path, hash: '' },
          { pathname: '/rd-workbench/' + key, hash: '' },
          { pathname: '/rd-workbench', hash: '#' + key },
        ]) expect(readInitialRoute(undefined, loc).nav).toBe(key);
      }
    }
    // Backward compatibility when canViewBlueprint is omitted
    expect(rdSettingsNavigation({ canManageAccess: false }).settings.map(({ key, label }) => [key, label])).toEqual([]);
    expect(rdSettingsNavigation({ canManageAccess: true }).settings.map(({ key, label }) => [key, label])).toEqual([
      ['admin', '产品台配置'],
    ]);
  });

  it('filters governance routes by current capability without losing open groups', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    const select = vi.fn();
    const render = (role: string) => act(async () => root.render(
      <WithWorkbenchRole role={role}>
        <Sidebar activeNav="projects" collapsed={false} onSelectNav={select}
          onToggleSide={vi.fn()} onBrandHome={vi.fn()} />
      </WithWorkbenchRole>,
    ));
    try {
      await render('admin');
      const access = host.querySelector<HTMLButtonElement>('[data-nav-id="admin"]')!;
      act(() => access.click());
      expect(select).toHaveBeenCalledWith('admin');
      expect(host.querySelectorAll('[data-nav-group][aria-expanded="true"]')).toHaveLength(4);
      act(() => host.querySelector<HTMLButtonElement>('[data-nav-group="eng"]')!.click());
      expect(host.querySelectorAll('[data-nav-group][aria-expanded="true"]')).toHaveLength(3);
      act(() => host.querySelector<HTMLButtonElement>('[data-nav-group="eng"]')!.click());
      for (const role of ['pmo', 'rd_member', 'rd_viewer', 'rd_builder', 'member', 'insights_viewer']) {
        await render(role);
        const canManageAccess = role === 'rd_builder';
        const canViewBlueprint = role !== 'member' && role !== 'insights_viewer';
        const links = governanceItems({ canManageAccess, canViewBlueprint, roles: [role] });
        expect(links.map(({ path }) => path)).toEqual(
          canManageAccess || role === 'pmo'
            ? ['/plm/overview', '/plm/admin']
            : canViewBlueprint ? ['/plm/overview'] : [],
        );
        expect([...host.querySelectorAll<HTMLElement>('.ops-sidebar-foot [data-nav-id]')].map((btn) => btn.dataset.navId))
          .toEqual(links.map(({ path }) => readInitialRoute(undefined, { pathname: path, hash: '' }).nav));
        expect(host.querySelectorAll('[data-nav-group][aria-expanded="true"]')).toHaveLength(4);
      }
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('marks the selected group and keeps secondary menu labels free of icons', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<RdWorkbenchApp initialNav="biz-growth" />));
      const group = host.querySelector<HTMLButtonElement>('[data-nav-group="biz"]')!;
      const buttons = [...group.nextElementSibling!.querySelectorAll<HTMLButtonElement>('button')];
      expect(buttons.map((button) => button.textContent)).toEqual(['经营总览', '产品目录', '上市增长']);
      expect(host.querySelectorAll('.rd-nav-sublist svg')).toHaveLength(0);
      expect(host.querySelectorAll('[data-nav-group] svg:not(.rd-nav-chevron)')).toHaveLength(4);
      expect(SCOPED_PLUGIN_OVERRIDES_CSS).toContain('--rd-nav-selection: var(--accent)');
      expect(SCOPED_PLUGIN_OVERRIDES_CSS).toMatch(/:is\(\[aria-current="page"\], \[data-active="true"\]\)\s*\{\s*background: var\(--rd-nav-selection\)/);
      expect(host.querySelector('[aria-current="page"]')?.getAttribute('data-nav-id')).toBe('biz-growth');
      expect(group.getAttribute('aria-expanded')).toBe('true');
      expect(buttons[0].closest('ul')?.hidden).toBe(false);
      await act(async () => group.click());
      expect(group.getAttribute('aria-expanded')).toBe('false');
      expect(buttons[0].closest('ul')?.hidden).toBe(true);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it('replaces the old overview URL in the shell without mounting the standalone iframe', async () => {
    const previous = window.location.href;
    window.history.replaceState({ idx: 7 }, '', '/plm/overview?old=1#projects');
    const shell = document.body.appendChild(document.createElement('div'));
    shell.className = 'sw-shell-root';
    const root = createRoot(shell);
    const changed = vi.fn();
    window.addEventListener('popstate', changed);
    const length = window.history.length;
    try {
      await act(async () => root.render(<RdWorkbenchApp />));
      expect(window.location.pathname + window.location.search + window.location.hash).toBe('/blueprint/plm');
      expect(window.history.state).toEqual({ idx: 7 });
      expect(window.history.length).toBe(length);
      expect(changed).toHaveBeenCalledOnce();
      expect(shell.querySelector('iframe.rd-blueprint-frame')).toBeNull();
    } finally {
      window.removeEventListener('popstate', changed);
      act(() => root.unmount());
      shell.remove();
      window.history.replaceState(null, '', previous);
    }
  });

  it('keeps the full-viewport standalone blueprint iframe, lazy styles and return button', async () => {
    expect(SCOPED_PLUGIN_OVERRIDES_CSS).not.toContain('.rd-blueprint-frame');

    const prevPath = window.location.pathname + window.location.search + window.location.hash;
    window.history.replaceState(null, '', '/rd/overview');
    const shell = document.body.appendChild(document.createElement('div'));
    const root = createRoot(shell.appendChild(document.createElement('div')));
    hostContext.userId = '19';
    hostContext.client = {
      request: vi.fn(async (config: { url: string }) => {
        if (config.url === 'workbenchShell:bootstrap') return responseFor('rd_member');
        if (config.url === 'auth:check') return { data: { data: { id: '19', roles: ['rd_member'] } } };
        if (config.url === 'plmWorkbench:systemOverview') {
          return { data: { data: { html: '<main><h1>系统蓝图</h1></main>' } } };
        }
        if (config.url === 'plmWorkbench:snapshot') {
          return { data: { data: { projects: [], workflows: {}, roadmap: [], today: '2026-01-01' } } };
        }
        if (config.url === 'plmWorkbench:planningBundle') {
          return { data: { data: { lines: [], products: [] } } };
        }
        return { data: { data: { userId: '19', roles: ['rd_member'], ...computeWorkbenchCapabilities(['rd_member']) } } };
      }),
    };
    try {
      await act(async () => root.render(<RdWorkbenchApp />));
      await vi.waitFor(() => {
        expect(shell.querySelector('iframe.rd-blueprint-frame')).not.toBeNull();
      });
      const blueprintStyle = document.getElementById('swb-rd-blueprint-styles')?.textContent ?? '';
      expect(blueprintStyle).toContain('.rd-blueprint-frame');
      expect(blueprintStyle).toContain('min-height: calc(100vh - 140px)');
      expect(blueprintStyle).toContain('border: 0;');
      expect(shell.querySelector('h1')?.textContent).toBe('系统蓝图');
      const backBtn = shell.querySelector<HTMLButtonElement>('button[data-action="blueprint-back"]')!;
      expect(backBtn).not.toBeNull();
      expect(backBtn.textContent?.trim()).toBe('← 返回产品工作台');
      await act(async () => backBtn.click());
      expect(window.location.pathname).toBe('/plm/biz/overview');
    } finally {
      act(() => root.unmount());
      shell.remove();
      window.history.replaceState(null, '', prevPath);
    }
  });

  it('hides duplicate 治理 footer in Sidebar when rendered inside shared shell (inShell or slot) while preserving 技术预研 for authorized owners', async () => {
    const host = document.body.appendChild(document.createElement('div'));
    const slotEl = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    try {
      await act(async () => root.render(
        <WithWorkbenchRole role="admin">
          <Sidebar
            activeNav="plan-pre-research"
            inShell={true}
            collapsed={false}
            preResearchAllowed={true}
            onSelectNav={vi.fn()}
            onToggleSide={vi.fn()}
            onBrandHome={vi.fn()}
          />
        </WithWorkbenchRole>,
      ));
      expect(host.querySelector('.ops-sidebar-foot')).toBeNull();
      expect(host.querySelector('[data-nav-id="plan-pre-research"]')?.textContent).toBe('技术预研');

      await act(async () => root.render(
        <WithWorkbenchRole role="admin">
          <Sidebar
            activeNav="plan-pre-research"
            slot={slotEl}
            collapsed={false}
            preResearchAllowed={true}
            onSelectNav={vi.fn()}
            onToggleSide={vi.fn()}
            onBrandHome={vi.fn()}
          />
        </WithWorkbenchRole>,
      ));
      expect(slotEl.querySelector('.ops-sidebar-foot')).toBeNull();
      expect(slotEl.querySelector('[data-nav-id="plan-pre-research"]')?.textContent).toBe('技术预研');

      await act(async () => root.render(
        <WithWorkbenchRole role="admin">
          <Sidebar
            activeNav="projects"
            slot={slotEl}
            collapsed={false}
            preResearchAllowed={false}
            onSelectNav={vi.fn()}
            onToggleSide={vi.fn()}
            onBrandHome={vi.fn()}
          />
        </WithWorkbenchRole>,
      ));
      expect(slotEl.querySelector('.ops-sidebar-foot')).toBeNull();
      expect(slotEl.querySelector('[data-nav-id="plan-pre-research"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      host.remove();
      slotEl.remove();
    }
  });

  it('resolves /plm/overview even with stale hash and #overview cleanly without white screen', () => {
    expect(readInitialRoute(undefined, { pathname: '/plm/overview', hash: '#projects' })).toMatchObject({
      nav: 'overview',
    });
    expect(readInitialRoute(undefined, { pathname: '/plm/overview', hash: '' })).toMatchObject({
      nav: 'overview',
    });
    expect(readInitialRoute(undefined, { pathname: '/plm/biz/overview', hash: '#overview' })).toMatchObject({
      nav: 'overview',
    });
  });

  it('resolves shorthand /rd/products and /rd/growth defensively and routes BizOverviewView 产品/全部产品 CTAs to /rd/biz/products', async () => {
    expect(readInitialRoute(undefined, { pathname: '/rd/products', hash: '' })).toMatchObject({
      nav: 'biz-products',
    });
    expect(readInitialRoute(undefined, { pathname: '/rd/products/42', hash: '' })).toMatchObject({
      nav: 'biz-products',
      productDetailId: '42',
    });
    expect(
      readInitialRoute(undefined, {
        pathname: '/rd/growth',
        search: '?tab=profitability&productId=42&from=%2Frd%2Fbiz%2Fproducts%2F42',
        hash: '',
      }),
    ).toMatchObject({
      nav: 'biz-growth',
      growthTab: 'profitability',
      queryParams: { tab: 'profitability', productId: '42', from: '/rd/biz/products/42' },
    });

    const prevPath = window.location.pathname + window.location.search + window.location.hash;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    hostContext.userId = '7';
    hostContext.client = {
      request: vi.fn(async (config: { url: string }) => {
        if (config.url === 'auth:check') return { data: { data: { id: '7', roles: ['admin'] } } };
        if (config.url.includes('accessProfileMe')) {
          return { data: { data: { userId: '7', roles: ['admin'], ...computeWorkbenchCapabilities(['admin']) } } };
        }
        if (config.url.includes('bizOverviewSummary')) {
          return {
            data: {
              data: {
                financialsRestricted: false,
                productPortfolio: { governedProductsTotal: 1, formalCount: 1, candidateCount: 0, authoritativeLinesCount: 1, authoritativeModelsCount: 1 },
                deliveryHealth: { activeProjectsTotal: 1, explicitlyLinkedProjects: 1, unlinkedProjects: 0 },
                qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
                dataMode: 'actual',
                lineFinancials: [],
              },
            },
          };
        }
        if (config.url.includes('dataGapRegistryList')) {
          return { data: { data: { items: [], total: 0, summary: { connected: 0, pending_verify: 0, not_connected: 0 }, financialsRestricted: false } } };
        }
        if (config.url.includes('productCatalogList')) {
          return { data: { data: { items: [], total: 0, productLines: [], ontologyAvailable: false, planningAvailable: false, unlinkedProjects: [], financialsRestricted: false } } };
        }
        if (config.url.includes('gtmFirstOrdersList')) {
          return {
            data: {
              data: {
                items: [],
                total: 0,
                funnel_counts: {
                  target_customer: 0,
                  validation_proto: 0,
                  first_three_lighthouse: 0,
                  scale_replication: 0,
                },
                existing_customer_ratio_pct: 0,
                shelf_promotion_groups: [],
              },
            },
          };
        }
        return { data: { data: { items: [], total: 0 } } };
      }),
    };

    try {
      for (const buttonLabel of ['全部产品'] as const) {
        window.history.replaceState(null, '', '/rd/biz/overview');
        await act(async () => root.render(<RdWorkbenchApp />));
        await vi.waitFor(() => {
          expect(host.querySelector('[data-testid="rd-biz-overview-view"]')).not.toBeNull();
          expect(
            [...host.querySelectorAll<HTMLButtonElement>('[data-testid="rd-biz-overview-view"] button')]
              .find((b) => b.textContent?.trim() === buttonLabel),
          ).toBeTruthy();
        });
        const cta = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="rd-biz-overview-view"] button')]
          .find((b) => b.textContent?.trim() === buttonLabel)!;
        await act(async () => cta.click());
        await vi.waitFor(() => {
          expect(window.location.pathname).toBe('/plm/biz/products');
          expect(host.querySelector('#csApp')?.getAttribute('data-nav-view')).toBe('biz-products');
        });
        await act(async () => root.render(<div />));
      }
    } finally {
      act(() => root.unmount());
      host.remove();
      window.history.replaceState(null, '', prevPath);
    }
  });

  it('keeps nav=biz-growth and preserves ?productId=&from= across all 6 Growth tabs without deadlocking on legacy gtm hash', async () => {
    const prevPath = window.location.pathname + window.location.search + window.location.hash;
    window.history.replaceState(
      null,
      '',
      '/rd/biz/growth?tab=performance&productId=42&from=%2Frd%2Fbiz%2Fproducts%2F42',
    );
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    hostContext.userId = '7';
    hostContext.client = {
      request: vi.fn(async (config: { url: string }) => {
        if (config.url === 'auth:check') return { data: { data: { id: '7', roles: ['admin'] } } };
        if (config.url.includes('accessProfileMe')) {
          return { data: { data: { userId: '7', roles: ['admin'], ...computeWorkbenchCapabilities(['admin']) } } };
        }
        if (config.url.includes('gtmSummary')) {
          return {
            data: {
              data: {
                financials_restricted: false,
                launch_plans: { total: 0, active: 0, ready_for_ga: 0, launched: 0, avg_readiness_score: 0, total_blocking_items: 0 },
                value_propositions: { total: 0, verified: 0, appeals_count: 0, ffab_count: 0, battlecard_count: 0 },
                sales_kits: { total: 0, published: 0, in_review: 0, internal_faq_locked_count: 0 },
                first_orders: { total: 0, lighthouse_won: 0, win_loss_reviews: 0, existing_customer_ratio_pct: 0, shelf_promotion_ready_groups: [] },
              },
            },
          };
        }
        if (config.url.includes('growthSummary')) {
          return {
            data: {
              data: {
                financialsRestricted: false,
                launchReadiness: { total: 0, active: 0, ready_for_ga: 0, launched: 0, avg_readiness_score: 0, total_blocking_items: 0 },
                firstOrders: { total: 0, lighthouse_won: 0, win_loss_reviews: 0, existing_customer_ratio_pct: 0, shelf_promotion_ready_groups: [] },
                plrReviews: [],
                attributions: [],
                simulations: [],
                dataGaps: [],
              },
            },
          };
        }
        if (config.url.includes('gtmFirstOrdersList')) {
          return {
            data: {
              data: {
                items: [],
                total: 0,
                funnel_counts: {
                  target_customer: 0,
                  validation_proto: 0,
                  first_three_lighthouse: 0,
                  scale_replication: 0,
                },
                existing_customer_ratio_pct: 0,
                shelf_promotion_groups: [],
              },
            },
          };
        }
        return { data: { data: { items: [], total: 0 } } };
      }),
    };

    try {
      await act(async () => root.render(<RdWorkbenchApp />));
      await act(async () => { await vi.dynamicImportSettled(); });
      await vi.waitFor(() => {
        expect(host.querySelector('[data-gtm-hub-root="true"]')).not.toBeNull();
      });

      const topTabs = [...host.querySelectorAll<HTMLButtonElement>('[data-gtm-hub-root="true"] [role="tab"]')];
      expect(topTabs.map((el) => el.textContent?.trim())).toEqual([
        '产品表现',
        '盈利分析',
        '上市计划',
        '样板与复盘',
      ]);

      const sequence = [
        { key: 'launch', label: '上市计划', selector: '[data-gtm-hub-root="true"] [role="tab"]' },
        { key: 'value-prop', label: '卖点与竞争', selector: '[data-growth-launch-subtabs="true"] button' },
        { key: 'sales-kit', label: '销售工具包', selector: '[data-growth-launch-subtabs="true"] button' },
        { key: 'first-orders', label: '样板与复盘', selector: '[data-gtm-hub-root="true"] [role="tab"]' },
        { key: 'performance', label: '产品表现', selector: '[data-gtm-hub-root="true"] [role="tab"]' },
        { key: 'profitability', label: '盈利分析', selector: '[data-gtm-hub-root="true"] [role="tab"]' },
      ] as const;

      for (const step of sequence) {
        const tabBtn = [...host.querySelectorAll<HTMLButtonElement>(step.selector)]
          .find((el) => el.textContent?.includes(step.label))!;
        expect(tabBtn, `tab ${step.label} should exist`).toBeTruthy();
        await act(async () => {
          tabBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
          tabBtn.click();
        });
        await vi.waitFor(() => {
          expect(host.querySelector('[data-gtm-hub-root="true"]')?.getAttribute('data-growth-active-tab')).toBe(step.key);
        });
        expect(host.querySelector('#csApp')?.getAttribute('data-nav-view')).toBe('biz-growth');
        expect(window.location.pathname).toBe('/plm/biz/growth');
        expect(window.location.hash).toBe('');
        const sp = new URLSearchParams(window.location.search);
        expect(sp.get('tab')).toBe(step.key);
        expect(sp.get('productId')).toBe('42');
        expect(sp.get('from')).toBe('/rd/biz/products/42');
      }
    } finally {
      act(() => root.unmount());
      host.remove();
      window.history.replaceState(null, '', prevPath);
    }
  });
  it('scrolls only the local nav container without invoking native scrollIntoView or scrolling window', () => {
    const nav = document.createElement('nav');
    const target = document.createElement('button');
    nav.append(target);
    document.body.append(nav);
    try {
      nav.scrollTop = 0;
      vi.spyOn(nav, 'getBoundingClientRect').mockReturnValue({
        top: 0,
        bottom: 400,
        left: 0,
        right: 220,
        width: 220,
        height: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
        top: 480,
        bottom: 520,
        left: 0,
        right: 220,
        width: 220,
        height: 40,
        x: 0,
        y: 480,
        toJSON: () => ({}),
      });
      const scrollIntoViewSpy = vi.fn();
      target.scrollIntoView = scrollIntoViewSpy;

      scrollIntoNearestView(target, nav);

      expect(nav.scrollTop).toBe(120);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(window.scrollY).toBe(0);
    } finally {
      nav.remove();
    }
  });
});

describe('研发浮层堆叠', () => {
  it('closes only the upper overlay and restores focus to each opener', async () => {
    const { Overlay } = await import('../src/client/ui/Overlay');
    function Harness() {
      const [drawer, setDrawer] = React.useState(false);
      const [dialog, setDialog] = React.useState(false);
      return <>
        <button id="open-drawer" onClick={() => setDrawer(true)}>打开抽屉</button>
        {drawer && <Overlay aria-label="抽屉" onRequestClose={() => setDrawer(false)} drawer>
          <button id="open-dialog" onClick={() => setDialog(true)}>打开弹窗</button>
          {dialog && <Overlay aria-label="只读弹窗" onRequestClose={() => setDialog(false)} dismissOnBackdrop>
            <button>弹窗操作</button>
          </Overlay>}
        </Overlay>}
      </>;
    }
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Harness />));
      const opener = host.querySelector<HTMLButtonElement>('#open-drawer')!;
      opener.focus();
      await act(async () => opener.click());
      const drawer = host.querySelector<HTMLElement>('[aria-label="抽屉"]')!;
      const openDialog = drawer.querySelector<HTMLButtonElement>('#open-dialog')!;
      expect(document.activeElement).toBe(openDialog);
      await act(async () => openDialog.click());
      const dialog = host.querySelector<HTMLElement>('[aria-label="只读弹窗"]')!;
      expect(Number(dialog.style.getPropertyValue('--rd-overlay-order')))
        .toBeGreaterThan(Number(drawer.style.getPropertyValue('--rd-overlay-order')));
      await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      expect(dialog.isConnected).toBe(false);
      expect(drawer.isConnected).toBe(true);
      expect(document.activeElement).toBe(openDialog);
      await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      expect(drawer.isConnected).toBe(false);
      expect(document.activeElement).toBe(opener);
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });
});
