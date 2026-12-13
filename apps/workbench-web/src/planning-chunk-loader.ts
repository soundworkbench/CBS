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
    default:
      return Promise.reject(new Error(`Unknown workbench chunk: ${id}`));
  }
}
