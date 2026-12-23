import type { ProjectTab } from './projectModel';
import { useViewer } from '../viewer';
import {
  buildNavHash, LEGACY_GTM_TO_GROWTH_TAB, legacyRdTarget, partDetailHash,
  readInitialRoute, splitHashAndQuery, VALID_PLM_TABS,
} from './workbenchRoutes';
export {
  legacyRdTarget, readInitialRoute, resolvePlmLegacyRedirect, VALID_NAVS, VALID_PLM_TABS,
  WORKBENCH_BASE_PATH, WORKBENCH_LEGACY_PATHS, type InitialRouteState,
} from './workbenchRoutes';
import type { InsightsRouteTab } from './insightNavigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { useAPIClient } from '@nocobase/client';
import type { GtmSubTab } from '../../shared/gtm';
import { isAdminTab, type NavKey } from './workbenchNavigation';
import type { PlmTabKey } from '../plm/PlmView';

export function normalizeWorkbenchPathname(pathname: string): string {
  return pathname.replace(/(\/rd-workbench)\/[a-z0-9_-]+\/?$/i, '$1');
}

export type PartDetailOrigin = 'ledger' | 'selector';
export interface PartListScroll {
  window: number;
  content: number;
  table: number;
}

interface PartHistoryState {
  rdPartOrigin?: PartDetailOrigin;
  rdPartListScroll?: PartListScroll;
}

const PART_DETAIL_HISTORY_KEY = 'rd:part-detail-history';

function initialPartDetailOrigin(): PartDetailOrigin | undefined {
  if (typeof window === 'undefined') return;
  const state = window.history.state as PartHistoryState | null;
  if (state?.rdPartOrigin) return state.rdPartOrigin;
  const navigation = window.performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
  try {
    if (navigation?.type !== 'reload') {
      window.sessionStorage.removeItem(PART_DETAIL_HISTORY_KEY);
      return;
    }
    const saved = window.sessionStorage.getItem(PART_DETAIL_HISTORY_KEY);
    const entry = saved ? JSON.parse(saved) as { url: string; origin?: PartDetailOrigin } : null;
    if (entry?.url === window.location.href) return entry.origin;
  } catch {
    // The browser may disable session storage.
  }
}

function updateLocationHash(nextHash: string, method: 'replaceState' | 'pushState' = 'replaceState', state: PartHistoryState | null = null): void {
  if (typeof window === 'undefined') return;
  try {
    const normalizedPath = normalizeWorkbenchPathname(window.location.pathname);
    if (window.location.pathname === normalizedPath && window.location.hash === nextHash) return;
    const nextUrl = `${normalizedPath}${window.location.search}${nextHash}`;
    window.history[method](state, '', nextUrl);
  } catch {
    // ignore history restrictions in non-standard/jsdom contexts
  }
}

export function hasClientAuthToken(client: ReturnType<typeof useAPIClient> | null): boolean {
  try {
    const token = client?.auth?.getToken?.();
    if (typeof token === 'string' && token.trim().length > 0) {
      return true;
    }
  } catch {
    // ignore auth getter errors
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const stored = window.localStorage.getItem('NOCOBASE_TOKEN');
      if (typeof stored === 'string' && stored.trim().length > 0) {
        return true;
      }
    }
  } catch {
    // ignore storage access errors
  }
  return false;
}

export function shouldSilentRedirectToSignin(client: ReturnType<typeof useAPIClient> | null): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.search.includes('oidc_complete=1')) return false;
  return !hasClientAuthToken(client);
}

export function buildSigninRedirectUrl(): string {
  if (typeof window === 'undefined') return '/signin?redirect=%2Fplm';
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  return `/signin?redirect=${encodeURIComponent(current || '/plm')}`;
}

function subscribeToHistory(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}

