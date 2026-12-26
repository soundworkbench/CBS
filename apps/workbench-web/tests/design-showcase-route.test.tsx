import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { BrowserRouter, MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { WorkbenchAppShell } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { preloadView } from '../src/view-loaders';
import DesignShowcaseRoute from '../src/views/DesignShowcaseRoute';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: '总览',
  displayTitle: '业务总览',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: '首页', path: '/hub' }],
};

const platformDomain: WorkbenchDomain = {
  id: 'platform',
  shortName: '底座',
  displayTitle: '底座工作台',
  group: 'enabling',
  basePath: '/platform',
  menus: [{ key: 'overview', label: '底座总览', path: '/platform' }],
};

const designDomain: WorkbenchDomain = {
  id: 'design',
  shortName: '设计',
  displayTitle: '设计工作台',
  group: 'enabling',
  layoutMode: 'inset',
  basePath: '/design',
  legacyPaths: ['/platform/design-system', '/platform/components'],
  menus: [
    { key: 'foundation', label: '基础控件', path: '/design?page=foundation' },
    { key: 'collection', label: '数据视图', path: '/design?page=collection' },
    { key: 'record', label: '页面样板', path: '/design?page=record' },
    { key: 'feed', label: '信息流', path: '/design?page=feed' },
    { key: 'metrics', label: '指标与对比', path: '/design?page=metrics' },
    { key: 'standards', label: '规范与能力', path: '/design?page=standards' },
  ],
};

function makeSession(
  domains: WorkbenchDomain[],
  options?: { viewerKey?: string; roles?: string[] },
): ShellBootstrap {
  return {
    viewerKey: options?.viewerKey ?? 'design-member',
    roles: options?.roles ?? ['member'],
    domains,
    defaultLandingPath: domains[0]?.basePath ?? '/hub',
    roleLandingPath: domains[0]?.basePath ?? '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'light' },
    pending: { count: 0, items: [] },
  };
}

function stubFetch(options: { authenticated?: boolean; session?: ShellBootstrap }) {
  const { authenticated = true, session = makeSession([hubDomain, designDomain]) } = options;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('auth:check')) {
        return authenticated
          ? Response.json({ data: { id: session.viewerKey ?? 'design-member' } })
          : new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
      }
      if (url.includes('workbenchShell:bootstrap')) {
        return Response.json({ data: session });
      }
      return Response.json({ data: { count: 0, items: [] } });
    }),
  );
}

