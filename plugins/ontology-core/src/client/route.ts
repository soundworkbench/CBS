import type { ViewerScope } from '@soundworkbench/workbench-kit/viewer';
import type { WorkbenchViewer } from '../../../workbench-shell/src/shared/browser-registry';
import { DESIGN_SYSTEM_VIEWER } from '../roles';

export type OntologyTab = 'entities' | 'conflicts' | 'crosswalk' | 'drafts' | 'knowledge' | 'metrics' | 'audit' | 'components';

export const designSystemPath = '/design';
export const legacyDesignSystemPath = '/platform/design-system';
export const legacyComponentsPath = '/platform/components';
export const componentsPath = designSystemPath;

export function isDesignSystemViewer(scope: ViewerScope | null | undefined) {
  const viewer = scope as Partial<WorkbenchViewer> | null | undefined;
  if (viewer?.roles?.includes(DESIGN_SYSTEM_VIEWER) || viewer?.bootstrap?.roles?.includes(DESIGN_SYSTEM_VIEWER)) return true;
  // Older shells can publish granted paths without role names.
  if (viewer?.roles?.length || viewer?.bootstrap?.roles?.length) return false;
  const paths = viewer?.permissions?.filter(path =>
    path === designSystemPath || path.startsWith(designSystemPath + '/') ||
    path === '/platform' || path.startsWith('/platform/'));
  return !!paths?.length && paths.every(path =>
    path === designSystemPath || path === legacyDesignSystemPath || path === legacyComponentsPath);
}

export type OntologyRootTab = 'entities' | 'conflicts';

export function entityIdForPathname(pathname: string) {
  return /^\/(?:platform|ontology-workbench)\/entities\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/?$/i.exec(pathname)?.[1];
}

export function ontologyTabForPathname(pathname: string, defaultTab: OntologyRootTab = 'entities'): OntologyTab {
  const normalized = pathname.split(/[?#]/, 1)[0]!.replace(/\/+$/, '');
  if (normalized === designSystemPath || normalized === legacyDesignSystemPath || normalized === legacyComponentsPath) return 'components';
  if (normalized.endsWith('/crosswalk')) return 'crosswalk';
  if (normalized.endsWith('/drafts')) return 'drafts';
  if (normalized.endsWith('/knowledge')) return 'knowledge';
  if (normalized.endsWith('/metrics')) return 'metrics';
  if (normalized.endsWith('/audit')) return 'audit';
  if (normalized.endsWith('/entities') || entityIdForPathname(pathname)) return 'entities';
  if (normalized === '/ontology-workbench' || normalized.endsWith('/conflicts')) return 'conflicts';
  return defaultTab;
}

export function ontologyPathnameForTab(
  currentPathname: string,
  tab: OntologyTab,
  defaultTab: OntologyRootTab = 'entities',
): string | null {
  const base = /^\/(platform|ontology-workbench)(?:\/|$)/.exec(currentPathname)?.[1];
  if (!base) return null;
  if (tab === 'components') return designSystemPath;
  if (tab === defaultTab) return '/platform';
  if (tab === 'entities') return '/platform/entities';
  if (tab === 'conflicts') return '/platform/conflicts';
  return '/' + base + '/' + tab;
}

export function entityPath(id: string) {
  return '/platform/entities/' + encodeURIComponent(id);
}

export function rootTabForViewer(viewer: unknown): OntologyRootTab {
  const domains = (viewer as { bootstrap?: { domains?: readonly { id?: string; menus?: readonly { key?: string; path?: string }[] }[] } } | null)?.bootstrap?.domains;
  const platform = domains?.find(domain => domain.id === 'platform');
  const rootMenu = platform?.menus?.find(menu => typeof menu.path === 'string' && menu.path.replace(/\/+$/, '') === '/platform');
  return rootMenu?.key === 'conflicts' ? 'conflicts' : 'entities';
}
