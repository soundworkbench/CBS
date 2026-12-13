import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  CbbBatchTagMaterialsInput,
  CbbBatchTagResult,
  CbbExportCatalogFilter,
  CbbPlanningExportPayload,
  CbbTagMaterialInput,
  CbbTagRecordResult,
  DraftBomCreateInput,
  DraftBomCsvImportInput,
  DraftBomCsvImportResult,
  DraftBomDetailResponse,
  DraftBomFreezeInput,
  DraftBomListFilter,
  DraftBomListResponse,
  DraftBomRecord,
  DraftBomRowCreateInput,
  DraftBomRowRecord,
  DraftBomRowReorderInput,
  DraftBomRowUpdateInput,
  DraftBomUpdateInput,
} from '../../shared/draft-ebom/index';

export class DraftEbomApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DraftEbomApiError';
    this.status = status;
    this.code = code;
  }
}

export interface DraftEbomApiClient {
  listDraftBoms(filter?: DraftBomListFilter): Promise<DraftBomListResponse>;
  getDraftBomDetail(idOrCode: number | string): Promise<DraftBomDetailResponse>;
  createDraftBom(input: DraftBomCreateInput): Promise<DraftBomRecord>;
  updateDraftBom(id: number, input: DraftBomUpdateInput): Promise<DraftBomRecord>;
  deleteDraftBom(
    id: number,
    expectedLockVersion?: number,
  ): Promise<{ deletedId: number; deletedRowCount: number }>;
  freezeDraftBom(id: number, input?: DraftBomFreezeInput): Promise<DraftBomRecord>;
  createDraftBomRow(draftBomId: number, input: DraftBomRowCreateInput): Promise<DraftBomRowRecord>;
  updateDraftBomRow(
    draftBomId: number,
    rowId: number,
    input: DraftBomRowUpdateInput,
  ): Promise<DraftBomRowRecord>;
  deleteDraftBomRow(
    draftBomId: number,
    rowId: number,
    cascade?: boolean,
    expectedLockVersion?: number,
  ): Promise<{ deletedIds: number[] }>;
  reorderDraftBomRows(
    draftBomId: number,
    input: DraftBomRowReorderInput,
  ): Promise<DraftBomRowRecord[]>;
  importCsvToDraftBom(input: DraftBomCsvImportInput): Promise<DraftBomCsvImportResult>;
  tagCbbMaterial(input: CbbTagMaterialInput): Promise<CbbTagRecordResult>;
  batchTagCbbMaterials(input: CbbBatchTagMaterialsInput): Promise<CbbBatchTagResult>;
  exportCbbPlanningCatalog(filter?: CbbExportCatalogFilter): Promise<CbbPlanningExportPayload>;
}

let activeClient: APIClientLike | null = null;

