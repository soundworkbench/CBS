// Vite-native ES dynamic import loader replacing AMD chunk loading for planning panels.
export function loadPluginChunk<Module>(id: string): Promise<Module> {
  switch (id) {
    case 'annual':
      return import('../../../plugins/planning/src/client/panels/AnnualWorkspace') as Promise<Module>;
    case 'markets':
      return import('../../../plugins/planning/src/client/panels/Markets') as Promise<Module>;
    case 'architecture':
      return import('../../../plugins/planning/src/client/panels/Architecture') as Promise<Module>;
    case 'catalog':
      return import('../../../plugins/planning/src/client/panels/Products') as Promise<Module>;
    case 'targets':
      return import('../../../plugins/planning/src/client/panels/Targets') as Promise<Module>;
    case 'budget':
      return import('../../../plugins/planning/src/client/panels/Budget') as Promise<Module>;
    case 'markdown':
      return import('../../../plugins/planning/src/client/ui/material-markdown') as Promise<Module>;
    case 'analytics':
      return import('../../../plugins/qms/src/client/pages/DashboardAnalyticsPanel') as Promise<Module>;
    case 'audits':
      return import('../../../plugins/qms/src/client/pages/AuditsPage') as Promise<Module>;
    case 'blueprint':
      return import('../../../plugins/qms/src/client/pages/SystemBlueprintPage') as Promise<Module>;
    case 'capa':
      return import('../../../plugins/qms/src/client/pages/CapaPage') as Promise<Module>;
    case 'dashboard':
      return import('../../../plugins/qms/src/client/pages/DashboardPage') as Promise<Module>;
    case 'documents':
      return import('../../../plugins/qms/src/client/pages/DocumentsPage') as Promise<Module>;
    case 'inspections':
      return import('../../../plugins/qms/src/client/pages/InspectionsPage') as Promise<Module>;
    case 'ncr':
      return import('../../../plugins/qms/src/client/pages/NcrPage') as Promise<Module>;
    case 'proofs':
      return import('../../../plugins/qms/src/client/pages/DashboardProofsPanel') as Promise<Module>;
    case 'rma':
      return import('../../../plugins/qms/src/client/pages/RmaPage') as Promise<Module>;
    case 'scar':
      return import('../../../plugins/qms/src/client/pages/ScarPage') as Promise<Module>;
    case 'supplier-quality':
      return import('../../../plugins/qms/src/client/pages/SupplierQualityPage') as Promise<Module>;
    case 'training':
      return import('../../../plugins/qms/src/client/pages/TrainingPage') as Promise<Module>;
    case 'deals':
      return import('../../../plugins/crm/src/client/DealsPage') as Promise<Module>;
    default:
      return Promise.reject(new Error(`Unknown workbench chunk: ${id}`));
  }
}
