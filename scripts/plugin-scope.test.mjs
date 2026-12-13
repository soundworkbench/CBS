import assert from 'node:assert/strict';
import { test } from 'node:test';
import { allPlugins, selectPlugins, buildScope } from './plugin-scope.mjs';

test('shared changes, unknown paths and initial pushes select every plugin', () => {
  for (const file of ['README.md', '.github/workflows/ci.yml', 'packages/workbench-kit/src/index.tsx',
    'scripts/check.mjs', 'plugins/removed/file', 'plugins/README.md']) {
    assert.deepEqual(selectPlugins([file, allPlugins[0] + '/src/index.ts']), allPlugins);
  }
  assert.deepEqual(buildScope('0'.repeat(40)), allPlugins);
  assert.deepEqual(buildScope(''), allPlugins);
});
test('plugin changes select each matching workspace once, including new plugins', () => {
  const plugins = [...allPlugins, 'plugins/sample', 'plugins/sample-more'];
  for (const plugin of plugins) {
    assert.deepEqual(selectPlugins([plugin + '/a', plugin + '/b'], plugins), [plugin]);
  }
  assert.deepEqual(selectPlugins(plugins.slice(0, 2).map(dir => dir + '/a')), plugins.slice(0, 2));
});

test('planned business plugin directories fan out independently', () => {
  const plans = ['rd', 'planning', 'hub', 'insights'].map(name => 'plugins/' + name);
  for (const dir of plans) assert.deepEqual(selectPlugins([dir + '/src/page.tsx'], [...new Set([...allPlugins, ...plans])]), [dir]);
});
