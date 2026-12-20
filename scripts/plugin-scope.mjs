import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = file => JSON.parse(readFileSync(path.join(root, file), 'utf8'));
assert.deepEqual(read('package.json').workspaces, ['packages/*', 'plugins/*']);
assert.deepEqual(read('package-lock.json').packages[''].workspaces, read('package.json').workspaces);
export function listPlugins(repoRoot) {
  return readdirSync(path.join(repoRoot, 'plugins'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name !== 'node_modules')
    .map(entry => 'plugins/' + entry.name).sort();
}
export const allPlugins = listPlugins(root);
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
  const selected = selectPlugins(files);
  console.log('Build scope:', selected.join(', '));
  return selected;
}
