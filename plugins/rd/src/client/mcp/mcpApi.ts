import { useEffect, useLayoutEffect, useMemo } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { canceled } from '../api/feedback';
import { registerTransport } from '../api/injectAllApiClients';
import mcpSettingsCss from './mcp-settings.css?raw';

const MCP_STYLE_ID = 'swb-rd-mcp-settings-styles';

export function ensureMcpSettingsStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const existing = document.getElementById(MCP_STYLE_ID);
  if (existing) {
    if (existing.textContent !== mcpSettingsCss) existing.textContent = mcpSettingsCss;
    return;
  }
  const style = document.createElement('style');
  style.id = MCP_STYLE_ID;
  style.textContent = mcpSettingsCss;
  document.head.appendChild(style);
}

export function useMcpSettingsStyles(): void {
  useLayoutEffect(() => {
    ensureMcpSettingsStyles();
  }, []);
}

export type McpKeyStatus = 'active' | 'expired' | 'revoked';
export type McpTtlDays = 30 | 90 | 180 | 365;
export type McpAuditStatus = 'ok' | 'denied' | 'error';
export type McpAuditActionKind = 'read' | 'write' | 'protocol' | 'admin_revoke';

export interface McpKeyRow {
  id: number | string;
  keyId: string;
  keyPrefix: string;
  name: string;
  expiresAt: string;
  revokedAt: string | null;
  revokeReason: string;
  lastUsedAt: string | null;
  callCount: number;
  createdAt: string;
  status: McpKeyStatus;
}

export interface McpKeysListResponse {
  endpointPath: string;
  canManageTeam: boolean;
  canManageMcpKeys?: boolean;
  canViewFinancials: boolean;
  canWrite: boolean;
  canWriteProduct?: boolean;
  items: McpKeyRow[];
  keys?: McpKeyRow[];
  total?: number;
  activeCount?: number;
  maxActiveKeys?: number;
  allowedTtlDays?: number[];
  roles?: string[];
  availableToolsCount?: number;
}

export interface McpKeyCreateInput {
  name: string;
  ttlDays: McpTtlDays;
}

export interface McpKeyCreateResponse {
  token: string;
  key: McpKeyRow;
}

export interface McpKeyRevokeInput {
  keyId: string;
  reason?: string;
}

export interface McpKeyRevokeResponse {
  key: McpKeyRow;
}

export interface McpAuditRow {
  id?: number | string;
  keyId: string;
  keyPrefix?: string;
  userId?: number | string;
  toolName: string;
  actionKind: McpAuditActionKind | string;
  targetEntity?: string;
  targetId?: string;
  status: McpAuditStatus | string;
  deniedReason?: string;
  durationMs?: number;
  createdAt: string;
}

export interface McpAuditListFilter {
  keyId?: string;
  status?: string;
  toolName?: string;
  limit?: number;
  offset?: number;
}

export interface McpAuditListResponse {
  items: McpAuditRow[];
  total: number;
}

export interface McpAdminKeyRow extends McpKeyRow {
  userId: number | string;
  userDisplayName?: string;
  userRoles?: string[];
  roles?: string[];
}

export interface McpAdminKeysListResponse {
  items: McpAdminKeyRow[];
  keys?: McpAdminKeyRow[];
  total?: number;
  summary?: {
    total: number;
    activeCount: number;
    revokedCount: number;
    expiredCount: number;
  };
}

export interface McpAdminAuditRow extends McpAuditRow {
  userDisplayName?: string;
}

export interface McpAdminAuditListFilter extends McpAuditListFilter {
  userId?: string | number;
}

export interface McpAdminAuditListResponse {
  items: McpAdminAuditRow[];
  total: number;
}

export class McpApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'McpApiError';
    this.status = status;
    this.code = code;
  }
}

export interface McpSettingsApiClient {
  listKeys(): Promise<McpKeysListResponse>;
  createKey(input: McpKeyCreateInput): Promise<McpKeyCreateResponse>;
  revokeKey(input: McpKeyRevokeInput): Promise<McpKeyRevokeResponse>;
  listAudit(filter?: McpAuditListFilter): Promise<McpAuditListResponse>;
  listAdminKeys(): Promise<McpAdminKeysListResponse>;
  revokeAdminKey(input: McpKeyRevokeInput): Promise<McpKeyRevokeResponse>;
  listAdminAudit(filter?: McpAdminAuditListFilter): Promise<McpAdminAuditListResponse>;
}

