import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { Transform, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

const KiB = 1024;
const MiB = 1024 * KiB;
export const limits = Object.freeze({
  client: 384 * KiB, legacyShell: 768 * KiB, chunk: 384 * KiB, chunks: 160,
  chunkBytes: 8 * MiB, server: 6 * MiB, data: MiB, notice: 256 * KiB,
  members: 256, uncompressed: 16 * MiB, compressed: 16 * MiB,
});
const base = ['LICENSE', 'README.md', 'client.js', 'server.js', 'package.json', 'dist/client/index.js',
  'dist/server/index.js', 'dist/externalVersion.js', 'dist/organization.json'];
const shell = ['dist/shared/registry.d.ts', ...['registration', 'browser-registry', 'server-registry']
  .flatMap(name => ['dist/shared/' + name + '.js', 'dist/shared/' + name + '.d.ts'])];
export const notice = 'dist/THIRD_PARTY_NOTICES.md';
export const chunkDir = 'dist/client/chunks/';
export const sha256 = data => createHash('sha256').update(data).digest('hex');
const decoder = new TextDecoder('utf-8', { fatal: true });
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const chunkId = /^[a-z][a-z0-9-]{0,63}(?![\s\S])/;
const migrationId = /^[0-9]{12}-[a-z0-9][a-z0-9-]{0,63}(?![\s\S])/;
const migrationDirs = ['server/migrations/', 'dist/server/migrations/'];
const pluginName = /^@[a-z0-9][a-z0-9-]*\/plugin-[a-z0-9][a-z0-9-]*(?![\s\S])/;
const srcPath = /^src\/client\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[cm]?[jt]sx?(?![\s\S])/;
const safePath = /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)*(?![\s\S])/;
const dataExt = /\.(?:json|step|stp|md|txt|svg)$/;
const nonData = /(?:^|[./_-])(?:node_modules|__tests__|__fixtures__|test|tests|spec|src|source|js|mjs|cjs|ts|tsx|jsx|sh|bash|py|rb|exe|wasm)(?=[./_-]|$)/i;

export function declaredArchive(manifest) {
  assert(pluginName.test(manifest.name), 'Invalid plugin package name');
  assert(manifest.wasmRuntimes === undefined, 'Public plugin archives cannot declare native runtimes');
  const isShell = manifest.name.endsWith('/plugin-workbench-shell');
  const chunks = manifest.clientChunks === undefined ? {} : manifest.clientChunks;
  const extra = manifest.archiveFiles === undefined ? [] : manifest.archiveFiles;
  const migrations = manifest.serverMigrations === undefined ? [] : manifest.serverMigrations;
  assert(plainObject(chunks), 'clientChunks must be an object');
  assert(Array.isArray(extra), 'archiveFiles must be an array');
  assert(Array.isArray(migrations), 'serverMigrations must be an array');
  const entries = Object.entries(chunks).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  assert(entries.length <= limits.chunks, 'Client chunk count exceeded');
  assert(!isShell || (!entries.length && !extra.length && !migrations.length), 'Shell archive uses its fixed legacy contract');
  for (const [id, entry] of entries) {
    assert(chunkId.test(id) && typeof entry === 'string' && srcPath.test(entry), 'Invalid client chunk declaration');
  }
  const names = new Set([...base, ...(isShell ? shell : []), ...entries.map(([id]) => chunkDir + id + '.js')]);
  for (const file of extra) {
    assert(typeof file === 'string' && (file === notice ||
      (file.startsWith('dist/server/data/') && safePath.test(file) && dataExt.test(file) && !nonData.test(file.slice(17)))),
    'Invalid read-only archive file declaration');
    assert(!names.has(file), 'Duplicate declared archive file');
    names.add(file);
  }
  for (const id of migrations) {
    assert(typeof id === 'string' && migrationId.test(id), 'Invalid server migration declaration');
    for (const dir of migrationDirs) {
      const file = dir + id + '.js';
      assert(!names.has(file), 'Duplicate declared server migration');
      names.add(file);
    }
  }
  assert(names.size <= limits.members, 'Archive member count exceeded');
  assert(new Set([...names].map(name => name.toLowerCase())).size === names.size,
    'Case-insensitive archive member collision');
  assert([...names].every(name => Buffer.byteLength('package/' + name) <= 100), 'Archive path exceeds ustar contract');
  return { entries, extra, migrations, names, isShell };
}