beforeAll(async () => {
  await Promise.all([preloadView('design'), preloadView('components')]);
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SHOWCASE_NAV_NAME = /^(?:设计系统|设计组件)$/;
const DUPLICATE_PRIMARY_GROUP_LABELS = ['基础与规范', '浏览与分析', '操作与详情'] as const;
const TEMPLATE_TAB_LABELS = ['记录详情', '分栏分诊', '明细录入', '关系与蓝图'] as const;

function expectNoLegacyShowcaseChrome(container: HTMLElement) {
  const scope = within(container);
  expect(scope.queryByRole('navigation', { name: SHOWCASE_NAV_NAME })).toBeNull();
  expect(scope.queryByRole('tablist', { name: '组件分类' })).toBeNull();
  for (const label of DUPLICATE_PRIMARY_GROUP_LABELS) {
    expect(scope.queryByRole('tab', { name: label })).toBeNull();
    expect(scope.queryByText(label)).toBeNull();
  }
  expect(scope.queryByText(/CBS 全司统一设计系统/)).toBeNull();
  expect(scope.queryByRole('heading', { level: 1, name: '设计系统' })).toBeNull();
}

describe('DesignShowcaseRoute and /design routing', () => {
  it('renders embedded minimalist header without duplicate top navigation when DesignShowcaseRoute mounts without a Router', () => {
    const { getByRole, queryByRole, container } = render(<DesignShowcaseRoute />);

    expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    expect(container.querySelector('[data-embedded="true"]')).toBeTruthy();
    expectNoLegacyShowcaseChrome(container);
    expect(getByRole('heading', { level: 1, name: '基础控件' })).toBeTruthy();
    expect(queryByRole('tablist', { name: '页面样板' })).toBeNull();
  });

  it('preloads DesignShowcaseRoute via both preloadView("design") and preloadView("components")', async () => {
    const [designMod, componentsMod] = await Promise.all([
      preloadView('design'),
      preloadView('components'),
    ]);
    expect(designMod?.default).toBe(DesignShowcaseRoute);
    expect(componentsMod?.default).toBe(DesignShowcaseRoute);
  });

  it('declares /design and keeps /platform/design-system and /platform/components before /platform/* in App.tsx', () => {
    const appSource = readFileSync(path.join(appRoot, 'src/App.tsx'), 'utf8');
    const designIndex = appSource.indexOf('<Route path="/design"');
    const designWildcardIndex = appSource.indexOf('<Route path="/design/*"');
    const designSystemIndex = appSource.indexOf('<Route path="/platform/design-system"');
    const designSystemWildcardIndex = appSource.indexOf('<Route path="/platform/design-system/*"');
    const legacyIndex = appSource.indexOf('<Route path="/platform/components"');
    const legacyWildcardIndex = appSource.indexOf('<Route path="/platform/components/*"');
    const wildcardIndex = appSource.indexOf('<Route path="/platform/*"');

    expect(designIndex).toBeGreaterThan(-1);
    expect(designWildcardIndex).toBeGreaterThan(-1);
    expect(designSystemIndex).toBeGreaterThan(-1);
    expect(designSystemWildcardIndex).toBeGreaterThan(-1);
    expect(legacyIndex).toBeGreaterThan(-1);
    expect(legacyWildcardIndex).toBeGreaterThan(-1);
    expect(wildcardIndex).toBeGreaterThan(-1);
    expect(designSystemIndex).toBeLessThan(wildcardIndex);
    expect(designSystemWildcardIndex).toBeLessThan(wildcardIndex);
    expect(legacyIndex).toBeLessThan(wildcardIndex);
    expect(legacyWildcardIndex).toBeLessThan(wildcardIndex);
  });

  it.each([
    {
      label: 'member with design domain',
      session: makeSession([hubDomain, designDomain]),
      entryPath: '/design',
    },
    {
      label: 'member with design domain on /design?page=record',
      session: makeSession([hubDomain, designDomain]),
      entryPath: '/design?page=record',
    },
    {
      label: 'design_system_viewer with only [designDomain] on /design',
      session: makeSession([designDomain], {
        viewerKey: 'design-viewer',
        roles: ['design_system_viewer'],
      }),
      entryPath: '/design',
    },
    {
      label: 'design_system_viewer with only [designDomain] on /design?page=record',
      session: makeSession([designDomain], {
        viewerKey: 'design-viewer',
        roles: ['design_system_viewer'],
      }),
      entryPath: '/design?page=record',
    },
  ])(
    'mounts DesignShowcaseRoute inside WorkbenchShell for $label without mounting platform',
    async ({ session, entryPath }) => {
      stubFetch({ session });
      const client = new APIClient({ onUnauthorized: vi.fn() });
      window.history.replaceState(null, '', entryPath);

      const { findByRole, queryByRole, container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <BrowserRouter>
              <WorkbenchAppShell />
            </BrowserRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      const expectedHeading = entryPath.includes('page=record') ? '页面样板' : '基础控件';
      expect(await findByRole('heading', { level: 1, name: expectedHeading })).toBeTruthy();
      expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
      expect(container.querySelector('[data-embedded="true"]')).toBeTruthy();
      expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
      expectNoLegacyShowcaseChrome(container);

      if (entryPath.includes('page=record')) {
        const templateTabs = within(await findByRole('tablist', { name: '页面样板' }));
        expect(templateTabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
          ...TEMPLATE_TAB_LABELS,
        ]);
        expect(templateTabs.getByRole('tab', { name: '记录详情', selected: true })).toBeTruthy();
      } else {
        expect(queryByRole('tablist', { name: '页面样板' })).toBeNull();
      }
    },
  );

  it('syncs embedded section heading and sub-tabs when navigating across all design sidebar menus', async () => {
    stubFetch({ session: makeSession([hubDomain, designDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });
    window.history.replaceState(null, '', '/design?page=record');

    const { findByRole, queryByRole, container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <BrowserRouter>
            <WorkbenchAppShell />
          </BrowserRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    expect(await findByRole('heading', { level: 1, name: '页面样板' })).toBeTruthy();
    expectNoLegacyShowcaseChrome(container);

    const sections = [
      { path: '/design?page=foundation', heading: '基础控件', hasTemplateTabs: false },
      { path: '/design?page=collection', heading: '数据视图', hasTemplateTabs: false },
      { path: '/design?page=record', heading: '页面样板', hasTemplateTabs: true },
      { path: '/design?page=feed', heading: '信息流', hasTemplateTabs: false },
      { path: '/design?page=metrics', heading: '指标与对比', hasTemplateTabs: false },
      { path: '/design?page=standards', heading: '规范与能力', hasTemplateTabs: false },
    ] as const;

    for (const section of sections) {
      const sidebarLink = container.querySelector(`a[href="${section.path}"]`);
      expect(sidebarLink).toBeTruthy();
      fireEvent.click(sidebarLink!);

      await waitFor(() => {
        expect(window.location.pathname + window.location.search).toBe(section.path);
      });
      expect(await findByRole('heading', { level: 1, name: section.heading })).toBeTruthy();
      expectNoLegacyShowcaseChrome(container);
      if (section.hasTemplateTabs) {
        const templateTabs = within(await findByRole('tablist', { name: '页面样板' }));
        expect(templateTabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
          ...TEMPLATE_TAB_LABELS,
        ]);
        expect(templateTabs.getByRole('tab', { name: '记录详情', selected: true })).toBeTruthy();
      } else {
        expect(queryByRole('tablist', { name: '页面样板' })).toBeNull();
      }
      expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
    }
  });

  it.each([
    '/platform/design-system?page=gantt&ref=bookmark#top',
    '/platform/components?page=gantt&ref=bookmark#top',
  ])(
    'redirects %s to /design while preserving query params and hash',
    async (legacyPath) => {
      stubFetch({ session: makeSession([hubDomain, designDomain]) });
      const client = new APIClient({ onUnauthorized: vi.fn() });
      window.history.replaceState(null, '', legacyPath);

      const { findByRole, queryByRole, container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <BrowserRouter>
              <WorkbenchAppShell />
            </BrowserRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      expect(await findByRole('heading', { level: 1, name: '数据视图' })).toBeTruthy();
      await waitFor(() => {
        expect(window.location.pathname).toBe('/design');
      });
      expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
      expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
      expectNoLegacyShowcaseChrome(container);
      expect(queryByRole('tablist', { name: '页面样板' })).toBeNull();

      const params = new URLSearchParams(window.location.search);
      expect(params.get('page')).toBe('collection');
      expect(params.get('view')).toBe('gantt');
      expect(params.get('ref')).toBe('bookmark');
      expect(window.location.hash).toBe('#top');
    },
  );

  it('keeps the shell mounted while switching template tabs and using browser back button', async () => {
    stubFetch({ session: makeSession([hubDomain, designDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });
    window.history.replaceState(null, '', '/design?page=record');

    const { findByRole, container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <BrowserRouter>
            <WorkbenchAppShell />
          </BrowserRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    expect(await findByRole('heading', { level: 1, name: '页面样板' })).toBeTruthy();
    const view = container.querySelector('[data-sw-view="components"]');
    expectNoLegacyShowcaseChrome(container);

    const templateTabs = within(await findByRole('tablist', { name: '页面样板' }));
    expect(templateTabs.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      ...TEMPLATE_TAB_LABELS,
    ]);
    expect(templateTabs.getByRole('tab', { name: '记录详情', selected: true })).toBeTruthy();

    for (const [label, page] of [
      ['分栏分诊', 'triage'],
      ['明细录入', 'lines'],
      ['关系与蓝图', 'relations'],
    ] as const) {
      fireEvent.click(templateTabs.getByRole('tab', { name: label }));
      await waitFor(() => {
        expect(window.location.pathname + window.location.search).toBe(`/design?page=${page}`);
        expect(templateTabs.getByRole('tab', { name: label, selected: true })).toBeTruthy();
      });
    }

    window.history.back();
    await waitFor(() => {
      expect(window.location.pathname + window.location.search).toBe('/design?page=lines');
      expect(templateTabs.getByRole('tab', { name: '明细录入', selected: true })).toBeTruthy();
    });
    expect(container.querySelector('[data-sw-view="components"]')).toBe(view);
  });

  it.each(['/design', '/platform/design-system', '/platform/components'])(
    'blocks %s via WorkbenchShell when the viewer lacks design domain access',
    async (entryPath) => {
      stubFetch({ session: makeSession([hubDomain, platformDomain]) });
      const client = new APIClient({ onUnauthorized: vi.fn() });

      const { container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={[entryPath]}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(() => {
        expect(container.querySelector('.sw-access-denied')).toBeTruthy();
      });
      expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
    },
  );

  it.each(['/design', '/platform/design-system', '/platform/components'])(
    'redirects unauthenticated visitors on %s to /signin without mounting showcase',
    async (entryPath) => {
      stubFetch({ authenticated: false });
      const onUnauthorized = vi.fn();
      const client = new APIClient({ onUnauthorized });

      const { container } = render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={[entryPath]}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(() => {
        expect(onUnauthorized).toHaveBeenCalled();
      });
      expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
    },
  );
});
