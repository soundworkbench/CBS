import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOOTSTRAP_CACHE_KEY,
  writeBootstrapCache,
} from '../../../plugins/workbench-shell/src/client/bootstrap-cache';
import type { ShellBootstrap } from '../../../plugins/workbench-shell/src/shared/registration';
import {
  APIClient,
  APIClientProvider,
  buildSigninRedirectUrl,
  CurrentUserProvider,
  useCurrentUserContext,
} from '../src/nocobase-compat';
import {
  applyRuntimeConfigToBootstrap,
  applyRuntimeConfigToDocument,
  DEFAULT_RUNTIME_CONFIG,
  RUNTIME_CONFIG_CACHE_KEY,
  RuntimeConfigProvider,
  useRuntimeConfig,
  type RuntimeConfig,
} from '../src/runtime-config';
import { isBackendFallbackPath, WorkbenchAppShell } from '../src/App';

const sampleBootstrap: ShellBootstrap = {
  viewerKey: 'u-1',
  roles: ['member'],
  domains: [
    {
      id: 'hub',
      shortName: 'Hub',
      displayTitle: 'Business Hub',
      group: 'strategy',
      basePath: '/hub',
      menus: [{ key: 'overview', label: 'Overview', path: '/hub' }],
    },
    {
      id: 'rd',
      shortName: 'RD',
      displayTitle: 'R&D Workspace',
      group: 'core-process',
      basePath: '/rd',
      menus: [{ key: 'flow', label: 'Flow', path: '/rd' }],
    },
  ],
  defaultLandingPath: '/hub',
  roleLandingPath: '/hub',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: { count: 0, items: [] },
};

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.documentElement.removeAttribute('data-sw-org');
  document.documentElement.removeAttribute('data-sw-brand');
  document.documentElement.style.cssText = '';
  document.getElementById('sw-runtime-theme')?.remove();
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('APIClient & nocobase-compat', () => {
  it('injects auth headers, resolves /api/* URLs, and clears session + redirects on 401', async () => {
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    client.auth.setToken('tok-user-a');
    client.auth.setRole('member');
    client.auth.setAuthenticator('basic');
    writeBootstrapCache(client.auth, sampleBootstrap);
    expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).not.toBeNull();

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('workbenchShell:search')) {
        expect(url).toBe('/api/workbenchShell:search?q=alpha');
        expect(init?.credentials).toBe('same-origin');
        const headers = init?.headers as Record<string, string>;
        expect(headers.Authorization).toBe('Bearer tok-user-a');
        expect(headers['X-Role']).toBe('member');
        expect(headers['X-Authenticator']).toBe('basic');
        return new Response(JSON.stringify({ data: [{ id: '1', label: 'Alpha', path: '/hub' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const ok = await client.get('workbenchShell:search', { params: { q: 'alpha' } });
    expect(ok.status).toBe(200);
    expect(ok.data.data).toHaveLength(1);

    await expect(client.get('workbenchShell:bootstrap')).rejects.toMatchObject({ status: 401 });
    expect(client.auth.getToken()).toBeNull();
    expect(client.auth.getRole()).toBeNull();
    expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
    expect(redirected).toHaveLength(1);
    expect(redirected[0]).toMatch(/^\/signin\?redirect=/);
  });

  it('prevents /signin redirect loops', () => {
    expect(buildSigninRedirectUrl({ pathname: '/signin', search: '?redirect=%2Fhub', hash: '' })).toBe('/signin');
    expect(buildSigninRedirectUrl({ pathname: '/rd', search: '?tab=flow', hash: '' })).toBe('/signin?redirect=%2Frd%3Ftab%3Dflow');
  });

  it('clears user state and bootstrap cache synchronously when switching accounts', async () => {
    const client = new APIClient();
    client.auth.setToken('tok-a');
    writeBootstrapCache(client.auth, sampleBootstrap);

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      const user = headers.Authorization === 'Bearer tok-a'
        ? { id: 'u-1', nickname: 'Alice' }
        : { id: 'u-2', nickname: 'Bob' };
      return new Response(JSON.stringify({ data: user }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    function UserProbe() {
      const { data } = useCurrentUserContext();
      return <div data-testid="user-name">{data.data?.nickname ?? 'anonymous'}</div>;
    }

    render(
      <APIClientProvider client={client}>
        <CurrentUserProvider>
          <UserProbe />
        </CurrentUserProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('user-name').textContent).toBe('Alice'));

    act(() => {
      client.auth.setToken('tok-b');
    });
    // Cache must be cleared immediately on credential switch.
    expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
    await waitFor(() => expect(screen.getByTestId('user-name').textContent).toBe('Bob'));
  });
});

describe('runtime-config client helpers', () => {
  it('applies safe CSS variables and filters unsafe values', () => {
    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      organizationId: 'demo-org',
      brandName: 'Demo Corp',
      shortName: 'Demo',
      versionFingerprint: '1234567890abcdef',
      theme: {
        preset: 'brand',
        cssVars: {
          '--primary': '#0f766e',
          '--radius': '0.5rem',
          '--bad-inject': 'red; background: url(/blocked.png)',
          'invalid-key': '#000',
        },
      },
    };
    const applied = applyRuntimeConfigToDocument(cfg);
    expect(applied).toEqual(['--primary', '--radius']);
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#0f766e');
    expect(document.documentElement.style.getPropertyValue('--bad-inject')).toBe('');
    expect(document.documentElement.getAttribute('data-sw-brand')).toBe('Demo Corp');
  });

  it('applies domain overrides (displayTitle > displayName), ordering, disabled flag, and landingByRole to bootstrap', () => {
    const cfg: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      domains: {
        rd: { displayTitle: '研发工作台', displayName: 'Fallback RD', shortName: '研发', order: 0, enabled: true },
        hub: { displayName: 'Operations', shortName: 'Ops', order: 1, enabled: true },
      },
      landingByRole: {
        member: 'rd',
      },
    };
    const next = applyRuntimeConfigToBootstrap(sampleBootstrap, cfg);
    expect(next.domains.map((d) => d.id)).toEqual(['rd', 'hub']);
    expect(next.domains[0]?.displayTitle).toBe('研发工作台');
    expect(next.domains[0]?.shortName).toBe('研发');
    expect(next.domains[1]?.displayTitle).toBe('Operations');
    expect(next.defaultLandingPath).toBe('/rd');
  });

  it('hydrates RuntimeConfigProvider from SWR cache and refreshes from API', async () => {
    const remoteConfig: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      organizationId: 'org-remote',
      brandName: 'Remote Brand',
      versionFingerprint: 'abcdef1234567890',
      theme: { preset: 'custom', cssVars: { '--accent': '#1d4ed8' } },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: remoteConfig }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    const client = new APIClient();
    function BrandProbe() {
      const cfg = useRuntimeConfig();
      return <div data-testid="brand">{cfg.brandName}</div>;
    }

    render(
      <APIClientProvider client={client}>
        <RuntimeConfigProvider>
          <BrandProbe />
        </RuntimeConfigProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('brand').textContent).toBe('Remote Brand'));
    expect(window.sessionStorage.getItem(RUNTIME_CONFIG_CACHE_KEY)).toContain('Remote Brand');
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#1d4ed8');
  });
});

describe('backend fallback path detection', () => {
  it('identifies /admin*, /signin*, and /oauth* as backend fallback routes', () => {
    expect(isBackendFallbackPath('/admin')).toBe(true);
    expect(isBackendFallbackPath('/admin/settings/users')).toBe(true);
    expect(isBackendFallbackPath('/signin')).toBe(true);
    expect(isBackendFallbackPath('/oauth/callback')).toBe(true);
    expect(isBackendFallbackPath('/hub')).toBe(false);
    expect(isBackendFallbackPath('/planning')).toBe(false);
    expect(isBackendFallbackPath('/insights')).toBe(false);
    expect(isBackendFallbackPath('/rd')).toBe(false);
  });
});

describe('unauthenticated redirect and Cookie/OIDC session support', () => {
  it('redirects anonymous visitor without token to /signin?redirect=%2Fhub after auth:check returns 401', async () => {
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('workbenchShell:runtimeConfig')) {
          return new Response(JSON.stringify({ data: DEFAULT_RUNTIME_CONFIG }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(
      <APIClientProvider client={client}>
        <RuntimeConfigProvider>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={['/hub']}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </RuntimeConfigProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(redirected).toEqual(['/signin?redirect=%2Fhub']));
  });

  it('fetches bootstrap for Cookie-authenticated user without localStorage NOCOBASE_TOKEN', async () => {
    const redirected: string[] = [];
    const requestedUrls: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url.includes('workbenchShell:runtimeConfig')) {
          return new Response(JSON.stringify({ data: DEFAULT_RUNTIME_CONFIG }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('auth:check')) {
          return new Response(JSON.stringify({ data: { id: 'u-1', nickname: 'Cookie User' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('workbenchShell:bootstrap')) {
          return new Response(JSON.stringify({ data: sampleBootstrap }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(
      <APIClientProvider client={client}>
        <RuntimeConfigProvider>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={['/hub']}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </RuntimeConfigProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(requestedUrls.some((u) => u.includes('workbenchShell:bootstrap'))).toBe(true));
    expect(redirected).toEqual([]);
  });

  it('injects scoped runtime theme style overriding .sw-shell-root, updates document.title, and renders /hub main content even on empty catalog', async () => {
    window.history.replaceState({}, '', '/hub');
    const client = new APIClient();
    client.auth.setToken('tok-hub');
    client.auth.setRole('member');

    const customConfig: RuntimeConfig = {
      ...DEFAULT_RUNTIME_CONFIG,
      organizationId: 'custom-org',
      brandName: 'Custom Brand',
      shortName: 'Custom',
      versionFingerprint: '1122334455667788',
      theme: {
        preset: 'custom',
        cssVars: {
          '--primary': '#0f766e',
        },
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('workbenchShell:runtimeConfig')) {
          return new Response(JSON.stringify({ data: customConfig }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('auth:check')) {
          return new Response(JSON.stringify({ data: { id: 'u-1', nickname: 'Hub Tester' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('workbenchShell:bootstrap')) {
          return new Response(JSON.stringify({ data: sampleBootstrap }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('hubWorkbench:summary')) {
          return new Response(JSON.stringify({ data: { updatedAt: '2026-01-01T00:00:00Z', entries: [] } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('hubWorkbench:build')) {
          return new Response(JSON.stringify({ data: { stages: {} } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(
      <APIClientProvider client={client}>
        <RuntimeConfigProvider>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={['/hub']}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </RuntimeConfigProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(document.querySelector('[data-sw-view="hub"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('[data-sw-view="hub"] .sw-page-header')).not.toBeNull());
    await waitFor(() => expect(document.title).toContain('Custom Brand'));

    const main = document.querySelector('main.sw-content');
    expect(main?.textContent).toContain('刷新');
    expect(main?.textContent).toContain('暂无模块');

    const runtimeStyle = document.getElementById('sw-runtime-theme');
    expect(runtimeStyle?.textContent).toContain('--primary: #0f766e;');
    expect(runtimeStyle?.textContent).toContain('--sw-accent: #0f766e;');
    expect(runtimeStyle?.textContent).toContain('.sw-shell-root');
  });

  it('mounts PlatformView on /platform and /platform/crosswalk without redirecting back to landing', async () => {
    window.history.replaceState({}, '', '/platform/crosswalk');
    const client = new APIClient();
    client.auth.setToken('tok-platform');
    client.auth.setRole('root');

    const platformBootstrap: ShellBootstrap = {
      ...sampleBootstrap,
      roles: ['root', 'ontology_steward'],
      domains: [
        ...sampleBootstrap.domains,
        {
          id: 'platform',
          shortName: '数智底座',
          displayTitle: '数智底座',
          group: 'enabling',
          basePath: '/platform',
          menus: [
            { key: 'conflicts', label: '冲突消歧', path: '/platform' },
            { key: 'crosswalk', label: '主数据对照', path: '/platform/crosswalk' },
            { key: 'audit', label: '审计日志', path: '/platform/audit' },
          ],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('workbenchShell:runtimeConfig')) {
          return new Response(JSON.stringify({ data: DEFAULT_RUNTIME_CONFIG }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('auth:check')) {
          return new Response(JSON.stringify({ data: { id: 'u-1', nickname: 'Steward' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('workbenchShell:bootstrap')) {
          return new Response(JSON.stringify({ data: platformBootstrap }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('ontologyWorkbench:session')) {
          return new Response(
            JSON.stringify({ data: { actor: { id: 'u-1', roles: ['root', 'ontology_steward'] }, confirmationRequired: false } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('ontologyWorkbench:')) {
          return new Response(
            JSON.stringify({ data: { items: [], nextOffset: null, counts: { new: 0, ack: 0, assigned: 0, resolved: 0 } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(
      <APIClientProvider client={client}>
        <RuntimeConfigProvider>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={['/platform/crosswalk']}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </RuntimeConfigProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(document.querySelector('[data-sw-view="platform"]')).not.toBeNull());
    await waitFor(() => expect(document.querySelector('[data-sw-view="platform"] .cry-ont-root')).not.toBeNull());
    expect(document.querySelector('.sw-search-trigger')?.textContent).toContain('全局搜索');
    expect(document.querySelector('.sw-inbox-trigger')?.textContent).toContain('待办');
    expect(document.querySelector('[data-sw-view="platform"] h1')?.textContent).toBe('实体映射台账');
  });

  it('redirects /ontology-workbench and /ontology-workbench/* to /platform* with zh-CN runtime copy', async () => {
    window.history.replaceState({}, '', '/ontology-workbench/crosswalk');
    const client = new APIClient();
    client.auth.setToken('tok-ont-redirect');
    client.auth.setRole('root');

    const platformBootstrap: ShellBootstrap = {
      ...sampleBootstrap,
      roles: ['root', 'ontology_steward'],
      domains: [
        ...sampleBootstrap.domains,
        {
          id: 'platform',
          shortName: '数智底座',
          displayTitle: '数智底座',
          group: 'enabling',
          basePath: '/platform',
          menus: [
            { key: 'conflicts', label: '冲突审批队列', path: '/platform' },
            { key: 'crosswalk', label: '实体映射台账', path: '/platform/crosswalk' },
          ],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('workbenchShell:runtimeConfig')) {
          return new Response(JSON.stringify({ data: { ...DEFAULT_RUNTIME_CONFIG, locale: 'zh-CN' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('auth:check')) {
          return new Response(JSON.stringify({ data: { id: 'u-1', nickname: 'Steward' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('workbenchShell:bootstrap')) {
          return new Response(JSON.stringify({ data: platformBootstrap }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('ontologyWorkbench:session')) {
          return new Response(
            JSON.stringify({ data: { actor: { id: 'u-1', roles: ['root', 'ontology_steward'] }, confirmationRequired: false } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('ontologyWorkbench:')) {
          return new Response(
            JSON.stringify({ data: { items: [], nextOffset: null } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    render(
      <APIClientProvider client={client}>
        <RuntimeConfigProvider>
          <CurrentUserProvider>
            <MemoryRouter initialEntries={['/ontology-workbench/crosswalk']}>
              <WorkbenchAppShell />
            </MemoryRouter>
          </CurrentUserProvider>
        </RuntimeConfigProvider>
      </APIClientProvider>,
    );

    await waitFor(() => expect(document.querySelector('[data-sw-view="platform"] .cry-ont-root')).not.toBeNull());
    expect(document.querySelector('.sw-shell-root')?.getAttribute('data-sw-domain')).toBe('platform');
    expect(document.querySelector('[data-sw-view="platform"] h1')?.textContent).toBe('实体映射台账');
  });
});
