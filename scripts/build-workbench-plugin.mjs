import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { compile } from '@tailwindcss/node';
import { build } from 'esbuild';

export async function buildWorkbenchPlugin(location, { scope, variables, cssModule, useAntd = false, useRouter = false, serverExternals = [] }) {
  const plugin = fileURLToPath(new URL('..', location));
  const repository = path.resolve(plugin, '../..');
  const manifest = JSON.parse(await readFile(path.join(plugin, 'package.json'), 'utf8'));
  const hostModules = ['react', 'react-dom', ...(useAntd ? ['antd'] : []), '@nocobase/client', ...(useRouter ? ['react-router-dom'] : [])];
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

  function wrapClient(code) {
    const names = hostModules.map((_, index) => 'dependency' + index);
    const dependencies = hostModules.map((name, index) => JSON.stringify(name) + ':' + names[index]);
    const cjs = hostModules.map((name) => 'require(' + JSON.stringify(name) + ')').join(',');
    const globalNames = { react: 'root.React', 'react-dom': 'root.ReactDOM', antd: 'root.antd', '@nocobase/client': 'root.NocoBaseClient',
      'react-router-dom': 'root.ReactRouterDOM' };
    const globals = hostModules.map((name) => globalNames[name]);
    const key = JSON.stringify(manifest.name);
    return [
      '(function(root,factory){',
      'if(typeof define==="function"&&define.amd){define(' + key + ',' + JSON.stringify(hostModules) + ',factory);}',
      'else if(typeof module==="object"&&module.exports){module.exports=factory(' + cjs + ');}',
      'else{root[' + key + ']=factory(' + globals.join(',') + ');}',
      '})(typeof self!=="undefined"?self:this,function(' + names.join(',') + '){',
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

  const client = await build({
    absWorkingDir: plugin,
    entryPoints: ['src/client/index.tsx'],
    platform: 'browser', target: 'es2020', format: 'cjs', bundle: true,
    jsx: 'transform', minify: true, write: false, metafile: true,
    external: peers,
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
  });
  const imports = Object.values(client.metafile.outputs).flatMap((output) => output.imports);
  for (const { path: name, external } of imports) {
    if (external && !hostModules.includes(name)) throw new Error('Unexpected browser external: ' + name);
  }
  const externalVersions = {
    react: '18.2.0', 'react-dom': '18.2.0', '@nocobase/client': '2.2.57', ...(useAntd ? { antd: '5.24.2' } : {}),
    ...(useRouter ? { 'react-router-dom': '6.30.1' } : {}),
  };
  await writeFile(path.join(dist, 'client/index.js'), wrapClient(client.outputFiles[0].text));
  await writeFile(path.join(dist, 'externalVersion.js'), 'module.exports = ' + JSON.stringify(externalVersions) + ';\n');
  await cp(organization.file, path.join(dist, 'organization.json'));
  return [server.metafile, client.metafile];
}
