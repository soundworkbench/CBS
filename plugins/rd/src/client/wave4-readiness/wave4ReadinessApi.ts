import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  CadPilotAgentRecord,
  CadPilotDashboardResponse,
  CadPilotHeartbeatInput,
  CadPilotRegisterInput,
  CadPilotStatus,
  CadPilotTool,
  CadPilotVerifyInput,
  FeishuSunsetReadinessReport,
  SapWritebackActionByIdInput,
  SapWritebackCreateInput,
  SapWritebackListFilter,
  SapWritebackListResponse,
  SapWritebackStagingRecord,
} from '../../shared/wave4-readiness/index';

export class Wave4ReadinessApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'Wave4ReadinessApiError';
    this.status = status;
    this.code = code;
  }
}

export interface CadPilotFilterParams {
  cad_tool?: CadPilotTool | 'ALL';
  status?: CadPilotStatus | 'ALL';
  q?: string;
}

export interface Wave4ReadinessApiClient {
  listSapWriteback(filter?: SapWritebackListFilter): Promise<SapWritebackListResponse>;
  createSapWriteback(input: SapWritebackCreateInput): Promise<SapWritebackStagingRecord>;
  revalidateSapWriteback(input: SapWritebackActionByIdInput): Promise<SapWritebackStagingRecord>;
  approveSapWriteback(input: SapWritebackActionByIdInput): Promise<SapWritebackStagingRecord>;
  dryRunSapWriteback(input: SapWritebackActionByIdInput): Promise<SapWritebackStagingRecord>;
  getFeishuSunsetReadiness(): Promise<FeishuSunsetReadinessReport>;
  listCadPilots(filter?: CadPilotFilterParams): Promise<CadPilotDashboardResponse>;
  registerCadPilot(input: CadPilotRegisterInput): Promise<CadPilotAgentRecord>;
  heartbeatCadPilot(input: CadPilotHeartbeatInput): Promise<CadPilotAgentRecord>;
  verifyCadPilot(input: CadPilotVerifyInput): Promise<CadPilotAgentRecord>;
}

let activeClient: APIClientLike | null = null;

export function setWave4ReadinessApiClient(client: APIClientLike | null): void {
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
    `WAVE4_READINESS_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

async function requestWave4<T>(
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
      throw new Wave4ReadinessApiError(status, code, message);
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
    throw new Wave4ReadinessApiError(response.status, code, message);
  }
  return unwrapResponseData<T>(raw);
}

export function createWave4ReadinessApi(
  client?: APIClientLike | null,
): Wave4ReadinessApiClient {
  return {
    listSapWriteback: (filter = {}) =>
      requestWave4<SapWritebackListResponse>(client, {
        action: 'sapWritebackList',
        method: 'GET',
        params: {
          q: filter.q,
          operation_type: filter.operation_type,
          status: filter.status,
          page: filter.page,
          pageSize: filter.pageSize,
        },
      }),
    createSapWriteback: (input) =>
      requestWave4<SapWritebackStagingRecord>(client, {
        action: 'sapWritebackCreate',
        method: 'POST',
        data: input,
      }),
    revalidateSapWriteback: (input) =>
      requestWave4<SapWritebackStagingRecord>(client, {
        action: 'sapWritebackRevalidate',
        method: 'POST',
        data: input,
      }),
    approveSapWriteback: (input) =>
      requestWave4<SapWritebackStagingRecord>(client, {
        action: 'sapWritebackApprove',
        method: 'POST',
        data: input,
      }),
    dryRunSapWriteback: (input) =>
      requestWave4<SapWritebackStagingRecord>(client, {
        action: 'sapWritebackDryRun',
        method: 'POST',
        data: input,
      }),
    getFeishuSunsetReadiness: () =>
      requestWave4<FeishuSunsetReadinessReport>(client, {
        action: 'feishuSunsetReadiness',
        method: 'GET',
      }),
    listCadPilots: (filter = {}) =>
      requestWave4<CadPilotDashboardResponse>(client, {
        action: 'cadPilotList',
        method: 'GET',
        params: {
          cad_tool: filter.cad_tool,
          status: filter.status,
          q: filter.q,
        },
      }),
    registerCadPilot: (input) =>
      requestWave4<CadPilotAgentRecord>(client, {
        action: 'cadPilotRegister',
        method: 'POST',
        data: input,
      }),
    heartbeatCadPilot: (input) =>
      requestWave4<CadPilotAgentRecord>(client, {
        action: 'cadPilotHeartbeat',
        method: 'POST',
        data: input,
      }),
    verifyCadPilot: (input) =>
      requestWave4<CadPilotAgentRecord>(client, {
        action: 'cadPilotVerify',
        method: 'POST',
        data: input,
      }),
  };
}

export function useWave4ReadinessApi(
  client?: APIClientLike | null,
): Wave4ReadinessApiClient {
  useEffect(() => {
    if (client) {
      setWave4ReadinessApiClient(client);
    }
  }, [client]);

  return useMemo(() => createWave4ReadinessApi(client), [client]);
}

registerTransport(setWave4ReadinessApiClient);
