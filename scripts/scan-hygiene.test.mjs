import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import { inspect, scanTracked } from './scan-hygiene.mjs';

test('check:guardrails accepts a source-only checkout and still enforces plugin lock versions', t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'source-guardrails-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  execFileSync('git', ['init', '--quiet'], { cwd });
  mkdirSync(path.join(cwd, 'scripts'));
  for (const file of ['verify-all.mjs', 'scan-hygiene.mjs', 'plugin-archive.mjs', 'plugin-scope.mjs']) {
    copyFileSync(new URL(file, import.meta.url), path.join(cwd, 'scripts', file));
  }
  const write = (file, value) => writeFileSync(path.join(cwd, file), JSON.stringify(value));
  const packages = { '': { version: '1.0.0', workspaces: ['packages/*', 'plugins/*'] } };
  write('package.json', packages['']);
  for (const name of ['auth-oidc', 'ontology-core', 'workbench-shell']) {
    const dir = 'plugins/' + name;
    mkdirSync(path.join(cwd, dir), { recursive: true });
    packages[dir] = { name: '@soundworkbench/plugin-' + name, version: '1.0.0' };
    write(dir + '/package.json', packages[dir]);
  }
  write('package-lock.json', { packages });
  const verify = () => execFileSync(process.execPath, ['scripts/verify-all.mjs', '--guardrails-only'],
    { cwd, encoding: 'utf8', stdio: 'pipe' });
  assert.match(verify(), /Guardrails passed/);
  packages['plugins/ontology-core'].version = '1.0.1';
  write('package-lock.json', { packages });
  assert.throws(verify, /Lock version mismatch: plugins\/ontology-core/);
});

test('rejects credential and PII classes without printing matched values', () => {
  for (const [rule, value] of [
    ['private-key', ['-----BEGIN ', 'PRIVATE KEY-----'].join('')],
    ['api-token', 'ghp_' + 'a'.repeat(36)],
    ['api-token', 'github_pat_' + 'a'.repeat(40)],
    ['api-token', 'AKIA' + 'A'.repeat(16)],
    ['api-token', 'xoxb-' + 'a'.repeat(30)],
    ['api-token', 'sk-proj-' + 'a'.repeat(36)],
    ['bearer-token', 'Bearer ' + 'a'.repeat(48)],
    ['literal-secret', 'client_secret = ' + JSON.stringify('production' + 'A'.repeat(24))],
    ['url-credentials', 'https://' + 'user:password@' + 'example.com'],
    ['personal-id', 'ou_' + 'a'.repeat(12)],
    ['national-id', '110101' + '199001011234'],
    ['phone', '138' + '00138000'],
    ['email', 'person@' + 'private.invalid'],
    ['host-path', '/srv/' + 'operator/project/'],
  ]) assert(inspect(value).includes(rule), 'Missing detection: ' + rule);
});

test('permits synthetic fixtures, public dependencies and runtime references', () => {
  for (const value of ['fixture@example.com', 'process.env.CLIENT_SECRET',
    'client_secret = "test-fixture-secret"', 'a'.repeat(64),
    'https://registry.npmjs.org/package', 'https://github.com/project/repo', 'https://app.example.com']) {
    assert.deepEqual(inspect(value, { neutral: true }), []);
  }
});

test('allows the exact GitHub Web Flow address while rejecting other email addresses', () => {
  const github = '@' + 'github.com';
  assert.deepEqual(inspect('noreply' + github), []);
  for (const email of ['someone' + github, 'team-noreply' + github, 'noreply' + github + '.invalid',
    'person' + '@mail.invalid']) {
    assert.deepEqual(inspect(email), ['email']);
  }
});

test('neutral sources reject unknown deployment hosts without a private-name denylist', () => {
  assert(inspect('https://' + 'internal.invalid', { neutral: true }).includes('non-public-domain'));
  assert.deepEqual(inspect('https://' + 'internal.invalid'), []);
});

