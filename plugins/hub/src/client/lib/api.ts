import { z } from 'zod';
import { directory } from '../../shared/directory.js';
import { scanForPii } from '../../shared/privacy.js';
import { hubFetch, HubReadError } from './nocobase-api.js';
export { HubReadError } from './nocobase-api.js';
import type { AuthMeResponse, HubSummaryResponse, BuildOverviewResponse } from '../../shared/types.js';

async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await hubFetch(url, { method: 'GET', credentials: 'include', cache: 'no-store', signal });
  signal?.throwIfAborted();
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    signal?.throwIfAborted();
    // The Hub action layer reports temporary service failure in its error envelope.
    // Other structured rejections (including message-only errors) are final.
    const unavailable = response.status === 503 && body?.error?.code === 'HUB_UNAVAILABLE';
    const rejected = (body?.error && !unavailable) || body?.errors || body?.ok === false || body?.success === false;
    throw new HubReadError(rejected && response.status >= 500 ? 0 : response.status, body?.accessMode);
  }
  const body = await response.json();
  signal?.throwIfAborted();
  if (!body || body.error || body.errors || body.ok === false || body.success === false) {
    throw new HubReadError(0);
  }
  return body;
}

export async function fetchAuthMe(signal?: AbortSignal): Promise<AuthMeResponse> {
  const data = await read<AuthMeResponse>('/api/auth/me', signal);
  if (data.authenticated !== true || typeof data.user?.name !== 'string') throw new HubReadError(0);
  return data;
}

export async function postLogout(signal?: AbortSignal): Promise<{ ok: boolean; logoutUrl?: string }> {
  const res = await hubFetch('/api/auth/logout', {
    signal,
    method: 'POST',
    credentials: 'include',
  });
  if (!res.ok) return { ok: false };
  return (await res.json()) as { ok: boolean; logoutUrl?: string };
}

const overview = z.object({
  stages: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,95}$/), z.string().trim().min(1).max(40)),
}).strict();

export async function fetchHubSummary(refresh = false, signal?: AbortSignal): Promise<HubSummaryResponse> {
  const data = await read<HubSummaryResponse>(refresh ? '/api/hub/summary?refresh=1' : '/api/hub/summary', signal);
  const entries = directory(data.entries);
  if (scanForPii(entries).length) throw new HubReadError(0);
  return { entries };
}

export async function fetchBuildOverview(refresh = false, signal?: AbortSignal): Promise<BuildOverviewResponse> {
  const data = await read<unknown>(refresh ? '/api/hub/build?refresh=1' : '/api/hub/build', signal);
  const result = overview.parse(data);
  if (scanForPii(result.stages).length) throw new HubReadError(0);
  return result;
}
