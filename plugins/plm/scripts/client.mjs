import { build, transformSync } from 'esbuild';
import { fileURLToPath } from "node:url";
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { auditBundle, budget, host, shared } from '../../../packages/workbench-kit/runtime.mjs';

const root = process.cwd();
const output = 'dist/client';
const entry = output + '/index.js';
const optional = ['three', 'three/examples/jsm/controls/OrbitControls.js',
  'three/examples/jsm/loaders/OBJLoader.js', 'three/examples/jsm/loaders/STLLoader.js'];
const externals = [...host, 'antd', ...shared, ...optional];

function compactCss(css, file) {
  const result = transformSync(css, {
    loader: 'css', sourcefile: file, minifyWhitespace: true, charset: 'utf8',
  });
  if (result.warnings.length) throw Error(`Invalid CSS in ${file}: ${result.warnings[0].text}`);
  return result.code;
}

// Store the repeated scope once and reconstruct the exact CSS at module load.
function themeExpression(css) {
  const scope = '.cry-rd-root';
  const literal = JSON.stringify(css);
  const joined = `${JSON.stringify(css.split(scope))}.join(${JSON.stringify(scope)})`;
  return joined.length < literal.length ? joined : literal;
}

export async function splitClient() {
  const active = path.resolve('../../org/active/organization.json');
  const config = existsSync(active) ? active : path.resolve('../../org/default/organization.json');
  const org = JSON.parse(readFileSync(config));
  return build({
    entryPoints: ['src/client/index.tsx'], bundle: true, splitting: true, outdir: output,
    chunkNames: 'chunks/[name]-[hash]', platform: 'browser', format: 'esm', target: 'es2020',
    charset: 'utf8', jsx: 'transform', minify: true, write: false, metafile: true,
    external: externals, define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'planning-endpoint',
      setup(builder) {
        // Compile the kit stylesheet as a text asset. The shell owns the kit runtime.
        const recordsFile = fileURLToPath(import.meta.resolve('@soundworkbench/workbench-kit/records.css'));
        builder.onResolve({ filter: /\/records\.css\?raw$/ }, ({ path: spec, resolveDir }) => {
          if (path.resolve(resolveDir, spec) === recordsFile + '?raw') {
            return { path: '@soundworkbench/workbench-kit/records.css?raw', namespace: 'styles' };
          }
        });
        builder.onLoad({ filter: /.*/, namespace: 'styles' }, async () => {
          // Inline local imports before injecting CSS text into the host document.
          const styles = await build({
            entryPoints: [recordsFile], bundle: true, write: false, metafile: true,
            minifyWhitespace: true, charset: 'utf8',
          });
          if (styles.warnings.length) throw Error(`Invalid kit CSS: ${styles.warnings[0].text}`);
          return {
            loader: 'text', contents: styles.outputFiles[0].text,
            watchFiles: Object.keys(styles.metafile.inputs).map(file => path.resolve(file)),
          };
        });
        builder.onLoad({ filter: /\.css$/ }, ({ path: file }) => ({
          loader: 'text', contents: compactCss(readFileSync(file, 'utf8'), file),
        }));
        // These generated themes contain only static CSS literals. Preserve
        // selector order and values while removing comments and whitespace.
        builder.onLoad({ filter: /\.theme\.ts$/ }, ({path: file}) => {
          const text = readFileSync(file, 'utf8');
          const contents = text.replace(/(const \w+ = )("[^\n]*"|\x60[^\x60]*\x60);/g, (_, prefix, literal) => {
            const css = literal.startsWith('"') ? JSON.parse(literal) : literal.slice(1,-1);
            if (css.includes('${')) throw Error('Expected static theme');
            return prefix + themeExpression(compactCss(css, file)) + ';';
          });
          return { loader:'ts', contents };
        });
        builder.onLoad({ filter: /org\/default\/organization\.json$/ }, () => ({
          loader: 'json', contents: JSON.stringify({ endpoints: { planningBaseUrl: org.endpoints?.planningBaseUrl } }),
        }));
      },
    }],
  });
}

// Name shared modules after their largest source, excluding raw styles so
// stylesheet size cannot change the declared AMD module ID.
function chunkId(meta) {
  const source = meta.entryPoint ?? Object.entries(meta.inputs)
    .filter(([file]) => !file.endsWith('.css?raw'))
    .sort((a,b) => b[1].bytesInOutput - a[1].bytesInOutput)[0]?.[0];
  if (!source) return 'shared-esm-helpers';
  if (source === 'src/client/index.tsx') return 'application';
  if (source.endsWith('/Plm3dViewerModal.tsx')) return 'viewer';
  const name = path.basename(source).replace(/\.[jt]sx?$/, '');
  const label = name === 'types' ? path.basename(path.dirname(source)) + '-types' : name === 'index' ? path.basename(path.dirname(source)) : name;
  const id = (meta.entryPoint ? '' : 'shared-') + label.replace(/([a-z0-9])([A-Z])/g,'$1-$2').replaceAll('.', '-').toLowerCase();
  // IDs and their .js paths must sort identically for the archive guard.
  return ['ipd', 'shared-ipd', 'shared-access-control', 'shared-overlay', 'shared-vault'].includes(id) ? id + '-main' : id;
}

