import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';
import { host, ui, shared, budget, auditBundle, createPluginChunkLoader } from '../../../packages/workbench-kit/runtime.mjs';

import { chunkDir, declaredArchive, limits, sha256 } from '../../../scripts/plugin-archive.mjs';

const plugin = fileURLToPath(new URL('..', import.meta.url));

const manifest = JSON.parse(await readFile(path.join(plugin, 'package.json'), 'utf8'));
export const hostVersions = { react: '18.2.0', 'react-dom': '18.2.0', '@nocobase/client': '2.2.57' };
const hostModules = [...host, ...shared];
const scope = '.wb-plan-root';
const forbidden = /(?:^|\/)node_modules\/(?:react|react-dom|antd|@nocobase\/client|@heroui\/[^/]+|echarts|recharts|@reactodia\/[^/]+|ag-grid-enterprise|ag-charts-enterprise)(?:\/|$)/;
export const maxClientBytes = budget.default;

export function verifyClient(meta, chunk = false) {
  for (const [name, input] of Object.entries(meta.inputs)) {
    if (forbidden.test(name) || (/\.json$/i.test(name) && input.bytes > 100_000)) {
      throw new Error(`Unexpected client bundle input: ${name}`);
    }
  }
  for (const item of Object.values(meta.outputs).flatMap((output) => output.imports)) {
    if (item.external && !hostModules.includes(item.path) && !(chunk && item.path === manifest.name)) throw new Error(`Unknown browser external: ${item.path}`);
  }
}

const scopedAtRules = new Set(['media', 'supports', 'layer', 'container', 'starting-style']);

export function verifyStyles(css) {
  const parsed = postcss.parse(css);
  parsed.walkAtRules((rule) => {
    if (!scopedAtRules.has(rule.name)) throw new Error(`Unexpected planning CSS at-rule: @${rule.name}`);
  });
  parsed.walkDecls((declaration) => {
    if (declaration.parent.type !== 'rule') throw new Error(`Unscoped planning CSS declaration: ${declaration.prop}`);
  });
  parsed.walkRules((rule) => {
    selectorParser((selectors) => {
      selectors.each((selector) => {
        const first = selector.first;
        const combinator = selector.nodes.find((node) => node.type === 'combinator');
        if (first?.type !== 'class' || first.value !== scope.slice(1) || ['+', '~', '||'].includes(combinator?.value)) {
          throw new Error(`Unscoped planning CSS selector: ${selector}`);
        }
      });
    }).processSync(rule.selector, { lossless: false });
  });
}

export function scopeCss(css, boundary = scope) {
  const root = postcss.parse(css);
  root.walkAtRules((rule) => {
    if (['import', 'font-face', 'property', 'namespace', 'page', 'counter-style'].includes(rule.name) || rule.name.endsWith('keyframes')) rule.remove();
  });
  root.walkRules((rule) => {
    rule.selector = selectorParser((selectors) => {
      selectors.each((selector) => {
        const first = selector.first;
        if (first?.type === 'class' && first.value === boundary.slice(1)) return;
        const anchor = selectorParser.className({ value: boundary.slice(1) });
        if (first?.type === 'pseudo' && first.value === ':root') first.replaceWith(anchor);
        else if (first?.type === 'attribute' && first.attribute === 'data-theme') selector.prepend(anchor);
        else selector.prepend(selectorParser.combinator({ value: ' ' })).prepend(anchor);
      });
    }).processSync(rule.selector);
  });
  return root.toString();
}

// The standalone entry has no shell ancestor to supply the kit theme.
async function standaloneTheme() {
  const source = await readFile(new URL('../../../packages/workbench-kit/src/theme.css', import.meta.url), 'utf8');
  const theme = postcss.parse(source);
  const rules = [];
  theme.walkRules(rule => {
    if (!rule.selector.includes('.sw-workbench-root')) return;
    const dark = rule.selector.includes('[data-theme="dark"]');
    const selector = scope + '[data-layout="standalone"]' + (dark ? '[data-theme="dark"]' : '');
    const local = rule.clone({ selector });
    local.walkDecls(decl => {
      if (decl.value === 'var(--sw-accent)') decl.value = 'var(--sw-accent, Highlight)';
    });
    rules.push(local.toString());
  });
  return rules.join('\n');
}

