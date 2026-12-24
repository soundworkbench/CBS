import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { clearBootstrapCache, credentialFingerprint } from '../../../plugins/workbench-shell/src/client/bootstrap-cache';

const TOKEN_KEY = 'NOCOBASE_TOKEN';
const ROLE_KEY = 'NOCOBASE_ROLE';
const AUTH_KEY = 'NOCOBASE_AUTH';
const AUTH_EVENT = 'sw:workbench-auth-changed';

export function observeAuthChanges(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === TOKEN_KEY || event.key === ROLE_KEY || event.key === AUTH_KEY || event.key === null) {
      listener();
    }
  };
  window.addEventListener(AUTH_EVENT, listener);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(AUTH_EVENT, listener);
    window.removeEventListener('storage', onStorage);
  };
}

export interface RequestConfig {
  url?: string;
  method?: string;
  params?: Record<string, unknown>;
  data?: unknown;
  headers?: Record<string, string>;
  responseType?: 'json' | 'text' | 'blob' | 'arraybuffer';
  signal?: AbortSignal;
  skipAuth?: boolean;
  skipNotify?: boolean;
  validateStatus?: (status: number) => boolean;
}

export interface RequestResponse<T = any> {
  data: T;
  status: number;
  headers: Record<string, string>;
  config: RequestConfig;
}

export interface AuthUser {
  id?: string | number;
  nickname?: string;
  username?: string;
  email?: string;
  roles?: Array<string | { name?: string; title?: string }>;
  [key: string]: unknown;
}

export interface CurrentUserContextValue {
  data: { data: AuthUser | null };
  loading: boolean;
  error: Error | null;
  refreshAsync: () => Promise<AuthUser | null>;
}

function readStorage(key: string): string | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (value == null || value === '') window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

function resolveApiUrl(rawUrl: string, params?: Record<string, unknown>, baseURL = '/api'): string {
  let target = rawUrl;
  if (!/^https?:\/\//i.test(target)) {
    if (target.startsWith('/api/') || target === '/api') {
      target = rawUrl;
    } else if (target.startsWith('/')) {
      target = `${baseURL.replace(/\/+$/, '')}${target}`;
    } else {
      target = `${baseURL.replace(/\/+$/, '')}/${target}`;
    }
  }
  if (!params || typeof params !== 'object') return target;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, String(item));
    } else if (typeof value === 'object') {
      search.set(key, JSON.stringify(value));
    } else {
      search.set(key, String(value));
    }
  }
  const query = search.toString();
  if (!query) return target;
  return target.includes('?') ? `${target}&${query}` : `${target}?${query}`;
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function toAbortError(signal?: AbortSignal, err?: unknown): unknown {
  if (isAbortError(err)) return err;
  if (signal?.reason !== undefined) return signal.reason;
  return typeof DOMException !== 'undefined'
    ? new DOMException('Aborted', 'AbortError')
    : Object.assign(new Error('Aborted'), { name: 'AbortError' });
}

