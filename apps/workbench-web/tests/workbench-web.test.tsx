import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOOTSTRAP_CACHE_KEY,
  writeBootstrapCache,
} from '../../../plugins/workbench-shell/src/client/bootstrap-cache';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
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

  it('aborts chunked 401 JSON response mid-body with AbortError and zero auth side effects', async () => {
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    client.auth.setToken('tok-active-json');
    client.auth.setRole('member');
    client.auth.setAuthenticator('basic');
    writeBootstrapCache(client.auth, sampleBootstrap);

    let authChangedCount = 0;
    const onAuthChanged = () => {
      authChangedCount += 1;
    };
    window.addEventListener('sw:workbench-auth-changed', onAuthChanged);

    let resolveBodyReading!: () => void;
    const bodyReadingStarted = new Promise<void>((resolve) => {
      resolveBodyReading = resolve;
    });

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(encoder.encode('{"errors":'));
          resolveBodyReading();
          init?.signal?.addEventListener(
            'abort',
            () => {
              streamController.error(
                init.signal?.reason ?? new DOMException('Aborted', 'AbortError'),
              );
            },
            { once: true },
          );
        },
      });
      return new Response(stream, {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const abortController = new AbortController();
      const pending = client.get('workbenchShell:bootstrap', { signal: abortController.signal });
      await bodyReadingStarted;
      abortController.abort();

      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(client.auth.getToken()).toBe('tok-active-json');
      expect(client.auth.getRole()).toBe('member');
      expect(client.auth.getAuthenticator()).toBe('basic');
      expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).not.toBeNull();
      expect(authChangedCount).toBe(0);
      expect(redirected).toEqual([]);
    } finally {
      window.removeEventListener('sw:workbench-auth-changed', onAuthChanged);
    }
  });

  it('aborts chunked 401 non-JSON text response mid-body with AbortError and zero auth side effects', async () => {
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    client.auth.setToken('tok-active-text');
    client.auth.setRole('member');
    client.auth.setAuthenticator('basic');
    writeBootstrapCache(client.auth, sampleBootstrap);

    let authChangedCount = 0;
    const onAuthChanged = () => {
      authChangedCount += 1;
    };
    window.addEventListener('sw:workbench-auth-changed', onAuthChanged);

    let resolveBodyReading!: () => void;
    const bodyReadingStarted = new Promise<void>((resolve) => {
      resolveBodyReading = resolve;
    });

    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(encoder.encode('Unauthorized: '));
          resolveBodyReading();
          init?.signal?.addEventListener(
            'abort',
            () => {
              streamController.error(
                init.signal?.reason ?? new DOMException('Aborted', 'AbortError'),
              );
            },
            { once: true },
          );
        },
      });
      return new Response(stream, {
        status: 401,
        headers: { 'Content-Type': 'text/plain' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    try {
      const abortController = new AbortController();
      const pending = client.get('workbenchShell:bootstrap', { signal: abortController.signal });
      await bodyReadingStarted;
      abortController.abort();

      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(client.auth.getToken()).toBe('tok-active-text');
      expect(client.auth.getRole()).toBe('member');
      expect(client.auth.getAuthenticator()).toBe('basic');
      expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).not.toBeNull();
      expect(authChangedCount).toBe(0);
      expect(redirected).toEqual([]);
    } finally {
      window.removeEventListener('sw:workbench-auth-changed', onAuthChanged);
    }
  });

  it('preserves normal 401 auth cleanup, emitAuthChanged, and /signin redirect when not aborted (and respects skipAuth)', async () => {
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    client.auth.setToken('tok-normal-401');
    client.auth.setRole('member');
    client.auth.setAuthenticator('basic');
    writeBootstrapCache(client.auth, sampleBootstrap);

    let authChangedCount = 0;
    const onAuthChanged = () => {
      authChangedCount += 1;
    };
    window.addEventListener('sw:workbench-auth-changed', onAuthChanged);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    try {
      await expect(client.get('workbenchShell:bootstrap', { skipAuth: true })).rejects.toMatchObject({ status: 401 });
      expect(client.auth.getToken()).toBe('tok-normal-401');
      expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).not.toBeNull();
      expect(authChangedCount).toBe(0);
      expect(redirected).toEqual([]);

      await expect(client.get('workbenchShell:bootstrap')).rejects.toMatchObject({ status: 401 });
      expect(client.auth.getToken()).toBeNull();
      expect(client.auth.getRole()).toBeNull();
      expect(client.auth.getAuthenticator()).toBeNull();
      expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
      expect(authChangedCount).toBe(1);
      expect(redirected).toHaveLength(1);
      expect(redirected[0]).toMatch(/^\/signin\?redirect=/);
    } finally {
      window.removeEventListener('sw:workbench-auth-changed', onAuthChanged);
    }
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

  it('returns a real Blob with preserved bytes and content-type for responseType: "blob" without calling text() or json()', async () => {
    const client = new APIClient();
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const textSpy = vi.fn();
    const jsonSpy = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const res = new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=60' },
        });
        res.text = textSpy;
        res.json = jsonSpy;
        return res;
      }),
    );

    const response = await client.request<Blob>({
      url: 'insightsWorkbench:productImage',
      method: 'get',
      responseType: 'blob',
    });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.headers['cache-control']).toBe('private, max-age=60');
    expect(Object.prototype.toString.call(response.data)).toBe('[object Blob]');
    expect(response.data.constructor.name).toBe('Blob');
    expect(response.data.size).toBe(pngBytes.byteLength);
    expect(response.data.type).toBe('image/png');
    expect(new Uint8Array(await response.data.arrayBuffer())).toEqual(pngBytes);
    expect(textSpy).not.toHaveBeenCalled();
    expect(jsonSpy).not.toHaveBeenCalled();
  });

  it('returns an ArrayBuffer with preserved bytes for responseType: "arraybuffer" without calling text() or json()', async () => {
    const client = new APIClient();
    const binaryBytes = new Uint8Array([0x00, 0xff, 0x10, 0x20, 0x7f, 0x80]);
    const textSpy = vi.fn();
    const jsonSpy = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const res = new Response(binaryBytes, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
        res.text = textSpy;
        res.json = jsonSpy;
        return res;
      }),
    );

    const response = await client.request<ArrayBuffer>({
      url: 'files:download',
      method: 'get',
      responseType: 'arraybuffer',
    });

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/octet-stream');
    expect(response.data).toBeInstanceOf(ArrayBuffer);
    expect(new Uint8Array(response.data)).toEqual(binaryBytes);
    expect(textSpy).not.toHaveBeenCalled();
    expect(jsonSpy).not.toHaveBeenCalled();
  });

  it('preserves JSON, text, and non-ok error handling unchanged (including error responses on blob requests)', async () => {
    const client = new APIClient();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('ok:json')) {
          return new Response(JSON.stringify({ ok: true, count: 3 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('ok:text')) {
          return new Response('plain-payload', {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        return new Response(JSON.stringify({ errors: [{ message: 'Not Found' }] }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    const jsonRes = await client.get<{ ok: boolean; count: number }>('ok:json');
    expect(jsonRes.status).toBe(200);
    expect(jsonRes.data).toEqual({ ok: true, count: 3 });

    const textRes = await client.get<string>('ok:text');
    expect(textRes.status).toBe(200);
    expect(textRes.data).toBe('plain-payload');

    await expect(
      client.request({ url: 'missing:image', method: 'get', responseType: 'blob' }),
    ).rejects.toMatchObject({
      status: 404,
      response: {
        status: 404,
        data: { errors: [{ message: 'Not Found' }] },
      },
    });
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
        rd: { displayTitle: '产品工作台', displayName: 'Fallback RD', shortName: '产品', order: 0, enabled: true },
        hub: { displayName: 'Operations', shortName: 'Ops', order: 1, enabled: true },
      },
      landingByRole: {
        member: 'rd',
      },
    };
    const next = applyRuntimeConfigToBootstrap(sampleBootstrap, cfg);
    expect(next.domains.map((d) => d.id)).toEqual(['rd', 'hub']);
    expect(next.domains[0]?.displayTitle).toBe('产品工作台');
    expect(next.domains[0]?.shortName).toBe('产品');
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
  it('identifies only /admin* and /oauth* as backend fallback routes (handling /signin in workbench-web)', () => {
    expect(isBackendFallbackPath('/admin')).toBe(true);
    expect(isBackendFallbackPath('/admin/settings/users')).toBe(true);
    expect(isBackendFallbackPath('/signin')).toBe(false);
    expect(isBackendFallbackPath('/signin/callback')).toBe(false);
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

    await waitFor(() => expect(document.querySelector('[data-sw-view="hub"]')).not.toBeNull(), { timeout: 10000 });
    await waitFor(() => expect(document.querySelector('[data-sw-view="hub"] .sw-page-header')).not.toBeNull(), { timeout: 10000 });
    expect(workbenchRegistry.getSnapshot().find(entry => entry.id === 'hub')?.prefetch).toBeTypeOf('function');
    await waitFor(() => expect(document.title).toContain('Custom'), { timeout: 10000 });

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

    await waitFor(() => expect(document.querySelector('[data-sw-view="platform"]')).not.toBeNull(), { timeout: 10000 });
    await waitFor(() => expect(document.querySelector('[data-sw-view="platform"] .cry-ont-root')).not.toBeNull(), { timeout: 10000 });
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

    await waitFor(() => expect(document.querySelector('[data-sw-view="platform"] .cry-ont-root')).not.toBeNull(), { timeout: 10000 });
    expect(document.querySelector('.sw-shell-root')?.getAttribute('data-sw-domain')).toBe('platform');
    expect(document.querySelector('[data-sw-view="platform"] h1')?.textContent).toBe('实体映射台账');
  });
});

describe('bootstrap SWR stability and cold-start recovery', () => {
  it('reuses ownerRef on same-viewerKey SWR revalidation without invalidating or aborting in-flight viewer requests', async () => {
    const client = new APIClient();
    client.auth.setToken('tok-swr-same');
    client.auth.setRole('member');
    writeBootstrapCache(client.auth, sampleBootstrap);

    let resolveBootstrap!: (res: Response) => void;
    const bootstrapPromise = new Promise<Response>((resolve) => {
      resolveBootstrap = resolve;
    });

    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('workbenchShell:bootstrap')) {
          return bootstrapPromise;
        }
        if (url.includes('workbenchShell:runtimeConfig')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: DEFAULT_RUNTIME_CONFIG }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        if (url.includes('auth:check')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: { id: 'u-1', nickname: 'Alice' } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        if (url.includes('hubWorkbench:summary')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: { updatedAt: '2026-01-01T00:00:00Z', entries: [] } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        if (url.includes('hubWorkbench:build')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: { stages: {} } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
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

    // Initial render immediately hydrates from SWR cache and publishes viewerV1.
    await waitFor(() => expect(workbenchRegistry.viewerV1?.getSnapshot()?.viewerKey).toBe('u-1'));
    const initialViewer = workbenchRegistry.viewerV1!.getSnapshot()!;
    const inFlightSignal = initialViewer.signal;
    const handle = workbenchRegistry.identityV1!.capture();
    expect(handle).not.toBeNull();
    expect(inFlightSignal.aborted).toBe(false);

    const subscriber = vi.fn();
    const unsubscribe = workbenchRegistry.viewerV1!.subscribe(subscriber);

    // SWR background revalidation returns updated bootstrap for the SAME viewerKey.
    await act(async () => {
      resolveBootstrap(
        new Response(
          JSON.stringify({
            data: { ...sampleBootstrap, pending: { count: 2, items: [] } },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });

    await waitFor(() => expect(document.querySelector('.sw-inbox-trigger .sw-badge')?.textContent).toBe('2'));
    // In-flight signal and identity handle MUST stay intact (no invalidate storm).
    expect(inFlightSignal.aborted).toBe(false);
    expect(handle!()).toBe(true);
    expect(workbenchRegistry.viewerV1?.getSnapshot()).toBe(initialViewer);
    expect(subscriber).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('rotates ownerRef and invalidates previous viewer signal when viewerKey changes', async () => {
    const client = new APIClient();
    client.auth.setToken('tok-user-switch');
    client.auth.setRole('member');
    writeBootstrapCache(client.auth, sampleBootstrap);

    let resolveBootstrap!: (res: Response) => void;
    const bootstrapPromise = new Promise<Response>((resolve) => {
      resolveBootstrap = resolve;
    });

    let bootstrapCall = 0;
    let activeUserId = 'u-1';
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('workbenchShell:bootstrap')) {
          bootstrapCall++;
          if (bootstrapCall === 1) return bootstrapPromise;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                data: { ...sampleBootstrap, viewerKey: activeUserId },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
          );
        }
        if (url.includes('workbenchShell:runtimeConfig')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: DEFAULT_RUNTIME_CONFIG }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        if (url.includes('auth:check')) {
          return Promise.resolve(
            new Response(JSON.stringify({ data: { id: activeUserId, nickname: activeUserId } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ data: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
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

    await waitFor(() => expect(workbenchRegistry.viewerV1?.getSnapshot()?.viewerKey).toBe('u-1'));
    const previousViewer = workbenchRegistry.viewerV1!.getSnapshot()!;
    const previousSignal = previousViewer.signal;
    expect(previousSignal.aborted).toBe(false);

    // Server returns a different viewerKey (e.g. session rotated to u-2) and auth switches to u-2.
    activeUserId = 'u-2';
    await act(async () => {
      resolveBootstrap(
        new Response(
          JSON.stringify({
            data: { ...sampleBootstrap, viewerKey: 'u-2' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });

    await waitFor(() => expect(previousSignal.aborted).toBe(true));

    // When auth updates to the new account token, a fresh owner publishes viewer u-2 with a live signal.
    act(() => {
      client.auth.setToken('tok-user-switch-2');
    });
    await waitFor(() => expect(workbenchRegistry.viewerV1?.getSnapshot()?.viewerKey).toBe('u-2'));
    const nextViewer = workbenchRegistry.viewerV1!.getSnapshot()!;
    expect(nextViewer).not.toBe(previousViewer);
    expect(nextViewer.signal.aborted).toBe(false);
  });

  it('runs bounded backoff retries on cold-start bootstrap outage, renders WorkbenchError, and recovers on retry', async () => {
    vi.useFakeTimers();
    try {
      const client = new APIClient();
      client.auth.setToken('tok-cold-fail');
      client.auth.setRole('member');
      expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();

      let bootstrapAttempts = 0;
      let shouldRecover = false;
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
            return new Response(JSON.stringify({ data: { id: 'u-1', nickname: 'Alice' } }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          if (url.includes('workbenchShell:bootstrap')) {
            bootstrapAttempts++;
            if (!shouldRecover) {
              return new Response(JSON.stringify({ errors: [{ message: 'Service Unavailable' }] }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
              });
            }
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

      // Initial attempt + 3 bounded backoff retries (1s, 2s, 4s) = 4 total attempts.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(bootstrapAttempts).toBe(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
      expect(bootstrapAttempts).toBe(2);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(bootstrapAttempts).toBe(3);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4000);
      });
      expect(bootstrapAttempts).toBe(4);

      // Retries exhausted -> visible WorkbenchError with Retry button (no further automatic retries).
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain('工作台暂时无法连接');
      const retryButton = screen.getByRole('button', { name: '重试' });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(bootstrapAttempts).toBe(4);

      // Click Retry after backend recovers -> shell mounts cleanly.
      shouldRecover = true;
      await act(async () => {
        fireEvent.click(retryButton);
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(bootstrapAttempts).toBe(5);
      expect(document.querySelector('.sw-shell-root[data-sw-domain="hub"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
