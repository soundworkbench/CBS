import JSZip from 'jszip';
import { inflateRawSync } from 'node:zlib';
import { createExtractorFromData } from 'node-unrar-js';
import { MiB, type PreviewEntry } from '../../shared/drawingPreview';

const maxFile = 30 * MiB;
const maxTotal = 80 * MiB;
const maxCount = 200;

export class InvalidPreviewEntry extends Error {}

export function checkPath(name: string) {
  if (!name || name.length > 512 || /[\\:\x00-\x1f\x7f]/.test(name) ||
      name.split('/').some(part => !part || /^\s*\.{1,2}\s*$/.test(part))) throw new InvalidPreviewEntry('path');
}

export function validateEntries(entries: PreviewEntry[]) {
  if (entries.length > maxCount) throw Error('count');
  const names = new Set<string>();
  let total = 0;
  for (const { name, size, directory } of entries) {
    checkPath(name);
    if (names.has(name)) throw Error('duplicate');
    names.add(name);
    if (!Number.isSafeInteger(size) || size < 0 || size > maxFile ||
        (directory && size !== 0) || (total += size) > maxTotal) throw Error('size');
  }
}

// Check the actual central records before JSZip allocates objects or normalizes names.
function zipIndex(bytes: Buffer) {
  const end = bytes.lastIndexOf('PK\x05\x06', bytes.length - 22);
  if (end < 0 || end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length ||
      bytes.readUInt32LE(end + 4) !== 0) throw Error('zip');
  let offset = bytes.readUInt32LE(end + 16);
  if (offset + bytes.readUInt32LE(end + 12) !== end) throw Error('central');
  const sizes: number[] = [];
  while (offset < end) {
    if (sizes.length >= maxCount || bytes.readUInt32LE(offset) !== 0x02014b50) throw Error('count');
    const method = bytes.readUInt16LE(offset + 10);
    const length = bytes.readUInt16LE(offset + 28);
    const local = bytes.readUInt32LE(offset + 42);
    if ((method !== 0 && method !== 8) || bytes.readUInt16LE(local + 8) !== method) throw Error('compression');
    const name = bytes.subarray(offset + 46, offset + 46 + length);
    checkPath(name.toString().replace(/\/$/, ''));
    if (bytes.readUInt16LE(local + 26) !== length ||
        !name.equals(bytes.subarray(local + 30, local + 30 + length))) throw Error('name');
    sizes.push(bytes.readUInt32LE(offset + 24));
    offset += 46 + length + bytes.readUInt16LE(offset + 30) + bytes.readUInt16LE(offset + 32);
  }
  if (offset !== end || sizes.length !== bytes.readUInt16LE(end + 10) ||
      sizes.length !== bytes.readUInt16LE(end + 8)) throw Error('records');
  return sizes;
}

async function openZip(bytes: Buffer) {
  const sizes = zipIndex(bytes);
  const zip = await JSZip.loadAsync(bytes);
  const files = Object.values(zip.files);
  if (files.length !== sizes.length) throw Error('duplicate');
  const entries = files.map((f, i) => {
    if (f.unsafeOriginalName && f.unsafeOriginalName !== f.name) throw new InvalidPreviewEntry('path');
    return { name: f.name.replace(/\/$/, ''), size: sizes[i], directory: f.dir };
  });
  validateEntries(entries);
  return {
    entries,
    read(names: string[]) {
      const result = new Map<string, Buffer>();
      for (const name of names) {
        const i = entries.findIndex(e => !e.directory && e.name === name);
        if (i < 0 || !entries[i].size) throw Error('missing');
        // JSZip 3.10 exposes compressed bytes here. Bound native inflate even for forged sizes.
        const data = (files[i] as JSZip.JSZipObject & { _data: {
          compressedContent: Buffer; compression: { magic: string }; uncompressedSize: number;
        } })._data;
        const size = entries[i].size;
        if (data.uncompressedSize !== size) throw Error('metadata');
        const magic = data.compression?.magic;
        if (magic !== '\x00\x00' && magic !== '\x08\x00') throw Error('compression');
        const content = magic === '\x08\x00'
          ? inflateRawSync(data.compressedContent, { maxOutputLength: size })
          : Buffer.from(data.compressedContent);
        if (content.length !== size) throw Error('size');
        result.set(name, content);
      }
      return result;
    },
  };
}

async function openRar(bytes: Buffer, wasmBinary?: ArrayBuffer) {
  const rar = await createExtractorFromData({ data: Uint8Array.from(bytes).buffer, wasmBinary });
  const entries: PreviewEntry[] = [];
  const list = rar.getFileList();
  if (list.arcHeader.flags.volume || list.arcHeader.flags.headerEncrypted) throw Error('encrypted');
  for (const f of list.fileHeaders) {
    if (entries.length >= maxCount || f.flags.encrypted) throw Error('count');
    entries.push({ name: f.name.replace(/\/$/, ''), directory: f.flags.directory, size: f.unpSize });
  }
  validateEntries(entries);
  return {
    entries,
    read(names: string[]) {
      // Bound the in-memory sink as well as the declared uncompressed sizes.
      const sink = rar as unknown as { write(fd: number, ptr: number, size: number): boolean };
      const write = sink.write.bind(sink);
      const written = new Map<number, number>();
      let total = 0;
      sink.write = (fd, ptr, n) => {
        const size = (written.get(fd) || 0) + n;
        if (n < 0 || size > maxFile || (total += n) > maxTotal) throw Error('size');
        written.set(fd, size);
        return write(fd, ptr, n);
      };
      const result = new Map<string, Buffer>();
      for (const { fileHeader, extraction } of rar.extract({ files: names }).files) {
        const entry = entries.find(f => !f.directory && f.name === fileHeader.name);
        if (!entry || !extraction || extraction.length !== entry.size) throw Error('size');
        result.set(entry.name, Buffer.from(extraction));
      }
      if (result.size !== names.length) throw Error('missing');
      return result;
    },
  };
}

export function openArchive(name: string, bytes: Buffer, wasmBinary?: ArrayBuffer) {
  if (bytes.length > maxTotal) throw Error('size');
  if (/\.zip$/i.test(name)) return openZip(bytes);
  if (/\.rar$/i.test(name)) return openRar(bytes, wasmBinary);
  throw Error('format');
}
