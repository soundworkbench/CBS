import organization from '../../../org/default/organization.json';
import type { WorkbenchRegistration } from '../../workbench-shell/src/shared/registration';
import { READ_ROLES } from './server/authorization';

const inChinese = organization.locale === 'zh-CN';
export const ontologyWorkbenchRegistration: WorkbenchRegistration = {
  id: 'platform',
  shortName: inChinese ? '数智底座' : 'Ontology',
  displayTitle: inChinese ? '数智底座' : 'Ontology Workbench',
  layoutMode: 'inset',
  group: 'enabling',
  basePath: '/platform',
  legacyPaths: ['/ontology-workbench'],
  requiredRoles: [...READ_ROLES],
  menus: [
    { key: 'ontology', label: inChinese ? '冲突审批队列' : 'Conflict queue', path: '/platform', icon: 'grid' },
    { key: 'crosswalk', label: inChinese ? '实体映射台账' : 'URN crosswalk', path: '/platform/crosswalk', icon: 'folder' },
  ],
  settings: [
    { key: 'audit', label: inChinese ? '防篡改审计' : 'Audit log', path: '/platform/audit', scope: 'system' },
  ],
};
