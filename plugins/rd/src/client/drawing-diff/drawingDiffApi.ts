import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  AnalyzeDrawingDiffInput,
  AnalyzeDrawingDiffResponse,
  ConvertMarkupToDefectInput,
  ConvertMarkupToDefectResponse,
  ConvertMarkupToEcrInput,
  ConvertMarkupToEcrResponse,
  CreateDrawingMarkupInput,
  Drawing2dMarkupRecord,
  DrawingCompareCandidatesResponse,
  DrawingDiffKind,
  DrawingDiffSessionListResponse,
  DrawingMarkupListResponse,
  ListDrawingMarkupsFilter,
  UpdateDrawingMarkupStatusInput,
} from '../../shared/drawing-diff/index';

export class DrawingDiffApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DrawingDiffApiError';
    this.status = status;
    this.code = code;
  }
}

export interface DrawingDiffApiClient {
  listCandidates(filter?: {
    q?: string;
    drawing_kind?: DrawingDiffKind | 'ALL';
    sap_code?: string;
    page?: number;
    pageSize?: number;
    cursor?: number;
  }): Promise<DrawingCompareCandidatesResponse>;
  fetchPreviewBlob(fileId: number): Promise<{ blob: Blob; mimeType: string }>;
  analyzeDiff(input: AnalyzeDrawingDiffInput): Promise<AnalyzeDrawingDiffResponse>;
  listSessions(filter?: {
    base_file_id?: number;
    compare_file_id?: number;
    drawing_kind?: DrawingDiffKind | 'ALL';
    page?: number;
    pageSize?: number;
    cursor?: number;
  }): Promise<DrawingDiffSessionListResponse>;
  listMarkups(filter?: ListDrawingMarkupsFilter): Promise<DrawingMarkupListResponse>;
  createMarkup(input: CreateDrawingMarkupInput): Promise<Drawing2dMarkupRecord>;
  updateMarkupStatus(input: UpdateDrawingMarkupStatusInput): Promise<Drawing2dMarkupRecord>;
  convertMarkupToDefect(input: ConvertMarkupToDefectInput): Promise<ConvertMarkupToDefectResponse>;
  convertMarkupToEcr(input: ConvertMarkupToEcrInput): Promise<ConvertMarkupToEcrResponse>;
}

let activeClient: APIClientLike | null = null;

export function setDrawingDiffApiClient(client: APIClientLike | null): void {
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
    `DRAWING_DIFF_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestDrawingDiff<T>(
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
      throw new DrawingDiffApiError(status, code, message);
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
    throw new DrawingDiffApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createDrawingDiffApi(client?: APIClientLike | null): DrawingDiffApiClient {
  return {
    listCandidates: (filter = {}) =>
      requestDrawingDiff<DrawingCompareCandidatesResponse>(client, {
        action: 'drawingDiffCandidates',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    fetchPreviewBlob: async (fileId: number) => {
      const resolvedClient = client ?? activeClient;
      const endpoint = `/api/rdWorkbench:drawingDiffPreview?file_id=${encodeURIComponent(String(fileId))}`;
      const response = await fetch(endpoint, {
        method: 'GET',
        credentials: 'same-origin',
        headers: getAuthHeaders(resolvedClient),
      });
      if (!response.ok) {
        let raw: unknown = null;
        try {
          raw = await response.json();
        } catch {
          raw = null;
        }
        const { code, message } = extractApiError(
          response.status,
          raw,
          `受控预览拉取失败 (${response.status})`,
        );
        throw new DrawingDiffApiError(response.status, code, message);
      }
      const blob = await response.blob();
      const mimeType =
        (response.headers.get('Content-Type') || blob.type || 'application/octet-stream')
          .split(';')[0]!
          .trim()
          .toLowerCase();
      return { blob, mimeType };
    },

    analyzeDiff: (input) =>
      requestDrawingDiff<AnalyzeDrawingDiffResponse>(client, {
        action: 'drawingDiffAnalyze',
        method: 'POST',
        data: input,
      }),

    listSessions: (filter = {}) =>
      requestDrawingDiff<DrawingDiffSessionListResponse>(client, {
        action: 'drawingDiffSessions',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    listMarkups: (filter = {}) =>
      requestDrawingDiff<DrawingMarkupListResponse>(client, {
        action: 'drawingMarkupsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    createMarkup: (input) =>
      requestDrawingDiff<Drawing2dMarkupRecord>(client, {
        action: 'drawingMarkupCreate',
        method: 'POST',
        data: input,
      }),

    updateMarkupStatus: (input) =>
      requestDrawingDiff<Drawing2dMarkupRecord>(client, {
        action: 'drawingMarkupStatusUpdate',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    convertMarkupToDefect: (input) =>
      requestDrawingDiff<ConvertMarkupToDefectResponse>(client, {
        action: 'drawingMarkupConvertDefect',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    convertMarkupToEcr: (input) =>
      requestDrawingDiff<ConvertMarkupToEcrResponse>(client, {
        action: 'drawingMarkupConvertEcr',
        method: 'POST',
        params: { id: input.id },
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

export function useDrawingDiffApi(explicitClient?: APIClientLike | null): DrawingDiffApiClient {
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
    if (resolved) setDrawingDiffApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createDrawingDiffApi(resolved), [resolved]);
}

const defaultApi = createDrawingDiffApi(null);

export const fetchDrawingCandidatesApi = defaultApi.listCandidates;
export const analyzeDrawingDiffApi = defaultApi.analyzeDiff;
export const fetchDrawingDiffSessionsApi = defaultApi.listSessions;
export const fetchDrawingMarkupsApi = defaultApi.listMarkups;
export const createDrawingMarkupApi = defaultApi.createMarkup;
export const updateDrawingMarkupStatusApi = defaultApi.updateMarkupStatus;
export const convertDrawingMarkupToDefectApi = defaultApi.convertMarkupToDefect;
export const convertDrawingMarkupToEcrApi = defaultApi.convertMarkupToEcr;

registerTransport(setDrawingDiffApiClient);
