import type { APIClientLike } from '@nocobase/client';
import { canceled } from './feedback';
import { setWorkbenchApiClient } from './workbenchApi';
export const WAVE4_INJECTED_CLIENT_MODULES = [
  'doc-rma-pilot',
  'intel-intake',
  'wave4-readiness',
  'commercial-loop',
  'drawing-diff',
  'ai-prereview',
  'ecn-impact',
  'bom-rollup',
  'parametric-lib',
  'capacity-baseline',
  'dfmea-lab',
  'cbb-trl-score',
] as const;

type Setter = (client: APIClientLike | null) => void;
const transports = new Set<Setter>();
let current: APIClientLike | null = null;

// A panel first loaded after a user switch must receive the current host client.
export function registerTransport(set: Setter): void {
  transports.add(set);
  set(current);
}

export function injectAllWorkbenchApiClients(apiClient: APIClientLike | null): void {
  current = apiClient;
  setWorkbenchApiClient(apiClient);
  for (const set of transports) set(apiClient);
}

export function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in (payload as Record<string, unknown>) &&
    (payload as Record<string, unknown>).data !== undefined
  ) {
    return (payload as Record<string, unknown>).data as T;
  }
  return payload as T;
}

export interface AuthHeaderOptions {
  authenticator?: boolean;
  role?: 'client-and-storage' | 'storage' | false;
  locale?: boolean;
}

export function buildAuthHeaders(
  client?: APIClientLike | null,
  options: AuthHeaderOptions = {},
): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    client as unknown as {
      auth?: {
        getToken?: () => string;
        getRole?: () => string;
        authenticator?: string;
        getAuthenticator?: () => string;
      };
    } | null
  )?.auth;

  try {
    const token = authApi?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    if (options.authenticator) {
      const authenticator = authApi?.getAuthenticator?.() ?? authApi?.authenticator;
      if (typeof authenticator === 'string' && authenticator.trim()) {
        headers['X-Authenticator'] = authenticator.trim();
      }
    }
    if (options.role === 'client-and-storage') {
      const role = authApi?.getRole?.();
      if (typeof role === 'string' && role.trim()) {
        headers['X-Role'] = role.trim();
      }
    }
  } catch {
    // ignore auth accessor errors in standalone mode
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    }
    if (options.authenticator && !headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
    if (options.role && !headers['X-Role']) {
      const storedRole = window.localStorage.getItem('NOCOBASE_ROLE');
      if (storedRole) headers['X-Role'] = storedRole;
    }
    if (options.locale) {
      const locale =
        window.localStorage.getItem('NOCOBASE_LOCALE') ||
        (typeof navigator !== 'undefined' ? navigator.language : '');
      if (locale) headers['X-Locale'] = locale;
    }
  }

  return headers;
}

export function extractApiError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
  codePrefix: string,
  options?: { extractExtraDetails?: boolean },
): { code: string; message: string; details?: Record<string, unknown> } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `${codePrefix}_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  let details: Record<string, unknown> | undefined =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);
  if (!details && options?.extractExtraDetails) {
    const source = nested ?? obj;
    if (source && typeof source === 'object') {
      const extracted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(source)) {
        if (k === 'code' || k === 'message' || k === 'error' || k === 'errors') continue;
        extracted[k] = v;
      }
      if (Object.keys(extracted).length > 0) details = extracted;
    }
  }
  return { code, message, details };
}

export interface WorkbenchActionRequestOptions {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
}

export interface CreateWorkbenchActionRequesterConfig {
  getClient: () => APIClientLike | null;
  codePrefix: string;
  createError: (
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) => Error;
  fallbackMessagePrefix?: string;
  extractExtraDetails?: boolean;
}

export function createWorkbenchActionRequester(
  config: CreateWorkbenchActionRequesterConfig,
): <T>(options: WorkbenchActionRequestOptions) => Promise<T> {
  const prefix = config.fallbackMessagePrefix ?? '请求失败';
  return async function request<T>(options: WorkbenchActionRequestOptions): Promise<T> {
    const method = options.method ?? 'GET';
    const client = config.getClient();

    if (client && typeof client.request === 'function') {
      try {
        const res = await client.request({
          url: `rdWorkbench:${options.action}`,
          method: method.toLowerCase(),
          params: options.params,
          data: options.data,
        });
        return unwrapData<T>(res.data);
      } catch (err: any) {
        if (canceled(err)) throw err;
        const status = Number(err?.response?.status ?? err?.status ?? 500);
        const { code, message, details } = extractApiError(
          status,
          err?.response?.data,
          err?.message || `${prefix} (${status})`,
          config.codePrefix,
          { extractExtraDetails: config.extractExtraDetails },
        );
        throw config.createError(status, code, message, details);
      }
    }

    const search = new URLSearchParams();
    if (options.params) {
      for (const [k, v] of Object.entries(options.params)) {
        if (v !== undefined && v !== null && v !== '') {
          search.set(k, String(v));
        }
      }
    }
    const qs = search.toString();
    const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...buildAuthHeaders(client, { authenticator: true }),
    };
    const init: RequestInit = { method, credentials: 'same-origin', headers };
    if (method === 'POST' && options.data !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.data);
    }

    const response = await fetch(endpoint, init);
    let raw: unknown = null;
    try {
      raw = await response.json();
    } catch {
      raw = null;
    }
    if (!response.ok) {
      const { code, message, details } = extractApiError(
        response.status,
        raw,
        `${prefix} (${response.status})`,
        config.codePrefix,
        { extractExtraDetails: config.extractExtraDetails },
      );
      throw config.createError(response.status, code, message, details);
    }
    return unwrapData<T>(raw);
  };
}
