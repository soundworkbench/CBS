import { createViewerCache, isRequestCancellation, type ViewerScope } from '@soundworkbench/workbench-kit/viewer';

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
  viewer?(): ViewerScope | null;
}

// PlatformView can remount with a new API wrapper around the same host client.
const hostCaches = new WeakMap<ApiClient, ReturnType<typeof createViewerCache<unknown>>>();
const writes = new Set(['applyConflictAction', 'submitConflict', 'registerModel', 'reviseModel',
  'registerCrosswalk', 'registerSkuLink', 'upsertEntity', 'upsertRelation', 'ingestBatch']);
const firstPage = JSON.stringify({ offset: 0 });
function cacheable(action: string, input: string) {
  if (action === 'listEntities') return input === JSON.stringify({ offset: 0, include_total: true });
  return (action === 'listConflicts' || action === 'listCrosswalk') && input === firstPage;
}

// Keep only the unfiltered landing pages. Never cache permissions,
// confirmation requirements, write responses or audit data.
export function usingHost(client: ApiClient, viewer: () => ViewerScope | null = () => null): WorkbenchApi {
  const cache = hostCaches.get(client) ?? createViewerCache<unknown>();
  hostCaches.set(client, cache);
  return {
    viewer,
    peek<T>(action: string, input: string) {
      const scope = viewer();
      return scope && cacheable(action, input) ? cache.get(scope, action) as T | undefined : undefined;
    },
    async call<T>(action: string, input: object = {}) {
      const scope = viewer();
      const read = async () => {
        const response = await client.request({
          url: 'ontologyWorkbench:' + action, method: 'post', data: input, skipNotify: true, signal: scope?.signal,
        });
        if (scope && !scope.isCurrent()) throw new DOMException('请求已取消', 'AbortError');
        return response.data.data as T;
      };
      if (scope && cacheable(action, JSON.stringify(input))) {
        try {
          return await cache.refresh(scope, action, read) as T;
        } catch (error) {
          const { status } = requestError(error);
          if (status === 401 || status === 403) cache.delete(scope, action);
          else if (!isRequestCancellation(error) && (!status || status >= 500)) {
            const stale = cache.get(scope, action);
            if (stale !== undefined) return stale as T;
          }
          throw error;
        }
      }
      const invalidate = scope && writes.has(action);
      if (invalidate) cache.clear(scope);
      try {
        return await read();
      } finally {
        if (invalidate) cache.clear(scope);
      }
    },
  };
}

export function requestError(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { errors?: { message?: string }[] } } } | null)?.response;
  return { status: response?.status ?? 0, message: response?.data?.errors?.[0]?.message || 'The request could not be completed' };
}
