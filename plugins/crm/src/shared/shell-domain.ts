import type { WorkbenchRegistration } from '../../../workbench-shell/src/shared/registration';
import { hasContactData } from '../../../workbench-shell/src/shared/validation-lite';
import { entryRoles } from './roles';

export const blueprintPath = '/blueprint/crm';
export const menus = [
  { key: 'today', label: '今日聚焦', path: '/crm', icon: 'calendar' },
  { key: 'leads', label: '线索', path: '/crm/leads', icon: 'inbox' },
  { key: 'customers', label: '客户', path: '/crm/customers', icon: 'users' },
  { key: 'opportunities', label: '商机', path: '/crm/opportunities', icon: 'target' },
  { key: 'pool', label: '公海', path: '/crm/pool', icon: 'globe' },
].map(item => ({ ...item, group: '营销' }));

const catalog = [...menus, { key: 'blueprint', label: '系统蓝图', path: blueprintPath }];
export const crmRegistration: WorkbenchRegistration = {
  id: 'crm', basePath: '/crm', displayTitle: '销售工作台', shortName: '销售',
  group: 'core-process', layoutMode: 'inset', requiredRoles: entryRoles,
  menus, settings: [], systemBlueprint: { route: blueprintPath, label: '系统蓝图' },
  async searchAdapter(input, signal, context) {
    const query = input.trim().toLowerCase();
    const telemetry = context && 'signal' in context ? context : undefined;
    if (!query || signal?.aborted || telemetry?.signal.aborted || hasContactData(query)) return [];
    return catalog.filter(({ key, label }) =>
      label.includes(query) || key.includes(query) || (key === 'blueprint' && query === '架构'))
      .slice(0, telemetry?.limit ?? catalog.length)
      .map(({ key, label, path }) => ({ id: 'crm:' + key, label, path, detail: '销售工作台' }));
  },
};
