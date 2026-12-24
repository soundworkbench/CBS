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
  menus: [
    { key: 'overview', label: '底座总览', path: '/platform' },
    { key: 'design-system', label: '设计系统', path: '/platform/design-system' },
  ],
};

function makeSession(domains: WorkbenchDomain[]): ShellBootstrap {
  return {
    viewerKey: 'platform-member',
    roles: ['member'],
    domains,
    defaultLandingPath: domains[0]?.basePath ?? '/hub',
    roleLandingPath: domains[0]?.basePath ?? '/hub',
    preferences: { favorites: [], defaultHome: null, theme: 'light' },
    pending: { count: 0, items: [] },
  };
}

function stubFetch(options: { authenticated?: boolean; session?: ShellBootstrap }) {
  const { authenticated = true, session = makeSession([hubDomain, platformDomain]) } = options;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('auth:check')) {
        return authenticated
          ? Response.json({ data: { id: 'platform-member' } })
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
  await preloadView('components');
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

const LEGACY_GROUP_LABELS = [
  '基础与规范',
  '浏览视图',
  '计划与分析',
  '处理与录入',
  '关系与详情',
] as const;

const LEGACY_COMPONENT_LABELS = [
  '基础控件', '交互规范', '共享能力',
  '数据集合', '目录集合', '信息流与卡片', '层级树表', '状态看板',
  '甘特时间轴', '指标与图表', '对比矩阵',
  '分栏分诊', '明细录入',
  '关系图谱', '系统蓝图', '记录详情',
] as const;

const CONSOLIDATED_GROUPS = [
  { label: '基础与规范', items: ['基础控件', '规范与能力'] },
  { label: '浏览与分析', items: ['数据视图', '信息流', '指标与对比'] },
  { label: '操作与详情', items: ['分栏分诊', '明细录入', '记录详情', '关系与蓝图'] },
] as const;

const CONSOLIDATED_COMPONENT_LABELS = CONSOLIDATED_GROUPS.flatMap((group) => group.items);

function findGroupTab(navigation: ReturnType<typeof within>, label: string): HTMLElement | null {
  const matcher = new RegExp(`^${label}(?:\\s*\\(?\\d+\\)?)?$`);
  return (
    navigation.queryByRole('tab', { name: matcher }) ??
    navigation.queryByRole('button', { name: matcher }) ??
    navigation.queryByRole('link', { name: matcher })
  );
}

function isConsolidatedNavigation(navigation: ReturnType<typeof within>): boolean {
  return Boolean(findGroupTab(navigation, '浏览与分析') ?? navigation.queryByText('浏览与分析'));
}

const SHOWCASE_NAV_NAME = /^(?:设计系统|设计组件)$/;

function expectNavigation(getByRole: ReturnType<typeof render>['getByRole']) {
  const navigation = within(getByRole('navigation', { name: SHOWCASE_NAV_NAME }));
  expect(navigation.getByRole('link', { current: 'page' }).textContent).toBe('基础控件');
  expect(navigation.getByRole('link', { name: '基础控件' })).toBeTruthy();

  if (isConsolidatedNavigation(navigation)) {
    const browseTab = findGroupTab(navigation, '浏览与分析');
    if (browseTab) {
      for (const group of CONSOLIDATED_GROUPS) {
        expect(findGroupTab(navigation, group.label)).toBeTruthy();
      }
      for (const item of CONSOLIDATED_GROUPS[0].items) {
        expect(navigation.getByRole('link', { name: item })).toBeTruthy();
      }

      fireEvent.click(browseTab);
      for (const item of CONSOLIDATED_GROUPS[1].items) {
        expect(navigation.getByRole('link', { name: item })).toBeTruthy();
      }
      fireEvent.click(navigation.getByRole('link', { name: '指标与对比' }));
      expect(navigation.getByRole('link', { current: 'page' }).textContent).toBe('指标与对比');

      const actionsTab = findGroupTab(navigation, '操作与详情');
      expect(actionsTab).toBeTruthy();
      fireEvent.click(actionsTab!);
      for (const item of CONSOLIDATED_GROUPS[2].items) {
        expect(navigation.getByRole('link', { name: item })).toBeTruthy();
      }
      return;
    }

    expect(navigation.getAllByRole('list')).toHaveLength(CONSOLIDATED_GROUPS.length);
    expect(navigation.getAllByRole('link').map((link) => link.textContent)).toEqual([
      ...CONSOLIDATED_COMPONENT_LABELS,
    ]);
    return;
  }

  expect(navigation.getByRole('link', { name: '交互规范' })).toBeTruthy();
  expect(navigation.getByRole('link', { name: '共享能力' })).toBeTruthy();

  const planTab = findGroupTab(navigation, '计划与分析');
  if (planTab) {
    for (const label of LEGACY_GROUP_LABELS) {
      expect(findGroupTab(navigation, label)).toBeTruthy();
    }
    fireEvent.click(planTab);
    fireEvent.click(navigation.getByRole('link', { name: '指标与图表' }));
    expect(navigation.getByRole('link', { current: 'page' }).textContent).toBe('指标与图表');
    return;
  }

  expect(navigation.getAllByRole('list')).toHaveLength(5);
  expect(navigation.getAllByRole('link').map((link) => link.textContent)).toEqual([
    ...LEGACY_COMPONENT_LABELS,
  ]);
}

describe('DesignShowcaseRoute and /platform/design-system routing', () => {
  it('lists every component in the grouped navigation of DesignShowcaseRoute', () => {
    const { getByRole, container } = render(<DesignShowcaseRoute />);

    expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    expectNavigation(getByRole);
  });

  it('declares /platform/design-system and /platform/components routes before /platform/* in App.tsx', () => {
    const appSource = readFileSync(path.join(appRoot, 'src/App.tsx'), 'utf8');
    const designSystemIndex = appSource.indexOf('<Route path="/platform/design-system"');
    const legacyIndex = appSource.indexOf('<Route path="/platform/components"');
    const wildcardIndex = appSource.indexOf('<Route path="/platform/*"');

    expect(designSystemIndex).toBeGreaterThan(-1);
    expect(legacyIndex).toBeGreaterThan(-1);
    expect(wildcardIndex).toBeGreaterThan(-1);
    expect(designSystemIndex).toBeLessThan(wildcardIndex);
    expect(legacyIndex).toBeLessThan(wildcardIndex);
  });

  it('mounts DesignShowcaseRoute inside WorkbenchShell on /platform/design-system when the viewer has platform domain access', async () => {
    stubFetch({ session: makeSession([hubDomain, platformDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });

    const { getByRole, container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/platform/design-system']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    });
    expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
    expectNavigation(getByRole);
  });

  it('redirects /platform/components?page=... to /platform/design-system while preserving query params and hash', async () => {
    stubFetch({ session: makeSession([hubDomain, platformDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });
    window.history.replaceState(null, '', '/platform/components?page=gantt&ref=bookmark#top');

    const { findByRole, container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <BrowserRouter>
            <WorkbenchAppShell />
          </BrowserRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    const navigation = within(await findByRole('navigation', { name: SHOWCASE_NAV_NAME }));
    const consolidated = isConsolidatedNavigation(navigation);
    const expectedLabel = consolidated ? '数据视图' : '甘特时间轴';

    await waitFor(() => {
      expect(window.location.pathname).toBe('/platform/design-system');
    });
    expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
    expect(navigation.getByRole('link', { current: 'page' }).textContent).toBe(expectedLabel);
    const params = new URLSearchParams(window.location.search);
    expect(params.get('page')).toBe(consolidated ? 'collection' : 'gantt');
    if (consolidated) {
      expect(params.get('view')).toBe('gantt');
    }
    expect(params.get('ref')).toBe('bookmark');
    expect(window.location.hash).toBe('#top');
  });

  it('keeps the shell mounted while components are opened and the back button is used', async () => {
    stubFetch({ session: makeSession([hubDomain, platformDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });
    window.history.replaceState(null, '', '/platform/design-system?page=gantt');

    const { findByRole, container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <BrowserRouter>
            <WorkbenchAppShell />
          </BrowserRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    const navigation = within(await findByRole('navigation', { name: SHOWCASE_NAV_NAME }));
    const current = () => navigation.getByRole('link', { current: 'page' }).textContent;
    const view = container.querySelector('[data-sw-view="components"]');
    const consolidated = isConsolidatedNavigation(navigation);
    const initialLabel = consolidated ? '数据视图' : '甘特时间轴';
    const targetGroupLabel = consolidated ? '操作与详情' : '关系与详情';
    const targetLabel = consolidated ? '关系与蓝图' : '系统蓝图';

    expect(current()).toBe(initialLabel);
    let historySteps = 0;
    if (!navigation.queryByRole('link', { name: targetLabel })) {
      const targetTab = findGroupTab(navigation, targetGroupLabel);
      expect(targetTab).toBeTruthy();
      const searchBeforeTab = window.location.search;
      fireEvent.click(targetTab!);
      if (window.location.search !== searchBeforeTab) {
        historySteps += 1;
      }
    }
    const targetLink = navigation.getByRole('link', { name: targetLabel });
    const targetHref = targetLink.getAttribute('href');
    expect(targetHref).toBeTruthy();
    const expectedUrl = new URL(targetHref!, window.location.href);
    const searchBeforeTarget = window.location.search;
    fireEvent.click(targetLink);
    if (window.location.search !== searchBeforeTarget) {
      historySteps += 1;
    }
    expect(historySteps).toBeGreaterThan(0);
    expect(current()).toBe(targetLabel);
    expect(window.location.pathname + window.location.search).toBe(
      expectedUrl.pathname + expectedUrl.search,
    );
    expect(expectedUrl.pathname).toBe('/platform/design-system');
    expect(expectedUrl.searchParams.get('page')).toBeTruthy();
    if (!consolidated) {
      expect(window.location.pathname + window.location.search).toBe(
        '/platform/design-system?page=blueprint',
      );
    }
    if (historySteps === 1) {
      window.history.back();
    } else {
      window.history.go(-historySteps);
    }
    await waitFor(() => expect(current()).toBe(initialLabel));
    expect(container.querySelector('[data-sw-view="components"]')).toBe(view);
  });

  it.each(['/platform/design-system', '/platform/components'])(
    'blocks %s via WorkbenchShell when the viewer lacks platform domain access',
    async (entryPath) => {
      stubFetch({ session: makeSession([hubDomain]) });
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

  it.each(['/platform/design-system', '/platform/components'])(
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
