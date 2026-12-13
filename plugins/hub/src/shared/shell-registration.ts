import type { WorkbenchRegistry } from '../../../workbench-shell/src/shared/registry.js';
import { workbenchDomainSchema, type WorkbenchRegistration } from '../../../workbench-shell/src/shared/registration.js';

export const HUB_BASE_PATH = '/hub';
export const HUB_BUILD_PATH = '/hub/build';
export const HUB_LEGACY_PATHS = ['/hub-workbench', '/overview'];

// The shell merges its built-in Hub search and browser adapter results by URL.
export function hubModuleSearchPath(id: string) {
  return `${HUB_BASE_PATH}?${new URLSearchParams({ module: id })}`;
}

export const hubWorkbenchRegistration = workbenchDomainSchema.parse({
  id: 'hub', layoutMode: 'inset', displayTitle: '经营工作台', shortName: '经营',
  group: 'strategy', basePath: HUB_BASE_PATH, legacyPaths: HUB_LEGACY_PATHS, requiredRoles: [],
  menus: [
    { key: 'overview', label: '经营总览', path: HUB_BASE_PATH },
    { key: 'build', label: '建设总览', path: HUB_BUILD_PATH },
  ],
});

// When the old shell initializes first its strict schema rejects these two
// extensions before publishing. Conflicts and all other errors must propagate.
export function registerHub(registry: WorkbenchRegistry, registration: WorkbenchRegistration = hubWorkbenchRegistration) {
  if (!registry.supportsPrefetch && registration.prefetch) {
    const { prefetch, ...legacy } = registration;
    registration = legacy;
  }
  try {
    return registry.register(registration);
  } catch (error) {
    const issues = (error as { issues?: { code: string; path: unknown[]; keys?: string[] }[] })?.issues;
    if (!Array.isArray(issues) || !issues.length || !issues.every(issue =>
      issue.code === 'unrecognized_keys' && issue.keys?.length === 1 &&
      (issue.path.length === 0 && issue.keys[0] === 'settings' ||
       issue.path.length === 2 && issue.path[0] === 'menus' && issue.keys[0] === 'children')
    )) throw error;
    const { settings, menus, ...domain } = registration;
    return registry.register({ ...domain, menus: menus.filter(menu => !menu.key.startsWith('layer-'))
      .map(({ children, ...menu }) => menu) });
  }
}
