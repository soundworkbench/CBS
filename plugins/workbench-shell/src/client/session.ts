import type { ClientHost } from './index';
import { clearBootstrapCache } from './bootstrap-cache';

// React sees a monotonically increasing revision, never an authentication value.
export function sessionStore(host: Pick<ClientHost, 'eventBus' | 'apiClient'>) {
  const auth = host.apiClient.auth;
  let previous: string | null = null;
  let role: string | null = null;
  let source: string | null | undefined;
  let confirmedSource: string | undefined;
  let readable = false;
  let revision = 1;
  let announced = revision;
  let queuedLogout = false;
  let hadSession = false;
  // Clearing the preference itself changes the revision. Keep the budget
  // across role-only changes so a competing writer cannot cause a loop.
  let attempted = false;
  const listeners = new Set<() => void>();
  function snapshot() {
    try {
      const next = auth.getToken();
      const nextRole = auth.getRole();
      const nextSource = auth.authenticator;
      if (readable ? next !== previous || role !== nextRole || source !== nextSource : hadSession) {
        revision++;
        clearBootstrapCache();
      }
      if (!next) clearBootstrapCache();
      if (next !== previous) queuedLogout = false;
      // A failed read or a temporarily empty source is not a new login.
      if (next && (next !== previous || (nextSource && nextSource !== confirmedSource))) attempted = false;
      if (next && nextSource) confirmedSource = nextSource;
      previous = next;
      if (next) hadSession = true;
      role = nextRole;
      source = nextSource;
      readable = true;
      return next ? revision : 0;
    } catch {
      if (readable) revision++;
      clearBootstrapCache();
      readable = false;
      queuedLogout = false;
      hadSession = true;
      return 0;
    }
  }
  snapshot();
  // Keep React's getSnapshot free of notifications. Imperative checks at
  // confirmation/dispatch must also withdraw stale content before storage fires.
  function check() {
    const identity = snapshot();
    if (announced !== revision) {
      announced = revision;
      for (const listener of listeners) listener();
    }
    return identity;
  }
  function clearStaleRole(identity: number, selected: string) {
    try {
      const set = auth.setRole;
      if (!set || attempted || check() !== identity || auth.getRole() !== selected) return;
      attempted = true;
      set.call(auth, null);
    } catch { /* A blocked write leaves the existing confirmation deadline in force. */ }
    finally { check(); }
  }
  function notify() { check(); }
  function visible() {
    if (document.visibilityState === 'visible') notify();
  }
  function storage(event: StorageEvent) {
    if (event.key == null) return notify();
    const client = host.apiClient;
    const prefix = (client.storage?.storagePrefix ?? client.storagePrefix ?? 'NOCOBASE_').toUpperCase();
    const shared = client.storage?.shareToken ?? client.shareToken;
    const base = client.storage?.baseStoragePrefix || client.baseStoragePrefix || prefix;
    const loginKey = (shared ? base.toUpperCase() : prefix) + 'TOKEN';
    if (event.key === loginKey) {
      const before = previous;
      snapshot();
      // The logout and login events can be delivered after storage already
      // contains the original value again. Consume this boundary only once.
      if (readable && event.oldValue && !event.newValue && !queuedLogout &&
          before === event.oldValue && previous === before) {
        queuedLogout = true;
        revision++;
        clearBootstrapCache();
      } else if (!event.oldValue && event.newValue) queuedLogout = false;
    } else if (event.key !== prefix + 'AUTH' && event.key !== prefix + 'ROLE') return;
    notify();
  }
  function connect() {
    const bus = host.eventBus;
    bus?.addEventListener('auth:tokenChanged', notify);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visible);
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', storage);
      window.addEventListener('focus', notify);
      window.addEventListener('pageshow', notify);
    }
    // The 2.2.57 role and authenticator setters have no change event.
    const restore = (['setRole', 'setAuthenticator'] as const).flatMap(method => {
      const original = auth[method];
      if (!original || !Object.isExtensible(auth)) return [];
      const own = Object.getOwnPropertyDescriptor(auth, method);
      if (own && (!own.writable || !own.configurable)) return [];
      let live = true;
      const observer = function (this: typeof auth, value: string | null) {
        const result = original.call(this, value);
        if (live) notify();
        return result;
      };
      function restoreOriginal() {
        if (own) Object.defineProperty(auth, method, own);
        else delete auth[method];
      }
      // A later observer may save our descriptor, install its own wrapper and
      // restore the saved descriptor after disconnect. Retire it on first read.
      function get() {
        if (live) return observer;
        restoreOriginal();
        return original;
      }
      const enumerable = own?.enumerable ?? true;
      Object.defineProperty(auth, method, {
        configurable: true, enumerable, get,
        set(value) {
          Object.defineProperty(auth, method, { configurable: true, enumerable, writable: true, value });
        },
      });
      return [() => {
        live = false;
        if (Object.getOwnPropertyDescriptor(auth, method)?.get === get) restoreOriginal();
      }];
    });
    return () => {
      bus?.removeEventListener('auth:tokenChanged', notify);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visible);
      if (typeof window !== 'undefined') {
        window.removeEventListener('storage', storage);
        window.removeEventListener('focus', notify);
        window.removeEventListener('pageshow', notify);
      }
      restore.forEach(dispose => dispose());
    };
  }
  let disconnect: (() => void) | undefined;
  function subscribe(listener: () => void) {
    if (!listeners.size) disconnect = connect();
    const subscription = () => listener();
    listeners.add(subscription);
    return () => {
      if (!listeners.delete(subscription) || listeners.size) return;
      disconnect?.();
      disconnect = undefined;
    };
  }
  return { snapshot, check, clearStaleRole, subscribe, notify, hadSession: () => hadSession };
}
