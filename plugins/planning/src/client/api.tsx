import React, { createContext, useContext, useEffect, useState } from 'react';
import { Alert, Skeleton, createViewerCache, isRequestCancellation, type ViewerScope } from '@soundworkbench/workbench-kit';
import type { WorkbenchApi } from '../shared/panels';

type Action = keyof WorkbenchApi;
type Input<T extends Action> = WorkbenchApi[T] extends { input: infer Params extends object } ? Params : undefined;
type Output<T extends Action> = WorkbenchApi[T]['output'];

export interface HostApiClient {
  request(options: { url: string; method: 'get' | 'post'; params?: object; data?: object; signal?: AbortSignal;
    skipNotify?: () => boolean }):
    Promise<{ data: { data: unknown } }>;
}

const writes = new Set<Action>(['saveTable', 'saveBudgetVersion', 'annualTransition', 'confirmChapter',
  'issueMcpCredential', 'revokeMcpCredential']);
// Keep credentials, exports, preflight decisions and individual history records out of memory caches.
const reusable = new Set<Action>(['overview', 'units', 'targets', 'growth', 'techTree', 'cbb', 'catalog',
  'architecture', 'companyArchitecture', 'marketCells', 'annualMy', 'annualWorkspace', 'annualMaterials',
  'targetComparison', 'budget', 'chapter', 'annualState']);
const caches = new WeakMap<HostApiClient, ReturnType<typeof createViewerCache<unknown>>>();
const dataKey = (action: Action, args: unknown) => action + '\n' + (JSON.stringify(args) ?? '');
const statusOf = (error: unknown) => (error as { response?: { status?: number } })?.response?.status;

export function planningApi(client: HostApiClient, viewer?: ViewerScope) {
  const cache = caches.get(client) ?? createViewerCache<unknown>();
  if (viewer) caches.set(client, cache);
  function check() {
    if (viewer && (viewer.signal.aborted || !viewer.viewerKey.trim() || !viewer.isCurrent())) {
      throw Object.assign(new Error('请求已取消'), { code: 'ERR_CANCELED' });
    }
  }
  async function request<T extends Action>(action: T, args: Input<T>, signal?: AbortSignal): Promise<Output<T>> {
    check();
    const mutation = writes.has(action);
    const options = mutation ? { method: 'post' as const, data: args } : { method: 'get' as const, params: args };
    try {
      const response = await client.request({ url: 'planningWorkbench:' + action, ...options,
        signal: signal ?? viewer?.signal, skipNotify: () => true });
      check();
      if (mutation && viewer) cache.clear(viewer);
      return response.data.data as Output<T>;
    } catch (error) {
      check();
      if (viewer && [401, 403].includes(statusOf(error) ?? 0)) cache.clear(viewer);
      throw error;
    }
  }
  return Object.assign(request, {
    cached<T extends Action>(action: T, args: Input<T>): Output<T> | undefined {
      if (viewer && reusable.has(action)) return cache.get(viewer, dataKey(action, args)) as Output<T> | undefined;
    },
    read<T extends Action>(action: T, args: Input<T>, signal?: AbortSignal): Promise<Output<T>> {
      if (!viewer || !reusable.has(action)) return request(action, args, signal);
      return cache.refresh(viewer, dataKey(action, args), scopeSignal =>
        request(action, args, scopeSignal)) as Promise<Output<T>>;
    },
  });
}

export const ApiContext = createContext<ReturnType<typeof planningApi> | null>(null);

export function usePlanningApi() {
  const api = useContext(ApiContext);
  if (!api) throw new Error('规划服务暂不可用');
  return api;
}

export function errorMessage(error: unknown) {
  const failure = error as { message?: unknown; code?: string; response?: { data?: { errors?: { message?: unknown }[] } } };
  const status = statusOf(error);
  const message = failure?.response?.data?.errors?.[0]?.message ?? failure?.message ?? error;
  if (isRequestCancellation(typeof error === 'string' ? { message: error } : error)) return '';
  if (status === 401) return '请登录工作台后重试';
  if (status === 403) return '当前账号没有此操作权限';
  if (failure?.code === 'ERR_NETWORK' || (typeof message === 'string' && /network error|failed to fetch/i.test(message))) {
    return '网络连接失败，请检查网络后重试';
  }
  if (typeof message === 'string' && /[\u3400-\u9fff]/.test(message)) return message;
  if (status === 409) return '数据已更新，请刷新后重试';
  return '请求失败，请重试';
}

export type Load<T> = { data?: T; loading: boolean; error?: string; forbidden?: boolean; reload(): void };

export function useData<T extends Action>(action: T, args: Input<T>, enabled = true): Load<Output<T>> {
  const api = usePlanningApi();
  const key = JSON.stringify(args) ?? '';
  const [generation, update] = useState(0);
  const [result, setResult] = useState<{ api: typeof api; key: string; input: string; data?: Output<T>; error?: string; forbidden?: boolean }>();
  const inputKey = dataKey(action, args);
  const requestKey = inputKey + '\n' + generation;
  useEffect(() => {
    if (!enabled) { setResult(undefined); return; }
    const controller = new AbortController();
    const params = (key ? JSON.parse(key) : undefined) as Input<T>;
    void api.read(action, params, controller.signal).then(
      data => { if (!controller.signal.aborted) setResult({ api, key: requestKey, input: inputKey, data }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const status = statusOf(error);
        const forbidden = status === 403 || status === 401;
        const transient = status == null || status >= 500;
        // Only a background refresh may fall back to a confirmed snapshot.
        const data = transient && generation === 0 ? api.cached(action, params) : undefined;
        setResult({ api, key: requestKey, input: inputKey, data, forbidden,
          error: data === undefined ? errorMessage(error) : undefined });
      },
    );
    return () => controller.abort();
  }, [api, action, enabled, key, inputKey, requestKey, generation]);
  const current = enabled && result?.api === api && result.input === inputKey && (result.key === requestKey || result.data !== undefined) ? result : undefined;
  const data = enabled && !current ? api.cached(action, args) : current?.data;
  return { data, error: current?.error, forbidden: current?.forbidden, loading: enabled && !current && data === undefined,
    reload: () => update(revision => revision + 1) };
}

export function Loading() {
  return <div role="status" aria-busy="true" aria-label="正在读取规划数据" data-state="loading">
    <Skeleton /><Skeleton /><Skeleton />
  </div>;
}

export function DataState<T>({ load, children }: { load: Load<T>; children(data: T): React.ReactNode }) {
  if (load.loading) return <Loading />;
  if (load.error) return <Alert variant="destructive" data-state={load.forbidden ? 'forbidden' : 'error'}
    onRetry={load.forbidden ? undefined : load.reload}>{load.error}</Alert>;
  return load.data === undefined ? null : <>{children(load.data)}</>;
}
