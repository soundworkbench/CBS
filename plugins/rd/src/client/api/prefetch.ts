import type { APIClientLike } from '@nocobase/client';
import { hasFinancialViewRole } from '../../shared/access-control';
import type { RdShellRegistry, RdViewer } from '../../shared/shell-domain';
import { confirmedViewer } from '../viewer';
import type { NavItem } from '../components/workbenchNavigation';
import { readInitialRoute } from '../components/useWorkbenchRouter';
import { refreshPlanning, refreshSnapshot, routeData } from './overviewCache';
import { prefetchPage, prefetchSwrRoute } from './routeCache';

const NAV_SUFFIX: Record<string, string> = {
  'biz-overview': 'biz/overview', 'biz-products': 'biz/products', 'biz-growth': 'biz/growth',
  insights: 'insights', 'plan-roadmap': 'plan/roadmap', requirements: 'ipd/requirements',
  'plan-business-case': 'plan/business-case', 'plan-portfolio': 'plan/portfolio',
  projects: 'ipd/projects', tasks: 'ipd/tasks', risks: 'ipd/risks', issues: 'ipd/issues',
  reviews: 'ipd/reviews', schedule: 'ipd/schedule', timesheet: 'ipd/timesheet',
  'plm:parts': 'plm/parts', 'plm:bom': 'plm/bom', 'plm:cad': 'plm/cad', 'plm:ecn': 'plm/ecn',
  'eng-prototypes': 'eng/prototypes', 'eng-certs': 'eng/certs', 'eng-reuse': 'eng/reuse',
  access: 'access', overview: 'overview', sunset: 'sunset', escalation: 'escalation',
  'settings-mcp': 'settings/mcp', mcp: 'settings/mcp',
};

export function resolveNavItemPath(item: NavItem): string | undefined {
  const s = NAV_SUFFIX[item.id] ?? (item.plmTab ? `plm/${item.plmTab}` : undefined);
  return s ? `/rd/${s}` : undefined;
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
      ? prefetchPage(path, ctx.viewer, ctx.client, fin).catch(() => undefined)
      : prefetchSwrRoute(path, { userId: ctx.userId, roles: ctx.roles }, ctx.client, { canViewFinancials: fin }).catch(() => undefined)),
  ]);
}

export function createPrefetch(source: NonNullable<RdShellRegistry['viewerV1']>,
  client: APIClientLike | null, preload: (path: string) => Promise<unknown>) {
  return async (path: string) => {
    const viewer = source.getSnapshot();
    const pathname = path.split(/[?#]/, 1)[0].replace(/\/$/, '');
    if (!confirmedViewer(viewer) || !viewer.permissions.includes(pathname)) return;
    const { view, planning } = routeData(readInitialRoute(undefined, { pathname, hash: '' }).nav);
    await Promise.all([
      preload(pathname),
      client && view && refreshSnapshot(viewer, client, false, view),
      client && planning && refreshPlanning(viewer, client),
      client && prefetchPage(pathname, viewer, client, hasFinancialViewRole(viewer.roles)),
    ]);
  };
}
