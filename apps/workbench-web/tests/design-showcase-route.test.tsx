import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, waitFor } from '@testing-library/react';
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
    { key: 'components', label: '设计组件', path: '/platform/components' },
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DesignShowcaseRoute and /platform/components routing', () => {
  it('renders all 4 top-level tabs directly in DesignShowcaseRoute', () => {
    const { getByRole, container } = render(<DesignShowcaseRoute />);

    expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    expect(getByRole('tab', { name: '基础组件' })).toBeTruthy();
    expect(getByRole('tab', { name: '业务样板' })).toBeTruthy();
    expect(getByRole('tab', { name: '交互规范' })).toBeTruthy();
    expect(getByRole('tab', { name: '共享能力' })).toBeTruthy();
  });

  it('declares /platform/components route before /platform/* in App.tsx', () => {
    const appSource = readFileSync(path.join(appRoot, 'src/App.tsx'), 'utf8');
    const exactIndex = appSource.indexOf('<Route path="/platform/components"');
    const wildcardIndex = appSource.indexOf('<Route path="/platform/*"');

    expect(exactIndex).toBeGreaterThan(-1);
    expect(wildcardIndex).toBeGreaterThan(-1);
    expect(exactIndex).toBeLessThan(wildcardIndex);
  });

  it('mounts DesignShowcaseRoute inside WorkbenchShell when the viewer has platform domain access', async () => {
    stubFetch({ session: makeSession([hubDomain, platformDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });

    const { getByRole, container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/platform/components']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-sw-view="components"]')).toBeTruthy();
    });
    expect(container.querySelector('[data-sw-view="platform"]')).toBeNull();
    expect(getByRole('tab', { name: '基础组件' })).toBeTruthy();
    expect(getByRole('tab', { name: '业务样板' })).toBeTruthy();
    expect(getByRole('tab', { name: '交互规范' })).toBeTruthy();
    expect(getByRole('tab', { name: '共享能力' })).toBeTruthy();
  });

  it('blocks /platform/components via WorkbenchShell when the viewer lacks platform domain access', async () => {
    stubFetch({ session: makeSession([hubDomain]) });
    const client = new APIClient({ onUnauthorized: vi.fn() });

    const { container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/platform/components']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector('.sw-access-denied')).toBeTruthy();
    });
    expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
  });

  it('redirects unauthenticated visitors on /platform/components to /signin without mounting showcase', async () => {
    stubFetch({ authenticated: false });
    const onUnauthorized = vi.fn();
    const client = new APIClient({ onUnauthorized });

    const { container } = render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={['/platform/components']}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(onUnauthorized).toHaveBeenCalled();
    });
    expect(container.querySelector('[data-sw-view="components"]')).toBeNull();
  });
});