export function useLegacyRdRedirect(enabled: boolean, targetBasePath?: string) {
  const target = useSyncExternalStore(
    subscribeToHistory,
    () => (enabled ? legacyRdTarget(window.location.pathname, window.location.search, window.location.hash, targetBasePath) : undefined),
    () => undefined,
  );
  useLayoutEffect(() => {
    const currentTarget = legacyRdTarget(window.location.pathname, window.location.search, window.location.hash, targetBasePath);
    if (!target || currentTarget !== target) return;
    if (target === '/planning') {
      window.location.replace(target);
      return;
    }
    // Keep the current host session and notify the shell of the new active link.
    const suffix =
      /\/flow\/?$/i.test(window.location.pathname) && !target.includes('?') && !target.includes('#')
        ? window.location.search + window.location.hash
        : '';
    const nextUrl = target + suffix;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl === currentUrl) return;
    window.history.replaceState(window.history.state, '', nextUrl);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, [target, targetBasePath]);
  return target;
}

export interface PlmNavTarget {
  tab: PlmTabKey;
  subTab?: string;
  productId?: string;
  partSapCode?: string;
  partDetailOrigin?: PartDetailOrigin;
}

export function useWorkbenchRouter(initialNav: NavKey | undefined, closeSheet: (immediate?: boolean) => void) {
  const initialRoute = useMemo(() => readInitialRoute(initialNav), [initialNav]);

  const [nav, setNavState] = useState<NavKey>(initialRoute.nav);
  const [projectDetailId, setProjectDetailId] = useState<string | undefined>(initialRoute.projectDetailId);
  const [productDetailId, setProductDetailId] = useState<string | undefined>(initialRoute.productDetailId);
  const [preResearchTopicKey, setPreResearchTopicKey] = useState<string | undefined>(initialRoute.preResearchTopicKey);
  const [preResearchDocKey, setPreResearchDocKey] = useState<string | undefined>(initialRoute.preResearchDocKey);
  const [gtmSubTab, setGtmSubTab] = useState<GtmSubTab>(initialRoute.gtmSubTab ?? 'gtm-launch');
  const [growthTab, setGrowthTab] = useState<string | undefined>(initialRoute.growthTab);
  const [projTab, setProjTab] = useState<ProjectTab>(initialRoute.projTab);
  const [flowMode, setFlowMode] = useState<'l2' | 'l3'>(initialRoute.flowMode);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [isMobileCompact, setIsMobileCompact] = useState(
    () => typeof window !== 'undefined' && window.innerWidth <= 520,
  );
  const [plmTarget, setPlmTarget] = useState<PlmNavTarget>(() => ({
    tab: initialRoute.plmTab ?? 'bom',
    subTab: initialRoute.plmSubTab,
    productId: initialRoute.plmProductId,
    partSapCode: initialRoute.partSapCode,
    partDetailOrigin: initialRoute.partSapCode ? initialPartDetailOrigin() : undefined,
  }));
  const [partListScroll, setPartListScroll] = useState<PartListScroll>();
  const [routeQuery, setRouteQuery] = useState<Record<string, string>>(
    () => initialRoute.queryParams ?? {},
  );
  const routeQueryRef = useRef<Record<string, string>>(routeQuery);
  routeQueryRef.current = routeQuery;

  const setNav = useCallback((nextNav: NavKey) => {
    if (nextNav === 'flow') nextNav = 'projects';
    setNavState(nextNav);
    setProjectDetailId(undefined);
    setProductDetailId(undefined);
    setPreResearchTopicKey(undefined);
    setPreResearchDocKey(undefined);
    updateLocationHash(buildNavHash(nextNav));
  }, []);

  const openPreResearchTopic = useCallback(
    (topicKey: string) => {
      const trimmed = topicKey.trim();
      if (!trimmed) return;
      setNavState('plan-pre-research');
      setProjectDetailId(undefined);
      setProductDetailId(undefined);
      setPreResearchDocKey(undefined);
      setPreResearchTopicKey(trimmed);
      setMobileNavOpen(false);
      closeSheet(true);
      if (typeof window !== 'undefined') {
        try {
          if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
            const nextPath = `/plm/planning/pre-research/topics/${encodeURIComponent(trimmed)}`;
            if (window.location.pathname !== nextPath) {
              window.history.pushState(window.history.state, '', nextPath);
            }
          } else {
            updateLocationHash(`#plan-pre-research/topics/${encodeURIComponent(trimmed)}`, 'pushState');
          }
        } catch {
          // ignore history restrictions
        }
      }
    },
    [closeSheet],
  );

  const openPreResearchDoc = useCallback(
    (docKey: string) => {
      const trimmed = docKey.trim();
      if (!trimmed) return;
      setNavState('plan-pre-research');
      setProjectDetailId(undefined);
      setProductDetailId(undefined);
      setPreResearchTopicKey(undefined);
      setPreResearchDocKey(trimmed);
      setMobileNavOpen(false);
      closeSheet(true);
      if (typeof window !== 'undefined') {
        try {
          if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
            const nextPath = `/plm/planning/pre-research/docs/${encodeURIComponent(trimmed)}`;
            if (window.location.pathname !== nextPath) {
              window.history.pushState(window.history.state, '', nextPath);
            }
          } else {
            updateLocationHash(`#plan-pre-research/docs/${encodeURIComponent(trimmed)}`, 'pushState');
          }
        } catch {
          // ignore history restrictions
        }
      }
    },
    [closeSheet],
  );

  const closePreResearchDetail = useCallback(() => {
    setNavState('plan-pre-research');
    setPreResearchTopicKey(undefined);
    setPreResearchDocKey(undefined);
    closeSheet(true);
    if (typeof window !== 'undefined') {
      try {
        if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
          if (window.location.pathname !== '/plm/planning/pre-research') {
            window.history.pushState(window.history.state, '', '/plm/planning/pre-research');
          }
        } else {
          updateLocationHash('#plan-pre-research', 'pushState');
        }
      } catch {
        // ignore history restrictions
      }
    }
  }, [closeSheet]);

  const openProductDetail = useCallback(
    (nextProductId: string, tab?: string) => {
      const trimmed = nextProductId.trim();
      if (!trimmed) return;
      setNavState('biz-products');
      setProjectDetailId(undefined);
      setProductDetailId(trimmed);
      setRouteQuery(tab ? { tab } : {});
      setMobileNavOpen(false);
      closeSheet(true);
      if (typeof window !== 'undefined') {
        try {
          const suffix = tab ? `?tab=${encodeURIComponent(tab)}` : '';
          if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
            const nextPath = `/plm/biz/products/${encodeURIComponent(trimmed)}${suffix}`;
            if (`${window.location.pathname}${window.location.search}` !== nextPath) {
              window.history.pushState(window.history.state, '', nextPath);
            }
          } else {
            updateLocationHash(`#biz-products/${encodeURIComponent(trimmed)}${suffix}`, 'pushState');
          }
        } catch {
          // ignore history restrictions
        }
      }
    },
    [closeSheet],
  );

  const closeProductDetail = useCallback(() => {
    setProductDetailId(undefined);
    setNavState('biz-products');
    setRouteQuery({});
    closeSheet(true);
    if (typeof window !== 'undefined') {
      try {
        if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
          if (window.location.pathname !== '/plm/biz/products') {
            window.history.pushState(window.history.state, '', '/plm/biz/products');
          }
        } else {
          updateLocationHash('#biz-products', 'pushState');
        }
      } catch {
        // ignore history restrictions
      }
    }
  }, [closeSheet]);

  const navigateGrowth = useCallback(
    (productId?: string | number, tab?: string, fromPath?: string) => {
      const sp = new URLSearchParams();
      if (tab) sp.set('tab', tab);
      if (productId !== undefined && productId !== null && String(productId).trim()) {
        sp.set('productId', String(productId).trim());
      }
      if (fromPath) sp.set('from', fromPath);
      const queryObj = Object.fromEntries(sp.entries());
      setNavState('biz-growth');
      setProjectDetailId(undefined);
      setProductDetailId(undefined);
      setGrowthTab(tab);
      setRouteQuery(queryObj);
      setMobileNavOpen(false);
      closeSheet(true);
      if (typeof window !== 'undefined') {
        try {
          const qs = sp.toString();
          if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
            const nextUrl = qs ? `/plm/biz/growth?${qs}` : '/plm/biz/growth';
            window.history.pushState(window.history.state, '', nextUrl);
          } else {
            updateLocationHash(qs ? `#biz-growth?${qs}` : '#biz-growth', 'pushState');
          }
        } catch {
          // ignore history restrictions
        }
      }
    },
    [closeSheet],
  );

  const handleSelectGrowthTab = useCallback(
    (tab: string) => {
      setNavState('biz-growth');
      setProjectDetailId(undefined);
      setProductDetailId(undefined);
      setGrowthTab(tab);
      setRouteQuery((prev) => ({ ...prev, tab }));
      setMobileNavOpen(false);
      closeSheet(true);
      if (typeof window !== 'undefined') {
        try {
          const sp = new URLSearchParams(window.location.search);
          const hashParams = splitHashAndQuery(window.location.hash).queryParams;
          if (hashParams) {
            for (const [k, v] of Object.entries(hashParams)) {
              if (!sp.has(k)) sp.set(k, v);
            }
          }
          for (const [k, v] of Object.entries(routeQueryRef.current)) {
            if (v && !sp.has(k)) sp.set(k, v);
          }
          sp.set('tab', tab);
          if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
            const nextUrl = `/plm/biz/growth?${sp.toString()}`;
            if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== nextUrl) {
              window.history.replaceState(window.history.state, '', nextUrl);
            }
          } else {
            updateLocationHash(`#biz-growth?${sp.toString()}`);
          }
        } catch {
          // ignore history restrictions
        }
      }
    },
    [closeSheet],
  );

  const navigatePath = useCallback(
    (rawPath: string) => {
      const target = rawPath.trim();
      if (!target) return;
      if (typeof window !== 'undefined' && (target.startsWith('/plm') || target.startsWith('/rd'))) {
        try {
          window.history.pushState(window.history.state, '', target);
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
          return;
        } catch {
          // fallback to local route parsing
        }
      }
      const [pathPart, hashPart = ''] = target.split('#', 2);
      const [pathnamePart, searchPart = ''] = (pathPart ?? '').split('?', 2);
      const parsed = readInitialRoute(undefined, {
        pathname: pathnamePart || '/plm/biz/overview',
        search: searchPart ? `?${searchPart}` : '',
        hash: hashPart ? `#${hashPart}` : '',
      });
      setNavState(parsed.nav);
      setProjectDetailId(parsed.projectDetailId);
      setProductDetailId(parsed.productDetailId);
      setPreResearchTopicKey(parsed.preResearchTopicKey);
      setPreResearchDocKey(parsed.preResearchDocKey);
      setGrowthTab(parsed.growthTab);
      setRouteQuery(parsed.queryParams ?? {});
      if (parsed.nav === 'plm' && parsed.plmTab) {
        setPlmTarget({
          tab: parsed.plmTab,
          subTab: parsed.plmSubTab,
          partSapCode: parsed.partSapCode,
          productId: parsed.plmProductId,
        });
      }
      setMobileNavOpen(false);
      closeSheet(true);
    },
    [closeSheet],
  );

  const openProjectDetail = useCallback(
    (nextProjectId: string) => {
      const trimmed = nextProjectId.trim();
      if (!trimmed) return;
      setNavState('projects');
      setProjectDetailId(trimmed);
      setMobileNavOpen(false);
      closeSheet(true);
      if (typeof window !== 'undefined') {
        try {
          if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
            const nextPath = `/plm/ipd/projects/${encodeURIComponent(trimmed)}`;
            if (window.location.pathname !== nextPath) {
              window.history.pushState(window.history.state, '', nextPath);
            }
          } else {
            updateLocationHash(`#projects/${encodeURIComponent(trimmed)}`, 'pushState');
          }
        } catch {
          // ignore history restrictions
        }
      }
    },
    [closeSheet],
  );

  const closeProjectDetail = useCallback(() => {
    setProjectDetailId(undefined);
    setNavState('projects');
    closeSheet(true);
    if (typeof window !== 'undefined') {
      try {
        if (/^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
          if (window.location.pathname !== '/plm/ipd/projects') {
            window.history.pushState(window.history.state, '', '/plm/ipd/projects');
          }
        } else {
          updateLocationHash('#projects', 'pushState');
        }
      } catch {
        // ignore history restrictions
      }
    }
  }, [closeSheet]);

  const syncRoute = useCallback(() => {
    if (typeof window === 'undefined') return;
    const parsed = readInitialRoute();
    const state = window.history.state as PartHistoryState | null;
    setPartListScroll(state?.rdPartListScroll);
    closeSheet(true);
    setMobileNavOpen(false);
    setNavState(parsed.nav);
    setProjectDetailId(parsed.projectDetailId);
    setProductDetailId(parsed.productDetailId);
    setPreResearchTopicKey(parsed.preResearchTopicKey);
    setPreResearchDocKey(parsed.preResearchDocKey);
    setGrowthTab(parsed.growthTab);
    setRouteQuery(parsed.queryParams ?? {});
    if (parsed.nav === 'gtm') setGtmSubTab(parsed.gtmSubTab ?? 'gtm-launch');
    if (parsed.nav === 'flow') setFlowMode(parsed.flowMode);
    if (parsed.nav === 'plm' && parsed.plmTab) {
      setPlmTarget({
        tab: parsed.plmTab!,
        subTab: parsed.plmSubTab,
        partSapCode: parsed.partSapCode,
        partDetailOrigin: parsed.partSapCode ? state?.rdPartOrigin : undefined,
        productId: parsed.plmProductId,
      });
    }
  }, [closeSheet]);

  // 宿主路由可复用 /plm/* 组件，pushState 不触发 popstate。
  const locationKey = typeof window === 'undefined' ? '' : `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const lastLocation = useRef(locationKey);
  useLayoutEffect(() => {
    if (lastLocation.current === locationKey) return;
    lastLocation.current = locationKey;
    if (!initialNav && /^\/(?:plm|rd)(?:\/|$)/.test(window.location.pathname)) syncRoute();
  }, [initialNav, locationKey, syncRoute]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    let resizeTimer: number | null = null;
    const onResize = () => {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        setIsMobileCompact(window.innerWidth <= 520);
      }, 100);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize);
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
      if (resizeTimer) window.clearTimeout(resizeTimer);
    };
  }, [syncRoute]);

  const handleToggleSide = useCallback(() => {
    if (window.innerWidth <= 760) {
      setMobileNavOpen((prev) => !prev);
    } else {
      setCollapsed((prev) => !prev);
    }
  }, []);

  const handleSelectNav = useCallback(
    (nextNav: NavKey) => {
      if (nextNav === 'admin' || isAdminTab(nextNav)) {
        navigatePath(nextNav === 'admin' ? '/plm/admin' : `/plm/admin?tab=${nextNav}`);
        return;
      }
      if (nextNav === 'plan-pre-research') {
        if (typeof window !== 'undefined' && /^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
          navigatePath('/plm/planning/pre-research');
          return;
        }
      }
      if (nextNav === 'flow') nextNav = 'projects';
      setNavState(nextNav);
      setProjectDetailId(undefined);
      setProductDetailId(undefined);
      setPreResearchTopicKey(undefined);
      setPreResearchDocKey(undefined);
      setMobileNavOpen(false);
      closeSheet(true);
      if (nextNav === 'plm') {
        updateLocationHash(buildNavHash('plm', plmTarget.tab));
      } else {
        updateLocationHash(buildNavHash(nextNav));
      }
    },
    [closeSheet, navigatePath, plmTarget.tab],
  );

  const handleSelectInsightsTab = useCallback((tab: InsightsRouteTab) => {
    setNavState('insights');
    setRouteQuery({ tab });
    setMobileNavOpen(false);
    closeSheet(true);
    if (typeof window !== 'undefined' && /^\/(?:plm|rd)\/(?:plan\/)?insights(?:\/|$)/i.test(window.location.pathname)) {
      try {
        const basePath = /^\/(?:plm|rd)\/plan\/insights(?:\/|$)/i.test(window.location.pathname)
          ? '/plm/plan/insights'
          : '/plm/insights';
        const nextUrl = tab === 'recommendations' ? basePath : `${basePath}?tab=${tab}`;
        if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
          window.history.replaceState(window.history.state, '', nextUrl);
        }
        return;
      } catch {
        // ignore history restrictions
      }
    }
    updateLocationHash(tab === 'recommendations' ? '#insights' : `#insights?tab=${tab}`);
  }, [closeSheet]);

  const handleSelectGtmTab = useCallback((tab: GtmSubTab) => {
    const mapped = LEGACY_GTM_TO_GROWTH_TAB[tab] ?? 'launch';
    handleSelectGrowthTab(mapped);
  }, [handleSelectGrowthTab]);

  const handleShowParts = useCallback((view: PartDetailOrigin, sapCode?: string) => {
    const params = new URLSearchParams();
    if (view === 'selector') {
      params.set('view', 'selector');
      if (sapCode) params.set('productId', sapCode);
    }
    setPlmTarget({
      tab: 'parts',
      subTab: view === 'selector' ? 'selector' : undefined,
      productId: view === 'selector' ? sapCode : undefined,
    });
    setPartListScroll(undefined);
    setNavState('plm');
    closeSheet(true);
    updateLocationHash(params.size ? `#plm/parts?${params}` : '#plm/parts');
  }, [closeSheet]);

  const handleOpenPartDetail = useCallback((sapCode: string, scroll: PartListScroll) => {
    const fromDetail = Boolean(plmTarget.partSapCode);
    const origin = fromDetail ? plmTarget.partDetailOrigin :
      plmTarget.tab === 'parts' ? (plmTarget.subTab === 'selector' ? 'selector' : 'ledger') : undefined;
    if (!fromDetail && origin) {
      const params = new URLSearchParams();
      if (origin === 'selector') {
        params.set('view', 'selector');
        if (plmTarget.productId) params.set('productId', plmTarget.productId);
      }
      updateLocationHash(params.size ? `#plm/parts?${params}` : '#plm/parts');
      window.history.replaceState({ ...window.history.state, rdPartListScroll: scroll }, '');
    }
    const detailHash = partDetailHash(sapCode);
    const detailParams = new URLSearchParams();
    if (origin === 'selector' && plmTarget.productId) detailParams.set('productId', plmTarget.productId);
    updateLocationHash(detailParams.size ? `${detailHash}?${detailParams}` : detailHash,
      fromDetail ? 'replaceState' : 'pushState', { rdPartOrigin: origin });
    try {
      if (origin) window.sessionStorage.setItem(PART_DETAIL_HISTORY_KEY, JSON.stringify({
        url: window.location.href, origin,
      }));
      else window.sessionStorage.removeItem(PART_DETAIL_HISTORY_KEY);
    } catch {
      // In-session back navigation still uses the history entry.
    }
    setPlmTarget({
      tab: 'parts',
      partSapCode: sapCode,
      partDetailOrigin: origin,
      productId: origin === 'selector' ? plmTarget.productId : undefined,
    });
    setPartListScroll(undefined);
    setNavState('plm');
    closeSheet(true);
  }, [closeSheet, plmTarget]);

  const handleBackFromPartDetail = useCallback(() => {
    if (plmTarget.partDetailOrigin) {
      window.history.back();
    } else {
      handleShowParts('ledger');
    }
  }, [handleShowParts, plmTarget.partDetailOrigin]);

  const handleSelectPlmTab = useCallback(
    (nextTab: PlmTabKey) => {
      setPlmTarget((prev) => ({
        productId: prev.productId,
        tab: nextTab,
      }));
      setNavState('plm');
      setMobileNavOpen(false);
      closeSheet(true);
      updateLocationHash(buildNavHash('plm', nextTab));
    },
    [closeSheet],
  );

  const handlePlmTabSync = useCallback((nextTab: PlmTabKey) => {
    setPlmTarget((prev) => (prev.tab === nextTab ? prev : { productId: prev.productId, tab: nextTab }));
    setNavState('plm');
    updateLocationHash(buildNavHash('plm', nextTab));
  }, []);

  const handleBrandHome = useCallback(() => {
    setNavState('biz-overview');
    setProjectDetailId(undefined);
    setProductDetailId(undefined);
    setProjTab('list');
    setMobileNavOpen(false);
    closeSheet(true);
    if (typeof window !== 'undefined' && /^\/(?:plm|rd)(?:\/|$)/i.test(window.location.pathname)) {
      try {
        window.history.pushState(window.history.state, '', '/plm/biz/overview');
        return;
      } catch {
        // fallback to hash
      }
    }
    updateLocationHash('#biz-overview');
  }, [closeSheet]);

  const handleToggleMobileNav = useCallback(() => {
    setMobileNavOpen((prev) => !prev);
  }, []);

  const handleNavigateToPlm = useCallback(
    ({
      productId: pid,
      tab,
      subTab,
    }: {
      productId?: string;
      tab?: PlmTabKey | string;
      subTab?: string;
    }) => {
      const resolvedTab: PlmTabKey =
        tab && VALID_PLM_TABS.includes(tab as PlmTabKey) ? (tab as PlmTabKey) : 'bom';
      setPlmTarget((prev) => ({
        productId: pid ?? prev.productId,
        tab: resolvedTab,
        subTab,
      }));
      setNavState('plm');
      setMobileNavOpen(false);
      closeSheet(true);
      updateLocationHash(buildNavHash('plm', resolvedTab));
    },
    [closeSheet],
  );

  return {
    nav,
    setNav,
    projectDetailId,
    openProjectDetail,
    closeProjectDetail,
    productDetailId,
    openProductDetail,
    closeProductDetail,
    preResearchTopicKey,
    preResearchDocKey,
    openPreResearchTopic,
    openPreResearchDoc,
    closePreResearchDetail,
    growthTab,
    navigateGrowth,
    handleSelectGrowthTab,
    navigatePath,
    projTab,
    setProjTab,
    flowMode,
    setFlowMode,
    collapsed,
    mobileNavOpen,
    setMobileNavOpen,
    scrolled,
    isMobileCompact,
    plmTarget,
    gtmSubTab,
    routeQuery,
    handleToggleSide,
    handleSelectNav,
    handleSelectPlmTab,
    handleSelectGtmTab,
    handleSelectInsightsTab,
    handleShowParts,
    handleOpenPartDetail,
    handleBackFromPartDetail,
    partListScroll,
    handlePlmTabSync,
    handleBrandHome,
    handleToggleMobileNav,
    handleNavigateToPlm,
  };
}

