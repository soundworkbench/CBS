import organization from './default-organization.json';
import type { WorkbenchDomain, WorkbenchRegistration as Registration } from './shell/registration';
import type { WorkbenchRegistry } from './shell/registry';

export const planningPath = '/planning';
export const planningApproverRoles = ['root', 'planning_admin', 'planning_approver'];
export const planningRoles = ['planning_reader', 'planning_editor', ...planningApproverRoles];
export const mcpSettingsPath = planningPath + '/settings/mcp-credentials';
// The registry requires unique paths and the sidebar matches parents first.
// Directory URLs normalize to their first child's canonical URL in planningDestination.
export const planningMenus = [
  { key: 'overview', label: '年度计划', path: planningPath + '/', icon: 'calendar', children: [
    { key: 'annual-overview', label: '年度总览', path: planningPath },
    { key: 'annual-my', label: '我的', path: planningPath + '?tab=my' },
    { key: 'annual-comparison', label: '目标对照', path: planningPath + '?tab=comparison' },
    { key: 'annual-materials', label: '支撑资料', path: planningPath + '?tab=materials' },
  ] },
  { key: 'targets', label: '三年规划', path: planningPath + '/targets/', icon: 'milestone', children: [
    { key: 'targets-overview', label: '三年总览', path: planningPath + '/targets' },
    { key: 'growth', label: '增量路径', path: planningPath + '/growth' },
  ] },
  { key: 'architecture', label: '细腰架构', path: planningPath + '/products/architecture', icon: 'network' },
  { key: 'catalog', label: '产品树与 CBB', path: planningPath + '/products/catalog/', icon: 'folder-tree', children: [
    { key: 'product-tree', label: '产品树', path: planningPath + '/products/catalog' },
    { key: 'cbb', label: 'CBB 货架', path: planningPath + '/products/catalog/cbb' },
  ] },
  { key: 'tech', label: '技术树', path: planningPath + '/tech-tree', icon: 'flask' },
  { key: 'markets', label: '市场总览', path: planningPath + '/markets', icon: 'globe' },
  { key: 'budget', label: '预算编制', path: planningPath + '/budget', icon: 'calculator' },
] as const satisfies WorkbenchDomain['menus'];

const redirects: Record<string, string> = organization.redirects;
export const legacyPaths = Object.keys(redirects);

export const annualPath = planningPath + '/annual';
export const annualLink = (line: string, section?: string) =>
  annualPath + '/' + encodeURIComponent(line) + (section ? '#' + section.replace(/^〇/, '0') : '');

export function annualSection(path: string, params: URLSearchParams, hash: string) {
  const steps: Record<string, string> = { foundation: '3.2', markets: '3.4', paths: '3.3', requirements: '3.11', draft: '7' };
  return hash.match(/^#(?:chapter-)?((?:〇|\d{1,3})(?:\.\d{1,3})?)$/)?.[1] ??
    params.get('section') ?? params.get('sec') ?? path.split('/')[4] ?? steps[params.get('step') ?? ''] ?? '';
}

export const planningDomain = {
  id: 'planning', shortName: '规划', group: 'strategy', basePath: planningPath,
  layoutMode: 'inset', displayTitle: organization.brandName,
  legacyPaths, menus: planningMenus, requiredRoles: planningRoles,
  settings: [{ key: 'mcp-credentials', label: 'MCP 凭证管理', path: mcpSettingsPath,
    scope: 'workbench', requiredRoles: planningRoles }],
} satisfies WorkbenchDomain;

export const planningRegistration = (adapters: Pick<Registration, 'searchAdapter' | 'pendingCountAdapter'>) =>
  ({ ...planningDomain, ...adapters } satisfies Registration);

export function registerPlanning(registry: WorkbenchRegistry, registration: Registration) {
  try {
    return registry.register(registration);
  } catch (error) {
    // Older singleton registries report every rejected object separately. Only remove
    // optional presentation fields at the exact levels reported by the host.
    if (!error || typeof error !== 'object' || !('issues' in error) ||
      !Array.isArray(error.issues) || !error.issues.length) throw error;
    const legacy: Registration = { ...registration, menus: registration.menus.map((item) =>
      item.children ? { ...item, children: item.children.map((child) => ({ ...child })) } : { ...item }) };
    for (const issue of error.issues) {
      if (issue?.code !== 'unrecognized_keys' || !Array.isArray(issue.path) ||
        !Array.isArray(issue.keys) || !issue.keys.length) throw error;
      const [menus, index, children, child] = issue.path;
      const item = menus === 'menus' && Number.isInteger(index) ? legacy.menus[index] : undefined;
      const link = children === 'children' && Number.isInteger(child) ? item?.children?.[child] : undefined;
      for (const key of issue.keys) {
        if (!issue.path.length && ['settings', 'layoutMode', 'displayTitle'].includes(key)) {
          Reflect.deleteProperty(legacy, key);
        } else if (item && issue.path.length === 2 && ['icon', 'group', 'children', 'alert', 'badge'].includes(key)) {
          Reflect.deleteProperty(item, key);
        } else if (link && issue.path.length === 4 && ['alert', 'badge'].includes(key)) {
          Reflect.deleteProperty(link, key);
        } else throw error;
      }
    }
    return registry.register(legacy);
  }
}

export function planningDestination(pathname: string, search = '', hash = ''): string {
  const location = pathname.replace(/\/$/, '') || '/';
  const alias = legacyPaths.find((path) => location === path || location.startsWith(path + '/'));
  const suffix = alias ? location.slice(alias.length) : '';
  const canonical = alias
    ? planningPath + redirects[alias as keyof typeof redirects] + suffix
    : location;
  const params = new URLSearchParams(search);
  if (canonical === annualPath + '/mcp-credentials' || canonical === annualPath + '/mcp-guide' ||
    (params.get('credentials') === '1' && (canonical === planningPath || canonical.startsWith(planningPath + '/')))) {
    params.delete('credentials');
    return mcpSettingsPath + (params.size ? '?' + params : '') + hash;
  }
  if (canonical === annualPath + '/materials' || canonical === annualPath + '/my' || canonical === annualPath + '/target-comparison') {
    params.set('tab', canonical.endsWith('target-comparison') ? 'comparison' : canonical.slice(annualPath.length + 1));
    return planningPath + '?' + params + hash;
  }
  const current = ((alias && redirects[alias] === '/annual' && !suffix) || location === '/planning/overview' ? planningPath : canonical)
    .replace(/^\/planning\/annual\/company(?=\/|$)/i, annualPath + '/CO')
    .replace(/^\/planning\/products\/?$/, '/planning/products/architecture')
    .replace(/^\/planning\/products\/tree(?=\/|$)/, '/planning/products/catalog')
    .replace(/^\/planning\/products\/cbb(?=\/|$)/, '/planning/products/catalog/cbb');
  return current + search + hash;
}
