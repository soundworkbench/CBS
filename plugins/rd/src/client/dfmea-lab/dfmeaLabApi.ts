import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  DfmeaConvertToTaskInput,
  DfmeaConvertToTaskResult,
  DfmeaCreateInput,
  DfmeaDeleteInput,
  DfmeaItemRecord,
  DfmeaListFilter,
  DfmeaListResponse,
  DfmeaProjectOption,
  DfmeaUpdateInput,
  LabMetricsCompareFilter,
  LabMetricsCompareResponse,
  LabMetricTemplatePreset,
  LabTestDomain,
  LabTestMetricCreateInput,
  LabTestMetricDeleteInput,
  LabTestMetricListFilter,
  LabTestMetricListResponse,
  LabTestMetricRecord,
  LabTestMetricUpdateInput,
} from '../../shared/dfmea-lab/index';

export class DfmeaLabApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DfmeaLabApiError';
    this.status = status;
    this.code = code;
  }
}

export interface DfmeaLabApiClient {
  listProjects?(): Promise<{ projects: DfmeaProjectOption[] }>;
  listDfmea(filter?: DfmeaListFilter): Promise<DfmeaListResponse>;
  getDfmea(id: number): Promise<DfmeaItemRecord>;
  createDfmea(input: DfmeaCreateInput): Promise<DfmeaItemRecord>;
  updateDfmea(input: DfmeaUpdateInput): Promise<DfmeaItemRecord>;
  deleteDfmea(input: DfmeaDeleteInput): Promise<{ deletedId: number }>;
  convertDfmeaToTask(input: DfmeaConvertToTaskInput): Promise<DfmeaConvertToTaskResult>;
  listLabTemplates(domain?: LabTestDomain): Promise<{ templates: LabMetricTemplatePreset[] }>;
  listLabMetrics(filter?: LabTestMetricListFilter): Promise<LabTestMetricListResponse>;
  getLabMetric(id: number): Promise<LabTestMetricRecord>;
  createLabMetric(input: LabTestMetricCreateInput): Promise<LabTestMetricRecord>;
  updateLabMetric(input: LabTestMetricUpdateInput): Promise<LabTestMetricRecord>;
  deleteLabMetric(input: LabTestMetricDeleteInput): Promise<{ deletedId: number }>;
  compareLabMetrics(filter: LabMetricsCompareFilter): Promise<LabMetricsCompareResponse>;
}

let activeClient: APIClientLike | null = null;

export function setDfmeaLabApiClient(client: APIClientLike | null): void {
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
    // ignore standalone auth accessor failures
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
    `DFMEA_LAB_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestDfmeaLab<T>(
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
      throw new DfmeaLabApiError(status, code, message);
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
    throw new DfmeaLabApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createDfmeaLabApi(client?: APIClientLike | null): DfmeaLabApiClient {
  return {
    listProjects: () =>
      requestDfmeaLab<{ projects: DfmeaProjectOption[] }>(client, {
        action: 'dfmeaProjectOptions',
        method: 'GET',
      }),

    listDfmea: (filter = {}) =>
      requestDfmeaLab<DfmeaListResponse>(client, {
        action: 'dfmeaList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    getDfmea: (id) =>
      requestDfmeaLab<DfmeaItemRecord>(client, {
        action: 'dfmeaGet',
        method: 'GET',
        params: { id },
      }),

    createDfmea: (input) =>
      requestDfmeaLab<DfmeaItemRecord>(client, {
        action: 'dfmeaCreate',
        method: 'POST',
        data: input,
      }),

    updateDfmea: (input) =>
      requestDfmeaLab<DfmeaItemRecord>(client, {
        action: 'dfmeaUpdate',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    deleteDfmea: (input) =>
      requestDfmeaLab<{ deletedId: number }>(client, {
        action: 'dfmeaDelete',
        method: 'POST',
        params: { id: input.id, expected_lock_version: input.expected_lock_version },
        data: input,
      }),

    convertDfmeaToTask: (input) =>
      requestDfmeaLab<DfmeaConvertToTaskResult>(client, {
        action: 'dfmeaConvertToTask',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    listLabTemplates: (domain) =>
      requestDfmeaLab<{ templates: LabMetricTemplatePreset[] }>(client, {
        action: 'labMetricTemplates',
        method: 'GET',
        params: domain ? { test_domain: domain } : undefined,
      }),

    listLabMetrics: (filter = {}) =>
      requestDfmeaLab<LabTestMetricListResponse>(client, {
        action: 'labMetricsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    getLabMetric: (id) =>
      requestDfmeaLab<LabTestMetricRecord>(client, {
        action: 'labMetricGet',
        method: 'GET',
        params: { id },
      }),

    createLabMetric: (input) =>
      requestDfmeaLab<LabTestMetricRecord>(client, {
        action: 'labMetricCreate',
        method: 'POST',
        data: input,
      }),

    updateLabMetric: (input) =>
      requestDfmeaLab<LabTestMetricRecord>(client, {
        action: 'labMetricUpdate',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    deleteLabMetric: (input) =>
      requestDfmeaLab<{ deletedId: number }>(client, {
        action: 'labMetricDelete',
        method: 'POST',
        params: { id: input.id, expected_lock_version: input.expected_lock_version },
        data: input,
      }),

    compareLabMetrics: (filter) =>
      requestDfmeaLab<LabMetricsCompareResponse>(client, {
        action: 'labMetricsCompare',
        method: 'GET',
        params: {
          product_sap_code: filter.product_sap_code,
          test_domain: filter.test_domain,
          hw_revs: filter.hw_revs?.join(','),
        },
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
    // Peer dependency absent in Vitest JSDOM environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') return nbGlobal.useAPIClient;
  return null;
}

export function useDfmeaLabApi(explicitClient?: APIClientLike | null): DfmeaLabApiClient {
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
    if (resolved) setDfmeaLabApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createDfmeaLabApi(resolved), [resolved]);
}

registerTransport(setDfmeaLabApiClient);
