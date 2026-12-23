// The AMD names are also the only bare specifiers accepted from consumers.
export const host = ['react', 'react-dom', '@nocobase/client'];
export const kit = '@soundworkbench/workbench-kit';
export const ui = [kit, kit + '/patterns', kit + '/viewer', 'lucide-react',
  ...['dialog', 'dropdown-menu', 'tooltip', 'select', 'tabs', 'checkbox', 'switch',
    'popover', 'collapsible', 'alert-dialog', 'separator', 'scroll-area'].map(id => '@radix-ui/react-' + id),
  '@tanstack/react-table', 'sonner', kit + '/table', kit + '/grid', kit + '/charts'];
export const lazy = { grid: ['ag-grid-community', 'ag-grid-react'], charts: ['ag-charts-community'] };
export const shared = [...ui, ...Object.values(lazy).flat()];
export const budget = { 'workbench-shell': 1024 * 1024, grid: 2400 * 1024, charts: 2200 * 1024, default: 384 * 1024 };

// This function is embedded by the build wrapper. Keep its dependencies local
// so opt-in plugins can load chunks with the existing shell package installed.
export function createPluginChunkLoader(root, entryUrl, packageName, fingerprints, amd) {
  const pending = new Map();
  const names = Object.keys(fingerprints);
  const moduleId = id => packageName + '/dist/client/chunks/' + id;
  const requirejs =
    (typeof root.requirejs?.config === 'function' && typeof root.requirejs?.undef === 'function' ? root.requirejs : null) ??
    root.requirejs?.requirejs ??
    root.requirejs?.require ??
    (typeof root.require === 'function' ? root.require : null);
  let configurationError;
  try {
    if (!/^@[a-z0-9][a-z0-9-]*\/plugin-[a-z0-9][a-z0-9-]*(?![\s\S])/.test(packageName) ||
        names.some(id => !/^[a-z][a-z0-9-]{0,63}(?![\s\S])/.test(id) ||
          !/^[a-f0-9]{64}(?![\s\S])/.test(fingerprints[id]))) {
      throw new Error('Invalid plugin chunk configuration');
    }
    const entry = new URL(entryUrl, root.location.href);
    if (entry.origin !== root.location.origin || entry.username || entry.password ||
        !/^https?:$/.test(entry.protocol) ||
        !decodeURIComponent(entry.pathname).endsWith('/static/plugins/' + packageName + '/dist/client/index.js')) {
      throw new Error('Invalid plugin client asset URL');
    }
    if (!amd || typeof requirejs?.config !== 'function' || typeof requirejs.undef !== 'function') {
      throw new Error('NocoBase RequireJS runtime is unavailable');
    }
    const paths = Object.fromEntries(names.map(id => {
      const url = new URL('chunks/' + id + '.js', entry);
      url.search = entry.search;
      url.searchParams.set('wb', fingerprints[id]);
      return [moduleId(id), url.href];
    }));
    requirejs.config({ paths });
  } catch (error) {
    configurationError = error;
  }
  return function loadPluginChunk(id) {
    if (typeof id !== 'string' || !Object.hasOwn(fingerprints, id)) {
      return Promise.reject(new Error('Undeclared plugin chunk'));
    }
    if (configurationError) return Promise.reject(configurationError);
    if (pending.has(id)) return pending.get(id);
    const key = moduleId(id);
    const request = Promise.resolve().then(() => new Promise((resolve, reject) => {
      amd([key], resolve, reject);
    })).catch(error => {
      pending.delete(id);
      // RequireJS caches failures. Reset only the failing modules owned by
      // this plugin, and its requested entry, so a later call can retry.
      const own = new Set(names.map(moduleId));
      for (const failed of new Set([key, ...(Array.isArray(error?.requireModules) ? error.requireModules : [])])) {
        if (own.has(failed)) requirejs.undef(failed);
      }
      throw error;
    });
    pending.set(id, request);
    return request;
  };
}

export function auditBundle(slug, meta, bytes, provider = '') {
  const problems = [];
  const allowed = provider === 'shell' ? ui : lazy[provider] ?? [];
  const forbidden = [...host, 'antd', 'react-router-dom', 'occt-import-js', ...shared.filter(id => !allowed.includes(id))];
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
