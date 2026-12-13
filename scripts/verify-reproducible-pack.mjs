import { buildScope } from './plugin-scope.mjs';
import { checkBuiltClient } from './guard-fast.mjs';
import { verifyPluginArchive } from './plugin-archive.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const selected = buildScope();
const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: root, encoding: 'utf8',
}).split('\0').filter(Boolean);
const scratch = mkdtempSync(path.join(tmpdir(), 'platform-reproducible-'));
const digest = (data) => createHash('sha256').update(data).digest('hex');
const run = (args, cwd) => execFileSync('npm', args, { cwd, stdio: 'inherit', timeout: 300_000 });

try {
  const results = [];
  for (const name of ['run1', 'run2']) {
    const checkout = path.join(scratch, name);
    mkdirSync(checkout);
    for (const file of files) {
      // Generated output is deliberately absent: every run must rebuild it.
      if (file.split('/').some((part) => ['dist', 'dist-tar', 'node_modules'].includes(part))) continue;
      const destination = path.join(checkout, file);
      mkdirSync(path.dirname(destination), { recursive: true });
      cpSync(path.join(root, file), destination, { dereference: false });
    }
    // Keep dependency paths local too: esbuild emits relative dependency paths in server bundles.
    run(['ci', '--ignore-scripts', '--no-audit', '--no-fund'], checkout);
    run(['run', 'build', ...selected.map(dir => '--workspace=' + dir)], checkout);
    const packed = new Map();
    for (const workspace of selected) {
      const plugin = path.join(checkout, workspace);
      const pkg = JSON.parse(readFileSync(path.join(plugin, 'package.json'), 'utf8'));
      assert.deepEqual(checkBuiltClient(plugin, path.basename(plugin)), [], 'Built client guard failed for ' + workspace);
      const filename = pkg.name.replace(/^@/, '').replace('/', '-') + '-' + pkg.version + '.tgz';
      const destination = path.join(checkout, 'archives');
      mkdirSync(destination, { recursive: true });
      run(['pack', '--ignore-scripts', '--quiet', '--pack-destination', destination], plugin);
      const archive = path.join(destination, filename);
      packed.set(filename, { archive, bytes: readFileSync(archive), workspace, pkg });
    }
    results.push(packed);
  }
  for (const [filename, { archive, bytes: first, workspace, pkg }] of results[0]) {
    const second = results[1].get(filename).bytes;
    assert.equal(digest(first), digest(second), 'Build digests differ: ' + filename);
    assert.deepEqual(first, second, 'Build bytes differ: ' + filename);
    // Read the index, never an archive that check:all may have overwritten.
    const committed = execFileSync('git', ['show', ':' + workspace + '/dist-tar/' + filename], {
      cwd: root, maxBuffer: 16 * 1024 * 1024,
    });
    const committedArchive = path.join(scratch, filename);
    writeFileSync(committedArchive, committed);
    const actual = await verifyPluginArchive(archive, { manifest: pkg });
    const indexed = await verifyPluginArchive(committedArchive, { manifest: pkg });
    assert.deepEqual(actual.members, indexed.members, 'Archive member digests differ: ' + filename);
    console.log(filename + ' SHA-256 ' + digest(first) + ' (run1 = run2; all '
      + actual.members.length + ' files match committed paths, lengths and SHA-256)');
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
