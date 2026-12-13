import { parseBootstrap } from './recovery';
import type { ShellBootstrap } from '../shared/registration';

export const BOOTSTRAP_CACHE_KEY = 'sw.shell.bootstrap.swr.v1';
export const BOOTSTRAP_CACHE_TTL_MS = 30 * 60 * 1000;
const FINGERPRINT_DOMAIN = 'sw.shell.bootstrap.v1';

export interface CredentialSource {
  getToken(): string | null;
  getRole(): string | null;
  authenticator?: string | null;
}

interface StoredBootstrapEntry {
  v: 1;
  fp: string;
  savedAt: number;
  session: ShellBootstrap;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8Bytes(input: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(input);
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) bytes.push(code);
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    else bytes.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 0x3f), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
  }
  return new Uint8Array(bytes);
}

// Synchronous FIPS 180-4 SHA-256 so first-paint SWR hydration never awaits an
// async subtle-crypto tick and never stores plaintext tokens in sessionStorage.
export function sha256Hex(input: string): string {
  const bytes = utf8Bytes(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map(n => n.toString(16).padStart(8, '0')).join('');
}

function getSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

export function credentialFingerprint(auth: CredentialSource): string | null {
  try {
    const token = auth.getToken();
    if (!token || !token.trim()) return null;
    const role = auth.getRole() ?? '';
    const authenticator = auth.authenticator ?? '';
    return sha256Hex(`${FINGERPRINT_DOMAIN}\0${token}\0${role}\0${authenticator}`);
  } catch {
    return null;
  }
}

export function clearBootstrapCache(): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(BOOTSTRAP_CACHE_KEY);
  } catch {
    // Storage access can be restricted in sandboxed contexts.
  }
}

export function readBootstrapCache(auth: CredentialSource, now = Date.now()): ShellBootstrap | null {
  const storage = getSessionStorage();
  if (!storage) return null;
  const fp = credentialFingerprint(auth);
  if (!fp) {
    clearBootstrapCache();
    return null;
  }
  try {
    const raw = storage.getItem(BOOTSTRAP_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBootstrapEntry>;
    if (
      parsed.v !== 1 ||
      typeof parsed.fp !== 'string' ||
      parsed.fp !== fp ||
      typeof parsed.savedAt !== 'number' ||
      !Number.isFinite(parsed.savedAt) ||
      now - parsed.savedAt < 0 ||
      now - parsed.savedAt > BOOTSTRAP_CACHE_TTL_MS
    ) {
      clearBootstrapCache();
      return null;
    }
    return parseBootstrap(parsed.session);
  } catch {
    clearBootstrapCache();
    return null;
  }
}

export function writeBootstrapCache(auth: CredentialSource, session: ShellBootstrap, now = Date.now()): boolean {
  const storage = getSessionStorage();
  if (!storage) return false;
  const fp = credentialFingerprint(auth);
  if (!fp) {
    clearBootstrapCache();
    return false;
  }
  try {
    const validated = parseBootstrap(session);
    const entry: StoredBootstrapEntry = { v: 1, fp, savedAt: now, session: validated };
    storage.setItem(BOOTSTRAP_CACHE_KEY, JSON.stringify(entry));
    return true;
  } catch {
    return false;
  }
}
