import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { ui, shared, lazy } from '../packages/workbench-kit/runtime.mjs';

function registry(path) {
  const entries = new Map();
  const define = Object.assign((key, deps, factory) => {
    assert(!entries.has(key));
    entries.set(key, { deps: [...deps], factory });
  }, { amd: true });
  vm.runInNewContext(readFileSync(path, 'utf8'), { define });
  return entries;
}
test('shell defines each shared UI module once without eagerly loading analytics', () => {
  const entries = registry('plugins/workbench-shell/dist/client/index.js');
  const shell = '@soundworkbench/plugin-workbench-shell';
  assert.deepEqual([...entries.keys()], [shell, ...ui]);
  const provider = { sharedRuntime: Object.fromEntries(ui.map(id => [id, {}])) };
  for (const id of ui) {
    assert.deepEqual(entries.get(id).deps, [shell]);
    assert.equal(entries.get(id).factory(provider), provider.sharedRuntime[id]);
  }
  assert(!entries.get(shell).deps.some(id => shared.includes(id)));
});
for (const [group, ids] of Object.entries(lazy)) test(group + ' is a separate named AMD provider', () => {
  const entries = registry('dist/runtime/' + group + '.js');
  const key = '@soundworkbench/runtime-' + group;
  assert.deepEqual([...entries.keys()], [key, ...ids]);
  for (const id of ids) assert.deepEqual(entries.get(id).deps, [key]);
});