export function setDraftEbomApiClient(client: APIClientLike | null): void {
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
    // ignore auth accessor errors in standalone mode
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
    `DRAFT_EBOM_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestDraftEbom<T>(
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
      throw new DraftEbomApiError(status, code, message);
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
    throw new DraftEbomApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createDraftEbomApi(client?: APIClientLike | null): DraftEbomApiClient {
  return {
    listDraftBoms: (filter = {}) =>
      requestDraftEbom<DraftBomListResponse>(client, {
        action: 'draftBomsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    getDraftBomDetail: (idOrCode) =>
      requestDraftEbom<DraftBomDetailResponse>(client, {
        action: 'draftBomsGet',
        method: 'GET',
        params: { id: String(idOrCode) },
      }),

    createDraftBom: (input) =>
      requestDraftEbom<DraftBomRecord>(client, {
        action: 'draftBomsCreate',
        method: 'POST',
        data: input,
      }),

    updateDraftBom: (id, input) =>
      requestDraftEbom<DraftBomRecord>(client, {
        action: 'draftBomsUpdate',
        method: 'POST',
        params: { id },
        data: { id, ...input },
      }),

    deleteDraftBom: (id, expectedLockVersion) =>
      requestDraftEbom<{ deletedId: number; deletedRowCount: number }>(client, {
        action: 'draftBomsDelete',
        method: 'POST',
        params: { id, expectedLockVersion },
        data: { id, expectedLockVersion },
      }),

    freezeDraftBom: (id, input = {}) =>
      requestDraftEbom<DraftBomRecord>(client, {
        action: 'draftBomsFreeze',
        method: 'POST',
        params: { id },
        data: { id, ...input },
      }),

    createDraftBomRow: (draftBomId, input) =>
      requestDraftEbom<DraftBomRowRecord>(client, {
        action: 'draftBomRowsCreate',
        method: 'POST',
        params: { draftBomId },
        data: { draftBomId, ...input },
      }),

    updateDraftBomRow: (draftBomId, rowId, input) =>
      requestDraftEbom<DraftBomRowRecord>(client, {
        action: 'draftBomRowsUpdate',
        method: 'POST',
        params: { draftBomId, rowId },
        data: { draftBomId, rowId, ...input },
      }),

    deleteDraftBomRow: (draftBomId, rowId, cascade = false, expectedLockVersion) =>
      requestDraftEbom<{ deletedIds: number[] }>(client, {
        action: 'draftBomRowsDelete',
        method: 'POST',
        params: { draftBomId, rowId, cascade, expectedLockVersion },
        data: { draftBomId, rowId, cascade, expectedLockVersion },
      }),

    reorderDraftBomRows: (draftBomId, input) =>
      requestDraftEbom<DraftBomRowRecord[]>(client, {
        action: 'draftBomRowsReorder',
        method: 'POST',
        params: { draftBomId },
        data: { draftBomId, ...input },
      }),

    importCsvToDraftBom: (input) =>
      requestDraftEbom<DraftBomCsvImportResult>(client, {
        action: 'draftBomsImportCsv',
        method: 'POST',
        data: input,
      }),

    tagCbbMaterial: (input) =>
      requestDraftEbom<CbbTagRecordResult>(client, {
        action: 'cbbTagMaterial',
        method: 'POST',
        data: input,
      }),

    batchTagCbbMaterials: (input) =>
      requestDraftEbom<CbbBatchTagResult>(client, {
        action: 'cbbBatchTagMaterials',
        method: 'POST',
        data: input,
      }),

    exportCbbPlanningCatalog: (filter = {}) =>
      requestDraftEbom<CbbPlanningExportPayload>(client, {
        action: 'cbbExportCatalog',
        method: 'GET',
        params: {
          includeDedicated: filter.includeDedicated,
          sapCodes: filter.sapCodes?.join(','),
          reuseGrades: filter.reuseGrades?.join(','),
        },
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

/**
 * React hook reusing NocoBase `useAPIClient()` authenticated session state.
 * Resolves host `useAPIClient()` in NocoBase UMD/AMD/CJS bundles and falls back
 * cleanly in standalone / Vitest JSDOM environments.
 */
export function useDraftEbomApi(explicitClient?: APIClientLike | null): DraftEbomApiClient {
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
    if (resolved) setDraftEbomApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createDraftEbomApi(resolved), [resolved]);
}

const defaultApi = createDraftEbomApi(null);

export const fetchDraftBoms = defaultApi.listDraftBoms;
export const fetchDraftBomDetail = defaultApi.getDraftBomDetail;
export const createDraftBomApi = defaultApi.createDraftBom;
export const updateDraftBomApi = defaultApi.updateDraftBom;
export const deleteDraftBomApi = defaultApi.deleteDraftBom;
export const freezeDraftBomApi = defaultApi.freezeDraftBom;
export const createDraftBomRowApi = defaultApi.createDraftBomRow;
export const updateDraftBomRowApi = defaultApi.updateDraftBomRow;
export const deleteDraftBomRowApi = defaultApi.deleteDraftBomRow;
export const reorderDraftBomRowsApi = defaultApi.reorderDraftBomRows;
export const importCsvToDraftBomApi = defaultApi.importCsvToDraftBom;
export const tagCbbMaterialApi = defaultApi.tagCbbMaterial;
export const batchTagCbbMaterialsApi = defaultApi.batchTagCbbMaterials;
export const exportCbbPlanningCatalogApi = defaultApi.exportCbbPlanningCatalog;

registerTransport(setDraftEbomApiClient);
