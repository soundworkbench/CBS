import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { allPlugins } from './plugin-scope.mjs';
import { runScope, shardFor } from './run-scope.mjs';

const base = 'a'.repeat(40);
const pr = { CI_EVENT_NAME: 'pull_request', CI_BASE_SHA: base };
const node = process.execPath;
const guard = ['npm', 'run', 'check:guard'];
const web = ['npm', 'run', 'test:web'];
const shell = 'plugins/workbench-shell';
const kit = 'packages/workbench-kit';
const packages = readdirSync(new URL('../packages/', import.meta.url), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'node_modules')
  .map(entry => 'packages/' + entry.name);
const bundle = ['npm', 'run', 'test', '--workspace=' + kit, '--', 'tests/runtime-bundle.test.ts'];
const workspace = (step, dirs) => ['npm', 'run', step, ...dirs.map(dir => '--workspace=' + dir)];
const buildTest = dirs => [workspace('build', dirs), workspace('test', dirs)];
const packShell = workspace('pack:tgz', [shell]);
const packInsights = workspace('pack:tgz', ['plugins/insights']);
const prepareShell = [workspace('build', [shell]), packShell];
const runtime = [
  [node, 'scripts/build-optional-runtime.mjs', 'grid'],
  [node, 'scripts/build-optional-runtime.mjs', 'charts'],
  [node, '--test', 'scripts/runtime.test.mjs'],
];

beforeEach(t => {
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
});

function simulate(args, env, files = [], readDir = () => []) {
  const commands = [];
  const git = [];
  runScope(args, env, (command, argv) => {
    if (command !== 'git') return commands.push([command, ...argv]);
    git.push(argv);
    if (files instanceof Error) throw files;
    return files.join('\0') + '\0';
  }, readDir);
  return { commands, git };
}

function unit(shard, files, env = pr, incremental = true) {
  const args = ['unit-test', '--shard=' + shard + '/4'];
  if (incremental) args.push('--incremental');
  return simulate(args, env, files);
}

test('full shards cover every workspace once, including future plugins and packages', () => {
  const groups = [1, 2, 3, 4].map(n => unit(n, [], {}, false).commands);
  assert.deepEqual(groups[0], [
    [node, '--test', 'scripts/plugin-scope.test.mjs', 'scripts/guard-fast.test.mjs',
      'scripts/check-ui-drift.test.mjs', 'scripts/check-mcp-coverage.test.mjs',
      'scripts/check-shell-boundaries.test.mjs', 'scripts/plugin-archive.test.mjs', 'scripts/client-chunks.test.mjs',
      'scripts/build-workbench-plugin.test.mjs', 'scripts/run-scope.test.mjs'],
    ...buildTest([kit]), guard,
  ]);
  const platform = ['plugins/auth-oidc', 'plugins/ontology-core', shell];
  assert.deepEqual(groups[1], [...buildTest(platform), ...runtime, guard]);
  assert.deepEqual(groups[2], [...prepareShell, ...buildTest(['plugins/plm']), guard]);
  const extra = packages.filter(dir => dir !== kit);
  const remaining = [...extra, ...allPlugins.filter(dir => !platform.includes(dir) && dir !== 'plugins/plm')];
  assert.deepEqual(groups[3], [workspace('build', remaining), packInsights, workspace('test', remaining), web, guard]);
  for (const dir of ['plugins/planning', 'plugins/hub', 'plugins/insights', 'plugins/future', 'packages/new']) {
    assert.equal(shardFor(dir), 4);
  }
});

test('only opted-in pull requests with usable bases may narrow a shard', () => {
  const full = unit(3, [], {}, false).commands;
  for (const env of [{}, { ...pr, CI_EVENT_NAME: 'merge_group' }, { ...pr, CI_EVENT_NAME: 'push' },
    { ...pr, CI_BASE_SHA: undefined }, { ...pr, CI_BASE_SHA: '0'.repeat(40) }, { ...pr, CI_BASE_SHA: 'HEAD' }]) {
    assert.deepEqual(unit(3, ['plugins/hub/file'], env), { commands: full, git: [] });
  }
  assert.deepEqual(unit(3, ['plugins/hub/file'], pr, false), { commands: full, git: [] });
  assert.deepEqual(unit(3, new Error('unknown revision')).commands, full);
});

