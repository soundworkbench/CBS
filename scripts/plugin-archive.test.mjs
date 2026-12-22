import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { chunkDir, declaredArchive, limits, sha256, verifyPluginArchive } from './plugin-archive.mjs';
import { inspect, scanTracked } from './scan-hygiene.mjs';

const packageName = '@soundworkbench/plugin-fixture';
const chunkNames = Array.from({ length: 115 }, (_, index) => 'page-' + String(index).padStart(3, '0'));
const entryBytes = 15_555;
const largestChunk = 228_494;
const clientBytes = 2_099_655;
const dataNames = ['demo-planning.json', 'demo-products.json', 'demo-issues.json', 'sample-a.step', 'sample-b.step', 'sample-c.step'];
const manifest = {
  name: packageName, version: '1.0.0',
  clientChunks: Object.fromEntries(chunkNames.map(id => [id, 'src/client/' + id + '.ts'])),
  archiveFiles: ['dist/THIRD_PARTY_NOTICES.md', ...dataNames.map(name => 'dist/server/data/' + name)],
};

function makeEntry(name, data, type = '0', mode = '0000644') {
  const body = Buffer.from(data);
  const header = Buffer.alloc(512);
  header.write(name, 0, 100);
  header.write(mode, 100);
  header.write('0000000', 108);
  header.write('0000000', 116);
  header.write(body.length.toString(8).padStart(11, '0'), 124);
  header.write('00000000000', 136);
  header.fill(32, 148, 156);
  header.write(type, 156);
  header.write('ustar\0' + '00', 257);
  header.write(header.reduce((sum, n) => sum + n, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([header, body, Buffer.alloc((512 - body.length % 512) % 512)]);
}

function fixture() {
  const { names } = declaredArchive(manifest);
  return Object.fromEntries([...names].map(name => {
    if (name === 'package.json') return [name, JSON.stringify(manifest)];
    if (name.startsWith('dist/client/')) {
      const match = name.match(/(\d+)\.js$/);
      const id = match ? packageName + '/' + name.slice(0, -3) : packageName;
      const index = match && Number(match[1]);
      const rest = clientBytes - entryBytes - largestChunk;
      const count = chunkNames.length - 1;
      const bytes = !match ? entryBytes : index === 0 ? largestChunk :
        Math.floor(rest / count) + Number(index <= rest % count);
      const prefix = 'define(' + JSON.stringify(id) + ',[],()=>\"';
      const suffix = '\");';
      return [name, prefix + 'v'.repeat(bytes - prefix.length - suffix.length) + suffix];
    }
    if (name === 'dist/server/index.js') return [name, '/*' + 's'.repeat(2_545_357) + '*/'];
    if (name.endsWith('.json')) return [name, '{}'];
    if (name.endsWith('.step')) return [name, "ISO-10303-21;\nHEADER;\nENDSEC;\nEND-ISO-10303-21;\n"];
    return [name, 'Fixture\n'];
  }));
}

function tar(files) {
  return Object.entries(files).map(([name, data]) => makeEntry('package/' + name, data));
}

test('verifies 131 members, 115 AMD chunks, 2,099,655 client bytes and 2,545,361 server bytes deterministically', async t => {
  const root = mkdtempSync(path.join(tmpdir(), 'plugin-archive-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = fixture();
  const archive = path.join(root, 'edition.tgz');
  function write(entries, extra = Buffer.alloc(1024)) {
    const bytes = gzipSync(Buffer.concat([...entries, extra]));
    writeFileSync(archive, bytes);
    return bytes;
  }
  const clean = tar(files);
  const bytes = write(clean);
  const inspectMember = (name, text) => assert.deepEqual(inspect(text), [], 'Privacy issue: ' + name);
  const result = await verifyPluginArchive(archive, { manifest, inspect: inspectMember });
  assert.equal(result.sha256, sha256(bytes));
  assert.equal(result.members.length, 131);
  assert.equal(result.members.find(entry => entry.path === 'dist/server/index.js').bytes, 2_545_361);
  const chunks = result.members.filter(entry => entry.path.startsWith(chunkDir));
  assert.equal(chunks.length, 115);
  assert.equal(Math.max(...chunks.map(entry => entry.bytes)), largestChunk);
  assert.equal(result.members.find(entry => entry.path === 'dist/client/index.js').bytes, entryBytes);
  assert.equal(chunks.reduce((n, entry) => n + entry.bytes, entryBytes), clientBytes);
  assert.equal(result.members.find(entry => entry.path.endsWith('.step')).sha256, sha256(files['dist/server/data/sample-a.step']));
  assert.deepEqual(write(clean), bytes);
  assert.deepEqual(await verifyPluginArchive(archive, { manifest, expected: result }), result);

  for (const [name, change, match] of [
    ['oversized entry', list => [makeEntry('package/dist/client/index.js', 'a'.repeat(limits.client + 1)), ...list], /size limit/],
    ['oversized chunk', list => [makeEntry('package/' + chunkDir + chunkNames[0] + '.js', 'a'.repeat(limits.chunk + 1)), ...list], /size limit/],
    ['oversized server', list => [makeEntry('package/dist/server/index.js', 'a'.repeat(limits.server + 1)), ...list], /size limit/],
    ['duplicate', list => [list[0], ...list], /Duplicate tar/],
    ['case-folded duplicate', list => [makeEntry('package/dist/server/data/sample-a.step', 'first'),
      makeEntry('package/dist/server/data/Sample-a.step', 'duplicate'), ...list], /Case-insensitive tar member/],
    ['symlink', list => [makeEntry('package/LICENSE', '', '2'), ...list], /regular tar/],
    ['hardlink', list => [makeEntry('package/LICENSE', '', '1'), ...list], /regular tar/],
    ['device', list => [makeEntry('package/LICENSE', '', '3'), ...list], /regular tar/],
    ['FIFO', list => [makeEntry('package/LICENSE', '', '6'), ...list], /regular tar/],
    ['pax', list => [makeEntry('package/LICENSE', '', 'x'), ...list], /regular tar/],
    ['traversal', list => [makeEntry('package/../LICENSE', ''), ...list], /Unsafe tar path/],
    ['absolute', list => [makeEntry('/package/LICENSE', ''), ...list], /Unsafe tar path/],
    ['backslash', list => [makeEntry('package/a\\LICENSE', ''), ...list], /Unsafe tar path/],
    ['control', list => [makeEntry('package/a\nLICENSE', ''), ...list], /Invalid tar field/],
    ['omitted', list => list.slice(1), /missing plugin/],
    ['stale', list => [makeEntry('package/' + chunkDir + 'stale.js', ''), ...list], /Undeclared tar/],
    ['executable mode', list => [makeEntry('package/dist/server/data/sample-a.step', '', '0', '0000755'), ...list], /Executable read-only/],
    ['privacy in STEP', list => [makeEntry('package/dist/server/data/sample-a.step', 'user' + '@private.' + 'invalid'), ...list], /Privacy issue/],
    ['unlisted data', list => [makeEntry('package/dist/server/data/extra.json', '{}'), ...list], /Undeclared tar/],
    ['native client script', list => [makeEntry('package/dist/client/assets/occt-import-js.js', ''), ...list], /Undeclared tar/],
    ['native client binary', list => [makeEntry('package/dist/client/assets/occt-import-js.wasm', ''), ...list], /Undeclared tar/],
    ['public HTML', list => [makeEntry('package/dist/server/assets/diagram.html', ''), ...list], /Undeclared tar/],
    ['public WebP', list => [makeEntry('package/dist/server/assets/media/image.webp', ''), ...list], /Undeclared tar/],
  ]) await t.test(name, async () => {
    write(change(clean));
    await assert.rejects(verifyPluginArchive(archive, { manifest, inspect: inspectMember }), match);
  });

  await t.test('bounded expansion, missing terminator and gzip truncation', async () => {
    write(clean, Buffer.alloc(limits.uncompressed));
    await assert.rejects(verifyPluginArchive(archive, { manifest }), /Expanded archive limit/);
    write(clean, Buffer.alloc(512));
    await assert.rejects(verifyPluginArchive(archive, { manifest }), /Truncated tar/);
    write(clean, Buffer.concat([Buffer.alloc(1024), Buffer.from('trailing data')]));
    await assert.rejects(verifyPluginArchive(archive, { manifest }), /Unexpected bytes after tar end/);
    writeFileSync(archive, bytes.subarray(0, -8));
    await assert.rejects(verifyPluginArchive(archive, { manifest }), /unexpected end/i);
  });

  await t.test('rejects aggregate chunk bytes even when every chunk is within its own limit', async () => {
    const inflated = { ...files };
    for (const id of chunkNames.slice(0, Math.floor(limits.chunkBytes / limits.chunk) + 1)) {
      const name = chunkDir + id + '.js';
      inflated[name] += ' '.repeat(limits.chunk - inflated[name].length);
    }
    write(tar(inflated));
    await assert.rejects(verifyPluginArchive(archive, { manifest }), /Client chunk limits exceeded/);
  });

  await t.test('changing a permitted member invalidates the digest manifest', async () => {
    write(tar({ ...files, 'README.md': 'Different contents\n' }));
    await assert.rejects(verifyPluginArchive(archive, { manifest, expected: result }), /SHA-256 mismatch/);
  });

  await t.test('hygiene scans packed text without the 1 MiB child-process ceiling', async () => {
    const checkout = path.join(root, 'hygiene');
    const plugin = path.join(checkout, 'plugins/fixture');
    mkdirSync(path.join(plugin, 'dist-tar'), { recursive: true });
    execFileSync('git', ['init', '--quiet'], { cwd: checkout });
    write(tar({ ...files, 'dist/server/index.js': files['dist/server/index.js'] + '\n' + 'ghp_' + 'q'.repeat(36) }));
    writeFileSync(path.join(plugin, 'package.json'), JSON.stringify(manifest));
    writeFileSync(path.join(plugin, 'dist-tar/soundworkbench-plugin-fixture-1.0.0.tgz'), gzipSync(Buffer.concat(
      [...tar({ ...files, 'dist/server/index.js': files['dist/server/index.js'] + '\n' + 'ghp_' + 'q'.repeat(36) }), Buffer.alloc(1024)],
    )));
    const result = await scanTracked(checkout);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].rule, 'api-token');
  });
});

test('keeps archive declarations restricted and base plugins fixed', () => {
  assert.equal(declaredArchive({ name: '@soundworkbench/plugin-auth-oidc' }).names.size, 9);
  assert.equal(declaredArchive({ name: '@soundworkbench/plugin-ontology-core' }).names.size, 9);
  const shell = { name: '@soundworkbench/plugin-workbench-shell' };
  assert.equal(declaredArchive(shell).names.size, 16);
  const dialogs = { ...shell, clientChunks: { admin: 'src/client/AdminCenterDialog.tsx' } };
  assert.ok(declaredArchive(dialogs).names.has('dist/client/chunks/admin.js'));
  assert.throws(() => declaredArchive({ ...dialogs, archiveFiles: ['dist/server/data/item.json'] }), /Shell cannot/);
  assert.throws(() => declaredArchive({ ...dialogs, serverMigrations: ['202612010000-example'] }), /Shell cannot/);
  assert.throws(() => declaredArchive({ ...shell, clientChunks: { admin: '../admin.tsx' } }), /Invalid client chunk/);
  assert.throws(() => declaredArchive({ ...manifest, wasmRuntimes: ['occt-import-js@0.0.23'] }), /cannot declare native/);
  assert.throws(() => declaredArchive({ ...manifest, archiveFiles: [
    'dist/server/data/Detail/Example.json', 'dist/server/data/detail/example.json',
  ] }), /Case-insensitive archive member/);
  for (const name of ['THIRD_PARTY_NOTICES.md', 'dist/server/data/run.js', 'dist/server/data/.secret.txt',
    'dist/server/data/sample.js.txt', 'dist/server/data/case.test.json', 'dist/server/data/src/sample.json',
    'dist/server/data/../x.txt', 'dist/server/data/file.bin', 'dist/server/data/folder\\file.txt']) {
    assert.throws(() => declaredArchive({ ...manifest, archiveFiles: [name] }), /Invalid read-only/);
  }
  for (const id of ['../escape', 'a/b', 'a\n', 'constructor.js', 'mixedCase']) {
    assert.throws(() => declaredArchive({ ...manifest, clientChunks: { [id]: 'src/client/entry.ts' } }), /Invalid client chunk/);
  }
  assert.throws(() => declaredArchive({ ...manifest, clientChunks: Object.fromEntries(
    Array.from({ length: limits.chunks + 1 }, (_, index) => ['p' + index, 'src/client/chunk.ts']),
  ) }), /chunk count/);
  assert.throws(() => declaredArchive({ ...manifest, archiveFiles: Array.from({ length: 148 }, (_, index) =>
    'dist/server/data/item-' + index + '.json') }), /member count/);
});
