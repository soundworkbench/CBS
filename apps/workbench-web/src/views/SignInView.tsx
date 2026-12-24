import React, { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { oidc } from '../../../../org/default/organization.json';
import { localReturnUrl, relativeReturnUrl } from '../../../../plugins/auth-oidc/src/return-url';
import { useAPIClient, type APIClient } from '../nocobase-compat';
import { resolveBrandLogoUrl, resolveBrandShortName, useRuntimeConfig } from '../runtime-config';
import './SignInView.css';

export const SIGNIN_AUTH_TYPE = oidc.authType;
export const SIGNIN_LOGIN_PATH = `/api/${oidc.resourceName}:login`;
export const SIGNIN_EXCHANGE_HTTP_PATH = `/api/${oidc.resourceName}:exchange`;
export const SIGNIN_DEFAULT_RETURN_TO = oidc.defaultReturnTo || '/workbench';
export const SIGNIN_AUTO_REDIRECT_KEY = 'sw.signin.auto_redirect_at';
export const SIGNIN_AUTO_REDIRECT_COOLDOWN_MS = 15_000;

export const signInNavigation = {
  assign(url: string): void {
    if (typeof window !== 'undefined' && window.location) {
      window.location.assign(url);
    }
  },
  replace(url: string): void {
    if (typeof window !== 'undefined' && window.location) {
      window.location.replace(url);
    }
  },
};

export interface SignInExchangeResult {
  ok: boolean;
  targetPath?: string;
  token?: string;
  authenticator?: string;
  errorMessage?: string;
}

const KNOWN_ERROR_MESSAGES: Record<string, string> = {
  access_denied: '您取消了飞书统一认证授权，请重试。',
  oidc_error: '统一认证返回异常，请稍后重试。',
  invalid_request: '认证请求参数无效，请联系管理员检查配置。',
  server_error: '统一认证服务暂时不可用，请稍后重试。',
  OIDC_ACCESS_DENIED: '当前账号暂未开通访问权限，请联系管理员处理。',
};

let inFlightExchange: Promise<SignInExchangeResult> | null = null;
let inFlightSearch: string | null = null;

export function resetSignInExchangeState(): void {
  inFlightExchange = null;
  inFlightSearch = null;
}

export function sanitizeSignInRedirect(
  raw: string | null | undefined,
  fallback = SIGNIN_DEFAULT_RETURN_TO,
): string {
  const url = localReturnUrl(raw);
  if (!url) return fallback;
  for (const key of ['oidc_complete', 'oidc_ticket', 'oidc_error']) {
    if (url.searchParams.has(key)) url.searchParams.delete(key);
  }
  const pathname = url.pathname;
  if (
    pathname === '/signin' ||
    pathname.startsWith('/signin/') ||
    pathname === '/login' ||
    pathname.startsWith('/login/')
  ) {
    return fallback;
  }
  if (
    (pathname === '/' || pathname === '/admin' || pathname === '/admin/') &&
    !['manage', 'nocobase_admin'].some((key) => url.searchParams.getAll(key).includes('1'))
  ) {
    return fallback;
  }
  return relativeReturnUrl(url);
}

export function hasSignInExchangeSignal(search: string): boolean {
  if (!search) return false;
  const params = new URLSearchParams(search);
  if (params.get('oidc_ticket') === '1' || params.get('oidc_complete') === '1') {
    return true;
  }
  const redirectParam = params.get('redirect');
  return localReturnUrl(redirectParam)?.searchParams.get('oidc_complete') === '1';
}

export function buildSignInLoginUrl(search: string, fallback = SIGNIN_DEFAULT_RETURN_TO): string {
  const params = new URLSearchParams(search || '');
  const safeTarget = sanitizeSignInRedirect(params.get('redirect'), fallback);
  return `${SIGNIN_LOGIN_PATH}?returnTo=${encodeURIComponent(safeTarget)}`;
}

export function mapOidcErrorMessage(code: string | null): string | null {
  if (!code || !code.trim()) return null;
  return KNOWN_ERROR_MESSAGES[code.trim()] || '飞书统一认证登录失败，请稍后重试或联系管理员。';
}

function readAutoRedirectTimestamp(): number | null {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return null;
    const raw = window.sessionStorage.getItem(SIGNIN_AUTO_REDIRECT_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeAutoRedirectTimestamp(nowMs: number): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(SIGNIN_AUTO_REDIRECT_KEY, String(nowMs));
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function clearAutoRedirectTimestamp(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.removeItem(SIGNIN_AUTO_REDIRECT_KEY);
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function extractExchangeError(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (Array.isArray(record.errors) && record.errors.length > 0) {
    const first = record.errors[0] as Record<string, unknown> | undefined;
    if (typeof first?.message === 'string' && first.message.trim()) {
      return first.message.trim();
    }
  }
  if (typeof record.message === 'string' && record.message.trim()) {
    return record.message.trim();
  }
  return null;
}

export function exchangeOidcTicketOnce(
  search: string,
  apiClient: APIClient,
): Promise<SignInExchangeResult> {
  if (!hasSignInExchangeSignal(search)) {
    return Promise.resolve({ ok: false });
  }

  if (inFlightSearch === search && inFlightExchange) {
    return inFlightExchange;
  }

  inFlightSearch = search;
  inFlightExchange = (async () => {
    const params = new URLSearchParams(search);
    const targetPath = sanitizeSignInRedirect(params.get('redirect'), SIGNIN_DEFAULT_RETURN_TO);

    try {
      const response = await fetch(SIGNIN_EXCHANGE_HTTP_PATH, {
        method: 'POST',
        credentials: 'include',
        headers: { Accept: 'application/json' },
      });

      let raw: unknown = null;
      try {
        raw = await response.json();
      } catch {
        raw = null;
      }

      if (!response.ok) {
        return {
          ok: false,
          errorMessage:
            extractExchangeError(raw) || '登录票据已失效或已使用，请重新使用飞书登录。',
        };
      }

      const rawRecord = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      const payload =
        rawRecord.data && typeof rawRecord.data === 'object'
          ? (rawRecord.data as Record<string, unknown>)
          : rawRecord;
      const token = typeof payload.token === 'string' && payload.token.trim() ? payload.token.trim() : undefined;
      const authenticator =
        typeof payload.authenticator === 'string' && payload.authenticator.trim()
          ? payload.authenticator.trim()
          : SIGNIN_AUTH_TYPE;

      if (!token) {
        return {
          ok: false,
          errorMessage: '登录票据换取失败，请重新使用飞书登录。',
        };
      }

      apiClient.auth.applySignIn(token, authenticator);
      clearAutoRedirectTimestamp();
      signInNavigation.replace(targetPath);

      return {
        ok: true,
        targetPath,
        token,
        authenticator,
      };
    } catch {
      return {
        ok: false,
        errorMessage: '网络连接异常，登录票据换取失败，请重新使用飞书登录。',
      };
    }
  })();

  return inFlightExchange;
}

function ShieldIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2L4 5.5V11.5C4 16.7 7.4 21.3 12 22.8C16.6 21.3 20 16.7 20 11.5V5.5L12 2Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 12.2L10.9 14.6L15.8 9.6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BrandFallbackMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="3" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="3" y="13" width="8" height="8" rx="2" stroke="currentColor" strokeWidth="1.8" />
      <rect x="13" y="13" width="8" height="8" rx="2" fill="currentColor" opacity="0.22" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  );
}

export default function SignInView() {
  const apiClient = useAPIClient();
  const runtimeConfig = useRuntimeConfig();
  const location = useLocation();
  const search = location.search || '';

  const {
    shouldExchange,
    urlErrorMessage,
    isLoggedOut,
    isManual,
    loginUrl,
  } = useMemo(() => {
    const params = new URLSearchParams(search);
    return {
      shouldExchange: hasSignInExchangeSignal(search),
      urlErrorMessage: mapOidcErrorMessage(params.get('oidc_error')),
      isLoggedOut: params.get('logged_out') === '1',
      isManual: params.get('manual') === '1',
      loginUrl: buildSignInLoginUrl(search, SIGNIN_DEFAULT_RETURN_TO),
    };
  }, [search]);

  const [exchanging, setExchanging] = useState(shouldExchange);
  const [exchangeError, setExchangeError] = useState<string | null>(null);
  const [autoRedirecting, setAutoRedirecting] = useState(false);

  const brandName =
    resolveBrandShortName(runtimeConfig) ||
    (runtimeConfig.brandName?.trim() ? runtimeConfig.brandName.trim() : 'Workbench');
  const brandLogoUrl = resolveBrandLogoUrl(runtimeConfig);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevTitle = document.title;
    document.title = `登录 · ${brandName}`;
    return () => {
      document.title = prevTitle;
    };
  }, [brandName]);

  // Scenario A: callback ticket exchange.
  useEffect(() => {
    if (!shouldExchange) {
      setExchanging(false);
      return;
    }
    let cancelled = false;
    setExchanging(true);
    setExchangeError(null);

    void exchangeOidcTicketOnce(search, apiClient).then((result) => {
      if (cancelled) return;
      setExchanging(false);
      if (!result.ok) {
        setExchangeError(result.errorMessage || '登录票据换取失败，请重新使用飞书登录。');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [apiClient, search, shouldExchange]);

  // Scenario C: normal unauthenticated visit -> auto-redirect with sessionStorage cooldown guard.
  useEffect(() => {
    if (shouldExchange || urlErrorMessage || isLoggedOut || isManual) {
      setAutoRedirecting(false);
      return;
    }
    const nowMs = Date.now();
    const lastRedirectAt = readAutoRedirectTimestamp();
    if (lastRedirectAt !== null && nowMs - lastRedirectAt < SIGNIN_AUTO_REDIRECT_COOLDOWN_MS) {
      setAutoRedirecting(false);
      return;
    }
    writeAutoRedirectTimestamp(nowMs);
    setAutoRedirecting(true);
    signInNavigation.assign(loginUrl);
  }, [isLoggedOut, isManual, loginUrl, shouldExchange, urlErrorMessage]);

  const activeError = exchangeError || urlErrorMessage;

  const buttonLabel = exchanging
    ? '正在完成飞书登录…'
    : activeError
      ? '使用飞书重新登录'
      : autoRedirecting
        ? '正在跳转飞书登录…'
        : '使用飞书登录';

  const handleLoginClick = () => {
    clearAutoRedirectTimestamp();
    setExchangeError(null);
    setAutoRedirecting(true);
    signInNavigation.assign(loginUrl);
  };

  return (
    <main
      className="sw-bootstrap sw-signin-root"
      data-sw-view="signin"
      data-sw-org={runtimeConfig.organizationId}
      data-sw-brand={runtimeConfig.brandName}
    >
      <section className="sw-signin-card" aria-label="统一认证登录">
        <div className="sw-signin-brand">
          <div className="sw-signin-mark" aria-hidden="true">
            {brandLogoUrl ? <img src={brandLogoUrl} alt="" /> : <BrandFallbackMark />}
          </div>
          <h1 className="sw-signin-title">{brandName}</h1>
          <p className="sw-signin-subtitle">工作台统一身份认证</p>
        </div>

        {activeError ? (
          <div className="sw-signin-notice" data-tone="error" role="alert">
            {activeError}
          </div>
        ) : isLoggedOut ? (
          <div className="sw-signin-notice" data-tone="info" role="status">
            已退出登录，请重新登录以继续访问工作台。
          </div>
        ) : exchanging ? (
          <div className="sw-signin-notice" data-tone="info" role="status">
            正在验证飞书登录票据，请稍候…
          </div>
        ) : null}

        <button
          type="button"
          className="sw-signin-btn"
          disabled={exchanging}
          data-login-url={loginUrl}
          onClick={handleLoginClick}
        >
          <ShieldIcon />
          <span>{buttonLabel}</span>
        </button>

        <p className="sw-signin-hint">
          {isLoggedOut || activeError || isManual
            ? '点击上方按钮发起飞书统一认证'
            : '若页面未自动跳转，请点击上方按钮继续'}
        </p>
      </section>
    </main>
  );
}
