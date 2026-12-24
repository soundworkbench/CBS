import type { WorkbenchRegistry } from '../../../workbench-shell/src/shared/registry.js';
import { workbenchDomainSchema, type WorkbenchRegistration } from '../../../workbench-shell/src/shared/registration.js';

export const HUB_BASE_PATH = '/hub';
export const HUB_BUILD_PATH = '/hub/build';
export const HUB_WEEKLY_PATH = '/hub/weekly';
export const HUB_LEGACY_PATHS = ['/hub-workbench', '/overview'];
export const HUB_READ_ROLES = [
  'root', 'admin', 'hub_viewer', 'planning_admin', 'planning_reader', 'planning_approver',
  'planning_editor', 'ontology_steward', 'rd_line_owner', 'rd_pmo', 'rd_builder',
] as const;

// The shell merges its built-in Hub search and browser adapter results by URL.
export function hubModuleSearchPath(id: string) {
  return `${HUB_BASE_PATH}?${new URLSearchParams({ module: id })}`;
}

type HubMenu = WorkbenchRegistration['menus'][number];

// Domain adapters supply their own layer keys and routes at assembly.
const hubIcons = new Map([
  ['经营总览', 'dashboard'],
  ['建设总览', 'layers'],
  ['核心护城河', 'shield'],
  ['治理台账', 'clipboard-check'],
  ['主流程', 'git-branch'],
  ['能力中台', 'blocks'],
  ['底座', 'database'],
]);

function sidebarMenu({ group, children, ...item }: HubMenu): HubMenu {
  const menu = { ...item, icon: hubIcons.get(item.label) ?? item.icon };
  if (!children?.length) return menu;

  const links = children.map(({ icon, ...link }: HubMenu) => link);
  if (menu.path === HUB_BASE_PATH || menu.path === HUB_BUILD_PATH) {
    // The shell requires distinct paths. Keep the canonical URL on the clickable link.
    const view = { key: menu.path === HUB_BASE_PATH ? 'hub-overview' : 'hub-build', label: menu.label, path: menu.path };
    return { ...menu, path: menu.path + '#menu', children: [view, ...links] };
  }
  return { ...menu, children: links };
}

export const hubWorkbenchRegistration = workbenchDomainSchema.parse({
  id: 'hub', layoutMode: 'inset', displayTitle: '经营工作台', shortName: '经营',
  group: 'strategy', basePath: HUB_BASE_PATH, legacyPaths: HUB_LEGACY_PATHS, requiredRoles: [...HUB_READ_ROLES],
  menus: [
    { key: 'overview', label: '经营总览', path: HUB_BASE_PATH },
    { key: 'build', label: '建设总览', path: HUB_BUILD_PATH },
  ].map(sidebarMenu),
});

// When the old shell initializes first its strict schema rejects these two
// extensions before publishing. Conflicts and all other errors must propagate.
export function registerHub(registry: WorkbenchRegistry, registration: WorkbenchRegistration = hubWorkbenchRegistration) {
  if (!registry.supportsPrefetch && registration.prefetch) {
    const { prefetch, ...legacy } = registration;
    registration = legacy;
  }
  try {
    return registry.register({ ...registration, menus: registration.menus.map(sidebarMenu) });
  } catch (error) {
    const issues = (error as { issues?: { code: string; path: unknown[]; keys?: string[] }[] })?.issues;
    if (!Array.isArray(issues) || !issues.length || !issues.every(issue =>
      issue.code === 'unrecognized_keys' && issue.keys?.length === 1 &&
      (issue.path.length === 0 && issue.keys[0] === 'settings' ||
       issue.path.length === 2 && issue.path[0] === 'menus' && issue.keys[0] === 'children')
    )) throw error;
    const { settings, menus, ...domain } = registration;
    return registry.register({ ...domain, menus: menus.filter(menu => !menu.key.startsWith('layer-'))
      .map(({ children, ...menu }) => sidebarMenu(menu)) });
  }
}
