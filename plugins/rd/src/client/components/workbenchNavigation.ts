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
  | 'issues'
  | 'timesheet'
  | 'waist'
  | 'ptree'
  | 'ttree'
  | 'cbb'
  | 'gtm'
  | 'access'
  | 'plm'
  | 'overview';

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
  insights: entries(RD_MENU_LABELS.insights).map(([tab, label]) => ({
    id: tab === 'issues' ? 'insights' : `insights:${tab}`,
    navKey: 'insights', insightsSubTab: tab, label,
  })),
  ipd: entries(RD_MENU_LABELS.ipd).map(([id, label]) => ({ id, navKey: id, label })),
  gtm: entries(RD_MENU_LABELS.gtm).map(([id, label]) => ({ id, navKey: 'gtm', gtmSubTab: id, label })),
  plm: entries(RD_MENU_LABELS.plm).map(([tab, label]) => ({
    id: `plm:${tab}`, navKey: 'plm', plmTab: tab, label,
  })),
};

export const NAV_GROUPS = RD_SHELL_DOMAIN.menus.map((menu) => ({ ...menu, items: items[menu.key] }));

export function governanceItems({
  canManageAccess,
  canViewBlueprint = true,
}: Pick<WorkbenchCapabilities, 'canManageAccess'> & Partial<Pick<WorkbenchCapabilities, 'canViewBlueprint'>>) {
  return rdSettingsNavigation({ canManageAccess, canViewBlueprint }).settings.map(({ key, label, path }) => ({
    id: key, navKey: key, label, path,
  }));
}
