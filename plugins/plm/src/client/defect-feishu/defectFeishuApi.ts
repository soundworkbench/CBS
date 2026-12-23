import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders, unwrapData } from '../part-selector/partSelectorApi';
import { useEffect } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  FeishuApprovalCardListFilter,
  FeishuApprovalCardListResponse,
  FeishuApprovalDispatchInput,
  FeishuApprovalDispatchResponse,
  UnifiedDefectListFilter,
  UnifiedDefectListResponse,
  UnifiedDefectSyncInput,
  UnifiedDefectSyncResponse,
} from '../../shared/defect-feishu/index';

export class DefectFeishuApiError extends Error {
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
    this.name = 'DefectFeishuApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let activeClient: APIClientLike | null = null;

export function setDefectFeishuApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

export function getDefectFeishuApiClient(): APIClientLike | null {
  return activeClient;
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
  return typeof nbGlobal?.useAPIClient === 'function' ? nbGlobal.useAPIClient : null;
}

export function useDefectFeishuAuth(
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
      setDefectFeishuApiClient(resolvedClient);
    }
  }, [resolvedClient]);

  return resolvedClient;
}

function getAuthHeaders(): Record<string, string> {
  return buildAuthHeaders(activeClient, { authenticator: true, role: 'storage' });
}

function extractErrorMeta(payload: unknown, fallbackStatus: number): DefectFeishuApiError {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, any>) : {};
  const errObj = obj.error && typeof obj.error === 'object' ? obj.error : obj;
  const code = String(errObj.code ?? obj.code ?? 'REQUEST_FAILED');
  const message = String(errObj.message ?? obj.message ?? `请求失败（HTTP ${fallbackStatus}）`);
  return new DefectFeishuApiError(fallbackStatus, code, message, errObj);
}

async function requestAction<T>(
  action: string,
  method: 'GET' | 'POST',
  params?: Record<string, string | undefined>,
  body?: unknown,
): Promise<T> {
  const url = `plmWorkbench:${action}`;
  const cleanParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined && v !== '') cleanParams[k] = v;
  }

  if (activeClient && typeof activeClient.request === 'function') {
    try {
      const res = await activeClient.request({
        url,
        method,
        ...(Object.keys(cleanParams).length > 0 ? { params: cleanParams } : {}),
        ...(body !== undefined ? { data: body } : {}),
      });
      return unwrapData<T>(res?.data ?? res);
    } catch (err: any) {
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const data = err?.response?.data ?? err;
      throw extractErrorMeta(data, status);
    }
  }

  const qs = new URLSearchParams(cleanParams).toString();
  const fullUrl = `/api/${url}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...getAuthHeaders(),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const resp = await fetch(fullUrl, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw extractErrorMeta(json, resp.status);
  }
  return unwrapData<T>(json);
}

export async function fetchUnifiedDefects(
  filter: UnifiedDefectListFilter = {},
): Promise<UnifiedDefectListResponse> {
  return requestAction<UnifiedDefectListResponse>('unifiedDefectsList', 'GET', {
    sourceOrigin: filter.sourceOrigin,
    severity: filter.severity,
    status: filter.status,
    projectId: filter.projectId,
    material: filter.material,
    q: filter.q,
  });
}

export async function syncUnifiedDefectApi(
  input: UnifiedDefectSyncInput,
): Promise<UnifiedDefectSyncResponse> {
  return requestAction<UnifiedDefectSyncResponse>('unifiedDefectSync', 'POST', undefined, input);
}

export async function dispatchFeishuApprovalCardApi(
  input: FeishuApprovalDispatchInput,
): Promise<FeishuApprovalDispatchResponse> {
  return requestAction<FeishuApprovalDispatchResponse>(
    'feishuApprovalDispatch',
    'POST',
    undefined,
    input,
  );
}

export async function fetchFeishuApprovalCards(
  filter: FeishuApprovalCardListFilter = {},
): Promise<FeishuApprovalCardListResponse> {
  return requestAction<FeishuApprovalCardListResponse>('feishuApprovalCardsList', 'GET', {
    status: filter.status,
    targetType: filter.targetType,
    deliveryMode: filter.deliveryMode,
    q: filter.q,
  });
}

registerTransport(setDefectFeishuApiClient);
