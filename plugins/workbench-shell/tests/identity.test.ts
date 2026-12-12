import { expect, it, vi } from 'vitest';
import { createDisplayIdentity, installDisplayIdentity } from '../src/client/display-identity';
import { sessionStore } from '../src/client/session';
import { createWorkbenchRegistry } from '../src/shared/registry';
import { invokePending, invokeSearch, workbenchRegistrationSchema } from '../src/shared/registration';

function fixture() {
  let generation = 1;
  let role = 'viewer';
  let source = 'basic';
  let readable = true;
  const auth = {
    getToken() { if (!readable) throw Error('unavailable'); return generation ? String(generation) : null; },
    getRole: () => role,
    get authenticator() { return source; },
  };
  const session = sessionStore({ apiClient: { auth, request: vi.fn() } });
  const display = createDisplayIdentity();
  const root = {};
  display.claim(root);
  const refresh = vi.fn();
  const mount = () => {
    const id = session.snapshot();
    display.claim(root);
    display.publish(root, {}, () => !!id && session.snapshot() === id, refresh);
  };
  const change = (mode: string) => {
    generation = mode === 'logout' ? 0 : mode === 'switch' ? 2 : 1;
    role = mode === 'role' ? 'editor' : 'viewer';
    source = mode === 'source' ? 'other' : 'basic';
    readable = mode !== 'unreadable';
  };
  return { ...display, root, mount, change, refresh };
}

it.each(['logout', 'switch', 'role', 'source', 'unreadable'])('permanently expires all handles on silent %s', async mode => {
  const { api, mount, change, refresh } = fixture();
  const listener = vi.fn();
  expect(api.capture()).toBeNull();
  api.subscribe(listener);
  mount();
  const first = api.capture()!, second = api.capture()!;
  expect(first()).toBe(true);
  change(mode);
  expect(first()).toBe(false);
  change('restored');
  expect(second()).toBe(false);
  expect(api.capture()).toBeNull();
  expect(listener).toHaveBeenCalledOnce();
  await Promise.resolve();
  expect(listener).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledOnce();
  mount();
  expect(first()).toBe(false);
  expect(api.capture()?.()).toBe(true);
  expect(listener).toHaveBeenCalledTimes(3);
});

it('keeps display handles opaque and listener failures isolated across disposal', () => {
  const { api, root, mount, dispose } = fixture();
  const events: boolean[] = [];
  const listener = vi.fn(() => { events.push(!!api.capture()); });
  api.subscribe(() => { throw Error('observer'); });
  const stop = api.subscribe(listener);
  api.subscribe(listener);
  stop();
  stop();
  mount();
  const valid = api.capture()!;
  expect(Object.isFrozen(api) && Object.isFrozen(valid)).toBe(true);
  expect(Reflect.ownKeys(api).sort()).toEqual(['capture', 'subscribe']);
  expect(Reflect.ownKeys(valid).sort()).toEqual(['length', 'name']);
  expect(JSON.stringify(api)).toBe('{}');
  dispose(root);
  mount();
  expect(events).toEqual([true, false]);
  expect(listener.mock.calls).toEqual([[], []]);
  expect(valid()).toBe(false);
});

it('expires on confirmation loss and ignores a queued refresh after unmount', async () => {
  const { api, root, publish, withdraw, refresh } = fixture();
  let ready = true;
  const owner = {};
  publish(root, owner, () => ready, refresh);
  const valid = api.capture()!;
  ready = false;
  expect(api.capture()).toBeNull();
  ready = true;
  withdraw(root, owner);
  publish(root, owner, () => ready, refresh);
  await Promise.resolve();
  expect(refresh).not.toHaveBeenCalled();
  expect(valid()).toBe(false);
  expect(api.capture()?.()).toBe(true);
});

