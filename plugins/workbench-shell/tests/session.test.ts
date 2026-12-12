// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { sessionStore } from '../src/client/session';

function fixture() {
  class Auth {
    role: string | null = null;
    authenticator: string | null = null;
    getToken() { return String(1); }
    getRole() { return this.role; }
    setRole(value: string | null) { return this.role = value; }
    setAuthenticator = (value: string | null) => this.authenticator = value;
    async signOut() {}
  }
  const auth = new Auth();
  const bus = new EventTarget();
  const store = sessionStore({ eventBus: bus, apiClient: { auth, request: vi.fn() } });
  const setRole = auth.setRole;
  const setAuthenticator = auth.setAuthenticator;
  const restored = () => {
    expect(auth.setRole).toBe(setRole);
    expect(auth.setAuthenticator).toBe(setAuthenticator);
    expect(Object.hasOwn(auth, 'setRole')).toBe(false);
    expect(Object.getOwnPropertyDescriptor(auth, 'setAuthenticator')?.value).toBe(setAuthenticator);
  };
  return { auth, bus, store, restored };
}

it.each([true, false])('keeps the remaining subscription live (FIFO=%s)', fifo => {
  const { store, auth, bus, restored } = fixture();
  const a = vi.fn(), b = vi.fn();
  const first = store.subscribe(a);
  const wrapper = auth.setRole;
  const second = store.subscribe(b);
  expect(auth.setRole).toBe(wrapper);
  const [stop, last] = fifo ? [first, second] : [second, first];
  stop();
  stop();
  const initial = store.snapshot();
  bus.dispatchEvent(new Event('auth:tokenChanged'));
  expect(auth.setRole('editor')).toBe('editor');
  expect(auth.setAuthenticator('new')).toBe('new');
  window.dispatchEvent(new Event('storage'));
  expect(store.snapshot()).toBe(initial + 2);
  expect(fifo ? a : b).not.toHaveBeenCalled();
  expect(fifo ? b : a).toHaveBeenCalledTimes(2);
  last();
  restored();
  window.dispatchEvent(new Event('storage'));
  bus.dispatchEvent(new Event('auth:tokenChanged'));
  expect(fifo ? b : a).toHaveBeenCalledTimes(2);
});

it('counts independent subscriptions of the same callback', () => {
  const { store, auth, restored } = fixture();
  const listener = vi.fn();
  const a = store.subscribe(listener), b = store.subscribe(listener);
  a();
  auth.setRole('viewer');
  expect(listener).toHaveBeenCalledOnce();
  b();
  restored();
});

it.each([true, false])('interleaves a descriptor-saving external observer (shell first off=%s)', shellFirst => {
  const { store, auth, restored } = fixture();
  const shell = vi.fn(), other = vi.fn();
  const stop = store.subscribe(shell);
  const external = (['setRole', 'setAuthenticator'] as const).map(method => {
    const previous = auth[method];
    const own = Object.getOwnPropertyDescriptor(auth, method)!;
    const installed = auth[method] = function (this: typeof auth, value: string | null) {
      other();
      return previous.call(this, value);
    };
    return () => {
      if (auth[method] === installed) Object.defineProperty(auth, method, own);
    };
  });
  const disconnect = () => external.forEach(remove => remove());
  (shellFirst ? stop : disconnect)();
  expect(auth.setRole('viewer')).toBe('viewer');
  expect(auth.setAuthenticator('new')).toBe('new');
  expect(shellFirst ? other : shell).toHaveBeenCalledTimes(2);
  expect(shellFirst ? shell : other).not.toHaveBeenCalled();
  (shellFirst ? disconnect : stop)();
  restored();
  const again = store.subscribe(shell);
  again();
  restored();
});

