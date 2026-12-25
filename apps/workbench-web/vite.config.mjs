import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, normalizePath } from 'vite';
import { shellPrefetch } from './scripts/shell-prefetch.mjs';
import { compileScopedStyles } from '../../scripts/build-workbench-plugin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

// Shell styles are already compiled into src/styles.css (index.css) for the standalone web app.
// Export an empty string for @workbench-shell/style in web builds so WorkbenchShell does not
// duplicate the ~237 KB stylesheet inside the entry JS chunk (native plugin builds are untouched).
const EMPTY_STYLE_MODULES = new Set(['@workbench-shell/style']);

const VIRTUAL_STYLE_MODULES = {
  '@hub/style': {
    file: path.join(repoRoot, 'plugins/hub/src/client/styles.css'),
    scope: '.sw-hub',
    sourceDirs: [
      path.join(repoRoot, 'plugins/hub/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
    ],
  },
  '@insights/style': {
    file: path.join(repoRoot, 'plugins/insights/src/client/styles.css'),
    scope: '.cry-ins-root',
    sourceDirs: [
      path.join(repoRoot, 'plugins/insights/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
    ],
  },
  '@planning/scoped-css': {
    file: path.join(repoRoot, 'plugins/planning/src/client/styles.css'),
    scope: '.sw-planning',
    sourceDirs: [
      path.join(repoRoot, 'plugins/planning/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
    ],
  },
  '@ontology/style': {
    file: path.join(repoRoot, 'plugins/ontology-core/src/client/styles.css'),
    scope: '.cry-ont-root',
    sourceDirs: [
      path.join(repoRoot, 'plugins/ontology-core/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
    ],
  },
  '@qms/style': {
    file: path.join(repoRoot, 'plugins/qms/src/client/styles.css'),
    scope: '.sw-qms-root',
    sourceDirs: [
      path.join(repoRoot, 'plugins/qms/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
    ],
  },
  '@crm/style': {
    file: path.join(repoRoot, 'plugins/crm/src/client/styles.css'),
    scope: '.sw-crm-root',
    sourceDirs: [
      path.join(repoRoot, 'plugins/crm/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
    ],
  },
};

async function buildOrganizationTokenDecls() {
  const org = JSON.parse(await readFile(path.join(repoRoot, 'org/default/organization.json'), 'utf8'));
  const tokenMap = {
    accent: '--sw-accent',
    accentSoft: '--sw-accent-soft',
    surface: '--sw-surface',
    mutedSurface: '--sw-muted-surface',
    text: '--sw-text',
    mutedText: '--sw-muted-text',
    border: '--sw-border',
  };
  return Object.entries(org.theme?.tokens ?? {})
    .filter(([key]) => tokenMap[key])
    .map(([key, value]) => `${tokenMap[key]}:${value}`);
}

function workbenchWebVirtualStylesPlugin() {
  let tokenDeclsPromise;
  const compiledCache = new Map();
  const kitSource = path.join(repoRoot, 'packages/workbench-kit/src');
  const kitProviderFile = path.join(kitSource, 'provider.ts');
  const recordsRaw = normalizePath(path.join(kitSource, 'records.css')) + '?raw';
  // Records styles are already compiled into src/styles.css (index.css) for the standalone web app.
  // Export an empty string for records.css?raw in web builds so PLM lazy chunks do not duplicate
  // the ~19 KB gzip stylesheet (native plugin builds are untouched).
  const recordsStyles = () => compileScopedStyles({
    raw: '@import "./records.css";', base: kitSource, scope: '.sw-workbench-root',
  });
  const kitProviderCompat = path.join(__dirname, 'src/kit-provider-compat.ts');

  return {
    name: 'workbench-web-virtual-styles',
    enforce: 'pre',
    resolveId(source, importer) {
      if (EMPTY_STYLE_MODULES.has(source) || Object.hasOwn(VIRTUAL_STYLE_MODULES, source)) {
        return `\0virtual:${source}`;
      }
      if (importer && (source === './provider' || source === './provider.ts' || source === './provider.js')) {
        const candidate = path.resolve(path.dirname(importer), 'provider.ts');
        if (candidate === kitProviderFile) {
          return kitProviderCompat;
        }
      }
      return null;
    },
    async load(id) {
      if (id === recordsRaw) return 'export default "";';
      if (!id.startsWith('\0virtual:')) return null;
      const spec = id.slice('\0virtual:'.length);
      if (EMPTY_STYLE_MODULES.has(spec)) {
        return 'export default "";';
      }
      const entry = VIRTUAL_STYLE_MODULES[spec];
      if (!entry) return null;
      if (!compiledCache.has(spec)) {
        tokenDeclsPromise ??= buildOrganizationTokenDecls();
        const [raw, tokenDecls] = await Promise.all([readFile(entry.file, 'utf8'), tokenDeclsPromise]);
        const css = await compileScopedStyles({
          raw,
          base: path.dirname(entry.file),
          scope: entry.scope,
          sourceDirs: entry.sourceDirs,
          tokenDecls,
        });
        compiledCache.set(spec, css);
      }
      return `export default ${JSON.stringify(compiledCache.get(spec))};`;
    },
    async transform(code, id) {
      if (id.split('?')[0] !== path.join(__dirname, 'src/styles.css')) return null;
      tokenDeclsPromise ??= buildOrganizationTokenDecls();
      const [tokenDecls, controlsCss, contentCss, primitivesCss, recordsCss, shellRaw] = await Promise.all([
        tokenDeclsPromise,
        readFile(path.join(repoRoot, 'packages/workbench-kit/src/controls.css'), 'utf8'),
        readFile(path.join(repoRoot, 'packages/workbench-kit/src/content.css'), 'utf8'),
        readFile(path.join(repoRoot, 'packages/workbench-kit/src/primitives.css'), 'utf8'),
        recordsStyles(),
        readFile(path.join(repoRoot, 'plugins/workbench-shell/src/client/styles.css'), 'utf8'),
      ]);
      const shellCss = await compileScopedStyles({
        // The full records sheet below already includes the shell's collection styles.
        raw: shellRaw.replace(/^@import "[^"]*\/collection-view\.css";$/m, ''),
        base: path.join(repoRoot, 'plugins/workbench-shell/src/client'),
        scope: '.sw-shell-root',
        sourceDirs: [
          path.join(repoRoot, 'plugins/workbench-shell/src/client'),
          path.join(repoRoot, 'packages/workbench-kit/src'),
          path.join(__dirname, 'src'),
        ],
        tokenDecls,
      });
      return {
        code: [
          'html,body,#root{margin:0;padding:0;width:100%;min-height:100%;}',
          shellCss,
          controlsCss,
          contentCss,
          primitivesCss,
          recordsCss,
        ].join('\n'),
        map: null,
      };
    },
  };
}

export default defineConfig({
  root: __dirname,
  base: '/',
  esbuild: {
    jsx: 'automatic',
  },
  plugins: [shellPrefetch(), workbenchWebVirtualStylesPlugin()],
  resolve: {
    alias: [
      { find: '@nocobase/client', replacement: path.join(__dirname, 'src/nocobase-compat.tsx') },
      { find: '@soundworkbench/workbench-kit/chunk-loader', replacement: path.join(__dirname, 'src/planning-chunk-loader.ts') },
      { find: '@soundworkbench/workbench-kit/patterns', replacement: path.join(repoRoot, 'packages/workbench-kit/src/patterns.tsx') },
      { find: '@soundworkbench/workbench-kit/viewer', replacement: path.join(repoRoot, 'packages/workbench-kit/src/viewer.ts') },
      { find: '@soundworkbench/workbench-kit/table', replacement: path.join(repoRoot, 'packages/workbench-kit/src/table.tsx') },
      { find: '@soundworkbench/workbench-kit/grid', replacement: path.join(repoRoot, 'packages/workbench-kit/src/grid.tsx') },
      { find: '@soundworkbench/workbench-kit/charts', replacement: path.join(repoRoot, 'packages/workbench-kit/src/charts.tsx') },
      { find: '@soundworkbench/workbench-kit/runtime', replacement: path.join(repoRoot, 'packages/workbench-kit/src/runtime.ts') },
      { find: '@soundworkbench/workbench-kit/blueprint.css', replacement: path.join(repoRoot, 'packages/workbench-kit/src/blueprint/blueprint.css') },
      { find: '@soundworkbench/workbench-kit/blueprint', replacement: path.join(repoRoot, 'packages/workbench-kit/src/blueprint/index.ts') },
      { find: '@soundworkbench/workbench-kit/records.css', replacement: path.join(repoRoot, 'packages/workbench-kit/src/records.css') },
      { find: '@soundworkbench/workbench-kit/records', replacement: path.join(repoRoot, 'packages/workbench-kit/src/records.tsx') },
      { find: '@soundworkbench/workbench-kit/showcase.css', replacement: path.join(repoRoot, 'packages/workbench-kit/src/showcase.css') },
      { find: '@soundworkbench/workbench-kit/showcase', replacement: path.join(repoRoot, 'packages/workbench-kit/src/showcase.tsx') },
      { find: '@soundworkbench/workbench-kit', replacement: path.join(repoRoot, 'packages/workbench-kit/src/index.tsx') },
    ],
  },
  build: {
    outDir: path.join(__dirname, 'dist'),
    assetsDir: 'wb-assets',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        entryFileNames: 'wb-assets/[name]-[hash].js',
        chunkFileNames: 'wb-assets/[name]-[hash].js',
        assetFileNames: 'wb-assets/[name]-[hash][extname]',
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (
            normalized.includes('/node_modules/lucide-react/') ||
            normalized.includes('/.pnpm/lucide-react@')
          ) {
            return 'vendor-lucide';
          }
          return undefined;
        },
      },
    },
  },
});
