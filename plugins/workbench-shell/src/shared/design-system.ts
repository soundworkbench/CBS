import type { WorkbenchDomain } from './registration';

export const DESIGN_VIEWER = 'design_system_viewer';
export const DESIGN_VIEWER_TITLE = '设计系统只读';
export const DESIGN_PATH = '/platform/design-system';
const legacyPath = '/platform/components';

export function isDesignViewer(roles?: readonly string[]) {
  return roles?.includes(DESIGN_VIEWER) === true;
}

export function isDesignPage(location: string) {
  const path = location.split(/[?#]/, 1)[0];
  return path === DESIGN_PATH || path === legacyPath;
}

// Give the shell a page as its root. The broader platform registration carries
// business adapters, dynamic menu counts and settings that must never be inherited.
export function designDomains(domains: readonly WorkbenchDomain[]): WorkbenchDomain[] {
  const platform = domains.find(domain => domain.id === 'platform' &&
    (domain.basePath === '/platform' || domain.basePath === DESIGN_PATH));
  if (!platform) return [];
  return [{
    id: 'platform', group: 'enabling', layoutMode: 'inset', shortName: '设计系统',
    basePath: DESIGN_PATH, legacyPaths: [legacyPath], requiredRoles: [DESIGN_VIEWER],
    menus: [{ key: 'design-system', label: '设计系统', path: DESIGN_PATH }],
  }];
}
