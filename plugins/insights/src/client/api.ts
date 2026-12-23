import React from 'react';
import { createViewerCache, isRequestCancellation } from '@soundworkbench/workbench-kit';
import { canPrefetch, currentViewer, retireViewer, viewerStore, landingReads, landingKeys, readParams, type InsightsViewer, type ReadAction } from './viewer';
import type { Json, JsonObject, SyncSection } from '../server/sync/contracts';
import type { CompanyActivity, TenderStage } from '../shared/catalog';
import { BEIJING_OFFSET, isCalendarDate, parseBeijingTime } from '../shared/beijing-time';

export interface InsightsRow {
  id: string;
  section: SyncSection;
  sourceId: string;
  nodeType: string | null;
  changedAt: string | null;
  hasImage: boolean;
  hasLogo?: boolean;
  hasCover?: boolean;
  logoCompanyId?: string;
  triage?: string | null;
  followed?: boolean;
  payload: JsonObject;
  productLineLabel?: string;
  familyLabel?: string;
  companyRegion?: string;
  companyRelation?: string;
  marketLabels?: string[];
  productCount?: number;
  activity?: CompanyActivity;
  tenderStage?: TenderStage;
  tenderStatus?: string;
  officeContacts?: Record<string, string>;
  bookmarked?: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  hasMore?: boolean;
  nextCursor?: string | null;
}
export interface Facet { code: string; label: string; count: number }
export interface Trends { regions: Facet[]; industries: Facet[]; coverage: Facet[] }
export interface Overview {
  counts: Record<'news' | 'news7d' | 'tenders' | 'companies' | 'products' | 'markets' | 'follows' | 'pendingTriage', number>;
  health: { section: SyncSection; status: 'healthy' | 'stale' | 'waiting' | 'error'; lastSuccessfulAt: string | null }[];
  news: InsightsRow[];
  tenders: InsightsRow[];
  canSync: boolean;
  syncBusy: boolean;
}

interface HostAuth {
  token?: string | null;
  role?: string | null;
  authenticator?: string | null;
  setToken?(value: string | null): void;
  setRole?(value: string | null): void;
  setAuthenticator?(value: string | null): void;
}

export interface ApiClient {
  auth?: HostAuth;
  app?: { eventBus: EventTarget };
  request(options: {
    url: string; method: 'get' | 'post'; params?: object; data?: object;
    responseType?: 'blob'; signal?: AbortSignal; skipNotify?: boolean; timeout?: number;
  }): Promise<{ data: unknown }>;
}

type Route = { pathname: string; search: string; hash?: string };
type NavigateOptions = { replace?: boolean };
export interface Runtime {
  api: ApiClient;
  subscribe(listener: () => void): () => void;
  location(): string;
  navigate(path: string, options?: NavigateOptions): void;
}

export const InsightsRuntime = React.createContext<Runtime | undefined>(undefined);
const routeLocation = ({ pathname, search, hash = '' }: Route) => pathname + search + hash;
const fallbackLocation = () => typeof window === 'undefined' ? '/insights' : routeLocation(window.location);
const fallbackNavigate: Runtime['navigate'] = (path, options) =>
  options?.replace ? window.location.replace(path) : window.location.assign(path);
const fallbackSubscribe = (listener: () => void) => {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
};
const serverLocation = () => '/insights';

