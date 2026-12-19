import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { applyRuntimeConfigToDocument, DEFAULT_RUNTIME_CONFIG } from '../src/runtime-config';
import { resolveQmsRoute } from '../src/views/QmsView';

const { mockQmsRouteContainer } = vi.hoisted(() => ({
  mockQmsRouteContainer: vi.fn(({ route }: { route?: string }) => (
    <div data-testid="qms-route-container" data-qms-route={route ?? 'none'}>
      QMS:{route}
    </div>
  )),
}));

vi.mock('../../../plugins/qms/src/client/index', () => ({
  QmsRouteContainer: mockQmsRouteContainer,
}));

import { WorkbenchAppShell } from '../src/App';
import * as viewLoaders from '../src/view-loaders';

const hubDomain: WorkbenchDomain = {
  id: 'hub',
  shortName: 'Hub',
  displayTitle: 'Business Hub',
  group: 'strategy',
  basePath: '/hub',
  menus: [{ key: 'home', label: 'Home', path: '/hub' }],
};

const qmsDomain: WorkbenchDomain = {
  id: 'qms',
  shortName: '质量',
  displayTitle: '质量工作台',
  group: 'core-process',
  basePath: '/qms',
  menus: [
    {
      key: 'summary',
      label: '质量总览',
      path: '/qms',
      children: [{ key: 'dashboard', label: '质量总览', path: '/qms/dashboard' }],
    },
    {
      key: 'issues',
      label: '问题闭环',
      path: '/qms/issues',
      children: [
        { key: 'ncr', label: '不合格品', path: '/qms/ncr' },
        { key: 'capa', label: '纠正预防', path: '/qms/capa' },
      ],
    },
    {
      key: 'supplier',
      label: '供应质量',
      path: '/qms/supplier',
      children: [{ key: 'scar', label: '供应改善', path: '/qms/scar' }],
    },
    {
      key: 'compliance',
      label: '体系合规',
      path: '/qms/compliance',
      children: [{ key: 'training', label: '培训签收', path: '/qms/training' }],
    },
  ],
  settings: [
    {
      key: 'overview',
      label: '系统蓝图',
      path: '/qms/overview',
      scope: 'workbench',
      section: 'tools',
      icon: 'map',
    },
  ],
};

const sampleSession: ShellBootstrap = {
  viewerKey: 'qms-member',
  roles: ['member'],
  domains: [hubDomain, qmsDomain],
  defaultLandingPath: '/hub',
  roleLandingPath: '/hub',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: { count: 0, items: [] },
};

const dispose: Array<() => void> = [];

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
  mockQmsRouteContainer.mockClear();
});

function stubSessionFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('auth:check')) {
        return Response.json({ data: { id: 'qms-member' } });
      }
      if (url.endsWith('workbenchShell:bootstrap')) {
        return Response.json({ data: sampleSession });
      }
      return Response.json({ data: { count: 0, items: [] } });
    }),
  );
}

describe('QMS route integration in workbench-web', () => {
  it('resolves all QMS subpaths to expected route keys', () => {
    expect(resolveQmsRoute('/qms')).toBe('dashboard');
    expect(resolveQmsRoute('/qms/')).toBe('dashboard');
    expect(resolveQmsRoute('/qms/dashboard')).toBe('dashboard');
    expect(resolveQmsRoute('/qms/ncr')).toBe('ncr');
    expect(resolveQmsRoute('/qms/capa')).toBe('capa');
    expect(resolveQmsRoute('/qms/scar')).toBe('scar');
    expect(resolveQmsRoute('/qms/training')).toBe('training');
    expect(resolveQmsRoute('/qms/overview')).toBe('overview');
  });

  it.each([
    ['/qms', 'dashboard'],
    ['/qms/ncr', 'ncr'],
    ['/qms/overview', 'overview'],
  ])('routes %s to QmsView and renders QmsRouteContainer with route=%s', async (pathname, expectedRoute) => {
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

    await waitFor(() => {
      const view = document.querySelector('[data-sw-view="qms"]');
      expect(view).not.toBeNull();
      const container = document.querySelector('[data-testid="qms-route-container"]');
      expect(container?.getAttribute('data-qms-route')).toBe(expectedRoute);
    });
  });

  it('prefetches /qms domain chunk and sub-route adapter on hover', async () => {
    vi.useFakeTimers();
    stubSessionFetch();
    const qmsPrefetch = vi.fn(async (_path: string) => {});
    dispose.push(workbenchRegistry.register({ ...qmsDomain, prefetch: qmsPrefetch }));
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

    const qmsLink = document.querySelector<HTMLElement>('.sw-domain-link[href="/qms"]');
    expect(qmsLink).not.toBeNull();
    fireEvent.mouseEnter(qmsLink!);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });

    expect(preloadSpy).toHaveBeenCalledWith('qms');
    expect(qmsPrefetch).toHaveBeenCalledWith('/qms');
  });

  it('includes .sw-qms-root in runtime theme scope', () => {
    applyRuntimeConfigToDocument({
      ...DEFAULT_RUNTIME_CONFIG,
      theme: { preset: 'custom', cssVars: { '--primary': '#0f62fe' } },
    });
    const styleEl = document.getElementById('sw-runtime-theme');
    expect(styleEl?.textContent).toContain('.sw-qms-root');
    expect(styleEl?.textContent).toContain('--sw-accent: #0f62fe;');
  });
});
