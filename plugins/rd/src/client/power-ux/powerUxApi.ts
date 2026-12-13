import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import type { APIClientLike } from '@nocobase/client';
import type {
  BulkEditWorkItemsInput,
  BulkEditWorkItemsResult,
  CommandPaletteSearchInput,
  CommandPaletteSearchResponse,
  SavedViewDeleteResponse,
  SavedViewListResponse,
  SavedViewRecord,
  SavedViewScope,
  SavedViewUpsertInput,
} from '../../shared/power-ux/index';

export class PowerUxApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'PowerUxApiError';
    this.status = status;
    this.code = code;
  }
}

let activePowerUxClient: APIClientLike | null = null;

export function setPowerUxApiClient(client: APIClientLike | null): void {
  activePowerUxClient = client;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  try {
    const token = (activePowerUxClient as any)?.auth?.getToken?.();
    if (typeof token === 'string' && token.trim()) {
      headers.Authorization = `Bearer ${token.trim()}`;
    }
  } catch {
    // ignore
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
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `POWER_UX_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestPowerUx<T>(options: {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
}): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `rdWorkbench:${options.action}`;

  if (activePowerUxClient && typeof activePowerUxClient.request === 'function') {
    try {
      const res = await activePowerUxClient.request({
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
      throw new PowerUxApiError(status, code, message);
    }
  }

  const search = new URLSearchParams();
  if (options.params) {
    for (const [k, v] of Object.entries(options.params)) {
      if (v !== undefined && v !== null && v !== '') {
        search.set(k, Array.isArray(v) ? v.join(',') : String(v));
      }
    }
  }
  const qs = search.toString();
  const endpoint = `/api/rdWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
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
    throw new PowerUxApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function fetchSavedViews(scope?: SavedViewScope): Promise<SavedViewListResponse> {
  return requestPowerUx<SavedViewListResponse>({
    action: 'savedViewsList',
    method: 'GET',
    params: scope ? { scope } : undefined,
  });
}

export function upsertSavedViewApi(input: SavedViewUpsertInput): Promise<SavedViewRecord> {
  return requestPowerUx<SavedViewRecord>({
    action: 'savedViewsUpsert',
    method: 'POST',
    data: input,
  });
}

export function deleteSavedViewApi(id: number): Promise<SavedViewDeleteResponse> {
  return requestPowerUx<SavedViewDeleteResponse>({
    action: 'savedViewsDelete',
    method: 'POST',
    params: { id },
    data: { id },
  });
}

export function bulkEditWorkItemsApi(
  input: BulkEditWorkItemsInput,
): Promise<BulkEditWorkItemsResult> {
  return requestPowerUx<BulkEditWorkItemsResult>({
    action: 'bulkEditWorkItems',
    method: 'POST',
    data: input,
  });
}

export function searchCommandPaletteApi(
  input: CommandPaletteSearchInput = {},
): Promise<CommandPaletteSearchResponse> {
  const params: Record<string, unknown> = {};
  if (input.q !== undefined) params.q = input.q;
  if (input.limit !== undefined) params.limit = input.limit;
  if (input.groups && input.groups.length > 0) params.groups = input.groups.join(',');
  return requestPowerUx<CommandPaletteSearchResponse>({
    action: 'commandPaletteSearch',
    method: 'GET',
    params,
  });
}

registerTransport(setPowerUxApiClient);