export async function planningStyles() {
  const files = ['tokens.css', 'organization-tokens.css', 'styles.css'];
  // Resolve local kit imports before scopeCss removes any remaining @import rules.
  const [records, ...sheets] = await Promise.all([
    build({
      absWorkingDir: plugin, entryPoints: ['../../packages/workbench-kit/src/records.css'],
      bundle: true, write: false, charset: 'utf8',
    }),
    ...files.map(async (file) => {
      try { return await readFile(path.join(plugin, 'src/client', file), 'utf8'); }
      catch (error) {
        if (file === 'organization-tokens.css' && error.code === 'ENOENT') return '';
        throw error;
      }
    }),
  ]);
  const scoped = scopeCss([await standaloneTheme(), records.outputFiles[0].text, ...sheets].join('\n'));
  verifyStyles(scoped);
  return scoped;
}

function wrapClient(code, hostModules, moduleId, fingerprints) {
  const args = hostModules.map((_, index) => `host${index}`);
  const modules = hostModules.map((name, index) => `${JSON.stringify(name)}:${args[index]}`);
  const cjs = hostModules.map((name) => `require(${JSON.stringify(name)})`);
  const globals = ['root.React', 'root.ReactDOM', 'root.NocoBaseClient', ...hostModules.slice(host.length).map(id => 'root[' + JSON.stringify(id) + ']')];
  const name = JSON.stringify(moduleId);
  const usesUi = hostModules.some((dep) => ui.includes(dep));
  const shellModule = manifest.name.split('/')[0] + '/plugin-workbench-shell';
  const directModules = usesUi ? hostModules.filter((dep) => !ui.includes(dep)) : hostModules;
  const amdModules = usesUi ? [...directModules.slice(0, host.length), shellModule, ...directModules.slice(host.length)] : hostModules;
  const amdDeps = fingerprints ? ['require', ...amdModules] : amdModules;
  let amdFactory = 'factory';
  if (usesUi || fingerprints) {
    const shellIdx = amdDeps.indexOf(shellModule);
    const forward = hostModules.map((dep) =>
      ui.includes(dep) ? 'r[' + JSON.stringify(dep) + ']' : 'arguments[' + amdDeps.indexOf(dep) + ']');
    const loader = fingerprints
      ? ',(' + createPluginChunkLoader.toString() + ')(root,entryUrl,' + name + ',' + JSON.stringify(fingerprints) + ',arguments[0])'
      : '';
    const runtimeVar = usesUi ? 'var r=arguments[' + shellIdx + ']&&arguments[' + shellIdx + '].sharedRuntime||{};' : '';
    amdFactory = 'function(){' + runtimeVar + 'return factory(' + forward.join(',') + loader + ');}';
  }
  return `(function(root,factory){
var entryUrl=root.document?.currentScript?.src;
if(typeof define==="function"&&define.amd){define(${name},${JSON.stringify(amdDeps)},${amdFactory});}
else if(typeof module==="object"&&module.exports){module.exports=factory(${cjs});}
else{root[${name}]=factory(${globals});}
})(typeof self!=="undefined"?self:this,function(${args},__loadChunk){
var hosts={${modules}};function require(id){if(Object.hasOwn(hosts,id))return hosts[id];throw new Error("Missing host dependency: "+id);}
var module={exports:{}};var exports=module.exports;
${code}
return module.exports;});\n`;
}

