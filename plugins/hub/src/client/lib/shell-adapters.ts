import type { APIClientLike } from '@nocobase/client';
import {
  shellPendingSummarySchema,
  shellSearchResultSchema,
  type WorkbenchRegistration,
} from '../../../../workbench-shell/src/shared/registration.js';
import { hubWorkbenchRegistration } from '../../shared/shell-registration.js';
import { prefetchHub } from './viewer.js';
import { isRequestCancellation } from '@soundworkbench/workbench-kit';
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
    const { data } = await client.request({ url, method: 'GET', params, signal, skipNotify: true }).catch(error => {
      check();
      signal.throwIfAborted();
      if (isRequestCancellation(error)) throw new DOMException('请求已取消', 'AbortError');
      throw new Error('工作台数据读取失败，请稍后重试。');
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
    prefetch: prefetchHub,
    async searchAdapter(q) {
      return readForShell(client, 'hubWorkbench:shellSearch', data => shellSearchResultSchema.array().max(30).parse(data), { q });
    },
    async pendingCountAdapter() {
      return readForShell(client, 'hubWorkbench:shellPending', data => shellPendingSummarySchema.parse(data));
    },
  };
}
