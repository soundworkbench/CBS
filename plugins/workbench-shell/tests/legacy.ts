import { workbenchDomainSchema } from '../src/shared/registration';

// Payload from hosts that still include the legacy personal entry.
export const personalWorkbench = workbenchDomainSchema.parse({
  id: 'my', shortName: 'My', displayTitle: 'My Workbench',
  layoutMode: 'inset', group: 'personal',
  basePath: '/my', legacyPaths: ['/workbench'],
  menus: [{ key: 'home', label: 'Home', path: '/my', icon: 'home' }],
});
