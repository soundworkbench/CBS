// @vitest-environment jsdom
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchSidebarNav } from '@soundworkbench/workbench-kit';
import InsightsPlugin, { InsightsWorkbenchView, WorkbenchRegistration, type ClientHost } from '../src/client';
import { workbenchDomainSchema, workbenchRoutes } from '../src/shared/workbench-registration';
import type { ApiClient } from '../src/client/api';

vi.mock('@nocobase/client', () => ({ Plugin: class {} }));
vi.mock('../src/client/chart', () => ({ Chart: () => null }));

const routes = workbenchRoutes(WorkbenchRegistration);
const { menus, settings } = WorkbenchRegistration;
const overview = {
  counts: { news7d: 1, news: 2, tenders: 3, companies: 4, products: 5, markets: 6, follows: 7, pendingTriage: 8 },
  news: [], tenders: [], canSync: false, syncBusy: false,
  health: [{ section: 'news', status: 'healthy', lastSuccessfulAt: null }],
};

it('registers seven direct links and reserves both company routes outside the shell menu', () => {
  expect(menus).toHaveLength(7);
  expect(settings?.map(({ key }) => key)).toEqual(['sync', 'access', 'follows']);
  expect(routes.map(({ path }) => path)).toEqual([
    '/insights', '/insights/news', '/insights/digests', '/insights/tenders',
    '/insights/products', '/insights/companies', '/insights/markets', '/insights/exhibitions', '/insights/company-directory',
    '/insights/settings/sync', '/insights/settings/access', '/insights/settings/follows',
  ]);
  expect(menus.every((menu) => !('group' in menu) && !('children' in menu) && Object.isFrozen(menu))).toBe(true);
  expect(menus.map(({ label, icon }) => [label, icon])).toEqual([
    ['概览', 'radar'], ['动态', 'newspaper'], ['日报', 'book'], ['招标', 'gavel'],
    ['产品', 'package'], ['公司', 'building'], ['行业', 'trending'],
  ]);
  expect(menus[5]).toEqual({ key: 'companies', path: '/insights/companies', label: '公司', icon: 'building' });
  const direct = routes.slice(7, 9);
  expect(direct).toEqual([
    { key: 'exhibitions', path: '/insights/exhibitions', label: '公司' },
    { key: 'company-directory', path: '/insights/company-directory', label: '公司' },
  ]);
  for (const entry of direct) {
    expect('icon' in entry).toBe(false);
    expect(Object.isFrozen(entry)).toBe(true);
  }
  const valid = (changes: object) => workbenchDomainSchema.safeParse({ ...WorkbenchRegistration, ...changes }).success;
  const setting = settings![0];
  for (const entry of [...direct, ...menus, settings![1]]) {
    expect(valid({ settings: [setting, { ...settings![2], key: entry.key }, settings![1]] })).toBe(false);
    expect(valid({ settings: [setting, { ...settings![2], path: entry.path }, settings![1]] })).toBe(false);
  }
  const child = { key: 'detail', path: '/insights/detail', label: '详情' };
  expect(valid({ menus: [{ ...menus[0], children: [child] }] })).toBe(true);
  expect(valid({ menus: [{ ...menus[0], children: [child, child] }] })).toBe(false);
  expect(valid({ menus: [{ ...menus[0], icon: 'unknown-icon' }] })).toBe(false);
  expect(valid({ menus: [{ ...menus[0], children: [{ ...child, icon: 'calendar' }] }] })).toBe(false);
  expect(valid({ menus: [{ ...menus[0], children: [{ ...child, path: '/other' }] }] })).toBe(false);
  expect(valid({ settings: [{ ...setting, path: '/insights-other/sync' }] })).toBe(false);
  expect(valid({ settings: [{ ...setting, scope: 'system', requiredRoles: ['admin'] }] })).toBe(true);
  const many = Array.from({ length: 21 }, (_, i) => ({ ...setting, key: 'test-' + i, path: '/insights/test-' + i }));
  expect(valid({ settings: many.slice(1) })).toBe(true);
  expect(valid({ settings: many })).toBe(false);
});