export function prepareGraph(result) {
  const outputs = result.metafile.outputs;
  const ids = Object.fromEntries(Object.entries(outputs).map(([file, meta]) => [file, chunkId(meta)]));
  const modules = new Map();
  function add(id, source, aliases = {}, deferred = [], inputs = {}) {
    if (modules.has(id)) throw Error('Duplicate module ' + id);
    modules.set(id, {source, aliases, deferred, inputs});
  }
  add('runtime', 'let load; export function install(loader){load=loader} export function request(id){return load(id)}');
  for (const source of result.outputFiles) {
    const file = path.relative(root, source.path);
    const meta = outputs[file];
    const id = ids[file];
    const aliases = {};
    const lazy = new Map();
    for (const item of meta.imports) {
      if (item.external) {
        if (!externals.includes(item.path)) throw Error('Unexpected runtime ' + item.path);
        if (optional.includes(item.path)) aliases[item.path] = item.path === 'three' ? 'renderer' : 'addons';
        continue;
      }
      let spec = path.posix.relative(path.posix.dirname(file), item.path);
      if (!spec.startsWith('.')) spec = './' + spec;
      if (item.kind === 'dynamic-import') lazy.set(spec, ids[item.path]);
      else aliases[spec] = ids[item.path];
    }
    let code = source.text.replace(/\bimport\("([^"]+)"\)/g, (_, spec) => {
      if (!lazy.has(spec)) throw Error('Unknown deferred module ' + spec);
      return '__loadRD(' + JSON.stringify(lazy.get(spec)) + ')';
    });
    if (/\bimport\s*\(/.test(code)) throw Error('Unresolved dynamic import');
    if (lazy.size || id === 'application') aliases['rd-runtime'] = 'runtime';
    if (lazy.size) code = 'import {request as __loadRD} from "rd-runtime";\n' + code;
    if (id === 'application') code += '\nexport {install} from "rd-runtime";';
    add(id, code, aliases, [...new Set(lazy.values())], meta.inputs);
  }
  // Route every renderer and examples import through the same core instance.
  const threeRoot = path.dirname(fileURLToPath(import.meta.resolve('three')));
  const names = new Set();
  for (const file of [path.join(threeRoot, 'three.module.js'), ...optional.slice(1).map(s=>path.join(threeRoot,'../',s.slice(6)))]) {
    const source = readFileSync(file,'utf8');
    for (const [,list] of source.matchAll(/import\s*\{([^{}]*)\}\s*from\s*['"](?:three|\.\/three\.core\.js)['"]/g))
      for (const name of list.split(',')) if (name.trim()) names.add(name.trim().split(/\s/)[0]);
  }
  const viewer = new Set();
  for (const file of ['sceneEngine.ts', 'Plm3dViewerModal.tsx']) {
    const source = readFileSync('src/client/plm/viewer3d/' + file, 'utf8');
    for (const [,name] of source.matchAll(/\bTHREE\.(\w+)/g)) if (name !== 'WebGLRenderer') viewer.add(name);
  }
  add('core', 'export {' + [...new Set([...names,...viewer])].sort() + '} from ' + JSON.stringify(path.join(threeRoot, "three.core.js")) + ";");
  add('renderer', 'export {WebGLRenderer} from "three";export {' + [...viewer].sort() + '} from "rd-core";',
    {'./three.core.js':'core', 'rd-core':'core'});
  add('addons', optional.slice(1).map(spec=>'export {' + path.basename(spec,'.js') + '} from "' + spec + '";').join('\n'), {three:'core'});
  return modules;
}

export function declaration(modules) {
  return Object.fromEntries([...modules.keys()].sort().map(id => [id, 'src/client/compiled/' + id + '.js']));
}

export function recordGraph(plugin, modules, name) {
  const metaFile = path.join(plugin, '.client-meta.json');
  const metadata = JSON.parse(readFileSync(metaFile));
  const files = {};
  const pathOf = id => 'dist/client/chunks/' + id + '.js';
  function record(file, info, deferred) {
    const code = readFileSync(path.join(plugin, file), 'utf8');
    const deps = JSON.parse(code.match(/define\("[^"]+",(\[[^\]]*\]),/)[1]);
    files[file] = { bytes: info.bytes, sha256: info.sha256,
      imports: deps.filter(i => i.startsWith(name + '/')).map(i => i.slice(name.length + 1) + '.js'),
      deferred: deferred.map(pathOf), external: deps.filter(i => i !== 'require' && !i.startsWith(name + '/')) };
    const problems = auditBundle('chunk', info, info.bytes);
    if (problems.length) throw Error(file + ': ' + problems.join(', '));
  }
  record(entry, metadata, ['application']);
  for (const [id,item] of modules) {
    const info = metadata.chunks[id];
    Object.assign(info.inputs, item.inputs);
    record(pathOf(id), info, item.deferred);
  }
  const initial = new Set();
  function visit(file) {
    if (initial.has(file)) return;
    initial.add(file);
    files[file].imports.forEach(visit);
  }
  visit(entry);
  visit(pathOf('application'));
  visit(pathOf('product-cockpit-bundle'));
  const first = [...initial].reduce((n,file) => n + files[file].bytes, 0);
  console.log('RD bytes', { entry:metadata.bytes, first, max:Math.max(...Object.values(files).map(f => f.bytes)), chunks:modules.size });
  if (first > budget.default) throw Error('Initial client budget exceeded');
  writeFileSync(metaFile, JSON.stringify({...metadata, files, initial:[...initial], first}));
}
