import { useSyncExternalStore } from 'react';
import { workbenchRegistry, type PlanningViewer } from '../shared/shell/browser-registry';
import { mcpSettingsPath, planningPath } from '../shared/workbench';
import { CATALOG_LINES } from '../shared/legacy/catalog-version';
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

export async function prefetchPlanning(client: HostApiClient, path: string) {
  const viewer = workbenchRegistry.viewerV1?.getSnapshot();
  if (!viewer || !planningAccess(viewer) || !viewer.permissions.includes(path)) return;
  const api = planningApi(client, viewer);
  switch (path) {
    case planningPath: await api.read('overview', undefined); break;
    case planningPath + '?tab=my': await api.read('annualMy', undefined); break;
    case planningPath + '?tab=comparison': await api.read('targetComparison', undefined); break;
    case planningPath + '?tab=materials':
      await Promise.all([MaterialMarkdown.preload(), api.read('annualMaterials', undefined)]); break;
    case planningPath + '/products/architecture':
      await Promise.all([ArchitecturePanel.preload(), api.read('companyArchitecture', undefined)]); break;
    case planningPath + '/products/catalog':
      await Promise.all([ProductsPanel.preload(), api.read('catalog', { productLine: CATALOG_LINES[0].code })]); break;
    case planningPath + '/products/catalog/cbb':
      await Promise.all([ProductsPanel.preload(), api.read('cbb', undefined)]); break;
    case planningPath + '/markets':
      await Promise.all([MarketsPanel.preload(), api.read('marketCells', { level: 1 }), api.read('marketCells', { level: 2 })]); break;
    case planningPath + '/tech-tree':
      await Promise.all([api.read('techTree', undefined), api.read('cbb', undefined)]); break;
    case planningPath + '/targets':
    case planningPath + '/growth':
    case planningPath + '/budget': {
      const action = path === planningPath + '/targets' ? 'targets' : path === planningPath + '/budget' ? 'budget' : 'growth';
      const [units] = await Promise.all([api.read('units', undefined),
        action === 'targets' ? TargetsPanel.preload() : action === 'budget' ? BudgetPanel.preload() : undefined]);
      if (units[0]) await api.read(action, { line: units[0].id });
    }
  }
}
