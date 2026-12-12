import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { AuditEntry } from '../contracts';

function canonical(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonical(record[key])).join(',') + '}';
  }
  throw new TypeError('Hash input must be JSON');
}

export function sha256(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function digest(value: unknown) {
  return sha256(canonical(value));
}

export function hashAuditEntry(row: Omit<AuditEntry, 'entry_hash'>) {
  return digest(row);
}

export function verifyAudit(entries: AuditEntry[], previous: AuditEntry | null = null) {
  for (const entry of entries) {
    const { entry_hash, ...row } = entry;
    if (!/^[1-9][0-9]*$/.test(entry.seq_id)) return false;
    if (entry.prev_hash !== (previous?.entry_hash ?? null)) return false;
    if (previous && BigInt(entry.seq_id) <= BigInt(previous.seq_id)) return false;
    if (entry_hash !== hashAuditEntry(row)) return false;
    previous = entry;
  }
  return true;
}

type AuditHead = Pick<AuditEntry, 'seq_id' | 'entry_hash'>;

function auditHmac(head: AuditHead, key: Buffer) {
  if (key.length < 32) throw new Error('Expected at least 32 bytes for an audit anchor key');
  return createHmac('sha256', key).update(canonical({ seq_id: head.seq_id, entry_hash: head.entry_hash })).digest('hex');
}

export function anchorAudit(head: AuditHead) {
  const key = process.env.ONTOLOGY_AUDIT_ANCHOR_KEY;
  if (!key || !/^(?:[a-f0-9]{2}){32,}$/i.test(key)) {
    throw new Error('ONTOLOGY_AUDIT_ANCHOR_KEY must contain at least 32 hex-encoded bytes');
  }
  return auditHmac(head, Buffer.from(key, 'hex'));
}

export function verifyAnchor(head: AuditHead, key: Buffer, anchor: string) {
  return /^[a-f0-9]{64}$/.test(anchor) && timingSafeEqual(Buffer.from(anchor, 'hex'), Buffer.from(auditHmac(head, key), 'hex'));
}
