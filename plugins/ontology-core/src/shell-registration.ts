import organization from '../../../org/default/organization.json';
import type { WorkbenchRegistration } from '../../workbench-shell/src/shared/registration';
import { READ_ROLES } from './server/authorization';
import { ontologyWords } from './client/i18n';

export function platformRegistration(locale = organization.locale): WorkbenchRegistration {
  const chinese = locale.trim().toLowerCase().startsWith('zh');
  const words = ontologyWords(chinese);
  return {
    id: 'platform',
    shortName: chinese ? words.title : 'Ontology',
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
    ],
    settings: [
      { key: 'audit', label: words.audit, path: '/platform/audit', scope: 'system' },
    ],
  };
}

export const ontologyWorkbenchRegistration = platformRegistration();
