// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WorkbenchShellClient, { type ClientHost, workbenchRegistry } from '../src/client';
import {
  BOOTSTRAP_CACHE_KEY,
  BOOTSTRAP_CACHE_TTL_MS,
  clearBootstrapCache,
  credentialFingerprint,
  readBootstrapCache,
  sha256Hex,
  writeBootstrapCache,
} from '../src/client/bootstrap-cache';
import type { HostProfile } from '../src/client/viewer';
import type { ShellBootstrap } from '../src/shared/registration';
import { hostProfile } from './host-client';

const adminSession: ShellBootstrap = {
  viewerKey: 'u-100',
  roles: ['root'],
  domains: [
    { id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub', menus: [{ key: 'hub-home', label: 'Overview', path: '/hub' }] },
    { id: 'rd', shortName: 'R&D', group: 'core-process', basePath: '/rd', menus: [{ key: 'rd-home', label: 'Projects', path: '/rd/ipd/projects' }] },
  ],
  defaultLandingPath: '/hub',
  preferences: { defaultHome: null, favorites: [], theme: 'light' },
  pending: { count: 1, items: [{ id: 't1', label: 'Review gate', path: '/rd/ipd/projects', count: 1 }] },
};

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

it('computes RFC FIPS-180-4 SHA-256 and never persists plaintext tokens or PII in sessionStorage', () => {
  expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const authA = { getToken: () => 'secret-jwt-token-alpha-999', getRole: () => 'root', authenticator: 'oidc' };
  const authB = { getToken: () => 'secret-jwt-token-beta-888', getRole: () => 'root', authenticator: 'oidc' };
  const authRoleChanged = { getToken: () => 'secret-jwt-token-alpha-999', getRole: () => 'member', authenticator: 'oidc' };
  const authSourceChanged = { getToken: () => 'secret-jwt-token-alpha-999', getRole: () => 'root', authenticator: 'basic' };

  const fpA = credentialFingerprint(authA);
  expect(fpA).toMatch(/^[0-9a-f]{64}$/);
  expect(fpA).not.toBe(credentialFingerprint(authB));
  expect(fpA).not.toBe(credentialFingerprint(authRoleChanged));
  expect(fpA).not.toBe(credentialFingerprint(authSourceChanged));

  expect(writeBootstrapCache(authA, adminSession, 1000)).toBe(true);
  const raw = window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY);
  expect(raw).toBeTruthy();
  expect(raw).not.toContain('secret-jwt-token-alpha-999');
  expect(raw).toContain(fpA!);

  // Exact match reads back cleanly; mismatched role/authenticator/token or expired TTL immediately clears cache.
  expect(readBootstrapCache(authA, 2000)?.viewerKey).toBe('u-100');
  expect(readBootstrapCache(authRoleChanged, 2000)).toBeNull();
  expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();

  expect(writeBootstrapCache(authA, adminSession, 1000)).toBe(true);
  expect(readBootstrapCache(authA, 1000 + BOOTSTRAP_CACHE_TTL_MS + 1)).toBeNull();
  expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
});

async function mountShellWithBootstrap({
  pathname = '/rd',
  token = 'tok-user-a',
  role = 'root',
  authenticator = 'oidc',
  profileUser = { id: 'u-100', roles: [{ name: 'root' }], nickname: 'Real Name' },
  preloadCache = true,
}: {
  pathname?: string;
  token?: string | null;
  role?: string | null;
  authenticator?: string | null;
  profileUser?: { id: string; roles: Array<{ name: string }>; nickname?: string };
  preloadCache?: boolean;
} = {}) {
  let currentToken = token;
  let currentRole = role;
  let currentAuth = authenticator;
  const eventBus = new EventTarget();
  let resolveBootstrap!: (value: unknown) => void;
  let rejectBootstrap!: (err: unknown) => void;
  let bootstrapCalls = 0;

  const auth = {
    get authenticator() { return currentAuth; },
    getToken: () => currentToken,
    getRole: () => currentRole,
    setToken(next: string | null) {
      currentToken = next;
      eventBus.dispatchEvent(new Event('auth:tokenChanged'));
    },
    setRole(next: string | null) { currentRole = next; },
    setAuthenticator(next: string | null) { currentAuth = next; },
  };

  if (preloadCache && currentToken) {
    writeBootstrapCache(auth, adminSession);
  }

  let profileData = { data: { data: profileUser }, loading: true, error: undefined as unknown };
  const profileContext: HostProfile = {
    get data() { return profileData.data; },
    get loading() { return profileData.loading; },
    get error() { return profileData.error; },
    async refreshAsync() {
      profileData = { data: { data: profileUser }, loading: false, error: undefined };
    },
  };

  const request = vi.fn(async (options: { url: string; method: 'get' | 'post' }) => {
    if (options.url === 'workbenchShell:bootstrap') {
      bootstrapCalls++;
      return {
        data: {
          data: await new Promise((resolve, reject) => {
            resolveBootstrap = resolve;
            rejectBootstrap = reject;
          }),
        },
        status: 200,
      };
    }
    if (options.url === 'auth:signOut') {
      return { data: { data: { ok: true } }, status: 200 };
    }
    return { data: { data: {} }, status: 200 };
  });

  let Provider: React.ComponentType<React.PropsWithChildren> = React.Fragment;
  const host: ClientHost = {
    eventBus,
    flowEngine: { context: { user: { id: profileUser.id } } },
    apiClient: { auth, request },
    router: {
      add: vi.fn(),
      router: {
        navigate: vi.fn(async () => {}),
        state: { location: { pathname, search: '', hash: '' } },
        subscribe: () => () => {},
      },
    },
    addProvider(component) { Provider = component; },
    addComponents: vi.fn(),
  };

  await Object.assign(new WorkbenchShellClient(), { app: host }).load();

  function App() {
    return (
      <hostProfile.Provider value={profileContext}>
        <Provider>
          <div data-testid="page-body">RD Page Content</div>
        </Provider>
      </hostProfile.Provider>
    );
  }

  const view = render(<App />);
  return {
    view,
    auth,
    rerender: () => view.rerender(<App />),
    resolveBootstrap: (value: unknown) => resolveBootstrap(value),
    rejectBootstrap: (err: unknown) => rejectBootstrap(err),
    setProfileReady: () => {
      profileData = { data: { data: profileUser }, loading: false, error: undefined };
      view.rerender(<App />);
    },
    getBootstrapCalls: () => bootstrapCalls,
  };
}