let activeHostClient: APIClientLike | null = null;

export function setMcpApiClient(client: APIClientLike | null): void {
  activeHostClient = client;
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
    // Ignore client auth lookup errors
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
    `MCP_HTTP_${status}`;
  const message =
    (typeof nested?.message === 'string' && nested.message) ||
    (typeof obj?.message === 'string' && obj.message) ||
    (typeof firstNb?.message === 'string' && firstNb.message) ||
    fallbackMessage;
  return { code, message };
}

export function createMcpSettingsApi(
  hostClient: APIClientLike | null = activeHostClient,
): McpSettingsApiClient {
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
        const { code, message } = extractError(
          status,
          err?.response?.data,
          err?.message || `请求失败 (${status})`,
        );
        throw new McpApiError(status, code, message);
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
      const { code, message } = extractError(
        response.status,
        raw,
        `请求失败 (${response.status})`,
      );
      throw new McpApiError(response.status, code, message);
    }
    return unwrapData<T>(raw);
  }

  return {
    listKeys: () => request<McpKeysListResponse>({ action: 'mcpKeysList', method: 'GET' }),
    createKey: (input) =>
      request<McpKeyCreateResponse>({
        action: 'mcpKeyCreate',
        method: 'POST',
        data: input,
      }),
    revokeKey: (input) =>
      request<McpKeyRevokeResponse>({
        action: 'mcpKeyRevoke',
        method: 'POST',
        data: input,
      }),
    listAudit: (filter = {}) =>
      request<McpAuditListResponse>({
        action: 'mcpAuditList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
    listAdminKeys: () =>
      request<McpAdminKeysListResponse>({ action: 'mcpAdminKeysList', method: 'GET' }),
    revokeAdminKey: (input) =>
      request<McpKeyRevokeResponse>({
        action: 'mcpAdminKeyRevoke',
        method: 'POST',
        data: input,
      }),
    listAdminAudit: (filter = {}) =>
      request<McpAdminAuditListResponse>({
        action: 'mcpAdminAuditList',
        method: 'GET',
        params: filter as Record<string, unknown>,
      }),
  };
}

export function useMcpSettingsApi(
  explicitClient?: APIClientLike | null,
): McpSettingsApiClient {
  const resolved = explicitClient ?? activeHostClient;

  useEffect(() => {
    if (explicitClient) setMcpApiClient(explicitClient);
  }, [explicitClient]);

  return useMemo(() => createMcpSettingsApi(resolved), [resolved]);
}

registerTransport(setMcpApiClient);

export function resolveMcpEndpointUrl(endpointPath?: string): string {
  const normalizedPath = endpointPath?.trim()
    ? (endpointPath.trim().startsWith('/') ? endpointPath.trim() : `/${endpointPath.trim()}`)
    : '/mcp';
  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin.replace(/\/+$/, '')
      : '';
  return `${origin}${normalizedPath}`;
}

export const MCP_PLACEHOLDER_TOKEN = '<你的个人 MCP 密钥>';

export function buildWorkPartnerYaml(endpointUrl: string, token?: string): string {
  const tok = token?.trim() || MCP_PLACEHOLDER_TOKEN;
  return [
    '- id: mcp-rd-workbench',
    "  name: '@deepseek-ai/dsh-mcp-client'",
    '  config:',
    '    serverName: rd-workbench',
    '    transport: streamable-http',
    `    url: ${endpointUrl}`,
    '    headers:',
    `      Authorization: Bearer ${tok}`,
  ].join('\n');
}

export function buildGenericMcpJson(endpointUrl: string, token?: string): string {
  const tok = token?.trim() || MCP_PLACEHOLDER_TOKEN;
  return JSON.stringify(
    {
      mcpServers: {
        'rd-workbench': {
          type: 'http',
          url: endpointUrl,
          headers: {
            Authorization: `Bearer ${tok}`,
          },
        },
      },
    },
    null,
    2,
  );
}

export function buildClaudeCliCommand(endpointUrl: string, token?: string): string {
  const tok = token?.trim() || MCP_PLACEHOLDER_TOKEN;
  return `claude mcp add --transport http rd-workbench ${endpointUrl} --header "Authorization: Bearer ${tok}"`;
}
