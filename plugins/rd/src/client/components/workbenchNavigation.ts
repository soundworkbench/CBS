import type { GtmSubTab } from '../../shared/gtm';
import type { WorkbenchCapabilities } from '../../shared/access-control';
import { RD_SHELL_DOMAIN, rdSettingsNavigation } from '../../shared/shell-domain';
import type { PlmTabKey } from '../plm/usePlmWorkspaceState';
import type { InsightsSubTab } from './insightNavigation';

export type NavKey =
  | 'biz-overview'
  | 'biz-products'
  | 'biz-growth'
  | 'plan-roadmap'
  | 'plan-business-case'
  | 'plan-portfolio'
  | 'eng-prototypes'
  | 'eng-certs'
  | 'eng-reuse'
  | 'workbox'
  | 'insights'
  | 'projects'
  | 'flow'
  | 'tasks'
  | 'requirements'
  | 'risks'
  | 'issues'
  | 'timesheet'
  | 'schedule'
  | 'reviews'
  | 'waist'
  | 'ptree'
  | 'ttree'
  | 'cbb'
  | 'gtm'
  | 'access'
  | 'plm'
  | 'overview'
  | 'sunset'
  | 'escalation'
  | 'settings-mcp';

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
  defaultCollapsed: 'defaultCollapsed' in menu ? menu.defaultCollapsed : undefined,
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
  return rdSettingsNavigation({ canManageAccess, canViewBlueprint, canManageGovernance, roles }).settings.map(({ key, label, path }) => {
    const rawKey: string = key;
    const navKey: NavKey = rawKey === 'mcp' ? 'settings-mcp' : (key as NavKey);
    return {
      id: key, navKey, label, path,
    };
  });
}
