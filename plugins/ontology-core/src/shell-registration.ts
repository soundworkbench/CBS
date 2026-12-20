import organization from '../../../org/default/organization.json';
import type { WorkbenchRegistration } from '../../workbench-shell/src/shared/registration';
import { READ_ROLES } from './server/authorization';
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
    requiredRoles: [...READ_ROLES],
    menus: [
      { key: 'entities', label: words.directory, path: '/platform', icon: 'database' },
      { key: 'conflicts', label: words.conflicts, path: '/platform/conflicts', icon: 'clipboard-check' },
      { key: 'crosswalk', label: words.crosswalk, path: '/platform/crosswalk', icon: 'git-branch' },
      { key: 'drafts', label: words.drafts, path: '/platform/drafts', icon: 'file-check' },
      { key: 'knowledge', label: words.knowledge, path: '/platform/knowledge', icon: 'book-open' },
      { key: 'metrics', label: words.metrics, path: '/platform/metrics', icon: 'bar-chart-3' },
    ],
    settings: [
      { key: 'audit', label: words.audit, path: '/platform/audit', scope: 'system' },
    ],
  };
}

export const ontologyWorkbenchRegistration = platformRegistration();