describe('Insights in the shared shell', () => {
  let element: HTMLDivElement;
  let root: Root;
  let plugin: InsightsPlugin;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    element = document.body.appendChild(document.createElement('div'));
    element.className = 'sw-shell-root';
    root = createRoot(element);
    plugin = new InsightsPlugin();
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await plugin.afterDisable();
    delete window.__SW_WORKBENCH_SHELL__;
    element.remove();
    vi.unstubAllGlobals();
  });

  it('prefetches through the registry even when Insights loads first and paints each route before refresh', async () => {
    const request = vi.fn<ApiClient['request']>(async ({ url }) => ({
      data: { data: url.endsWith(':overview') ? overview : url.endsWith(':listDigests')
        ? { issues: [], edition: null }
        : { items: [], page: 1, pageSize: 15, total: 0, productFacets: { specs: [] } } },
    }));
    const state = { location: { pathname: '/insights', search: '' } };
    const router = { state, subscribe: () => () => {}, navigate: vi.fn() };
    const components = new Map<string, React.ComponentType>();
    plugin.app = {
      apiClient: { request }, addComponents: vi.fn(),
      router: { router, add: (_, route) => { components.set(route.path, route.Component); } },
    };
    await plugin.load();
    const registry = window.__SW_WORKBENCH_SHELL__!;
    const prefetch = registry.getSnapshot()[0].prefetch!;
    expect(prefetch).toBeTypeOf('function');
    await prefetch('/insights');
    expect(request).not.toHaveBeenCalled();
    const permissions = menus.map(menu => menu.path);
    const viewer = {
      viewerKey: 'session', permissions, signal: new AbortController().signal, isCurrent: () => true,
      bootstrap: { viewerKey: 'session', domains: [{ id: 'insights' }] },
    };
    Object.assign(registry, { viewerV1: { getSnapshot: () => viewer, subscribe: () => () => {} } });
    const paths = [...permissions, '/insights/exhibitions'];
    await Promise.all(paths.flatMap(path => [prefetch(path), prefetch(path)]));
    // Overview and news share a digest preview, and markets has two reports.
    expect(request).toHaveBeenCalledTimes(10);
    expect(request.mock.calls.every(([options]) => options.skipNotify && options.signal === viewer.signal)).toBe(true);
    request.mockRejectedValue(new Error('transient'));
    for (const path of paths) {
      state.location.pathname = path;
      const Page = components.get(path)!;
      const frames: boolean[] = [];
      const record = () => {
        const content = path === '/insights'
          ? element.querySelector('.sw-stat-grid')
          : element.textContent?.includes('暂无匹配记录') || element.textContent?.includes('没有匹配的记录');
        frames.push(Boolean(content) && !element.querySelector('[aria-busy="true"], [role=alert]'));
      };
      await act(async () => root.render(<React.Profiler key={path} id={path} onRender={record}><Page /></React.Profiler>));
      expect(frames[0], path).toBe(true);
      expect(frames.every(Boolean), path).toBe(true);
    }
    expect(request).toHaveBeenCalledTimes(20);
  });

  async function openRoute(path: string, search = '', canSync = false) {
    const registered = new Map<string, React.ComponentType>();
    const listeners = new Set<() => void>();
    const state = { location: { pathname: path, search, hash: '' } };
    const setLocation = (pathname: string, search = '', hash = '') => {
      state.location = { pathname, search, hash };
      for (const listener of listeners) listener();
    };
    const request = vi.fn<ApiClient['request']>(async ({ url }) => {
      const responses: Record<string, unknown> = {
        overview: { ...overview, canSync },
        listFollows: { items: [], recommendations: [{ target_type: 'keyword', target_key: '声学', label: '声学' }] },
        syncNow: { results: [{ section: 'news' }] },
        listDigests: { issues: [], edition: null },
        listNews: { items: [], total: 0, page: 1, pageSize: 15 },
      };
      return { data: { data: responses[url.split(':')[1]] } };
    });
    const router = {
      state, navigate: vi.fn((target: string, _options?: { replace?: boolean }) => {
        const url = new URL(target, window.location.origin);
        setLocation(url.pathname, url.search, url.hash);
      }),
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
    };
    const host: ClientHost = {
      apiClient: { request }, addComponents: vi.fn(),
      router: { router, add: (_key, route) => { registered.set(route.path, route.Component); } },
    };
    plugin.app = host;
    await plugin.load();
    const Component = registered.get(path)!;
    function Shell() {
      const location = React.useSyncExternalStore(router.subscribe, () => state.location);
      return <>
        <WorkbenchSidebarNav items={menus} location={location.pathname + location.search} label="洞察" />
        <Component />
      </>;
    }
    await act(async () => root.render(<Shell />));
    return { request, setLocation, router };
  }

  it.each(routes)('renders one page header and leaves shell navigation alone at $path', async ({ path, label }) => {
    const slot = document.createElement('div');
    slot.id = 'sw-inset-sidebar-slot';
    element.before(slot);
    try {
      await openRoute(path);
      expect(slot.childElementCount).toBe(0);
      expect(element.querySelectorAll('h1')).toHaveLength(1);
      expect(element.querySelector('.sw-page-shell > .sw-page-header h1')?.textContent).toBe(label);
      expect(element.querySelector('.cry-ins-preview, .cry-ins-sidebar, .sw-topbar, .sw-search-trigger, .sw-breadcrumb, [role=banner], dialog')).toBeNull();
      if (path !== '/insights' && !path.includes('/settings/')) {
        const toolbar = element.querySelector('[data-slot="table-toolbar"], .sw-cv-toolbar');
        expect(toolbar?.querySelector('input[type="search"]')).toBeTruthy();
        expect(
          toolbar?.querySelector('.sw-table-actions button, .sw-cv-controls button, .sw-cv-controls .sw-cv-count, .sw-cv-views')
          ?? element.querySelector('[data-slot="saved-views-bar"], .sw-rc-views'),
        ).toBeTruthy();
      }
      if (!path.includes('/settings/')) {
        expect(element.querySelector('a[href*="/settings/"], a[href*="manage=1"]')).toBeNull();
        expect(element.textContent).not.toContain('立即同步');
      }
    } finally {
      slot.remove();
    }
  });

  it('switches both company tabs with one active sidebar link and follows history', async () => {
    const { router, setLocation, request } = await openRoute('/insights/companies', '?sourceId=demo-1');
    const nav = element.querySelector('.sw-sidebar-nav')!;
    expect([...nav.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(menus.map(menu => menu.path));
    expect(nav.querySelector('button[aria-expanded], .sw-nav-children')).toBeNull();
    expect(element.querySelector('a[href="/insights/company-directory"]')).toBeNull();
    expect(nav.querySelector('a[href="/insights/exhibitions"]')).toBeNull();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/insights/companies');
    const tabs = element.querySelectorAll('header [role="tablist"][aria-label="公司与展会"]');
    expect(tabs).toHaveLength(1);
    const buttons = [...tabs[0].querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(buttons.map(button => button.textContent)).toEqual(['对标企业', '展会']);
    expect(buttons[0].getAttribute('aria-selected')).toBe('true');
    await act(async () => buttons[1].click());
    expect(router.state.location).toMatchObject({ pathname: '/insights/exhibitions', search: '' });
    expect(buttons[1].getAttribute('aria-selected')).toBe('true');
    expect(element.querySelector('[aria-label="展会日历"]')).toBeTruthy();
    expect(request.mock.lastCall?.[0].params).toMatchObject({ collection: 'ins_exhibitions', report: 'exhibition_calendar' });
    expect(nav.querySelector('a[data-active="true"][aria-current]')?.getAttribute('href')).toBe('/insights/companies');
    await act(async () => buttons[0].click());
    expect(router.state.location.pathname).toBe('/insights/companies');
    expect(nav.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/insights/companies');
    expect(element.querySelector('[aria-label="对标企业列表"]')).toBeTruthy();
    await act(async () => setLocation('/insights/exhibitions'));
    expect(buttons[1].getAttribute('aria-selected')).toBe('true');
    await act(async () => setLocation('/insights/news'));
    expect(nav.querySelectorAll('[data-active="true"]')).toHaveLength(1);
    expect(nav.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/insights/news');
  });

  it('replaces the old directory URL and retains the deep link on navigation', async () => {
    const { router, setLocation, request } = await openRoute('/insights/company-directory');
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith('/insights/companies', { replace: true });
    await act(async () => setLocation('/insights/company-directory/', '?sourceId=demo-1', '#detail'));
    expect(router.navigate).toHaveBeenLastCalledWith('/insights/companies?sourceId=demo-1#detail', { replace: true });
    expect(request.mock.lastCall?.[0].params).toMatchObject({ collection: 'ins_companies', sourceId: 'demo-1' });
    expect(element.querySelector('header [aria-selected=true]')?.textContent).toBe('对标企业');
  });

  it('loads the exhibition calendar directly without redirecting or reading the company list', async () => {
    const { router, request } = await openRoute('/insights/exhibitions');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(element.querySelector('header [aria-selected=true]')?.textContent).toBe('展会');
    expect(element.querySelector('[aria-label="展会日历"]')).toBeTruthy();
    expect(request.mock.calls.map(([options]) => options.params)).toEqual([
      { collection: 'ins_exhibitions', report: 'exhibition_calendar' },
    ]);
  });

  it('keeps native ledger links in the compact outline button group on overview only', async () => {
    const { setLocation } = await openRoute('/insights');
    const actions = 'header nav[aria-label="我的台账"]';
    const links = element.querySelectorAll(actions + ' a[data-slot="button"][data-variant="outline"][data-size="sm"]');
    expect([...links].map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['我的关注', '/insights/news?tab=following'],
      ['我的研判', '/insights?ledger=triage'],
      ['我的本体转化', '/insights?ledger=conversions'],
    ]);
    await act(async () => setLocation('/insights/companies'));
    expect(element.querySelector(actions)).toBeNull();
    expect(element.querySelector('[aria-label="对标企业列表"]')).not.toBeNull();
  });

  it('offers plain links only for an unhosted preview', async () => {
    element.className = '';
    await act(async () => root.render(<InsightsWorkbenchView />));
    expect([...element.querySelectorAll('.cry-ins-preview a')].map((link) => link.getAttribute('href')))
      .toEqual([...menus, ...settings!].map(({ path }) => path));
  });

  it('keeps overview metrics and old exhibition links, including history and tab keyboard navigation', async () => {
    const { setLocation } = await openRoute('/insights');
    expect(element.querySelectorAll('.sw-stat-grid .sw-stat-card .sw-stat-value')).toHaveLength(4);
    expect(element.querySelectorAll('.sw-stat-grid button.sw-stat-card[data-interactive="true"]')).toHaveLength(4);
    await act(async () => setLocation('/insights/companies', '?tab=exhibitions'));
    expect(element.querySelector('h1')?.textContent).toBe('公司');
    const tabs = element.querySelector('[role=tablist][data-slot=tabs-list]')!;
    const current = () => tabs.querySelector('[data-slot=tabs-trigger][aria-selected=true]')!;
    expect(current().textContent).toBe('展会');
    await act(async () => {
      current().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      // Radix roving focus moves to the destination on the next task.
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(current().textContent).toBe('对标企业');
    expect(document.activeElement).toBe(current());
    expect(element.querySelector('h1')?.textContent).toBe('公司');
    await act(async () => setLocation('/insights/news/', '?tab=following&manage=1'));
    expect(element.querySelector('dialog')).toBeNull();
    expect(element.querySelector('[data-slot="saved-views-bar"] button[aria-pressed="true"]')?.textContent).toBe('关注');
  });

  it.each([false, true])('keeps health readable while gating sync writes on canSync=%s', async (canSync) => {
    const { request } = await openRoute('/insights/settings/sync', '', canSync);
    expect(element.querySelector('.sw-table-toolbar h2')?.textContent).toBe('同步健康度 · 1 / 1 个栏目正常');
    expect(element.querySelector('.sw-data-table .sw-table-frame tbody')?.textContent).toContain('正常');
    const submit = element.querySelector<HTMLButtonElement>('.sw-form-actions [type=submit]');
    expect(Boolean(submit)).toBe(canSync);
    if (submit) {
      await act(async () => { element.querySelector<HTMLInputElement>('.sw-checkbox')!.click(); });
      await act(async () => { submit.click(); });
      expect(request).toHaveBeenCalledWith(expect.objectContaining({
        url: 'insightsWorkbench:syncNow', method: 'post', data: { forceFullResync: true },
      }));
    } else {
      expect(request.mock.calls.every(([options]) => options.method === 'get')).toBe(true);
    }
  });

  it('shows read-only integration documentation and posts selected follow preferences only on demand', async () => {
    const { request, setLocation } = await openRoute('/insights/settings/access');
    expect(element.querySelectorAll('.cry-ins-access li code')).toHaveLength(8);
    expect(request).not.toHaveBeenCalled();
    await act(async () => setLocation('/insights/settings/follows'));
    await act(async () => { element.querySelector<HTMLInputElement>('.sw-checkbox')!.click(); });
    await act(async () => { element.querySelector<HTMLButtonElement>('section.sw-form-card button[data-variant=default]')!.click(); });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'insightsWorkbench:batchFollow', method: 'post',
      data: { add: [{ target_type: 'keyword', target_key: '声学', label: '声学' }] },
    }));
  });
});
