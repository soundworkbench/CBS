import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allPlugins, buildScope, selectBuildPlugins } from './plugin-scope.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const kit = 'packages/workbench-kit';
const shell = 'plugins/workbench-shell';
const plm = 'plugins/plm';
const insights = 'plugins/insights';
const web = 'apps/workbench-web';
const rootTests = [
  'scripts/plugin-scope.test.mjs', 'scripts/guard-fast.test.mjs', 'scripts/check-ui-drift.test.mjs',
  'scripts/check-mcp-coverage.test.mjs', 'scripts/check-shell-boundaries.test.mjs', 'scripts/plugin-archive.test.mjs',
  'scripts/client-chunks.test.mjs', 'scripts/build-workbench-plugin.test.mjs', 'scripts/run-scope.test.mjs',
];
const packages = readdirSync(resolve(root, 'packages'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name !== 'node_modules' &&
    existsSync(resolve(root, 'packages', entry.name, 'package.json')))
  .map(entry => 'packages/' + entry.name);
const targets = [...packages, ...allPlugins, web];

export function shardFor(dir) {
  if (dir === kit) return 1;
  if ([shell, 'plugins/auth-oidc', 'plugins/ontology-core'].includes(dir)) return 2;
  if (dir === plm) return 3;
  return 4;
}

function inShard(dir, shard, count) {
  const group = shardFor(dir);
  if (count === 4 || group <= 2) return group === shard;
  if (dir === plm) return shard >= 3 && shard <= 5;
  return shard === (['plugins/planning', insights, web].includes(dir) ? 6 : 7);
}

function unitTargets(incremental, env, git) {
  const base = env.CI_BASE_SHA;
  if (!incremental || env.CI_EVENT_NAME !== 'pull_request' ||
      !/^[0-9a-f]{40}$/.test(base) || /^0+$/.test(base)) return targets;
  let files;
  try {
    files = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--');
  } catch {
    console.warn('Base unavailable. Running all unit tests.');
    return targets;
  }
  // Shared packages affect every consumer. Unknown paths and empty diffs also run all targets.
  if (files.some(file => file.startsWith('packages/'))) return targets;
  const selected = new Set(selectBuildPlugins(files, targets));
  // These consumers also need coverage for client-only shell changes.
  if (selected.has(shell)) {
    selected.add('plugins/hub');
    selected.add('plugins/ontology-core');
  }
  if ([shell, 'plugins/hub', 'plugins/insights', 'plugins/ontology-core', 'plugins/planning', 'plugins/plm']
    .some(dir => selected.has(dir))) selected.add(web);
  return targets.filter(dir => selected.has(dir));
}

function affected(git) {
  let baseline = 'HEAD';
  try { baseline = git('merge-base', 'origin/main', 'HEAD')[0].trim(); }
  catch { /* Local-only clones compare against their index and HEAD. */ }
  return selectBuildPlugins([
    ...git('diff', '--name-only', '--no-renames', '-z', baseline, '--'),
    ...git('ls-files', '--others', '--exclude-standard', '-z'),
  ]);
}

function hasShellArchive(readDir) {
  try {
    return readDir(resolve(root, shell, 'dist-tar')).some(file => file.endsWith('.tgz'));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function runScope([mode, ...args], env = process.env, exec = execFileSync, readDir = readdirSync) {
  const steps = { affected: ['build', 'test'], 'unit-test': ['build', 'test'], typecheck: ['typecheck'] };
  if (!Object.hasOwn(steps, mode)) throw new Error('Unknown scope command');
  let shard;
  let count;
  let incremental = false;
  for (const arg of args) {
    const match = /^--shard=([1-7])\/([47])$/.exec(arg);
    if (mode === 'unit-test' && match && !shard && Number(match[1]) <= Number(match[2])) {
      shard = Number(match[1]);
      count = Number(match[2]);
    } else if (mode === 'unit-test' && arg === '--incremental' && !incremental) incremental = true;
    else throw new Error('Invalid scope option: ' + arg);
  }

  const git = (...args) => exec('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const run = (command, args, cwd = root) => exec(command, args, { cwd, stdio: 'inherit' });
  let selected;
  if (mode === 'affected') selected = affected(git);
  else if (mode === 'typecheck') selected = buildScope(env.CI_BASE_SHA);
  else if (!shard && !incremental) selected = allPlugins;
  else selected = unitTargets(incremental, env, git);

  // Shard 1 owns the cross-plugin import check, even when no kit files changed.
  // A full kit run already includes this test.
  const runtimeOnly = mode !== 'typecheck' && env.CI_EVENT_NAME === 'pull_request' && (!shard || shard === 1) &&
    !selected.includes(kit) && selected.some(dir => dir.startsWith('plugins/'));
  if (shard) selected = selected.filter(dir => inShard(dir, shard, count));
  const label = shard ? mode + ' shard ' + shard + '/' + count : mode;
  if (runtimeOnly) {
    console.log(label, 'runtime-bundle');
    run('npm', ['run', 'test', '--workspace=' + kit, '--', 'tests/runtime-bundle.test.ts']);
    if (!selected.length) return;
  }
  if (!selected.length) {
    console.log(label, 'skip: no affected targets');
    return;
  }
  console.log(label, selected);
  if (selected.includes(kit)) run(process.execPath, ['--test', ...rootTests]);
  const workspaces = selected.filter(dir => dir !== web).map(dir => '--workspace=' + dir);
  if (workspaces.length) {
    const needsShell = mode === 'unit-test' && selected.includes(plm) && !hasShellArchive(readDir);
    if (needsShell && !selected.includes(shell)) {
      run('npm', ['run', 'build', '--workspace=' + shell]);
      run('npm', ['run', 'pack:tgz', '--workspace=' + shell]);
    }
    for (const step of steps[mode]) {
      if (step === 'test' && count === 7 && selected.includes(plm)) {
        const cwd = resolve(root, plm);
        if (shard === 3) run(process.execPath, ['scripts/verify-suite.mjs'], cwd);
        const workers = env.VITEST_MAX_WORKERS;
        const maxWorkers = /^[1-8]$/.test(workers) ? workers : '2';
        run(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', '--maxWorkers=' + maxWorkers,
          '--shard=' + (shard - 2) + '/3'], cwd);
        continue;
      }
      const flags = step === 'typecheck' ? ['--', '--incremental', '--tsBuildInfoFile', '.typecheck.tsbuildinfo'] : [];
      run('npm', ['run', step, ...workspaces, ...flags]);
      if (mode === 'unit-test' && step === 'build') {
        if (needsShell && selected.includes(shell)) run('npm', ['run', 'pack:tgz', '--workspace=' + shell]);
        if (selected.includes(insights)) run('npm', ['run', 'pack:tgz', '--workspace=' + insights]);
      }
    }
  }
  if (mode !== 'typecheck' && selected.includes(shell)) {
    for (const group of ['grid', 'charts']) {
      run(process.execPath, ['scripts/build-optional-runtime.mjs', group]);
    }
    run(process.execPath, ['--test', 'scripts/runtime.test.mjs']);
  }
  if (selected.includes(web)) run('npm', ['run', 'test:web']);
  // Each runner can only inspect the built clients in its own checkout.
  if ((shard || incremental) && workspaces.length) run('npm', ['run', 'check:guard']);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runScope(process.argv.slice(2));
}
