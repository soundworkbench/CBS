// @vitest-environment jsdom
import { it, vi, expect, beforeEach, afterEach } from 'vitest';
import { recoverBootstrap } from '../src/client/recovery';
import { shellApi } from '../src/client';
import { personalWorkbench } from './legacy';
import type { ShellBootstrap } from '../src/shared/registration';

const success: ShellBootstrap = {
  viewerKey: '1', domains: [personalWorkbench], defaultLandingPath: '/my',
  preferences: { favorites: [], defaultHome: null, theme: 'system' }, pending: { count: 0, items: [] },
};
const lost = { request: {}, code: 'ERR_NETWORK' };
let controller: AbortController;
beforeEach(() => { vi.useFakeTimers(); controller = new AbortController(); });
afterEach(() => { controller.abort(); vi.useRealTimers(); });

it('recovers after 1.75 seconds offline and deduplicates online and timer callbacks', async () => {
  const accept = vi.fn();
  let connected = false;
  const read = vi.fn(async () => {
    if (!connected) throw lost;
    return success;
  });
  recoverBootstrap(read, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(1750);
  expect(read).toHaveBeenCalledTimes(2);
  connected = true;
  for (let i = 0; i < 8; i++) window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(10000);
  expect(read).toHaveBeenCalledTimes(3);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'ready', session: success });
});

it('bounds the initial GET to one attempt plus 1/2/4 second backoff', async () => {
  const accept = vi.fn();
  const read = vi.fn(async () => { throw lost; });
  recoverBootstrap(read, controller.signal, accept);
  for (const [count, delay] of [1000, 2000, 4000].entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(read).toHaveBeenCalledTimes(count + 1);
    await vi.advanceTimersByTimeAsync(1);
  }
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(60000);
  expect(read).toHaveBeenCalledTimes(4);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'unavailable' });
});

it('aborts each hung request at 5s and discards late success even if the transport ignores abort', async () => {
  let resolve!: (value: ShellBootstrap) => void;
  const read = vi.fn((_signal: AbortSignal) => new Promise<ShellBootstrap>(done => { resolve = done; }));
  const accept = vi.fn();
  recoverBootstrap(read, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(4999);
  expect(read.mock.calls[0]![0].aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(read.mock.calls[0]![0].aborted).toBe(true);
  resolve(success);
  await vi.advanceTimersByTimeAsync(1000);
  expect(read).toHaveBeenCalledTimes(2);
  controller.abort();
  resolve(success);
  await vi.advanceTimersByTimeAsync(60000);
  expect(read).toHaveBeenCalledTimes(2);
  expect(accept).not.toHaveBeenCalled();
});

it.each([401, 403, 429, 400, 500])('never retries HTTP %i or POST', async status => {
  const request = vi.fn(async () => { throw { ...lost, response: { status } }; });
  const api = shellApi({ request, auth: { getToken: () => null, getRole: () => null } });
  const accept = vi.fn();
  recoverBootstrap(api.bootstrap, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(1);
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(60000);
  expect(request).toHaveBeenCalledOnce();
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : 'failed' });
  request.mockRejectedValueOnce(lost);
  await expect(api.save({ theme: 'dark' })).rejects.toBe(lost);
  window.dispatchEvent(new Event('online'));
  await vi.advanceTimersByTimeAsync(600000);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ method: 'post' }));
});

it.each([new Error('setup'), { request: {} }, { request: {}, code: 'ERR_CANCELED' }])(
  'never retries setup, unissued or cancelled requests', async error => {
    const read = vi.fn(async () => { throw error; });
    recoverBootstrap(read, controller.signal, vi.fn());
    await vi.advanceTimersByTimeAsync(60000);
    expect(read).toHaveBeenCalledOnce();
  });

it('settles once at 27s even when all four transports ignore abort and succeed at 60s', async () => {
  const start = Date.now();
  const starts: number[] = [];
  const stops: number[] = [];
  const accept = vi.fn();
  recoverBootstrap(signal => new Promise(resolve => {
    starts.push(Date.now() - start);
    signal.addEventListener('abort', () => stops.push(Date.now() - start));
    setTimeout(() => resolve(success), 60000);
  }), controller.signal, accept);
  await vi.advanceTimersByTimeAsync(26999);
  expect(accept).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(accept).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(600000);
  expect(starts).toEqual([0, 6000, 13000, 22000]);
  expect(stops).toEqual([5000, 11000, 18000, 27000]);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'unavailable' });
});

