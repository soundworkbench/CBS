import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CRM_BLUEPRINT_ALIAS,
  CRM_BLUEPRINT_PATH,
  CRM_PAGES,
  CRM_WORKBENCH_REGISTRATION,
} from '../../../plugins/crm/src/shared/shell-domain';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { WorkbenchAppShell } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { applyRuntimeConfigToDocument, DEFAULT_RUNTIME_CONFIG } from '../src/runtime-config';
import * as viewLoaders from '../src/view-loaders';
import { resolveCrmRoute } from '../src/views/CrmView';

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: 'Hub',
  displayTitle: 'Business Hub',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: 'Home', path: '/hub' }],
};

const crmDomain: WorkbenchDomain = {
  id: CRM_WORKBENCH_REGISTRATION.id,
  shortName: CRM_WORKBENCH_REGISTRATION.shortName,
  displayTitle: CRM_WORKBENCH_REGISTRATION.displayTitle,
  group: CRM_WORKBENCH_REGISTRATION.group,
  basePath: CRM_WORKBENCH_REGISTRATION.basePath,
  menus: CRM_WORKBENCH_REGISTRATION.menus,
  systemBlueprint: CRM_WORKBENCH_REGISTRATION.systemBlueprint,
};

const sampleSession: ShellBootstrap = {
  viewerKey: 'crm-member',
  roles: ['crm_member'],
  domains: [hubDomain, crmDomain],
  defaultLandingPath: '/hub',
  roleLandingPath: '/hub',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: { count: 0, items: [] },
};

const dispose: Array<() => void> = [];

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{`${loc.pathname}${loc.search}${loc.hash}`}</div>;
}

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
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('requestIdleCallback', undefined);
});

afterEach(() => {
  cleanup();
  for (const unregister of dispose.splice(0)) unregister();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubSessionFetch(session: ShellBootstrap = sampleSession) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('auth:check')) {
        return Response.json({ data: { id: session.viewerKey } });
      }
      if (url.endsWith('workbenchShell:bootstrap')) {
        return Response.json({ data: session });
      }
      if (url.includes('workbenchShell:blueprintList')) {
        return Response.json({ data: [] });
      }
      if (url.includes('workbenchShell:blueprintGet')) {
        return Response.json({ data: null });
      }
      if (url.includes('crmWorkbench:todayFocus')) {
        return Response.json({
          data: {
            scope: 'self',
            view: 'mine',
            windowDays: 30,
            windowFrom: '2026-11-25T00:00:00.000Z',
            windowTo: '2026-12-25T00:00:00.000Z',
            canSwitchTeam: false,
            readOnly: false,
            generatedAt: '2026-12-25T00:00:00.000Z',
            permissions: { leads: true, deals: true, blockers: true, accounts: true },
            thresholds: {
              leadOverdueWorkHours: 4,
              dealStagnantWorkdays: 7,
              dealClosingWorkdays: 7,
              poolReminderDays: 3,
            },
            cards: { pendingLeads: 0, stagnantDeals: 0, activeBlockers: 0, expiringAccounts: 0 },
            priorityItems: [],
            analytics: {
              totalLeadsInWindow: 0,
              funnel: { validCount: 0, convertedCount: 0, conversionRate: null, authorizedDealIds: [] },
              channels: [],
            },
          },
        });
      }
      if (
        url.includes('crmWorkbench:listQuotes') ||
        url.includes('crmWorkbench:listChannelRegistrations') ||
        (url.includes('crmWorkbench:') && (!init?.method || init.method.toUpperCase() === 'GET'))
      ) {
        return Response.json({ data: { items: [], total: 0, allowedActions: [] } });
      }
      return Response.json({ data: { count: 0, items: [] } });
    }),
  );
}

