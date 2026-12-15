import type { GtmSubTab } from '../../shared/gtm';
import type { WorkbenchCapabilities } from '../../shared/access-control';
import { RD_MENU_LABELS, RD_SHELL_DOMAIN, rdSettingsNavigation } from '../../shared/shell-domain';
import type { PlmTabKey } from '../plm/usePlmWorkspaceState';
import type { InsightsSubTab } from './insightNavigation';

export type NavKey =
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
  | 'escalation';

export interface NavItem {
  id: string;
  navKey: NavKey;
  plmTab?: PlmTabKey;
  gtmSubTab?: GtmSubTab;
  insightsSubTab?: InsightsSubTab;
  label: string;
}

export type NavGroupKey = keyof typeof RD_MENU_LABELS;

function entries<T extends Record<string, string>>(labels: T) {
  return Object.entries(labels) as [keyof T & string, string][];
}

const items: Record<NavGroupKey, NavItem[]> = {
  insights: [],
  ipd: entries(RD_MENU_LABELS.ipd).map(([id, label]) => ({ id, navKey: id, label })),
  gtm: entries(RD_MENU_LABELS.gtm).map(([id, label]) => ({ id, navKey: 'gtm', gtmSubTab: id, label })),
  plm: entries(RD_MENU_LABELS.plm).map(([tab, label]) => ({
    id: `plm:${tab}`, navKey: 'plm', plmTab: tab, label,
  })),
};

export const NAV_GROUPS = RD_SHELL_DOMAIN.menus.map((menu) => ({
  ...menu,
  defaultCollapsed: 'defaultCollapsed' in menu ? menu.defaultCollapsed : undefined,
  items: items[menu.key],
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
  return rdSettingsNavigation({ canManageAccess, canViewBlueprint, canManageGovernance, roles }).settings.map(({ key, label, path }) => ({
    id: key, navKey: key, label, path,
  }));
}
