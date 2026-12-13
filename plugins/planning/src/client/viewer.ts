import { useSyncExternalStore } from 'react';
import { workbenchRegistry, type PlanningViewer } from '../shared/shell/browser-registry';
import { mcpSettingsPath, planningPath } from '../shared/workbench';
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

export async function prefetchPlanning(client: HostApiClient, path: string) {
  const viewer = workbenchRegistry.viewerV1?.getSnapshot();
  if (!viewer || !planningAccess(viewer) || !viewer.permissions.includes(path)) return;
  const api = planningApi(client, viewer);
  // Hovering a directory warms the same first child as clicking it.
  const destination = path.replace(/\/$/, '');
  if (!viewer.permissions.includes(destination)) return;
  switch (destination) {
    case planningPath: {
      const { company } = await api.read('overview', undefined);
      if (company) await api.read('annualState', { line: company.id });
      break;
    }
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
      const targets = destination === planningPath + '/targets';
      const budget = destination === planningPath + '/budget';
      async function loadUnit() {
        const [unit] = await api.read('units', undefined);
        if (!unit) return;
        const line = unit.id;
        if (!budget) return api.read(targets ? 'targets' : 'growth', { line });
        const data = await api.read('budget', { line });
        const first = data.sections.find(section => categories[0].matches.test(section.title));
        if (first) await api.read('chapter', { line, section: first.number });
      }
      await Promise.all([loadUnit(), targets ? TargetsPanel.preload() : budget ? BudgetPanel.preload() : undefined]);
    }
  }
}