export function buildSigninRedirectUrl(loc?: { pathname: string; search: string; hash: string }): string {
  const current = loc ?? (typeof window !== 'undefined' ? window.location : { pathname: '/', search: '', hash: '' });
  const target = `${current.pathname}${current.search}${current.hash}`;
  if (/^\/signin(?:[/?#]|$)/.test(current.pathname)) return current.pathname;
  return `/signin?redirect=${encodeURIComponent(target || '/')}`;
}

export class APIClient {
  baseURL: string;
  private signOutRequests = 0;
  get signingOut() { return this.signOutRequests > 0; }
  storagePrefix = 'NOCOBASE_';
  private onUnauthorized?: (redirectUrl: string) => void;

  constructor(options?: { baseURL?: string; onUnauthorized?: (redirectUrl: string) => void }) {
    this.baseURL = options?.baseURL ?? '/api';
    this.onUnauthorized = options?.onUnauthorized;
  }

  redirectToSignIn(loc?: { pathname: string; search: string; hash: string }) {
    const current = loc ?? (typeof window !== 'undefined' ? window.location : { pathname: '/', search: '', hash: '' });
    if (/^\/(?:signin|oauth|admin)(?:[/?#]|$)/.test(current.pathname)) return;
    const target = buildSigninRedirectUrl(current);
    if (this.onUnauthorized) this.onUnauthorized(target);
    else if (typeof window !== 'undefined') window.location.assign(target);
  }

  private emitAuthChanged() {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(AUTH_EVENT));
    }
  }

  readonly auth = {
    get authenticator(): string | null {
      return readStorage(AUTH_KEY);
    },
    getToken: (): string | null => readStorage(TOKEN_KEY),
    setToken: (token: string | null): void => {
      writeStorage(TOKEN_KEY, token);
      if (!token) clearBootstrapCache();
      this.emitAuthChanged();
    },
    getRole: (): string | null => readStorage(ROLE_KEY),
    setRole: (role: string | null): void => {
      writeStorage(ROLE_KEY, role);
      this.emitAuthChanged();
    },
    getAuthenticator: (): string | null => readStorage(AUTH_KEY),
    setAuthenticator: (auth: string | null): void => {
      writeStorage(AUTH_KEY, auth);
      this.emitAuthChanged();
    },
    applySignIn: (token: string, authenticator?: string | null): void => {
      writeStorage(ROLE_KEY, null);
      writeStorage(AUTH_KEY, authenticator ?? null);
      writeStorage(TOKEN_KEY, token);
      clearBootstrapCache();
      this.emitAuthChanged();
    },
    signOut: async (): Promise<void> => {
      try {
        await this.request({ url: 'auth:signOut', method: 'post', skipNotify: true, validateStatus: () => true });
      } finally {
        writeStorage(TOKEN_KEY, null);
        writeStorage(ROLE_KEY, null);
        writeStorage(AUTH_KEY, null);
        clearBootstrapCache();
        this.emitAuthChanged();
      }
    },
  };

  request<T = any>(config: RequestConfig): Promise<RequestResponse<T>> {
    if (config.url !== 'auth:signOut') return this.sendRequest<T>(config);
    this.signOutRequests++;
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('auth:signOut'));
    return this.sendRequest<T>(config).finally(() => { this.signOutRequests--; });
  }

  private async sendRequest<T>(config: RequestConfig): Promise<RequestResponse<T>> {
    const method = (config.method ?? 'get').toUpperCase();
    const url = resolveApiUrl(config.url ?? '', config.params, this.baseURL);
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...(config.headers ?? {}),
    };
    if (!config.skipAuth) {
      const token = this.auth.getToken();
      const role = this.auth.getRole();
      const authenticator = this.auth.getAuthenticator();
      if (token && !headers.Authorization && !headers.authorization) {
        headers.Authorization = `Bearer ${token}`;
      }
      if (role && !headers['X-Role'] && !headers['x-role']) {
        headers['X-Role'] = role;
      }
      if (authenticator && !headers['X-Authenticator'] && !headers['x-authenticator']) {
        headers['X-Authenticator'] = authenticator;
      }
    }

    let body: BodyInit | undefined;
    if (config.data !== undefined && method !== 'GET' && method !== 'HEAD') {
      if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
        body = config.data;
      } else if (typeof config.data === 'string') {
        body = config.data;
      } else {
        headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
        body = JSON.stringify(config.data);
      }
    }

    const res = await fetch(url, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: config.signal,
    });

    if (config.signal?.aborted) {
      throw toAbortError(config.signal);
    }

    const responseHeaders: Record<string, string> = {};
    res.headers.forEach((value, key) => {
      responseHeaders[key.toLowerCase()] = value;
    });

    const contentType = responseHeaders['content-type'] ?? '';
    let parsed: unknown = null;
    if (res.status !== 204) {
      if (res.ok && config.responseType === 'blob') {
        try {
          parsed = await res.blob();
        } catch (err) {
          if (config.signal?.aborted || isAbortError(err)) {
            throw toAbortError(config.signal, err);
          }
          throw err;
        }
      } else if (res.ok && config.responseType === 'arraybuffer') {
        try {
          parsed = await res.arrayBuffer();
        } catch (err) {
          if (config.signal?.aborted || isAbortError(err)) {
            throw toAbortError(config.signal, err);
          }
          throw err;
        }
      } else if (contentType.includes('application/json')) {
        try {
          parsed = await res.json();
        } catch (err) {
          if (config.signal?.aborted || isAbortError(err)) {
            throw toAbortError(config.signal, err);
          }
          parsed = null;
        }
      } else {
        try {
          parsed = await res.text();
        } catch (err) {
          if (config.signal?.aborted || isAbortError(err)) {
            throw toAbortError(config.signal, err);
          }
          throw err;
        }
      }
    }

    if (config.signal?.aborted) {
      throw toAbortError(config.signal);
    }

    const response: RequestResponse<T> = {
      data: parsed as T,
      status: res.status,
      headers: responseHeaders,
      config,
    };

    const ok = config.validateStatus ? config.validateStatus(res.status) : res.status >= 200 && res.status < 300;
    if (!ok) {
      if (config.signal?.aborted) {
        throw toAbortError(config.signal);
      }
      if (res.status === 401 && !config.skipAuth) {
        writeStorage(TOKEN_KEY, null);
        writeStorage(ROLE_KEY, null);
        writeStorage(AUTH_KEY, null);
        clearBootstrapCache();
        this.emitAuthChanged();
        this.redirectToSignIn();
      }
      const error = Object.assign(new Error(`Request failed with status ${res.status}`), {
        response,
        status: res.status,
      });
      throw error;
    }

    return response;
  }

  get<T = any>(url: string, config?: Omit<RequestConfig, 'url' | 'method'>) {
    return this.request<T>({ ...config, url, method: 'get' });
  }

  post<T = any>(url: string, data?: unknown, config?: Omit<RequestConfig, 'url' | 'method' | 'data'>) {
    return this.request<T>({ ...config, url, method: 'post', data });
  }

  put<T = any>(url: string, data?: unknown, config?: Omit<RequestConfig, 'url' | 'method' | 'data'>) {
    return this.request<T>({ ...config, url, method: 'put', data });
  }

  delete<T = any>(url: string, config?: Omit<RequestConfig, 'url' | 'method'>) {
    return this.request<T>({ ...config, url, method: 'delete' });
  }

  resource(name: string) {
    const invoke = (action: string, method: 'get' | 'post' | 'put' | 'delete', paramsOrData?: Record<string, unknown>) =>
      method === 'get' || method === 'delete'
        ? this.request({ url: `${name}:${action}`, method, params: paramsOrData })
        : this.request({ url: `${name}:${action}`, method, data: paramsOrData });
    return {
      list: (params?: Record<string, unknown>) => invoke('list', 'get', params),
      get: (params?: Record<string, unknown>) => invoke('get', 'get', params),
      create: (data?: Record<string, unknown>) => invoke('create', 'post', data),
      update: (data?: Record<string, unknown>) => invoke('update', 'post', data),
      destroy: (params?: Record<string, unknown>) => invoke('destroy', 'post', params),
    };
  }
}