describe('CRM route integration in workbench-web', () => {
  it('resolves all CRM routes, trailing slashes, subpaths, blueprint alias, and fallback', () => {
    expect(resolveCrmRoute('/crm')).toEqual({ key: 'today', path: '/crm' });
    expect(resolveCrmRoute('/crm/')).toEqual({ key: 'today', path: '/crm' });
    expect(resolveCrmRoute('/crm/unknown')).toEqual({ key: 'today', path: '/crm' });
    expect(resolveCrmRoute(CRM_BLUEPRINT_ALIAS)).toEqual({ key: 'blueprint', path: CRM_BLUEPRINT_ALIAS });
    expect(resolveCrmRoute(`${CRM_BLUEPRINT_ALIAS}/`)).toEqual({ key: 'blueprint', path: CRM_BLUEPRINT_ALIAS });

    for (const page of CRM_PAGES) {
      expect(resolveCrmRoute(page.path)).toEqual({ key: page.key, path: page.path });
      expect(resolveCrmRoute(`${page.path}/`)).toEqual({ key: page.key, path: page.path });
      if (page.path !== '/crm') {
        expect(resolveCrmRoute(`${page.path}/item-1`)).toEqual({ key: page.key, path: page.path });
      }
    }
  });

  it.each(CRM_PAGES.map((page) => [page.path, page.key, page.label] as const))(
    'routes %s to CrmView and renders CRM page "%s" (%s)',
    async (pathname, expectedKey, expectedLabel) => {
      stubSessionFetch();
      const client = new APIClient({ onUnauthorized: vi.fn() });

      render(
        <APIClientProvider client={client}>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={[pathname]}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </APIClientProvider>,
      );

      await waitFor(
        () => {
          const view = document.querySelector('[data-sw-view="crm"]');
          expect(view).not.toBeNull();
          expect(view?.getAttribute('data-crm-route')).toBe(expectedKey);
          const root = view?.querySelector('.sw-crm-root');
          expect(root).not.toBeNull();
          expect(root?.textContent).toContain(expectedLabel);
          const routeKey: string = expectedKey;
          expect(root?.textContent ?? '').toMatch(
            routeKey === 'today'
              ? /今日优先行动/
              : routeKey === 'leads' || routeKey === 'accounts' || routeKey === 'deals' || routeKey === 'quotes'
                ? /系统蓝图|报价单|国内渠道报备|渠道报备/
                : routeKey === 'pool'
                  ? /系统蓝图|尚未开放/
                  : /尚未开放/,
          );
        },
        { timeout: 5000 },
      );
    },
  );

  it('registers every clientChunk declared in plugins/crm/package.json in planning-chunk-loader.ts', () => {
    const testDir = path.dirname(fileURLToPath(import.meta.url));
    const repoRoot = path.resolve(testDir, '../../..');
    const crmPkg = JSON.parse(readFileSync(path.join(repoRoot, 'plugins/crm/package.json'), 'utf8')) as {
      clientChunks?: Record<string, string>;
    };
    const loaderSource = readFileSync(
      path.join(repoRoot, 'apps/workbench-web/src/planning-chunk-loader.ts'),
      'utf8',
    );

    const chunkEntries = Object.entries(crmPkg.clientChunks ?? {});
    expect(chunkEntries.length).toBeGreaterThanOrEqual(1);

    for (const [chunkId, relPath] of chunkEntries) {
      const importPath = `../../../plugins/crm/${relPath.replace(/\.tsx?$/, '')}`;
      const escapedChunkId = chunkId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const escapedImportPath = importPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp(
        `case\\s+['"]${escapedChunkId}['"]\\s*:\\s*return\\s+import\\(['"]${escapedImportPath}['"]\\)`,
      );
      expect(loaderSource, `Missing or mismatched CRM chunk mapping for "${chunkId}" -> "${importPath}"`).toMatch(
        pattern,
      );
    }
  });

  it('redirects /crm/blueprint smoothly to /blueprint/crm', async () => {
    stubSessionFetch();
    const client = new APIClient({ onUnauthorized: vi.fn() });

    const { getByTestId } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={[CRM_BLUEPRINT_ALIAS]}>
            <LocationProbe />
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(getByTestId('location-probe').textContent).toBe(CRM_BLUEPRINT_PATH);
    });
  });

  it('navigates smoothly to /blueprint/crm when clicking 系统蓝图 button in CrmView', async () => {
    stubSessionFetch();
    const client = new APIClient({ onUnauthorized: vi.fn() });

    const { getByTestId } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/crm/leads']}>
            <LocationProbe />
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      const btn = document.querySelector('[data-sw-view="crm"] button');
      expect(btn?.textContent).toContain('系统蓝图');
    });

    const blueprintBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-sw-view="crm"] button')).find(
      (btn) => btn.textContent?.includes('系统蓝图'),
    );
    expect(blueprintBtn).toBeDefined();
    fireEvent.click(blueprintBtn!);

    await waitFor(() => {
      expect(getByTestId('location-probe').textContent).toBe(CRM_BLUEPRINT_PATH);
    });
  });

  it('redirects unauthenticated visitors on /crm to /signin', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('auth:check')) {
          return new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
            status: 401,
            headers: { 'content-type': 'application/json' },
          });
        }
        return Response.json({ data: null });
      }),
    );
    const onUnauthorized = vi.fn();
    const client = new APIClient({ onUnauthorized });

    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/crm']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(onUnauthorized).toHaveBeenCalledWith('/signin?redirect=%2Fcrm');
    });
    expect(document.querySelector('[data-sw-view="crm"]')).toBeNull();
  });

  it('denies access when authenticated user lacks crm domain in bootstrap', async () => {
    const restrictedSession: ShellBootstrap = {
      ...sampleSession,
      viewerKey: 'non-crm-member',
      roles: ['member'],
      domains: [hubDomain],
    };
    stubSessionFetch(restrictedSession);
    const client = new APIClient({ onUnauthorized: vi.fn() });

    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/crm']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      const alert = document.querySelector('[role="alert"]');
      expect(alert).not.toBeNull();
    });
    expect(document.querySelector('[data-sw-view="crm"]')).toBeNull();
  });

  it('loads CrmView via preloadView("crm") and prefetches /crm on switcher hover', async () => {
    const loaded = await viewLoaders.preloadView('crm');
    expect(loaded).toBeDefined();
    expect(typeof (loaded as { default?: unknown }).default).toBe('function');

    vi.useFakeTimers();
    stubSessionFetch();
    const crmPrefetch = vi.fn(async (_path: string) => {});
    dispose.push(workbenchRegistry.register({ ...crmDomain, prefetch: crmPrefetch }));
    const preloadSpy = vi.spyOn(viewLoaders, 'preloadView');

    const client = new APIClient({ onUnauthorized: vi.fn() });
    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/hub']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const switcher = document.querySelector<HTMLElement>('.sw-team-switcher');
    expect(switcher).not.toBeNull();
    fireEvent.keyDown(switcher!, { key: 'Enter' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    const crmLink = document.querySelector<HTMLElement>('.sw-domain-link[href="/crm"]');
    expect(crmLink).not.toBeNull();
    fireEvent.mouseEnter(crmLink!);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });

    expect(preloadSpy).toHaveBeenCalledWith('crm');
    expect(crmPrefetch).toHaveBeenCalledWith('/crm');
  });

  it('includes .sw-crm-root in runtime theme scope', () => {
    applyRuntimeConfigToDocument({
      ...DEFAULT_RUNTIME_CONFIG,
      theme: { preset: 'custom', cssVars: { '--primary': '#0f62fe' } },
    });
    const styleEl = document.getElementById('sw-runtime-theme');
    expect(styleEl?.textContent).toContain('.sw-crm-root');
    expect(styleEl?.textContent).toContain('--sw-accent: #0f62fe;');
  });
});
