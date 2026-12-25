import type { WorkbenchDomain } from './registration';

export const DESIGN_SYSTEM_VIEWER = 'design_system_viewer';
export const DESIGN_SYSTEM_PATH = '/platform/design-system';
const componentsPath = '/platform/components';

export function isDesignSystemViewer(roles?: readonly string[]) {
  return roles?.includes(DESIGN_SYSTEM_VIEWER) === true;
}

export function isDesignSystemPath(location: string) {
  const path = location.split(/[?#]/, 1)[0];
  return path === DESIGN_SYSTEM_PATH || path === componentsPath;
}

// The shell publishes basePath as a permission and uses it as the switcher target.
// Project only the gallery link, without inheriting adapters, badges or child links.
export function designSystemDomains(domains: readonly WorkbenchDomain[]): WorkbenchDomain[] {
  const platform = domains.find(domain => domain.id === 'platform');
  const menu = platform?.menus.find(item => item.path === DESIGN_SYSTEM_PATH);
  if (!platform || !menu || [platform, menu].some(entry =>
    entry.requiredRoles?.length && !entry.requiredRoles.includes(DESIGN_SYSTEM_VIEWER))) return [];
  const { key, label, icon } = menu;
  return [{
    id: platform.id, group: platform.group, layoutMode: platform.layoutMode,
    shortName: label, displayTitle: label, basePath: DESIGN_SYSTEM_PATH, legacyPaths: [componentsPath],
    menus: [{ key, label, icon, path: DESIGN_SYSTEM_PATH }],
  }];
}
