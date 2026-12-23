import React, { useEffect, useState, type ComponentType } from 'react';
import { Plugin, type ClientApplication } from '@nocobase/client';
import { loadPluginChunk } from '@soundworkbench/workbench-kit/chunk-loader';
import qmsCss from '@qms/style';
import { workbenchRegistry } from '../../../workbench-shell/src/shared/browser-registry';
import { DEFAULT_QMS_ROLE_LABEL, EMPTY_QMS_CAPABILITIES, type QmsCapabilities } from '../shared/capabilities';
import {
  createQmsPendingCountAdapter,
  createQmsSearchAdapter,
  QMS_ROUTES,
  QMS_WORKBENCH_REGISTRATION,
  registerQmsNavigation,
} from '../shared/shell-domain';
import {
  fetchQmsAccess,
  fetchQmsPendingSummary,
  fetchQmsSearch,
  type QmsAccessProfile,
} from './api';
import { deferPanel } from './deferPanel';
import type { DashboardPageProps, QmsPageProps } from './pages/DashboardPage';
import type { DashboardAnalyticsPanelProps } from './pages/DashboardAnalyticsPanel';
import type { DashboardProofsPanelProps } from './pages/DashboardProofsPanel';
import type { SystemBlueprintPageProps } from './pages/SystemBlueprintPage';

type ChunkModule<P> = { default?: ComponentType<P> } & Record<string, unknown>;

function loadDefaultComponent<P extends object>(chunkId: string, exportName: string) {
  return async (): Promise<ComponentType<P>> => {
    const mod = (await loadPluginChunk(chunkId)) as ChunkModule<P>;
    const Comp = (mod.default ?? mod[exportName]) as ComponentType<P> | undefined;
    if (!Comp) {
      throw new Error(`Missing component export in chunk: ${chunkId}`);
    }
    return Comp;
  };
}

const DeferredDashboardPage = deferPanel<DashboardPageProps>(loadDefaultComponent('dashboard', 'DashboardPage'));
const DeferredDashboardAnalyticsPanel = deferPanel<DashboardAnalyticsPanelProps>(
  loadDefaultComponent('analytics', 'DashboardAnalyticsPanel'),
);
const DeferredDashboardProofsPanel = deferPanel<DashboardProofsPanelProps>(
  loadDefaultComponent('proofs', 'DashboardProofsPanel'),
);
const DeferredRmaPage = deferPanel<QmsPageProps>(loadDefaultComponent('rma', 'RmaPage'));
const DeferredInspectionsPage = deferPanel<QmsPageProps>(loadDefaultComponent('inspections', 'InspectionsPage'));
const DeferredNcrPage = deferPanel<QmsPageProps>(loadDefaultComponent('ncr', 'NcrPage'));
const DeferredCapaPage = deferPanel<QmsPageProps>(loadDefaultComponent('capa', 'CapaPage'));
const DeferredScarPage = deferPanel<QmsPageProps>(loadDefaultComponent('scar', 'ScarPage'));
const DeferredSupplierQualityPage = deferPanel<QmsPageProps>(
  loadDefaultComponent('supplier-quality', 'SupplierQualityPage'),
);
const DeferredDocumentsPage = deferPanel<QmsPageProps>(loadDefaultComponent('documents', 'DocumentsPage'));
const DeferredAuditsPage = deferPanel<QmsPageProps>(loadDefaultComponent('audits', 'AuditsPage'));
const DeferredTrainingPage = deferPanel<QmsPageProps>(loadDefaultComponent('training', 'TrainingPage'));
const DeferredBlueprintPage = deferPanel<SystemBlueprintPageProps>(
  loadDefaultComponent('blueprint', 'SystemBlueprintPage'),
);

type QmsRouteKey = Exclude<keyof typeof QMS_ROUTES, 'root'>;

function resolveRouteKey(pathname: string): QmsRouteKey {
  const normalized = pathname.replace(/\/+$/, '') || QMS_ROUTES.root;
  if (normalized === QMS_ROUTES.overview) return 'overview';
  if (normalized === QMS_ROUTES.rma) return 'rma';
  if (normalized === QMS_ROUTES.inspections) return 'inspections';
  if (normalized === QMS_ROUTES.ncr) return 'ncr';
  if (normalized === QMS_ROUTES.capa) return 'capa';
  if (normalized === QMS_ROUTES.scar) return 'scar';
  if (normalized === QMS_ROUTES.supplierQuality) return 'supplierQuality';
  if (normalized === QMS_ROUTES.documents) return 'documents';
  if (normalized === QMS_ROUTES.audits) return 'audits';
  if (normalized === QMS_ROUTES.training) return 'training';
  return 'dashboard';
}

