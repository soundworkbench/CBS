import type { Database } from '@nocobase/database';
import { scanZeroPiiStrict } from '../pii-guard';

export class IpdServiceError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'IpdServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toPlainRow(row: unknown): Record<string, unknown> {
  if (!row || typeof row !== 'object') return {};
  const maybe = row as { toJSON?: () => Record<string, unknown> };
  if (typeof maybe.toJSON === 'function') {
    return maybe.toJSON();
  }
  return row as Record<string, unknown>;
}

export function toIsoString(value: unknown, fallback = ''): string {
  if (!value) return fallback;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return fallback;
}

export function parseJsonArray<T>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as T[]) : [];
    } catch {
      return [];
    }
  }
  return [];
}

export function parseJsonObject<T extends Record<string, unknown>>(raw: unknown): T | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as T;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as T)
        : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function assertZeroPiiPayload(input: unknown, contextLabel: string): void {
  const violations = scanZeroPiiStrict(input);
  if (violations.length > 0) {
    throw new IpdServiceError(
      'PII_VIOLATION',
      400,
      `${contextLabel} 包含禁止落库的个人隐私信息，请改为业务角色称谓`,
      { violations: violations.slice(0, 5) },
    );
  }
}

export function requireCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col) {
    throw new IpdServiceError(
      'COLLECTION_NOT_REGISTERED',
      500,
      `集合 ${name} 尚未注册，请先加载 IPD 原生引擎集合定义`,
      { collection: name },
    );
  }
  return col;
}

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
  existingTransaction?: unknown,
): Promise<T> {
  if (existingTransaction) {
    return fn(existingTransaction);
  }
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new IpdServiceError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务引擎不可用，拒绝执行非事务写操作',
    );
  }
  return db.sequelize.transaction(async (t: unknown) => fn(t));
}

export function buildLockTxOpts(transaction: unknown): Record<string, unknown> {
  if (!transaction) return {};
  const tx = transaction as { LOCK?: { UPDATE?: unknown } };
  if (tx.LOCK?.UPDATE !== undefined) {
    return { transaction, lock: tx.LOCK.UPDATE };
  }
  return { transaction };
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: string; parent?: { code?: string }; original?: { code?: string } };
  return (
    e.name === 'SequelizeUniqueConstraintError' ||
    e.code === '23505' ||
    e.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    e.code === 'UNIQUE_VIOLATION' ||
    e.parent?.code === '23505' ||
    e.original?.code === '23505'
  );
}
