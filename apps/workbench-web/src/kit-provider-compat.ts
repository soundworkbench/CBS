// Pure ES dynamic import provider for AG Grid / AG Charts in apps/workbench-web (zero RequireJS/AMD).
type Providers = {
  'ag-grid-community': typeof import('ag-grid-community');
  'ag-grid-react': typeof import('ag-grid-react');
  'ag-charts-community': typeof import('ag-charts-community');
};

export function loadProvider<K extends keyof Providers>(id: K): Promise<Providers[K]> {
  switch (id) {
    case 'ag-grid-community':
      return import('ag-grid-community') as Promise<Providers[K]>;
    case 'ag-grid-react':
      return import('ag-grid-react') as Promise<Providers[K]>;
    case 'ag-charts-community':
      return import('ag-charts-community') as Promise<Providers[K]>;
    default:
      return Promise.reject(new Error(`Unsupported provider: ${String(id)}`));
  }
}
