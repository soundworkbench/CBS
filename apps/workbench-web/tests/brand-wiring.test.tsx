import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellBootstrap } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import {
  DEFAULT_RUNTIME_CONFIG,
  resolveBrandLogoUrl,
  resolveBrandShortName,
  RuntimeConfigProvider,
  type RuntimeConfig,
} from '../src/runtime-config';
import { WorkbenchAppShell } from '../src/App';

const sampleBootstrap: ShellBootstrap = {
  viewerKey: 'u-brand-1',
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
  ],
  defaultLandingPath: '/hub',
  roleLandingPath: '/hub',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: { count: 0, items: [] },
};

function makeRuntimeConfig(overrides: Partial<RuntimeConfig> = {}): RuntimeConfig {
  return {
    ...DEFAULT_RUNTIME_CONFIG,
    ...overrides,
    assets: {
      staticBaseUrl: overrides.assets?.staticBaseUrl ?? '',
      manifest: overrides.assets?.manifest ?? [],
      mounts: overrides.assets?.mounts ?? {},
    },
  };
}

function stubAppFetch(runtimeConfig: RuntimeConfig) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('workbenchShell:runtimeConfig')) {
        return new Response(JSON.stringify({ data: runtimeConfig }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('auth:check')) {
        return new Response(JSON.stringify({ data: { id: 'u-brand-1', nickname: 'Brand Tester' } }), {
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
      return new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
}

function renderShellWithConfig(runtimeConfig: RuntimeConfig) {
  const client = new APIClient();
  client.auth.setToken('tok-brand');
  client.auth.setRole('member');
  stubAppFetch(runtimeConfig);

  return render(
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
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.history.replaceState({}, '', '/hub');
  document.title = '';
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

describe('runtime-config brand helpers', () => {
  it('resolveBrandShortName returns undefined for default neutral config and blank shortName', () => {
    expect(resolveBrandShortName(DEFAULT_RUNTIME_CONFIG)).toBeUndefined();
    expect(
      resolveBrandShortName(
        makeRuntimeConfig({ organizationId: 'default', shortName: 'Workbench' }),
      ),
    ).toBeUndefined();
    expect(
      resolveBrandShortName(
        makeRuntimeConfig({ organizationId: 'acme', shortName: '   ' }),
      ),
    ).toBeUndefined();
    expect(
      resolveBrandShortName(
        makeRuntimeConfig({ organizationId: 'acme', shortName: '  Acme  ' }),
      ),
    ).toBe('Acme');
  });

  it('resolveBrandLogoUrl prioritizes mounts.brandLogo, falls back to mounts.favicon, and rejects unsafe or external URLs', () => {
    expect(resolveBrandLogoUrl(DEFAULT_RUNTIME_CONFIG)).toBeUndefined();

    expect(
      resolveBrandLogoUrl(
        makeRuntimeConfig({
          assets: {
            staticBaseUrl: '',
            manifest: [],
            mounts: {
              brandLogo: '/org-assets/brand-logo.svg',
              favicon: '/org-assets/favicon.svg',
            },
          },
        }),
      ),
    ).toBe('/org-assets/brand-logo.svg');

    expect(
      resolveBrandLogoUrl(
        makeRuntimeConfig({
          assets: {
            staticBaseUrl: '',
            manifest: [],
            mounts: {
              brandLogo: '',
              favicon: '/org-assets/favicon.svg',
            },
          },
        }),
      ),
    ).toBe('/org-assets/favicon.svg');

    const unsafeUrls = [
      '',
      '   ',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:image/svg+xml,<svg/>',
      'https://cdn.example.com/brand/logo.svg',
      'http://localhost:8080/logo.svg',
      '//cdn.example.com/brand/logo.svg',
      '/org-assets/../secret.svg',
      '/org-assets/logo with space.svg',
      '/org-assets/logo<script>.svg',
      '/org-assets/logo\\evil.svg',
    ];

    for (const bad of unsafeUrls) {
      expect(
        resolveBrandLogoUrl(
          makeRuntimeConfig({
            assets: {
              staticBaseUrl: '',
              manifest: [],
              mounts: { brandLogo: bad },
            },
          }),
        ),
        `expected reject for ${JSON.stringify(bad)}`,
      ).toBeUndefined();
    }

    // Discards unsafe brandLogo and falls back to safe same-origin favicon
    expect(
      resolveBrandLogoUrl(
        makeRuntimeConfig({
          assets: {
            staticBaseUrl: '',
            manifest: [],
            mounts: {
              brandLogo: 'javascript:alert(1)',
              favicon: '/org-assets/safe-favicon.svg',
            },
          },
        }),
      ),
    ).toBe('/org-assets/safe-favicon.svg');
  });
});

describe('WorkbenchAppShell brand wiring', () => {
  it('passes organization shortName and mounts.brandLogo to WorkbenchShell', async () => {
    const orgConfig = makeRuntimeConfig({
      organizationId: 'acme-org',
      brandName: 'Acme Workbench',
      shortName: 'Acme',
      versionFingerprint: 'aaaa1111bbbb2222',
      assets: {
        staticBaseUrl: '/org-assets',
        manifest: [],
        mounts: {
          brandLogo: '/org-assets/acme-logo.svg',
          favicon: '/org-assets/acme-favicon.svg',
        },
      },
    });

    renderShellWithConfig(orgConfig);

    await waitFor(() => {
      const logoImg = document.querySelector<HTMLImageElement>('.sw-team-switcher img.sw-team-mark');
      expect(logoImg?.getAttribute('src')).toBe('/org-assets/acme-logo.svg');
    }, { timeout: 10000 });

    const brandSpan = document.querySelector('.sw-team-switcher .sw-team-brand');
    expect(brandSpan?.textContent).toBe('Acme');
    await waitFor(() => expect(document.title).toBe('经营工作台 · Acme'), { timeout: 10000 });
  });

  it('falls back to mounts.favicon when mounts.brandLogo is absent', async () => {
    const orgConfig = makeRuntimeConfig({
      organizationId: 'acme-org',
      brandName: 'Acme Workbench',
      shortName: 'Acme',
      versionFingerprint: 'cccc3333dddd4444',
      assets: {
        staticBaseUrl: '/org-assets',
        manifest: [],
        mounts: {
          favicon: '/org-assets/acme-favicon.svg',
        },
      },
    });

    renderShellWithConfig(orgConfig);

    await waitFor(() => {
      const logoImg = document.querySelector<HTMLImageElement>('.sw-team-switcher img.sw-team-mark');
      expect(logoImg?.getAttribute('src')).toBe('/org-assets/acme-favicon.svg');
    }, { timeout: 10000 });
  });

  it('omits brandShortName prefix on default neutral config and discards unsafe external/script brandLogo', async () => {
    const neutralWithUnsafeLogo = makeRuntimeConfig({
      organizationId: 'default',
      brandName: 'Workbench',
      shortName: 'Workbench',
      versionFingerprint: 'eeee5555ffff6666',
      assets: {
        staticBaseUrl: '',
        manifest: [],
        mounts: {
          brandLogo: 'https://evil.example.com/logo.svg',
          favicon: 'javascript:alert(1)',
        },
      },
    });

    renderShellWithConfig(neutralWithUnsafeLogo);

    await waitFor(() => expect(document.querySelector('.sw-team-switcher')).not.toBeNull(), { timeout: 10000 });
    expect(document.querySelector('.sw-team-switcher .sw-team-brand')).toBeNull();
    expect(document.querySelector('.sw-team-switcher img.sw-team-mark')).toBeNull();
    expect(document.querySelector('.sw-team-switcher svg.sw-team-mark')).not.toBeNull();
    await waitFor(() => expect(document.title).toBe('经营工作台 - Workbench'), { timeout: 10000 });
  });
});
