import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchAppShell, isBackendFallbackPath, isSignInPath } from '../src/App';
import { APIClient, APIClientProvider, CurrentUserProvider } from '../src/nocobase-compat';
import { DEFAULT_RUNTIME_CONFIG, RuntimeConfigProvider } from '../src/runtime-config';
import {
  SIGNIN_AUTH_TYPE,
  SIGNIN_AUTO_REDIRECT_KEY,
  SIGNIN_DEFAULT_RETURN_TO,
  SIGNIN_EXCHANGE_HTTP_PATH,
  SIGNIN_LOGIN_PATH,
  buildSignInLoginUrl,
  resetSignInExchangeState,
  sanitizeSignInRedirect,
  signInNavigation,
} from '../src/views/SignInView';

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetSignInExchangeState();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderSignInRoute(initialEntry: string, client?: APIClient) {
  const apiClient = client ?? new APIClient();
  return render(
    <APIClientProvider client={apiClient}>
      <RuntimeConfigProvider>
        <CurrentUserProvider>
          <MemoryRouter initialEntries={[initialEntry]}>
            <WorkbenchAppShell />
          </MemoryRouter>
        </CurrentUserProvider>
      </RuntimeConfigProvider>
    </APIClientProvider>,
  );
}

describe('SignIn route helpers & open-redirect protection', () => {
  it('removes /signin* from backend fallback and matches isSignInPath', () => {
    expect(isBackendFallbackPath('/signin')).toBe(false);
    expect(isBackendFallbackPath('/signin/callback')).toBe(false);
    expect(isBackendFallbackPath('/admin')).toBe(true);
    expect(isBackendFallbackPath('/oauth/callback')).toBe(true);
    expect(isSignInPath('/signin')).toBe(true);
    expect(isSignInPath('/signin/oidc')).toBe(true);
    expect(isSignInPath('/hub')).toBe(false);
  });

  it('blocks open redirects and login loop paths, falling back to default return target', () => {
    expect(sanitizeSignInRedirect('//evil.example.com/phish')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('https://evil.example.com/steal')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('http://evil.example.com/steal')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('javascript:alert(1)')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('/signin')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('/signin?redirect=%2Fhub')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('/signin/callback')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('/login')).toBe(SIGNIN_DEFAULT_RETURN_TO);
    expect(sanitizeSignInRedirect('/')).toBe(SIGNIN_DEFAULT_RETURN_TO);

    expect(sanitizeSignInRedirect('/hub')).toBe('/hub');
    expect(sanitizeSignInRedirect('/plm/ipd/projects?tab=flow#top')).toBe('/plm/ipd/projects?tab=flow#top');
    expect(sanitizeSignInRedirect('/hub?oidc_ticket=1&tab=2')).toBe('/hub?tab=2');
  });

  it('builds safe OIDC login URL with encoded returnTo', () => {
    expect(buildSignInLoginUrl('?redirect=%2Fhub%3Ftab%3D1')).toBe(
      `${SIGNIN_LOGIN_PATH}?returnTo=%2Fhub%3Ftab%3D1`,
    );
    expect(buildSignInLoginUrl('?redirect=https%3A%2F%2Fevil.example.com')).toBe(
      `${SIGNIN_LOGIN_PATH}?returnTo=${encodeURIComponent(SIGNIN_DEFAULT_RETURN_TO)}`,
    );
  });
});

