import { auditBundle } from '../../../packages/workbench-kit/runtime.mjs';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pluginRoot = resolve(__dirname, '..');

const manifest = JSON.parse(readFileSync(resolve(pluginRoot, 'package.json'), 'utf8'));
const PKG_NAME = manifest.name;
const active = resolve(pluginRoot, '../../org/active/organization.json');
const organization = existsSync(active) ? active : resolve(pluginRoot, '../../org/default/organization.json');
const organizationConfig = {
  name: 'organization-config',
  setup(builder) {
    builder.onResolve({ filter: /org\/default\/organization\.json$/ }, () => ({ path: organization }));
  },
};

const SERVER_EXTERNALS = [
  '@nocobase/server',
  '@nocobase/auth',
  '@nocobase/database',
  '@nocobase/acl',
  '@nocobase/utils',
  'node:*',
];

const CLIENT_EXTERNALS = ['react', 'react-dom', 'antd', '@nocobase/client'];

const GLOBAL_MAP = {
  react: 'root.React',
  'react-dom': 'root.ReactDOM',
  antd: 'root.antd',
  '@nocobase/client': 'root["@nocobase/client"]',
};

async function buildServer() {
  const outfile = resolve(pluginRoot, 'dist/server/index.js');
  mkdirSync(dirname(outfile), { recursive: true });

  await esbuild.build({
    entryPoints: [resolve(pluginRoot, 'src/server/index.ts')],
    outfile,
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    sourcemap: false,
    plugins: [organizationConfig],
    external: SERVER_EXTERNALS,
    logLevel: 'info',
  });
}

function detectRequiredExternals(code) {
  const found = [];
  const regex = /require\((['"])([^'"]+)\1\)/g;
  let match;
  while ((match = regex.exec(code)) !== null) {
    const dep = match[2];
    if (!found.includes(dep)) {
      found.push(dep);
    }
  }
  return found;
}

async function buildClient() {
  const outfile = resolve(pluginRoot, 'dist/client/index.js');
  mkdirSync(dirname(outfile), { recursive: true });

  const result = await esbuild.build({
    entryPoints: [resolve(pluginRoot, 'src/client/index.ts')],
    bundle: true,
    write: false, metafile: true,
    platform: 'browser',
    target: 'es2020',
    format: 'cjs',
    jsx: 'transform',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
    sourcemap: false,
    plugins: [organizationConfig],
    external: CLIENT_EXTERNALS,
    logLevel: 'info',
  });

  const cjsCode = result.outputFiles[0]?.text ?? '';
  if (!cjsCode) {
    throw new Error('Empty client bundle output');
  }

  if (cjsCode.includes('SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED')) {
    throw new Error('Detected bundled React internals in client build!');
  }

  const deps = detectRequiredExternals(cjsCode);
  for (const dep of deps) {
    if (!CLIENT_EXTERNALS.includes(dep)) {
      throw new Error(`Unexpected external dependency in client bundle: ${dep}`);
    }
  }

  const amdDepsJson = JSON.stringify(deps);
  const cjsRequireArgs = deps.map((d) => `require(${JSON.stringify(d)})`).join(', ');
  const globalArgs = deps.map((d) => GLOBAL_MAP[d] || `root[${JSON.stringify(d)}]`).join(', ');
  const factoryParams = deps.map((_, i) => `__ext_${i}`).join(', ');
  const externalMapEntries = deps
    .map((d, i) => `    ${JSON.stringify(d)}: __ext_${i}`)
    .join(',\n');

  const umdBundle = `/* ${PKG_NAME} v${manifest.version} - UMD + Named AMD client bundle */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define(${JSON.stringify(PKG_NAME)}, ${amdDepsJson}, factory);
  } else if (typeof module === 'object' && typeof module.exports === 'object') {
    module.exports = factory(${cjsRequireArgs});
  } else {
    root[${JSON.stringify(PKG_NAME)}] = factory(${globalArgs});
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function (${factoryParams}) {
  var __externals = {
${externalMapEntries}
  };
  var require = function (id) {
    if (Object.prototype.hasOwnProperty.call(__externals, id)) {
      return __externals[id];
    }
    throw new Error('Cannot find external module "' + id + '" in ${PKG_NAME}');
  };
  var exports = {};
  var module = { exports: exports };
  (function (exports, require, module) {
${cjsCode}
  })(exports, require, module);
  return module.exports;
});
`;

  const bytes = Buffer.byteLength(umdBundle);
  const issues = auditBundle('auth-oidc', result.metafile, bytes);
  if (issues.length) throw new Error(issues.join(', '));
  writeFileSync(resolve(pluginRoot, '.client-meta.json'), JSON.stringify({ inputs: result.metafile.inputs, bytes }));
  writeFileSync(outfile, umdBundle, 'utf8');
}

function writeExternalVersion() {
  const outfile = resolve(pluginRoot, 'dist/externalVersion.js');
  mkdirSync(dirname(outfile), { recursive: true });
  const content = `module.exports = {
  react: '18.2.0',
  'react-dom': '18.2.0',
  antd: '5.24.2',
  '@nocobase/client': '2.2.57',
};
`;
  writeFileSync(outfile, content, 'utf8');
}

async function main() {
  await buildServer();
  await buildClient();
  writeExternalVersion();
  copyFileSync(organization, resolve(pluginRoot, 'dist/organization.json'));
  console.log(`[build] Built ${PKG_NAME} server CJS, client UMD/AMD, and externalVersion.js`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
