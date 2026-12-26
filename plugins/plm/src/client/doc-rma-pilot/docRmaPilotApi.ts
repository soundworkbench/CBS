import type { PilotFieldPermissions, PilotFieldPolicy } from '../../shared/doc-rma-pilot/field-policy';
import type { IpdIssueRecord, IpdIssueCreateInput } from '../../shared/ipd-ops';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders } from '../part-selector/partSelectorApi';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  AllocateDocNoInput,
  AllocateDocNoResult,
  DocNumberSequenceRecord,
  DocTemplateListFilter,
  DocTemplateListResponse,
  DocTemplateRecord,
  DocTemplateUpsertInput,
  PilotBatchListFilter,
  PilotBatchListResponse,
  PilotBatchRecord,
  PilotBatchUpsertInput,
  PilotRunDeleteInput,
  PilotRunRecord,
  PilotRunResult,
  PilotRunUpsertInput,
  PilotYieldTrendResponse,
  RmaConvertToIssueInput,
  RmaConvertToIssueResult,
  RmaFeedbackRecord,
  RmaLinkEcrInput,
  RmaListFilter,
  RmaListResponse,
  RmaUpsertInput,
} from '../../shared/doc-rma-pilot/index';

export class DocRmaPilotApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DocRmaPilotApiError';
    this.status = status;
    this.code = code;
  }
}

export type PilotShortageSupplyStatus =
  | 'pending_po'
  | 'in_transit'
  | 'iqc_pending'
  | 'arrived'
  | 'substituted';

export type PilotShortageEditableSupplyStatus = Exclude<PilotShortageSupplyStatus, 'substituted'>;

export interface PilotShortageUrgeEntry {
  at: string;
  by_name: string;
  note: string;
}

export interface PilotShortageRecord {
  id: number;
  pilot_batch_id: number;
  material_sap_code: string;
  material_name: string;
  material_spec: string;
  required_qty: number;
  shortage_qty: number;
  is_blocking: boolean;
  supply_status: PilotShortageSupplyStatus;
  po_number: string;
  eta_date: string | null;
  follow_up_notes: string;
  substitute_sap_code: string | null;
  substitute_name: string | null;
  substitute_note: string | null;
  linked_issue_id: number | null;
  urge_count: number;
  last_urged_at: string | null;
  last_urged_by_name: string | null;
  last_urge_note: string | null;
  urge_history_json: PilotShortageUrgeEntry[] | string | null;
  created_by_name: string;
  created_at: string;
  updated_at: string;
  days_overdue?: number;
  is_overdue?: boolean;
  ex_proof_locked?: boolean;
}

export interface PilotShortageListResponse {
  lock_version: number;
  rows: PilotShortageRecord[];
}

export interface PilotShortageUpsertInput {
  pilot_batch_id: number;
  id?: number;
  expected_lock_version: number;
  material_sap_code?: string;
  material_name?: string;
  material_spec?: string;
  required_qty?: number;
  shortage_qty?: number;
  is_blocking?: boolean;
  po_number?: string;
  eta_date?: string | null;
  follow_up_notes?: string;
  supply_status?: PilotShortageEditableSupplyStatus;
}

export type PilotShortageMutationResult = PilotShortageRecord & {
  lock_version: number;
};

export interface PilotShortageSubstituteCandidate {
  source: 'bom' | 'avl';
  substitute_sap_code: string;
  substitute_name: string;
}

export interface PilotShortageSubstitutesResponse {
  lock_version: number;
  ex_proof_locked: boolean;
  rows: PilotShortageSubstituteCandidate[];
}

export interface PilotShortageApplySubstituteInput {
  pilot_batch_id: number;
  id: number;
  expected_lock_version: number;
  substitute_sap_code: string;
  substitute_name?: string;
  substitute_note?: string;
}

export interface PilotShortageUrgeInput {
  pilot_batch_id: number;
  id: number;
  expected_lock_version: number;
  note?: string;
}

export type PilotShortageUrgeResult = PilotShortageMutationResult & {
  delivery?: { inbox: number; feishu: number; failed: number };
};

export interface PilotShortageToIssueInput {
  pilot_batch_id: number;
  id: number;
  expected_lock_version: number;
}

