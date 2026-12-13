// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { sessionEpoch, setHubApiClient } from '../src/client/lib/nocobase-api.js';
import { cancelShellReads, clientHubRegistration } from '../src/client/lib/shell-adapters.js';
import { useDetail } from '../src/client/lib/use-detail.js';
import { enterHub, exitHubVisit } from '../src/client/lib/hub-visit.js';

afterEach(() => {
  cleanup();
  cancelShellReads();
  exitHubVisit();
  setHubApiClient(undefined);
});

it.each(['pending', 'search'])('drops stale %s results before the local user notification', async (kind) => {
  history.replaceState({}, '', '/hub');
  let user = 1;
  const hold = Promise.withResolvers<void>();
  const request = vi.fn(async ({ signal }: { signal?: AbortSignal }) => {
    await hold.promise;
    return { data: kind === 'pending' ? { count: 1, items: [] } : [], signal };
  });
  const client = { request: request as NonNullable<Parameters<typeof setHubApiClient>[0]>['request'] };
  setHubApiClient(client, undefined, () => user);
  enterHub(true, sessionEpoch(), user);
  const adapter = clientHubRegistration(client);
  const result = kind === 'pending' ? adapter.pendingCountAdapter!() : adapter.searchAdapter!('产品');
  user = 2;
  hold.resolve();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
  expect(request.mock.calls[0][0].signal?.aborted).toBe(true);
  expect(request).toHaveBeenCalledTimes(1);
});

it('cancels older shell requests on replacement, pagehide and plugin cleanup', async () => {
  const hold = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const request = vi.fn(async ({ signal }) => {
    signals.push(signal);
    await hold.promise;
    return { data: { count: 0, items: [] } };
  });
  const adapter = clientHubRegistration({ request: request as NonNullable<Parameters<typeof setHubApiClient>[0]>['request'] });
  const first = adapter.pendingCountAdapter!();
  const second = adapter.pendingCountAdapter!();
  expect(signals[0].aborted).toBe(true);
  window.dispatchEvent(new Event('pagehide'));
  expect(signals[1].aborted).toBe(true);
  const third = adapter.pendingCountAdapter!();
  cancelShellReads();
  hold.resolve();
  for (const pending of [first, second, third]) await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).toHaveBeenCalledTimes(3);
});

it('discards an earlier chapter response, aborts on unmount and never replays refresh', async () => {
  const wait = Promise.withResolvers<string>();
  const loader = vi.fn(async (refresh: boolean, signal: AbortSignal) => wait.promise);
  const hook = renderHook((line: string) => useDetail(loader, () => 'error', line), { initialProps: 'one' });
  hook.rerender('two');
  expect(loader.mock.calls[0][1].aborted).toBe(true);
  act(() => hook.result.current.load(true));
  expect(loader.mock.calls[1][1].aborted).toBe(true);
  hook.unmount();
  expect(loader.mock.calls[2][1].aborted).toBe(true);
  wait.resolve('old');
  await act(async () => { await wait.promise; });
  expect(loader.mock.calls.map(([refresh]) => refresh)).toEqual([false, false, true]);
});

it.each(['silent', 'notified'] as const)('retires a shell count on %s display invalidation', async mode => {
  const listeners = new Set<() => void>();
  let generation = 1;
  const identityV1 = {
    capture() {
      const stamp = generation;
      return () => stamp === generation;
    },
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
  };
  const registry = window.__SW_WORKBENCH_SHELL__;
  window.__SW_WORKBENCH_SHELL__ = Object.assign({}, registry, { identityV1 }) as NonNullable<typeof registry>;
  try {
    const hold = Promise.withResolvers<void>();
    const request = vi.fn(async ({ signal }) => {
      await hold.promise;
      return { data: { count: 1, items: [] }, signal };
    });
    const client = { request: request as NonNullable<Parameters<typeof setHubApiClient>[0]>['request'] };
    const result = clientHubRegistration(client).pendingCountAdapter!();
    generation++;
    if (mode === 'notified') {
      listeners.forEach(listener => listener());
      expect(request.mock.calls[0][0].signal.aborted).toBe(true);
    }
    hold.resolve();
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(listeners.size).toBe(0);
    expect(request).toHaveBeenCalledTimes(1);
  } finally {
    window.__SW_WORKBENCH_SHELL__ = registry;
  }
});

it.each(['profile', 'login'])('does not commit queued chapter data after a silent %s change', async change => {
  let id = 1;
  setHubApiClient(undefined, undefined, () => id);
  const deferred = Promise.withResolvers<string>();
  const rendered: string[] = [];
  const view = renderHook(() => {
    const detail = useDetail(() => deferred.promise, () => 'fallback');
    if (detail.data) rendered.push(detail.data);
    return detail;
  });
  await act(async () => {
    deferred.resolve('previous');
    await new Promise(resolve => setTimeout(resolve, 0));
    if (change === 'profile') id++;
    else setHubApiClient(undefined, undefined, () => id);
  });
  expect(rendered).toEqual([]);
  id = 1;
  view.rerender();
  expect(view.result.current.data).toBeNull();
});
