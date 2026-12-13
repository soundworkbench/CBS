import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BomSubstituteAddInput,
  BomSubstituteAuditsListFilter,
  BomSubstituteAuditsListResponse,
  BomSubstituteRecord,
  BomSubstituteRemoveInput,
  BomSubstitutesListFilter,
  BomSubstitutesListResponse,
  BomSubstituteUpdateInput,
  ExGuardLockRecord,
  ExGuardLocksListFilter,
  ExGuardLocksListResponse,
  ExGuardLockUpsertInput,
} from '../../shared/bom-substitute/index';

export class BomSubstituteApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BomSubstituteApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface BomSubstituteApiClient {
  listSubstitutes(filter?: BomSubstitutesListFilter): Promise<BomSubstitutesListResponse>;
  addSubstitute(input: BomSubstituteAddInput): Promise<BomSubstituteRecord>;
  updateSubstitute(input: BomSubstituteUpdateInput): Promise<BomSubstituteRecord>;
  removeSubstitute(input: BomSubstituteRemoveInput): Promise<{ retired: BomSubstituteRecord }>;
  listExGuardLocks(filter?: ExGuardLocksListFilter): Promise<ExGuardLocksListResponse>;
  upsertExGuardLock(
    input: ExGuardLockUpsertInput,
  ): Promise<{ lock: ExGuardLockRecord; created: boolean }>;
  listAudits(filter?: BomSubstituteAuditsListFilter): Promise<BomSubstituteAuditsListResponse>;
}

let activeClient: APIClientLike | null = null;

export function setBomSubstituteApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

function getAuthHeaders(client?: APIClientLike | null): Record<string, string> {
  const headers: Record<string, string> = {};
  const source = client ?? activeClient;
  try {
    const token = source?.auth?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
    const role = source?.auth?.getRole?.();
    if (typeof role === 'string' && role.trim()) {
      headers['X-Role'] = role.trim();
    }
  } catch {
    // ignore standalone accessor errors
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    }
    if (!headers['X-Role']) {
      const storedRole = window.localStorage.getItem('NOCOBASE_ROLE');
      if (storedRole) headers['X-Role'] = storedRole;
    }
  }
  return headers;
}

function unwrapData<T>(payload: unknown): T {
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

function extractApiError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): BomSubstituteApiError {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<
    string,
    any
  > | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `BOM_SUB_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details: Record<string, unknown> = { ...(obj ?? {}), ...(nested ?? {}) };
  delete details.error;
  return new BomSubstituteApiError(status, code, message, details);
}

async function requestBomSubstitute<T>(
  client: APIClientLike | null | undefined,
  options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  },
): Promise<T> {
  const method = options.method ?? 'GET';
  const resolvedClient = client ?? activeClient;

  const cleanParams: Record<string, string> = {};
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && v !== '') {
        cleanParams[k] = String(v);
      }
    }
  }

  if (resolvedClient && typeof resolvedClient.request === 'function') {
    try {
      const res = await resolvedClient.request({
        url: `rdWorkbench:${options.action}`,
        method: method.toLowerCase(),
        params: Object.keys(cleanParams).length > 0 ? cleanParams : undefined,
        data: method === 'POST' ? (options.data ?? {}) : undefined,
      });
      return unwrapData<T>(res?.data ?? res);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      throw extractApiError(
        status,
        err?.response?.data ?? err?.data,
        err?.message || `请求失败 (${status})`,
      );
    }
  }

  const search = new URLSearchParams(cleanParams);
  const qs = search.toString();
  const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(resolvedClient),
  };
  const init: RequestInit = {
    method,
    credentials: 'same-origin',
    headers,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.data ?? {});
  }

  const response = await fetch(endpoint, init);
  let raw: unknown = null;
  try {
    raw = await response.json();
  } catch {
    raw = null;
  }
  if (!response.ok) {
    throw extractApiError(response.status, raw, `请求失败 (${response.status})`);
  }
  return unwrapData<T>(raw);
}

export function createBomSubstituteApi(
  client?: APIClientLike | null,
): BomSubstituteApiClient {
  return {
    listSubstitutes: (filter = {}) =>
      requestBomSubstitute<BomSubstitutesListResponse>(client, {
        action: 'bomSubstitutesList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    addSubstitute: (input) =>
      requestBomSubstitute<BomSubstituteRecord>(client, {
        action: 'bomSubstituteAdd',
        method: 'POST',
        data: input,
      }),

    updateSubstitute: (input) =>
      requestBomSubstitute<BomSubstituteRecord>(client, {
        action: 'bomSubstituteUpdate',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    removeSubstitute: (input) =>
      requestBomSubstitute<{ retired: BomSubstituteRecord }>(client, {
        action: 'bomSubstituteRemove',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    listExGuardLocks: (filter = {}) =>
      requestBomSubstitute<ExGuardLocksListResponse>(client, {
        action: 'exGuardLocksList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertExGuardLock: (input) =>
      requestBomSubstitute<{ lock: ExGuardLockRecord; created: boolean }>(client, {
        action: 'exGuardLockUpsert',
        method: 'POST',
        data: input,
      }),

    listAudits: (filter = {}) =>
      requestBomSubstitute<BomSubstituteAuditsListResponse>(client, {
        action: 'bomSubstituteAuditsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
  };
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') return mod.useAPIClient;
    }
  } catch {
    // Peer dependency absent in JSDOM/standalone mode
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  return typeof nbGlobal?.useAPIClient === 'function' ? nbGlobal.useAPIClient : null;
}

export function useBomSubstituteApi(
  explicitClient?: APIClientLike | null,
): BomSubstituteApiClient {
  let hostClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      hostClient = hostHook();
    } catch {
      hostClient = null;
    }
  }
  const resolved = explicitClient ?? hostClient;
  useEffect(() => {
    if (resolved) setBomSubstituteApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createBomSubstituteApi(resolved), [resolved]);
}

const defaultApi = createBomSubstituteApi(null);

export const listBomSubstitutesApi = defaultApi.listSubstitutes;
export const addBomSubstituteApi = defaultApi.addSubstitute;
export const updateBomSubstituteApi = defaultApi.updateSubstitute;
export const removeBomSubstituteApi = defaultApi.removeSubstitute;
export const listExGuardLocksApi = defaultApi.listExGuardLocks;
export const upsertExGuardLockApi = defaultApi.upsertExGuardLock;
export const listBomSubstituteAuditsApi = defaultApi.listAudits;

registerTransport(setBomSubstituteApiClient);