export function useLocation() {
  const runtime = React.useContext(InsightsRuntime);
  const location = React.useSyncExternalStore(
    runtime?.subscribe ?? fallbackSubscribe, runtime?.location ?? fallbackLocation, runtime?.location ?? serverLocation,
  );
  const path = location.split(/[?#]/, 1)[0];
  const suffix = location.slice(path.length);
  return { path, suffix, params: new URLSearchParams(suffix.split('#', 1)[0]), navigate: runtime?.navigate ?? fallbackNavigate };
}

export function getRuntime(api: ApiClient, router: {
  state: { location: Route };
  subscribe(listener: () => void): () => void;
  navigate(path: string, options?: NavigateOptions): Promise<void> | void;
} | undefined): Runtime {
  return {
    api, subscribe: router ? (listener) => router.subscribe(listener) : fallbackSubscribe,
    location: router ? () => routeLocation(router.state.location) : fallbackLocation,
    navigate: router ? (path, options) => { void router.navigate(path, options); } : fallbackNavigate,
  };
}

export const forbiddenMessage = '当前角色没有此项权限';

export function errorMessage(error: unknown) {
  const { response, code, message } = (error as { response?: { status?: number }; code?: string; message?: string } | undefined) ?? {};
  switch (response?.status) {
    case 400: return '输入内容不符合要求，请核验后重试';
    case 401: return '请先登录工作台';
    case 403: return forbiddenMessage;
    case 404: return '记录未找到或已下架';
    case 409: return '操作已提交或正在处理';
    case 422: return '源数据缺少转化条件，或包含需清洗的文本';
    case 503: return '服务暂不可用，请检查宿主配置';
    default:
      if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return '读取超时，请重试';
      if (code === 'ERR_NETWORK' || message === 'Network Error') return '网络连接中断，请重试';
      if (isRequestCancellation(typeof error === 'string' ? { message: error } : error)) return '';
      if (code === 'read_interrupted') return '读取已中断，请重试';
      if (code === 'invalid_insights_response') return '工作台返回的数据格式异常，请重试';
      return '操作失败，请重试';
  }
}

const cancelled = () => Object.assign(new Error('请求已取消'), { code: 'ERR_CANCELED' });

export async function request<T>(api: ApiClient, action: string, method: 'get' | 'post', values?: object, signal?: AbortSignal): Promise<T> {
  const viewer = currentViewer();
  if (viewer === null || signal?.aborted) throw cancelled();
  const store = readSession(api);
  const session = store.snapshot();
  const active = () => viewer === currentViewer() && session === store.snapshot() && !signal?.aborted;
  const options: Parameters<ApiClient['request']>[0] = {
    url: 'insightsWorkbench:' + action, method, signal: signal ?? viewer?.signal, skipNotify: true,
    ...(method === 'get' ? { params: values, timeout: 30_000 } : { data: values }),
  };
  const response = await api.request(options).catch((error: { code?: string } | undefined) => {
    if (viewer && isRequestCancellation(error)) throw error;
    // An interrupted response can fail in the browser after the server has sent headers.
    if (method === 'get' && active() &&
        (error?.code === 'ERR_NETWORK' || isRequestCancellation(error))) {
      return api.request(options).catch((failure: unknown) => {
        // A live reader with two interrupted responses still needs actionable feedback.
        if (!viewer && isRequestCancellation(failure) && active()) {
          throw Object.assign(new Error('读取已中断，请重试'), { code: 'read_interrupted' });
        }
        throw failure;
      });
    }
    throw error;
  });
  if (!active()) throw cancelled();
  if (method === 'post' && viewer) store.invalidate();
  const body = response?.data;
  if (body && typeof body === 'object' && 'data' in body) return body.data as T;
  throw Object.assign(new Error('Invalid workbench response'), { code: 'invalid_insights_response' });
}

type PendingRead = {
  promise: Promise<unknown>;
  controller: AbortController;
  subscribers: number;
  waitingForInset: boolean;
  succeeded: boolean;
};
const pendingReads = new WeakMap<ApiClient, Map<string, PendingRead>>();

function createReadSession(api: ApiClient) {
  let session = ++nextSession;
  let viewer = currentViewer();
  const cache = createViewerCache<unknown>();
  function invalidate() {
    if (viewer) cache.clear(viewer);
  }
  let token = api.auth?.token;
  let role = api.auth?.role;
  let authenticator = api.auth?.authenticator;
  const listeners = new Set<() => void>();
  let disconnect: (() => void) | undefined;
  function reset() {
    invalidate();
    session = ++nextSession;
    const reads = pendingReads.get(api);
    pendingReads.delete(api);
    for (const read of reads?.values() ?? []) read.controller.abort();
  }
  function snapshot() {
    const auth = api.auth;
    const nextViewer = currentViewer();
    if (viewer !== nextViewer || token !== auth?.token || role !== auth?.role || authenticator !== auth?.authenticator) {
      reset();
      viewer = nextViewer;
      token = auth?.token;
      role = auth?.role;
      authenticator = auth?.authenticator;
    }
    return session;
  }
  function disconnectIfIdle() {
    if (listeners.size || viewer) return;
    disconnect?.();
    disconnect = undefined;
  }
  function notify() {
    snapshot();
    for (const listener of listeners) listener();
    disconnectIfIdle();
  }
  function signOut() {
    retireViewer();
    reset();
    notify();
  }
  // A shell hover can populate the cache before any React component mounts.
  // Keep watching the host for the lifetime of that viewer, including menu gaps.
  function watch() {
    if (disconnect) return;
    const auth = api.auth;
    const restore = (['setToken', 'setRole', 'setAuthenticator'] as const).flatMap((method) => {
      const original = auth?.[method];
      if (!auth || !original) return [];
      const own = Object.getOwnPropertyDescriptor(auth, method);
      // NocoBase 2.2.57 emits a token event but the role setter is silent.
      auth[method] = function observeChange(this: HostAuth, value: string | null) {
        original.call(this, value);
        notify();
      };
      const installed = auth[method];
      return [() => {
        if (auth[method] !== installed) return;
        if (own) Object.defineProperty(auth, method, own);
        else delete auth[method];
      }];
    });
    const unsubscribe = viewerStore()?.subscribe(notify);
    const bus = api.app?.eventBus;
    bus?.addEventListener('auth:tokenChanged', notify);
    bus?.addEventListener('auth:signOut', signOut);
    if (typeof window !== 'undefined') window.addEventListener('storage', notify);
    disconnect = () => {
      unsubscribe?.();
      for (const reset of restore) reset();
      bus?.removeEventListener('auth:tokenChanged', notify);
      bus?.removeEventListener('auth:signOut', signOut);
      if (typeof window !== 'undefined') window.removeEventListener('storage', notify);
    };
  }
  return {
    snapshot, invalidate, cache, watch,
    subscribe(listener: () => void) {
      watch();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        disconnectIfIdle();
      };
    },
    dispose() {
      disconnect?.();
      reset();
    },
  };
}

let nextSession = 0;
const readSessions = new WeakMap<ApiClient, ReturnType<typeof createReadSession>>();
function readSession(api: ApiClient) {
  let store = readSessions.get(api);
  if (!store) readSessions.set(api, store = createReadSession(api));
  return store;
}
export function disposeReads(api: ApiClient) {
  readSessions.get(api)?.dispose();
  readSessions.delete(api);
}

const emptySession = () => 0;
const subscribeEmptySession = () => () => {};

export function useReadSession(api: ApiClient | undefined) {
  const store = api && readSession(api);
  return React.useSyncExternalStore(store?.subscribe ?? subscribeEmptySession, store?.snapshot ?? emptySession, emptySession);
}

function subscribeRead(api: ApiClient, action: string, params: string, refresh: number, session: number) {
  let reads = pendingReads.get(api);
  if (!reads) pendingReads.set(api, reads = new Map());
  const key = JSON.stringify([session, action, params, refresh]);
  const inset = typeof document !== 'undefined' && !!document.querySelector('.sw-shell-root');
  const forget = (entry: PendingRead) => {
    if (reads.get(key) === entry) reads.delete(key);
  };
  let pending = reads.get(key);
  if (pending?.succeeded && !inset) pending = undefined;
  if (!pending) {
    const controller = new AbortController();
    const promise = request(api, action, 'get', JSON.parse(params) as object, controller.signal);
    // The shared shell can replace the fallback tree after its bootstrap request completes.
    const waitingForInset = !inset && typeof window !== 'undefined' &&
      !!window.__SW_WORKBENCH_SHELL__?.getSnapshot().some(({ id }) => id === 'my');
    const entry: PendingRead = { promise, controller, subscribers: 0, waitingForInset, succeeded: false };
    reads.set(key, entry);
    void promise.then(() => {
      entry.succeeded = true;
      if (!entry.waitingForInset) forget(entry);
    }, () => forget(entry));
    pending = entry;
  } else if (inset && pending.waitingForInset) {
    const entry = pending;
    entry.waitingForInset = false;
    if (entry.succeeded) queueMicrotask(() => forget(entry));
  }
  const entry = pending;
  entry.subscribers++;
  return {
    promise: entry.promise,
    release() {
      entry.subscribers--;
      // React can remount an effect in the same turn with the same request.
      queueMicrotask(() => {
        if (entry.subscribers || reads.get(key) !== entry) return;
        forget(entry);
        if (!entry.succeeded) entry.controller.abort();
      });
    },
  };
}

function refreshLanding(api: ApiClient, viewer: InsightsViewer, action: ReadAction, params: string) {
  const store = readSession(api);
  const session = store.snapshot();
  store.watch();
  const cache = store.cache;
  const key = action + params;
  return cache.refresh(viewer, key, async signal => {
    if (session !== store.snapshot()) throw cancelled();
    try {
      return await request(api, action, 'get', JSON.parse(params) as object, signal);
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status;
      if ((status === 401 || status === 403) && session === store.snapshot()) cache.delete(viewer, key);
      throw error;
    }
  });
}

export async function prefetchInsights(api: ApiClient, path: string) {
  const viewer = currentViewer();
  const reads = landingReads.get(path);
  if (!viewer || !reads || !canPrefetch(viewer, path)) return;
  await Promise.allSettled(reads.map(([action, values]) => refreshLanding(api, viewer, action, readParams(values))));
}

export function useRead<T>(action: ReadAction, values: object | null = {}, refresh = 0, retainOnRefresh = false) {
  const api = React.useContext(InsightsRuntime)?.api;
  const session = useReadSession(api);
  const viewer = currentViewer();
  const params = values === null ? '' : readParams(values);
  const query = JSON.stringify([session, action, params]);
  const key = JSON.stringify([query, refresh]);
  const cached = viewer && landingKeys.has(action + params) ? viewer : undefined;
  const [result, setResult] = React.useState<{ api: ApiClient; key: string; query: string; value?: T; error?: string }>();
  React.useEffect(() => {
    if (!api || !params || viewer === null || readSession(api).snapshot() !== session) return;
    let active = true;
    const { promise, release } = cached
      ? { promise: refreshLanding(api, cached, action, params), release: undefined }
      : subscribeRead(api, action, params, refresh, session);
    const current = () => active && readSession(api).snapshot() === session;
    void promise.then(
      (value) => { if (current()) setResult({ api, key, query, value: value as T }); },
      (error: unknown) => { if (current()) setResult({ api, key, query, error: errorMessage(error) }); },
    );
    return () => { active = false; release?.(); };
  }, [api, action, key, params, query, refresh, session, viewer, cached]);
  const current = result?.api === api && (result?.key === key || retainOnRefresh && result?.query === query) ? result : undefined;
  const value = current?.value ?? (api && cached ? readSession(api).cache.get(cached, action + params) as T | undefined : undefined);
  // A transient revalidation failure leaves the last good landing page visible.
  // Access denials evict the entry in refreshLanding and remain visible to the reader.
  const error = cached && value !== undefined ? undefined : current?.error;
  return { value, error, loading: Boolean(api && params && !current && value === undefined) };
}

export function display(value: Json | undefined): string {
  if (value === undefined || value === null || value === '') return '—';
  if (Array.isArray(value)) return value.map(display).join('、') || '—';
  if (typeof value === 'object') return display(value.name ?? value.label ?? value.title ?? value.modelCode ?? value.summary ?? value.id ?? value.value);
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return beijingTime(value);
  return String(value);
}

const dateTimeFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: BEIJING_OFFSET, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

export function beijingTime(value: string | null | undefined, short = false) {
  if (!value) return '—';
  const date = value.trim();
  if (isCalendarDate(date)) return short ? date.slice(5) : date;
  const timestamp = parseBeijingTime(date);
  if (!Number.isFinite(timestamp)) return '—';
  const formatted = dateTimeFormatter.format(timestamp);
  return short ? formatted.slice(5) : formatted;
}

export function compactDate(value: unknown) {
  return beijingTime(typeof value === 'string' ? value : undefined).split(' ')[0];
}

export function useOptimisticAction<T>(initial: T) {
  const api = React.useContext(InsightsRuntime)?.api;
  const session = useReadSession(api);
  const [override, setOverride] = React.useState<{ value: T }>();
  const [error, setError] = React.useState('');
  const queue = React.useRef(Promise.resolve());
  const desired = React.useRef<{ value: T }>();
  const committed = React.useRef(initial);
  React.useEffect(() => {
    if (!desired.current) {
      committed.current = initial;
      setOverride(undefined);
    }
  }, [initial]);

  function change(next: (current: T) => T, save: (value: T) => Promise<T>, settled?: () => void) {
    const update = { value: next(desired.current ? desired.current.value : override ? override.value : initial) };
    desired.current = update;
    setOverride(update);
    setError('');
    queue.current = queue.current.then(async () => {
      if (api && readSession(api).snapshot() !== session) return;
      try {
        committed.current = await save(update.value);
      } catch (failure) {
        if (desired.current === update) setError(errorMessage(failure));
      } finally {
        if (desired.current === update) {
          desired.current = undefined;
          setOverride({ value: committed.current });
          settled?.();
        }
      }
    });
  }

  return { value: override ? override.value : initial, change, error };
}
