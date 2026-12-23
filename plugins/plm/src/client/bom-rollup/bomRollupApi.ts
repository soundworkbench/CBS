import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import { buildAuthHeaders, unwrapData } from '../part-selector/partSelectorApi';
import { useEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type {
  BomCostTargetRecord,
  BomCostTargetsListFilter,
  BomCostTargetsListResponse,
  BomCostTargetUpsertInput,
  BomRollupCalculateInput,
  BomRollupResult,
  PartTargetCostRecord,
  PartTargetCostsListFilter,
  PartTargetCostsListResponse,
  PartTargetCostUpsertInput,
} from '../../shared/bom-rollup/index';

export class BomRollupApiError extends Error {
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
    this.name = 'BomRollupApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface BomRollupApiClient {
  calculateRollup(input: BomRollupCalculateInput): Promise<BomRollupResult>;
  saveSnapshot(input: {
    product_sap_code: string;
    bom_key?: string;
    plant?: string;
    max_depth?: number;
    expected_lock_version?: number;
  }): Promise<BomRollupResult>;
  listBomCostTargets(filter?: BomCostTargetsListFilter): Promise<BomCostTargetsListResponse>;
  upsertBomCostTarget(
    input: BomCostTargetUpsertInput,
  ): Promise<{ record: BomCostTargetRecord; created: boolean }>;
  listPartTargetCosts(filter?: PartTargetCostsListFilter): Promise<PartTargetCostsListResponse>;
  upsertPartTargetCost(
    input: PartTargetCostUpsertInput,
  ): Promise<{ record: PartTargetCostRecord; created: boolean }>;
}

let activeClient: APIClientLike | null = null;

export function setBomRollupApiClient(client: APIClientLike | null): void {
  activeClient = client;
}

function getAuthHeaders(client?: APIClientLike | null): Record<string, string> {
  return buildAuthHeaders(client ?? activeClient, { role: 'client-and-storage' });
}

function extractApiError(
  status: number,
  payload: unknown,
  fallbackMessage: string,
): BomRollupApiError {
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
    `BOM_ROLLUP_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  const details: Record<string, unknown> = { ...(obj ?? {}), ...(nested ?? {}) };
  delete details.error;
  return new BomRollupApiError(status, code, message, details);
}

async function requestBomRollup<T>(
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

  const qs = new URLSearchParams(cleanParams).toString();
  const url = `/api/plmWorkbench:${options.action}${qs ? `?${qs}` : ''}`;
  const headers: Record<string, string> = {
    ...getAuthHeaders(resolvedClient),
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(options.data ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!res.ok) {
    throw extractApiError(res.status, parsed, `请求失败 (${res.status})`);
  }
  return unwrapData<T>(parsed);
}

export function createBomRollupApi(client?: APIClientLike | null): BomRollupApiClient {
  return {
    calculateRollup(input) {
      return requestBomRollup<BomRollupResult>(client, {
        action: 'bomRollupCalculate',
        method: 'GET',
        params: {
          product_sap_code: input.product_sap_code,
          bom_key: input.bom_key,
          plant: input.plant,
          max_depth: input.max_depth,
          save_snapshot: input.save_snapshot ? '1' : undefined,
          expected_lock_version: input.expected_lock_version,
        },
      });
    },

    saveSnapshot(input) {
      return requestBomRollup<BomRollupResult>(client, {
        action: 'bomRollupSnapshotSave',
        method: 'POST',
        data: input,
      });
    },

    listBomCostTargets(filter = {}) {
      return requestBomRollup<BomCostTargetsListResponse>(client, {
        action: 'bomCostTargetsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      });
    },

    upsertBomCostTarget(input) {
      return requestBomRollup<{ record: BomCostTargetRecord; created: boolean }>(client, {
        action: 'bomCostTargetUpsert',
        method: 'POST',
        data: input,
      });
    },

    listPartTargetCosts(filter = {}) {
      return requestBomRollup<PartTargetCostsListResponse>(client, {
        action: 'partTargetCostsList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      });
    },

    upsertPartTargetCost(input) {
      return requestBomRollup<{ record: PartTargetCostRecord; created: boolean }>(client, {
        action: 'partTargetCostUpsert',
        method: 'POST',
        data: input,
      });
    },
  };
}

export function useBomRollupApi(client?: APIClientLike | null): BomRollupApiClient {
  useEffect(() => {
    if (client) setBomRollupApiClient(client);
  }, [client]);
  return useMemo(() => createBomRollupApi(client), [client]);
}

registerTransport(setBomRollupApiClient);
