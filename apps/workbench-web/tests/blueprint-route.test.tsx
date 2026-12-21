import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BlueprintWorkbenchSpec } from '@soundworkbench/workbench-kit/blueprint';
import type { BlueprintSummary } from '../../../plugins/workbench-shell/src/shared/server-registry';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { resolveBlueprintShellDomain, WorkbenchAppShell } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { applyRuntimeConfigToDocument, DEFAULT_RUNTIME_CONFIG } from '../src/runtime-config';
import { preloadView } from '../src/view-loaders';

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: '总览',
  displayTitle: '业务总览',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: '首页', path: '/hub' }],
};

const qmsDomain: WorkbenchDomain = {
  id: 'qms',
  shortName: '质量',
  displayTitle: '质量工作台',
  group: 'core-process',
  basePath: '/qms',
  menus: [{ key: 'dashboard', label: '质量总览', path: '/qms' }],
};

const sampleSession: ShellBootstrap = {
  viewerKey: 'bp-member',
  roles: ['member'],
  domains: [hubDomain, qmsDomain],
  defaultLandingPath: '/hub',
  roleLandingPath: '/hub',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: { count: 0, items: [] },
};

const hubSummary: BlueprintSummary = {
  id: 'hub',
  name: '业务总览工作台',
  version: '1.0.0',
  moduleCount: 1,
  leafCount: 1,
  verifiedCount: 1,
  needsEvidenceCount: 0,
  contractsCount: 1,
  tabCompliantModules: 1,
  architectureBlocksCount: 1,
};

const qmsSummary: BlueprintSummary = {
  id: 'qms',
  name: '质量工作台',
  version: '1.2.0',
  moduleCount: 1,
  leafCount: 2,
  verifiedCount: 1,
  needsEvidenceCount: 1,
  contractsCount: 2,
  tabCompliantModules: 1,
  architectureBlocksCount: 2,
};

const hubSpec: BlueprintWorkbenchSpec = {
  id: 'hub',
  title: '业务总览系统蓝图',
  subtitle: '跨工作台统一总览与入口',
  updatedAt: '2026-12-19',
  nodes: [
    {
      id: 'hub-home',
      title: '总览驾驶舱',
      status: 'verified',
      contract: {
        observableBehaviors: ['展示关键指标卡片'],
        userEntrypoints: ['/hub'],
        preconditionsAndSteps: ['登录后访问 /hub'],
        knownPitfallsAndRedlines: ['禁止未鉴权加载'],
      },
      evidences: [{ id: 'ev-1', title: '单元验收', kind: 'unit' }],
    },
  ],
};

const qmsSpec: BlueprintWorkbenchSpec = {
  id: 'qms',
  title: '质量工作台系统蓝图',
  subtitle: '全流程质量闭环与合规追溯',
  updatedAt: '2026-12-19',
  nodes: [
    {
      id: 'qms-ncr',
      title: '不合格品处理',
      status: 'done',
    },
  ],
};

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location-probe">{location.pathname}</div>;
}

interface RecordedRequest {
  url: string;
  authorization: string | null;
  role: string | null;
}

function readHeader(headers: HeadersInit | undefined, name: string): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get(name);
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === name.toLowerCase());
    return found ? found[1] : null;
  }
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? headers[key] ?? null : null;
}

function stubBlueprintFetch(options: {
  authenticated?: boolean;
  session?: ShellBootstrap;
  summaries?: BlueprintSummary[];
  specs?: Record<string, BlueprintWorkbenchSpec | null>;
}) {
  const {
    authenticated = true,
    session = sampleSession,
    summaries = [hubSummary, qmsSummary],
    specs = { hub: hubSpec, qms: qmsSpec },
  } = options;
  const recorded: RecordedRequest[] = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      recorded.push({
        url,
        authorization: readHeader(init?.headers, 'Authorization'),
        role: readHeader(init?.headers, 'X-Role'),
      });

      if (url.includes('auth:check')) {
        return authenticated
          ? Response.json({ data: { id: 'bp-member' } })
          : new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
      }
      if (url.includes('workbenchShell:bootstrap')) {
        return Response.json({ data: session });
      }
      if (url.includes('workbenchShell:blueprintsList')) {
        return Response.json({ data: summaries });
      }
      if (url.includes('workbenchShell:blueprintGet')) {
        const parsed = new URL(url, 'http://localhost');
        const id = parsed.searchParams.get('id') ?? '';
        const spec = specs[id];
        if (!spec) {
          return new Response(JSON.stringify({ errors: [{ message: 'Blueprint not found' }] }), {
            status: 404,
            headers: { 'content-type': 'application/json' },
          });
        }
        return Response.json({ data: spec });
      }
      return Response.json({ data: { count: 0, items: [] } });
    }),
  );

  return recorded;
}

