import type { ProjectTab } from './projectModel';
import { useViewer } from '../viewer';
import { RD_MENU_LABELS, type InsightsSubTab } from '../../shared/shell-domain';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { useAPIClient } from '@nocobase/client';
import type { GtmSubTab } from '../../shared/gtm';
import type { NavKey } from './Sidebar';
import type { PlmTabKey } from '../plm/PlmView';

function partDetailHash(sapCode: string): string {
  return `#plm/parts/${encodeURIComponent(sapCode)}`;
}

function parsePartDetailHash(hash: string): string | null {
  const match = /^#plm\/parts\/([^/]+)$/.exec(hash);
  if (!match) return null;
  try {
    const code = decodeURIComponent(match[1]);
    return code.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{N} ._/+()#-]*$/u.test(code) ? code : null;
  } catch {
    return null;
  }
}

export const VALID_NAVS: readonly NavKey[] = [
  'biz-overview',
  'biz-products',
  'biz-growth',
  'plan-roadmap',
  'plan-business-case',
  'plan-portfolio',
  'eng-prototypes',
  'eng-certs',
  'eng-reuse',
  'workbox',
  'insights',
  'projects',
  'flow',
  'tasks',
  'requirements',
  'risks',
  'issues',
  'timesheet',
  'schedule',
  'reviews',
  'waist',
  'ptree',
  'ttree',
  'cbb',
  'plm',
  'gtm',
  'access',
  'overview',
  'mcp',
  'sunset',
  'escalation',
];

export const VALID_PLM_TABS: readonly PlmTabKey[] = ['parts', 'bom', 'ecn', 'cad', 'quality', 'sap'];

const LEGACY_GTM_TO_GROWTH_TAB: Record<string, string> = {
  'gtm-launch': 'launch',
  'gtm-value-prop': 'value-prop',
  'gtm-sales-kit': 'sales-kit',
  'gtm-first-orders': 'first-orders',
};

export interface InitialRouteState {
  nav: NavKey;
  projTab: ProjectTab;
  flowMode: 'l2' | 'l3';
  projectDetailId?: string;
  productDetailId?: string;
  plmTab?: PlmTabKey;
  plmSubTab?: string;
  plmProductId?: string;
  partSapCode?: string;
  gtmSubTab?: GtmSubTab;
  growthTab?: string;
  queryParams?: Record<string, string>;
}

function splitHashAndQuery(hash: string): {
  baseLower: string;
  queryParams?: Record<string, string>;
} {
  const trimmed = hash.trim();
  if (!trimmed) return { baseLower: '' };
  const qIdx = trimmed.indexOf('?');
  const basePart = qIdx === -1 ? trimmed : trimmed.slice(0, qIdx);
  const queryPart = qIdx === -1 ? '' : trimmed.slice(qIdx + 1);
  let queryParams: Record<string, string> | undefined;
  if (queryPart) {
    const sp = new URLSearchParams(queryPart);
    const parsed: Record<string, string> = {};
    sp.forEach((val, key) => {
      if (key) parsed[key] = val;
    });
    if (Object.keys(parsed).length > 0) {
      queryParams = parsed;
    }
  }
  return { baseLower: basePart.toLowerCase(), queryParams };
}

