import { dxfLimit, MiB, previewKind, type PreviewMode } from '../../shared/drawingPreview';
import { checkPath, openArchive } from './archive';
import { isExcludedGerber, listLayers, renderBoard, structure } from './engineering';

export interface PreviewInput {
  name: string;
  mode: PreviewMode;
  member?: string;
  bytes: Uint8Array;
}

export function previewMime(name: string, bytes: Buffer) {
  const kind = previewKind(name);
  const prefix = bytes.subarray(0, 16);
  if (kind === 'pdf' && prefix.toString('latin1').startsWith('%PDF-')) return 'application/pdf';
  if (kind === 'image') {
    const hex = prefix.toString('hex');
    if (/\.png$/i.test(name) && hex.startsWith('89504e470d0a1a0a')) return 'image/png';
    if (/\.jpe?g$/i.test(name) && hex.startsWith('ffd8ff')) return 'image/jpeg';
    if (/\.gif$/i.test(name) && /^GIF8[79]a/.test(prefix.toString())) return 'image/gif';
    if (/\.bmp$/i.test(name) && hex.startsWith('424d')) return 'image/bmp';
    if (/\.webp$/i.test(name) && /^RIFF....WEBP/s.test(prefix.toString('latin1'))) return 'image/webp';
  }
  if (kind === 'model' || (kind === 'dxf' && bytes.length <= dxfLimit)) return 'application/octet-stream';
  throw Error('unsupported');
}

export async function processPreview(input: PreviewInput, wasmBinary?: ArrayBuffer) {
  let { name } = input;
  const { mode, member } = input;
  let bytes: Buffer = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength);
  if (bytes.length > 80 * MiB) throw Error('size');
  if (previewKind(name) === 'archive') {
    if (member !== undefined) checkPath(member);
    const archive = await openArchive(name, bytes, wasmBinary);
    const layers = listLayers(archive.entries);
    if (!member && mode === 'list') return { data: archive.entries };
    if (!member && mode === 'board') {
      // Check all TXT candidates together, including names classified as drills.
      const boardNames = layers.filter(e => !/\.txt$/i.test(e.name)).map(e => e.name);
      for (const entry of archive.entries) {
        if (!entry.directory && entry.size > 0 && /\.txt$/i.test(entry.name) && !isExcludedGerber(entry.name)) {
          boardNames.push(entry.name);
        }
      }
      return { data: await renderBoard(archive.read(boardNames)) };
    }
    if (!member || !['file', 'structure'].includes(mode)) throw Error('mode');
    if (!previewKind(member) || previewKind(member) === 'archive') throw Error('type');
    const content = archive.read([member]).get(member);
    if (!content) throw Error('missing');
    name = member;
    bytes = content;
  } else if (member) throw Error('member');
  if (mode === 'structure' && previewKind(name) === 'structure') return { data: structure(bytes) };
  if (mode !== 'file') throw Error('mode');
  return { mime: previewMime(name, bytes), bytes };
}