function budgetFor(name, isShell) {
  if (name === 'dist/client/index.js') return isShell ? limits.legacyShell : limits.client;
  if (name.startsWith(chunkDir)) return limits.chunk;
  if (name === 'dist/server/index.js') return limits.server;
  if (name.startsWith('dist/server/data/')) return limits.data;
  return limits.notice;
}

// Check each path component before reading declared assets or comparing build output.
export function localMember(root, name, limit) {
  assert(safePath.test(name), 'Unsafe local member path');
  let file = root;
  const parts = name.split('/');
  for (const part of parts.slice(0, -1)) {
    file = path.join(file, part);
    assert(lstatSync(file).isDirectory(), 'Expected a regular directory');
  }
  file = path.join(file, parts.at(-1));
  assert(lstatSync(file).isFile(), 'Expected a regular single-link file');
  const handle = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(handle);
    assert(stat.isFile() && stat.nlink === 1, 'Expected a regular single-link file');
    assert(stat.size <= limit, 'File size limit exceeded');
    const bytes = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(handle, bytes, offset, bytes.length - offset, null);
      if (!count) break;
      offset += count;
    }
    assert.equal(offset, stat.size, 'Member changed while being read');
    return bytes.subarray(0, offset);
  } finally {
    closeSync(handle);
  }
}

const svgElements = new Set(['svg', 'g', 'path', 'circle', 'ellipse', 'line', 'rect', 'polygon', 'polyline', 'title', 'desc']);
const svgAttributes = new Set(('xmlns viewBox width height x y x1 x2 y1 y2 cx cy r rx ry d points transform ' +
  'fill stroke opacity fill-opacity stroke-opacity stroke-width stroke-linecap stroke-linejoin ' +
  'stroke-dasharray stroke-dashoffset fill-rule clip-rule role aria-label').split(' '));