beforeAll(async () => {
  // Pre-warm lazy BlueprintView chunk before tests run so parallel jsdom avoids cold-load timeouts.
  await preloadView('blueprint');
});

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.getElementById('sw-runtime-theme')?.remove();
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
  vi.stubGlobal('requestIdleCallback', undefined);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderBlueprintRoute(initialPath: string, onUnauthorized = vi.fn()) {
  const client = new APIClient({ onUnauthorized });
  const view = render(
    <APIClientProvider client={client}>
      <CurrentUserProvider>
        <MemoryRouter initialEntries={[initialPath]}>
          <LocationProbe />
          <WorkbenchAppShell />
        </MemoryRouter>
      </CurrentUserProvider>
    </APIClientProvider>,
  );
  return { ...view, client, onUnauthorized };
}

describe('Blueprint lazy route integration in workbench-web', () => {
  it(
    'renders /blueprint inside shared shell, forwards Bearer + X-Role headers, and switches workbenches via segmented buttons',
    async () => {
      window.localStorage.setItem('NOCOBASE_TOKEN', 'test-jwt-token');
      window.localStorage.setItem('NOCOBASE_ROLE', 'member');
      const recorded = stubBlueprintFetch({});

      const { getByTestId } = renderBlueprintRoute('/blueprint');

      await waitFor(() => {
        expect(document.querySelector('.sw-shell-root')).not.toBeNull();
        expect(document.querySelector('[data-sw-view="blueprint"]')).not.toBeNull();
        expect(document.querySelector('[data-bp-spec-id="hub"]')).not.toBeNull();
      });

      // Verify Bearer token and X-Role header are forwarded on both blueprint endpoints.
      const listCall = recorded.find((r) => r.url.includes('workbenchShell:blueprintsList'));
      expect(listCall?.authorization).toBe('Bearer test-jwt-token');
      expect(listCall?.role).toBe('member');

      const getHubCall = recorded.find((r) => r.url.includes('workbenchShell:blueprintGet?id=hub'));
      expect(getHubCall?.authorization).toBe('Bearer test-jwt-token');
      expect(getHubCall?.role).toBe('member');

      // Verify three tabs from SystemBlueprintView are rendered and zero bare <select> exists.
      const tabLabels = Array.from(document.querySelectorAll('.sw-bp-tab')).map((el) => el.textContent);
      expect(tabLabels).toEqual(['业务全景', '功能地图', '系统架构']);
      expect(document.querySelector('[data-sw-view="blueprint"] select')).toBeNull();

      // Switch to second workbench via segmented button and verify URL + spec update.
      const qmsSwitchBtn = document.querySelector<HTMLButtonElement>('[data-bp-switch-id="qms"]');
      expect(qmsSwitchBtn).not.toBeNull();
      expect(qmsSwitchBtn?.textContent).toContain('待补证 1');
      fireEvent.click(qmsSwitchBtn!);

      await waitFor(() => {
        expect(getByTestId('location-probe').textContent).toBe('/blueprint/qms');
        expect(document.querySelector('[data-bp-spec-id="qms"]')).not.toBeNull();
      });

      const getQmsCall = recorded.find((r) => r.url.includes('workbenchShell:blueprintGet?id=qms'));
      expect(getQmsCall?.authorization).toBe('Bearer test-jwt-token');
      expect(getQmsCall?.role).toBe('member');
    },
    15_000,
  );

  it(
    'loads /blueprint/:workbenchId directly for the specified workbench',
    async () => {
      window.localStorage.setItem('NOCOBASE_TOKEN', 'direct-token');
      window.localStorage.setItem('NOCOBASE_ROLE', 'admin');
      const recorded = stubBlueprintFetch({});

      renderBlueprintRoute('/blueprint/qms');

      await waitFor(() => {
        expect(document.querySelector('[data-bp-spec-id="qms"]')).not.toBeNull();
      });

      expect(recorded.some((r) => r.url.includes('workbenchShell:blueprintGet?id=qms'))).toBe(true);
      expect(recorded.some((r) => r.url.includes('workbenchShell:blueprintGet?id=hub'))).toBe(false);
    },
    15_000,
  );

  it(
    'renders clear Chinese empty states for empty registry and 404 workbenchId',
    async () => {
      window.localStorage.setItem('NOCOBASE_TOKEN', 'empty-token');
      stubBlueprintFetch({ summaries: [], specs: {} });

      const first = renderBlueprintRoute('/blueprint');
      await waitFor(() => {
        const empty = document.querySelector('[data-bp-empty="true"]');
        expect(empty).not.toBeNull();
        expect(empty?.textContent).toContain('暂无已注册的系统蓝图');
      });
      first.unmount();

      // 404 for unknown workbenchId when other blueprints exist
      stubBlueprintFetch({ summaries: [hubSummary], specs: { hub: hubSpec } });
      renderBlueprintRoute('/blueprint/nonexistent');
      await waitFor(() => {
        const empty = document.querySelector('[data-bp-empty="true"]');
        expect(empty).not.toBeNull();
        expect(empty?.textContent).toContain('未找到「nonexistent」的系统蓝图');
      });
    },
    15_000,
  );

  it(
    'redirects unauthenticated visitors on /blueprint to /signin',
    async () => {
      stubBlueprintFetch({ authenticated: false });
      const onUnauthorized = vi.fn();

      renderBlueprintRoute('/blueprint', onUnauthorized);

      await waitFor(() => {
        expect(onUnauthorized).toHaveBeenCalledWith('/signin?redirect=%2Fblueprint');
      });
    },
    15_000,
  );

  it('includes .sw-bp-root in runtime theme scope', () => {
    applyRuntimeConfigToDocument({
      ...DEFAULT_RUNTIME_CONFIG,
      theme: { preset: 'custom', cssVars: { '--primary': '#0f62fe' } },
    });
    const styleEl = document.getElementById('sw-runtime-theme');
    expect(styleEl?.textContent).toContain('.sw-bp-root');
    expect(styleEl?.textContent).toContain('--sw-accent: #0f62fe;');
  });

  it(
    'keeps /blueprint/plm on rd workbench without highlighting sidebar menu items, and switches shell domain on /blueprint/qms',
    async () => {
      const rdDomain: WorkbenchDomain = {
        id: 'rd',
        shortName: '产品',
        displayTitle: '产品工作台',
        group: 'core-process',
        basePath: '/plm',
        legacyPaths: ['/rd', '/rd-workbench'],
        systemBlueprint: { route: '/blueprint/plm', label: '系统蓝图' },
        menus: [
          { key: 'overview', label: '产品总览', path: '/plm' },
          { key: 'projects', label: '研发项目', path: '/plm/projects' },
        ],
      };
      const plmSession: ShellBootstrap = {
        ...sampleSession,
        domains: [
          { ...hubDomain, displayTitle: '经营工作台', menus: [{ key: 'overview', label: '经营总览', path: '/hub' }] },
          rdDomain,
          qmsDomain,
        ],
        defaultLandingPath: '/hub',
        roleLandingPath: '/hub',
      };
      const plmSummary: BlueprintSummary = {
        id: 'plm',
        name: '产品工作台',
        version: '1.0.0',
        moduleCount: 1,
        leafCount: 1,
        verifiedCount: 1,
        needsEvidenceCount: 0,
        contractsCount: 1,
        tabCompliantModules: 1,
        architectureBlocksCount: 1,
      };
      const plmSpec: BlueprintWorkbenchSpec = {
        id: 'plm',
        title: '产品工作台系统蓝图',
        subtitle: '产品生命周期与研发协同',
        updatedAt: '2026-12-20',
        nodes: [{ id: 'plm-home', title: '产品总览', status: 'verified' }],
      };

      window.localStorage.setItem('NOCOBASE_TOKEN', 'plm-token');
      window.localStorage.setItem('NOCOBASE_ROLE', 'member');
      stubBlueprintFetch({
        session: plmSession,
        summaries: [plmSummary, qmsSummary],
        specs: { plm: plmSpec, qms: qmsSpec },
      });

      const { getByTestId } = renderBlueprintRoute('/blueprint/plm');

      await waitFor(() => {
        expect(document.querySelector('[data-bp-spec-id="plm"]')).not.toBeNull();
        expect(document.querySelector('.sw-shell-root')?.getAttribute('data-sw-domain')).toBe('rd');
      });

      expect(document.querySelector('.sw-team-title')?.textContent).toBe('产品工作台');

      const sidebarNav = document.querySelector('nav.sw-sidebar-nav');
      expect(sidebarNav).not.toBeNull();
      expect(sidebarNav?.querySelectorAll('[data-active="true"]').length).toBe(0);
      expect(sidebarNav?.querySelectorAll('[aria-current="page"]').length).toBe(0);

      // Switch to /blueprint/qms via segmented button and verify shell switches to 质量工作台
      const qmsSwitchBtn = document.querySelector<HTMLButtonElement>('[data-bp-switch-id="qms"]');
      expect(qmsSwitchBtn).not.toBeNull();
      fireEvent.click(qmsSwitchBtn!);

      await waitFor(() => {
        expect(getByTestId('location-probe').textContent).toBe('/blueprint/qms');
        expect(document.querySelector('[data-bp-spec-id="qms"]')).not.toBeNull();
        expect(document.querySelector('.sw-shell-root')?.getAttribute('data-sw-domain')).toBe('qms');
      });

      expect(document.querySelector('.sw-team-title')?.textContent).toBe('质量工作台');
      const qmsSidebarNav = document.querySelector('nav.sw-sidebar-nav');
      expect(qmsSidebarNav?.querySelectorAll('[data-active="true"]').length).toBe(0);
      expect(qmsSidebarNav?.querySelectorAll('[aria-current="page"]').length).toBe(0);

      // Clicking a sidebar business menu item still navigates to its route
      const qmsMenuLink = qmsSidebarNav?.querySelector<HTMLAnchorElement>('a[href="/qms"]');
      expect(qmsMenuLink).not.toBeNull();
      fireEvent.click(qmsMenuLink!);

      await waitFor(() => {
        expect(getByTestId('location-probe').textContent).toBe('/qms');
      });
    },
    15_000,
  );

  it('resolves blueprint shell domain by id, basePath segment, systemBlueprint.route, legacyPaths, and fallback', () => {
    const rdDomain: WorkbenchDomain = {
      id: 'rd',
      shortName: '产品',
      displayTitle: '产品工作台',
      group: 'core-process',
      basePath: '/plm',
      legacyPaths: ['/rd-workbench'],
      systemBlueprint: { route: '/blueprint/product-blueprint/', label: '系统蓝图' },
      menus: [{ key: 'overview', label: '产品总览', path: '/plm' }],
    };
    const domains = [hubDomain, rdDomain, qmsDomain];

    expect(resolveBlueprintShellDomain(domains, 'rd', '/hub')?.id).toBe('rd');
    expect(resolveBlueprintShellDomain(domains, 'plm', '/hub')?.id).toBe('rd');
    expect(resolveBlueprintShellDomain(domains, '%70lm', '/hub')?.id).toBe('rd');
    expect(resolveBlueprintShellDomain(domains, 'product-blueprint', '/hub')?.id).toBe('rd');
    expect(resolveBlueprintShellDomain(domains, 'rd-workbench', '/hub')?.id).toBe('rd');
    expect(resolveBlueprintShellDomain(domains, '%E0%A4%A', '/qms')?.id).toBe('qms');
    expect(resolveBlueprintShellDomain(domains, null, '/qms')?.id).toBe('qms');
    expect(resolveBlueprintShellDomain(domains, 'unknown', '/unknown')?.id).toBe('hub');
  });
});