function parsePlmHashTab(hash: string): PlmTabKey | undefined {
  const { baseLower } = splitHashAndQuery(hash);
  const raw = baseLower.replace(/^#/, '');
  if (raw === 'plm') return 'bom';
  if (raw.startsWith('plm/')) {
    const sub = raw.split('/')[1];
    return VALID_PLM_TABS.includes(sub as PlmTabKey) ? (sub as PlmTabKey) : 'bom';
  }
  return undefined;
}

function buildNavHash(nextNav: NavKey, plmTab: PlmTabKey = 'bom'): string {
  if (nextNav === 'plm') {
    return `#plm/${plmTab}`;
  }
  return `#${nextNav}`;
}

function parseHashRoute(hash: string): InitialRouteState | null {
  const { baseLower, queryParams } = splitHashAndQuery(hash);
  if (!baseLower) return null;
  const withQuery = (state: InitialRouteState): InitialRouteState =>
    queryParams ? { ...state, queryParams } : state;

  if (baseLower === '#biz-overview') return withQuery({ nav: 'biz-overview', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#biz-products') return withQuery({ nav: 'biz-products', projTab: 'list', flowMode: 'l2' });
  if (baseLower.startsWith('#biz-products/')) {
    const rawBase = hash.trim().split('?', 1)[0] ?? '';
    const rawId = rawBase.slice('#biz-products/'.length).replace(/\/+$/, '');
    if (rawId) {
      let decodedId = rawId;
      try { decodedId = decodeURIComponent(rawId); } catch { /* keep raw */ }
      return withQuery({ nav: 'biz-products', projTab: 'list', flowMode: 'l2', productDetailId: decodedId });
    }
    return withQuery({ nav: 'biz-products', projTab: 'list', flowMode: 'l2' });
  }
  if (baseLower === '#biz-growth') {
    return withQuery({
      nav: 'biz-growth',
      projTab: 'list',
      flowMode: 'l2',
      ...(queryParams?.tab ? { growthTab: queryParams.tab } : {}),
    });
  }
  if (baseLower === '#plan-roadmap') return withQuery({ nav: 'plan-roadmap', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#plan-business-case') return withQuery({ nav: 'plan-business-case', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#plan-portfolio') return withQuery({ nav: 'plan-portfolio', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#eng-prototypes') return withQuery({ nav: 'eng-prototypes', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#eng-certs') return withQuery({ nav: 'eng-certs', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#eng-reuse') return withQuery({ nav: 'eng-reuse', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#workbox') return withQuery({ nav: 'workbox', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#insights') return withQuery({ nav: 'insights', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#projects') return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l2' });
  if (baseLower.startsWith('#projects/')) {
    const rawBase = hash.trim().split('?', 1)[0] ?? '';
    const rawId = rawBase.slice('#projects/'.length).replace(/\/+$/, '');
    if (rawId) {
      let decodedId = rawId;
      try { decodedId = decodeURIComponent(rawId); } catch { /* keep raw */ }
      return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l2', projectDetailId: decodedId });
    }
    return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l2' });
  }
  if (baseLower === '#list') return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#flow') return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#flow-l3') return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l3' });
  if (baseLower === '#tasks') return withQuery({ nav: 'tasks', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#requirements') return withQuery({ nav: 'requirements', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#risks') return withQuery({ nav: 'risks', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#issues') return withQuery({ nav: 'issues', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#timesheet') return withQuery({ nav: 'timesheet', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#schedule') return withQuery({ nav: 'schedule', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#reviews') return withQuery({ nav: 'reviews', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#sunset') return withQuery({ nav: 'sunset', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#escalation') return withQuery({ nav: 'escalation', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#settings-mcp' || baseLower === '#settings/mcp' || baseLower === '#mcp') {
    return withQuery({ nav: 'mcp', projTab: 'list', flowMode: 'l2' });
  }
  if (baseLower === '#waist') return withQuery({ nav: 'waist', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#ptree') return withQuery({ nav: 'ptree', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#ttree') return withQuery({ nav: 'ttree', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#cbb') return withQuery({ nav: 'cbb', projTab: 'list', flowMode: 'l2' }); // guard-allow-color: route fragment, not a color
  if (baseLower === '#access') return withQuery({ nav: 'access', projTab: 'list', flowMode: 'l2' });
  if (baseLower === '#gtm' || baseLower.startsWith('#gtm/')) {
    const subTab = baseLower.slice(5) as GtmSubTab;
    return withQuery({
      nav: 'gtm',
      projTab: 'list',
      flowMode: 'l2',
      gtmSubTab: Object.hasOwn(LEGACY_GTM_TO_GROWTH_TAB, subTab) ? subTab : 'gtm-launch',
    });
  }
  if (baseLower === '#overview') return withQuery({ nav: 'overview', projTab: 'list', flowMode: 'l2' });
  const plmTabFromHash = parsePlmHashTab(baseLower);
  if (plmTabFromHash) {
    const partSapCode = parsePartDetailHash(hash.split('?', 1)[0] ?? '');
    const inferredSubTab =
      queryParams?.subTab ?? (plmTabFromHash === 'parts' && queryParams?.view === 'selector' ? 'selector' : undefined) ??
      (queryParams?.ecrId ? 'ecr' : queryParams?.pkgId ? 'drawing_packages' : queryParams?.certNo ? 'certs' : undefined);
    return withQuery({
      nav: 'plm',
      projTab: 'list',
      flowMode: 'l2',
      plmTab: plmTabFromHash,
      ...(partSapCode ? { partSapCode } : {}),
      ...(inferredSubTab ? { plmSubTab: inferredSubTab } : {}),
      ...(queryParams?.productId ? { plmProductId: queryParams.productId } : {}),
    });
  }
  return null;
}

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
  if (typeof window === 'undefined') return '/signin?redirect=%2Frd-workbench';
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  return `/signin?redirect=${encodeURIComponent(current || '/rd-workbench')}`;
}

export function legacyRdTarget(pathname: string) {
  if (/^\/rd\/planning(?:\/|$)/i.test(pathname)) return '/planning';
  if (/^\/(?:rd\/ipd|rd-workbench)\/flow\/?$/i.test(pathname)) return '/rd/ipd/projects';
  if (/^\/rd\/ipd\/workbox\/?$/i.test(pathname)) return '/rd/ipd/projects';
  if (/^\/rd\/insights\/sunset\/?$/i.test(pathname)) return '/rd/sunset';
  if (/^\/rd\/insights\/escalation\/?$/i.test(pathname)) return '/rd/escalation';
  if (/^\/rd\/insights\/issues\/?$/i.test(pathname)) return '/rd/biz/products?tab=issues';
  if (/^\/rd\/insights\/recommendations\/?$/i.test(pathname)) return '/rd/insights';
  if (/^\/rd\/insights\/intel\/?$/i.test(pathname)) return '/rd/insights';
  const gtmMatch = /^\/rd\/gtm(?:\/([^/]+))?\/?$/i.exec(pathname);
  if (gtmMatch) {
    const rawSub = gtmMatch[1]?.toLowerCase();
    const mapped = rawSub ? (LEGACY_GTM_TO_GROWTH_TAB[rawSub] ?? rawSub) : undefined;
    return mapped ? `/rd/biz/growth?tab=${encodeURIComponent(mapped)}` : '/rd/biz/growth';
  }
}

function subscribeToHistory(listener: () => void) {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}

export function useLegacyRdRedirect(enabled: boolean) {
  const target = useSyncExternalStore(subscribeToHistory,
    () => enabled ? legacyRdTarget(window.location.pathname) : undefined, () => undefined);
  useLayoutEffect(() => {
    if (!target || legacyRdTarget(window.location.pathname) !== target) return;
    if (target === '/planning') {
      window.location.replace(target);
      return;
    }
    // Keep the current host session and notify the shell of the new active link.
    const suffix = /\/flow\/?$/i.test(window.location.pathname) ? window.location.search + window.location.hash : '';
    window.history.replaceState(window.history.state, '', target + suffix);
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
  }, [target]);
  return target;
}

export function readInitialRoute(
  initialNav?: NavKey,
  loc?: { pathname: string; hash: string; search?: string },
): InitialRouteState {
  const locationObj =
    loc ?? (typeof window !== 'undefined' ? window.location : null);

  if (!initialNav && locationObj) {
    const legacy = legacyRdTarget(locationObj.pathname);
    if (legacy === '/rd/sunset') return { nav: 'sunset', projTab: 'list', flowMode: 'l2' };
    if (legacy === '/rd/escalation') return { nav: 'escalation', projTab: 'list', flowMode: 'l2' };
    if (legacy === '/rd/biz/products?tab=issues') return { nav: 'biz-products', projTab: 'list', flowMode: 'l2', queryParams: { tab: 'issues' } };
    if (legacy === '/rd/insights') return { nav: 'insights', projTab: 'list', flowMode: 'l2' };
    if (legacy && legacy.startsWith('/rd/biz/growth')) {
      const legacyParams = new URLSearchParams(legacy.includes('?') ? legacy.slice(legacy.indexOf('?') + 1) : '');
      const searchParams = new URLSearchParams(locationObj.search);
      const merged: Record<string, string> = {};
      legacyParams.forEach((v, k) => { merged[k] = v; });
      searchParams.forEach((v, k) => { merged[k] = v; });
      return {
        nav: 'biz-growth',
        projTab: 'list',
        flowMode: 'l2',
        ...(merged.tab ? { growthTab: merged.tab } : {}),
        ...(Object.keys(merged).length > 0 ? { queryParams: merged } : {}),
      };
    }
    if (legacy && !/\/flow\/?$/i.test(locationObj.pathname)) {
      return { nav: 'projects', projTab: 'list', flowMode: 'l2' };
    }
  }
  const hash = locationObj?.hash ?? '';
  const hashRoute = parseHashRoute(hash);
  const params = new URLSearchParams(locationObj?.search);
  const sapCode = /^\/rd\/plm\/?$/i.test(locationObj?.pathname ?? '') ? params.get('q') : null;
  const searchPartRoute = sapCode ? parseHashRoute(partDetailHash(sapCode)) : null;
  const partRoute = searchPartRoute?.partSapCode ? searchPartRoute : null;

  if (initialNav && VALID_NAVS.includes(initialNav)) {
    if (initialNav === 'plm') {
      if (hashRoute?.nav === 'plm') return hashRoute;
      return partRoute ?? { nav: 'plm', projTab: 'list', flowMode: 'l2', plmTab: 'bom' };
    }
    return { nav: initialNav === 'flow' ? 'projects' : initialNav, projTab: 'list', flowMode: 'l2' };
  }

  if (locationObj) {
    const shellTab = params.get('tab');
    const shellQuery = shellTab === 'recommendations' || shellTab === 'ideas' ? `?tab=${shellTab}` : '';
    // P2-1: Evaluate explicit #hash before /rd-workbench/<seg> so mixed /rd-workbench/<seg>#<nav> reloads preserve the hash
    if (hashRoute) return hashRoute;
    if (partRoute) return partRoute;

    const shellMatch = /^\/rd(?:\/([^?#]*))?$/i.exec(locationObj.pathname);
    if (shellMatch?.[1]) {
      const rawSegment = shellMatch[1].replace(/\/$/, '');
      const segment = rawSegment.toLowerCase();
      const rawParts = rawSegment.split('/');
      const [group, tab, extra] = segment.split('/');
      const searchEntries = params.size > 0 ? Object.fromEntries(params.entries()) : undefined;
      if (group === 'insights' && shellTab === 'issues') {
        return { nav: 'biz-products', projTab: 'list', flowMode: 'l2', queryParams: { tab: 'issues' } };
      }
      if (group === 'biz') {
        if (!tab || tab === 'overview') {
          return { nav: 'biz-overview', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
        if (tab === 'products') {
          if (extra) {
            const rawProductId = rawParts.slice(2).join('/');
            let decodedId = rawProductId;
            try { decodedId = decodeURIComponent(rawProductId); } catch { /* keep raw */ }
            return {
              nav: 'biz-products',
              projTab: 'list',
              flowMode: 'l2',
              productDetailId: decodedId,
              ...(searchEntries ? { queryParams: searchEntries } : {}),
            };
          }
          return { nav: 'biz-products', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
        if (tab === 'growth') {
          const growthTab = params.get('tab') ?? undefined;
          return {
            nav: 'biz-growth',
            projTab: 'list',
            flowMode: 'l2',
            ...(growthTab ? { growthTab } : {}),
            ...(searchEntries ? { queryParams: searchEntries } : {}),
          };
        }
      }
      if (group === 'products') {
        if (tab) {
          const rawProductId = rawParts.slice(1).join('/');
          let decodedId = rawProductId;
          try { decodedId = decodeURIComponent(rawProductId); } catch { /* keep raw */ }
          return {
            nav: 'biz-products',
            projTab: 'list',
            flowMode: 'l2',
            productDetailId: decodedId,
            ...(searchEntries ? { queryParams: searchEntries } : {}),
          };
        }
        return {
          nav: 'biz-products',
          projTab: 'list',
          flowMode: 'l2',
          ...(searchEntries ? { queryParams: searchEntries } : {}),
        };
      }
      if (group === 'growth') {
        const mappedTab = tab ? (LEGACY_GTM_TO_GROWTH_TAB[tab] ?? tab) : undefined;
        const growthTab = params.get('tab') ?? mappedTab;
        return {
          nav: 'biz-growth',
          projTab: 'list',
          flowMode: 'l2',
          ...(growthTab ? { growthTab } : {}),
          ...(searchEntries ? { queryParams: searchEntries } : {}),
        };
      }
      if (group === 'plan') {
        if (!tab || tab === 'roadmap') {
          return { nav: 'plan-roadmap', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
        if (tab === 'business-case') {
          return { nav: 'plan-business-case', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
        if (tab === 'portfolio') {
          return { nav: 'plan-portfolio', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
      }
      if (group === 'settings' && tab === 'mcp') {
        return { nav: 'mcp', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
      }
      if (group === 'dev' && !tab) {
        return { nav: 'projects', projTab: 'list', flowMode: 'l2' };
      }
      if (group === 'eng') {
        if (!tab) return { nav: 'plm', projTab: 'list', flowMode: 'l2', plmTab: 'parts' };
        if (tab === 'prototypes') {
          return { nav: 'eng-prototypes', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
        if (tab === 'certs') {
          return { nav: 'eng-certs', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
        if (tab === 'reuse') {
          return { nav: 'eng-reuse', projTab: 'list', flowMode: 'l2', ...(searchEntries ? { queryParams: searchEntries } : {}) };
        }
      }
      if (group === 'ipd' && tab === 'projects' && extra) {
        const rawProjectId = rawParts.slice(2).join('/');
        let decodedId = rawProjectId;
        try { decodedId = decodeURIComponent(rawProjectId); } catch { /* keep raw */ }
        return {
          nav: 'projects',
          projTab: 'list',
          flowMode: 'l2',
          projectDetailId: decodedId,
          ...(params.size > 0 ? { queryParams: Object.fromEntries(params.entries()) } : {}),
        };
      }
      if (tab && extra === undefined) {
        if (group === 'ipd' && (tab === 'projects' || tab === 'flow')) {
          const project = params.get('project');
          return project ? { nav: 'projects', projTab: 'list', flowMode: 'l2', queryParams: { project } }
            : parseHashRoute('#projects')!;
        }
        if (group === 'insights' && Object.hasOwn(RD_MENU_LABELS.insights, tab)) {
          return { nav: 'insights', projTab: 'list', flowMode: 'l2', queryParams: { tab } };
        }
        if (group === 'ipd' && Object.hasOwn(RD_MENU_LABELS[group], tab)) {
          return parseHashRoute(`#${tab}`)!;
        }
      }
      const project = params.get('project');
      if (segment === 'ipd' && project) {
        return { nav: 'projects', projTab: 'list', flowMode: 'l2', queryParams: { project } };
      }
      const route = segment === 'ipd' ? 'projects' : segment;
      const parsed = parseHashRoute(`#${route}${shellQuery}`);
      if (parsed) return parsed;
    }

    const match = /^\/rd-workbench\/([a-z0-9_-]+)(?:\/|$)/i.exec(locationObj.pathname);
    const seg = match?.[1]?.toLowerCase();
    if (seg === 'list') return { nav: 'projects', projTab: 'list', flowMode: 'l2' };
    if (seg === 'flow-l3') return { nav: 'projects', projTab: 'list', flowMode: 'l3' };
    if (seg === 'plm') {
      return {
        nav: 'plm',
        projTab: 'list',
        flowMode: 'l2',
        plmTab: parsePlmHashTab(hash) ?? 'bom',
      };
    }
    if (seg && VALID_NAVS.includes(seg as NavKey)) {
      return parseHashRoute(`#${seg}`)!;
    }
  }
  return { nav: 'biz-overview', projTab: 'list', flowMode: 'l2' };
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
    updateLocationHash(buildNavHash(nextNav));
  }, []);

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
          if (/^\/rd(?:\/|$)/i.test(window.location.pathname)) {
            const nextPath = `/rd/biz/products/${encodeURIComponent(trimmed)}${suffix}`;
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
        if (/^\/rd(?:\/|$)/i.test(window.location.pathname)) {
          if (window.location.pathname !== '/rd/biz/products') {
            window.history.pushState(window.history.state, '', '/rd/biz/products');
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
          if (/^\/rd(?:\/|$)/i.test(window.location.pathname)) {
            const nextUrl = qs ? `/rd/biz/growth?${qs}` : '/rd/biz/growth';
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
          if (/^\/rd(?:\/|$)/i.test(window.location.pathname)) {
            const nextUrl = `/rd/biz/growth?${sp.toString()}`;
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
      if (typeof window !== 'undefined' && target.startsWith('/rd')) {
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
        pathname: pathnamePart || '/rd/biz/overview',
        search: searchPart ? `?${searchPart}` : '',
        hash: hashPart ? `#${hashPart}` : '',
      });
      setNavState(parsed.nav);
      setProjectDetailId(parsed.projectDetailId);
      setProductDetailId(parsed.productDetailId);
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
          if (/^\/rd(?:\/|$)/i.test(window.location.pathname)) {
            const nextPath = `/rd/ipd/projects/${encodeURIComponent(trimmed)}`;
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
        if (/^\/rd(?:\/|$)/i.test(window.location.pathname)) {
          if (window.location.pathname !== '/rd/ipd/projects') {
            window.history.pushState(window.history.state, '', '/rd/ipd/projects');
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

  // 宿主路由可复用 /rd/* 组件，pushState 不触发 popstate。
  const locationKey = typeof window === 'undefined' ? '' : `${window.location.pathname}${window.location.search}`;
  const lastLocation = useRef(locationKey);
  useLayoutEffect(() => {
    if (lastLocation.current === locationKey) return;
    lastLocation.current = locationKey;
    if (!initialNav && /^\/rd(?:\/|$)/.test(window.location.pathname)) syncRoute();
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
      if (nextNav === 'flow') nextNav = 'projects';
      setNavState(nextNav);
      setProjectDetailId(undefined);
      setProductDetailId(undefined);
      setMobileNavOpen(false);
      closeSheet(true);
      if (nextNav === 'plm') {
        updateLocationHash(buildNavHash('plm', plmTarget.tab));
      } else {
        updateLocationHash(buildNavHash(nextNav));
      }
    },
    [closeSheet, plmTarget.tab],
  );

  const handleSelectInsightsTab = useCallback((tab: InsightsSubTab) => {
    setNavState('insights');
    setRouteQuery({ tab });
    setMobileNavOpen(false);
    closeSheet(true);
    if (typeof window !== 'undefined' && /^\/rd\/insights(?:\/|$)/i.test(window.location.pathname)) {
      try {
        const nextUrl = tab === 'recommendations' ? '/rd/insights' : `/rd/insights?tab=${tab}`;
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
    if (typeof window !== 'undefined' && /^\/rd(?:\/|$)/i.test(window.location.pathname)) {
      try {
        window.history.pushState(window.history.state, '', '/rd/biz/overview');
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
