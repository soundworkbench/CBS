import axios from 'axios';
import { expect, it, vi } from 'vitest';
import { loginLocationsMatch, isolateFormLogin, shellApi, type ClientHost } from '../src/client';

function fixture() {
  let revision = 1;
  const sent: unknown[] = [];
  const auth = { getToken: () => String(revision), getRole: () => 'root', setRole: vi.fn() };
  const http = axios.create({ adapter: async config => {
    sent.push(config.data);
    const status = Number(config.params?.status ?? 200);
    const data = { data: config.params?.empty ? {} : { token: String(2) } };
    return { config, status, data, headers: {}, statusText: '' };
  } });
  const client: ClientHost['apiClient'] = { auth, axios: http, request: options => http.request(options) };
  const api = shellApi(client, () => revision);
  return { client, api, http, auth, sent, advance: () => { revision++; } };
}

it.each(['auth:signIn', '/auth:signIn'])('clears the previous selection before resolving %s and detaches', async url => {
  const { client, http, auth } = fixture();
  const release = isolateFormLogin(client);
  expect(auth.setRole).not.toHaveBeenCalled();
  await http.post(url).then(() => expect(auth.setRole).toHaveBeenCalledExactlyOnceWith(null));
  release?.();
  await http.post(url);
  expect(auth.setRole).toHaveBeenCalledOnce();
});

it.each([
  ['post', 'auth:signIn', 401, false], ['post', 'auth:signIn', 200, true],
  ['get', 'auth:signIn', 200, false], ['post', 'auth:syncCookies', 200, false],
  ['post', 'other/auth:signIn', 200, false], ['post', 'auth:signIn', 500, false],
] as const)('preserves the role for %s %s status=%i empty=%s', async (method, url, status, empty) => {
  const { client, http, auth } = fixture();
  const release = isolateFormLogin(client);
  const response = await http.request({ method, url, params: { status, empty } });
  expect(response.status).toBe(status);
  expect(auth.setRole).not.toHaveBeenCalled();
  release?.();
});

it.each(['bootstrap', 'search', 'save'])('stops %s after middleware observes a silent change', async op => {
  const { api, http, advance, sent } = fixture();
  http.interceptors.request.use(config => { advance(); return config; });
  const signal = new AbortController().signal;
  const task = op === 'bootstrap' ? api.bootstrap(signal) : op === 'search' ? api.search('item', signal) : api.save({ theme: 'dark' });
  await expect(task).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(sent).toHaveLength(0);
});

it('preserves the SDK serializer and sends a current preference exactly once', async () => {
  const { api, sent } = fixture();
  await api.save({ theme: 'dark' });
  expect(sent).toEqual([JSON.stringify({ theme: 'dark' })]);
});

it.each(['left', 'unmounted', 'reentered', 'location'])('ignores a copied login response chain when %s', async mode => {
  const { client, http, auth } = fixture();
  let active = true;
  let resume!: () => void;
  const held = new Promise<void>(resolve => { resume = resolve; });
  http.interceptors.response.use(async response => { await held; return response; });
  const off = isolateFormLogin(client, () => active);
  const task = http.post('auth:signIn');
  if (mode !== 'location') off?.();
  active = mode === 'reentered' || mode === 'unmounted';
  const next = mode === 'reentered' ? isolateFormLogin(client, () => active) : undefined;
  resume();
  await task;
  expect(auth.setRole).not.toHaveBeenCalled();
  next?.();
  if (mode === 'location') off?.();
});

it.each([
  ['/signin', '/other', undefined, '/', false],
  ['/other', '/signin', undefined, '/', false],
  ['/signin', '/signin', '/other', '/', false],
  ['/signin', '/signin', '/signin/provider', '/', true],
  ['/signin', '/apps/demo/signin/provider', undefined, '/apps/demo/', true],
  ['/apps/demo/signin', '/apps/demo/signin', '/apps/demo/signin/basic', '/apps/demo', true],
  ['/signin', '/apps/demo2/signin', undefined, '/apps/demo', false],
  ['/signin', '/signin-extra', undefined, '/', false],
  ['/signin', '/signin', undefined, '/apps/demo', false],
] as const)('checks committed %s, browser %s, destination %s and base %s', (committed, browser, target, basename, expected) => {
  const state = { location: { pathname: committed, hash: '', search: '' },
    navigation: { location: target ? { pathname: target } : undefined } };
  expect(loginLocationsMatch({ basename, state, navigate: vi.fn(), subscribe: vi.fn() }, browser)).toBe(expected);
});

it('retires the observer permanently if the page changes immediately before the reset', async () => {
  const { client, http, auth } = fixture();
  const onForm = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false).mockReturnValue(true);
  const release = isolateFormLogin(client, onForm);
  await http.post('auth:signIn');
  await http.post('auth:signIn');
  expect(auth.setRole).not.toHaveBeenCalled();
  release?.();
});
