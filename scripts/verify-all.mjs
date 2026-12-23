import { localMember, sha256, verifyPluginArchive } from './plugin-archive.mjs';
import { inspect, SNAPSHOT_PNG_PATH, verifySnapshotPng } from './scan-hygiene.mjs';
import { allPlugins, buildScope } from './plugin-scope.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const rootManifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageLock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const workspaces = allPlugins.map((name) => ({
  name, plugin: path.join(root, name), manifest: JSON.parse(readFileSync(path.join(root, name, 'package.json'), 'utf8')),
}));

function scan(text, file) {
  const findings = inspect(text);
  assert(!findings.length, 'Public hygiene failure in ' + file + ': ' + findings.join(', '));
}

async function verifyArchive({ plugin, manifest }, required) {
  const tarName = manifest.name.replace(/^@/, '').replace('/', '-') + '-' + manifest.version + '.tgz';
  const tarDir = path.join(plugin, 'dist-tar');
  const archive = path.join(tarDir, tarName);
  const names = existsSync(tarDir) ? readdirSync(tarDir).filter(file => file.endsWith('.tgz')).sort() : [];
  if (!required && !names.length) return;
  assert.deepEqual(names, [tarName]);
  const summary = await verifyPluginArchive(archive, {
    manifest,
    inspect: (member, text) => scan(text, member),
    compareLocal(member, digest, limit) {
      if (lstatSync(path.join(plugin, member), { throwIfNoEntry: false })) {
        assert.equal(sha256(localMember(plugin, member, limit)), digest, 'Archive is stale: ' + member);
      }
    },
  });
  return { package: manifest.name, archive: tarName, ...summary };
}

async function verify(required = []) {
  assert.equal(packageLock.version, rootManifest.version);
  assert.equal(packageLock.packages[''].version, rootManifest.version);
  for (const { name, manifest } of workspaces) {
    assert.equal(packageLock.packages[name].version, manifest.version, name);
    assert.equal(packageLock.packages[name].name, manifest.name, name);
  }
  const list = (...args) => execFileSync('git', ['ls-files', '-z', ...args], {
    cwd: root, encoding: 'utf8',
  }).split('\0').filter(Boolean);
  const tracked = new Set(list('--cached'));
  for (const file of [...tracked, ...list('--others', '--exclude-standard')]) {
    if (!existsSync(path.join(root, file))) continue;
    assert(!tracked.has(file) || !/^plugins\/[^/]+\/dist-tar\/[^/]*\.tgz$/.test(file),
      'Plugin archives must not be tracked: ' + file);
    assert(!path.basename(file).startsWith('.env'), 'Environment file must stay outside the repository');
    if (SNAPSHOT_PNG_PATH.test(file)) {
      verifySnapshotPng(readFileSync(path.join(root, file)), file, (text, source) => scan(text, source));
    } else if (!file.endsWith('.tgz')) {
      scan(readFileSync(path.join(root, file), 'utf8'), file);
    }
  }
  const archives = [];
  for (const workspace of workspaces) {
    const archive = await verifyArchive(workspace, required.includes(workspace.name));
    if (archive) archives.push(archive);
  }
  const report = process.argv.indexOf('--archive-report');
  if (report !== -1) {
    assert(process.argv[report + 1], 'Supply an archive report filename');
    writeFileSync(process.argv[report + 1], JSON.stringify(archives, null, 2) + '\n', { flag: 'wx' });
  }
  console.log('Guardrails passed: package versions, no tracked plugin archives, public hygiene. Archives verified:', archives.length);
}

if (process.argv.includes('--guardrails-only')) {
  await verify();
} else {
  const selected = new Set(buildScope());
  if (selected.has('plugins/plm')) selected.add('plugins/workbench-shell');
  const args = [...selected].map(dir => '--workspace=' + dir);
  for (const command of ['typecheck', 'build', 'pack:tgz', 'test']) {
    execFileSync('npm', ['run', command, ...args], { cwd: root, stdio: 'inherit' });
  }
  await verify([...selected]);
}
