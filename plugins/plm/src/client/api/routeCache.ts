import type { FeishuSunsetReadinessReport } from '../../shared/wave4-readiness';
import type { APIClientLike } from '@nocobase/client';
import { createViewerCache } from '@soundworkbench/workbench-kit/viewer';
import type { RdViewer } from '../../shared/shell-domain';
import type { GtmLaunchPlanListResponse } from '../../shared/gtm';
import type { InsightsListResponse } from '../../shared/types';
import type { IpdIssueListResponse, IpdTaskListResponse, IpdTimesheetListResponse } from '../../shared/ipd-ops';
import type { PlmBomOverviewResponse, PlmBomResponse, PlmPartsListResponse, PlmVaultFilesListResponse } from '../../shared/plm';
import type { ClientPlmBomSelection } from '../plm/plmClientTypes';
import { useViewer } from '../viewer';
import { requestAction } from './workbenchApi';

export const SWR_DEFAULT_TTL_MS = 45_000;

export interface SwrViewerIdentity {
  userId?: string | number | null;
  roles?: readonly string[] | null;
  roleRevision?: number;
}

export interface SwrCacheEntry<T> {
  value: T;
  updatedAt: number;
  ttlMs: number;
  stale: boolean;
}

export interface SwrFetchOptions {
  ttlMs?: number;
  forceRefresh?: boolean;
  revalidateFresh?: boolean;
}

let activeScope: string | null = null;
let currentRoleRevision = 0;
let lastBoundClient: APIClientLike | null | undefined;
let lastAuthToken: string | null | undefined;
let authLifecycleBound = false;
const swrEntries = new Map<string, { value: unknown; updatedAt: number; ttlMs: number }>();
const swrInFlight = new Map<string, Promise<unknown>>();
const swrClearListeners = new Set<() => void>();

export function getRoleRevision(): number {
  return currentRoleRevision;
}

export function bumpRoleRevision(): number {
  currentRoleRevision += 1;
  clearSwrCache();
  return currentRoleRevision;
}

