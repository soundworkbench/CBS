export type OntologyTab = 'entities' | 'conflicts' | 'crosswalk' | 'audit';

export function entityIdForPathname(pathname: string) {
  return /^\/(?:platform|ontology-workbench)\/entities\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/?$/i.exec(pathname)?.[1];
}

export function ontologyTabForPathname(pathname: string): OntologyTab {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized.endsWith('/crosswalk')) return 'crosswalk';
  if (normalized.endsWith('/audit')) return 'audit';
  if (normalized === '/ontology-workbench' || normalized.endsWith('/conflicts')) return 'conflicts';
  return 'entities';
}

export function ontologyPathnameForTab(currentPathname: string, tab: OntologyTab): string | null {
  const base = /^\/(platform|ontology-workbench)(?:\/|$)/.exec(currentPathname)?.[1];
  if (!base) return null;
  if (tab === 'entities') return '/platform';
  if (tab === 'conflicts') return '/platform/conflicts';
  return '/' + base + '/' + tab;
}

export function entityPath(id: string) {
  return '/platform/entities/' + encodeURIComponent(id);
}