it.each([
  lost, { code: 'ERR_NETWORK' }, { code: 'ECONNABORTED' }, { code: 'ETIMEDOUT' },
  ...[502, 503, 504].map(status => ({ response: { status } })),
  ...['Failed to fetch', 'NetworkError when attempting to fetch resource.', 'Load failed',
    'fetch failed', 'Network request failed'].map(message => new TypeError(message)),
  ...['Network Error', 'timeout of 50ms exceeded'].map(message =>
    ({ isAxiosError: true, request: new XMLHttpRequest(), message })),
])('recovers on attempt four for transient case %#', async error => {
  const start = Date.now();
  const times: number[] = [];
  const accept = vi.fn();
  recoverBootstrap(async () => {
    times.push(Date.now() - start);
    if (times.length < 4) throw error;
    return success;
  }, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(600000);
  expect(times).toEqual([0, 1000, 3000, 7000]);
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'ready', session: success });
});

it.each([
  new Error('timeout'), new Error('Network Error'), Object.assign(new Error('timeout'), { request: {} }),
  Object.assign(new SyntaxError(), { response: { status: 503 } }), { name: 'AbortError', code: 'ERR_NETWORK' },
  { code: 'ERR_CANCELED', response: { status: 503 } }, { config: { method: 'post' }, status: 503 },
  { config: { method: 17 }, status: 502 }, { status: 501, code: 'ETIMEDOUT' },
  { isAxiosError: true, message: 'Network Error', request: {} },
  { isAxiosError: true, message: 'timeout', request: new XMLHttpRequest() },
  { isAxiosError: true, message: 'Network Error', request: new Request('https://example.invalid/', { method: 'POST' }) },
  { isAxiosError: false, message: 'Network Error', request: new XMLHttpRequest() },
])('rejects ambiguous, cancelled, malformed and non-GET case %#', async error => {
  const read = vi.fn(async () => { throw error; });
  const accept = vi.fn();
  recoverBootstrap(read, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(600000);
  expect(read).toHaveBeenCalledOnce();
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'failed' });
});

it('preserves a 403 despite a malformed method', async () => {
  const read = vi.fn(async () => { throw { config: { method: 17 }, response: { status: 403 } }; });
  const accept = vi.fn();
  recoverBootstrap(read, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(600000);
  expect(read).toHaveBeenCalledOnce();
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'forbidden' });
});

it.each(['response', 'config', 'request', 'status', 'name', 'message', 'code', 'response.status', 'config.method',
  'isAxiosError', 'cause', '__CANCEL__', 'domains'])('settles a throwing %s getter immediately without rejection', async key => {
  const rejection = vi.fn();
  process.on('unhandledRejection', rejection);
  try {
    const [field, nested] = key.split('.');
    const trap = Object.defineProperty({}, nested ?? field!, { get() { throw new Error('accessor'); } });
    const value = nested ? { [field!]: trap, ...lost } : trap;
    const read = vi.fn(async () => { if (key === 'domains') return value; throw value; });
    const accept = vi.fn();
    recoverBootstrap(read, controller.signal, accept);
    await vi.advanceTimersByTimeAsync(1);
    expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'failed' });
    await vi.advanceTimersByTimeAsync(600000);
    expect(read).toHaveBeenCalledOnce();
    expect(accept).toHaveBeenCalledOnce();
    expect(rejection).not.toHaveBeenCalled();
  } finally {
    process.off('unhandledRejection', rejection);
  }
});

it.each([{}, { domains: {} }, { domains: [{}] }, { preferences: {} }, { pending: { count: -1, items: [] } },
  { defaultLandingPath: '/outside' }, { viewerKey: undefined }])('fails malformed payload %# without automatic replay', async fields => {
  const accept = vi.fn();
  const read = vi.fn(async () => Object.keys(fields).length ? { ...success, ...fields } : {});
  recoverBootstrap(read, controller.signal, accept);
  await vi.advanceTimersByTimeAsync(600000);
  expect(read).toHaveBeenCalledOnce();
  expect(accept).toHaveBeenCalledExactlyOnceWith({ status: 'failed' });
});