test('scans tracked text and rejects symlinks', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'hygiene-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  try {
    git('init', '--quiet');
    writeFileSync(path.join(root, 'fixture.txt'), 'ghp_' + 'a'.repeat(36));
    git('add', 'fixture.txt');
    const result = await scanTracked(root);
    assert.equal(result.files, 1);
    assert.equal(result.findings.filter(({ rule }) => rule === 'api-token').length, 1);
    symlinkSync('fixture.txt', path.join(root, 'link'));
    git('add', 'link');
    await assert.rejects(scanTracked(root), /Only regular tracked files/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('rejects archives outside the plugin contract', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'hygiene-binary-test-'));
  try {
    execFileSync('git', ['init', '--quiet'], { cwd: root });
    const fixture = path.join(root, 'fixture.txt');
    writeFileSync(fixture, 'ghp_' + 'a'.repeat(36) + '\0');
    execFileSync('tar', ['-czf', path.join(root, 'fixture.tgz'), '-C', root, 'fixture.txt']);
    rmSync(fixture);
    await assert.rejects(scanTracked(root), /Unexpected public archive path/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('allows only the upstream namespace and component docs, not deployment hosts', () => {
  for (const [base, allowed, other] of [
    ['http://' + 'schemas.openxmlformats.org', '/package/2006/content-types', '/package/2006/content-types/private'],
    ['http://' + 'json-schema.org', '/draft-07/schema#', '/deployment'],
    ['https://' + 'open.feishu.cn', '/open-apis', '/open-apis/internal'],
    ['http://' + 'www.w3.org', '/2000/svg', '/2000/svg/x'],
    ['http://' + 'www.w3.org', '/1999/xhtml', '/1999/xhtml/other'],
    ['https://' + 'radix-ui.com', '/primitives/docs/components/dialog', '/deployment'],
  ]) {
    assert.deepEqual(inspect(base + allowed, { neutral: true }), []);
    assert(inspect(base + other, { neutral: true }).includes('non-public-domain'));
    assert(inspect(base + '.invalid' + allowed, { neutral: true }).includes('non-public-domain'));
  }
});

test('rejects empty components, traversal and extensions of the Radix diagnostic URL', () => {
  const prefix = 'https://' + 'radix-ui.com/primitives/docs/components/';
  const slug = '$' + '{t.docsSlug}';
  assert.deepEqual(inspect(prefix + slug + String.fromCharCode(96), { neutral: true }), []);
  for (const suffix of ['', '..', '../dialog', 'dialog/../private', slug + '/..', 'dialogue',
    'other', 'dialog?target=private', 'dialog#more', 'dialog/%2e%2e']) {
    assert(inspect(prefix + suffix, { neutral: true }).includes('non-public-domain'));
  }
});

test('allows valid PNG visual baselines strictly under e2e/snapshots and scans PNG text chunks', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'hygiene-png-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const makeChunk = (type, payload) => {
    const typeBuf = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(payload.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, payload])) >>> 0, 0);
    return Buffer.concat([len, typeBuf, payload, crc]);
  };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makeChunk('IHDR', Buffer.alloc(13));
  const idat = makeChunk('IDAT', deflateSync(Buffer.from([0])));
  const iend = makeChunk('IEND', Buffer.alloc(0));
  const validPng = Buffer.concat([sig, ihdr, idat, iend]);

  try {
    git('init', '--quiet');
    mkdirSync(path.join(root, 'e2e/snapshots'), { recursive: true });
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), validPng);
    git('add', 'e2e/snapshots/shell-hub-light.png');
    const ok = await scanTracked(root, { neutral: true });
    assert.deepEqual(ok.findings, []);

    // PNG with sensitive tEXt metadata must be flagged
    const dirtyPng = Buffer.concat([sig, ihdr, idat, makeChunk('tEXt', Buffer.from('comment\0ghp_' + 'a'.repeat(36))), iend]);
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), dirtyPng);
    const dirty = await scanTracked(root, { neutral: true });
    assert(dirty.findings.some((f) => f.rule === 'api-token'));

    // PNG with compressed iTXt metadata containing a secret must be inflated and flagged
    const compressedItxt = Buffer.concat([
      Buffer.from('Description\0'),
      Buffer.from([1, 0]),
      Buffer.from('en\0\0'),
      deflateSync(Buffer.from('ghp_' + 'b'.repeat(36))),
    ]);
    const dirtyItxtPng = Buffer.concat([sig, ihdr, idat, makeChunk('iTXt', compressedItxt), iend]);
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), dirtyItxtPng);
    const dirtyItxt = await scanTracked(root, { neutral: true });
    assert(dirtyItxt.findings.some((f) => f.rule === 'api-token'));

    // Non-empty IEND chunk must be rejected
    const badIend = Buffer.concat([sig, ihdr, idat, makeChunk('IEND', Buffer.from('trailing'))]);
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), badIend);
    await assert.rejects(scanTracked(root, { neutral: true }), /Non-empty IEND/);

    // Unknown/private chunk must be rejected
    const unknownChunk = Buffer.concat([sig, ihdr, idat, makeChunk('eXIf', Buffer.from('exif-data')), iend]);
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), unknownChunk);
    await assert.rejects(scanTracked(root, { neutral: true }), /Disallowed PNG chunk/);

    // Corrupted CRC must be rejected
    const badCrc = Buffer.from(validPng);
    badCrc[badCrc.length - 1] ^= 0xff;
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), badCrc);
    await assert.rejects(scanTracked(root, { neutral: true }), /Invalid PNG CRC/);

    // Non-PNG binary under e2e/snapshots must be rejected
    writeFileSync(path.join(root, 'e2e/snapshots/shell-hub-light.png'), Buffer.from('not-a-png\0binary'));
    await assert.rejects(scanTracked(root, { neutral: true }), /Snapshot PNG|Invalid PNG/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
