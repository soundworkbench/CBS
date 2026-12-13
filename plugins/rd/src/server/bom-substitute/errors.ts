import type { Database } from '@nocobase/database';

export class BomSubstituteServiceError extends Error {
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
    this.name = 'BomSubstituteServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    name?: string;
    code?: string;
    parent?: { code?: string };
    original?: { code?: string };
  };
  if (anyErr.name === 'SequelizeUniqueConstraintError') return true;
  const pgCode = anyErr.code ?? anyErr.parent?.code ?? anyErr.original?.code;
  return pgCode === '23505';
}

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new BomSubstituteServiceError(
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
  return {
    transaction,
    lock: tx.LOCK?.UPDATE ?? 'UPDATE',
  };
}

export function buildTxOpts(transaction: unknown): Record<string, unknown> {
  return transaction ? { transaction } : {};
}

export function extractAffectedCount(updateResult: unknown): number {
  if (typeof updateResult === 'number') return updateResult;
  if (Array.isArray(updateResult) && typeof updateResult[0] === 'number') {
    return updateResult[0];
  }
  return 0;
}

export function assertCasAffectedOne(
  updateResult: unknown,
  entityLabel: string,
  expectedLockVersion: number,
): void {
  const affected = extractAffectedCount(updateResult);
  if (affected !== 1) {
    throw new BomSubstituteServiceError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他工程师并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;

/**
 * Ensures zero personal email PII ever enters substitute or audit columns.
 */
export function sanitizeBomSubstituteActorName(
  rawName: string | undefined | null,
  roles: readonly string[] = [],
  fallback = '研发工程师',
): string {
  const trimmed = (rawName ?? '').trim();
  if (trimmed && !EMAIL_PATTERN.test(trimmed)) {
    return trimmed.slice(0, 120);
  }
  if (roles.includes('plm_admin') || roles.includes('admin') || roles.includes('root')) {
    return 'PLM管理员';
  }
  if (roles.includes('rd_builder')) {
    return '研发配置员';
  }
  return fallback;
}

export function parseActorUserIdBigInt(userId: string | number | null | undefined): number | null {
  if (userId === null || userId === undefined) return null;
  if (typeof userId === 'number') {
    return Number.isSafeInteger(userId) && userId >= 0 ? userId : null;
  }
  const trimmed = String(userId).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) ? parsed : null;
}
