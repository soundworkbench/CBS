import type { APIClientLike } from '@nocobase/client';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import type { RdShellRegistry, RdViewer } from '../../shared/shell-domain';
import { confirmedViewer } from '../viewer';
import type { NavItem } from '../components/workbenchNavigation';
import { readInitialRoute } from '../components/useWorkbenchRouter';
import { refreshPlanning, refreshSnapshot, routeData } from './overviewCache';
import { prefetchPage as prefetchRouteData, prefetchSwrRoute } from './routeCache';

export interface RoutePrefetchSpec {
  readonly preloadChunks: readonly string[];
  readonly warmApis: readonly string[];
}

export const PREFETCH_ROUTE_MANIFEST: Readonly<Record<string, RoutePrefetchSpec>> = {
  '/plm/biz/overview': { preloadChunks: ['product-cockpit-bundle'], warmApis: ['bizOverviewSummary', 'dataGapRegistryList', 'productCatalogList'] },
  '/plm/biz/products': { preloadChunks: ['product-hub-bundle'], warmApis: ['productCatalogList', 'productVersionsList'] },
  '/plm/biz/growth': { preloadChunks: ['gtm'], warmApis: ['gtmSummary', 'growthSummary'] },
  '/plm/plan/insights': { preloadChunks: ['insights-view'], warmApis: ['insightRecsList', 'insightSyncStatus'] },
  '/plm/plan/portfolio': { preloadChunks: ['product-hub-bundle'], warmApis: ['productCatalogList', 'bizOverviewSummary', 'businessCasesList', 'dataGapRegistryList'] },
  '/plm/plan/roadmap': { preloadChunks: ['product-hub-bundle'], warmApis: ['productCatalogList', 'productVersionsList', 'roadmapDepsList'] },
  '/plm/plan/business-case': { preloadChunks: ['product-hub-bundle'], warmApis: ['businessCasesList', 'dataGapRegistryList'] },
  '/plm/planning/pre-research': { preloadChunks: ['planning-domain-container'], warmApis: [] },
  '/plm/ipd/rd-dashboard': { preloadChunks: ['projects-view'], warmApis: ['ipdRdDashboard'] },
  '/plm/ipd/projects': { preloadChunks: ['projects-view', 'project-detail-page'], warmApis: ['snapshot'] },
  '/plm/ipd/weekly': { preloadChunks: ['projects-view'], warmApis: ['snapshot'] },
  '/plm/ipd/tasks': { preloadChunks: ['ipd-ops'], warmApis: ['ipdTasksList'] },
  '/plm/ipd/risks': { preloadChunks: ['ipd-wave2b-bundle'], warmApis: ['ipdRisksList'] },
  '/plm/ipd/issues': { preloadChunks: ['ipd-ops'], warmApis: ['ipdIssuesList'] },
  '/plm/ipd/tests': { preloadChunks: ['test-mgmt-bundle'], warmApis: ['testPlansList', 'testSuitesList'] },
  '/plm/ipd/reviews': { preloadChunks: ['ipd-wave2b-bundle'], warmApis: ['ipdReviewFlowsList'] },
  '/plm/ipd/plan-changes': { preloadChunks: ['ipd-wave2b-bundle'], warmApis: ['ipdPlanChangeList'] },
  '/plm/ipd/schedule': { preloadChunks: ['ipd-wave2b-bundle'], warmApis: ['ipdScheduleWeeklyLoad'] },
  '/plm/ipd/timesheet': { preloadChunks: ['ipd-ops'], warmApis: ['ipdTimesheetList'] },
  '/plm/plm/parts': { preloadChunks: ['plm-view', 'plm-bom-tree'], warmApis: ['plmParts'] },
  '/plm/plm/bom': { preloadChunks: ['plm-view', 'plm-bom-tree'], warmApis: ['plmOverview', 'plmBom'] },
  '/plm/plm/docs': { preloadChunks: ['plm-view', 'plm-cad-vault'], warmApis: ['plmVaultFiles'] },
  '/plm/plm/changes': { preloadChunks: ['plm-view', 'plm-ecn-board'], warmApis: ['plmEcns', 'plmEcrs'] },
  '/plm/eng/prototypes': { preloadChunks: ['engineering-ext-bundle', 'doc-rma-pilot'], warmApis: ['pilotBatchList', 'pilotYieldTrendGet'] },
  '/plm/eng/certs': { preloadChunks: ['engineering-ext-bundle', 'plm-quality-compliance-view'], warmApis: ['plmCerts'] },
  '/plm/eng/reuse': { preloadChunks: ['engineering-ext-bundle', 'cbb-shelf-view'], warmApis: ['cbbShelf'] },
  '/plm/ipd/requirements': { preloadChunks: ['ipd-wave2b-bundle'], warmApis: ['ipdRequirementsList'] },
  '/plm/workbox': { preloadChunks: ['workbox'], warmApis: ['workboxSummary', 'workboxDelegationsList'] },
  '/plm/settings/mcp': { preloadChunks: ['mcp-settings-view'], warmApis: ['mcpKeysList'] },
  '/plm/overview': { preloadChunks: ['overview-view'], warmApis: [] },
  '/plm/admin': { preloadChunks: ['access-control-panel'], warmApis: [] },
};

