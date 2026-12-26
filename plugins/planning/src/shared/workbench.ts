import organization from './default-organization.json';
import type { WorkbenchDomain, WorkbenchRegistration as Registration } from '../../../workbench-shell/src/shared/registration';
import type { WorkbenchRegistry } from '../../../workbench-shell/src/shared/registry';

export const planningPath = '/plan';
export const planningApproverRoles = ['root', 'planning_admin', 'planning_approver'];
export const planningRoles = ['planning_reader', 'planning_editor', ...planningApproverRoles];
export const planningMenus = [
  { key: 'overview', label: '年度计划', path: planningPath, icon: 'calendar' },
  { key: 'targets', label: '三年规划', path: planningPath + '/targets', icon: 'milestone' },
  { key: 'architecture', label: '细腰架构', path: planningPath + '/products/architecture', icon: 'network' },
  { key: 'catalog', label: '产品树', path: planningPath + '/products/catalog', icon: 'folder-tree' },
  { key: 'tech', label: '技术树', path: planningPath + '/tech-tree', icon: 'flask' },
  { key: 'markets', label: '市场总览', path: planningPath + '/markets', icon: 'globe' },
  { key: 'budget', label: '预算编制', path: planningPath + '/budget', icon: 'calculator' },
] as const satisfies WorkbenchDomain['menus'];

const redirects: Record<string, string> = { ...organization.redirects, '/planning': '' };
export const legacyPaths = Array.from(new Set(['/planning', ...Object.keys(organization.redirects)]));

const escapedPlanningPath = planningPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const companyAnnualPattern = new RegExp(`^${escapedPlanningPath}/annual/company(?=/|$)`, 'i');
const productsRootPattern = new RegExp(`^${escapedPlanningPath}/products/?$`);
const productsTreePattern = new RegExp(`^${escapedPlanningPath}/products/tree(?=/|$)`);
const productsCbbPattern = new RegExp(`^${escapedPlanningPath}/products/cbb(?=/|$)`);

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
} satisfies WorkbenchDomain;

export const planningRegistration = (adapters: Pick<Registration, 'searchAdapter' | 'pendingCountAdapter' | 'prefetch'>) =>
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
    ? planningPath + redirects[alias] + suffix
    : location;
  const params = new URLSearchParams(search);
  const legacyMcpPaths = new Set([
    planningPath + '/settings/mcp-credentials',
    annualPath + '/mcp-credentials',
    annualPath + '/mcp-guide',
  ]);
  if (legacyMcpPaths.has(canonical) ||
    (params.get('credentials') === '1' && (canonical === planningPath || canonical.startsWith(planningPath + '/')))) {
    params.delete('credentials');
    return planningPath + (params.size ? '?' + params : '') + hash;
  }
  if (canonical === annualPath + '/materials' || canonical === annualPath + '/my' || canonical === annualPath + '/target-comparison') {
    params.set('tab', canonical.endsWith('target-comparison') ? 'comparison' : canonical.slice(annualPath.length + 1));
    return planningPath + '?' + params + hash;
  }
  const current = ((alias && redirects[alias] === '/annual' && !suffix) || canonical === planningPath + '/overview' ? planningPath : canonical)
    .replace(companyAnnualPattern, annualPath + '/CO')
    .replace(productsRootPattern, planningPath + '/products/architecture')
    .replace(productsTreePattern, planningPath + '/products/catalog')
    .replace(productsCbbPattern, planningPath + '/products/catalog/cbb');
  return current + search + hash;
}
