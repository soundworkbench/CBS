import { hasContactData, type WorkbenchRegistration } from '../../../workbench-shell/src/shared/registration';
import { CRM_ROLES } from './roles';

export const CRM_BLUEPRINT_PATH = '/blueprint/crm';
export const CRM_BLUEPRINT_ALIAS = '/crm/blueprint';
export const CRM_PAGES = [
  { key: 'today', path: '/crm', label: '今日聚焦', description: '汇总今日跟进、提醒与待办。' },
  { key: 'leads', path: '/crm/leads', label: '线索', description: '从线索采集、查重到分派和转化。' },
  { key: 'accounts', path: '/crm/accounts', label: '客户', description: '查看客户档案、联系人与协作记录。' },
  { key: 'deals', path: '/crm/deals', label: '商机', description: '跟踪商机阶段、协作事项与销售预测。' },
  { key: 'pool', path: '/crm/pool', label: '公海', description: '了解客户保护、认领与退回规则。' },
] as const;

const catalog = [
  ...CRM_PAGES,
  { key: 'blueprint', label: '系统蓝图', path: CRM_BLUEPRINT_PATH },
];

export function searchCrm(query: string) {
  const term = query.trim().toLowerCase();
  if (!term || hasContactData(query)) return [];
  return catalog.filter(({ label, key }) => label.includes(term) || key.includes(term))
    .map(({ key, label, path }) => ({ id: 'crm:' + key, label, path, detail: '销售工作台' }))
    .filter(({ id, label, detail }) => ![id, label, detail].some(hasContactData));
}

export const CRM_WORKBENCH_REGISTRATION: WorkbenchRegistration = {
  id: 'crm',
  displayTitle: '销售工作台',
  shortName: '销售',
  group: 'core-process',
  basePath: '/crm',
  layoutMode: 'inset',
  requiredRoles: [...CRM_ROLES, 'root', 'admin'],
  menus: CRM_PAGES.map(({ key, label, path }) => ({ key, label, path, group: '营销' })),
  systemBlueprint: { route: CRM_BLUEPRINT_PATH, label: '系统蓝图' },
  async searchAdapter(query, signal) {
    if (signal?.aborted) return [];
    // Both shell aggregators discard results outside the domain's base path.
    return searchCrm(query).map(item => item.path === CRM_BLUEPRINT_PATH
      ? { ...item, path: CRM_BLUEPRINT_ALIAS } : item);
  },
};
