import { useSyncExternalStore } from 'react';
import { workbenchRegistry, type PlanningViewer } from '../shared/shell/browser-registry';
import { mcpSettingsPath, planningMenus, planningPath } from '../shared/workbench';
import { CATALOG_LINES } from '../shared/legacy/catalog-version';
import { categories } from './budget-categories';
import { planningApi, type HostApiClient } from './api';
import { ArchitecturePanel, BudgetPanel, MarketsPanel, MaterialMarkdown, ProductsPanel, TargetsPanel } from './chunks';

const standalone = () => undefined;
const noop = () => standalone;
export function useViewer() {
  const store = workbenchRegistry.viewerV1;
  return useSyncExternalStore<PlanningViewer | null | undefined>(
    store?.subscribe ?? noop, store?.getSnapshot ?? standalone, standalone);
}

export function planningAccess(viewer: PlanningViewer, settings = false) {
  if (!viewer.viewerKey.trim() || viewer.viewerKey !== viewer.bootstrap.viewerKey ||
      viewer.signal.aborted || !viewer.isCurrent()) return false;
  const domain = viewer.bootstrap.domains.find(item => item.id === 'planning' && item.basePath === planningPath);
  return Boolean(domain && viewer.permissions.includes(planningPath) && (!settings ||
    (viewer.permissions.includes(mcpSettingsPath) && domain.settings?.some(item => item.path === mcpSettingsPath))));
}

export async function prefetchPlanning(client: HostApiClient, path: string, idle = false) {
  const viewer = workbenchRegistry.viewerV1?.getSnapshot();
  if (!viewer || !planningAccess(viewer)) return;
  const api = planningApi(client, viewer);
  const warm: typeof api.read = (action, args) => {
    const data = idle ? api.cached(action, args) : undefined;
    return data === undefined ? api.read(action, args) : Promise.resolve(data);
  };
  // Older shells may still prefetch a trailing-slash URL.
  const destination = path.replace(/\/$/, '');
  if (!viewer.permissions.includes(destination)) return;
  switch (destination) {
    case planningPath: {
      const { company } = await warm('overview', undefined);
      if (company) await warm('annualState', { line: company.id });
      break;
    }
    case planningPath + '?tab=my': await warm('annualMy', undefined); break;
    case planningPath + '?tab=comparison': await warm('targetComparison', undefined); break;
    case planningPath + '?tab=materials':
      await Promise.all([MaterialMarkdown.preload(), warm('annualMaterials', undefined)]); break;
    case planningPath + '/products/architecture':
      await Promise.all([ArchitecturePanel.preload(), warm('companyArchitecture', undefined)]); break;
    case planningPath + '/products/catalog':
      await Promise.all([ProductsPanel.preload(), warm('catalog', { productLine: CATALOG_LINES[0].code })]); break;
    case planningPath + '/products/catalog/cbb':
      await Promise.all([ProductsPanel.preload(), warm('cbb', undefined)]); break;
    case planningPath + '/markets':
      await Promise.all([MarketsPanel.preload(), warm('marketCells', { level: 1 }), warm('marketCells', { level: 2 })]); break;
    case planningPath + '/tech-tree':
      await Promise.all([warm('techTree', undefined), warm('cbb', undefined)]); break;
    case planningPath + '/targets':
    case planningPath + '/growth':
    case planningPath + '/budget': {
      const targets = destination === planningPath + '/targets';
      const budget = destination === planningPath + '/budget';
      async function loadUnit() {
        const [unit] = await warm('units', undefined);
        if (!unit) return;
        const line = unit.id;
        if (!budget) return warm(targets ? 'targets' : 'growth', { line });
        const data = await warm('budget', { line });
        const first = data.sections.find(section => categories[0].matches.test(section.title));
        if (first) await warm('chapter', { line, section: first.number });
      }
      await Promise.all([loadUnit(), targets ? TargetsPanel.preload() : budget ? BudgetPanel.preload() : undefined]);
    }
  }
}

// Run at most two speculative page loads at a time. The host aborts the
// original viewer signal synchronously on role change, sign-out or replacement.
export function warmPlanningMenus(client: HostApiClient, viewer: PlanningViewer) {
  const paths = planningMenus.map(menu => menu.path).filter(path => viewer.permissions.includes(path));
  let stopped = false;
  const current = () => !stopped && workbenchRegistry.viewerV1?.getSnapshot() === viewer && planningAccess(viewer);
  async function worker() {
    while (paths.length && current()) {
      try { await prefetchPlanning(client, paths.shift()!, true); }
      catch { /* A speculative failure is retried by the visible panel. */ }
    }
  }
  function start() {
    void worker();
    void worker();
  }
  const cancel = typeof window.requestIdleCallback === 'function'
    ? window.cancelIdleCallback.bind(window, window.requestIdleCallback(start, { timeout: 2000 }))
    : window.clearTimeout.bind(window, window.setTimeout(start, 500));
  function stop() {
    stopped = true;
    cancel();
    viewer.signal.removeEventListener('abort', stop);
  }
  viewer.signal.addEventListener('abort', stop, { once: true });
  return stop;
}
