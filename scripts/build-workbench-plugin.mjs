import { host, ui, shared, auditBundle, createPluginChunkLoader } from '../packages/workbench-kit/runtime.mjs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { compile } from '@tailwindcss/node';
import { build } from 'esbuild';
import { chunkDir, declaredArchive, limits, localMember, memberText, notice, sha256 } from './plugin-archive.mjs';
import { inspect } from './scan-hygiene.mjs';

export async function buildWorkbenchPlugin(location, {
  scope, variables, cssModule, useAntd = false, useRouter = false, serverExternals = [], clientChunkAliases = {},
}) {
  const plugin = fileURLToPath(new URL('..', location));
  const repository = path.resolve(plugin, '../..');
  const manifest = JSON.parse(await readFile(path.join(plugin, 'package.json'), 'utf8'));
  const { entries, extra } = declaredArchive(manifest);
  const chunkIds = new Set(entries.map(([id]) => id));
  const slug = path.basename(plugin);
  const shell = slug === 'workbench-shell';
  const hostModules = [host[0], host[1], ...(useAntd ? ['antd'] : []), host[2], ...(useRouter ? ['react-router-dom'] : [])];
  const peers = [...new Set([...hostModules, 'antd', '@nocobase/server', '@nocobase/database', ...serverExternals])];
  const dist = path.join(plugin, 'dist');
  const stylesFile = path.join(plugin, 'src/client/styles.css');

  async function findOrganization() {
    const locations = ['org/active/organization.json', 'org/default/organization.json'];
    for (const location of locations) {
      const file = path.join(repository, location);
      try {
        return { file, config: JSON.parse(await readFile(file, 'utf8')) };
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    throw new Error('Organization config is missing');
  }

  async function styles(config) {
    const names = variables;
    const values = Object.entries(config.theme.tokens).map(([key, value]) => {
      if (!Object.hasOwn(names, key) || typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value)) {
        throw new Error('Invalid organization color token: ' + key);
      }
      return names[key] + ':' + value;
    });
    const raw = await readFile(stylesFile, 'utf8');
    const tailwind = await compile(raw, { base: path.dirname(stylesFile), onDependency() {} });
    return tailwind.build([]) + '\n' + scope + '{' + values.join(';') + '}';
  }

  function wrapClient(code, hostModules, moduleId, fingerprints) {
    const names = hostModules.map((_, index) => 'dependency' + index);
    const dependencies = hostModules.map((name, index) => JSON.stringify(name) + ':' + names[index]);
    const cjs = hostModules.map((name) => 'require(' + JSON.stringify(name) + ')').join(',');
    const globalNames = { react: 'root.React', 'react-dom': 'root.ReactDOM', antd: 'root.antd', '@nocobase/client': 'root.NocoBaseClient',
      'react-router-dom': 'root.ReactRouterDOM' };
    const globals = hostModules.map((name) => globalNames[name] ?? 'root[' + JSON.stringify(name) + ']');
    const key = JSON.stringify(moduleId);
    const aliases = shell && moduleId === manifest.name ? JSON.stringify(ui) : '[]';
    const usesUi = !shell && hostModules.some((name) => ui.includes(name));
    const shellModule = manifest.name.split('/')[0] + '/plugin-workbench-shell';
    const directModules = usesUi ? hostModules.filter((name) => !ui.includes(name)) : hostModules;
    const amdModules = usesUi ? [shellModule, ...directModules] : hostModules;
    const amdDeps = fingerprints ? ['require', ...amdModules] : amdModules;
    let amd = 'factory';
    if (usesUi) {
      const offset = fingerprints ? 2 : 1;
      const forward = hostModules.map((name) =>
        ui.includes(name) ? 'r[' + JSON.stringify(name) + ']' : 'arguments[' + (directModules.indexOf(name) + offset) + ']');
      const loader = fingerprints
        ? '(' + createPluginChunkLoader.toString() + ')(root,entryUrl,' + key + ',' + JSON.stringify(fingerprints) + ',amd),'
        : '';
      const params = fingerprints ? 'amd,s' : 's';
      amd = 'function(' + params + '){var r=s&&s.sharedRuntime||{};return factory(' + loader + forward.join(',') + ');}';
    } else if (fingerprints) {
      amd = 'function(amd){return factory.apply(null,[(' + createPluginChunkLoader.toString() +
        ')(root,entryUrl,' + key + ',' + JSON.stringify(fingerprints) +
        ',amd)].concat(Array.prototype.slice.call(arguments,1)));}';
    }
    const provide = fingerprints ? 'undefined,' : '';
    const signature = fingerprints ? '__workbenchLoadPluginChunk,' : '';
    return [
      '(function(root,factory){',
      'var aliases=' + aliases + ';',
      ...(fingerprints ? ['var entryUrl=root.document?.currentScript?.src;'] : []),
      'if(typeof define==="function"&&define.amd){define(' + key + ',' +
        JSON.stringify(amdDeps) + ',' + amd + ');',
      'aliases.forEach(function(id){define(id,[' + key + '],function(shell){return shell.sharedRuntime[id];});});}',
      'else if(typeof module==="object"&&module.exports){module.exports=factory(' + provide + cjs + ');}',
      'else{var plugin=root[' + key + ']=factory(' + provide + globals.join(',') + ');',
      'aliases.forEach(function(id){root[id]=plugin.sharedRuntime[id];});}',
      '})(typeof self!=="undefined"?self:this,function(' + signature + names.join(',') + '){',
      'var host={' + dependencies.join(',') + '};',
      'function require(id){if(Object.prototype.hasOwnProperty.call(host,id))return host[id];throw new Error("Missing host dependency: "+id);}',
      'var exports={};var module={exports:exports};',
      code,
      'return module.exports;});\n',
    ].join('\n');
  }

  const organization = await findOrganization();
  const css = await styles(organization.config);
  const orgConfig = {
    name: 'organization-config',
    setup(builder) {
      builder.onResolve({ filter: /org\/default\/organization\.json$/ }, () => ({ path: organization.file }));
    },
  };
  await rm(dist, { force: true, recursive: true });
  await rm(path.join(plugin, '.client-meta.json'), { force: true });
  await mkdir(path.join(dist, 'client'), { recursive: true });

  const server = await build({
    absWorkingDir: plugin, metafile: true,
    entryPoints: ['src/server/index.ts'],
    outfile: path.join(dist, 'server/index.js'),
    platform: 'node', target: 'node20', format: 'cjs', bundle: true,
    external: peers,
    legalComments: 'eof',
    plugins: [orgConfig],
  });

  const clientOptions = {
    absWorkingDir: plugin,
    platform: 'browser', target: 'es2020', format: 'cjs', bundle: true,
    jsx: 'transform', minify: true, write: false, metafile: true,
    external: shell ? peers : [...peers, ...shared],
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [orgConfig, {
      name: 'scoped-workbench-styles',
      setup(builder) {
        // Inline the small JSX runtime used by third-party primitives. Its React
        // import still resolves to the host singleton in all three module formats.
        builder.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({
          path: createRequire(import.meta.url).resolve('react/jsx-runtime'),
        }));
        builder.onResolve({ filter: new RegExp('^' + cssModule + '$') }, () => ({ path: 'workbench', namespace: 'styles' }));
        builder.onLoad({ filter: /.*/, namespace: 'styles' }, () => ({ contents: 'export default ' + JSON.stringify(css) }));
      },
    }],
  };
  const chunkModule = id => manifest.name + '/' + chunkDir + id;
  const hostExternals = [...peers, ...shared, '@soundworkbench/workbench-kit/chunk-loader'];
  for (const [id, imports] of Object.entries(clientChunkAliases)) {
    if (!chunkIds.has(id) || !imports || typeof imports !== 'object' || Array.isArray(imports) ||
        Object.entries(imports).some(([specifier, target]) => target === id || !chunkIds.has(target) ||
          hostExternals.some(name => specifier === name || specifier.startsWith(name + '/')))) {
      throw new Error('Invalid client chunk alias');
    }
  }
  const graph = new Map();
  async function clientEntry(entry, id, fingerprints) {
    const aliases = id && clientChunkAliases[id];
    const linked = new Set();
    const client = await build({
      ...clientOptions,
      entryPoints: [entry],
      plugins: [{
        name: 'workbench-client-chunks',
        setup(builder) {
          builder.onResolve({ filter: /.*/ }, ({ path: specifier }) => {
            if (id && aliases && Object.hasOwn(aliases, specifier)) {
              linked.add(aliases[specifier]);
              return { path: chunkModule(aliases[specifier]), external: true };
            }
            if (specifier === '@soundworkbench/workbench-kit/chunk-loader') {
              if (id || !fingerprints) return { errors: [{ text: 'Use chunk-loader in the opt-in client entry' }] };
              return { path: specifier, namespace: 'workbench-chunk-loader' };
            }
          });
          builder.onLoad({ filter: /.*/, namespace: 'workbench-chunk-loader' }, () => ({
            contents: 'export const loadPluginChunk = __workbenchLoadPluginChunk;',
          }));
        },
      }, ...clientOptions.plugins],
    });
    graph.set(id, linked);
    const imports = Object.values(client.metafile.outputs).flatMap(output => output.imports);
    const used = new Set(imports.filter(item => item.external).map(item => item.path));
    const modules = [...hostModules, ...(!shell ? shared.filter(name => used.has(name)) : []),
      ...[...linked].sort().map(chunkModule)];
    for (const name of used) {
      if (!modules.includes(name)) throw new Error('Unexpected browser external: ' + name);
    }
    const wrapped = wrapClient(client.outputFiles[0].text, modules, id ? chunkModule(id) : manifest.name, fingerprints);
    const bytes = Buffer.byteLength(wrapped);
    const problems = auditBundle(id ? 'chunk' : slug, client.metafile, bytes, shell ? 'shell' : '');
    if (id || entries.length) problems.push(...inspect(wrapped));
    if (problems.length) throw new Error((id ?? slug) + ': ' + problems.join(', '));
    return { wrapped, metadata: { inputs: client.metafile.inputs, bytes, sha256: sha256(wrapped) }, metafile: client.metafile };
  }

  const chunks = new Map();
  let chunkBytes = 0;
  for (const [id, entry] of entries) {
    const chunk = await clientEntry(entry, id);
    chunkBytes += chunk.metadata.bytes;
    if (chunkBytes > limits.chunkBytes) throw new Error('Client chunk total budget exceeded');
    chunks.set(id, chunk);
  }
  const checked = new Set();
  const active = new Set();
  function checkLinks(id) {
    if (active.has(id)) throw new Error('Circular client chunk dependency');
    if (checked.has(id)) return;
    active.add(id);
    for (const linked of graph.get(id)) checkLinks(linked);
    active.delete(id);
    checked.add(id);
  }
  for (const id of chunks.keys()) checkLinks(id);

  const fingerprints = chunks.size ? Object.fromEntries([...chunks].map(([id, item]) => [id, item.metadata.sha256])) : undefined;
  const client = await clientEntry('src/client/index.tsx', null, fingerprints);
  const externalVersions = {
    react: '18.2.0', 'react-dom': '18.2.0', '@nocobase/client': '2.2.57', ...(useAntd ? { antd: '5.24.2' } : {}),
    ...(useRouter ? { 'react-router-dom': '6.30.1' } : {}),
  };
  if (chunks.size) await mkdir(path.join(plugin, chunkDir), { recursive: true });
  for (const [id, item] of chunks) await writeFile(path.join(plugin, chunkDir + id + '.js'), item.wrapped);
  await writeFile(path.join(dist, 'client/index.js'), client.wrapped);
  await writeFile(path.join(dist, 'externalVersion.js'), 'module.exports = ' + JSON.stringify(externalVersions) + ';\n');
  await cp(organization.file, path.join(dist, 'organization.json'));
  for (const name of extra) {
    const bytes = localMember(plugin, 'archive-assets/' + name.slice('dist/'.length), name === notice ? limits.notice : limits.data);
    const findings = inspect(memberText(name, bytes));
    if (findings.length) throw new Error('Archive asset violates hygiene: ' + findings.join(', '));
    const output = path.join(plugin, name);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, bytes, { mode: 0o644 });
  }
  await writeFile(path.join(plugin, '.client-meta.json'), JSON.stringify({
    ...client.metadata, chunks: Object.fromEntries([...chunks].map(([id, item]) => [id, item.metadata])),
  }));
  return [server.metafile, client.metafile, ...[...chunks.values()].map(item => item.metafile)];
}
