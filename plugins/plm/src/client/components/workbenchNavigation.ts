import type { GtmSubTab } from '../../shared/gtm';
import type { WorkbenchCapabilities } from '../../shared/access-control';
import { RD_SHELL_DOMAIN, rdSettingsNavigation } from '../../shared/shell-domain';
import type { PlmTabKey } from '../plm/usePlmWorkspaceState';
import type { InsightsSubTab } from './insightNavigation';

export const ADMIN_TABS = {
  access: '成员权限',
  config: '配置中心',
  audit: '审计日志',
  sunset: '同步退场',
  escalation: '催办规则',
} as const;

export type AdminTab = keyof typeof ADMIN_TABS;

export function isAdminTab(key?: string): key is AdminTab {
  return !!key && Object.hasOwn(ADMIN_TABS, key);
}

export type NavKey =
  | 'biz-overview'
  | 'biz-products'
  | 'biz-growth'
  | 'plan-roadmap'
  | 'plan-business-case'
  | 'plan-portfolio'
  | 'plan-pre-research'
  | 'eng-prototypes'
  | 'eng-certs'
  | 'eng-reuse'
  | 'workbox'
  | 'insights'
  | 'rd-dashboard'
  | 'projects'
  | 'weekly'
  | 'flow'
  | 'tasks'
  | 'requirements'
  | 'risks'
  | 'issues'
  | 'tests'
  | 'timesheet'
  | 'schedule'
  | 'reviews'
  | 'plan-changes'
  | 'waist'
  | 'ptree'
  | 'ttree'
  | 'cbb'
  | 'gtm'
  | 'admin'
  | AdminTab
  | 'plm'
  | 'overview'
  | 'mcp';

export interface NavItem {
  id: string;
  navKey: NavKey;
  plmTab?: PlmTabKey;
  gtmSubTab?: GtmSubTab;
  insightsSubTab?: InsightsSubTab;
  label: string;
}

export type NavGroupKey = (typeof RD_SHELL_DOMAIN.menus)[number]['key'];

function toNavItem(child: { readonly key: string; readonly label: string }): NavItem {
  if (child.key.startsWith('plm-')) {
    const tab = child.key.slice(4) as PlmTabKey;
    return { id: `plm:${tab}`, navKey: 'plm', plmTab: tab, label: child.label };
  }
  return { id: child.key, navKey: child.key as NavKey, label: child.label };
}

export const NAV_GROUPS = RD_SHELL_DOMAIN.menus.map((menu) => ({
  ...menu,
  items: menu.children.map(toNavItem),
}));

export function governanceItems({
  canManageAccess,
  canViewBlueprint = true,
  canManageGovernance = false,
  roles,
}: Pick<WorkbenchCapabilities, 'canManageAccess'> &
  Partial<Pick<WorkbenchCapabilities, 'canViewBlueprint'>> & {
    canManageGovernance?: boolean;
    roles?: readonly string[];
  }) {
  const settings = rdSettingsNavigation({ canManageAccess, canManageGovernance, roles }).settings;
  // Only the standalone sidebar needs the local blueprint page.
  const overview = { id: 'overview', navKey: 'overview', label: '系统蓝图', path: '/plm/overview' } as const;
  return [...(canViewBlueprint ? [overview] : []), ...settings.map(({ key, label, path }) => ({
    id: key, navKey: key, label, path,
  }))];
}
