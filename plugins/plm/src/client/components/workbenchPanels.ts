import { useMemo, useEffect, useCallback, useSyncExternalStore } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { useShellViewer } from '../viewer';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { mainPanels } from './WorkbenchMainContent';
import { adminPanels } from './AdminPage';
import { readInitialRoute } from './useWorkbenchRouter';
import { clearSwrCache, clearSwrOnViewerChange, prefetchSwrRoute } from '../api/routeCache';
import { prefetchSidebarItem } from '../api/prefetch';
import { deferPanel } from '../deferPanel';

export const GtmHubView = deferPanel(() => import('../gtm').then(m => m.GtmHubView));
export const PlmView = deferPanel(() => import('../plm/PlmView').then(m => m.PlmView));
export const CbbShelfView = deferPanel(() => import('./CbbShelfView').then(m => m.CbbShelfView));
export const InsightsView = deferPanel(() => import('./InsightsView').then(m => m.InsightsView));
export const ProjectDetailPage = deferPanel(() => import('./ProjectDetailPage').then(m => m.ProjectDetailPage));
export const SignoffPage = deferPanel(() => import('../plm/SignoffPage').then(m => m.SignoffPage));

export function signoffTarget(pathname: string, search: string) {
  const match = /^\/(?:plm|rd)\/plm\/ecn\/signoff\/([^/]+)\/?$/.exec(pathname);
  if (match) {
    try { return decodeURIComponent(match[1]); } catch { return ''; }
  }
  const params = new URLSearchParams(search);
  if (/^\/(?:plm|rd)(?:\/plm(?:\/(?:ecn|changes))?)?\/?$/.test(pathname) && params.get('mode') === 'signoff') {
    return params.get('ecrId')?.trim() ?? '';
  }
}

function subscribe(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}

export function useSignoffTarget() {
  return useSyncExternalStore(subscribe, () => signoffTarget(window.location.pathname, window.location.search), () => undefined);
}

const panels = {
  ...mainPanels,
  'biz-growth': GtmHubView,
  ...adminPanels,
  gtm: GtmHubView,
  plm: PlmView,
  cbb: CbbShelfView,
  insights: InsightsView,
};

type AppPanels = Record<'mcp' | 'overview', { preload: () => Promise<unknown> }>;

export function preloadPanelRoute(path: string, appPanels: AppPanels) {
  const [pathname, rawSearch = ''] = path.split(/[?#]/);
  if (signoffTarget(pathname, rawSearch) !== undefined) return SignoffPage.preload();
  const tab = rawSearch ? (new URLSearchParams(rawSearch).get('tab') ?? undefined) : undefined;
  const route = readInitialRoute(undefined, { pathname, search: rawSearch ? `?${rawSearch}` : '', hash: '' });
  if (route.nav === 'mcp' || route.nav === 'overview') return appPanels[route.nav].preload();
  const panel = panels[route.nav].preload();
  if (route.projectDetailId) {
    return Promise.all([
      panel,
      ProjectDetailPage.preload().then(() => import('./ProjectDetailPage').then(m => m.preloadProjectDetailTab?.(tab))),
    ]);
  }
  if (route.nav === 'plm') {
    return Promise.all([panel, import('../plm/PlmView').then(m => m.preloadPlmTab(route.plmTab))]);
  }
  if (route.nav === 'eng-prototypes') {
    return Promise.all([panel, import('../engineering-ext/engineeringExtBundle').then(m => m.preloadEngPrototypesTab?.(tab))]);
  }
  if (route.nav === 'admin') {
    const sub = tab && Object.hasOwn(adminPanels, tab)
      ? adminPanels[tab as keyof typeof adminPanels]
      : adminPanels.admin;
    return Promise.all([panel, sub.preload()]);
  }
  return panel;
}

export function useWorkbenchPrefetch(apiClient: APIClientLike | null, preloadRoute: (path: string) => Promise<unknown>) {
  const { capabilities, roles, userId, loaded: accessLoaded } = useWorkbenchCapabilities();
  const viewer = useShellViewer();
  const effectiveUserId = userId ?? viewer?.viewerKey ?? null;
  const effectiveRoles = useMemo(
    () => (roles.length > 0 ? roles : (viewer?.roles ?? [])),
    [roles, viewer?.roles],
  );
  clearSwrOnViewerChange({ userId: effectiveUserId, roles: effectiveRoles });
  useEffect(() => {
    if (!viewer) return;
    const onAbort = () => clearSwrCache();
    viewer.signal.addEventListener('abort', onAbort, { once: true });
    return () => viewer.signal.removeEventListener('abort', onAbort);
  }, [viewer]);
  const handlePrefetchItem = useCallback(
    (item: Parameters<typeof prefetchSidebarItem>[0]) => {
      void prefetchSidebarItem(item, {
        viewer: viewer ?? undefined,
        userId: effectiveUserId,
        roles: effectiveRoles,
        canViewFinancials: capabilities.canViewBusinessFinancials,
        client: apiClient,
        preload: preloadRoute,
      });
    },
    [viewer, effectiveUserId, effectiveRoles, capabilities.canViewBusinessFinancials, apiClient, preloadRoute],
  );

  useEffect(() => {
    if (!apiClient || !accessLoaded) return;
    const priorityPaths = [
      ...(capabilities.canViewBusinessFinancials ? ['/plm/biz/overview'] : []),
      '/plm/biz/products',
      '/plm/biz/growth',
      '/plm/plan/roadmap',
      ...(capabilities.canViewBusinessFinancials ? ['/plm/plan/portfolio'] : []),
    ];
    let cancelled = false;
    const runWarm = () => {
      if (cancelled) return;
      for (const path of priorityPaths) {
        void prefetchSwrRoute(
          path,
          { userId: effectiveUserId, roles: effectiveRoles },
          apiClient,
          { canViewFinancials: capabilities.canViewBusinessFinancials, signal: viewer?.signal },
        ).catch(() => undefined);
      }
    };
    const timer = window.setTimeout(() => {
      const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
      if (typeof ric === 'function') ric(runWarm, { timeout: 2500 });
      else runWarm();
    }, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [apiClient, accessLoaded, effectiveUserId, effectiveRoles, capabilities.canViewBusinessFinancials, viewer]);
  return handlePrefetchItem;
}
