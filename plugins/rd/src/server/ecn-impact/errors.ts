import type { Database } from '@nocobase/database';
import { createCasAssertion } from '../shared/db-error-utils';

export {
  buildLockTxOpts,
  extractAffectedCount,
  isPgUniqueConstraintCode as isUniqueConstraintError,
} from '../shared/db-error-utils';

export class EcnImpactServiceError extends Error {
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
    this.name = 'EcnImpactServiceError';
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
    throw new EcnImpactServiceError(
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

export const assertCasAffectedOne = createCasAssertion(EcnImpactServiceError);

/**
 * Strictly derives audit display name from canonical DB roles ONLY.
 * Never persists raw nicknames, usernames, emails, or personal names (zero runtime PII).
 * Individual accountability is tracked via internal numeric `actor_user_id`.
 */
export function sanitizeEcnImpactActorName(
  _rawName: string | undefined | null,
  roles: readonly string[] = [],
  fallback = '研发工程师',
): string {
  if (roles.includes('plm_admin') || roles.includes('admin') || roles.includes('root')) {
    return 'PLM管理员';
  }
  if (roles.includes('rd_builder')) {
    return '研发配置员';
  }
  if (roles.includes('pdt_manager') || roles.includes('rd_pm') || roles.includes('rd_manager')) {
    return 'PDT经理';
  }
  if (roles.includes('rd_engineer') || roles.includes('plm_engineer')) {
    return '研发工程师';
  }
  if (roles.includes('viewer')) {
    return '只读访客';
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

export function toPlain(record: unknown): Record<string, unknown> {
  if (!record || typeof record !== 'object') return {};
  const maybeModel = record as { toJSON?: () => Record<string, unknown> };
  if (typeof maybeModel.toJSON === 'function') {
    return maybeModel.toJSON();
  }
  return { ...(record as Record<string, unknown>) };
}

export function normalizeOptionalString(raw: unknown, maxLen = 255): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

export function toIsoString(raw: unknown): string {
  if (raw instanceof Date) return raw.toISOString();
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
    return raw.trim();
  }
  return new Date(0).toISOString();
}

export function parseJsonArray<T = unknown>(raw: unknown): T[] {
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
