import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders, unwrapData } from '../part-selector/partSelectorApi';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  EcnDispositionDeleteInput,
  EcnDispositionRecord,
  EcnDispositionsListFilter,
  EcnDispositionsListResponse,
  EcnDispositionUpsertInput,
  MassReplaceExecuteResponse,
  MassReplaceInput,
  MassReplaceJobsListFilter,
  MassReplaceJobsListResponse,
  MassReplacePreviewResponse,
  PartChangeImpactResult,
} from '../../shared/ecn-impact/index';

export class EcnImpactApiError extends Error {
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
    this.name = 'EcnImpactApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface EcnImpactApiClient {
  analyzeImpact(params: { part_sap_code: string; max_depth?: number }): Promise<PartChangeImpactResult>;
  listDispositions(filter?: EcnDispositionsListFilter): Promise<EcnDispositionsListResponse>;
  upsertDisposition(
    input: EcnDispositionUpsertInput,
  ): Promise<{ disposition: EcnDispositionRecord; created: boolean }>;
  deleteDisposition(input: EcnDispositionDeleteInput): Promise<{ deleted: EcnDispositionRecord }>;
  previewMassReplace(input: MassReplaceInput): Promise<MassReplacePreviewResponse>;
  executeMassReplace(input: MassReplaceInput): Promise<MassReplaceExecuteResponse>;
  listMassReplaceJobs(filter?: MassReplaceJobsListFilter): Promise<MassReplaceJobsListResponse>;
}

let activeClient: APIClientLike | null = null;

export function setEcnImpactApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

function getAuthHeaders(client?: APIClientLike | null): Record<string, string> {
  return buildAuthHeaders(client ?? activeClient, { role: 'client-and-storage' });
}

function extractApiError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): EcnImpactApiError {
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
    `ECN_IMPACT_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details: Record<string, unknown> = { ...(obj ?? {}), ...(nested ?? {}) };
  delete details.error;
  return new EcnImpactApiError(status, code, message, details);
}

async function requestEcnImpact<T>(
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
        url: `plmWorkbench:${options.action}`,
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
  const endpoint = `/api/plmWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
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

export function createEcnImpactApi(client?: APIClientLike | null): EcnImpactApiClient {
  return {
    analyzeImpact: (params) =>
      requestEcnImpact<PartChangeImpactResult>(client, {
        action: 'ecnImpactAnalyze',
        method: 'GET',
        params: params as Record<string, unknown>,
      }),

    listDispositions: (filter = {}) =>
      requestEcnImpact<EcnDispositionsListResponse>(client, {
        action: 'ecnDispositionsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertDisposition: (input) =>
      requestEcnImpact<{ disposition: EcnDispositionRecord; created: boolean }>(client, {
        action: 'ecnDispositionUpsert',
        method: 'POST',
        data: input,
      }),

    deleteDisposition: (input) =>
      requestEcnImpact<{ deleted: EcnDispositionRecord }>(client, {
        action: 'ecnDispositionDelete',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    previewMassReplace: (input) =>
      requestEcnImpact<MassReplacePreviewResponse>(client, {
        action: 'ecnMassReplacePreview',
        method: 'POST',
        data: input,
      }),

    executeMassReplace: (input) =>
      requestEcnImpact<MassReplaceExecuteResponse>(client, {
        action: 'ecnMassReplaceExecute',
        method: 'POST',
        data: input,
      }),

    listMassReplaceJobs: (filter = {}) =>
      requestEcnImpact<MassReplaceJobsListResponse>(client, {
        action: 'ecnMassReplaceJobsList',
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

export function useEcnImpactApi(explicitClient?: APIClientLike | null): EcnImpactApiClient {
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
    if (resolved) setEcnImpactApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createEcnImpactApi(resolved), [resolved]);
}

const defaultApi = createEcnImpactApi(null);

export const analyzePartImpactApi = defaultApi.analyzeImpact;
export const listEcnDispositionsApi = defaultApi.listDispositions;
export const upsertEcnDispositionApi = defaultApi.upsertDisposition;
export const deleteEcnDispositionApi = defaultApi.deleteDisposition;
export const previewMassReplaceApi = defaultApi.previewMassReplace;
export const executeMassReplaceApi = defaultApi.executeMassReplace;
export const listMassReplaceJobsApi = defaultApi.listMassReplaceJobs;

registerTransport(setEcnImpactApiClient);
