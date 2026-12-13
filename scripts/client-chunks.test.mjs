import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { createPluginChunkLoader } from '../packages/workbench-kit/runtime.mjs';
import { buildWorkbenchPlugin, compileScopedStyles, extractTailwindCandidates } from './build-workbench-plugin.mjs';
import { checkBuiltClient } from './guard-fast.mjs';
import { chunkDir, limits, sha256, verifyPluginArchive } from './plugin-archive.mjs';

const packageName = '@soundworkbench/plugin-fixture';
const modulePrefix = packageName + '/' + chunkDir;
const origin = 'https://app.example.com';
const base = origin + '/application/static/plugins/' + packageName + '/dist/client/';
const mkdir = file => mkdirSync(file, { recursive: true });

function createFixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'chunk-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plugin = path.join(root, 'plugins/fixture');
  const manifest = {
    name: packageName,
    version: '1.0.0',
    files: ['dist', 'client.js', 'server.js', 'README.md', 'LICENSE'],
    clientChunks: { detail: 'src/client/detail.ts', vendor: 'src/client/vendor.ts' },
    archiveFiles: ['dist/THIRD_PARTY_NOTICES.md', 'dist/server/data/sample.step'],
  };
  function write(file, data, directory = plugin) {
    const destination = path.join(directory, file);
    mkdir(path.dirname(destination));
    writeFileSync(destination, data);
  }
  write('org/default/organization.json', '{"theme":{"tokens":{}}}', root);
  write('package.json', JSON.stringify(manifest));
  write('src/client/styles.css', '');
  write('src/client/index.tsx', 'export {loadPluginChunk} from "@soundworkbench/workbench-kit/chunk-loader";');
  write('src/client/detail.ts', 'export {createElement} from "react"; export {Tooltip} from "antd"; ' +
    'export {Page} from "@soundworkbench/workbench-kit"; export {default as workbench} from "fixture-vendor";');
  write('src/client/vendor.ts', 'export default 42;');
  write('src/server/index.ts', 'module.exports = {};');
  write('archive-assets/THIRD_PARTY_NOTICES.md', '# Synthetic notice\n');
  write('archive-assets/server/data/sample.step', 'ISO-10303-21;\nEND-ISO-10303-21;\n');
  for (const file of ['client.js', 'server.js', 'README.md', 'LICENSE']) write(file, 'Fixture contents\n');
  mkdir(path.join(plugin, 'scripts'));
  const build = (clientChunkAliases = { detail: { 'fixture-vendor': 'vendor' } }) =>
    buildWorkbenchPlugin(pathToFileURL(path.join(plugin, 'scripts/build.mjs')), {
    scope: '.fixture', variables: {}, cssModule: '@fixture/style', useAntd: true,
    clientChunkAliases,
  });
  const read = file => readFileSync(path.join(plugin, file));
  return { root, plugin, write, read, build, manifest };
}

