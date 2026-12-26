import { inChinese } from './catalog';
import type { WorkbenchDomain } from './registration';

export const DESIGN_SYSTEM_VIEWER = 'design_system_viewer';
// Prefer the dedicated grant when binding a studio session, regardless of DB order.
const designRoles = [DESIGN_SYSTEM_VIEWER, 'admin', 'root'];
export const DESIGN_SYSTEM_DOMAIN_ID = 'design';
export const DESIGN_SYSTEM_PATH = '/design';
export const DESIGN_SYSTEM_LEGACY_PATHS = ['/platform/design-system', '/platform/components'] as const;

export function createDesignSystemDomain(chinese = inChinese): WorkbenchDomain {
  return {
    id: DESIGN_SYSTEM_DOMAIN_ID,
    requiredRoles: [...designRoles],
    group: 'enabling',
    layoutMode: 'inset',
    shortName: chinese ? '设计' : 'Design',
    displayTitle: chinese ? '设计工作台' : 'Design Workbench',
    basePath: DESIGN_SYSTEM_PATH,
    legacyPaths: [...DESIGN_SYSTEM_LEGACY_PATHS],
    menus: [
      { key: 'studio', label: chinese ? '设计工坊' : 'Design Studio', path: `${DESIGN_SYSTEM_PATH}?page=studio`, icon: 'layers' },
      { key: 'foundation', label: chinese ? '基础控件' : 'Foundation', path: `${DESIGN_SYSTEM_PATH}?page=foundation`, icon: 'blocks' },
      { key: 'collection', label: chinese ? '数据视图' : 'Collection', path: `${DESIGN_SYSTEM_PATH}?page=collection`, icon: 'grid' },
      { key: 'record', label: chinese ? '页面样板' : 'Page Templates', path: `${DESIGN_SYSTEM_PATH}?page=record`, icon: 'file' },
      { key: 'feed', label: chinese ? '信息流' : 'Feed', path: `${DESIGN_SYSTEM_PATH}?page=feed`, icon: 'newspaper' },
      { key: 'metrics', label: chinese ? '指标与对比' : 'Metrics', path: `${DESIGN_SYSTEM_PATH}?page=metrics`, icon: 'bar-chart' },
      { key: 'standards', label: chinese ? '规范与能力' : 'Standards', path: `${DESIGN_SYSTEM_PATH}?page=standards`, icon: 'book' },
    ],
  };
}

export function designAccessRole(roles: readonly string[]) {
  return designRoles.find(role => roles.includes(role));
}

export function isDesignOnlyViewer(roles?: readonly string[]) {
  return roles?.includes(DESIGN_SYSTEM_VIEWER) === true &&
    roles.every(role => role === DESIGN_SYSTEM_VIEWER || /^(guest|anonymous|__union__)$/i.test(role));
}

export function isDesignSystemPath(location: string) {
  const path = location.split(/[?#]/, 1)[0]?.replace(/\/+$/, '') || '/';
  return path === DESIGN_SYSTEM_PATH ||
    path.startsWith(DESIGN_SYSTEM_PATH + '/') ||
    DESIGN_SYSTEM_LEGACY_PATHS.some(legacy => path === legacy);
}

// The shell publishes basePath as a permission and uses it as the switcher target.
// Project only the standalone design workbench, without inheriting platform, business domains, adapters, badges or child links.
export function designSystemDomains(domains: readonly WorkbenchDomain[]): WorkbenchDomain[] {
  const design = domains.find(domain => domain.id === DESIGN_SYSTEM_DOMAIN_ID);
  if (!design || (design.requiredRoles?.length && !design.requiredRoles.includes(DESIGN_SYSTEM_VIEWER))) return [];
  const menus = design.menus
    .filter(item =>
      (!item.requiredRoles?.length || item.requiredRoles.includes(DESIGN_SYSTEM_VIEWER)) &&
      isDesignSystemPath(item.path))
    .map(({ key, label, icon, path }) => ({
      key,
      label,
      path,
      ...(icon ? { icon } : {}),
    }));
  return [{
    id: design.id,
    requiredRoles: [...designRoles],
    group: design.group,
    ...(design.layoutMode ? { layoutMode: design.layoutMode } : {}),
    shortName: design.shortName,
    ...(design.displayTitle ? { displayTitle: design.displayTitle } : {}),
    basePath: DESIGN_SYSTEM_PATH,
    legacyPaths: [...DESIGN_SYSTEM_LEGACY_PATHS],
    menus,
  }];
}