const NAV_SUFFIX: Record<string, string> = {
  'biz-overview': 'biz/overview', 'biz-products': 'biz/products', 'biz-growth': 'biz/growth',
  insights: 'plan/insights', 'plan-portfolio': 'plan/portfolio', 'plan-roadmap': 'plan/roadmap',
  'plan-pre-research': 'planning/pre-research', 'plan-business-case': 'plan/business-case', requirements: 'ipd/requirements',
  'rd-dashboard': 'ipd/rd-dashboard', projects: 'ipd/projects', weekly: 'ipd/weekly', tasks: 'ipd/tasks', risks: 'ipd/risks', issues: 'ipd/issues',
  tests: 'ipd/tests', reviews: 'ipd/reviews', 'plan-changes': 'ipd/plan-changes', schedule: 'ipd/schedule', timesheet: 'ipd/timesheet',
  'plm:parts': 'plm/parts', 'plm:bom': 'plm/bom', 'plm:cad': 'plm/docs', 'plm:ecn': 'plm/changes',
  'eng-prototypes': 'eng/prototypes', 'eng-certs': 'eng/certs', 'eng-reuse': 'eng/reuse',
  workbox: 'workbox', admin: 'admin', overview: 'overview', mcp: 'settings/mcp',
};

export function resolveNavItemPath(item: NavItem): string | undefined {
  const s = NAV_SUFFIX[item.id] ?? (item.plmTab ? `plm/${item.plmTab}` : undefined);
  return s ? `/plm/${s}` : undefined;
}

export type PrefetchIntent = 'hover' | 'idle';

export interface PrefetchOptions {
  intent?: PrefetchIntent;
}

export const IDLE_WARM_API_ROUTES = new Set([
  '/plm/plan/insights',
  '/plm/ipd/projects',
  '/plm/ipd/tasks',
]);

let activePrefetchHandler: ((path: string, options?: PrefetchOptions) => Promise<void>) | null = null;

export async function prefetchPage(path: string, options?: PrefetchOptions): Promise<void> {
  if (!activePrefetchHandler) return;
  await activePrefetchHandler(path, options).catch(() => undefined);
}

export async function prefetchSidebarItem(
  item: NavItem,
  ctx: {
    viewer?: RdViewer; userId?: string | null; roles?: readonly string[];
    canViewFinancials?: boolean; client: APIClientLike | null; preload: (path: string) => Promise<unknown>;
  },
): Promise<void> {
  const path = resolveNavItemPath(item);
  if (!path) return;
  const { view, planning } = routeData(item.navKey);
  const fin = ctx.canViewFinancials ?? hasFinancialViewRole(ctx.viewer?.roles ?? ctx.roles ?? []);
  await Promise.all([
    ctx.preload(path).catch(() => undefined),
    ctx.client && view && refreshSnapshot(ctx.viewer, ctx.client, false, view).catch(() => undefined),
    ctx.client && planning && refreshPlanning(ctx.viewer, ctx.client).catch(() => undefined),
    ctx.client && (ctx.viewer
      ? prefetchRouteData(path, ctx.viewer, ctx.client, fin).catch(() => undefined)
      : prefetchSwrRoute(path, { userId: ctx.userId, roles: ctx.roles }, ctx.client, { canViewFinancials: fin }).catch(() => undefined)),
  ]);
}

export function createPrefetch(source: NonNullable<RdShellRegistry['viewerV1']>,
  client: APIClientLike | null, preload: (path: string) => Promise<unknown>) {
  const handler = async (path: string, options?: PrefetchOptions) => {
    const viewer = source.getSnapshot();
    const pathname = path.split(/[?#]/, 1)[0].replace(/\/$/, '');
    if (!confirmedViewer(viewer) || !viewer.permissions.includes(pathname)) return;
    if (options?.intent === 'idle' && !IDLE_WARM_API_ROUTES.has(pathname)) {
      await preload(path);
      return;
    }
    const { view, planning } = routeData(readInitialRoute(undefined, { pathname, hash: '' }).nav);
    await Promise.all([
      preload(path),
      client && view && refreshSnapshot(viewer, client, false, view),
      client && planning && refreshPlanning(viewer, client),
      client && prefetchRouteData(pathname, viewer, client, hasFinancialViewRole(viewer.roles)),
    ]);
  };
  activePrefetchHandler = handler;
  return handler;
}