test('deterministic builds preserve host AMD identities and guard every emitted file', async t => {
  const { root, plugin, write, read, build, manifest } = createFixture(t);
  const main = 'dist/client/index.js';
  const detail = chunkDir + 'detail.js';
  await build();
  assert.deepEqual(checkBuiltClient(plugin, 'fixture'), []);
  const pack = directory => {
    mkdir(directory);
    const filename = execFileSync('npm', ['pack', '--ignore-scripts', '--quiet', '--pack-destination', directory],
      { cwd: plugin, encoding: 'utf8', env: { ...process.env, npm_config_offline: 'true' } }).trim();
    return path.join(directory, filename);
  };
  const first = pack(path.join(root, 'first'));
  const summary = await verifyPluginArchive(first, { manifest });
  const before = [read(main), read(detail)];
  write(chunkDir + 'stale.js', 'outdated');
  assert(checkBuiltClient(plugin, 'fixture').includes('unexpected or missing client chunks'));
  await build();
  assert.deepEqual([read(main), read(detail)], before);
  assert.deepEqual(checkBuiltClient(plugin, 'fixture'), []);
  const second = pack(path.join(root, 'second'));
  assert.deepEqual(readFileSync(first), readFileSync(second));
  assert.deepEqual(await verifyPluginArchive(second, { manifest }), summary);

  const entries = new Map();
  const react = { createElement() {} };
  const antd = { Tooltip() {} };
  const kit = { Page() {} };
  const providers = new Map([['react', react], ['react-dom', {}], ['antd', antd], ['@nocobase/client', {}],
    ['@soundworkbench/plugin-workbench-shell', { sharedRuntime: { '@soundworkbench/workbench-kit': kit } }]]);
  const calls = [];
  const cleaned = [];
  const paths = new Map();
  let failure = true;
  const amd = Object.assign((ids, resolve, reject) => {
    calls.push(ids[0]);
    queueMicrotask(() => {
      if (failure) {
        failure = false;
        reject(Object.assign(new Error('script unavailable'), { requireModules: [ids[0], 'react'] }));
      } else {
        resolve(resolveModule(ids[0]));
      }
    });
  }, { config(config) {
    for (const [id, url] of Object.entries(config.paths)) paths.set(id, url);
  }, undef: id => cleaned.push(id) });
  function resolveModule(id) {
    if (id === 'require') return amd;
    if (providers.has(id)) return providers.get(id);
    if (!entries.has(id) && paths.has(id)) {
      const url = new URL(paths.get(id));
      assert.equal(url.pathname + url.search,
        base.slice(origin.length) + 'chunks/' + path.basename(id) + '.js?hash=native&wb=' + sha256(read(chunkDir + path.basename(id) + '.js')));
      vm.runInContext(read(chunkDir + path.basename(id) + '.js').toString(), context);
    }
    const { deps, factory } = entries.get(id);
    const value = factory(...deps.map(resolveModule));
    providers.set(id, value);
    return value;
  }
  const sandbox = {
    URL, requirejs: amd, location: { href: origin + '/application/route', origin },
    document: { currentScript: { src: base + 'index.js?hash=native' } },
    define: Object.assign((id, deps, factory) => {
      assert.equal(typeof id, 'string');
      assert(!entries.has(id));
      entries.set(id, { deps, factory });
    }, { amd: true }),
  };
  sandbox.self = sandbox;
  const context = vm.createContext(sandbox);
  vm.runInContext(read(main).toString(), context);
  sandbox.document.currentScript = null;
  assert.deepEqual([...entries.keys()], [packageName]);
  const { loadPluginChunk } = resolveModule(packageName);
  assert.deepEqual([...paths.keys()], [modulePrefix + 'detail', modulePrefix + 'vendor']);
  for (const id of ['../vendor', 'vendor.js', 'Vendor', 'toString', 'undeclared', 'vendor\n', 42]) {
    await assert.rejects(loadPluginChunk(id), /Undeclared plugin chunk/);
  }
  const failed = loadPluginChunk('detail');
  assert.equal(loadPluginChunk('detail'), failed);
  await assert.rejects(failed, /script unavailable/);
  assert.deepEqual(cleaned, [modulePrefix + 'detail']);
  const pending = loadPluginChunk('detail');
  assert.equal(loadPluginChunk('detail'), pending);
  const result = await pending;
  assert.equal(result.createElement, react.createElement);
  assert.equal(result.Tooltip, antd.Tooltip);
  assert.equal(result.Page, kit.Page);
  assert.equal(result.workbench, 42);
  assert.deepEqual(calls, [modulePrefix + 'detail', modulePrefix + 'detail']);
  assert.equal(await loadPluginChunk('detail'), result);

  const meta = JSON.parse(read('.client-meta.json'));
  meta.chunks.detail.inputs['node_modules/react/index.js'] = {};
  write('.client-meta.json', JSON.stringify(meta));
  assert(checkBuiltClient(plugin, 'fixture').some(error => error.includes('embedded-runtime')));
  write(detail, 'modified');
  assert(checkBuiltClient(plugin, 'fixture').some(error => error.includes('stale build metadata')));
});

test('rejects oversize entry and chunk during real bundling', async t => {
  const { write, build } = createFixture(t);
  write('src/client/index.tsx', 'export default "' + 'z'.repeat(limits.client) + '";');
  await assert.rejects(build(), /fixture: bundle-budget/);
  write('src/client/index.tsx', 'export default {};');
  write('src/client/vendor.ts', 'export default "' + 'z'.repeat(limits.chunk) + '";');
  await assert.rejects(build(), /vendor: bundle-budget/);
});

test('chunk aliases cannot override a host singleton', async t => {
  const { build } = createFixture(t);
  await assert.rejects(build({ detail: { react: 'vendor' } }), /Invalid client chunk alias/);
});

test('a legacy plugin rejects an unexpected chunk even without build metadata', t => {
  const { plugin, write } = createFixture(t);
  write('package.json', JSON.stringify({ name: packageName }));
  write(chunkDir + 'stray.js', 'outdated');
  assert.deepEqual(checkBuiltClient(plugin, 'fixture'), ['incomplete build or unexpected client chunks']);
});

