import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BatchAutoParseInput,
  BatchAutoParseResponse,
  CategoryTreeResponse,
  ExternalCatalogLookupInput,
  ExternalCatalogLookupResponse,
  ParametricSearchInput,
  ParametricSearchResponse,
  ParamTemplateRecord,
  PartParamsGetResponse,
  PartParamsSaveInput,
  PartParamsSaveResponse,
  SapPartParseInput,
  SapPartParseResult,
} from '../../shared/parametric-lib/index';

export class ParametricLibApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ParametricLibApiError';
    this.status = status;
    this.code = code;
  }
}

export interface ParametricLibApiClient {
  getCategoryTree(): Promise<CategoryTreeResponse>;
  listTemplates(categoryCode: string): Promise<{ category_code: string; templates: ParamTemplateRecord[] }>;
  getPartParams(sapCode: string): Promise<PartParamsGetResponse>;
  savePartParams(input: PartParamsSaveInput): Promise<PartParamsSaveResponse>;
  autoParsePart(input: SapPartParseInput): Promise<SapPartParseResult>;
  searchParts(input: ParametricSearchInput): Promise<ParametricSearchResponse>;
  batchAutoParse(input: BatchAutoParseInput): Promise<BatchAutoParseResponse>;
  lookupExternalCatalog(input: ExternalCatalogLookupInput): Promise<ExternalCatalogLookupResponse>;
}

let activeClient: APIClientLike | null = null;

export function setParametricLibApiClient(client: APIClientLike | null): void {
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
    // ignore in standalone test environment
  }
  if (typeof window !== 'undefined' && window.localStorage && !headers.Authorization) {
    const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
    if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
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
    `PARAMETRIC_LIB_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestParametricLib<T>(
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
      throw new ParametricLibApiError(status, code, message);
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
    throw new ParametricLibApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createParametricLibApi(
  client?: APIClientLike | null,
): ParametricLibApiClient {
  return {
    getCategoryTree: () =>
      requestParametricLib<CategoryTreeResponse>(client, {
        action: 'parametricCategoryTree',
        method: 'GET',
      }),

    listTemplates: (categoryCode) =>
      requestParametricLib<{ category_code: string; templates: ParamTemplateRecord[] }>(client, {
        action: 'parametricTemplatesList',
        method: 'GET',
        params: { category_code: categoryCode },
      }),

    getPartParams: (sapCode) =>
      requestParametricLib<PartParamsGetResponse>(client, {
        action: 'parametricPartGet',
        method: 'GET',
        params: { sap_code: sapCode },
      }),

    savePartParams: (input) =>
      requestParametricLib<PartParamsSaveResponse>(client, {
        action: 'parametricPartSave',
        method: 'POST',
        data: input,
      }),

    autoParsePart: (input) =>
      requestParametricLib<SapPartParseResult>(client, {
        action: 'parametricPartAutoParse',
        method: 'POST',
        data: input,
      }),

    searchParts: (input) =>
      requestParametricLib<ParametricSearchResponse>(client, {
        action: 'parametricSearch',
        method: 'POST',
        data: input,
      }),

    batchAutoParse: (input) =>
      requestParametricLib<BatchAutoParseResponse>(client, {
        action: 'parametricBatchAutoParse',
        method: 'POST',
        data: input,
      }),

    lookupExternalCatalog: (input) =>
      requestParametricLib<ExternalCatalogLookupResponse>(client, {
        action: 'parametricExternalLookup',
        method: 'POST',
        data: input,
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
    // Peer dependency absent in JSDOM tests
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

export function useParametricLibApi(
  explicitClient?: APIClientLike | null,
): ParametricLibApiClient {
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
    if (resolved) setParametricLibApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createParametricLibApi(resolved), [resolved]);
}

const defaultApi = createParametricLibApi(null);

export const fetchParametricCategoryTreeApi = defaultApi.getCategoryTree;
export const fetchParametricTemplatesApi = defaultApi.listTemplates;
export const fetchPartParametricValuesApi = defaultApi.getPartParams;
export const savePartParametricValuesApi = defaultApi.savePartParams;
export const autoParseSapPartApi = defaultApi.autoParsePart;
export const searchPartsByParamsApi = defaultApi.searchParts;
export const batchAutoParseSapPartsApi = defaultApi.batchAutoParse;
export const lookupExternalCatalogApi = defaultApi.lookupExternalCatalog;

registerTransport(setParametricLibApiClient);
