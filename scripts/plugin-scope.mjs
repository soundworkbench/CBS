import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
assert.deepEqual(read('package.json').workspaces, ['packages/*', 'plugins/*']);
assert.deepEqual(read('package-lock.json').packages[''].workspaces, read('package.json').workspaces);
export const allPlugins = readdirSync(path.join(root, 'plugins'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.'))
  .map(entry => 'plugins/' + entry.name).sort();
for (const required of ['workbench-shell', 'ontology-core', 'auth-oidc']) {
  assert(allPlugins.includes('plugins/' + required), 'Missing required plugin: ' + required);
}
// Hub retains its package suffix under the shorter workspace path.
export function pluginName(dir) {
  return '@soundworkbench/plugin-' + (dir === 'plugins/hub' ? 'hub-workbench' : path.basename(dir));
}
const privateOverlay = existsSync(path.join(root, 'org/active/organization.json'));
for (const plugin of allPlugins) {
  assert(/^plugins\/[a-z][a-z0-9-]*$/.test(plugin));
  assert(existsSync(path.join(root, plugin, 'package.json')), 'Missing manifest: ' + plugin);
  const name = read(plugin + '/package.json').name;
  if (privateOverlay) assert.match(name, /^@[a-z0-9][a-z0-9-]*\/plugin-[a-z0-9-]+$/);
  else assert.equal(name, pluginName(plugin));
}

export function selectPlugins(files, plugins = allPlugins) {
  if (!files.length || files.some(file => !plugins.some(dir => file.startsWith(dir + '/')))) return plugins;
  return [...new Set(plugins)].filter(dir => files.some(file => file.startsWith(dir + '/')));
}

// These workspaces import shell sources directly, outside their manifest dependencies.
const shellConsumers = new Set([
  'plugins/crm', 'plugins/hub', 'plugins/insights', 'plugins/ontology-core', 'plugins/planning', 'plugins/qms', 'plugins/plm',
]);

// Follow bridges only from changed server files. PLM and QMS consume each other.
const serverConsumers = new Map([
  ['plugins/ontology-core', ['plugins/plm', 'plugins/crm', 'plugins/qms', 'plugins/planning', 'plugins/insights', 'plugins/hub']],
  ['plugins/plm', ['plugins/qms', 'plugins/ontology-core', 'plugins/planning']],
  ['plugins/crm', ['plugins/ontology-core']],
  ['plugins/qms', ['plugins/plm']],
]);

function affectsShellConsumers(file) {
  const prefix = 'plugins/workbench-shell/';
  if (!file.startsWith(prefix)) return false;
  const path = file.slice(prefix.length);
  return path.startsWith('src/server/') || path.startsWith('src/shared/') ||
    (path !== 'client.js' && /^[^/]+\.(?:json|ya?ml|[cm]?[jt]s)$/.test(path));
}

export function selectBuildPlugins(files, plugins = allPlugins) {
  const selected = new Set(selectPlugins(files, plugins));
  if (files.some(affectsShellConsumers)) {
    for (const dir of shellConsumers) selected.add(dir);
  }
  for (const [source, consumers] of serverConsumers) {
    if (files.some(file => file.startsWith(source + '/src/server/') || file === source + '/server.js')) {
      for (const dir of consumers) selected.add(dir);
    }
  }
  return plugins.filter(dir => selected.has(dir));
}

export function buildScope(base = process.env.CI_BASE_SHA) {
  let files = [];
  if (/^[0-9a-f]{40}$/.test(base) && !/^0+$/.test(base)) {
    try {
      files = execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', base, 'HEAD', '--'],
        { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    } catch {
      console.warn('Base unavailable. Checking all plugins.');
    }
  }
  const selected = selectBuildPlugins(files);
  console.log('Build scope:', selected.join(', '));
  return selected;
}