it.each(['unchanged', 'new login', 'new login before storage event', 'switched back'])(
  'guards a late sign-out response when the session is %s', async mode => {
    const { shellApi } = await import('../src/client');
    let generation = 1;
    const auth = {
      getToken: () => generation ? String(generation) : null,
      getRole: () => 'viewer',
      setToken: vi.fn(() => { generation = 0; }),
      setRole: vi.fn(), setAuthenticator: vi.fn(), signOut: vi.fn(),
    };
    let finish!: () => void;
    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url === 'auth:signOut') await new Promise<void>(done => { finish = done; });
      return { status: 200, data: { data: null } };
    });
    const apiClient = { auth, request };
    const store = sessionStore({ apiClient });
    const unsubscribe = store.subscribe(vi.fn());
    const redirect = vi.fn();
    const api = shellApi(apiClient, store.snapshot, redirect);
    const initial = store.snapshot();
    const leaving = api.signOut(initial);
    const repeated = api.signOut(initial);
    if (mode !== 'unchanged') generation = 2;
    if (mode !== 'new login before storage event') window.dispatchEvent(new Event('storage'));
    if (mode === 'switched back') generation = 1;
    finish();
    await Promise.all([leaving, repeated]);
    await api.signOut(initial);
    window.dispatchEvent(new Event('online'));
    expect(request.mock.calls.length).toBe(mode === 'unchanged' ? 1 : 2);
    expect(auth.signOut).not.toHaveBeenCalled();
    unsubscribe();
    const calls = mode === 'unchanged' ? 1 : 0;
    for (const setter of [auth.setToken, auth.setRole, auth.setAuthenticator]) {
      expect(setter).toHaveBeenCalledTimes(calls);
      if (calls) expect(setter).toHaveBeenCalledWith(null);
    }
    expect(redirect).toHaveBeenCalledTimes(calls);
  });

it.each([false, true])('recognizes a same-value login boundary (queued=%s) and ignores unrelated storage', async queued => {
  vi.useFakeTimers();
  const { shellApi } = await import('../src/client');
  let current = String(1);
  const clear = vi.fn(), redirect = vi.fn();
  let exits = 0;
  const client = {
    storagePrefix: 'team_', baseStoragePrefix: 'base_', shareToken: true,
    auth: { getToken: () => current, getRole: () => 'reader', setToken: clear },
    request: async ({ url }: { url: string }) => {
      if (url === 'auth:signOut') {
        exits++;
        await new Promise(resolve => setTimeout(resolve, 2400));
      }
      return { status: 200, data: { data: null } };
    },
  };
  const store = sessionStore({ apiClient: client });
  const observe = vi.fn();
  const off = store.subscribe(observe);
  const event = (key: string, oldValue: string, newValue: string) =>
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue }));
  try {
    const initial = store.snapshot();
    const task = shellApi(client, store.check, redirect).signOut(initial);
    for (const key of ['OTHER_TOKEN', 'TEAM_TOKEN', 'BASE_OTHER']) event(key, String(1), '');
    expect(observe).not.toHaveBeenCalled();
    current = queued ? String(1) : '';
    event('BASE_TOKEN', String(1), '');
    event('BASE_TOKEN', String(1), '');
    current = String(1);
    event('BASE_TOKEN', '', current);
    event('BASE_TOKEN', '', current);
    expect(observe.mock.calls.length).toBe(queued ? 1 : 2);
    expect(store.snapshot()).toBeGreaterThan(initial);
    await vi.advanceTimersByTimeAsync(2400);
    await task;
    expect(exits).toBe(1);
    expect(clear).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  } finally { off(); vi.useRealTimers(); }
});

it.each(['login', 'source', 'relogin'])('renews a consumed repair only on confirmed %s', change => {
  let login: string | null = 'one';
  const auth = { getToken: () => login, getRole: () => 'member', authenticator: 'basic', setRole: vi.fn() };
  const store = sessionStore({ apiClient: { auth, request: vi.fn() } });
  const repair = () => store.clearStaleRole(store.check(), 'member');
  repair();
  auth.authenticator = '';
  repair();
  auth.authenticator = 'basic';
  repair();
  expect(auth.setRole).toHaveBeenCalledTimes(1);
  if (change === 'source') auth.authenticator = 'other';
  else if (change === 'login') login = 'two';
  else {
    login = null;
    expect(store.check()).toBe(0);
    login = 'one';
  }
  repair();
  repair();
  expect(auth.setRole.mock.calls).toEqual([[null], [null]]);
});

it('notifies once on visibility restoration and removes the document listener', () => {
  let value = 1;
  const auth = { getToken: () => String(value), getRole: () => null };
  const store = sessionStore({ apiClient: { auth, request: vi.fn() } });
  const listener = vi.fn();
  const add = vi.spyOn(document, 'addEventListener');
  const remove = vi.spyOn(document, 'removeEventListener');
  const state = vi.spyOn(document, 'visibilityState', 'get');
  const off = store.subscribe(listener);
  try {
    value = 2;
    state.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).not.toHaveBeenCalled();
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).toHaveBeenCalledOnce();
    off();
    const install = add.mock.calls.find(([type]) => type === 'visibilitychange');
    expect(remove).toHaveBeenCalledWith('visibilitychange', install?.[1]);
    value = 3;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(listener).toHaveBeenCalledOnce();
  } finally { off(); vi.restoreAllMocks(); }
});