test('shared paths, empty diffs and unknown workspaces restore the entire suite', () => {
  for (const n of [1, 2, 3, 4]) {
    const full = unit(n, [], {}, false).commands;
    assert.deepEqual(unit(n, []).commands, full);
    for (const path of ['package.json', 'pnpm-lock.yaml', 'package-lock.json', 'scripts/run-scope.mjs',
      '.github/workflows/ci.yml', kit + '/src/index.tsx', 'plugins/deleted/page.tsx', 'README.md']) {
      assert.deepEqual(unit(n, ['plugins/auth-oidc/a', path]).commands, full);
    }
  }
});

test('NUL-separated PR diff intersects each shard and skips empty work without running npm', () => {
  const paths = ['plugins/auth-oidc/file\nname', 'plugins/auth-oidc/b', 'plugins/plm/file'];
  assert.deepEqual(unit(1, paths), {
    git: [['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--']], commands: [bundle],
  });
  assert.match(console.log.mock.calls[0].arguments.join(' '), /1\/4.*runtime-bundle/);
  assert.deepEqual(unit(1, ['apps/workbench-web/src/App.tsx']).commands, []);
  assert.match(console.log.mock.calls.at(-1).arguments.join(' '), /1\/4.*skip/);
  assert.deepEqual(unit(2, paths).commands, [...buildTest(['plugins/auth-oidc']), guard]);
  assert.deepEqual(unit(3, paths).commands, [...prepareShell, ...buildTest(['plugins/plm']), guard]);
  assert.deepEqual(unit(4, paths).commands, [web]);
  assert.deepEqual(unit(4, ['plugins/auth-oidc/a']).commands, []);
});

test('RD prepares a missing shell archive and reuses an existing one', () => {
  const rd = readDir => simulate(['unit-test', '--shard=3/4'], {}, [], readDir).commands;
  const commands = [...buildTest(['plugins/plm']), guard];
  const missing = () => { throw Object.assign(new Error('missing directory'), { code: 'ENOENT' }); };
  assert.deepEqual(rd(missing), [...prepareShell, ...commands]);
  assert.deepEqual(rd(() => ['notes.txt']), [...prepareShell, ...commands]);
  assert.deepEqual(rd(dir => {
    assert(dir.endsWith('/plugins/workbench-shell/dist-tar'));
    return ['soundworkbench-plugin-workbench-shell-1.0.0.tgz'];
  }), commands);
  assert.throws(() => rd(() => { throw new Error('unreadable'); }), /unreadable/);
});

test('incremental insights tests pack the freshly built workspace before testing', () => {
  const dirs = ['plugins/insights'];
  assert.deepEqual(unit(4, ['plugins/insights/src/file']).commands, [
    workspace('build', dirs), packInsights, workspace('test', dirs), web, guard,
  ]);
});

for (const path of ['src/shared/server-registry.ts', 'src/server/roles.ts', 'package.json', 'tsconfig.json', 'server.js']) {
  test('shell ' + path + ' builds and tests every direct consumer and runs web tests', () => {
    const files = [shell + '/' + path];
    const business = ['plugins/crm', 'plugins/hub', 'plugins/insights', 'plugins/planning', 'plugins/qms'];
    assert.deepEqual(unit(1, files).commands, [bundle]);
    assert.deepEqual(unit(2, files).commands, [...buildTest(['plugins/ontology-core', shell]), ...runtime, guard]);
    assert.deepEqual(unit(3, files).commands, [...prepareShell, ...buildTest(['plugins/plm']), guard]);
    assert.deepEqual(unit(4, files).commands, [
      workspace('build', business), packInsights, workspace('test', business), web, guard,
    ]);
  });
}