export interface WorkbenchCurrentUser {
  id: string;
  isAdmin: boolean;
}

export function useWorkbenchCurrentUser(
  apiClient: { request?: (config: Record<string, unknown>) => Promise<any> } | null,
): WorkbenchCurrentUser | null {
  const viewer = useViewer();
  const [currentUser, setCurrentUser] = useState<WorkbenchCurrentUser | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (viewer) return;
    const resolveAuthUser = async () => {
      try {
        let userObj: Record<string, any> | null = null;
        if (apiClient && typeof apiClient.request === 'function') {
          const res = await apiClient.request({ url: 'auth:check', method: 'get' });
          userObj = (res?.data?.data ?? res?.data ?? null) as Record<string, any> | null;
        }
        if (cancelled || !userObj || userObj.id === undefined || userObj.id === null) return;
        const roleNames = new Set<string>();
        if (Array.isArray(userObj.roles)) {
          for (const r of userObj.roles) {
            const name = typeof r === 'string' ? r : typeof r?.name === 'string' ? r.name : '';
            if (name.trim()) roleNames.add(name.trim());
          }
        }
        const isAdmin = Array.from(roleNames).some(
          (r) => r === 'root' || r === 'admin' || r === 'rd_admin',
        );
        setCurrentUser({ id: String(userObj.id), isAdmin });
      } catch {
        // Standalone / unauthenticated test environment: leave null safely
      }
    };
    void resolveAuthUser();
    return () => {
      cancelled = true;
    };
  }, [apiClient, viewer]);

  return viewer ? {
    id: viewer.viewerKey,
    isAdmin: viewer.roles.some(role => ['root', 'admin', 'rd_admin'].includes(role)),
  } : currentUser;
}
