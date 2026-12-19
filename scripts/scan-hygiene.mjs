import { allPlugins, pluginName } from './plugin-scope.mjs';
import { verifyPluginArchive } from './plugin-archive.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { crc32, inflateSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Report rule names and locations only; never print a matched value.
const root = fileURLToPath(new URL('..', import.meta.url));
export const rules = [
  ['restricted-terminology', /\u95e8\u7981|\u4ea7\u54c1\u89c4\u5212\u4e2d\u5fc3|\u80fd\u529b\u5730\u56fe|\u9876\u5c42\u8bbe\u8ba1\u84dd\u56fe/],
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED )?PRIVATE KEY-----/],
  ['api-token', /\b(?:AKIA[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,}|xox[baprs]-[A-Za-z0-9-]{10,}|sk-(?:proj-)?[A-Za-z0-9_-]{24,})\b/],
  ['bearer-token', /\bBearer\s+(?!test[-_]|mock[-_]|fake[-_]|dummy[-_]|example)[A-Za-z0-9._-]{36,}/i],
  ['literal-secret', /\b(?:password|passwd|client[_-]?secret|api[_-]?key|access[_-]?token|signing[_-]?key|secret)\b["']?\s*[:=]\s*["'](?!["']|\$\{|test[-_]|mock[-_]|fake[-_]|dummy[-_]|example|process\.env)[A-Za-z0-9+/_=-]{12,}["']/i],
  ['url-credentials', /https?:\/\/[^\s/"@]+:[^\s/"@]+@/],
  ['personal-id', /\b(?:ou|on|oc)_[A-Za-z0-9]{10,}\b/],
  ['national-id', /(?<![\da-f])(?<!\d\.)\d{17}[\dX](?![\da-f])/i],
  ['phone', /(?<![\da-f])(?:\+?86[- ]?)?1[3-9]\d{9}(?![\da-f])/i],
  ['host-path', /\/(?:home|srv|Users)\/[a-z][a-z0-9-]*\//i],
];
const emails = /(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const allowedEmail = /(?:^noreply@github\.com|@(?:example\.(?:com|org|net)|test\.local|users\.noreply\.github\.com))$/i;

export function inspect(text, { neutral = false } = {}) {
  // Exact public schema identifiers, standards namespaces, and library diagnostics only.
  const references = /^(?:http:\/\/(?:schemas\.openxmlformats\.org\/(?:officeDocument\/2006\/relationships(?:\/(?:styles|sharedStrings|worksheet))?|package\/2006\/(?:content-types|relationships)|spreadsheetml\/2006\/main)|json-schema\.org\/(?:draft-07\/)?schema#?|\[\$\{[\w$]+(?:\.value)?\}\])|https:\/\/open\.feishu\.cn\/open-apis(?:\/auth\/v3\/tenant_access_token\/internal)?)(?=["'\x60\s]|$)/;
  const domains = [...text.matchAll(/https?:\/\/([^\s/"'<>`]+)/g)].filter(match =>
    !references.test(text.slice(match.index)) &&
    !/^http:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xhtml)(?=["'\s]|$)/.test(text.slice(match.index)) &&
    !/^https:\/\/radix-ui\.com\/primitives\/docs\/components\/(?:dialog|\$\{[a-zA-Z_$][\w$]*\.docsSlug\})(?=["'\x60\s]|$)/.test(text.slice(match.index))
  ).map(([, host]) =>
    host.split('@').at(-1).replace(/:[^:]*$/, '').replace(/[.?#]+$/, ''));
  const publicDomain = /(?:^|\.)(?:example\.(?:com|org|net|invalid)|example|localhost|github\.com|githubusercontent\.com|npmjs\.org|apache\.org|tailwindcss\.com|opencollective\.com|tidelift\.com)$/i;
  const privateDomain = neutral && domains.some((host) => !publicDomain.test(host) && !/^127(?:\.\d+){1,3}$/.test(host));
  return [...rules.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
    ...([...text.matchAll(emails)].some(([value]) => !allowedEmail.test(value)) ? ['email'] : []),
    ...(privateDomain ? ['non-public-domain'] : [])];
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const SNAPSHOT_PNG_PATH = /^e2e\/snapshots\/[a-z0-9][a-z0-9._-]*\.png$/;
const MAX_SNAPSHOT_PNG_BYTES = 1024 * 1024;
const MAX_PNG_TEXT_INFLATE_BYTES = 256 * 1024;
const ALLOWED_PNG_CHUNKS = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'cHRM', 'gAMA', 'iCCP',
  'sBIT', 'sRGB', 'bKGD', 'hIST', 'pHYs', 'sPLT', 'tIME', 'tEXt', 'iTXt', 'zTXt',
]);

export function verifySnapshotPng(data, file, scanText) {
  assert(data.length >= 33 && data.length <= MAX_SNAPSHOT_PNG_BYTES, 'Snapshot PNG size out of bounds: ' + file);
  assert(data.subarray(0, 8).equals(PNG_SIGNATURE), 'Invalid PNG signature: ' + file);
  let offset = 8;
  let chunkIndex = 0;
  let sawIhdr = false;
  let sawIdat = false;
  let sawIend = false;
  while (offset + 12 <= data.length) {
    const length = data.readUInt32BE(offset);
    const typeBytes = data.subarray(offset + 4, offset + 8);
    const type = typeBytes.toString('ascii');
    const chunkEnd = offset + 12 + length;
    assert(chunkEnd <= data.length, 'Truncated PNG chunk in ' + file);
    assert(ALLOWED_PNG_CHUNKS.has(type), 'Disallowed PNG chunk ' + type + ' in ' + file);

    const payload = data.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = data.readUInt32BE(offset + 8 + length);
    const actualCrc = crc32(data.subarray(offset + 4, offset + 8 + length)) >>> 0;
    assert.equal(actualCrc, expectedCrc, 'Invalid PNG CRC for ' + type + ' in ' + file);

    if (chunkIndex === 0) {
      assert.equal(type, 'IHDR', 'First PNG chunk must be IHDR in ' + file);
      assert.equal(length, 13, 'Invalid IHDR length in ' + file);
      sawIhdr = true;
    } else if (type === 'IHDR') {
      assert.fail('Duplicate IHDR chunk in ' + file);
    }

    if (type === 'IDAT') sawIdat = true;

    if (type === 'IEND') {
      assert.equal(length, 0, 'Non-empty IEND chunk in ' + file);
      sawIend = true;
      offset = chunkEnd;
      break;
    }

    if (type === 'tEXt') {
      const sep = payload.indexOf(0);
      assert(sep > 0, 'Malformed tEXt chunk in ' + file);
      scanText(payload.toString('utf8').replace(/\0/g, '\n'), file + '!tEXt');
    } else if (type === 'zTXt') {
      const sep = payload.indexOf(0);
      assert(sep > 0 && sep + 2 <= payload.length && payload[sep + 1] === 0, 'Malformed zTXt chunk in ' + file);
      const keyword = payload.subarray(0, sep).toString('utf8');
      const text = inflateSync(payload.subarray(sep + 2), { maxOutputLength: MAX_PNG_TEXT_INFLATE_BYTES }).toString('utf8');
      scanText(keyword + '\n' + text, file + '!zTXt');
    } else if (type === 'iTXt') {
      const kwEnd = payload.indexOf(0);
      assert(kwEnd > 0 && kwEnd + 3 <= payload.length, 'Malformed iTXt chunk in ' + file);
      const keyword = payload.subarray(0, kwEnd).toString('utf8');
      const compressionFlag = payload[kwEnd + 1];
      const compressionMethod = payload[kwEnd + 2];
      assert(compressionFlag === 0 || compressionFlag === 1, 'Invalid iTXt compression flag in ' + file);
      assert(compressionMethod === 0, 'Invalid iTXt compression method in ' + file);
      const langEnd = payload.indexOf(0, kwEnd + 3);
      assert(langEnd !== -1, 'Malformed iTXt language tag in ' + file);
      const transEnd = payload.indexOf(0, langEnd + 1);
      assert(transEnd !== -1, 'Malformed iTXt translated keyword in ' + file);
      const lang = payload.subarray(kwEnd + 3, langEnd).toString('utf8');
      const translated = payload.subarray(langEnd + 1, transEnd).toString('utf8');
      const rawText = payload.subarray(transEnd + 1);
      const text = compressionFlag === 1
        ? inflateSync(rawText, { maxOutputLength: MAX_PNG_TEXT_INFLATE_BYTES }).toString('utf8')
        : rawText.toString('utf8');
      scanText([keyword, lang, translated, text].join('\n'), file + '!iTXt');
    }

    offset = chunkEnd;
    chunkIndex++;
  }
  assert(sawIhdr && sawIdat && sawIend && offset === data.length, 'Malformed PNG structure: ' + file);
}

export async function scanTracked(checkout, options = {}) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: checkout, encoding: 'utf8',
  }).split('\0').filter(Boolean);
  const findings = [];
  let scanned = 0;
  const scan = (text, name) => text.split(/\r?\n/).forEach((line, index) => {
    for (const rule of inspect(line, options)) findings.push({ rule, path: inspect(name, options).length ? "<restricted-path>" : name, line: index + 1 });
  });
  for (const file of files) {
    // A missing index entry in the worktree is a deletion. Dangling symlinks still fail.
    const stat = lstatSync(path.join(checkout, file), { throwIfNoEntry: false });
    if (!stat) continue;
    assert(stat.isFile() && stat.nlink === 1, 'Only regular tracked files are permitted');
    scanned++;
    if (/^\.env(?:\.|$)/i.test(path.basename(file))) findings.push({ rule: 'environment-file', path: inspect(file, options).length ? '<restricted-path>' : file, line: 0 });
    scan(file, file);
    if (file.endsWith('.tgz')) {
      const plugin = /^plugins\/([a-z0-9-]+)\/dist-tar\/[^/]+\.tgz$/.exec(file);
      assert(plugin, 'Unexpected public archive path');
      const manifest = JSON.parse(readFileSync(path.join(checkout, 'plugins', plugin[1], 'package.json'), 'utf8'));
      await verifyPluginArchive(path.join(checkout, file), {
        manifest,
        inspect(name, text) {
          scan(name, file + '!/' + name);
          scan(text, file + '!/' + name);
        },
      });
    } else if (SNAPSHOT_PNG_PATH.test(file)) {
      const data = readFileSync(path.join(checkout, file));
      verifySnapshotPng(data, file, scan);
    } else {
      const data = readFileSync(path.join(checkout, file));
      assert(!data.includes(0), 'Unexpected binary file');
      scan(data.toString('utf8'), file);
    }
  }
  try {
    const metadata = execFileSync('git', ['show', '-s', '--format=%an%n%ae%n%cn%n%ce%n%B', 'HEAD'],
      { cwd: checkout, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    scan(metadata, '<git:HEAD>');
  } catch (error) {
    const count = execFileSync('git', ['rev-list', '--all', '--count'], { cwd: checkout, encoding: 'utf8' });
    if (count.trim() !== '0') throw error;
  }
  return { files: scanned, findings };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await scanTracked(root, { neutral: true });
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
    assert(!files.some(file => file.startsWith('org/active/') && existsSync(path.join(root, file))),
      'Organization overrides belong outside the shared source');
    assert.equal(JSON.parse(readFileSync(path.join(root, 'packages/workbench-kit/package.json'), 'utf8')).name,
      '@soundworkbench/workbench-kit');
    for (const workspace of allPlugins) {
      const pkg = JSON.parse(readFileSync(path.join(root, workspace, 'package.json'), 'utf8'));
      assert.equal(pkg.name, pluginName(workspace));
    }
    for (const finding of result.findings) console.error(JSON.stringify(finding));
    console.log('Hygiene: files=' + result.files + ' findings=' + result.findings.length);
    process.exitCode = result.findings.length ? 1 : 0;
  } catch {
    console.error('Hygiene: scan failed (invalid or unreadable input)');
    process.exitCode = 1;
  }
}
