import type { DirectoryEntry } from '../shared/directory.js';
import { HUB_BASE_PATH, HUB_BUILD_PATH } from '../shared/shell-registration.js';
import type { WorkspaceMode } from '../shared/types.js';
import type { HubViewer } from './lib/viewer.js';

export const blockGroup = 'operationsHub';
export const rootClasses = {
  root: 'sw-hub sw-bootstrap', shell: 'sw-hub sw-hub-shell', inset: 'sw-hub sw-hub-inset', embedded: 'sw-hub sw-bootstrap sw-hub-embedded',
};

export const views = [
  { key: 'run', label: '经营总览', path: HUB_BASE_PATH, table: '经营模块', description: '按模块名称或分组查找业务。' },
  { key: 'build', label: '建设总览', path: HUB_BUILD_PATH, table: '建设进度', description: '查看各模块的建设阶段。' },
] as const;

const descriptions = new Map([
  ['核心护城河', '查看核心能力及其所属分组。'],
  ['治理台账', '查找治理模块，核对分组和备注草稿。'],
]);

// The assembler owns layer URLs. Resolve them from this viewer's menu, including
// query-only child links and the canonical overview links under #menu parents.
export function hubPage(viewer: HubViewer | null, location: string | undefined, embeddedMode?: WorkspaceMode) {
  const url = new URL(location ?? HUB_BASE_PATH, 'https://example.org');
  const menus = viewer?.bootstrap.domains.find(domain => domain.id === 'hub')?.menus ?? [];
  const paths = [url.pathname + url.search + url.hash, url.pathname + url.search, url.pathname];
  const routes = menus.flatMap(root => [
    { root, link: root }, ...root.children?.map(link => ({ root, link })) ?? [],
  ]);
  const route = embeddedMode ? undefined : paths.map(path => routes.find(item => item.link.path === path)).find(Boolean);
  const rootPath = route?.root.path.split('#')[0];
  const build = rootPath === HUB_BUILD_PATH || url.pathname === HUB_BUILD_PATH || url.pathname.startsWith(HUB_BUILD_PATH + '/');
  const mode = embeddedMode ?? (build ? 'build' : 'run');
  const overview = views.find(view => view.key === mode)!;
  const selected = url.searchParams.get('module');
  const layer = views.some(view => view.path === rootPath) ? undefined : route?.root;
  const title = layer ? layer.label : selected ? overview.label : route?.link.label ?? overview.label;
  const detail = Boolean(route && !selected && route.root.label !== title);
  return {
    mode, selected, title, layer,
    table: layer || detail ? title : overview.table,
    description: detail ? `查看「${route!.root.label}」中的模块明细。` :
      descriptions.get(title) ?? (layer ? '查看本组的模块明细。' : overview.description),
    listPath: layer?.path ?? overview.path,
    parent: detail ? route!.root.label : title,
  };
}

export function moduleRoutes(viewer: HubViewer | null): Map<string, string> {
  const routes = new Map<string, string>();
  const moduleLinks = new Map<string, string>();
  if (!viewer) return routes;
  for (const domain of viewer.bootstrap.domains) {
    if (domain.id !== 'hub' && domain.basePath) {
      routes.set(domain.id, domain.basePath);
    }
    for (const menu of domain.menus) {
      if (domain.id !== 'hub' && menu.key && menu.path && !routes.has(menu.key)) {
        routes.set(menu.key, menu.path);
      }
      for (const child of menu.children ?? []) {
        const parsed = new URL(child.path, 'https://example.org');
        const moduleId = parsed.searchParams.get('module');
        if (moduleId) {
          if (!moduleLinks.has(moduleId)) moduleLinks.set(moduleId, child.path);
        } else if (child.key && child.path && !routes.has(child.key)) {
          routes.set(child.key, child.path);
        }
      }
    }
  }
  for (const [id, path] of moduleLinks) {
    if (!routes.has(id)) routes.set(id, path);
  }
  return routes;
}

export function pageEntries(entries: DirectoryEntry[], { layer }: ReturnType<typeof hubPage>) {
  if (!layer) return entries;
  // Layer membership comes from module links, or the directory group for a
  // layer without module links. Never substitute the entire catalog for an empty layer.
  const ids = new Set(layer.children?.map(link => new URL(link.path, 'https://example.org').searchParams.get('module'))
    .filter(Boolean));
  return entries.filter(item => ids.size ? ids.has(item.id) : item.group === layer.label);
}