export interface DocRmaPilotApiClient {
  listDocTemplates(filter?: DocTemplateListFilter): Promise<DocTemplateListResponse>;
  upsertDocTemplate(input: DocTemplateUpsertInput): Promise<DocTemplateRecord>;
  seedDefaultDocTemplates(): Promise<{ inserted: number; skipped: number; rows: DocTemplateRecord[] }>;
  allocateDocNo(input: AllocateDocNoInput): Promise<AllocateDocNoResult>;
  listDocNumberSequences(filter?: {
    prefix?: string;
    year_num?: number;
  }): Promise<{ rows: DocNumberSequenceRecord[]; total: number }>;
  listRmaFeedbacks(filter?: RmaListFilter): Promise<RmaListResponse>;
  upsertRmaFeedback(input: RmaUpsertInput): Promise<RmaFeedbackRecord>;
  convertRmaToIssue(input: RmaConvertToIssueInput): Promise<RmaConvertToIssueResult>;
  linkRmaToEcr(input: RmaLinkEcrInput): Promise<RmaFeedbackRecord>;
  getPilotFieldPolicy(): Promise<{ policy: PilotFieldPolicy; effective: PilotFieldPermissions }>;
  voidPilotBatch(input: { id: number; expected_lock_version: number; void_reason: string }): Promise<PilotBatchRecord>;
  listPilotIssues(batchId: number): Promise<{
    rows: IpdIssueRecord[];
    statusLabels: Record<IpdIssueRecord['status'], string>;
    severityLabels: Record<IpdIssueRecord['severity'], string>;
  }>;
  createPilotIssue(input: { pilot_batch_id: number } & Pick<IpdIssueCreateInput, 'title' | 'reproSteps' | 'severity' | 'priority'>): Promise<IpdIssueRecord>;
  listPilotBatches(filter?: PilotBatchListFilter): Promise<PilotBatchListResponse>;
  upsertPilotBatch(input: PilotBatchUpsertInput): Promise<PilotBatchRecord>;
  listPilotRuns(batchId: number): Promise<{ rows: PilotRunRecord[] }>;
  upsertPilotRun(input: PilotRunUpsertInput): Promise<PilotRunResult>;
  deletePilotRun(input: PilotRunDeleteInput): Promise<PilotRunResult>;
  listPilotShortages(batchId: number): Promise<PilotShortageListResponse>;
  upsertPilotShortage(input: PilotShortageUpsertInput): Promise<PilotShortageMutationResult>;
  listPilotShortageSubstitutes(input: {
    pilot_batch_id: number;
    id?: number;
    material_sap_code?: string;
  }): Promise<PilotShortageSubstitutesResponse>;
  applyPilotShortageSubstitute(
    input: PilotShortageApplySubstituteInput,
  ): Promise<PilotShortageMutationResult>;
  urgePilotShortage(input: PilotShortageUrgeInput): Promise<PilotShortageUrgeResult>;
  convertPilotShortageToIssue(
    input: PilotShortageToIssueInput,
  ): Promise<PilotShortageMutationResult>;
  getPilotYieldTrend(filter?: {
    project_id?: number;
    product_sap_code?: string;
  }): Promise<PilotYieldTrendResponse>;
}

let activeClient: APIClientLike | null = null;

export function setDocRmaPilotApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