export async function buildPlanning(dist = path.join(plugin, 'dist')) {
  const css = await planningStyles();
  await rm(dist, { recursive: true, force: true });
  await mkdir(path.join(dist, 'client'), { recursive: true });
  await build({
    absWorkingDir: plugin,
    entryPoints: [
      'src/server/index.ts',
      'src/server/migrations/202612110001-create-planning.ts',
      'src/server/migrations/202612110002-track-imported-rows.ts',
      'src/server/migrations/202612110003-annual-review.ts',
      'src/server/migrations/202612110004-annual-views.ts',
    ],
    outdir: path.join(dist, 'server'), outbase: 'src/server',
    platform: 'node', minify: true, target: 'node22', format: 'cjs', bundle: true,
    external: ['@nocobase/*', ...hostModules], legalComments: 'eof',
  });
  async function compile(entry, id, fingerprints) {
    const client = await build({
      absWorkingDir: plugin, entryPoints: [entry], bundle: true, write: false, metafile: true,
      platform: 'browser', target: 'es2022', format: 'cjs', jsx: 'transform', minify: true, external: hostModules,
      define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'eof',
      plugins: [{
        name: 'planning-build-inputs',
        setup(builder) {
          if (id) {
            // One API context for the entry and every delayed panel.
            builder.onResolve({ filter: /^\.\.\/api$/ }, () => ({ path: manifest.name, external: true }));
          } else {
            builder.onResolve({ filter: /^@soundworkbench\/workbench-kit\/chunk-loader$/ }, () =>
              ({ path: 'loader', namespace: 'planning-build' }));
          }
          const inputs = {
            loader: 'export const loadPluginChunk = __loadChunk;',
            '@planning/scoped-css': `export default ${JSON.stringify(css)}`,
            'react/jsx-runtime': 'import React from "react"; export const Fragment=React.Fragment; export const jsx=(type, props, key)=>React.createElement(type,key===undefined?props:{...props,key}); export const jsxs=jsx;',
          };
          builder.onResolve({ filter: /^(?:@planning\/scoped-css|react\/jsx-runtime)$/ }, ({ path: name }) => ({ path: name, namespace: 'planning-build' }));
          builder.onLoad({ filter: /.*/, namespace: 'planning-build' }, ({ path: name }) => ({ contents: inputs[name] }));
        },
      }],
    });
    verifyClient(client.metafile, Boolean(id));
    const used = new Set(Object.values(client.metafile.outputs).flatMap(out => out.imports.map(entry => entry.path)));
    const modules = [...host, ...shared.filter(name => used.has(name))];
    if (used.has(manifest.name)) modules.push(manifest.name);
    // The trend and its wide tables can start fetching their shared providers together.
    if (id === 'targets') modules.push('ag-grid-react', 'ag-charts-community');
    const moduleId = id ? manifest.name + '/' + chunkDir + id : manifest.name;
    const wrapped = wrapClient(client.outputFiles[0].text, modules, moduleId, fingerprints);
    const bytes = Buffer.byteLength(wrapped);
    const issues = auditBundle(id ? 'chunk' : 'planning', client.metafile, bytes);
    if (issues.length) throw new Error(issues.join(', ') + ' (' + bytes + ' bytes)');
    return { wrapped, metafile: client.metafile, metadata: { inputs: client.metafile.inputs, bytes, sha256: sha256(wrapped) } };
  }

  const { entries } = declaredArchive(manifest);
  const chunks = {};
  const fingerprints = {};
  let chunkBytes = 0;
  await mkdir(path.join(dist, 'client/chunks'), { recursive: true });
  for (const [id, entry] of entries) {
    const { wrapped, metadata } = await compile(entry, id);
    chunkBytes += metadata.bytes;
    if (chunkBytes > limits.chunkBytes) throw new Error('Client chunk total budget exceeded');
    chunks[id] = metadata;
    fingerprints[id] = metadata.sha256;
    await writeFile(path.join(dist, 'client/chunks', id + '.js'), wrapped);
  }
  const { wrapped, metafile, metadata } = await compile('src/client/index.tsx', null, fingerprints);
  if (dist === path.join(plugin, 'dist')) {
    await writeFile(path.join(plugin, '.client-meta.json'), JSON.stringify({ ...metadata, chunks }));
  }
  await writeFile(path.join(dist, 'organization.json'), await readFile(path.join(plugin, 'src/shared/default-organization.json')));
  const clientAsset = path.join(dist, 'client/index.js');
  await writeFile(clientAsset, wrapped);
  await chmod(clientAsset, 0o644);
  await writeFile(path.join(dist, 'externalVersion.js'), `module.exports = ${JSON.stringify(hostVersions, null, 2)};\n`);
  return { css, metafile, bytes: metadata.bytes, chunks };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { bytes } = await buildPlanning();
  console.log(`Built server CJS, named AMD/UMD client (${bytes} bytes), NocoBase external versions and migration`);
}
