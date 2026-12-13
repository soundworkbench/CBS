import { createViewerCache, isRequestCancellation, type ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import { listKey } from './queries';

interface ApiClient {
  request(config: { url: string; method: 'post'; data: object; signal?: AbortSignal; skipNotify?: boolean }):
    Promise<{ data: { data: unknown } }>;
}
export interface ClientHost {
  apiClient: ApiClient;
  i18n?: {
    language: string;
    on(event: 'languageChanged', listener: () => void): void;
    off(event: 'languageChanged', listener: () => void): void;
  };
  router: { add(name: string, route: { path: string; Component: React.ComponentType }): void };
  addComponents(components: Record<string, React.ComponentType>): void;
}

export interface WorkbenchApi {
  call<T>(action: string, input?: object): Promise<T>;
  peek?<T>(action: string, input: string): T | undefined;
  invalidate?(): void;
  signedOut?(): boolean;
  subscribeSignOut?(listener: () => void): () => void;
  viewer?(): ViewerScope | null;
}

const freshMs = 20_000;
const writes = new Set(['applyConflictAction', 'submitConflict', 'registerModel', 'reviseModel',
  'registerCrosswalk', 'registerSkuLink', 'upsertEntity', 'upsertRelation', 'ingestBatch']);

function createHostCache() {
  const pages = createViewerCache<{ value: unknown; updated: number }>();
  let active: ViewerScope | null = null;
  const retired = new WeakSet<ViewerScope>();
  const listeners = new Set<() => void>();
  let scoped = false;
  function signedOut(scope: ViewerScope | null) {
    return scope ? retired.has(scope) || scope.signal.aborted || !scope.isCurrent() : scoped;
  }
  function signOut() {
    reset();
    for (const listener of listeners) listener();
  }
  function reset() {
    if (active) {
      retired.add(active);
      pages.clear(active);
      active.signal.removeEventListener('abort', reset);
      if (typeof window !== 'undefined') window.removeEventListener('auth:signOut', signOut);
      active = null;
    }
  }
  function select(scope: ViewerScope | null) {
    if (active === scope || (scope && signedOut(scope))) return;
    reset();
    if (!scope) return;
    scoped = true;
    active = scope;
    // The shell aborts the handle before sign-out. Also cover standalone hosts
    // which announce sign-out before replacing the viewer snapshot.
    scope.signal.addEventListener('abort', reset, { once: true });
    if (typeof window !== 'undefined') window.addEventListener('auth:signOut', signOut);
  }
  function subscribeSignOut(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  // A late caller from a retired wrapper must never select or clear the new viewer.
  const owns = (scope: ViewerScope | null) => active === scope && !signedOut(scope);
  return { pages, select, owns, signedOut, subscribeSignOut };
}

// PlatformView can remount with a new API wrapper around the same host client.
const hostCaches = new WeakMap<ApiClient, ReturnType<typeof createHostCache>>();

export function usingHost(client: ApiClient, viewer: () => ViewerScope | null = () => null): WorkbenchApi {
  const host = hostCaches.get(client) ?? createHostCache();
  hostCaches.set(client, host);
  const cache = host.pages;
  return {
    viewer,
    signedOut: () => host.signedOut(viewer()),
    subscribeSignOut: host.subscribeSignOut,
    invalidate() {
      const scope = viewer();
      if (scope && host.owns(scope)) cache.clear(scope);
    },
    peek<T>(action: string, input: string) {
      const scope = viewer();
      if (!scope || !host.owns(scope)) return;
      const key = listKey(action, JSON.parse(input));
      return key ? cache.get(scope, key)?.value as T | undefined : undefined;
    },
    async call<T>(action: string, input: object = {}) {
      const scope = viewer();
      host.select(scope);
      const current = () => viewer() === scope && host.owns(scope);
      if (!current()) throw new DOMException('请求已取消', 'AbortError');
      const read = async () => {
        if (!current()) throw new DOMException('请求已取消', 'AbortError');
        const response = await client.request({
          url: 'ontologyWorkbench:' + action, method: 'post', data: input, skipNotify: true, signal: scope?.signal,
        });
        if (!current()) throw new DOMException('请求已取消', 'AbortError');
        return response.data.data as T;
      };
      const key = listKey(action, input);
      if (scope && key) {
        const cached = cache.get(scope, key);
        if (cached && Date.now() - cached.updated < freshMs) return cached.value as T;
        try {
          const page = await cache.refresh(scope, key, async () => ({ value: await read(), updated: Date.now() }));
          if (!current()) throw new DOMException('请求已取消', 'AbortError');
          return page.value as T;
        } catch (error) {
          if (!current()) throw error;
          const { status } = requestError(error);
          if (status === 401 || status === 403) cache.clear(scope);
          else if (!isRequestCancellation(error) && (!status || status >= 500)) {
            const stale = cache.get(scope, key);
            if (stale) return stale.value as T;
          }
          throw error;
        }
      }
      const invalidate = scope && writes.has(action);
      if (invalidate) cache.clear(scope);
      try {
        return await read();
      } finally {
        if (invalidate && current()) cache.clear(scope);
      }
    },
  };
}

export function requestError(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { errors?: { message?: string }[] } } } | null)?.response;
  return { status: response?.status ?? 0, message: response?.data?.errors?.[0]?.message || 'The request could not be completed' };
}