function checkSvg(text) {
  const markup = text.replace(/^\s*<\?xml version=["']1\.0["'](?: encoding=["']UTF-8["'])?\?>/i, '').trim();
  assert(/^<svg(?:\s|>)/.test(markup), 'Expected passive SVG');
  const tags = [];
  let cursor = 0;
  for (const match of markup.matchAll(/<(\/?)([A-Za-z]+)([^<>]*?)(\/?)>/g)) {
    assert(!/[<>&]/.test(markup.slice(cursor, match.index)), 'Unsafe SVG text');
    const [, end, name, attributes, selfClosing] = match;
    assert(svgElements.has(name), 'Unsafe SVG element');
    if (end) {
      assert(!attributes.trim() && !selfClosing && tags.pop() === name, 'Invalid SVG nesting');
    } else {
      assert(cursor === 0 || tags.length > 0, 'Expected one SVG root');
      let left = attributes;
      while (left.trim()) {
        const attr = /^\s+([A-Za-z][A-Za-z-]*)\s*=\s*(["'])([^"'<>]*)\2/.exec(left);
        assert(attr && svgAttributes.has(attr[1]), 'Unsafe SVG attribute');
        assert(attr[1] === 'xmlns' ? attr[3] === 'http://www.w3.org/2000/svg' :
          !/[&:\\]/.test(attr[3]) && !/url\s*\(/i.test(attr[3]), 'Unsafe SVG attribute value');
        left = left.slice(attr[0].length);
      }
      if (!selfClosing) tags.push(name);
    }
    cursor = match.index + match[0].length;
  }
  assert(cursor === markup.length && !tags.length, 'Invalid SVG markup');
}

export function memberText(name, data) {
  assert(!data.includes(0), 'NUL in text archive member');
  const text = decoder.decode(data);
  if (name.startsWith('dist/server/data/')) {
    assert(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text), 'Control character in read-only data');
    if (name.endsWith('.json')) JSON.parse(text);
    if (name.endsWith('.svg')) checkSvg(text);
  }
  return text;
}

function field(header, offset, length) {
  const bytes = header.subarray(offset, offset + length);
  const nul = bytes.indexOf(0);
  const value = nul === -1 ? bytes : bytes.subarray(0, nul);
  assert(nul === -1 || bytes.subarray(nul).every(byte => byte === 0), 'Invalid tar field padding');
  assert(value.every(byte => byte >= 32 && byte <= 126), 'Invalid tar field character');
  return value.toString('ascii');
}

function octal(bytes) {
  const value = bytes.toString('latin1');
  assert(/^[ ]*[0-7]+[ \0]*$/.test(value), 'Invalid tar number');
  return Number.parseInt(value.trim(), 8);
}

const block = 512;
const packagePrefix = 'package/';
const hashFormat = /^[0-9a-f]{64}(?![\s\S])/;
function tarHeader(header) {
  const checksum = header.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0);
  assert.equal(octal(header.subarray(148, 156)), checksum, 'Invalid tar header checksum');
  assert(header.subarray(257, 265).equals(Buffer.from('ustar\0' + '00')), 'Expected a ustar archive');
  assert((header[156] === 48 || header[156] === 0) && header.subarray(157, 257).every(byte => byte === 0),
    'Only regular tar members are allowed');
  const mode = octal(header.subarray(100, 108));
  assert((mode & 0o7000) === 0, 'Special tar permissions are forbidden');
  const prefix = field(header, 345, 155);
  const full = (prefix ? prefix + '/' : '') + field(header, 0, 100);
  assert(full.startsWith(packagePrefix) && full.length <= 100 && safePath.test(full), 'Unsafe tar path');
  const name = full.slice(packagePrefix.length);
  if (mode & 0o111) assert(!name.startsWith('dist/server/data/') && name !== notice, 'Executable read-only member');
  const size = octal(header.subarray(124, 136));
  assert(Number.isSafeInteger(size), 'Invalid tar size');
  return { name, size };
}

function expectEligible(name, isShell) {
  return base.includes(name) || (isShell && shell.includes(name)) || name === notice ||
    (name.startsWith(chunkDir) && name.endsWith('.js') && chunkId.test(name.slice(chunkDir.length, -3))) ||
    migrationDirs.some(dir => name.startsWith(dir) && name.endsWith('.js') && migrationId.test(name.slice(dir.length, -3))) ||
    (name.startsWith('dist/server/data/') && dataExt.test(name) && !nonData.test(name.slice(17)));
}

// The largest retained content is one bounded member. Both hashes are computed
// during reads. Validation errors destroy the input and gunzip through pipeline.
export async function verifyPluginArchive(archive, { manifest, packageName = manifest?.name, inspect, compareLocal, expected } = {}) {
  assert(pluginName.test(packageName), 'Expected plugin package name');
  const isShell = packageName.endsWith('/plugin-workbench-shell');
  const declared = manifest && declaredArchive(manifest);
  const handle = await open(archive, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    assert(info.isFile() && info.nlink === 1 && info.size <= limits.compressed, 'Invalid or oversized compressed archive');
    const archiveHash = createHash('sha256');
    const members = new Map();
    const foldedNames = new Set();
    let compressed = 0;
    let expanded = 0;
    let chunkBytes = 0;
    let chunkCount = 0;
    let zeroBlocks = 0;
    let packed;
    let headerOffset = 0;
    let remainingPadding = 0;
    let current;
    const header = Buffer.alloc(block);

    function finishMember() {
      const { name, size, data, hash } = current;
      const text = memberText(name, data);
      inspect?.(name, text);
      if (name === 'package.json') packed = JSON.parse(text);
      if (name === 'dist/client/index.js' || name.startsWith(chunkDir)) {
        const id = name === 'dist/client/index.js' ? packageName : packageName + '/' + name.slice(0, -3);
        assert(text.includes('define(' + JSON.stringify(id) + ','), 'Unexpected AMD module name');
      }
      const digest = hash.digest('hex');
      compareLocal?.(name, digest, budgetFor(name, isShell));
      members.set(name, { path: name, bytes: size, sha256: digest });
      remainingPadding = (block - size % block) % block;
      current = undefined;
    }

    const hashInput = new Transform({
      transform(bytes, encoding, done) {
        compressed += bytes.length;
        if (compressed > limits.compressed) return done(new Error('Compressed archive limit exceeded'));
        archiveHash.update(bytes);
        done(null, bytes);
      },
    });

    function parse(bytes) {
        expanded += bytes.length;
        assert(expanded <= limits.uncompressed, 'Expanded archive limit exceeded');
        let offset = 0;
        while (offset < bytes.length) {
          if (current) {
            const length = Math.min(current.size - current.offset, bytes.length - offset);
            const body = bytes.subarray(offset, offset + length);
            current.hash.update(body);
            body.copy(current.data, current.offset);
            current.offset += length;
            offset += length;
            if (current.offset === current.size) finishMember();
          } else if (remainingPadding) {
            const length = Math.min(remainingPadding, bytes.length - offset);
            assert(bytes.subarray(offset, offset + length).every(byte => byte === 0), 'Invalid tar member padding');
            remainingPadding -= length;
            offset += length;
          } else if (zeroBlocks >= 2) {
            assert(bytes.subarray(offset).every(byte => byte === 0), 'Unexpected bytes after tar end');
            break;
          } else {
            const length = Math.min(block - headerOffset, bytes.length - offset);
            bytes.copy(header, headerOffset, offset, offset + length);
            headerOffset += length;
            offset += length;
            if (headerOffset < block) continue;
            headerOffset = 0;
            if (header.every(byte => byte === 0)) {
              zeroBlocks++;
              continue;
            }
            assert(!zeroBlocks, 'Invalid tar end marker');
            const { name, size } = tarHeader(header);
            assert(!members.has(name), 'Duplicate tar member');
            const foldedName = name.toLowerCase();
            assert(!foldedNames.has(foldedName), 'Case-insensitive tar member collision');
            assert(declared ? declared.names.has(name) : expectEligible(name, isShell), 'Undeclared tar member');
            assert(members.size < limits.members, 'Archive member count exceeded');
            assert(size <= budgetFor(name, isShell), 'Archive member size limit exceeded: ' + name);
            if (name.startsWith(chunkDir)) {
              chunkBytes += size;
              chunkCount++;
              assert(chunkBytes <= limits.chunkBytes && chunkCount <= limits.chunks, 'Client chunk limits exceeded');
            }
            foldedNames.add(foldedName);
            current = { name, size, offset: 0, data: Buffer.alloc(size), hash: createHash('sha256') };
            if (!size) finishMember();
          }
        }
    }
    const parser = new Writable({
      write(bytes, encoding, done) {
        try {
          parse(bytes);
          done();
        } catch (error) {
          done(error);
        }
      },
    });
    await pipeline(handle.createReadStream({ autoClose: false }), hashInput, createGunzip(), parser);

    assert(!current && !remainingPadding && !headerOffset && zeroBlocks === 2, 'Truncated tar archive');
    assert.equal(packed?.name, packageName, 'Packed plugin name mismatch');
    if (manifest) {
      assert.equal(packed.version, manifest.version, 'Packed plugin version mismatch');
      assert.deepEqual(packed.clientChunks, manifest.clientChunks, 'Packed chunk declaration mismatch');
      assert.deepEqual(packed.archiveFiles, manifest.archiveFiles, 'Packed archive declaration mismatch');
      assert.deepEqual(packed.serverMigrations, manifest.serverMigrations, 'Packed migration declaration mismatch');
    }
    const shape = declaredArchive(packed);
    assert.deepEqual([...members.keys()].sort(), [...shape.names].sort(), 'Unexpected or missing plugin archive members');
    const result = { sha256: archiveHash.digest('hex'), members: [...members.values()].sort((a, b) =>
      a.path < b.path ? -1 : a.path > b.path ? 1 : 0) };
    if (expected) assert.deepEqual(result, expected, 'Archive member or package SHA-256 mismatch');
    return result;
  } finally {
    await handle.close();
  }
}

export function validateArchiveDigests(summary) {
  assert(plainObject(summary) && Object.keys(summary).length === 2 && hashFormat.test(summary.sha256) &&
    Array.isArray(summary.members) && summary.members.length <= limits.members, 'Invalid archive digest manifest');
  let last = '';
  for (const entry of summary.members) {
    assert(plainObject(entry) && Object.keys(entry).length === 3 && typeof entry.path === 'string' &&
      safePath.test(entry.path) && entry.path > last && Number.isSafeInteger(entry.bytes) && entry.bytes >= 0 &&
      typeof entry.sha256 === 'string' && hashFormat.test(entry.sha256), 'Invalid archive member digest');
    last = entry.path;
  }
  return summary;
}