const defaultApiClient = new APIClient();
const APIClientContext = createContext<APIClient>(defaultApiClient);

export function APIClientProvider({ client, children }: React.PropsWithChildren<{ client: APIClient }>) {
  return <APIClientContext.Provider value={client}>{children}</APIClientContext.Provider>;
}

export function useAPIClient(): APIClient {
  return useContext(APIClientContext);
}

const CurrentUserContext = createContext<CurrentUserContextValue>({
  data: { data: null },
  loading: false,
  error: null,
  refreshAsync: async () => null,
});

export function CurrentUserProvider({
  children,
  onIdentityChange,
}: React.PropsWithChildren<{ onIdentityChange?: (userId: string | null) => void }>) {
  const apiClient = useAPIClient();
  const [authVersion, setAuthVersion] = useState(0);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<Error | null>(null);
  const lastFingerprintRef = useRef<string | null>(credentialFingerprint(apiClient.auth));
  const lastUserIdRef = useRef<string | null>(null);

  const currentFp = credentialFingerprint(apiClient.auth);
  if (currentFp !== lastFingerprintRef.current) {
    lastFingerprintRef.current = currentFp;
    clearBootstrapCache();
    if (user !== null) setUser(null);
    if (!loading) setLoading(true);
    if (lastUserIdRef.current !== null) {
      lastUserIdRef.current = null;
      onIdentityChange?.(null);
    }
  }

  const refreshAsync = useCallback(async (): Promise<AuthUser | null> => {
    const fpAtStart = credentialFingerprint(apiClient.auth);
    setLoading(true);
    setError(null);
    try {
      // Always check /api/auth:check so Cookie/OIDC sessions work even without localStorage NOCOBASE_TOKEN.
      const response = await apiClient.request<{ data?: AuthUser }>({
        url: 'auth:check',
        method: 'get',
        skipNotify: true,
        validateStatus: (status) => status === 401 || (status >= 200 && status < 300),
      });
      if (credentialFingerprint(apiClient.auth) !== fpAtStart) {
        return null;
      }
      if (response.status === 401) {
        clearBootstrapCache();
        if (lastUserIdRef.current !== null) {
          lastUserIdRef.current = null;
          onIdentityChange?.(null);
        }
        setUser(null);
        setLoading(false);
        return null;
      }
      const candidate = response.data?.data ?? null;
      const nextId =
        candidate?.id != null && String(candidate.id).trim() !== '' ? String(candidate.id) : null;
      const nextUser = nextId ? candidate : null;
      if (lastUserIdRef.current !== null && lastUserIdRef.current !== nextId) {
        clearBootstrapCache();
      }
      lastUserIdRef.current = nextId;
      setUser(nextUser);
      setLoading(false);
      onIdentityChange?.(nextId);
      return nextUser;
    } catch (err) {
      if (credentialFingerprint(apiClient.auth) !== fpAtStart) {
        return null;
      }
      setUser(null);
      setLoading(false);
      setError(err instanceof Error ? err : new Error(String(err)));
      return null;
    }
  }, [apiClient, onIdentityChange]);

  useEffect(() => {
    const onAuthEvent = () => {
      clearBootstrapCache();
      setUser(null);
      lastUserIdRef.current = null;
      onIdentityChange?.(null);
      setAuthVersion((v) => v + 1);
    };
    return observeAuthChanges(onAuthEvent);
  }, [onIdentityChange]);

  useEffect(() => {
    void refreshAsync();
  }, [refreshAsync, authVersion]);

  const value = useMemo<CurrentUserContextValue>(
    () => ({
      data: { data: user },
      loading,
      error,
      refreshAsync,
    }),
    [user, loading, error, refreshAsync],
  );

  return <CurrentUserContext.Provider value={value}>{children}</CurrentUserContext.Provider>;
}

export function useCurrentUserContext(): CurrentUserContextValue {
  return useContext(CurrentUserContext);
}

export class Plugin<T = unknown> {
  app: T;
  constructor(app?: T) {
    this.app = app as T;
  }
  async load() {}
  async afterDisable() {}
}

// Provide globalThis.NocoBaseClient so lazy legacy modules that check globalThis work without RequireJS.
if (typeof globalThis !== 'undefined') {
  (globalThis as Record<string, unknown>).NocoBaseClient = {
    APIClient,
    APIClientProvider,
    useAPIClient,
    CurrentUserProvider,
    useCurrentUserContext,
    Plugin,
  };
}
