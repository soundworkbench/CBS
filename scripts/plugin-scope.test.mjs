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

const plans = ['rd', 'planning', 'hub', 'insights'].map(name => 'plugins/' + name);
const platform = allPlugins.filter(dir => !plans.includes(dir));
for (const [state, discovered] of [
  ['none exists yet', platform],
  ['an existing directory is already discovered', [...platform, plans[0]]],
]) {
  test('planned business plugin directories fan out independently when ' + state, () => {
    const plugins = [...new Set([...discovered, ...plans])];
    for (const dir of plans) assert.deepEqual(selectPlugins([dir + '/src/page.tsx'], plugins), [dir]);
  });
}
