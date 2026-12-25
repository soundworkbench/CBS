import { isAscii, isUtf8 } from 'node:buffer';
import { deliverableMime, maxDeliverableBytes } from '../../shared/ipd/deliverableFiles';

export function decodedSize(encoded: string) {
  return encoded.length / 4 * 3 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
}

// Check canonical padding without allocating a second 267 MB string for large uploads.
export function decodeDeliverable(encoded: string) {
  const size = decodedSize(encoded);
  if (!size || size > maxDeliverableBytes || encoded.length % 4 || /[^A-Za-z0-9+/=]/.test(encoded)) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length !== size || bytes.subarray(-((size % 3) || 3)).toString('base64') !== encoded.slice(-4)) return null;
  return bytes;
}

function unsafeText(bytes: Buffer) {
  // Keep scans bounded even for long CAD records. Overlap catches split markup.
  for (let offset = 0; offset < bytes.length; offset += 65536) {
    const text = bytes.toString('latin1', offset, offset + 65536 + 64);
    if (/<(?:!doctype\s+html|\/?(?:html|head|body|script|svg|iframe|object|embed)\b|\?php\b)/i.test(text)) return true;
  }
  return false;
}

function validEngineeringFile(ext: string, bytes: Buffer) {
  const head = bytes.toString('latin1', 0, 512);
  if (/^(?:MZ|\x7fELF|#!|\xfe\xed\xfa[\xce\xcf]|[\xce\xcf]\xfa\xed\xfe|\xca\xfe\xba\xbe)/.test(head)) return false;
  if (ext === 'stl' && bytes.length >= 134 && 84 + 50 * bytes.readUInt32LE(80) === bytes.length) {
    // The 80-byte header is arbitrary and may even start with "solid".
    return !unsafeText(bytes);
  }
  if (bytes.includes(0) || !isAscii(bytes) || unsafeText(bytes)) return false;
  if (ext === 'step' || ext === 'stp') return /^\s*ISO-10303-21;/.test(head);
  // IGES start record: section S in column 73 and sequence number 1 in columns 74–80.
  if (ext === 'iges' || ext === 'igs') return /^[ -~]{72}S[ 0]{6}1(?:\r?\n|$)/.test(head);
  return /^\s*solid(?:\s|$)/i.test(head) &&
    /(?:^|[\r\n])\s*endsolid\b[^\r\n]*\s*$/i.test(bytes.toString('latin1', Math.max(0, bytes.length - 512)));
}

export function matchesDeliverable(filename: string, bytes: Buffer) {
  const ext = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();
  if (['step', 'stp', 'iges', 'igs', 'stl'].includes(ext)) return validEngineeringFile(ext, bytes);
  const head = bytes.toString('hex', 0, 8);
  switch (deliverableMime(filename)) {
    case 'application/pdf': return head.startsWith('255044462d');
    case 'application/octet-stream': return ['504b0304', '504b0506', '504b0708'].includes(head.slice(0, 8));
    case 'image/png': return head === '89504e470d0a1a0a';
    case 'image/jpeg': return head.startsWith('ffd8ff');
    case 'text/plain': return !bytes.includes(0) && isUtf8(bytes) && !unsafeText(bytes) && !head.startsWith('2321');
    default: return false;
  }
}