const domain = { id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub', menus: [] };

it.each(['search', 'pending'])('rechecks %s after async argument validation, even after repeated parsing', async kind => {
  const registry = createWorkbenchRegistry();
  const searchAdapter = vi.fn(async () => []);
  const pendingCountAdapter = vi.fn(async () => ({ count: 0, items: [] }));
  registry.register(workbenchRegistrationSchema.parse({ ...domain, searchAdapter, pendingCountAdapter }));
  const entry = registry.getSnapshot()[0]!;
  let live = true;
  const call = () => kind === 'pending' ? invokePending(entry, entry.pendingCountAdapter!, () => live) :
    invokeSearch(entry, entry.searchAdapter!, () => live, 'query');
  const result = call();
  queueMicrotask(() => { live = false; });
  await expect(result).rejects.toThrow('Expired');
  expect(searchAdapter).not.toHaveBeenCalled();
  expect(pendingCountAdapter).not.toHaveBeenCalled();
  live = true;
  await call();
  expect(kind === 'search' ? searchAdapter : pendingCountAdapter).toHaveBeenCalledOnce();
});

it('validates arguments and returned values at the guarded adapter boundary', async () => {
  const entry = workbenchRegistrationSchema.parse({
    ...domain, pendingCountAdapter: async () => ({ count: -1, items: [] }),
    searchAdapter: async () => [{ id: 'bad', label: 'Bad', path: 'not-local' }],
  });
  await expect(invokePending(entry, entry.pendingCountAdapter!, () => true)).rejects.toThrow();
  await expect(invokeSearch(entry, entry.searchAdapter!, () => true, 'query')).rejects.toThrow();
  const raw = vi.fn(async () => []);
  await expect(invokeSearch(entry, raw, () => true, 1 as unknown as string)).rejects.toThrow();
  expect(raw).not.toHaveBeenCalled();
});

it('observes recovery after the very first storage read throws', () => {
  let unavailable = true;
  const auth = {
    getToken() { if (unavailable) throw Error('unreadable'); return String(1); },
    getRole: () => null,
  };
  const store = sessionStore({ apiClient: { auth, request: vi.fn() } });
  const listener = vi.fn();
  const off = store.subscribe(listener);
  expect(store.snapshot()).toBe(0);
  unavailable = false;
  expect(store.check()).toBeGreaterThan(1);
  expect(listener).toHaveBeenCalledOnce();
  off();
});

it('shares one display coordinator across independent module evaluations', async () => {
  const registry = {};
  const first = installDisplayIdentity(registry);
  vi.resetModules();
  const again = await import('../src/client/display-identity');
  expect(again.installDisplayIdentity).not.toBe(installDisplayIdentity);
  expect(again.installDisplayIdentity(registry)).toBe(first);
  expect(Object.keys(registry)).toEqual(['identityV1']);
});

it('rejects late publications, cleanup and pending refreshes from the retired root', async () => {
  const { api, mount, change, root, claim, publish, clear, withdraw, dispose, refresh } = fixture();
  mount();
  const expired = api.capture()!;
  change('switch');
  expect(expired()).toBe(false);
  const next = {};
  const retired = vi.fn();
  api.subscribe(retired);
  claim(next);
  publish(next, {}, () => true, refresh);
  const current = api.capture()!;
  const observer = vi.fn();
  api.subscribe(observer);
  publish(root, {}, () => false, refresh);
  withdraw(root, {});
  clear(root);
  dispose(root);
  await Promise.resolve();
  expect(refresh).not.toHaveBeenCalled();
  expect(current()).toBe(true);
  expect(observer).not.toHaveBeenCalled();
  dispose(next);
  expect(observer).toHaveBeenCalledOnce();
  expect(retired).toHaveBeenCalledOnce();
  expect(current()).toBe(false);
  publish(root, {}, () => true, refresh);
  expect(api.capture()).toBeNull();
});

it('checks prefetch again after validation and never calls an expired registration', async () => {
  const { invokePrefetch } = await import('../src/shared/registration');
  const prefetch = vi.fn(async (_path: string) => {});
  const entry = workbenchRegistrationSchema.parse({ ...domain, prefetch });
  let current = true;
  const pending = invokePrefetch(entry, entry.prefetch!, () => current, '/hub');
  current = false;
  await expect(pending).rejects.toThrow('Expired');
  await expect(invokePrefetch(entry, entry.prefetch!, () => true, '//other')).rejects.toThrow();
  expect(prefetch).not.toHaveBeenCalled();
});
