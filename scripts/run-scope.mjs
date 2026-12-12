import { execFileSync } from 'node:child_process';
import { buildScope, selectPlugins } from './plugin-scope.mjs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\0').filter(Boolean);
const mode = process.argv[2];
const local = mode === 'affected';
let baseline = 'HEAD';
if (local) {
  try { baseline = git('merge-base', 'origin/main', 'HEAD')[0].trim(); }
  catch { /* Local-only clones compare against their index and HEAD. */ }
}
const selected = local ? selectPlugins([
  ...git('diff', '--name-only', '--no-renames', '-z', baseline, '--'),
  ...git('ls-files', '--others', '--exclude-standard', '-z'),
]) : buildScope();
console.log(mode, selected);
const steps = { affected: ['build', 'test'], 'unit-test': ['build', 'test'], typecheck: ['typecheck'] };
if (!Object.hasOwn(steps, mode)) throw new Error('Unknown scope command');
for (const step of steps[mode]) {
  const flags = step === 'typecheck' ? ['--', '--incremental', '--tsBuildInfoFile', '.typecheck.tsbuildinfo'] : [];
  execFileSync('npm', ['run', step, ...selected.map(dir => '--workspace=' + dir), ...flags], { stdio: 'inherit' });
}

if (mode !== 'typecheck' && selected.includes('plugins/workbench-shell')) {
  for (const group of ['grid', 'charts']) {
    execFileSync(process.execPath, ['scripts/build-optional-runtime.mjs', group], { stdio: 'inherit' });
  }
  execFileSync(process.execPath, ['--test', 'scripts/runtime.test.mjs'], { stdio: 'inherit' });
}
