import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  PositiveBigIntIdSchema,
  type BigIntId,
  type CapacityBudgetUpsertInput,
  type CapacityBudgetsListResponse,
  type CapacityHeatmapResponse,
  type DeptCapacityBudgetRecord,
  type ProjectScheduleBaselineRecord,
  type ScheduleBaselineComparisonResponse,
  type ScheduleBaselineFreezeInput,
  type ScheduleBaselinesListResponse,
} from '../../shared/capacity-baseline/index';

export class CapacityBaselineApiError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CapacityBaselineApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let activeCapacityClient: APIClientLike | null = null;

export function setCapacityBaselineApiClient(client: APIClientLike | null): void {
  activeCapacityClient = client;
}

export function getCapacityBaselineApiClient(): APIClientLike | null {
  return activeCapacityClient;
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
    // Peer dependency absent in Vitest JSDOM / standalone environments
  }
  const nbGlobal = (
    globalThis as unknown as { NocoBaseClient?: { useAPIClient?: UseApiClientHook } }
  ).NocoBaseClient;
  if (typeof nbGlobal?.useAPIClient === 'function') {
    return nbGlobal.useAPIClient;
  }
  return null;
}

export function useCapacityBaselineAuth(
  explicitApiClient?: APIClientLike | null,
): APIClientLike | null {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }

  const resolvedClient = explicitApiClient ?? contextClient;

  useEffect(() => {
    if (resolvedClient) {
      setCapacityBaselineApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    activeCapacityClient as unknown as {
      auth?: {
        getToken?: () => string;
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
    const authenticator = authApi?.getAuthenticator?.() ?? authApi?.authenticator;
    if (typeof authenticator === 'string' && authenticator.trim()) {
      headers['X-Authenticator'] = authenticator.trim();
    }
  } catch {
    // ignore
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const storedToken = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (storedToken) headers.Authorization = `Bearer ${storedToken}`;
    }
    if (!headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
    const locale =
      window.localStorage.getItem('NOCOBASE_LOCALE') ||
      (typeof navigator !== 'undefined' ? navigator.language : '');
    if (locale) headers['X-Locale'] = locale;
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
): { code: string; message: string; details?: Record<string, unknown> } {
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
    `CAPACITY_BASELINE_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);
  return { code, message, details };
}

async function requestCapacityBaseline<T>(options: {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
}): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `rdWorkbench:${options.action}`;

  if (activeCapacityClient && typeof activeCapacityClient.request === 'function') {
    try {
      const res = await activeCapacityClient.request({
        url: actionUrl,
        method: method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapResponseData<T>(res.data);
    } catch (err: any) {
      if (canceled(err)) throw err;
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const { code, message, details } = extractApiError(
        status,
        err?.response?.data,
        err?.message || `请求失败 (${status})`,
      );
      throw new CapacityBaselineApiError(status, code, message, details);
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
    const { code, message, details } = extractApiError(
      response.status,
      raw,
      `请求失败 (${response.status})`,
    );
    throw new CapacityBaselineApiError(response.status, code, message, details);
  }
  return unwrapResponseData<T>(raw);
}

// ==================== Public API Functions ====================

export function fetchCapacityHeatmapApi(
  params: { startMonth?: string; months?: number; projectId?: string } = {},
): Promise<CapacityHeatmapResponse> {
  return requestCapacityBaseline<CapacityHeatmapResponse>({
    action: 'capacityHeatmap',
    method: 'GET',
    params,
  });
}

export function fetchCapacityBudgetsApi(
  params: { startMonth?: string; months?: number; deptCode?: string } = {},
): Promise<CapacityBudgetsListResponse> {
  return requestCapacityBaseline<CapacityBudgetsListResponse>({
    action: 'capacityBudgetsList',
    method: 'GET',
    params,
  });
}

export function upsertCapacityBudgetApi(
  input: CapacityBudgetUpsertInput,
): Promise<DeptCapacityBudgetRecord> {
  return requestCapacityBaseline<DeptCapacityBudgetRecord>({
    action: 'capacityBudgetUpsert',
    method: 'POST',
    data: input,
  });
}

function validateOptionalBigIntParam(
  raw: BigIntId | undefined,
  fieldLabel: string,
): string | undefined {
  if (raw === undefined) return undefined;
  const parsed = PositiveBigIntIdSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CapacityBaselineApiError(
      400,
      'INVALID_BIGINT_ID',
      parsed.error.issues[0]?.message || `${fieldLabel} 必须是正安全整数或合法 BIGINT 十进制字符串`,
      { field: fieldLabel },
    );
  }
  return parsed.data;
}

export async function fetchScheduleBaselinesApi(
  params: { projectId?: BigIntId; projectCode?: string } = {},
): Promise<ScheduleBaselinesListResponse> {
  const safeProjectId = validateOptionalBigIntParam(params.projectId, '项目 ID');
  return requestCapacityBaseline<ScheduleBaselinesListResponse>({
    action: 'scheduleBaselinesList',
    method: 'GET',
    params: { ...params, projectId: safeProjectId },
  });
}

export async function freezeScheduleBaselineApi(
  input: ScheduleBaselineFreezeInput,
): Promise<ProjectScheduleBaselineRecord> {
  const safeProjectId = validateOptionalBigIntParam(input.projectId, '项目 ID');
  return requestCapacityBaseline<ProjectScheduleBaselineRecord>({
    action: 'scheduleBaselineFreeze',
    method: 'POST',
    data: { ...input, ...(safeProjectId !== undefined ? { projectId: safeProjectId } : {}) },
  });
}

export async function compareScheduleBaselineApi(params: {
  projectId?: BigIntId;
  projectCode?: string;
  baselineId?: BigIntId;
  baselineTag?: string;
}): Promise<ScheduleBaselineComparisonResponse> {
  const safeProjectId = validateOptionalBigIntParam(params.projectId, '项目 ID');
  const safeBaselineId = validateOptionalBigIntParam(params.baselineId, '基线 ID');
  return requestCapacityBaseline<ScheduleBaselineComparisonResponse>({
    action: 'scheduleBaselineCompare',
    method: 'GET',
    params: { ...params, projectId: safeProjectId, baselineId: safeBaselineId },
  });
}

registerTransport(setCapacityBaselineApiClient);