test('public guard rejects native distribution assets even without build metadata', t => {
  const { plugin, write } = createFixture(t);
  for (const file of ['dist/client/assets/occt-import-js.js', 'dist/server/data/geometry.wasm',
    'dist/server/assets/diagram.html', 'dist/server/assets/media/image.webp', 'dist/client/assets/other.txt']) {
    write(file, 'unexpected');
    assert(checkBuiltClient(plugin, 'fixture').includes('native client assets are forbidden in public plugins'));
    rmSync(path.join(plugin, file));
  }
});

test('public guard compares the exact server data files for partial and complete builds', async t => {
  const { plugin, write, build } = createFixture(t);
  const stale = 'dist/server/data/nested/undeclared.json';
  write(stale, '{}');
  assert.deepEqual(checkBuiltClient(plugin, 'fixture'), [
    'unexpected or missing server data files', 'incomplete build or unexpected client chunks',
  ]);
  await build();
  assert.deepEqual(checkBuiltClient(plugin, 'fixture'), []);
  write(stale, '{}');
  assert.deepEqual(checkBuiltClient(plugin, 'fixture'), ['unexpected or missing server data files']);
  rmSync(path.join(plugin, stale));
  rmSync(path.join(plugin, 'dist/server/data/sample.step'));
  assert(checkBuiltClient(plugin, 'fixture').includes('unexpected or missing server data files'));
});

test('loader rejects another origin and paths outside the plugin static entry', async () => {
  const root = {
    requirejs: { config: () => assert.fail('Invalid URL registered AMD paths'), undef() {} },
    location: { href: origin, origin },
  };
  for (const source of [
    'https://' + 'another.example.org' + '/static/plugins/' + packageName + '/dist/client/index.js',
    origin + '/elsewhere/' + packageName + '/dist/client/index.js',
  ]) {
    const load = createPluginChunkLoader(root, source, packageName, { detail: 'a'.repeat(64) },
      () => assert.fail('Attempted invalid script load'));
    await assert.rejects(load('detail'), /Invalid plugin client asset URL/);
  }
});

test('chunk loader unwraps NocoBase 2.2.57 requirejs namespace object and rejects empty namespaces', async () => {
  const configured = [];
  const cleared = [];
  const realRequireJs = Object.assign((ids, resolve) => resolve({ ok: ids[0] }), {
    config(cfg) { configured.push(cfg); },
    undef(id) { cleared.push(id); },
  });
  const namespaceRoot = {
    location: { href: origin + '/application/route', origin },
    requirejs: { requirejs: realRequireJs, require: realRequireJs, define: Object.assign(() => {}, { amd: true }) },
  };
  assert.equal(typeof namespaceRoot.requirejs, 'object');
  const load = createPluginChunkLoader(namespaceRoot, base + 'index.js?hash=nb2257', packageName,
    { detail: 'a'.repeat(64) }, realRequireJs);
  assert.deepEqual(await load('detail'), { ok: modulePrefix + 'detail' });
  assert.equal(configured.length, 1);
  assert.equal(configured[0].paths[modulePrefix + 'detail'],
    base + 'chunks/detail.js?hash=nb2257&wb=' + 'a'.repeat(64));

  const brokenRoot = {
    location: { href: origin + '/application/route', origin },
    requirejs: {},
  };
  const brokenLoad = createPluginChunkLoader(brokenRoot, base + 'index.js', packageName,
    { detail: 'a'.repeat(64) }, realRequireJs);
  await assert.rejects(brokenLoad('detail'), /NocoBase RequireJS runtime is unavailable/);
});

