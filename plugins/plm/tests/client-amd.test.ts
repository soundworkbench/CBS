import { createHash } from 'node:crypto';
import { deployment, shellProviders } from './amd-host';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { transformSync } from 'esbuild';
import * as React from 'react';
import { SCOPED_WORKBENCH_CSS } from '../src/client/styles/base.theme';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from '../src/client/styles/overrides.theme';
import { RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { describe, expect, it, vi } from 'vitest';

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const CLIENT_BUNDLE_PATH = path.join(PLUGIN_ROOT, 'dist/client/index.js');
const EXTERNAL_VERSION_PATH = path.join(PLUGIN_ROOT, 'dist/externalVersion.js');
const OCCT_JS_ASSET_PATH = path.join(PLUGIN_ROOT, 'dist/client/assets/occt-import-js.js');
const OCCT_WASM_ASSET_PATH = path.join(PLUGIN_ROOT, 'dist/client/assets/occt-import-js.wasm');
const SAMPLE_STEP_PATH = path.join(PLUGIN_ROOT, 'dist/server/data/sample-demo-x1.step');
const SAMPLE_DEMODAQ_STEP_PATH = path.join(PLUGIN_ROOT, 'dist/server/data/sample-demo-daq.step');
const SAMPLE_DEMO_A1_STEP_PATH = path.join(PLUGIN_ROOT, 'dist/server/data/sample-demo-a1.step');
const PACKAGE_JSON_PATH = path.join(PLUGIN_ROOT, 'package.json');

const chunkDir = path.join(PLUGIN_ROOT, 'dist/client/chunks');
const chunkFiles = readdirSync(chunkDir).sort();
const chunks = chunkFiles.map(name => readFileSync(path.join(chunkDir, name), 'utf8'));
const allCode = [readFileSync(CLIENT_BUNDLE_PATH, 'utf8'), ...chunks].join('\n');
const pkg = '@soundworkbench/plugin-plm';

describe('@soundworkbench/plugin-plm Client UMD + Named AMD Bundle', () => {
  it('injects the full scoped theme and select rules in source order after CSS compression', () => {
    const styles = new Map<string, string>();
    const document = {
      createElement: () => ({}),
      getElementById: () => null,
      head: {
        querySelector: () => null,
        appendChild: (style: HTMLStyleElement) => styles.set(style.id, style.textContent!),
      },
    };
    const self: Record<string, Record<string, () => void>> = {};
    vm.runInNewContext(readFileSync(path.join(chunkDir, 'shared-base-theme.js'), 'utf8'), { self, document });
    // The split module minifies export names. Only injectWorkbenchStyles takes no arguments.
    const theme = self[pkg + '/dist/client/chunks/shared-base-theme'];
    const inject = Object.values(theme).find(fn => typeof fn === 'function' && fn.length === 0);
    expect(inject).toBeDefined();
    inject!();

    const compact = (css: string) => transformSync(css, { loader: 'css', minifyWhitespace: true, charset: 'utf8' }).code;
    expect(compact(styles.get('swb-rd-workbench-styles')!)).toBe(
      compact(SCOPED_WORKBENCH_CSS + '\n' + SCOPED_PLUGIN_OVERRIDES_CSS),
    );
    expect(styles.get('swb-rd-select-styles')).toBe(
      compact(readFileSync(path.join(PLUGIN_ROOT, 'src/client/styles/select.css'), 'utf8')),
    );
  });

  it('embeds both collection and record styles without a host-relative CSS import', () => {
    const records = chunks.find(chunk => chunk.includes('swb-rd-kit-records-styles'));
    expect(records).toContain('.sw-rc-tree{');
    expect(records).toContain('.sw-cv-toolbar');
    expect(records).toContain('.sw-rc-section{');
    expect(records).not.toContain('collection-view.css');
  });

  it('verifies every chunk digest, byte limit, static closure and lazy dependency', () => {
    const meta = JSON.parse(readFileSync(path.join(PLUGIN_ROOT, '.client-meta.json'), 'utf8'));
    const entry = 'dist/client/index.js';
    const paths = [entry, ...chunkFiles.map(name => 'dist/client/chunks/' + name)];
    expect(chunkFiles.length).toBeLessThanOrEqual(145);
    expect(Object.keys(meta.files).sort()).toEqual([...paths].sort());
    const seen = new Set<string>();
    function visit(file: string, lazy: boolean) {
      if (seen.has(file)) return;
      seen.add(file);
      const record = meta.files[file];
      expect(record, file).toBeDefined();
      const bytes = readFileSync(path.join(PLUGIN_ROOT, file));
      expect(bytes.length).toBeLessThanOrEqual(384 * 1024);
      expect(record.bytes).toBe(bytes.length);
      expect(record.sha256).toBe(createHash('sha256').update(bytes).digest('hex'));
      for (const child of lazy ? [...record.imports, ...record.deferred] : record.imports) visit(child, lazy);
    }
    visit(entry, false);
    visit('dist/client/chunks/application.js', false);
    visit('dist/client/chunks/product-cockpit-bundle.js', false);
    expect([...seen].sort()).toEqual([...meta.initial].sort());
    const first = [...seen].reduce((sum, k) => sum + meta.files[k].bytes, 0);
    expect(first).toBeLessThanOrEqual(384 * 1024);
    expect(first).toBeLessThanOrEqual(358_000);
    expect(meta.first).toBe(first);
    expect([...seen].flatMap(k => meta.files[k].external)).not.toContain('three');
    seen.clear();
    visit(entry, true);
    expect([...seen].sort()).toEqual([...paths].sort());
  });

  it('exposes exact dist/externalVersion.js matching NocoBase 2.2.57 container', () => {
    const extVer = require(EXTERNAL_VERSION_PATH);
    expect(extVer).toEqual({
      react: '18.2.0',
      'react-dom': '18.2.0',
      antd: '5.24.2',
      '@nocobase/client': '2.2.57',
    });
  });

  it.each([true, false])('shell enabled %s loads via real AMD define(id, deps, factory) with zero bundled React and registers routes/blocks', async (shellEnabled) => {
    const bundleCode = allCode;

    // Confirm ZERO bundled React runtime internals or unregistered react/jsx-runtime
    expect(bundleCode).not.toContain('REACT_ELEMENT_TYPE');
    expect(bundleCode).not.toContain('SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED');
    expect(bundleCode).not.toContain('react/jsx-runtime');

    // Confirm CSS scoping under .cry-rd-root (no global html, body or :root leaks)
    expect(bundleCode).toContain('.cry-rd-root');
    expect(bundleCode).toContain('swb-rd-workbench-styles');

    let capturedId: string | null = null;
    let capturedDeps: string[] | null = null;
    let exportedModule: any = null;

    class MockNocoBaseClientPlugin {
      app: any;
      options: any;
      constructor(options: any, app: any) {
        this.options = options;
        this.app = app;
      }
    }

    const mockDeps: Record<string, any> = {
      react: React,
      'react-dom': {
        createPortal: (n: any) => n,
      },
      antd: {
        Button: () => null,
        Tooltip: () => null,
      },
      '@nocobase/client': {
        Plugin: MockNocoBaseClientPlugin,
        useAPIClient: () => ({ request: async () => ({ data: {} }) }),
      },
    };

    const factories = new Map<string, {deps: string[]; factory: (...args: any[]) => any}>();
    const defineStub = Object.assign(
      (id: string, deps: string[], factory: (...args: any[]) => any) => {
        if (factories.has(id)) throw Error('Duplicate definition ' + id);
        factories.set(id, { deps, factory });
      }, { amd: true });
    const shell = { getSnapshot: () => [], register: vi.fn() };
    const { root, paths, base, reset } = deployment();
    const sandbox: Record<string, any> = {
      define: defineStub, self: root, window: shellEnabled ? { __SW_WORKBENCH_SHELL__: shell } : {},
      console, URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    };
    vm.runInNewContext(bundleCode, sandbox, { filename: 'dist/client/index.js' });
    const ids = chunkFiles.map(name => pkg + '/dist/client/chunks/' + name.replace(/\.js$/, ''));
    expect([...factories.keys()]).toEqual([pkg, ...ids]);
    const loaded = new Map<string, any>();
    const host: Record<string, any> = { ...mockDeps, ...shellProviders() };
    const requests: string[] = [];
    let failFirst = true;
    function load(id: string): any {
      if (Object.hasOwn(host, id)) return host[id];
      if (id === 'require') return (names: string[], ok: (...args: any[]) => void, fail: (err: unknown) => void) => {
        requests.push(...names);
        if (failFirst) {
          failFirst = false;
          fail(Object.assign(Error('Temporary load failure'), { requireModules: [pkg + '/dist/client/chunks/runtime', 'react'] }));
          return;
        }
        try { ok(...names.map(load)); } catch (err) { fail(err); }
      };
      if (loaded.has(id)) return loaded.get(id);
      const record = factories.get(id);
      if (!record) throw Error('Unknown dependency ' + id);
      const result = record.factory(...record.deps.map(load));
      loaded.set(id, result);
      return result;
    }
    capturedId = [...factories.keys()][0]!;
    capturedDeps = [...new Set([...factories.values()].flatMap(({ deps }) => deps))]
      .filter(id => id !== 'require' && !ids.includes(id));
    exportedModule = load(pkg);
    expect(capturedId).toBe(pkg);
    expect(capturedDeps.sort()).toEqual(['react', 'react-dom', 'antd', '@nocobase/client',
      '@soundworkbench/plugin-workbench-shell'].sort());
    expect([...loaded.keys()].some(key => /viewer|timesheet-view|ipd-ops|projects-view/.test(key))).toBe(false);
    const roadmap = ids.find(key => key.endsWith('/projects-view'))!;
    expect(load(roadmap).ProjectsView).toBeTypeOf('function');
    expect(load(roadmap)).toBe(load(roadmap));
    expect(exportedModule).toBeTruthy();

    const PluginClass = exportedModule.default ?? exportedModule;
    expect(typeof PluginClass).toBe('function');

    const routes: Array<{ name: string; path: string }> = [];
    const components: Record<string, any> = {};
    const initializerGroups: Array<{ name: string; item: any }> = [];
    const pinnedPlugins: any[] = [];
    const settingsPages: Array<{ name: string; options: any }> = [];

    const mockApp = {
      router: {
        add(name: string, route: any) {
          routes.push({ name, path: route.path });
        },
      },
      addComponents(map: Record<string, any>) {
        Object.assign(components, map);
      },
      schemaInitializerManager: {
        get(name: string) {
          if (name === 'page:addBlock') {
            return {
              add(groupName: string, item: any) {
                initializerGroups.push({ name: groupName, item });
              },
            };
          }
          return undefined;
        },
      },
      addPinnedPlugin(item: any) {
        pinnedPlugins.push(item);
      },
      pluginSettingsManager: {
        add(name: string, options: any) {
          settingsPages.push({ name, options });
        },
      },
    };

    expect(Object.keys(paths).sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const url = new URL(paths[id]!);
      const filename = id.split('/').pop() + '.js';
      expect(url.origin).toBe(root.location.origin);
      expect(url.pathname).toBe(base + 'chunks/' + filename);
      expect(url.searchParams.get('hash')).toBe('demo');
      expect(url.searchParams.get('wb')).toBe(createHash('sha256').update(readFileSync(path.join(chunkDir, filename))).digest('hex'));
    }
    expect(requests).toHaveLength(0);
    const pluginInstance = new PluginClass({}, mockApp);
    const request = pluginInstance.load();
    const concurrent = pluginInstance.load();
    await expect(Promise.all([request, concurrent])).rejects.toThrow('Temporary load failure');
    const prefix = pkg + '/dist/client/chunks/';
    expect(requests).toEqual([prefix + 'application']);
    expect(reset).toEqual([prefix + 'application', prefix + 'runtime']);
    await pluginInstance.load();
    expect(requests).toEqual([prefix + 'application', prefix + 'application']);
    for (const id of ['viewer', 'renderer', 'core', 'addons']) expect(loaded.has(prefix + id)).toBe(false);
    expect(load(prefix + 'viewer').Plm3dViewerModal).toBeTypeOf('function');
    const core = load(prefix + 'core');
    const renderer = load(prefix + 'renderer');
    const addons = load(prefix + 'addons');
    expect(renderer.WebGLRenderer).toBeTypeOf('function');
    expect(renderer.Vector3).toBe(core.Vector3);
    expect(addons.OrbitControls.prototype).toBeInstanceOf(core.Controls);
    expect(new addons.STLLoader()).toBeInstanceOf(core.Loader);
    expect(new addons.OBJLoader()).toBeInstanceOf(core.Loader);
    const obj = new addons.OBJLoader().parse('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3');
    expect(obj.children[0].geometry).toBeInstanceOf(core.BufferGeometry);
    expect(obj.children[0].geometry.attributes.position.count).toBe(3);

    if (shellEnabled) {
      expect(shell.register).toHaveBeenCalledOnce();
      const [registration] = shell.register.mock.calls[0]!;
      expect(registration).toMatchObject({ id: 'rd', basePath: '/plm', legacyPaths: ['/rd', '/rd-workbench'] });
      expect(registration).toEqual(RD_SHELL_DOMAIN);
      expect(registration).not.toHaveProperty('searchAdapter');
      expect(registration).not.toHaveProperty('pendingCountAdapter');
    } else {
      expect(shell.register).not.toHaveBeenCalled();
    }
    expect(routes).toEqual([
      { name: 'plm-shell', path: '/plm' },
      { name: 'plm-shell-subpath', path: '/plm/*' },
      { name: 'rd-shell', path: '/rd' },
      { name: 'rd-shell-subpath', path: '/rd/*' },
      { name: 'rd-workbench', path: '/rd-workbench' },
      { name: 'rd-workbench-tab', path: '/rd-workbench/:tab' },
      { name: 'rd-workbench-subpath', path: '/rd-workbench/*' },
    ]);
    expect(Object.keys(components).sort()).toEqual([
      'RdCreateProjectWizard', 'RdTrGatePanel', 'RdEditableNodeDrawer', 'RdIntelIntakePanel',
      'RdDualSourceSelectorPanel', 'RdPartDetailPage', 'RdInsightRecommendationsPanel', 'RdGtmHubView',
      'RdBomRollupPanel',
      'RdBomSubstitutePanel',
      'RdCapacityBaselinePanel',
      'RdEscalationCenterPanel',
      'RdCommercialLoopPanel',
      'RdDraftEbomEditorView',
      'RdDrawingDiffWorkbench',
      'RdEcnImpactPanel',
      'RdTasksWbsView',
      'RdCommandPaletteModal',
      'RdWorkboxView',
      'RdParametricSearchPanel',
      'RdDfmeaSection',
      'RdFirmwareBomPanel',
      'RdDocRmaPilotPanel',
      'RdDrawingPackagesView',
      'RdPartEngineeringEditor',
      'RdLabMetricsSection',
      'RdTimesheetView',
      'RdFlowBlock',
      'RdCbbTrlScorePanel',
      'RdQualityBulkImportModal',
      'RdPlanningBlock',
      'RdPlmBlock',
      'RdRoadmapBlock',
      'RdWorkbenchBlock',
    ].sort());
    for (const component of Object.values(components)) expect(component).toBeDefined();
    expect(initializerGroups.length).toBe(1);
    expect(initializerGroups[0]!.item.children.length).toBe(5);
    expect(pinnedPlugins.length).toBe(1);
    expect(settingsPages.length).toBe(1);

    const legacy = vi.fn((value: { settings?: unknown; menus: object[] }) => {
      if (value.settings || value.menus.some((menu) => 'children' in menu)) throw new Error('strict schema');
    });
    sandbox.window.__SW_WORKBENCH_SHELL__ = { getSnapshot: () => [], register: legacy };
    const add = vi.fn();
    await new PluginClass({}, { router: { add } }).load();
    expect(requests).toHaveLength(2);
    expect(legacy).toHaveBeenCalledTimes(2);
    expect(legacy.mock.calls[1]![0]).not.toHaveProperty('settings');
    expect(legacy.mock.calls[1]![0].menus.every((item) => !('children' in item))).toBe(true);
    expect(legacy.mock.calls[1]![0].menus).toEqual(RD_SHELL_DOMAIN.menus.map(({ key, label, path }) => ({ key, label, path })));
    expect(allCode).not.toMatch(/cs-tabs?-line/);
    expect(add).toHaveBeenCalledWith('plm-shell-subpath', expect.objectContaining({ path: '/plm/*' }));
    expect(add).toHaveBeenCalledWith('rd-shell-subpath', expect.objectContaining({ path: '/rd/*' }));
  });

  it('excludes native assets while checking pinned test dependencies, all 3 generated STEP samples, package version, and zero external CDN URLs', () => {
    const pkgJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8'));
    expect(pkgJson.version).toBe('2.2.80');

    expect(existsSync(OCCT_JS_ASSET_PATH)).toBe(false);
    expect(existsSync(OCCT_WASM_ASSET_PATH)).toBe(false);
    expect(statSync(require.resolve('occt-import-js/dist/occt-import-js.js')).size).toBeGreaterThan(20_000);
    expect(statSync(require.resolve('occt-import-js/dist/occt-import-js.wasm')).size).toBeGreaterThan(1_000_000);

    expect(existsSync(SAMPLE_STEP_PATH)).toBe(true);
    const stepText = readFileSync(SAMPLE_STEP_PATH, 'utf8');
    expect(stepText).toContain('ISO-10303-21;');
    expect(stepText).toContain('Block_x1_0');
    expect(stepText).toContain('Block_x1_1');

    expect(existsSync(SAMPLE_DEMODAQ_STEP_PATH)).toBe(true);
    const demoDaqText = readFileSync(SAMPLE_DEMODAQ_STEP_PATH, 'utf8');
    expect(demoDaqText).toContain('ISO-10303-21;');
    expect(demoDaqText).toContain('Block_daq_0');
    expect(demoDaqText).toContain('Block_daq_1');
    expect(demoDaqText).toContain('Block_daq_2');

    expect(existsSync(SAMPLE_DEMO_A1_STEP_PATH)).toBe(true);
    const demoA1Text = readFileSync(SAMPLE_DEMO_A1_STEP_PATH, 'utf8');
    expect(demoA1Text).toContain('ISO-10303-21;');
    expect(demoA1Text).toContain('Block_a1_0');
    expect(demoA1Text).toContain('Block_a1_1');
    expect(demoA1Text).toContain('Block_a1_2');

    const bundleCode = allCode;
    expect(bundleCode).not.toContain('/static/plugins/@soundworkbench/plugin-plm/dist/client/assets/');
    expect(bundleCode).toContain('__SWB_PLM_3D_ASSET_BASE__');
    expect(bundleCode).toContain('plm-drawer-3d-card');
    expect(bundleCode).toContain('plm-drawer-3d-empty');
    expect(bundleCode).toContain('ipd-cell-toggle-btn');
    expect(bundleCode).not.toContain('data-plm-schematic');
    expect(bundleCode).not.toContain('cdn.jsdelivr.net');
    expect(bundleCode).not.toContain('unpkg.com');
  });
});

it('resolves each named application icon from the distributed shell', () => {
  const root = path.join(PLUGIN_ROOT, 'src/client');
  const needed = new Set<string>();
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = readFileSync(path.join(root, file), 'utf8');
    for (const [, names] of code.matchAll(/import\s*\{([^{}]*)\}\s*from\s*['"]lucide-react['"]/g)) {
      for (const item of names.split(',')) {
        const [name] = item.trim().split(/\s/);
        if (name && name !== 'type') needed.add(name);
      }
    }
  }
  const icons = shellProviders()['lucide-react'];
  const missing = [...needed].sort().filter(name => !Object.hasOwn(icons, name) || !icons[name]);
  console.log('RD_SHELL_ICONS', JSON.stringify({ required: needed.size, missing }));
  expect(needed.size).toBeGreaterThanOrEqual(97);
  expect(missing).toEqual([]);
});

describe('RD shared archive-assets and theme variable contracts', () => {
  it('stores the 3 generated STEP single sources exclusively under archive-assets/server/data and keeps all 6 dist/server/data files byte-identical', () => {
    const stepFiles = ['sample-demo-a1.step', 'sample-demo-daq.step', 'sample-demo-x1.step'];
    const jsonFiles = ['dev-meegle-snapshot.json', 'dev-planning.json', 'dev-plm.json'];
    const digest = (filePath: string) => createHash('sha256').update(readFileSync(filePath)).digest('hex');

    for (const file of stepFiles) {
      const archiveAssetSrc = path.join(PLUGIN_ROOT, 'archive-assets/server/data', file);
      const legacySrc = path.join(PLUGIN_ROOT, 'src/server/data', file);
      const distFile = path.join(PLUGIN_ROOT, 'dist/server/data', file);
      expect(existsSync(archiveAssetSrc), archiveAssetSrc).toBe(true);
      expect(existsSync(legacySrc), 'duplicate STEP must not exist under src/server/data: ' + file).toBe(false);
      expect(existsSync(distFile), distFile).toBe(true);
      expect(digest(distFile)).toBe(digest(archiveAssetSrc));
    }

    for (const file of jsonFiles) {
      const jsonSrc = path.join(PLUGIN_ROOT, 'src/server/data', file);
      const duplicateArchiveAsset = path.join(PLUGIN_ROOT, 'archive-assets/server/data', file);
      const distFile = path.join(PLUGIN_ROOT, 'dist/server/data', file);
      expect(existsSync(jsonSrc), jsonSrc).toBe(true);
      expect(existsSync(duplicateArchiveAsset), 'neutral JSON belongs under src/server/data: ' + file).toBe(false);
      expect(existsSync(distFile), distFile).toBe(true);
      expect(digest(distFile)).toBe(digest(jsonSrc));
    }
  });

  it('maps accentSoft to --sw-accent-soft and validates default 6-color, synthetic 7-color, and invalid organization tokens via buildWorkbenchPlugin', async () => {
    const { RD_THEME_VARIABLES } = (await import(
      pathToFileURL(path.join(PLUGIN_ROOT, 'scripts/build.mjs')).href
    )) as { RD_THEME_VARIABLES: Record<string, string> };
    const { buildWorkbenchPlugin } = (await import(
      pathToFileURL(path.resolve(PLUGIN_ROOT, '../../scripts/build-workbench-plugin.mjs')).href
    )) as { buildWorkbenchPlugin: (location: URL, options: Record<string, unknown>) => Promise<void> };

    expect(RD_THEME_VARIABLES).toEqual({
      accent: '--sw-accent',
      accentSoft: '--sw-accent-soft',
      surface: '--sw-surface',
      mutedSurface: '--sw-muted-surface',
      text: '--sw-text',
      mutedText: '--sw-muted-text',
      border: '--sw-border',
    });

    const defaultOrg = JSON.parse(
      readFileSync(path.resolve(PLUGIN_ROOT, '../../org/default/organization.json'), 'utf8'),
    );
    const runProbe = async (tokens: Record<string, unknown>) => {
      const scratch = mkdtempSync(path.join(os.tmpdir(), 'rd-theme-vars-'));
      try {
        const pluginDir = path.join(scratch, 'plugins/plm-theme-probe');
        mkdirSync(path.join(scratch, 'org/default'), { recursive: true });
        mkdirSync(path.join(pluginDir, 'src/client'), { recursive: true });
        mkdirSync(path.join(pluginDir, 'src/server'), { recursive: true });
        mkdirSync(path.join(pluginDir, 'scripts'), { recursive: true });
        writeFileSync(
          path.join(scratch, 'org/default/organization.json'),
          JSON.stringify({ ...defaultOrg, theme: { ...defaultOrg.theme, tokens } }),
        );
        writeFileSync(
          path.join(pluginDir, 'package.json'),
          JSON.stringify({ name: '@soundworkbench/plugin-plm-theme-probe', version: '1.0.0' }),
        );
        writeFileSync(path.join(pluginDir, 'src/client/styles.css'), '/* probe */\n');
        writeFileSync(path.join(pluginDir, 'src/client/index.tsx'), "import css from 'rd-theme';\nexport default css;\n");
        writeFileSync(path.join(pluginDir, 'src/server/index.ts'), 'export default class Probe {}\n');
        await buildWorkbenchPlugin(pathToFileURL(path.join(pluginDir, 'scripts/build.mjs')), {
          scope: '.cry-rd-root',
          cssModule: 'rd-theme',
          useAntd: true,
          variables: RD_THEME_VARIABLES,
        });
        return readFileSync(path.join(pluginDir, 'dist/client/index.js'), 'utf8');
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    };

    // 1. Default 6-color organization tokens (no accentSoft)
    const sixColorJs = await runProbe(defaultOrg.theme.tokens);
    expect(sixColorJs).toContain('--sw-accent:#6941c6');
    expect(sixColorJs).toContain('--sw-border:#d6dfe9');
    expect(sixColorJs).not.toContain('--sw-accent-soft:');

    // 2. Synthetic 7-color organization tokens (with accentSoft)
    const sevenColorJs = await runProbe({ ...defaultOrg.theme.tokens, accentSoft: '#f4ebff' });
    expect(sevenColorJs).toContain('--sw-accent:#6941c6');
    expect(sevenColorJs).toContain('--sw-accent-soft:#f4ebff');

    // 3. Invalid inputs (unknown token key & malformed hex value) must be rejected
    await expect(runProbe({ ...defaultOrg.theme.tokens, unknownToken: '#112233' })).rejects.toThrow(
      'Invalid organization color token: unknownToken',
    );
    await expect(runProbe({ ...defaultOrg.theme.tokens, accentSoft: 'red;body{display:none}' })).rejects.toThrow(
      'Invalid organization color token: accentSoft',
    );
  });
});
