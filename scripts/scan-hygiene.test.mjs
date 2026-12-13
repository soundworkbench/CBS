import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inspect, scanTracked } from './scan-hygiene.mjs';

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
