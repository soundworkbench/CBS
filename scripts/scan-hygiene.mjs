import { allPlugins } from './plugin-scope.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Report rule names and locations only; never print a matched value.
const root = fileURLToPath(new URL('..', import.meta.url));
export const rules = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ['api-token', /\b(?:AKIA[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b/],
  ['bearer-token', /\bBearer\s+(?!test[-_]|mock[-_]|fake[-_]|dummy[-_]|example)[A-Za-z0-9._-]{36,}/i],
  ['literal-secret', /\b(?:password|passwd|client[_-]?secret|api[_-]?key|access[_-]?token|signing[_-]?key|secret)\b["']?\s*[:=]\s*["'](?!["']|\$\{|test[-_]|mock[-_]|fake[-_]|dummy[-_]|example|process\.env)[A-Za-z0-9+/_=-]{12,}["']/i],
  ['url-credentials', /https?:\/\/[^\s/"@]+:[^\s/"@]+@/],
  ['personal-id', /\b(?:ou|on|oc)_[A-Za-z0-9]{10,}\b/],
  ['national-id', /(?<![\da-f])\d{17}[\dX](?![\da-f])/i],
  ['phone', /(?<![\da-f])(?:\+?86[- ]?)?1[3-9]\d{9}(?![\da-f])/i],
  ['host-path', /\/(?:home|srv|Users)\/[a-z][a-z0-9-]*\//i],
];
const emails = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const allowedEmail = /@(?:example\.(?:com|org|net)|test\.local|users\.noreply\.github\.com)$/i;

export function inspect(text, { neutral = false } = {}) {
  // Exact public schema identifiers and library diagnostics only.
  const references = /^(?:http:\/\/(?:schemas\.openxmlformats\.org\/(?:officeDocument\/2006\/relationships(?:\/(?:styles|sharedStrings|worksheet))?|package\/2006\/(?:content-types|relationships)|spreadsheetml\/2006\/main)|json-schema\.org\/(?:draft-07\/)?schema#?|\[\$\{[\w$]+(?:\.value)?\}\])|https:\/\/open\.feishu\.cn\/open-apis(?:\/auth\/v3\/tenant_access_token\/internal)?)(?=["'\x60\s]|$)/;
  const domains = [...text.matchAll(/https?:\/\/([^\s/"'<>`]+)/g)].filter(match =>
    !references.test(text.slice(match.index)) &&
    !/^http:\/\/www\.w3\.org\/2000\/svg(?=["'\s]|$)/.test(text.slice(match.index)) &&
    !/^https:\/\/radix-ui\.com\/primitives\/docs\/components\/(?:dialog|\$\{[a-zA-Z_$][\w$]*\.docsSlug\})(?=["'\x60\s]|$)/.test(text.slice(match.index))
  ).map(([, host]) =>
    host.split('@').at(-1).replace(/:[^:]*$/, '').replace(/[.?#]+$/, ''));
  const publicDomain = /(?:^|\.)(?:example\.(?:com|org|net|invalid)|example|localhost|github\.com|githubusercontent\.com|npmjs\.org|apache\.org|tailwindcss\.com|opencollective\.com|tidelift\.com)$/i;
  const privateDomain = neutral && domains.some((host) => !publicDomain.test(host) && !/^127(?:\.\d+){1,3}$/.test(host));
  return [...rules.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
    ...([...text.matchAll(emails)].some(([value]) => !allowedEmail.test(value)) ? ['email'] : []),
    ...(privateDomain ? ['non-public-domain'] : [])];
}

export function scanTracked(checkout, options = {}) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: checkout, encoding: 'utf8',
  }).split('\0').filter(Boolean);
  const findings = [];
  const scan = (text, name) => text.split(/\r?\n/).forEach((line, index) => {
    for (const rule of inspect(line, options)) findings.push({ rule, path: inspect(name, options).length ? "<restricted-path>" : name, line: index + 1 });
  });
  for (const file of files) {
    assert(lstatSync(path.join(checkout, file)).isFile(), 'Only regular tracked files are permitted');
    if (/^\.env(?:\.|$)/i.test(path.basename(file))) findings.push({ rule: 'environment-file', path: inspect(file, options).length ? '<restricted-path>' : file, line: 0 });
    scan(file, file);
    if (file.endsWith('.tgz')) {
      const archive = path.join(checkout, file);
      const members = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n');
      const modes = execFileSync('tar', ['-tvzf', archive], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n');
      assert(modes.every((line) => /^[d-]/.test(line)), 'Archive links and special files are forbidden');
      for (const member of members) {
        if (member.endsWith('/')) continue;
        const data = execFileSync('tar', ['-xOzf', archive, member], { maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
        assert(!data.includes(0), 'Unexpected binary archive member');
        scan(data.toString('utf8'), file + '!/' + member);
      }
    } else {
      const data = readFileSync(path.join(checkout, file));
      assert(!data.includes(0), 'Unexpected binary file');
      scan(data.toString('utf8'), file);
    }
  }
  return { files: files.length, findings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = scanTracked(root, { neutral: true });
    // Organization identity is defined at one neutral boundary, never by a private-name denylist.
    const org = JSON.parse(readFileSync(path.join(root, 'org/default/organization.json'), 'utf8'));
    assert.equal(org.organizationId, 'default');
    assert.equal(org.brandName, 'SoundWorkbench');
    assert.equal(org.shortName, 'Workbench');
    assert.equal(org.theme.preset, 'neutral');
    assert.deepEqual(org.theme.designPackages, []);
    assert.equal(org.shell.pilotHost, '');
    assert.equal(org.oidc.authBaseUrl, '');
    assert.equal(org.oidc.appBaseUrl, '');
    assert.deepEqual(org.oidc.allowedOrigins, []);
    const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0');
    assert(!files.some((file) => file.startsWith('org/active/')), 'Organization overrides belong outside the shared source');
    assert.equal(JSON.parse(readFileSync(path.join(root, 'packages/workbench-kit/package.json'), 'utf8')).name,
      '@soundworkbench/workbench-kit');
    for (const workspace of allPlugins) {
      const pkg = JSON.parse(readFileSync(path.join(root, workspace, 'package.json'), 'utf8'));
      assert.equal(pkg.name, '@soundworkbench/plugin-' + path.basename(workspace));
    }
    for (const finding of result.findings) console.error(JSON.stringify(finding));
    console.log('Hygiene: files=' + result.files + ' findings=' + result.findings.length);
    process.exitCode = result.findings.length ? 1 : 0;
  } catch {
    console.error('Hygiene: scan failed (invalid or unreadable input)');
    process.exitCode = 1;
  }
}
