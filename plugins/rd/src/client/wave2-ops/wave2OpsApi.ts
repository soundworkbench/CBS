import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BulkAvlImportRequest,
  BulkAvlImportResponse,
  BulkCertImportRequest,
  BulkCertImportResponse,
  BulkImportKind,
  InsightsReconcileRequest,
  InsightsReconcileStatusResponse,
  InsightsReconcileSummary,
} from '../../shared/wave2-ops/index';

export class Wave2OpsApiError extends Error {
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
    this.name = 'Wave2OpsApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let activeWave2Client: APIClientLike | null = null;

export function setWave2OpsApiClient(client: APIClientLike | null): void {
  activeWave2Client = client;
}

export function getWave2OpsApiClient(): APIClientLike | null {
  return activeWave2Client;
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
 * Automatically binds NocoBase host `useAPIClient()` (or an explicit client) into
 * the Wave 2 Ops API layer so all `/api/rdWorkbench:*` calls reuse NocoBase auth state.
 */
export function useWave2OpsAuth(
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
      setWave2OpsApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}

function getAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    activeWave2Client as unknown as {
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
    const role = window.localStorage.getItem('NOCOBASE_ROLE');
    if (role) headers['X-Role'] = role;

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
    `WAVE2_OPS_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  let details: Record<string, unknown> | undefined =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);

  // P1-4: Server sendError() spreads details flat onto both `error` and top-level body.
  if (!details) {
    const source = nested ?? obj;
    if (source && typeof source === 'object') {
      const extracted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(source)) {
        if (k === 'code' || k === 'message' || k === 'error' || k === 'errors') continue;
        extracted[k] = v;
      }
      if (Object.keys(extracted).length > 0) {
        details = extracted;
      }
    }
  }

  return { code, message, details };
}

async function requestWave2Ops<T>(options: {
  action: string;
  method?: 'GET' | 'POST';
  params?: Record<string, unknown>;
  data?: unknown;
}): Promise<T> {
  const method = options.method ?? 'GET';
  const actionUrl = `rdWorkbench:${options.action}`;

  if (activeWave2Client && typeof activeWave2Client.request === 'function') {
    try {
      const res = await activeWave2Client.request({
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
      throw new Wave2OpsApiError(status, code, message, details);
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
    throw new Wave2OpsApiError(response.status, code, message, details);
  }
  return unwrapResponseData<T>(raw);
}

// ==================== API Endpoints ====================

export function fetchInsightsReconcileStatus(): Promise<InsightsReconcileStatusResponse> {
  return requestWave2Ops<InsightsReconcileStatusResponse>({
    action: 'insightsReconcileStatus',
    method: 'GET',
  });
}

export function runInsightsReconcileApi(
  input: InsightsReconcileRequest = {},
): Promise<InsightsReconcileSummary> {
  return requestWave2Ops<InsightsReconcileSummary>({
    action: 'insightsReconcileRun',
    method: 'POST',
    data: input,
  });
}

export function bulkImportComplianceCertsApi(
  input: BulkCertImportRequest,
): Promise<BulkCertImportResponse> {
  return requestWave2Ops<BulkCertImportResponse>({
    action: 'plmComplianceBulkImport',
    method: 'POST',
    data: input,
  });
}

export function bulkImportAvlSuppliersApi(
  input: BulkAvlImportRequest,
): Promise<BulkAvlImportResponse> {
  return requestWave2Ops<BulkAvlImportResponse>({
    action: 'plmAvlBulkImport',
    method: 'POST',
    data: input,
  });
}

// ==================== CSV Templates (Zero PII / Zero Price) ====================

export const COMPLIANCE_CERT_CSV_TEMPLATE = [
  'certNo,certType,material,productName,authority,issuedAt,expiresAt,safetyCritical,note',
  'EX-2026-001,防爆Ex,5010001735,UNIT-338 光学成像仪,国家防爆电气质检中心,2024-06-01,2027-05-31,true,Ex ib IIC T4 Gb',
  'CE-2026-002,CE,5011000954,UNIT2987 记录仪,TUV Rheinland,2025-01-15,2028-01-14,false,EN IEC 61326-1',
].join('\n');

export const AVL_SUPPLIER_CSV_TEMPLATE = [
  'sapCode,vendor,role,mpn,status,note',
  '5013000237,华东精密电子厂,主,HD-RK3588-REV2,approved,主力 PCBA 供应',
  '5013000237,华南智造科技,备,HN-RK3588-ALT,approved,二供验证通过',
].join('\n');

export function getCsvTemplateMeta(kind: BulkImportKind): {
  fileName: string;
  content: string;
} {
  if (kind === 'compliance_certs') {
    return {
      fileName: 'soundworkbench-compliance-certs-template.csv',
      content: COMPLIANCE_CERT_CSV_TEMPLATE,
    };
  }
  return {
    fileName: 'soundworkbench-procurement-avl-template.csv',
    content: AVL_SUPPLIER_CSV_TEMPLATE,
  };
}

export function downloadCsvTemplate(kind: BulkImportKind): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const { fileName, content } = getCsvTemplateMeta(kind);
  const blob = new Blob([`\uFEFF${content}`], { type: 'text/csv;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(objectUrl);
  }
}

registerTransport(setWave2OpsApiClient);