describe('SignInView OIDC lifecycle', () => {
  it('exchanges oidc_ticket=1 once with credentials include, persists auth, clears old role, and replaces location', async () => {
    const replaceSpy = vi.spyOn(signInNavigation, 'replace').mockImplementation(() => {});
    const assignSpy = vi.spyOn(signInNavigation, 'assign').mockImplementation(() => {});
    const client = new APIClient();
    client.auth.setRole('stale_legacy_role');

    let exchangeCalls = 0;
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requestedUrls.push(url);
        if (url === SIGNIN_EXCHANGE_HTTP_PATH) {
          exchangeCalls += 1;
          expect(init?.method).toBe('POST');
          expect(init?.credentials).toBe('include');
          return new Response(
            JSON.stringify({
              data: {
                token: 'mock-oidc-jwt-token',
                authenticator: 'custom-oidc-auth',
                user: { id: 'u-42', username: 'alice' },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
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

    renderSignInRoute('/signin?oidc_ticket=1&redirect=%2Fhub%3Ftab%3Doverview', client);

    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith('/hub?tab=overview'));
    expect(exchangeCalls).toBe(1);
    expect(assignSpy).not.toHaveBeenCalled();
    expect(client.auth.getToken()).toBe('mock-oidc-jwt-token');
    expect(client.auth.getAuthenticator()).toBe('custom-oidc-auth');
    expect(client.auth.getRole()).toBeNull();
    expect(requestedUrls.some((u) => u.includes('workbenchShell:bootstrap'))).toBe(false);
  });

  it('falls back to default authenticator and blocks unsafe redirect during ticket exchange', async () => {
    const replaceSpy = vi.spyOn(signInNavigation, 'replace').mockImplementation(() => {});
    const client = new APIClient();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === SIGNIN_EXCHANGE_HTTP_PATH) {
          return new Response(
            JSON.stringify({ data: { token: 'mock-oidc-jwt-2' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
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

    renderSignInRoute('/signin?oidc_complete=1&redirect=%2F%2Fevil.example.com%2Fpwn', client);

    await waitFor(() => expect(replaceSpy).toHaveBeenCalledWith(SIGNIN_DEFAULT_RETURN_TO));
    expect(client.auth.getToken()).toBe('mock-oidc-jwt-2');
    expect(client.auth.getAuthenticator()).toBe(SIGNIN_AUTH_TYPE);
  });

  it('shows clear Chinese error and retry button when ticket exchange fails', async () => {
    const replaceSpy = vi.spyOn(signInNavigation, 'replace').mockImplementation(() => {});
    const assignSpy = vi.spyOn(signInNavigation, 'assign').mockImplementation(() => {});

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === SIGNIN_EXCHANGE_HTTP_PATH) {
          return new Response(
            JSON.stringify({ errors: [{ message: '登录票据已过期' }] }),
            { status: 401, headers: { 'Content-Type': 'application/json' } },
          );
        }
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

    renderSignInRoute('/signin?oidc_ticket=1&redirect=%2Fplm');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('登录票据已过期');
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(assignSpy).not.toHaveBeenCalled();

    const retryBtn = screen.getByRole('button', { name: /使用飞书重新登录/ });
    fireEvent.click(retryBtn);
    expect(assignSpy).toHaveBeenCalledWith(`${SIGNIN_LOGIN_PATH}?returnTo=%2Fplm`);
  });

  it('stays on SignIn card without auto-redirecting on oidc_error and logged_out=1', async () => {
    const assignSpy = vi.spyOn(signInNavigation, 'assign').mockImplementation(() => {});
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

    renderSignInRoute('/signin?oidc_error=access_denied&redirect=%2Fhub');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('您取消了飞书统一认证授权');
    expect(assignSpy).not.toHaveBeenCalled();

    cleanup();
    renderSignInRoute('/signin?logged_out=1');
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('已退出登录');
    expect(assignSpy).not.toHaveBeenCalled();

    const loginBtn = screen.getByRole('button', { name: /使用飞书登录/ });
    fireEvent.click(loginBtn);
    expect(assignSpy).toHaveBeenCalledWith(
      `${SIGNIN_LOGIN_PATH}?returnTo=${encodeURIComponent(SIGNIN_DEFAULT_RETURN_TO)}`,
    );
  });

  it('renders minimal SignIn card on normal /signin without calling bootstrap, and throttles auto-redirect loop via sessionStorage', async () => {
    const assignSpy = vi.spyOn(signInNavigation, 'assign').mockImplementation(() => {});
    const redirected: string[] = [];
    const client = new APIClient({ onUnauthorized: (target) => redirected.push(target) });
    const requestedUrls: string[] = [];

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
        return new Response(JSON.stringify({ errors: [{ message: 'Unauthorized' }] }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    renderSignInRoute('/signin?redirect=%2Finsights', client);

    await waitFor(() => expect(document.querySelector('[data-sw-view="signin"]')).not.toBeNull());
    await waitFor(() =>
      expect(assignSpy).toHaveBeenCalledWith(`${SIGNIN_LOGIN_PATH}?returnTo=%2Finsights`),
    );
    expect(window.sessionStorage.getItem(SIGNIN_AUTO_REDIRECT_KEY)).not.toBeNull();
    expect(requestedUrls.some((u) => u.includes('workbenchShell:bootstrap'))).toBe(false);
    expect(redirected).toEqual([]);

    // Second immediate mount within cooldown must NOT auto-redirect again (anti-loop guard).
    cleanup();
    assignSpy.mockClear();
    renderSignInRoute('/signin?redirect=%2Finsights', client);
    await waitFor(() => expect(document.querySelector('[data-sw-view="signin"]')).not.toBeNull());
    expect(assignSpy).not.toHaveBeenCalled();
  });
});
