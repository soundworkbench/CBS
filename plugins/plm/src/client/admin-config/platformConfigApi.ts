import type { APIClientLike } from '@nocobase/client';
import { registerTransport } from '../api/injectAllApiClients';
import { getAuthHeaders, PlmApiError } from '../api/workbenchApi';

let shellClient: APIClientLike | null = null;
registerTransport((client) => {
  shellClient = client;
});

function unwrapData<T>(payload: unknown): T {
  if (payload && typeof payload === 'object' && 'data' in (payload as Record<string, unknown>)) {
    const inner = (payload as Record<string, unknown>).data;
    if (inner !== undefined) return inner as T;
  }
  return payload as T;
}

export async function callShellConfig<T>(options: {
  action: 'platformConfigRuntime' | 'platformConfigChange';
  method: 'GET' | 'POST';
  params?: Record<string, string>;
  data?: unknown;
  signal?: AbortSignal;
}): Promise<T> {
  const url = `workbenchShell:${options.action}`;
  if (shellClient && typeof shellClient.request === 'function') {
    try {
      const res = await shellClient.request({
        ...(options.signal && { signal: options.signal }),
        url,
        method: options.method.toLowerCase(),
        params: options.params,
        data: options.data,
      });
      return unwrapData<T>(res.data);
    } catch (err: any) {
      const status = Number(err?.response?.status ?? err?.status ?? 500);
      const raw = err?.response?.data;
      const msg = raw?.error?.message || raw?.message || err?.message || `请求失败 (${status})`;
      const code = raw?.error?.code || raw?.code || `SHELL_CONFIG_HTTP_${status}`;
      throw new PlmApiError(status, code, msg);
    }
  }
  const qs = options.params ? `?${new URLSearchParams(options.params).toString()}` : '';
  const headers: Record<string, string> = { Accept: 'application/json', ...getAuthHeaders() };
  if (options.data !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api/${url}${qs}`, {
    method: options.method,
    credentials: 'include',
    headers,
    signal: options.signal,
    ...(options.data !== undefined ? { body: JSON.stringify(options.data) } : {}),
  });
  const text = await res.text();
  let parsed: any = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
  if (!res.ok) {
    throw new PlmApiError(
      res.status,
      parsed?.error?.code || parsed?.code || `SHELL_CONFIG_HTTP_${res.status}`,
      parsed?.error?.message || parsed?.message || `请求失败 (${res.status})`,
    );
  }
  return unwrapData<T>(parsed);
}
