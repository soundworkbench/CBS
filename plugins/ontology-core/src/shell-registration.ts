import organization from '../../../org/default/organization.json';
import type { WorkbenchRegistration } from '../../workbench-shell/src/shared/registration';
import { DESIGN_SYSTEM_VIEWER, READ_ROLES } from './roles';
import { ontologyWords } from './client/i18n';

export function platformRegistration(locale = organization.locale): WorkbenchRegistration {
  const chinese = locale.trim().toLowerCase().startsWith('zh');
  const words = ontologyWords(chinese);
  return {
    id: 'platform',
    shortName: chinese ? '底座' : 'Central Hub',
    displayTitle: words.title,
    layoutMode: 'inset',
    group: 'enabling',
    basePath: '/platform',
    legacyPaths: ['/ontology-workbench'],
    requiredRoles: [...READ_ROLES, DESIGN_SYSTEM_VIEWER],
    menus: [
      { key: 'entities', label: chinese ? '实体目录' : words.directory, path: '/platform', icon: 'database', requiredRoles: [...READ_ROLES] },
      { key: 'conflicts', label: chinese ? '冲突审批' : words.conflicts, path: '/platform/conflicts', icon: 'clipboard-check', requiredRoles: [...READ_ROLES] },
      { key: 'crosswalk', label: chinese ? '映射台账' : words.crosswalk, path: '/platform/crosswalk', icon: 'git-branch', requiredRoles: [...READ_ROLES] },
      { key: 'drafts', label: chinese ? '待审草稿' : words.drafts, path: '/platform/drafts', icon: 'file-check', requiredRoles: [...READ_ROLES] },
      { key: 'knowledge', label: chinese ? '知识检索' : words.knowledge, path: '/platform/knowledge', icon: 'book-open', requiredRoles: [...READ_ROLES] },
      { key: 'metrics', label: chinese ? '认证指标' : words.metrics, path: '/platform/metrics', icon: 'bar-chart-3', requiredRoles: [...READ_ROLES] },
      { key: 'components', label: chinese ? '设计系统' : words.components, path: '/platform/design-system', icon: 'layers' },
    ],
    settings: [
      { key: 'audit', label: words.audit, path: '/platform/audit', scope: 'workbench', requiredRoles: [...READ_ROLES] },
    ],
  };
}

export const ontologyWorkbenchRegistration = platformRegistration();
