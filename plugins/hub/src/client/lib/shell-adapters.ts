import type { APIClientLike } from '@nocobase/client';
import {
  shellPendingSummarySchema,
  shellSearchResultSchema,
  type WorkbenchRegistration,
  type ShellBootstrap,
} from '../../../../workbench-shell/src/shared/registration.js';
import { hubWorkbenchRegistration } from '../../shared/shell-registration.js';
import { watchRead } from './watch-read.js';

const requests = new Map<string, AbortController>();

export function cancelShellReads() {
  for (const controller of requests.values()) controller.abort();
  requests.clear();
}

async function readForShell<T>(
  client: APIClientLike, url: string, parse: (value: unknown) => T, params?: Record<string, string>,
) {
  requests.get(url)?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  requests.set(url, controller);
  const { check, release } = watchRead(controller);
  try {
    signal.throwIfAborted();
    const { data } = await client.request({ url, method: 'GET', params, signal }).catch(error => {
      check();
      signal.throwIfAborted();
      throw error;
    });
    check();
    signal.throwIfAborted();
    return parse(data);
  } finally {
    release();
    if (requests.get(url) === controller) requests.delete(url);
  }
}

export function clientHubRegistration(client: APIClientLike | undefined): WorkbenchRegistration {
  if (!client) return hubWorkbenchRegistration;

  return {
    ...hubWorkbenchRegistration,
    async searchAdapter(q) {
      return readForShell(client, 'hubWorkbench:shellSearch', data => shellSearchResultSchema.array().max(30).parse(data), { q });
    },
    async pendingCountAdapter() {
      return readForShell(client, 'hubWorkbench:shellPending', data => shellPendingSummarySchema.parse(data));
    },
  };
}

// The browser registry describes plugin capabilities, not the signed-in
// member's navigation. Only the active shell's bootstrap can confirm ownership.
export async function shellOwnsHubNavigation(client: APIClientLike, signal: AbortSignal) {
  const { data } = await client.request<ShellBootstrap | { data: ShellBootstrap }>({
    url: 'workbenchShell:bootstrap', method: 'GET', signal,
  });
  const bootstrap = 'data' in data ? data.data : data;
  const hub = bootstrap.domains?.find(domain => domain.id === 'hub' && domain.basePath === '/hub');
  return Boolean(hub?.menus?.length && (hub.settings?.length || hub.menus.some(menu => menu.children?.length)));
}
