import axios, { type AxiosRequestConfig } from 'axios';
import { expect, it, vi } from 'vitest';
import { shellApi, type ClientHost } from '../src/client';

type Request = ClientHost['apiClient']['request'];

function fixture(status: number, tamper = false) {
  let generation = 1;
  let sent = 0;
  let wrong = 0;
  let globalError = 0;
  const redirect = vi.fn();
  const cleanup = vi.fn(() => { generation = 0; });
  const sync = vi.fn(async () => { throw new Error('unavailable'); });
  const auth = {
    getToken: () => generation ? String(generation) : null, getRole: () => 'viewer',
    get authenticator() { return 'source' + generation; },
    setToken: cleanup, syncCookies: sync,
  };
  let reply!: () => void;
  const wait = new Promise<void>(resolve => { reply = resolve; });
  const http = axios.create({ adapter: async config => {
    if (config.url === 'auth:syncCookies') return sync();
    sent++;
    if (config.headers.get('Authorization') !== 'Bearer ' + String(1) ||
        config.headers.get('X-Authenticator') !== 'source1') wrong++;
    await wait;
    if (!config.validateStatus?.(status)) throw Object.assign(new Error('HTTP'), { response: { status } });
    return { status, statusText: '', config, data: {}, headers: {} };
  } });
  http.interceptors.request.use(config => {
    config.headers.set('X-Role', auth.getRole());
    if (!config.headers.has('Authorization')) config.headers.set('Authorization', 'Bearer ' + auth.getToken());
    if (tamper || !config.headers.has('X-Authenticator')) config.headers.set('X-Authenticator', tamper ? 'other' : auth.authenticator);
    return config;
  });
  http.interceptors.response.use(undefined, error => {
    if (error.response) globalError++;
    throw error;
  });
  const request: Request = options => http.request(options as AxiosRequestConfig);
  const api = shellApi({ auth, request }, () => generation, redirect);
  return { api, cleanup, redirect, sync, reply, change() { generation++; }, counts: () => [sent, wrong, globalError] };
}

it.each(['before', 'middleware', 'inflight'])('never dispatches sign-out to a later login at %s', async phase => {
  const t = fixture(200);
  if (phase === 'before') t.change();
  const task = t.api.signOut(1);
  if (phase === 'middleware') t.change();
  if (phase === 'inflight') {
    await vi.waitFor(() => expect(t.counts()).toEqual([1, 0, 0]));
    t.change();
  }
  t.reply();
  await task;
  expect(t.counts()).toEqual([phase === 'inflight' ? 1 : 0, 0, 0]);
  expect(t.sync).toHaveBeenCalledTimes(phase === 'inflight' ? 1 : 0);
  expect(t.cleanup).not.toHaveBeenCalled();
  expect(t.redirect).not.toHaveBeenCalled();
});

it.each([401, 403, 500, 503])('isolates HTTP %i from global auth error handling', async status => {
  const t = fixture(status);
  t.reply();
  await expect(t.api.signOut(1)).rejects.toThrow('Sign-out failed');
  expect(t.counts()).toEqual([1, 0, 0]);
  expect(t.cleanup).not.toHaveBeenCalled();
  expect(t.redirect).not.toHaveBeenCalled();
});

it('rejects a conflicting adapter identity before dispatch', async () => {
  const t = fixture(200, true);
  t.reply();
  await expect(t.api.signOut(1)).rejects.toThrow('Sign-out failed');
  expect(t.counts()).toEqual([0, 0, 0]);
  expect(t.cleanup).not.toHaveBeenCalled();
  expect(t.redirect).not.toHaveBeenCalled();
});
