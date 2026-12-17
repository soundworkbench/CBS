import type { ProjectTab } from './projectModel';
import { RD_MENU_LABELS } from '../../shared/shell-domain';
import type { GtmSubTab } from '../../shared/gtm';
import { ADMIN_TABS, isAdminTab, type AdminTab, type NavKey } from './workbenchNavigation';
import type { PlmTabKey } from '../plm/PlmView';

export function partDetailHash(sapCode: string): string {
  return `#plm/parts/${encodeURIComponent(sapCode)}`;
}

function parsePartDetailHash(hash: string): string | null {
  const match = /^#plm\/parts\/([^/]+)$/i.exec(hash);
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
  'tests',
  'timesheet',
  'schedule',
  'reviews',
  'waist',
  'ptree',
  'ttree',
  'cbb',
  'plm',
  'gtm',
  'admin',
  ...Object.keys(ADMIN_TABS) as AdminTab[],
  'overview',
  'mcp',
];

export const VALID_PLM_TABS: readonly PlmTabKey[] = ['parts', 'bom', 'ecn', 'cad', 'quality', 'sap'];

export const LEGACY_GTM_TO_GROWTH_TAB: Record<string, string> = {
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

export function splitHashAndQuery(hash: string): {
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

const PLM_TAB_ALIASES: Record<string, PlmTabKey> = {
  docs: 'cad',
  documents: 'cad',
  changes: 'ecn',
};

function parsePlmHashTab(hash: string): PlmTabKey | undefined {
  const { baseLower } = splitHashAndQuery(hash);
  const raw = baseLower.replace(/^#/, '');
  if (raw === 'plm') return 'bom';
  if (raw.startsWith('plm/')) {
    const sub = raw.split('/')[1] ?? '';
    const mapped = PLM_TAB_ALIASES[sub] ?? sub;
    return VALID_PLM_TABS.includes(mapped as PlmTabKey) ? (mapped as PlmTabKey) : 'bom';
  }
  return undefined;
}

export function buildNavHash(nextNav: NavKey, plmTab: PlmTabKey = 'bom'): string {
  if (nextNav === 'plm') {
    return `#plm/${plmTab}`;
  }
  return `#${nextNav}`;
}

const SIMPLE_HASH_NAVS = new Set<string>([
  'biz-overview', 'biz-products', 'plan-roadmap', 'plan-business-case', 'plan-portfolio',
  'eng-prototypes', 'eng-certs', 'eng-reuse', 'workbox', 'projects',
  'tasks', 'requirements', 'risks', 'issues', 'tests', 'timesheet', 'schedule',
  'reviews', 'waist', 'ptree', 'ttree', 'cbb', 'overview',
]);

function adminRoute(tab?: string): InitialRouteState {
  return {
    nav: 'admin', projTab: 'list', flowMode: 'l2',
    ...(isAdminTab(tab) ? { queryParams: { tab } } : {}),
  };
}

function insightsRoute(queryParams?: Record<string, string>): InitialRouteState {
  return {
    nav: queryParams?.tab === 'issues' ? 'biz-products' : 'insights',
    projTab: 'list',
    flowMode: 'l2',
    ...(queryParams ? { queryParams } : {}),
  };
}

function parseHashRoute(hash: string): InitialRouteState | null {
  const { baseLower, queryParams } = splitHashAndQuery(hash);
  if (!baseLower) return null;
  const withQuery = (state: InitialRouteState): InitialRouteState =>
    queryParams ? { ...state, queryParams } : state;
  const key = baseLower.startsWith('#') ? baseLower.slice(1) : '';
  if (key === 'admin') return adminRoute(queryParams?.tab);
  if (isAdminTab(key)) return adminRoute(key);
  if (key === 'insights') return insightsRoute(queryParams);
  if (SIMPLE_HASH_NAVS.has(key)) {
    return withQuery({ nav: key as NavKey, projTab: 'list', flowMode: 'l2' });
  }
  if (key === 'ipd-tests') return withQuery({ nav: 'tests', projTab: 'list', flowMode: 'l2' });
  if (key === 'list' || key === 'flow') return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l2' });
  if (key === 'flow-l3') return withQuery({ nav: 'projects', projTab: 'list', flowMode: 'l3' });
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
  if (baseLower === '#settings-mcp' || baseLower === '#settings/mcp' || baseLower === '#mcp') {
    return withQuery({ nav: 'mcp', projTab: 'list', flowMode: 'l2' });
  }
  if (baseLower === '#gtm' || baseLower.startsWith('#gtm/')) {
    const subTab = baseLower.slice(5) as GtmSubTab;
    return withQuery({
      nav: 'gtm',
      projTab: 'list',
      flowMode: 'l2',
      gtmSubTab: Object.hasOwn(LEGACY_GTM_TO_GROWTH_TAB, subTab) ? subTab : 'gtm-launch',
    });
  }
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

function legacyAdminTab(pathname: string) {
  const key = /^\/rd\/(?:insights\/(sunset|escalation)|([^/]+))\/?$/i.exec(pathname);
  const tab = (key?.[1] ?? key?.[2])?.toLowerCase();
  return isAdminTab(tab) ? tab : undefined;
}

export function legacyRdTarget(pathname: string) {
  if (/^\/rd\/planning(?:\/|$)/i.test(pathname)) return '/planning';
  if (/^\/(?:rd\/ipd|rd-workbench)\/flow\/?$/i.test(pathname)) return '/rd/ipd/projects';
  if (/^\/rd\/ipd\/workbox\/?$/i.test(pathname)) return '/rd/ipd/projects';
  const adminTab = legacyAdminTab(pathname);
  if (adminTab) return `/rd/admin?tab=${adminTab}`;
  if (/^\/rd\/insights\/issues\/?$/i.test(pathname)) return '/rd/plan/insights?tab=issues';
  if (/^\/rd\/insights\/requirements\/?$/i.test(pathname)) return '/rd/plan/insights?tab=requirements';
  if (/^\/rd\/insights\/recommendations\/?$/i.test(pathname)) return '/rd/plan/insights';
  if (/^\/rd\/insights\/intel\/?$/i.test(pathname)) return '/rd/plan/insights';
  const gtmMatch = /^\/rd\/gtm(?:\/([^/]+))?\/?$/i.exec(pathname);
  if (gtmMatch) {
    const rawSub = gtmMatch[1]?.toLowerCase();
    const mapped = rawSub ? (LEGACY_GTM_TO_GROWTH_TAB[rawSub] ?? rawSub) : undefined;
    return mapped ? `/rd/biz/growth?tab=${encodeURIComponent(mapped)}` : '/rd/biz/growth';
  }
}

export function readInitialRoute(
  initialNav?: NavKey,
  loc?: { pathname: string; hash: string; search?: string },
): InitialRouteState {
  const locationObj =
    loc ?? (typeof window !== 'undefined' ? window.location : null);

  if (!initialNav && locationObj) {
    const adminTab = legacyAdminTab(locationObj.pathname);
    if (adminTab) return adminRoute(adminTab);
    const legacy = legacyRdTarget(locationObj.pathname);
    if (legacy === '/rd/plan/insights?tab=issues') return insightsRoute({ tab: 'issues' });
    if (legacy === '/rd/plan/insights?tab=requirements') return insightsRoute({ tab: 'requirements' });
    if (legacy === '/rd/plan/insights') return insightsRoute();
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
  if ((initialNav === 'issues' || (!initialNav && !hashRoute && /^\/rd\/issues\/?$/i.test(locationObj?.pathname ?? '')))
    && (params.get('tab') === 'complaints' || params.has('complaintId'))) {
    return { nav: 'issues', projTab: 'list', flowMode: 'l2', queryParams: Object.fromEntries(params) };
  }
  const sapCode = /^\/rd\/plm\/?$/i.test(locationObj?.pathname ?? '') ? params.get('q') : null;
  const searchPartRoute = sapCode ? parseHashRoute(partDetailHash(sapCode)) : null;
  const partRoute = searchPartRoute?.partSapCode ? searchPartRoute : null;

  if (initialNav && VALID_NAVS.includes(initialNav)) {
    if (isAdminTab(initialNav)) return adminRoute(initialNav);
    if (initialNav === 'admin') return adminRoute(params.get('tab') ?? undefined);
    if (initialNav === 'plm') {
      if (hashRoute?.nav === 'plm') return hashRoute;
      return partRoute ?? { nav: 'plm', projTab: 'list', flowMode: 'l2', plmTab: 'bom' };
    }
    return { nav: initialNav === 'flow' ? 'projects' : initialNav, projTab: 'list', flowMode: 'l2' };
  }

  if (locationObj) {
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
      if (segment === 'admin') return adminRoute(searchEntries?.tab);
      if (group === 'insights' || (group === 'plan' && tab === 'insights')) {
        const subTab = group === 'plan' ? extra : tab;
        if (subTab && (subTab === 'requirements' || subTab === 'issues' || Object.hasOwn(RD_MENU_LABELS.insights, subTab))) {
          return insightsRoute({ ...searchEntries, tab: subTab });
        }
        return insightsRoute(searchEntries);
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
        if (group === 'ipd' && Object.hasOwn(RD_MENU_LABELS[group], tab)) {
          const parsed = parseHashRoute(`#${tab}`)!;
          return searchEntries ? { ...parsed, queryParams: searchEntries } : parsed;
        }
      }
      const project = params.get('project');
      if (segment === 'ipd' && project) {
        return { nav: 'projects', projTab: 'list', flowMode: 'l2', queryParams: { project } };
      }
      if (group === 'plm' && tab) {
        const parsedPlm = parseHashRoute(`#${rawSegment}${locationObj.search ?? ''}`);
        if (parsedPlm) return parsedPlm;
      }
      const route = segment === 'ipd' ? 'projects' : segment;
      const parsed = parseHashRoute(`#${route}`);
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
    if (seg === 'admin') return adminRoute(params.get('tab') ?? undefined);
    if (seg === 'insights') return insightsRoute(params.size ? Object.fromEntries(params) : undefined);
    if (seg && VALID_NAVS.includes(seg as NavKey)) {
      return parseHashRoute(`#${seg}`)!;
    }
  }
  return { nav: 'biz-overview', projTab: 'list', flowMode: 'l2' };
}
