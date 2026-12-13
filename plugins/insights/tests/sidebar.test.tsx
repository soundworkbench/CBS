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

it('validates the entire shell navigation namespace, including nested entries and settings', () => {
  expect(menus).toHaveLength(7);
  expect(settings?.map(({ key }) => key)).toEqual(['sync', 'access', 'follows']);
  expect(routes.map(({ path }) => path)).toEqual([
    '/insights', '/insights/news', '/insights/digests', '/insights/tenders',
    '/insights/products', '/insights/company-directory', '/insights/companies', '/insights/exhibitions', '/insights/markets',
    '/insights/settings/sync', '/insights/settings/access', '/insights/settings/follows',
  ]);
  expect(menus.every((menu) => !('group' in menu))).toBe(true);
  expect(menus.map(({ label, icon }) => [label, icon])).toEqual([
    ['概览', 'radar'], ['动态', 'newspaper'], ['日报', 'book'], ['招标', 'gavel'],
    ['产品', 'package'], ['公司', 'building'], ['行业', 'trending'],
  ]);
  const children = menus.find(({ key }) => key === 'company-directory')!.children!;
  expect(children).toEqual([
    { key: 'companies', path: '/insights/companies', label: '对标企业' },
    { key: 'exhibitions', path: '/insights/exhibitions', label: '展会' },
  ]);
  for (const child of children) {
    expect('icon' in child).toBe(false);
    expect(Object.isFrozen(child)).toBe(true);
  }
  const valid = (changes: object) => workbenchDomainSchema.safeParse({ ...WorkbenchRegistration, ...changes }).success;
  const setting = settings![0];
  for (const entry of [...children, menus[0], settings![1]]) {
    expect(valid({ settings: [setting, { ...settings![2], key: entry.key }, settings![1]] })).toBe(false);
    expect(valid({ settings: [setting, { ...settings![2], path: entry.path }, settings![1]] })).toBe(false);
  }
  const child = children[0];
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

  async function openRoute(path: string, search = '', canSync = false) {
    const registered = new Map<string, React.ComponentType>();
    const listeners = new Set<() => void>();
    const state = { location: { pathname: path, search } };
    const setLocation = (pathname: string, search = '') => {
      state.location = { pathname, search };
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
      state, navigate: (pathname: string) => setLocation(pathname),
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
    await act(async () => root.render(<Component />));
    return { request, setLocation };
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
        const toolbar = element.querySelector('[data-slot="table-toolbar"]');
        expect(toolbar?.querySelector('input[type="search"]')).toBeTruthy();
        expect(toolbar?.querySelector('.sw-table-actions button')).toBeTruthy();
      }
      if (!path.includes('/settings/')) {
        expect(element.querySelector('a[href*="/settings/"], a[href*="manage=1"]')).toBeNull();
        expect(element.textContent).not.toContain('立即同步');
      }
    } finally {
      slot.remove();
    }
  });

  it('expands the company directory for either child and reopens it on a route change', async () => {
    const render = (location: string) => act(async () => {
      root.render(<WorkbenchSidebarNav items={menus} location={location} label="洞察" />);
    });
    await render('/insights/companies?sourceId=demo-1');
    const toggle = element.querySelector<HTMLButtonElement>('button[title="公司"]')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(element.querySelector('a[href="/insights/company-directory"]')).toBeNull();
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/insights/companies');
    expect([...element.querySelectorAll('.sw-nav-children a')].map(link => link.textContent)).toEqual(['对标企业', '展会']);
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await render('/insights/exhibitions');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(element.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/insights/exhibitions');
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
      .toEqual(routes.map(({ path }) => path));
  });

  it('keeps overview metrics and old exhibition links, including history and tab keyboard navigation', async () => {
    const { setLocation } = await openRoute('/insights');
    expect(element.querySelectorAll('.sw-stat-grid .sw-stat-card .sw-stat-value')).toHaveLength(8);
    await act(async () => setLocation('/insights/companies', '?tab=exhibitions'));
    expect(element.querySelector('h1')?.textContent).toBe('展会');
    const tabs = element.querySelector('[role=tablist][data-slot=tabs-list]')!;
    const current = () => tabs.querySelector('[data-slot=tabs-trigger][aria-selected=true]')!;
    expect(current().textContent).toBe('展会日历');
    await act(async () => {
      current().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      // Radix roving focus moves to the destination on the next task.
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(current().textContent).toBe('公司库');
    expect(document.activeElement).toBe(current());
    expect(element.querySelector('h1')?.textContent).toBe('对标企业');
    await act(async () => setLocation('/insights/news/', '?tab=following&manage=1'));
    expect(element.querySelector('dialog')).toBeNull();
    expect(element.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe('关注');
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
