export type OntologyTab = 'conflicts' | 'crosswalk' | 'audit';

export function ontologyTabForPathname(pathname: string): OntologyTab {
  const normalized = pathname.replace(/\/+$/, '');
  if (normalized.endsWith('/crosswalk')) return 'crosswalk';
  if (normalized.endsWith('/audit')) return 'audit';
  return 'conflicts';
}

export function ontologyPathnameForTab(currentPathname: string, tab: OntologyTab): string | null {
  const normalized = currentPathname.replace(/\/+$/, '');
  const base = normalized === '/platform' || normalized.startsWith('/platform/')
    ? '/platform'
    : normalized === '/ontology-workbench' || normalized.startsWith('/ontology-workbench/')
      ? '/ontology-workbench'
      : null;
  if (!base) return null;
  if (tab === 'crosswalk') return base + '/crosswalk';
  if (tab === 'audit') return base + '/audit';
  return base;
}
