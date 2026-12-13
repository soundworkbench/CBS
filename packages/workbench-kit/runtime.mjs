// The AMD names are also the only bare specifiers accepted from consumers.
export const host = ['react', 'react-dom', '@nocobase/client'];
export const kit = '@soundworkbench/workbench-kit';
export const ui = [kit, kit + '/patterns', kit + '/viewer', 'lucide-react',
  ...['dialog', 'dropdown-menu', 'tooltip', 'select', 'tabs', 'checkbox', 'switch',
    'popover', 'collapsible', 'alert-dialog', 'separator', 'scroll-area'].map(id => '@radix-ui/react-' + id),
  '@tanstack/react-table', 'sonner', kit + '/table', kit + '/grid', kit + '/charts'];
export const lazy = { grid: ['ag-grid-community', 'ag-grid-react'], charts: ['ag-charts-community'] };
export const shared = [...ui, ...Object.values(lazy).flat()];
export const budget = { 'workbench-shell': 768 * 1024, grid: 2400 * 1024, charts: 2200 * 1024, default: 384 * 1024 };

export function auditBundle(slug, meta, bytes, provider = '') {
  const problems = [];
  const allowed = provider === 'shell' ? ui : lazy[provider] ?? [];
  const forbidden = [...host, ...shared.filter(id => !allowed.includes(id))];
  for (const raw of Object.keys(meta.inputs)) {
    const file = '/' + raw.replaceAll('\\', '/') + '/';
    // The login page sets its title before the shell has loaded. This leaf has no UI runtime.
    if (file.endsWith('/packages/workbench-kit/src/document-title.ts/')) continue;
    if (/\/node_modules\/react\/(?:jsx-runtime\.js|cjs\/react-jsx-runtime\.[^/]+\.js)\/$/.test(file)) continue;
    if (forbidden.some(id => file.includes('/node_modules/' + id + '/')) ||
        (!allowed.includes(kit) && file.includes('/packages/workbench-kit/')) ||
        (provider !== 'shell' && /\/node_modules\/(?:@radix-ui\/|@tanstack\/table-core\/)/.test(file)) ||
        (provider !== 'charts' && /\/node_modules\/ag-charts-/.test(file))) {
      problems.push('embedded-runtime');
      break;
    }
  }
  if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > (budget[slug] ?? budget.default)) problems.push('bundle-budget');
  return problems;
}
