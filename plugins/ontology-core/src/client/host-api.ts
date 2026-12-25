import { createViewerCache, isRequestCancellation, type ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import type {
  DraftImpact, Graded, ListLockedNodesInput, LockedNode, PreviewDraftImpactInput, SetNodeLockInput,
  KnowledgeHealth,
  KnowledgeSearchResult,
  KnowledgeSnippet,
  ListDraftsInput,
  ListKnowledgeHealthInput,
  ListMetricsInput,
  MetricQueryResult,
  MetricView,
  Page,
  ProposeDraftInput,
  QueryMetricInput,
  ReviewDraftInput,
  SearchKnowledgeInput,
  SubmitFeedbackInput,
  UpsertMetricViewInput,
} from '../contracts';
import { listKey } from './queries';
import { isDesignSystemViewer } from './route';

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

export interface OntologyApi extends WorkbenchApi {
  setNodeLock(input: SetNodeLockInput): Promise<LockedNode>;
  listLockedNodes(input?: ListLockedNodesInput): Promise<Page<LockedNode>>;
  previewDraftImpact(input: PreviewDraftImpactInput): Promise<DraftImpact>;
  searchKnowledge(input?: SearchKnowledgeInput): Promise<KnowledgeSearchResult>;
  proposeDraft(input: ProposeDraftInput): Promise<KnowledgeSnippet>;
  listDrafts(input?: ListDraftsInput): Promise<Page<KnowledgeSnippet>>;
  reviewDraft(input: ReviewDraftInput): Promise<KnowledgeSnippet>;
  submitFeedback(input: SubmitFeedbackInput): Promise<{ id: string }>;
  listKnowledgeHealth(input?: ListKnowledgeHealthInput): Promise<KnowledgeHealth>;
  listMetrics(input?: ListMetricsInput): Promise<Page<Graded<MetricView>>>;
  upsertMetricView(input: UpsertMetricViewInput): Promise<MetricView>;
  queryMetric(input: QueryMetricInput): Promise<MetricQueryResult>;
}

export function createOntologyApi(api: WorkbenchApi): OntologyApi {
  const existing = api as Partial<OntologyApi>;
  return {
    ...api,
    call: api.call.bind(api),
    setNodeLock: input => existing.setNodeLock ? existing.setNodeLock(input) : api.call<LockedNode>('setNodeLock', input),
    listLockedNodes: (input = {}) => existing.listLockedNodes ? existing.listLockedNodes(input) : api.call<Page<LockedNode>>('listLockedNodes', input),
    previewDraftImpact: input => existing.previewDraftImpact ? existing.previewDraftImpact(input) : api.call<DraftImpact>('previewDraftImpact', input),
    searchKnowledge: (input = {}) => existing.searchKnowledge ? existing.searchKnowledge(input) : api.call<KnowledgeSearchResult>('searchKnowledge', input),
    proposeDraft: (input) => existing.proposeDraft ? existing.proposeDraft(input) : api.call<KnowledgeSnippet>('proposeDraft', input),
    listDrafts: (input = {}) => existing.listDrafts ? existing.listDrafts(input) : api.call<Page<KnowledgeSnippet>>('listDrafts', input),
    reviewDraft: (input) => existing.reviewDraft ? existing.reviewDraft(input) : api.call<KnowledgeSnippet>('reviewDraft', input),
    submitFeedback: (input) => existing.submitFeedback ? existing.submitFeedback(input) : api.call<{ id: string }>('submitFeedback', input),
    listKnowledgeHealth: (input = {}) => existing.listKnowledgeHealth ? existing.listKnowledgeHealth(input) : api.call<KnowledgeHealth>('listKnowledgeHealth', input),
    listMetrics: (input = {}) => existing.listMetrics ? existing.listMetrics(input) : api.call<Page<Graded<MetricView>>>('listMetrics', input),
    upsertMetricView: (input) => existing.upsertMetricView ? existing.upsertMetricView(input) : api.call<MetricView>('upsertMetricView', input),
    queryMetric: (input) => existing.queryMetric ? existing.queryMetric(input) : api.call<MetricQueryResult>('queryMetric', input),
  };
}

const freshMs = 20_000;
const writes = new Set(['applyConflictAction', 'submitConflict', 'registerModel', 'reviseModel',
  'registerCrosswalk', 'registerSkuLink', 'upsertEntity', 'upsertRelation', 'ingestBatch',
  'proposeDraft', 'reviewDraft', 'submitFeedback', 'upsertMetricView', 'setNodeLock']);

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

export function usingHost(client: ApiClient, viewer: () => ViewerScope | null = () => null): OntologyApi {
  const host = hostCaches.get(client) ?? createHostCache();
  hostCaches.set(client, host);
  const cache = host.pages;
  const base: WorkbenchApi = {
    viewer,
    signedOut: () => host.signedOut(viewer()),
    subscribeSignOut: host.subscribeSignOut,
    invalidate() {
      const scope = viewer();
      if (scope && host.owns(scope)) cache.clear(scope);
    },
    peek<T>(action: string, input: string) {
      const scope = viewer();
      if (!scope || isDesignSystemViewer(scope) || !host.owns(scope)) return;
      const key = listKey(action, JSON.parse(input));
      return key ? cache.get(scope, key)?.value as T | undefined : undefined;
    },
    async call<T>(action: string, input: object = {}) {
      const scope = viewer();
      host.select(scope);
      const current = () => viewer() === scope && host.owns(scope) && !isDesignSystemViewer(scope);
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
  return createOntologyApi(base);
}

export function requestError(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { errors?: { message?: string }[] } } } | null)?.response;
  return { status: response?.status ?? 0, message: response?.data?.errors?.[0]?.message || 'The request could not be completed' };
}