test('client-only shell changes keep the smaller consumer set', () => {
  const files = [shell + '/src/client/WorkbenchShell.tsx'];
  assert.deepEqual(unit(1, files).commands, [bundle]);
  assert.deepEqual(unit(2, files).commands, [...buildTest(['plugins/ontology-core', shell]), ...runtime, guard]);
  assert.deepEqual(unit(3, files).commands, []);
  assert.deepEqual(unit(4, files).commands, [...buildTest(['plugins/hub']), web, guard]);
});

test('shell changes exercise runtime and direct consumers, web-only changes run just web tests', () => {
  const files = [shell + '/src/client/index.tsx'];
  assert.deepEqual(unit(2, files).commands, [...buildTest(['plugins/ontology-core', shell]), ...runtime, guard]);
  assert.deepEqual(unit(4, files).commands, [...buildTest(['plugins/hub']), web, guard]);
  assert.deepEqual(unit(4, ['apps/workbench-web/src/App.tsx']).commands, [web]);
  assert.deepEqual(unit(4, ['plugins/planning/src/file']).commands, [...buildTest(['plugins/planning']), web, guard]);
});

test('legacy commands retain local selection, plugin-only execution and typecheck flags', () => {
  const local = simulate(['affected'], {}, ['plugins/plm/a']);
  assert.deepEqual(local.commands, buildTest(['plugins/plm']));
  assert.deepEqual(local.git[2], ['ls-files', '--others', '--exclude-standard', '-z']);
  assert.deepEqual(simulate(['unit-test'], pr).commands, [
    bundle, workspace('build', allPlugins), packShell, packInsights, workspace('test', allPlugins), ...runtime,
  ]);
  assert.deepEqual(simulate(['typecheck'], { CI_BASE_SHA: '' }).commands, [
    [...workspace('typecheck', allPlugins), '--', '--incremental', '--tsBuildInfoFile', '.typecheck.tsbuildinfo'],
  ]);
});

test('plugin PRs always run the runtime bundle once across either matrix, including unsharded selection', () => {
  for (const plugin of allPlugins) {
    const files = [plugin + '/src/client/index.tsx'];
    for (const count of [4, 7]) {
      const shards = Array.from({ length: count }, (_, i) =>
        simulate(['unit-test', '--incremental', '--shard=' + (i + 1) + '/' + count], pr, files).commands);
      assert.deepEqual(shards[0], [bundle], plugin);
      assert.deepEqual(shards.flat().filter(command => command.includes('tests/runtime-bundle.test.ts')), [bundle]);
    }
    assert.deepEqual(simulate(['unit-test', '--incremental'], pr, files).commands[0], bundle);
    assert.deepEqual(simulate(['affected'], pr, files).commands[0], bundle);
  }
  assert.deepEqual(simulate(['unit-test', '--incremental'], pr, ['apps/workbench-web/src/App.tsx']).commands, [web]);
  assert.deepEqual(simulate(['unit-test', '--incremental', '--shard=1/7'], pr, [kit + '/src/index.tsx']).commands,
    unit(1, [], {}, false).commands);
});