test('consumer plugins load without 404 when registered before workbench-shell in concurrent AMD loading', async t => {
  const { write, read, build } = createFixture(t);
  write('src/client/index.tsx',
    'export {Page} from "@soundworkbench/workbench-kit"; export {loadPluginChunk} from "@soundworkbench/workbench-kit/chunk-loader";');
  await build();

  const mainSource = read('dist/client/index.js').toString();
  const detailSource = read(chunkDir + 'detail.js').toString();
  const vendorSource = read(chunkDir + 'vendor.js').toString();
  const entries = new Map();
  const shellId = '@soundworkbench/plugin-workbench-shell';
  const kit = { Page: () => 'ok' };
  const resolved = new Map([['react', { createElement() {} }], ['react-dom', {}], ['antd', { Tooltip() {} }], ['@nocobase/client', {}]]);
  const paths = new Map([[packageName, mainSource], [shellId, 'shell']]);
  const amd = Object.assign((ids, resolve, reject) => {
    try { resolve(resolveId(ids[0])); } catch (error) { reject(error); }
  }, {
    config(cfg) {
      for (const [id, url] of Object.entries(cfg.paths)) {
        paths.set(id, url.includes('/detail.js') ? detailSource : vendorSource);
      }
    },
    undef() {},
  });
  const sandbox = {
    URL,
    location: { href: origin + '/application/route', origin },
    document: { currentScript: { src: base + 'index.js?hash=race' } },
    requirejs: { requirejs: amd, require: amd, define: Object.assign(() => {}, { amd: true }) },
    define: Object.assign((id, deps, factory) => {
      // Simulate strict NocoBase RequireJS: any unmapped bare UI alias triggers an immediate 404.
      for (const dep of deps) {
        if (dep.startsWith('@soundworkbench/workbench-kit') || dep === 'lucide-react') {
          throw new Error('HTTP 404 /' + dep + '.js');
        }
      }
      entries.set(id, { deps, factory });
    }, { amd: true }),
  };
  sandbox.self = sandbox;
  const ctx = vm.createContext(sandbox);

  // Consumer plugin registers FIRST, before workbench-shell has been executed.
  vm.runInContext(mainSource, ctx);
  assert(entries.get(packageName).deps.includes(shellId));
  assert(!entries.get(packageName).deps.includes('@soundworkbench/workbench-kit'));

  // Shell registers LATER (as in pm:listEnabled arbitrary order).
  entries.set(shellId, { deps: [], factory: () => ({ sharedRuntime: { '@soundworkbench/workbench-kit': kit } }) });

  function resolveId(id) {
    if (id === 'require') return amd;
    if (resolved.has(id)) return resolved.get(id);
    if (!entries.has(id) && paths.has(id)) vm.runInContext(paths.get(id), ctx);
    const entry = entries.get(id);
    assert(entry, 'HTTP 404 /' + id + '.js');
    const value = entry.factory(...entry.deps.map(resolveId));
    resolved.set(id, value);
    return value;
  }

  const plugin = resolveId(packageName);
  assert.equal(plugin.Page, kit.Page);
  const detail = await plugin.loadPluginChunk('detail');
  assert.equal(detail.Page, kit.Page);
  assert.equal(detail.workbench, 42);
});

test('scoped Tailwind v4 rejects global preflight and isolates utilities and theme tokens inside the workbench container', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'scoped-tw-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(path.join(root, 'Panel.tsx'), `
    export const Panel = () => (
      <div className="flex items-center gap-2 rounded-md border border-border bg-popover text-popover-foreground data-[active=true]:bg-sidebar-accent group-data-[state=open]/collapsible:rotate-90" />
    );
  `);
  const tokens = extractTailwindCandidates('className="flex data-[active=true]:bg-sidebar-accent foo=bar"');
  assert(tokens.has('flex'));
  assert(tokens.has('data-[active=true]:bg-sidebar-accent'));
  assert(!tokens.has('foo=bar'));

  await assert.rejects(
    () => compileScopedStyles({ raw: '@import "tailwindcss";', base: process.cwd(), scope: '.sw-biz-root' }),
    /preflight is forbidden/i,
  );
  await assert.rejects(
    () => compileScopedStyles({ raw: '@import url("tailwindcss/preflight.css");', base: process.cwd(), scope: '.sw-biz-root' }),
    /preflight is forbidden/i,
  );
  await assert.rejects(
    () => compileScopedStyles({ raw: '@import "tailwindcss/preflight.css";', base: process.cwd(), scope: '.sw-biz-root' }),
    /preflight is forbidden/i,
  );

  const css = await compileScopedStyles({
    raw: '@import "./packages/workbench-kit/src/theme.css";\n@import "tailwindcss/utilities.css" source(none);',
    base: process.cwd(),
    scope: '.sw-shell-root',
    sourceDirs: [root],
    tokenDecls: ['--sw-accent:#6941c6', '--sw-surface:#ffffff'],
  });
  assert(css.includes(':is(.sw-shell-root,.sw-workbench-root) .flex{display:flex}'));
  assert(css.includes(':is(.sw-shell-root,.sw-workbench-root) .bg-popover{background-color:var(--popover)}'));
  assert(css.includes(':is(.sw-shell-root,.sw-workbench-root) .data-\\[active\\=true\\]\\:bg-sidebar-accent[data-active=true]{background-color:var(--sidebar-accent)}'));
  assert(css.includes('.sw-shell-root{--sw-accent:#6941c6;--sw-surface:#ffffff}'));
  assert(!css.includes('.sw-shell-root,.sw-workbench-root{--sw-accent:'), 'Light tokens must not override dark nested .sw-workbench-root');
  assert(!css.includes(':root,:host{'), 'Theme tokens must stay scoped to the container');
  assert(!css.includes('*,:before,:after,::backdrop{'), 'Fallback properties must stay scoped to the container');
});
