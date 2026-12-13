import { sanitizePlainText } from '../plain-text';
import type { Database } from '@nocobase/database';

export class CollabOpsError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'CollabOpsError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export const COLLAB_SCAN_ALLOWED_ROLES = [
  'rd_member',
  'rd_builder',
  'admin',
  'root',
] as const;

export const COLLAB_DELETE_PRIVILEGED_ROLES = [
  'rd_builder',
  'admin',
  'root',
] as const;

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const CN_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const INTL_PHONE_PATTERN = /\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/;

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? (row as any).toJSON()
    : (row as Record<string, any>);
}

export function isCollabUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as Record<string, any>;
  if (
    e.code === '23505' ||
    e.original?.code === '23505' ||
    e.parent?.code === '23505' ||
    e.name === 'SequelizeUniqueConstraintError'
  ) {
    return true;
  }
  const msg = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return msg.includes('unique constraint') || msg.includes('duplicate key value');
}

export function containsEmailOrPhonePii(input: string): { kind: 'email' | 'phone' } | null {
  if (!input) return null;
  if (EMAIL_PATTERN.test(input)) return { kind: 'email' };
  if (CN_MOBILE_PATTERN.test(input) || INTL_PHONE_PATTERN.test(input)) {
    return { kind: 'phone' };
  }
  return null;
}

export function assertNoContactPii(value: string, fieldLabel: string): void {
  const hit = containsEmailOrPhonePii(value);
  if (hit) {
    throw new CollabOpsError(
      'PII_VIOLATION',
      400,
      `${fieldLabel}禁止包含个人邮箱或手机号等敏感信息`,
      { field: fieldLabel, kind: hit.kind },
    );
  }
}

/**
 * Normalize stored comment text before validation.
 */
export { sanitizePlainText };

/**
 * Resolves a safe display name for comment authors.
 * Strictly NEVER falls back to `user.email` or phone-like identifiers.
 */
export function resolveSafeAuthorName(
  user: Record<string, unknown> | undefined | null,
  fallbackUserId?: string | null,
): string {
  const nickname = typeof user?.nickname === 'string' ? user.nickname.trim() : '';
  if (nickname && !containsEmailOrPhonePii(nickname)) {
    return sanitizePlainText(nickname).slice(0, 80) || '研发工程师';
  }
  const username = typeof user?.username === 'string' ? user.username.trim() : '';
  if (username && !containsEmailOrPhonePii(username)) {
    return sanitizePlainText(username).slice(0, 80) || '研发工程师';
  }
  const uid = fallbackUserId?.trim();
  return uid ? `用户#${uid}` : '研发工程师';
}

export function normalizeRoleList(roles: unknown): string[] {
  if (!Array.isArray(roles)) return [];
  const out = new Set<string>();
  for (const item of roles) {
    if (typeof item === 'string' && item.trim()) {
      out.add(item.trim());
    } else if (item && typeof item === 'object' && typeof (item as any).name === 'string') {
      const name = String((item as any).name).trim();
      if (name) out.add(name);
    }
  }
  return Array.from(out);
}

export function requireCollabCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col || !col.model) {
    throw new CollabOpsError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `协同引擎数据表 ${name} 尚未初始化，请先完成插件表结构初始化`,
      { collection: name },
    );
  }
  return col;
}

export function toIsoTimestamp(value: unknown): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const dt = new Date(value);
    if (Number.isFinite(dt.getTime())) return dt.toISOString();
    return value.trim();
  }
  return new Date().toISOString();
}