test('seven shards retain platform coverage, split PLM in its workspace and partition the other targets', () => {
  const seven = n => simulate(['unit-test', '--shard=' + n + '/7'], {}).commands;
  for (const n of [1, 2]) assert.deepEqual(seven(n), unit(n, [], {}, false).commands);
  const plm = 'plugins/plm';
  const runner = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
  for (const n of [3, 4, 5]) {
    const expected = [...prepareShell, workspace('build', [plm]),
      ...(n === 3 ? [[node, 'scripts/verify-suite.mjs']] : []),
      [node, runner, 'run', '--maxWorkers=2', '--shard=' + (n - 2) + '/3'], guard];
    assert.deepEqual(seven(n), expected);
    const args = ['unit-test', '--shard=' + n + '/7', '--incremental'];
    assert.deepEqual(simulate(args, pr, [plm + '/src/change.ts']).commands, expected);
    assert.deepEqual(simulate(args, pr, ['plugins/qms/src/change.ts']).commands, []);
    runScope(args, pr, (command, argv, options) => {
      if (command === 'git') return plm + '/src/change.ts\0';
      if (command === node) assert.equal(options.cwd, fileURLToPath(new URL('../plugins/plm', import.meta.url)));
    }, () => []);
  }
  const first = ['plugins/insights', 'plugins/planning'];
  const rest = unit(4, [], {}, false).commands[0].slice(3).map(arg => arg.slice('--workspace='.length))
    .filter(dir => !first.includes(dir));
  assert.deepEqual(seven(6), [workspace('build', first), packInsights, workspace('test', first), web, guard]);
  assert.deepEqual(seven(7), [...buildTest(rest), guard]);
  const incremental = n => simulate(['unit-test', '--shard=' + n + '/7', '--incremental'], pr,
    ['plugins/hub/src/file', 'plugins/crm/src/file', 'plugins/qms/src/file']).commands;
  assert.deepEqual(incremental(6), [web]);
  assert.deepEqual(incremental(7), [...buildTest(['plugins/crm', 'plugins/hub', 'plugins/qms']), guard]);
});

function sevenShardTests(file) {
  const suites = new Set();
  const plmParts = [];
  const runner = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
  for (let n = 1; n <= 7; n++) {
    const args = ['unit-test', '--incremental', '--shard=' + n + '/7'];
    const { commands } = simulate(args, pr, [file]);
    for (const [command, script, step, ...flags] of commands) {
      if (command === 'npm' && script === 'run' && step === 'test:web') suites.add('apps/workbench-web');
      // A filtered runtime-bundle check on shard 1 is not the full kit suite.
      if (command === 'npm' && script === 'run' && step === 'test' && !flags.includes('--')) {
        for (const flag of flags) {
          if (flag.startsWith('--workspace=')) suites.add(flag.slice('--workspace='.length));
        }
      }
      if (command === node && script === runner && step === 'run') {
        assert.ok(flags.includes('--shard=' + (n - 2) + '/3'), file);
        plmParts.push(n);
      }
    }
  }
  if (plmParts.length) suites.add('plugins/plm');
  if (suites.has('plugins/plm')) assert.deepEqual(plmParts, [3, 4, 5], file);
  assert.ok(suites.size > 0, 'No test suites collected for ' + file);
  return suites;
}

const app = 'apps/workbench-web';
const ontology = 'plugins/ontology-core';
const business = ['plugins/plm', 'plugins/crm', 'plugins/qms', 'plugins/planning', 'plugins/insights', 'plugins/hub'];
for (const [file, expected] of [
  [ontology + '/src/server/index.ts', [ontology, ...business, app]],
  [ontology + '/server.js', [ontology, ...business, app]],
  ['plugins/crm/src/server/index.ts', ['plugins/crm', ontology, app]],
  ['plugins/qms/src/server/index.ts', ['plugins/qms', 'plugins/plm', app]],
  ['plugins/plm/src/server/index.ts', ['plugins/plm', 'plugins/qms', ontology, 'plugins/planning', app]],
  [shell + '/src/server/index.ts', [shell, ontology, ...business, app]],
  [app + '/src/App.tsx', [app]],
  [kit + '/src/index.tsx', [...packages, ...allPlugins, app]],
  ['plugins/qms/src/client/index.tsx', ['plugins/qms']],
]) {
  test('seven incremental shards run exactly the suites required by ' + file, () => {
    assert.deepEqual(sevenShardTests(file), new Set(expected));
  });
}

test('invalid shard options and command failures fail the job', () => {
  for (const arg of ['--shard=0/4', '--shard=5/4', '--shard=0/7', '--shard=8/7', '--shard=1/3', '--shard=1', '--other']) {
    assert.throws(() => simulate(['unit-test', arg], {}), /Invalid scope option/);
  }
  assert.throws(() => simulate(['unit-test', '--shard=1/4', '--shard=2/4'], {}), /Invalid scope option/);
  assert.throws(() => runScope(['unit-test', '--shard=3/4'], {}, () => { throw new Error('build failed'); }),
    /build failed/);
});