it('hydrates warm reload synchronously with 0 blocking loader frames and holds displayIdentity until live verification', async () => {
  const ctx = await mountShellWithBootstrap({ preloadCache: true });

  // First paint immediately shows the shell frame without any blocking "Loading workbench" overlay.
  expect(document.querySelector('.sw-shell-root[data-sw-domain="rd"]')).toBeTruthy();
  expect(document.querySelector('.sw-bootstrap')).toBeNull();
  expect(document.body.textContent).not.toContain('Loading workbench');
  expect(document.body.textContent).not.toContain('正在加载工作台');

  // Hard security redline: displayIdentity, viewerV1 and business children must NOT mount before live verification.
  expect(workbenchRegistry.identityV1?.capture()).toBeNull();
  expect(workbenchRegistry.viewerV1?.getSnapshot()).toBeNull();
  expect(screen.queryByTestId('page-body')).toBeNull();

  // Complete live bootstrap + host profile verification.
  await act(async () => {
    ctx.resolveBootstrap(adminSession);
    ctx.setProfileReady();
  });

  await waitFor(() => {
    expect(workbenchRegistry.viewerV1?.getSnapshot()?.viewerKey).toBe('u-100');
    expect(screen.getByTestId('page-body')).toBeTruthy();
  });
  expect(document.querySelector('.sw-bootstrap')).toBeNull();
  expect(ctx.getBootstrapCalls()).toBe(1);
});

it('immediately evicts cache and falls back to unauthorized on background 401', async () => {
  const ctx = await mountShellWithBootstrap({ preloadCache: true });
  expect(document.querySelector('.sw-shell-root')).toBeTruthy();
  expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeTruthy();

  await act(async () => {
    ctx.rejectBootstrap({ response: { status: 401 }, config: { method: 'get' } });
  });

  await waitFor(() => {
    expect(document.querySelector('.sw-shell-root')).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });
  expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
  expect(workbenchRegistry.viewerV1?.getSnapshot()).toBeNull();
});

it('immediately evicts cache when background bootstrap returns a mismatched viewerKey', async () => {
  const ctx = await mountShellWithBootstrap({ preloadCache: true });
  expect(document.querySelector('.sw-shell-root')).toBeTruthy();

  await act(async () => {
    ctx.resolveBootstrap({ ...adminSession, viewerKey: 'u-different-999' });
  });

  await waitFor(() => {
    expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
    expect(document.querySelector('.sw-shell-root')).toBeNull();
  });
  expect(workbenchRegistry.viewerV1?.getSnapshot()).toBeNull();
});

it('synchronously clears cache and isolates frames on credential switch or sign-out', async () => {
  const ctx = await mountShellWithBootstrap({ preloadCache: true });
  expect(document.querySelector('.sw-shell-root')).toBeTruthy();
  expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeTruthy();

  await act(async () => {
    ctx.auth.setToken('tok-user-b');
  });

  expect(window.sessionStorage.getItem(BOOTSTRAP_CACHE_KEY)).toBeNull();
  expect(document.querySelector('.sw-shell-root')).toBeNull();
  clearBootstrapCache();
});
