import { identityPost } from './identity-request';
import { useCurrentUserContext } from '@nocobase/client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ShellBootstrap } from '../shared/registration';
import type { ClientHost } from './index';

export interface HostProfile {
  data?: { data?: { id?: string | number; roles?: unknown; nickname?: string } };
  loading?: boolean;
  error?: unknown;
  refreshAsync?(): Promise<unknown>;
  refresh?(): unknown;
}

type Client = ClientHost['apiClient'];
type Check = {
  ticket: object;
  phase: 'pending' | 'refreshed' | 'failed';
  previous?: WeakSet<object>;
  stale?: WeakMap<object, string>;
  owns?: () => boolean;
};

// A void refresh without a returned promise has finished its synchronous
// work. Its React commit may arrive on a replacement parent. Transfer only
// the freshness test and deadline, never user records or an old component.
type Handoff = {
  identity: number;
  snapshot: () => number;
  previous: WeakSet<object>;
  until: number;
  confirmed?: WeakSet<object>;
};
const handoffs = new WeakMap<Client, Handoff>();

// One queue per host client. A UI deadline must never release a service call
// still capable of writing the shared flow context.
const tails = new WeakMap<Client, Promise<void>>();
function enqueue(client: Client, run: () => Promise<void>) {
  const next = (tails.get(client) ?? Promise.resolve()).then(run, run);
  tails.set(client, next);
  const release = () => { if (tails.get(client) === next) tails.delete(client); };
  void next.then(release, release);
}

// A string identifies a stale explicit preference. Invalid grants are
// never repairable, even when the selection is blank or union.
function roleStatus(host: ClientHost, user: { roles?: unknown }): boolean | string {
  try {
    const roles = user.roles;
    if (!Array.isArray(roles) || !roles.length) return false;
    for (let i = 0; i < roles.length; i++) {
      if (!(i in roles) || typeof roles[i]?.name !== 'string' || !roles[i].name.trim()) return false;
    }
    const selected = host.apiClient.auth.getRole();
    if (!selected || selected === '__union__' || roles.some(role => role.name === selected)) return true;
    return selected;
  } catch { return false; }
}

export function roleMatches(host: ClientHost, user: { id?: string | number; roles?: unknown }) {
  return roleStatus(host, user) === true;
}

export function sharedMatches(host: ClientHost, expected: string) {
  try {
    if (!host.flowEngine) return true;
    const id = host.flowEngine.context.user?.id;
    return id != null && String(id) === expected;
  } catch { return false; }
}

// The first data read in the 2.2.57 provider is immediately followed by
// auth.syncCookies(). The SDK dispatches that POST synchronously. Protect
// just that call and restore the method before calling through to Axios.
function armProfileSync(client: Client, owns: () => boolean, signal: AbortSignal) {
  const original = client.request;
  const descriptor = Object.getOwnPropertyDescriptor(client, 'request');
  const restore = () => {
    if (client.request !== request) return;
    if (descriptor) Object.defineProperty(client, 'request', descriptor);
    else Reflect.deleteProperty(client, 'request');
  };
  const request: Client['request'] = function (this: Client, options) {
    if (options.url !== 'auth:syncCookies' || options.method !== 'post') return original.call(this, options);
    try {
      const bound = identityPost(client, 'auth:syncCookies', owns, signal);
      restore();
      return original.call(this, { ...options, ...bound });
    } finally { restore(); }
  };
  Object.defineProperty(client, 'request', { configurable: true, writable: true, value: request });
  // No helper or a synchronous exception before dispatch: never retain a hook
  // while waiting for unrelated requests or the response.
  queueMicrotask(restore);
}

// In 2.2.57 refresh starts /auth:check synchronously. Its service reads data
// before possible sign-in navigation and again after awaiting cookie sync,
// before writing FlowEngine.user. Guard those reads, not just ahooks' result.
// Restore the original descriptor before yielding, even on a synchronous throw.
function startCheck(client: Client, start: () => Promise<unknown>, owns: () => boolean, viewer: string,
  signal: AbortSignal, confirm: (user: { roles?: unknown }) => void) {
  const original = client.request;
  const descriptor = Object.getOwnPropertyDescriptor(client, 'request');
  const request: Client['request'] = function (this: Client, options) {
    if (!['/auth:check', 'auth:check'].includes(options.url) ||
        (options.method && options.method.toLowerCase() !== 'get')) return original.call(this, options);
    return original.call(this, { ...options, skipNotify: true, validateStatus: () => true }).then(response => {
      const data = response.data;
      const id = (data?.data as { id?: unknown } | null)?.id;
      if (!owns() || id == null || String(id) !== viewer ||
          (response.status != null && (response.status < 200 || response.status >= 300))) {
        throw new Error('Unconfirmed host profile');
      }
      if (response.status === 200) confirm(data.data as { roles?: unknown });
      let first = true;
      return {
        status: response.status,
        get data() {
          if (!owns()) throw new Error('Expired host profile');
          if (first && client.auth.syncCookies) {
            first = false;
            armProfileSync(client, owns, signal);
          }
          return data;
        },
      };
    });
  };
  Object.defineProperty(client, 'request', { configurable: true, writable: true, value: request });
  try {
    return start();
  } finally {
    if (client.request === request) {
      if (descriptor) Object.defineProperty(client, 'request', descriptor);
      else Reflect.deleteProperty(client, 'request');
    }
  }
}

