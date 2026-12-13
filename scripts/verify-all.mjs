import { budget } from '../packages/workbench-kit/runtime.mjs';
import { allPlugins, buildScope } from './plugin-scope.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const rootManifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageLock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const workspaces = allPlugins.map((name) => ({
  name, plugin: path.join(root, name), manifest: JSON.parse(readFileSync(path.join(root, name, 'package.json'), 'utf8')),
}));

const terms = ['\u95e8\u7981', '\u4ea7\u54c1\u89c4\u5212\u4e2d\u5fc3',
  '\u80fd\u529b\u5730\u56fe', '\u9876\u5c42\u8bbe\u8ba1\u84dd\u56fe'];
const patterns = [
  ['restricted terminology', new RegExp(terms.join('|'))],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['credential', /\b(?:AKIA[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b/],
  ['embedded credentials', /https?:\/\/[^\s/"@]+:[^\s/"@]+@[^\s/"@]+/],
  ['personal ID', /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/],
  ['phone number', /(?<![\da-f])1[3-9]\d{9}(?![\da-f])/i],
  ['host path', /\/(?:home|srv)\/[a-z][a-z0-9-]*\//i],
];
const emails = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
function scan(text, file) {
  for (const [name, pattern] of patterns) assert(!pattern.test(text), name + ' found in ' + file);
  for (const mail of text.matchAll(emails)) {
    assert(/@(?:example\.(?:com|org|net)|test\.local|users\.noreply\.github\.com)$/i.test(mail[0]), 'Email found in ' + file);
  }
}

function verifyArchive({ name, plugin, manifest }) {
  assert.equal(packageLock.packages[name].version, manifest.version);
  assert.equal(packageLock.packages[name].name, manifest.name);
  const tarName = manifest.name.replace(/^@/, '').replace('/', '-') + '-' + manifest.version + '.tgz';
  const tarDir = path.join(plugin, 'dist-tar');
  const archive = path.join(tarDir, tarName);
  assert.deepEqual(readdirSync(tarDir).filter((file) => file.endsWith('.tgz')).sort(), [tarName]);
  const tar = (...args) => execFileSync('tar', args, { encoding: 'utf8' });
  const members = tar('-tzf', archive).trim().split('\n').sort();
  const expected = ['LICENSE', 'README.md', 'client.js', 'server.js', 'package.json', 'dist/client/index.js',
    'dist/server/index.js', 'dist/externalVersion.js', 'dist/organization.json'];
  if (name === 'plugins/planning') {
    for (const migration of ['202612110001-create-planning', '202612110002-track-imported-rows',
      '202612110003-annual-review', '202612110004-annual-views']) {
      expected.push('server/migrations/' + migration + '.js', 'dist/server/migrations/' + migration + '.js');
    }
  }
  if (name.endsWith('/workbench-shell')) {
    for (const entry of ['registration', 'browser-registry', 'server-registry']) {
      expected.push('dist/shared/' + entry + '.js', 'dist/shared/' + entry + '.d.ts');
    }
    expected.push('dist/shared/registry.d.ts');
  }
  assert.deepEqual(members, expected.sort().map((file) => 'package/' + file), 'Unexpected files in plugin archive');
  assert(tar('-tvzf', archive).trim().split('\n').every((entry) => entry.startsWith('-')));
  for (const name of members) {
    const data = tar('-xOzf', archive, name);
    scan(data, name);
    if (name === 'package/package.json') {
      const packed = JSON.parse(data);
      assert.equal(packed.name, manifest.name);
      assert.equal(packed.version, manifest.version);
    }
    if (name === 'package/dist/client/index.js') {
      assert(Buffer.byteLength(data) <= (budget[path.basename(plugin)] ?? budget.default), 'Client budget exceeded');
      assert(data.includes('define(' + JSON.stringify(manifest.name) + ','));
    }
    const local = path.join(plugin, name.slice('package/'.length));
    if (existsSync(local)) assert.equal(data, readFileSync(local, 'utf8'), 'Archive is stale: ' + name);
  }
}

function verify() {
  assert.equal(packageLock.packages[''].version, rootManifest.version);
  for (const workspace of workspaces) verifyArchive(workspace);
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root, encoding: 'utf8',
  }).split('\0').filter(Boolean);
  for (const file of files) {
    assert(!path.basename(file).startsWith('.env'), 'Environment file must stay outside the repository');
    if (!file.endsWith('.tgz')) scan(readFileSync(path.join(root, file), 'utf8'), file);
  }
  console.log('Guardrails passed: package version, archive contents and public hygiene.');
}

if (process.argv.includes('--guardrails-only')) {
  verify();
} else {
  const args = buildScope().map(dir => '--workspace=' + dir);
  for (const command of ['typecheck', 'build', 'test', 'pack:tgz']) {
    execFileSync('npm', ['run', command, ...args], { cwd: root, stdio: 'inherit' });
  }
  verify();
}
