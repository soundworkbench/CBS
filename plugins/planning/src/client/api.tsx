import React, { createContext, useContext, useEffect, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit';
import type { WorkbenchApi } from '../shared/panels';
type Input<T extends keyof WorkbenchApi> = WorkbenchApi[T] extends { input: infer Params extends object } ? Params : undefined;

export interface HostApiClient {
  request(options: { url: string; method: 'get' | 'post'; params?: object; data?: object; signal?: AbortSignal;
    skipNotify?: () => boolean }):
    Promise<{ data: { data: unknown } }>;
}

export function planningApi(client: HostApiClient) {
  return async <T extends keyof WorkbenchApi>(action: T, args: Input<T>, signal?: AbortSignal): Promise<WorkbenchApi[T]['output']> => {
    const url = 'planningWorkbench:' + action;
    const mutation = action === 'saveTable' || action === 'saveBudgetVersion' || action === 'annualTransition' || action === 'confirmChapter' ||
      action === 'issueMcpCredential' || action === 'revokeMcpCredential';
    const request = mutation ? { url, method: 'post' as const, data: args } : { url, method: 'get' as const, params: args };
    const response = await client.request({ ...request, signal, ...(signal && { skipNotify: () => signal.aborted }) });
    return response.data.data as WorkbenchApi[T]['output'];
  };
}

export const ApiContext = createContext<ReturnType<typeof planningApi> | null>(null);

export function usePlanningApi() {
  const api = useContext(ApiContext);
  if (!api) throw new Error('Planning API is unavailable');
  return api;
}

export function errorMessage(error: unknown) {
  const response = (error as { response?: { data?: { errors?: { message?: string }[] }; status?: number } })?.response;
  if (response?.status === 401) return '请登录工作台后重试';
  if (response?.status === 403) return response.data?.errors?.[0]?.message ?? '当前账号没有此操作权限';
  return response?.data?.errors?.[0]?.message ?? '请求失败，请重试';
}

export type Load<T> = { data?: T; loading: boolean; error?: string; forbidden?: boolean; reload(): void };

export function useData<T extends keyof WorkbenchApi>(action: T, args: Input<T>, enabled = true): Load<WorkbenchApi[T]['output']> {
  const api = usePlanningApi();
  const key = JSON.stringify(args) ?? '';
  const [generation, update] = useState(0);
  const [result, setResult] = useState<{ key: string; input: string; data?: WorkbenchApi[T]['output']; error?: string; forbidden?: boolean }>();
  const inputKey = action + '\n' + key;
  const requestKey = inputKey + '\n' + generation;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void api(action, key ? JSON.parse(key) as Input<T> : undefined as Input<T>, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ key: requestKey, input: inputKey, data }); },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const status = (error as { response?: { status?: number } })?.response?.status;
        setResult({ key: requestKey, input: inputKey, error: errorMessage(error), forbidden: status === 403 || status === 401 });
      },
    );
    return () => controller.abort();
  }, [api, action, enabled, key, inputKey, requestKey]);
  const current = enabled && result?.input === inputKey && (result.key === requestKey || result.data !== undefined) ? result : undefined;
  return { data: current?.data, error: current?.error, forbidden: current?.forbidden, loading: enabled && !current, reload: () => update((revision) => revision + 1) };
}

export function DataState<T>({ load, children }: { load: Load<T>; children(data: T): React.ReactNode }) {
  if (load.loading) return <p className="plan-message" role="status" data-state="loading">正在读取规划数据…</p>;
  if (load.forbidden) return <p className="plan-message" role="alert" data-state="forbidden">{load.error}</p>;
  if (load.error) return <div className="plan-message" role="alert" data-state="error">
    {load.error} <Button variant="outline" onClick={load.reload}>重试</Button>
  </div>;
  return load.data === undefined ? null : <>{children(load.data)}</>;
}