export function useHostViewer(host: ClientHost, snapshot: () => number, identity: number, session?: ShellBootstrap,
  guard?: { ownsRoot(): boolean; repairRole(selected: string): void }) {
  const current = useCurrentUserContext();
  const latest = useRef(current);
  latest.current = current;
  const ticket = useMemo(() => ({}), [identity, session]);
  const viewer = session?.viewerKey;
  const [check, setCheck] = useState<Check>();
  const active = check?.ticket === ticket ? check : undefined;
  const user = current?.data?.data;
  const confirmed = !!viewer && user?.id != null && String(user.id) === viewer &&
    !current?.error && !current?.loading && sharedMatches(host, viewer);
  const status = active?.phase === 'refreshed' && confirmed && !active.previous?.has(user) && roleStatus(host, user);
  const ready = status === true;
  const deadline = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => {
    if (!viewer) return;
    const client = host.apiClient;
    let live = true;
    let expired = false;
    let started = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const owns = () => live && !expired && (!guard || guard.ownsRoot()) && snapshot() === identity;
    const fail = () => {
      if (!owns()) return;
      clearTimeout(timer);
      const progress = handoffs.get(client);
      if (progress?.snapshot === snapshot && progress.identity === identity) handoffs.delete(client);
      expired = true;
      controller.abort();
      setCheck({ ticket, phase: 'failed' });
    };
    // A queued generation can show Retry if its predecessor is still hung.
    // Only a new service call gets its own five-second confirmation window.
    timer = setTimeout(() => {
      if (!started && owns()) setCheck({ ticket, phase: 'failed' });
    }, 5000);
    enqueue(client, async () => {
      if (!owns()) return;
      started = true;
      clearTimeout(timer);
      const profile = latest.current;
      const initial = profile?.data?.data;
      if (!owns()) return;
      const progress = handoffs.get(client);
      if (progress?.snapshot === snapshot && progress.identity === identity &&
          (!progress.confirmed || (initial && progress.confirmed.has(initial)))) {
        const remaining = progress.until - Date.now();
        if (!progress.confirmed && remaining <= 0) return fail();
        timer = deadline.current = setTimeout(fail, progress.confirmed ? 5000 : remaining);
        setCheck({ ticket, phase: 'refreshed', previous: progress.previous });
        return;
      }
      handoffs.delete(client);
      const until = Date.now() + 5000;
      timer = deadline.current = setTimeout(fail, 5000);
      if (identity === 1 && initial?.id != null && String(initial.id) === viewer &&
          !profile?.error && roleMatches(host, initial) && sharedMatches(host, viewer)) {
        if (owns()) setCheck({ ticket, phase: 'refreshed' });
        return;
      }
      // Compare object identity without retaining any previous viewer data.
      const previous = new WeakSet<object>(initial ? [initial] : []);
      const stale = new WeakMap<object, string>();
      setCheck({ ticket, phase: 'pending' });
      try {
        await startCheck(client, () => {
          if (profile?.refreshAsync) return profile.refreshAsync();
          if (!profile?.refresh) throw new Error('Missing host refresh');
          const completion = profile.refresh();
          if (completion != null) return Promise.resolve(completion);
          handoffs.set(client, { identity, snapshot, previous, until });
          return Promise.resolve();
        }, owns, viewer, controller.signal, checked => {
          const selection = roleStatus(host, checked);
          if (typeof selection === 'string') stale.set(checked, selection);
        });
        if (owns()) setCheck({ ticket, phase: 'refreshed', previous, stale, owns });
      } catch { fail(); }
    });
    return () => {
      live = false;
      controller.abort();
      clearTimeout(timer);
      deadline.current = undefined;
    };
  }, [host, snapshot, identity, ticket, viewer, guard]);

  // Only the exact /auth:check result committed by the host can authorize
  // a repair. A handoff, cached profile or unobserved refresh cannot.
  useEffect(() => {
    if (typeof status === 'string' && user && active?.stale?.get(user) === status && active.owns?.()) {
      guard?.repairRole(status);
    }
  }, [status, user, active, guard]);

  // Bound the wait for the React commit as well as the transport. Once
  // confirmed, a later mismatch must withdraw content immediately.
  useEffect(() => {
    if (ready && snapshot() === identity) {
      const progress = handoffs.get(host.apiClient);
      if (progress && progress.previous === active?.previous && user) progress.confirmed = new WeakSet([user]);
      clearTimeout(deadline.current);
      deadline.current = undefined;
    } else if (active?.phase === 'refreshed' && deadline.current === undefined) {
      const timeout = setTimeout(() => {
        if ((!guard || guard.ownsRoot()) && snapshot() === identity) setCheck({ ticket, phase: 'failed' });
      }, 5000);
      return () => clearTimeout(timeout);
    }
  }, [host, ticket, ready, active, user, snapshot, identity, guard]);
  return ready ? 'ready' : active?.phase === 'failed' ? 'failed' : 'loading';
}