const ROUTE_PRELOADERS: Readonly<Record<string, () => Promise<unknown>>> = {
  [QMS_ROUTES.root]: () => DeferredDashboardPage.preload(),
  [QMS_ROUTES.dashboard]: () => DeferredDashboardPage.preload(),
  [QMS_ROUTES.rma]: () => DeferredRmaPage.preload(),
  [QMS_ROUTES.inspections]: () => DeferredInspectionsPage.preload(),
  [QMS_ROUTES.ncr]: () => DeferredNcrPage.preload(),
  [QMS_ROUTES.capa]: () => DeferredCapaPage.preload(),
  [QMS_ROUTES.scar]: () => DeferredScarPage.preload(),
  [QMS_ROUTES.supplierQuality]: () => DeferredSupplierQualityPage.preload(),
  [QMS_ROUTES.documents]: () => DeferredDocumentsPage.preload(),
  [QMS_ROUTES.audits]: () => DeferredAuditsPage.preload(),
  [QMS_ROUTES.training]: () => DeferredTrainingPage.preload(),
  [QMS_ROUTES.overview]: () => DeferredBlueprintPage.preload(),
};

export function QmsRouteContainer({ route }: { route?: QmsRouteKey }) {
  const [roleLabel, setRoleLabel] = useState<string>(DEFAULT_QMS_ROLE_LABEL);
  const [capabilities, setCapabilities] = useState<QmsCapabilities>(EMPTY_QMS_CAPABILITIES);
  const activeRoute =
    route ?? (typeof window !== 'undefined' ? resolveRouteKey(window.location.pathname) : 'dashboard');

  useEffect(() => {
    if (activeRoute === 'overview') return;
    const controller = new AbortController();
    fetchQmsAccess(controller.signal)
      .then((profile: QmsAccessProfile) => {
        if (!controller.signal.aborted) {
          if (profile.roleLabel) setRoleLabel(profile.roleLabel);
          if (profile.capabilities) setCapabilities(profile.capabilities);
        }
      })
      .catch(() => {
        // Keep neutral fallback role label and fail-closed capabilities when access profile is unavailable.
      });
    return () => controller.abort();
  }, [activeRoute]);

  let content: React.ReactNode;
  switch (activeRoute) {
    case 'overview':
      content = <DeferredBlueprintPage />;
      break;
    case 'rma':
      content = <DeferredRmaPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'inspections':
      content = <DeferredInspectionsPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'ncr':
      content = <DeferredNcrPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'capa':
      content = <DeferredCapaPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'scar':
      content = <DeferredScarPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'supplierQuality':
      content = <DeferredSupplierQualityPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'documents':
      content = <DeferredDocumentsPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'audits':
      content = <DeferredAuditsPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    case 'training':
      content = <DeferredTrainingPage roleLabel={roleLabel} capabilities={capabilities} />;
      break;
    default:
      content = (
        <DeferredDashboardPage
          roleLabel={roleLabel}
          capabilities={capabilities}
          AnalyticsPanel={DeferredDashboardAnalyticsPanel}
          ProofsPanel={DeferredDashboardProofsPanel}
        />
      );
      break;
  }

  return (
    <div className="sw-qms-root">
      <style>{qmsCss}</style>
      {content}
    </div>
  );
}

function addQmsRoutes(router: ClientApplication['router']) {
  const routeEntries: Array<[string, string, QmsRouteKey]> = [
    ['qms-root', QMS_ROUTES.root, 'dashboard'],
    ['qms-dashboard', QMS_ROUTES.dashboard, 'dashboard'],
    ['qms-rma', QMS_ROUTES.rma, 'rma'],
    ['qms-inspections', QMS_ROUTES.inspections, 'inspections'],
    ['qms-ncr', QMS_ROUTES.ncr, 'ncr'],
    ['qms-capa', QMS_ROUTES.capa, 'capa'],
    ['qms-scar', QMS_ROUTES.scar, 'scar'],
    ['qms-supplier-quality', QMS_ROUTES.supplierQuality, 'supplierQuality'],
    ['qms-documents', QMS_ROUTES.documents, 'documents'],
    ['qms-audits', QMS_ROUTES.audits, 'audits'],
    ['qms-training', QMS_ROUTES.training, 'training'],
    ['qms-overview', QMS_ROUTES.overview, 'overview'],
  ];
  for (const [name, path, key] of routeEntries) {
    router.add(name, {
      path,
      Component: () => <QmsRouteContainer route={key} />,
    });
  }
}

export { QMS_WORKBENCH_REGISTRATION };

export default class PluginQmsWorkbenchClient extends Plugin {
  private unregisterShell?: () => void;

  async load() {
    addQmsRoutes(this.app.router);
    this.unregisterShell?.();
    this.unregisterShell = registerQmsNavigation(workbenchRegistry, {
      prefetch: async (path: string) => {
        const loader = ROUTE_PRELOADERS[path.split(/[?#]/, 1)[0] ?? ''];
        if (loader) await loader();
      },
      searchAdapter: createQmsSearchAdapter({
        extraProvider: (query, signal) => fetchQmsSearch(query, signal).catch(() => []),
      }),
      pendingCountAdapter: createQmsPendingCountAdapter({
        fetcher: () => fetchQmsPendingSummary().catch(() => ({ count: 0, items: [] })),
      }),
    });
  }

  async afterDisable() {
    this.unregisterShell?.();
    this.unregisterShell = undefined;
  }
}
