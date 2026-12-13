import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  FirmwareListFilter,
  FirmwareListResponse,
  FirmwareReleaseRecord,
  FirmwareTransitionInput,
  FirmwareUpsertInput,
  HwFwCompatDeleteInput,
  HwFwCompatListFilter,
  HwFwCompatListResponse,
  HwFwCompatRecord,
  HwFwCompatUpsertInput,
  ProductSoftwareBomResponse,
} from '../../shared/firmware-bom/index';

export class FirmwareBomApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'FirmwareBomApiError';
    this.status = status;
    this.code = code;
  }
}

export interface FirmwareBomApiClient {
  listFirmwares(filter?: FirmwareListFilter): Promise<FirmwareListResponse>;
  upsertFirmware(input: FirmwareUpsertInput): Promise<FirmwareReleaseRecord>;
  transitionFirmware(input: FirmwareTransitionInput): Promise<FirmwareReleaseRecord>;
  listHwFwCompat(filter?: HwFwCompatListFilter): Promise<HwFwCompatListResponse>;
  upsertHwFwCompat(input: HwFwCompatUpsertInput): Promise<HwFwCompatRecord>;
  deleteHwFwCompat(input: HwFwCompatDeleteInput): Promise<{ deletedId: number }>;
  getProductSoftwareBom(productSapCode: string): Promise<ProductSoftwareBomResponse>;
}

let activeClient: APIClientLike | null = null;

export function setFirmwareBomApiClient(client: APIClientLike | null): void {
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
  } catch {
    // ignore auth accessor errors in standalone mode
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    }
  }
  return headers;
}

function unwrapResponseData<T>(payload: unknown): T {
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
): { code: string; message: string } {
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
    `FIRMWARE_BOM_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestFirmwareBom<T>(
  client: APIClientLike | null | undefined,
  options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  },
): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `rdWorkbench:${options.action}`;
  const resolvedClient = client ?? activeClient;

  if (resolvedClient && typeof resolvedClient.request === 'function') {
    try {
      const res = await resolvedClient.request({
        url: actionUrl,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapResponseData<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const { code, message } = extractApiError(
        status,
        err?.response?.data,
        err?.message || `请求失败 (${status})`,
      );
      throw new FirmwareBomApiError(status, code, message);
    }
  }

  const search = new URLSearchParams();
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && v !== '' && v !== 'ALL') {
        search.set(k, String(v));
      }
    }
  }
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
    const { code, message } = extractApiError(
      response.status,
      raw,
      `请求失败 (${response.status})`,
    );
    throw new FirmwareBomApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createFirmwareBomApi(client?: APIClientLike | null): FirmwareBomApiClient {
  return {
    listFirmwares: (filter = {}) =>
      requestFirmwareBom<FirmwareListResponse>(client, {
        action: 'firmwareList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertFirmware: (input) =>
      requestFirmwareBom<FirmwareReleaseRecord>(client, {
        action: 'firmwareUpsert',
        method: 'POST',
        params: input.id !== undefined ? { id: input.id } : undefined,
        data: input,
      }),

    transitionFirmware: (input) =>
      requestFirmwareBom<FirmwareReleaseRecord>(client, {
        action: 'firmwareTransition',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    listHwFwCompat: (filter = {}) =>
      requestFirmwareBom<HwFwCompatListResponse>(client, {
        action: 'hwFwCompatList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertHwFwCompat: (input) =>
      requestFirmwareBom<HwFwCompatRecord>(client, {
        action: 'hwFwCompatUpsert',
        method: 'POST',
        params: input.id !== undefined ? { id: input.id } : undefined,
        data: input,
      }),

    deleteHwFwCompat: (input) =>
      requestFirmwareBom<{ deletedId: number }>(client, {
        action: 'hwFwCompatDelete',
        method: 'POST',
        params: { id: input.id, expected_lock_version: input.expected_lock_version },
        data: input,
      }),

    getProductSoftwareBom: (productSapCode) =>
      requestFirmwareBom<ProductSoftwareBomResponse>(client, {
        action: 'productSoftwareBomGet',
        method: 'GET',
        params: { product_sap_code: productSapCode },
      }),
  };
}

type UseApiClientHook = () => APIClientLike | null;

function resolveHostUseApiClient(): UseApiClientHook | null {
  try {
    if (typeof require === 'function') {
      const mod = require('@nocobase/client') as { useAPIClient?: UseApiClientHook };
      if (typeof mod?.useAPIClient === 'function') {
        return mod.useAPIClient;
      }
    }
  } catch {
    // Peer dependency absent in standalone / Vitest JSDOM environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

export function useFirmwareBomApi(explicitClient?: APIClientLike | null): FirmwareBomApiClient {
  let nbClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      nbClient = hostHook();
    } catch {
      nbClient = null;
    }
  }
  const resolved = explicitClient ?? nbClient;
  useEffect(() => {
    if (resolved) setFirmwareBomApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createFirmwareBomApi(resolved), [resolved]);
}

const defaultApi = createFirmwareBomApi(null);

export const fetchFirmwareReleasesApi = defaultApi.listFirmwares;
export const upsertFirmwareReleaseApi = defaultApi.upsertFirmware;
export const transitionFirmwareLifecycleApi = defaultApi.transitionFirmware;
export const fetchHwFwCompatApi = defaultApi.listHwFwCompat;
export const upsertHwFwCompatApi = defaultApi.upsertHwFwCompat;
export const deleteHwFwCompatApi = defaultApi.deleteHwFwCompat;
export const fetchProductSoftwareBomApi = defaultApi.getProductSoftwareBom;

registerTransport(setFirmwareBomApiClient);
