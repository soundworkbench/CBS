import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BusinessCaseCreateInput,
  BusinessCaseFreezeInput,
  BusinessCaseListFilter,
  BusinessCaseListResponse,
  BusinessCaseRecord,
  BusinessCaseUpdateInput,
  PostLaunchReviewCreateInput,
  PostLaunchReviewListFilter,
  PostLaunchReviewListResponse,
  PostLaunchReviewRecord,
  PostLaunchReviewUpdateInput,
  RoadmapDependencyCreateInput,
  RoadmapDependencyRecord,
  RoadmapDependencyUpdateInput,
  RoadmapDepsListFilter,
  RoadmapDepsListResponse,
  ScenarioComparisonResult,
} from '../../shared/commercial-loop/index';

export class CommercialLoopApiError extends Error {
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
    this.name = 'CommercialLoopApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface CommercialLoopApiClient {
  listBusinessCases(filter?: BusinessCaseListFilter): Promise<BusinessCaseListResponse>;
  getBusinessCase(id: number): Promise<BusinessCaseRecord>;
  createBusinessCase(input: BusinessCaseCreateInput): Promise<BusinessCaseRecord>;
  updateBusinessCase(id: number, patch: BusinessCaseUpdateInput): Promise<BusinessCaseRecord>;
  freezeBusinessCase(id: number, input: BusinessCaseFreezeInput): Promise<BusinessCaseRecord>;
  compareBusinessCases(projectCode: string): Promise<ScenarioComparisonResult>;
  listRoadmapDeps(filter?: RoadmapDepsListFilter): Promise<RoadmapDepsListResponse>;
  createRoadmapDep(input: RoadmapDependencyCreateInput): Promise<RoadmapDependencyRecord>;
  updateRoadmapDep(id: number, patch: RoadmapDependencyUpdateInput): Promise<RoadmapDependencyRecord>;
  deleteRoadmapDep(id: number): Promise<{ deleted: boolean; id: number }>;
  listPostLaunchReviews(filter?: PostLaunchReviewListFilter): Promise<PostLaunchReviewListResponse>;
  createPostLaunchReview(input: PostLaunchReviewCreateInput): Promise<PostLaunchReviewRecord>;
  updatePostLaunchReview(
    id: number,
    patch: PostLaunchReviewUpdateInput,
  ): Promise<PostLaunchReviewRecord>;
}

let activeHostClient: APIClientLike | null = null;

export function setCommercialLoopApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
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

