// @vitest-environment node
import axios from 'axios';
import { afterEach, expect, it, vi } from 'vitest';
import { recoverBootstrap } from '../src/client/recovery';
import { personalWorkbench } from './legacy';

const success = {
  viewerKey: '1', domains: [personalWorkbench], defaultLandingPath: '/my',
  preferences: { favorites: [], defaultHome: null, theme: 'system' }, pending: { count: 0, items: [] },
};
const url = 'https://example.invalid/bootstrap';
afterEach(() => vi.useRealTimers());

async function run(read: () => Promise<unknown>, status: string, attempts: number) {
  vi.useFakeTimers();
  const accept = vi.fn();
  const request = vi.fn(read);
  recoverBootstrap(request, new AbortController().signal, accept);
  await vi.advanceTimersByTimeAsync(600000);
  expect(request).toHaveBeenCalledTimes(attempts);
  expect(accept).toHaveBeenCalledExactlyOnceWith(status === 'ready' ? { status, session: success } : { status });
}

it('handles the numeric code of a real AbortSignal timeout', async () => {
  const signal = AbortSignal.timeout(1);
  await new Promise(resolve => signal.addEventListener('abort', resolve));
  expect(signal.reason).toMatchObject({ name: 'TimeoutError', code: 23 });
  await run(async () => { throw signal.reason; }, 'unavailable', 4);
});

it.each([true, false])('handles Axios Fetch disconnects (coded=%s)', async coded => {
  const fetch = vi.fn(async () => { throw new TypeError('fetch failed'); });
  const client = axios.create({ adapter: 'fetch', env: { fetch } });
  const caught: unknown[] = [];
  await run(async () => {
    try { return await client.get(url); } catch (error) {
      if (axios.isAxiosError(error)) {
        caught.push([error.code, error.request instanceof Request, error.request.method]);
        if (!coded) delete error.code;
      }
      throw error;
    }
  }, 'unavailable', 4);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(caught).toEqual(Array(4).fill(['ERR_NETWORK', true, 'GET']));
});

it.each([401, 403, 429, 500, 501, 502, 503, 504])('classifies real Axios Response %i', async status => {
  let count = 0;
  const fetch = vi.fn(async () => ++count < 4 ? new Response('{}', { status }) : Response.json(success));
  const client = axios.create({ adapter: 'fetch', env: { fetch } });
  const terminal = status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : status >= 502 ? 'ready' : 'failed';
  await run(async () => (await client.get(url)).data, terminal, status >= 502 ? 4 : 1);
  expect(fetch).toHaveBeenCalledTimes(status >= 502 ? 4 : 1);
});

it.each(['adapter', 'business', 'timeout'])('never dispatches or retries Axios preflight error %s', async mode => {
  const fetch = vi.fn(async () => Response.json(success));
  const client = axios.create({ adapter: mode === 'adapter' ? 'missing-adapter' : 'fetch', env: { fetch } });
  const intercept = vi.fn(config => {
    if (mode !== 'adapter') throw Object.assign(new Error(mode), { config, request: { method: 'GET' } });
    return config;
  });
  client.interceptors.request.use(intercept);
  await run(() => client.get(url), 'failed', 1);
  expect(intercept).toHaveBeenCalledOnce();
  expect(fetch).not.toHaveBeenCalled();
});
