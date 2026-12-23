import type { Database } from '@nocobase/database';
import { createCasAssertion } from '../shared/db-error-utils';

export {
  buildLockTxOpts,
  extractAffectedCount,
  isPgUniqueConstraintCode as isUniqueConstraintError,
} from '../shared/db-error-utils';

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

export function buildTxOpts(transaction: unknown): Record<string, unknown> {
  return transaction ? { transaction } : {};
}

export const assertCasAffectedOne = createCasAssertion(BomSubstituteServiceError);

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