function getAuthHeaders(client?: APIClientLike | null): Record<string, string> {
  return buildAuthHeaders(client ?? activeClient);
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
    `DOC_RMA_PILOT_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestDocRmaPilot<T>(
  client: APIClientLike | null | undefined,
  options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  },
): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `plmWorkbench:${options.action}`;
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
      throw new DocRmaPilotApiError(status, code, message);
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
    throw new DocRmaPilotApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createDocRmaPilotApi(client?: APIClientLike | null): DocRmaPilotApiClient {
  return {
    listDocTemplates: (filter = {}) =>
      requestDocRmaPilot<DocTemplateListResponse>(client, {
        action: 'docTemplateList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertDocTemplate: (input) =>
      requestDocRmaPilot<DocTemplateRecord>(client, {
        action: 'docTemplateUpsert',
        method: 'POST',
        params: input.id !== undefined ? { id: input.id } : undefined,
        data: input,
      }),

    seedDefaultDocTemplates: () =>
      requestDocRmaPilot<{ inserted: number; skipped: number; rows: DocTemplateRecord[] }>(client, {
        action: 'docTemplateSeedDefaults',
        method: 'POST',
        data: {},
      }),

    allocateDocNo: (input) =>
      requestDocRmaPilot<AllocateDocNoResult>(client, {
        action: 'docNoAllocate',
        method: 'POST',
        data: input,
      }),

    listDocNumberSequences: (filter = {}) =>
      requestDocRmaPilot<{ rows: DocNumberSequenceRecord[]; total: number }>(client, {
        action: 'docNoSequenceList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    listRmaFeedbacks: (filter = {}) =>
      requestDocRmaPilot<RmaListResponse>(client, {
        action: 'rmaFeedbackList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertRmaFeedback: (input) =>
      requestDocRmaPilot<RmaFeedbackRecord>(client, {
        action: 'rmaFeedbackUpsert',
        method: 'POST',
        params: input.id !== undefined ? { id: input.id } : undefined,
        data: input,
      }),

    convertRmaToIssue: (input) =>
      requestDocRmaPilot<RmaConvertToIssueResult>(client, {
        action: 'rmaConvertToIssue',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    linkRmaToEcr: (input) =>
      requestDocRmaPilot<RmaFeedbackRecord>(client, {
        action: 'rmaLinkEcr',
        method: 'POST',
        params: { id: input.id },
        data: input,
      }),

    getPilotFieldPolicy: () => requestDocRmaPilot(client, { action: 'pilotFieldPolicyGet' }),
    voidPilotBatch: data => requestDocRmaPilot(client, { action: 'pilotBatchVoid', method: 'POST', data }),
    listPilotIssues: pilot_batch_id => requestDocRmaPilot(client, { action: 'pilotBatchIssuesList', params: { pilot_batch_id } }),
    createPilotIssue: data => requestDocRmaPilot(client, { action: 'pilotBatchIssueCreate', method: 'POST', data }),

    listPilotBatches: (filter = {}) =>
      requestDocRmaPilot<PilotBatchListResponse>(client, {
        action: 'pilotBatchList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),

    upsertPilotBatch: (input) =>
      requestDocRmaPilot<PilotBatchRecord>(client, {
        action: 'pilotBatchUpsert',
        method: 'POST',
        params: input.id !== undefined ? { id: input.id } : undefined,
        data: input,
      }),

    listPilotRuns: (batchId) =>
      requestDocRmaPilot(client, { action: 'pilotBatchRunList', params: { pilot_batch_id: batchId } }),

    upsertPilotRun: (data) =>
      requestDocRmaPilot(client, { action: 'pilotBatchRunUpsert', method: 'POST', data }),

    deletePilotRun: (data) =>
      requestDocRmaPilot(client, { action: 'pilotBatchRunDelete', method: 'POST', data }),

    listPilotShortages: (batchId) =>
      requestDocRmaPilot<PilotShortageListResponse>(client, {
        action: 'pilotBatchShortageList',
        method: 'GET',
        params: { pilot_batch_id: batchId },
      }),

    upsertPilotShortage: (data) =>
      requestDocRmaPilot<PilotShortageMutationResult>(client, {
        action: 'pilotBatchShortageUpsert',
        method: 'POST',
        data,
      }),

    listPilotShortageSubstitutes: (input) =>
      requestDocRmaPilot<PilotShortageSubstitutesResponse>(client, {
        action: 'pilotBatchShortageSubstitutes',
        method: 'GET',
        params: input as Record<string, unknown>,
      }),

    applyPilotShortageSubstitute: (data) =>
      requestDocRmaPilot<PilotShortageMutationResult>(client, {
        action: 'pilotBatchShortageApplySubstitute',
        method: 'POST',
        data,
      }),

    urgePilotShortage: (data) =>
      requestDocRmaPilot<PilotShortageUrgeResult>(client, {
        action: 'pilotBatchShortageUrge',
        method: 'POST',
        data,
      }),

    convertPilotShortageToIssue: (data) =>
      requestDocRmaPilot<PilotShortageMutationResult>(client, {
        action: 'pilotBatchShortageToIssue',
        method: 'POST',
        data,
      }),

    getPilotYieldTrend: (filter = {}) =>
      requestDocRmaPilot<PilotYieldTrendResponse>(client, {
        action: 'pilotYieldTrendGet',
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
    // Peer dependency absent in standalone / Vitest JSDOM environment
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') return nbGlobal.useAPIClient;
  return null;
}

export function useDocRmaPilotApi(explicitClient?: APIClientLike | null): DocRmaPilotApiClient {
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
    if (resolved) setDocRmaPilotApiClient(resolved);
  }, [resolved]);
  return useMemo(() => createDocRmaPilotApi(resolved), [resolved]);
}

const defaultApi = createDocRmaPilotApi(null);
export const fetchDocTemplatesApi = defaultApi.listDocTemplates;
export const upsertDocTemplateApi = defaultApi.upsertDocTemplate;
export const allocateDocNoApi = defaultApi.allocateDocNo;
export const fetchRmaFeedbacksApi = defaultApi.listRmaFeedbacks;
export const upsertRmaFeedbackApi = defaultApi.upsertRmaFeedback;
export const convertRmaToIssueApi = defaultApi.convertRmaToIssue;
export const fetchPilotBatchesApi = defaultApi.listPilotBatches;
export const upsertPilotBatchApi = defaultApi.upsertPilotBatch;
export const fetchPilotYieldTrendApi = defaultApi.getPilotYieldTrend;

registerTransport(setDocRmaPilotApiClient);