function readAuthToken(client?: APIClientLike | null): string | null {
  try {
    const token = client?.auth?.getToken?.();
    if (typeof token === 'string' && token.trim()) return token.trim();
  } catch {
    // ignore standalone
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (stored && stored.trim()) return stored.trim();
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function ensureAuthLifecycleListeners(): void {
  if (authLifecycleBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  authLifecycleBound = true;
  window.addEventListener('auth:signOut', clearSwrCache);
  window.addEventListener('storage', (ev) => {
    if (!ev.key || ev.key === 'NOCOBASE_TOKEN') {
      lastAuthToken = undefined;
      clearSwrCache();
    }
  });
}

export function syncSwrAuthContext(client?: APIClientLike | null): void {
  ensureAuthLifecycleListeners();
  if (client && lastBoundClient !== undefined && lastBoundClient !== client) {
    clearSwrCache();
  }
  if (client) lastBoundClient = client;
  const token = readAuthToken(client);
  if (lastAuthToken !== undefined && token !== lastAuthToken) {
    clearSwrCache();
  }
  lastAuthToken = token;
}

export function onSwrClear(fn: () => void): () => void {
  swrClearListeners.add(fn);
  return () => { swrClearListeners.delete(fn); };
}

export function buildViewerScopeKey(id?: SwrViewerIdentity | null): string {
  const uid = id?.userId != null ? String(id.userId).trim() : '';
  const roles = Array.isArray(id?.roles)
    ? [...new Set(id.roles.map(r => String(r ?? '').trim()).filter(Boolean))].sort()
    : [];
  const rev = id?.roleRevision ?? currentRoleRevision;
  return rev > 0 ? `${uid || 'anon'}::${roles.join(',')}::r${rev}` : `${uid || 'anon'}::${roles.join(',')}`;
}

export function clearSwrCache(): void {
  swrEntries.clear();
  swrInFlight.clear();
  activeScope = null;
  for (const fn of swrClearListeners) fn();
}

function syncScope(scope: string): void {
  if (activeScope !== null && activeScope !== scope) {
    swrEntries.clear();
    swrInFlight.clear();
    for (const fn of swrClearListeners) fn();
  }
  activeScope = scope;
}

export function clearSwrOnViewerChange(id?: SwrViewerIdentity | null): string {
  ensureAuthLifecycleListeners();
  const next = buildViewerScopeKey(id);
  syncScope(next);
  return next;
}

export function useSwrScopeKey(client?: APIClientLike | null): string {
  syncSwrAuthContext(client);
  const viewer = useViewer();
  return viewer
    ? clearSwrOnViewerChange({ userId: viewer.viewerKey, roles: viewer.roles, roleRevision: currentRoleRevision })
    : (activeScope ?? clearSwrOnViewerChange(null));
}

export function getCachedEntry<T>(scope: string, key: string, now = Date.now()): SwrCacheEntry<T> | undefined {
  syncScope(scope);
  const e = swrEntries.get(`${scope}::${key}`);
  return e ? { value: e.value as T, updatedAt: e.updatedAt, ttlMs: e.ttlMs, stale: now - e.updatedAt > e.ttlMs } : undefined;
}

export const getCached = <T>(scope: string, key: string): T | undefined => getCachedEntry<T>(scope, key)?.value;

export function setCached<T>(scope: string, key: string, value: T, ttlMs = SWR_DEFAULT_TTL_MS, now = Date.now()): T {
  syncScope(scope);
  swrEntries.set(`${scope}::${key}`, { value, updatedAt: now, ttlMs });
  return value;
}

export function swrFetch<T>(
  scope: string,
  key: string,
  fetcher: (opts: { forceRefresh: boolean }) => Promise<T>,
  { ttlMs = SWR_DEFAULT_TTL_MS, forceRefresh = false, revalidateFresh = false }: SwrFetchOptions = {},
): Promise<T> {
  syncScope(scope);
  const k = `${scope}::${key}`;
  if (!forceRefresh) {
    if (!revalidateFresh) {
      const c = swrEntries.get(k);
      if (c && Date.now() - c.updatedAt <= c.ttlMs) return Promise.resolve(c.value as T);
    }
    const inflight = swrInFlight.get(k);
    if (inflight) return inflight as Promise<T>;
  }
  const p = Promise.resolve()
    .then(() => fetcher({ forceRefresh }))
    .then(v => {
      if (activeScope === scope) swrEntries.set(k, { value: v, updatedAt: Date.now(), ttlMs });
      return v;
    })
    .catch(err => {
      const st = (err as { status?: number })?.status;
      if (st === 401 || st === 403) clearSwrCache();
      throw err;
    })
    .finally(() => {
      if (swrInFlight.get(k) === p) swrInFlight.delete(k);
    });
  swrInFlight.set(k, p);
  return p;
}

export function invalidateSwr(prefix?: string): void {
  if (!prefix) { swrEntries.clear(); swrInFlight.clear(); return; }
  const m = `::${prefix}`;
  for (const map of [swrEntries, swrInFlight]) {
    for (const k of [...map.keys()]) if (k.includes(m)) map.delete(k);
  }
}

export function swrWarmAction<T>(
  scope: string,
  key: string,
  client: APIClientLike | null | undefined,
  action: string,
  params?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  const c = getCachedEntry<T>(scope, key);
  if (c && !c.stale) return Promise.resolve(c.value);
  return swrFetch<T>(scope, key, async () => (await requestAction<T>({ client, signal, action, params })).data).catch(() => undefined);
}

type WarmSpec = [key: string, action: string, params?: Record<string, unknown>, fin?: boolean];
export const WARM_MAP: Record<string, WarmSpec[]> = {
  '/plm': [['biz:overview', 'bizOverviewSummary', undefined, true], ['biz:gaps:all', 'dataGapRegistryList'], ['product:catalog', 'productCatalogList']],
  '/plm/biz/overview': [['biz:overview', 'bizOverviewSummary', undefined, true], ['biz:gaps:all', 'dataGapRegistryList'], ['product:catalog', 'productCatalogList']],
  '/plm/biz/products': [['product:catalog', 'productCatalogList'], ['product:versions', 'productVersionsList']],
  '/plm/plan/insights': [['insights:recs:ALL:open:', 'insightRecsList', { status: 'open' }], ['insights:sync-status', 'insightSyncStatus']],
  '/plm/insights': [['insights:recs:ALL:open:', 'insightRecsList', { status: 'open' }], ['insights:sync-status', 'insightSyncStatus']],
  '/plm/plan/roadmap': [['product:catalog', 'productCatalogList'], ['product:versions', 'productVersionsList'], ['plan:roadmap-deps', 'roadmapDepsList']],
  '/plm/plan/business-case': [['plan:business-cases', 'businessCasesList', undefined, true], ['biz:gaps:commercial', 'dataGapRegistryList', { domain: 'commercial' }, true]],
  '/plm/plan/portfolio': [['product:catalog', 'productCatalogList', undefined, true], ['biz:overview', 'bizOverviewSummary', undefined, true], ['plan:business-cases', 'businessCasesList', undefined, true], ['biz:gaps:commercial', 'dataGapRegistryList', { domain: 'commercial' }, true]],
  '/plm/ipd/rd-dashboard': [['rd-dashboard:overview', 'ipdRdDashboard', { module: 'overview' }]],
  '/plm/ipd/requirements': [['ipd:requirements:all', 'ipdRequirementsList']],
  '/plm/ipd/risks': [['ipd:risks:all', 'ipdRisksList']],
  '/plm/ipd/tests': [['test-mgmt:plans:all', 'testPlansList'], ['test-mgmt:suites', 'testSuitesList']],
  '/plm/ipd/reviews': [['ipd:review-flows', 'ipdReviewFlowsList']],
  '/plm/ipd/plan-changes': [['ipd:plan-changes:all', 'ipdPlanChangeList']],
  '/plm/ipd/schedule': [['ipd:schedule:member:all', 'ipdScheduleWeeklyLoad', { groupBy: 'member' }]],
  '/plm/plm/changes': [['plm:ecns', 'plmEcns'], ['plm:ecrs', 'plmEcrs']],
  '/plm/plm/ecn': [['plm:ecns', 'plmEcns'], ['plm:ecrs', 'plmEcrs']],
  '/plm/eng/prototypes': [['doc-rma-pilot:pilot:ALL:ALL:', 'pilotBatchList'], ['doc-rma-pilot:pilot-trend', 'pilotYieldTrendGet']],
  '/plm/eng/reuse': [['eng:cbb-shelf', 'cbbShelf']],
  '/plm/eng/certs': [['eng:plm-certs', 'plmCerts']],
  '/plm/workbox': [['workbox:summary', 'workboxSummary'], ['workbox:delegations', 'workboxDelegationsList']],
  '/plm/settings/mcp': [['mcp:keys', 'mcpKeysList']],
};

function normalizePlmCachePath(path: string): string {
  const clean = path.split(/[?#]/, 1)[0].replace(/\/$/, '');
  if (clean === '/rd') return '/plm';
  if (clean.startsWith('/rd/')) return `/plm${clean.slice(3)}`;
  return clean;
}

export async function prefetchSwrRoute(
  path: string,
  identity: SwrViewerIdentity,
  client: APIClientLike | null,
  options?: { canViewFinancials?: boolean; signal?: AbortSignal },
): Promise<void> {
  if (!client) return;
  syncSwrAuthContext(client);
  const p = normalizePlmCachePath(path);
  const scope = clearSwrOnViewerChange(identity);
  const canFin = options?.canViewFinancials ?? false;
  const sig = options?.signal;
  if (p === '/plm/biz/growth') {
    await Promise.all([
      swrWarmAction(scope, 'gtm:summary', client, 'gtmSummary', undefined, sig),
      swrWarmAction(scope, `gtm:growth-summary:${canFin ? '1' : '0'}`, client, 'growthSummary', { includeFinancials: canFin ? 'true' : 'false' }, sig),
    ]);
    return;
  }
  const specs = WARM_MAP[p];
  if (!specs) return;
  const jobs = specs.filter(s => !s[3] || canFin).map(([k, a, pr]) => swrWarmAction(scope, k, client, a, pr, sig));
  if (jobs.length) await Promise.all(jobs);
}

// Only the default, unfiltered page can be reused on entry. A filtered request
// must never populate this slot, even if it finishes after a menu change.
function page<T>(
  path: string,
  action: string,
  params?: (viewer: RdViewer) => Record<string, unknown>,
  aliases: readonly string[] = [],
) {
  const allPaths = [path, ...aliases];
  const cache = createViewerCache<T>();
  const freshUntil = new WeakMap<RdViewer, number>();
  const allowed = (viewer?: RdViewer): viewer is RdViewer => Boolean(viewer && allPaths.some(p => viewer.permissions.includes(p)));
  function refresh(viewer: RdViewer | undefined, load: (signal?: AbortSignal) => Promise<T>, options?: { force?: boolean }) {
    if (!viewer || !allowed(viewer)) return load();
    if (!options?.force) {
      const existing = cache.get(viewer, path);
      if (existing !== undefined && (freshUntil.get(viewer) ?? 0) > Date.now()) return Promise.resolve(existing);
    }
    return cache.refresh(viewer, path, load).then(value => {
      if (viewer.isCurrent() && !viewer.signal.aborted) freshUntil.set(viewer, Date.now() + SWR_DEFAULT_TTL_MS);
      return value;
    }).catch(error => {
      if (error?.status === 401 || error?.status === 403) { cache.clear(viewer); freshUntil.delete(viewer); }
      throw error;
    });
  }
  return {
    path, paths: allPaths, refresh,
    invalidate: (viewer?: RdViewer) => { if (viewer) { cache.delete(viewer, path); freshUntil.delete(viewer); } },
    get: (viewer?: RdViewer) => allowed(viewer) ? cache.get(viewer, path) : undefined,
    prefetch: (viewer: RdViewer, client: APIClientLike) => refresh(
      viewer,
      async signal => (await requestAction<T>({ client, signal, action, params: params?.(viewer) })).data,
    ),
  };
}

export const reconciliationPage = page<InsightsListResponse>('/plm/plan/insights', 'insightsList', undefined, ['/plm/insights', '/rd/plan/insights', '/rd/insights']);

const firstPage = () => ({ page: 1, pageSize: 50 });
export const pages = {
  sunset: page<FeishuSunsetReadinessReport>('/plm/sunset', 'feishuSunsetReadiness', undefined, ['/rd/sunset']),
  tasks: page<IpdTaskListResponse>('/plm/ipd/tasks', 'ipdTasksList', undefined, ['/rd/ipd/tasks']),
  issues: page<IpdIssueListResponse>('/plm/ipd/issues', 'ipdIssuesList', () => ({ excludeRisk: true }), ['/rd/ipd/issues']),
  timesheet: page<IpdTimesheetListResponse>('/plm/ipd/timesheet', 'ipdTimesheetList',
    viewer => ({ submittedByUserId: viewer.viewerKey }), ['/rd/ipd/timesheet']),
  launch: page<GtmLaunchPlanListResponse>('/plm/gtm/gtm-launch', 'gtmLaunchList', undefined, ['/rd/gtm/gtm-launch']),
  parts: page<PlmPartsListResponse>('/plm/plm/parts', 'plmParts', firstPage, ['/rd/plm/parts']),
  vault: page<PlmVaultFilesListResponse>('/plm/plm/docs', 'plmVaultFiles', firstPage, ['/plm/plm/cad', '/plm/plm/documents', '/rd/plm/docs', '/rd/plm/cad', '/rd/plm/documents']),
  bom: page<PlmBomOverviewResponse>('/plm/plm/bom', 'plmOverview', () => ({ scope: 'bom' }), ['/rd/plm/bom']),
};

export function defaultBom(data?: PlmBomOverviewResponse): ClientPlmBomSelection | undefined {
  const sap = data?.defaultSapBom;
  const first = data?.bomSummaries?.[0];
  return sap ? {
    mode: 'sap', bomKey: sap.bomKey, productId: sap.material, material: sap.material,
    plant: sap.plant || undefined, label: sap.materialName,
  } : first ? {
    mode: first.dataSource === 'seed' ? 'seed' : 'sap',
    bomKey: first.bomKey, productId: first.material || first.id,
    material: first.material, plant: first.plant, label: first.productName,
  } : undefined;
}

export const bomTree = createViewerCache<PlmBomResponse>();
export const bomIdentity = ({ productId, bomKey, plant }: ClientPlmBomSelection) =>
  JSON.stringify([productId, bomKey, plant]);

export async function prefetchPage(path: string, viewer: RdViewer, client: APIClientLike, canViewFinancials = false) {
  syncSwrAuthContext(client);
  const pathname = path.split(/[?#]/, 1)[0].replace(/\/$/, '');
  const target = Object.values(pages).find(entry => entry.paths.includes(pathname));
  if (target && viewer.permissions.includes(pathname)) {
    if (target !== pages.bom) { await target.prefetch(viewer, client); return; }
    const selection = defaultBom(await pages.bom.prefetch(viewer, client));
    if (!selection || !selection.productId && !selection.bomKey) return;
    if (bomTree.get(viewer, bomIdentity(selection)) !== undefined) return;
    const { productId, bomKey, plant } = selection;
    await bomTree.refresh(viewer, bomIdentity(selection), async signal => {
      const { data } = await requestAction<PlmBomResponse>({
        action: 'plmBom', params: { productId, bomKey, plant, maxDepth: 6 }, client, signal,
      });
      if ((bomKey && data.bom.bomKey !== bomKey) || (plant && data.bom.plant !== plant)) {
        throw new Error('返回的 EBOM 与所选版本或工厂不符');
      }
      return data;
    });
    return;
  }
  await prefetchSwrRoute(pathname, { userId: viewer.viewerKey, roles: viewer.roles }, client, { canViewFinancials, signal: viewer.signal });
}