function getAuthHeaders(hostClient: APIClientLike | null): Record<string, string> {
  const headers: Record<string, string> = {};
  const authApi = (
    hostClient as unknown as {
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
    // Ignore client auth read failure
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    if (!headers.Authorization) {
      const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (stored) headers.Authorization = `Bearer ${stored}`;
    }
    if (!headers['X-Authenticator']) {
      const storedAuth = window.localStorage.getItem('NOCOBASE_AUTH');
      if (storedAuth) headers['X-Authenticator'] = storedAuth;
    }
  }
  return headers;
}

function unwrapData<T>(payload: unknown): T {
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

function extractError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): { code: string; message: string; details?: Record<string, unknown> } {
  const obj = (payload && typeof payload === 'object' ? payload : null) as Record<string, any> | null;
  const nested = obj?.error && typeof obj.error === 'object' ? obj.error : null;
  const firstNb = Array.isArray(obj?.errors) ? obj.errors[0] : null;
  const code =
    (typeof nested?.code === 'string' && nested.code) ||
    (typeof obj?.code === 'string' && obj.code) ||
    (typeof firstNb?.code === 'string' && firstNb.code) ||
    `COMMERCIAL_LOOP_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  let details: Record<string, unknown> | undefined =
    (nested?.details && typeof nested.details === 'object' ? nested.details : undefined) ??
    (obj?.details && typeof obj.details === 'object' ? obj.details : undefined);
  if (!details) {
    const source = nested ?? obj;
    if (source && typeof source === 'object') {
      const extracted: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(source)) {
        if (k === 'code' || k === 'message' || k === 'error' || k === 'errors') continue;
        extracted[k] = v;
      }
      if (Object.keys(extracted).length > 0) details = extracted;
    }
  }
  return { code, message, details };
}

export function createCommercialLoopApi(
  hostClient: APIClientLike | null = activeHostClient,
): CommercialLoopApiClient {
  async function request<T>(options: {
    action: string;
    method?: 'GET' | 'POST';
    params?: Record<string, unknown>;
    data?: unknown;
  }): Promise<T> {
    const method = options.method ?? 'GET';
    const client = hostClient ?? activeHostClient;

    if (client && typeof client.request === 'function') {
      try {
        const res = await client.request({
          url: `rdWorkbench:${options.action}`,
          method: method.toLowerCase(),
          params: options.params,
          data: options.data,
        });
        return unwrapData<T>(res.data);
      } catch (err: any) {
        if (canceled(err)) throw err;
        const status = Number(err?.response?.status ?? err?.status ?? 500);
        const { code, message, details } = extractError(
          status,
          err?.response?.data,
          err?.message || `请求失败 (${status})`,
        );
        throw new CommercialLoopApiError(status, code, message, details);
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
      ...getAuthHeaders(client),
    };
    const init: RequestInit = { method, credentials: 'same-origin', headers };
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
      const { code, message, details } = extractError(
        response.status,
        raw,
        `请求失败 (${response.status})`,
      );
      throw new CommercialLoopApiError(response.status, code, message, details);
    }
    return unwrapData<T>(raw);
  }

  return {
    listBusinessCases: (filter = {}) =>
      request<BusinessCaseListResponse>({
        action: 'businessCasesList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    getBusinessCase: (id) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseGet',
        method: 'GET',
        params: { id },
      }),
    createBusinessCase: (input) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseCreate',
        method: 'POST',
        data: input,
      }),
    updateBusinessCase: (id, patch) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseUpdate',
        method: 'POST',
        data: { id, ...patch },
      }),
    freezeBusinessCase: (id, input) =>
      request<BusinessCaseRecord>({
        action: 'businessCaseFreeze',
        method: 'POST',
        data: { id, ...input },
      }),
    compareBusinessCases: (projectCode) =>
      request<ScenarioComparisonResult>({
        action: 'businessCaseCompare',
        method: 'GET',
        params: { project_code: projectCode },
      }),
    listRoadmapDeps: (filter = {}) =>
      request<RoadmapDepsListResponse>({
        action: 'roadmapDepsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createRoadmapDep: (input) =>
      request<RoadmapDependencyRecord>({
        action: 'roadmapDepCreate',
        method: 'POST',
        data: input,
      }),
    updateRoadmapDep: (id, patch) =>
      request<RoadmapDependencyRecord>({
        action: 'roadmapDepUpdate',
        method: 'POST',
        data: { id, ...patch },
      }),
    deleteRoadmapDep: (id) =>
      request<{ deleted: boolean; id: number }>({
        action: 'roadmapDepDelete',
        method: 'POST',
        data: { id },
      }),
    listPostLaunchReviews: (filter = {}) =>
      request<PostLaunchReviewListResponse>({
        action: 'plrList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    createPostLaunchReview: (input) =>
      request<PostLaunchReviewRecord>({
        action: 'plrCreate',
        method: 'POST',
        data: input,
      }),
    updatePostLaunchReview: (id, patch) =>
      request<PostLaunchReviewRecord>({
        action: 'plrUpdate',
        method: 'POST',
        data: { id, ...patch },
      }),
  };
}

export function useCommercialLoopApi(
  explicitClient?: APIClientLike | null,
): CommercialLoopApiClient {
  let contextClient: APIClientLike | null = null;
  const hostHook = resolveHostUseApiClient();
  if (hostHook) {
    try {
      contextClient = hostHook();
    } catch {
      contextClient = null;
    }
  }
  const resolved = explicitClient ?? contextClient;

  useEffect(() => {
    if (resolved) setCommercialLoopApiClient(resolved);
  }, [resolved]);

  return useMemo(() => createCommercialLoopApi(resolved), [resolved]);
}

registerTransport(setCommercialLoopApiClient);
