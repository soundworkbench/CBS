import type { Database } from '@nocobase/database';

export class CommercialLoopError extends Error {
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
    this.name = 'CommercialLoopError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface CommercialLoopActor {
  userId: string;
  name: string;
  roles: string[];
}

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const CN_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const INTL_PHONE_PATTERN = /\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/;

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? (row as any).toJSON()
    : (row as Record<string, any>);
}

export function isUniqueConstraintError(err: unknown): boolean {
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

export function containsContactPii(input: string): { kind: 'email' | 'phone' } | null {
  if (!input) return null;
  if (EMAIL_PATTERN.test(input)) return { kind: 'email' };
  if (CN_MOBILE_PATTERN.test(input) || INTL_PHONE_PATTERN.test(input)) {
    return { kind: 'phone' };
  }
  return null;
}

export function assertNoContactPii(value: string | null | undefined, fieldLabel: string): void {
  if (!value) return;
  const hit = containsContactPii(value);
  if (hit) {
    throw new CommercialLoopError(
      'PII_VIOLATION',
      400,
      `${fieldLabel}禁止包含个人邮箱或手机号等敏感信息`,
      { field: fieldLabel, kind: hit.kind },
    );
  }
}

export { sanitizePlainText } from '../plain-text';

/**
 * Resolves a strictly de-identified canonical role title for commercial loop audit fields.
 * NEVER persists personal nicknames, usernames, emails, phone numbers, or user IDs (zero-PII).
 */
export function resolveSafeCommercialActorName(
  _user: Record<string, unknown> | undefined | null,
  roles: readonly string[] = [],
  _fallbackUserId?: string | null,
): string {
  if (roles.includes('admin') || roles.includes('root')) return '研发管理员';
  if (
    roles.includes('planning_admin') ||
    roles.includes('planning_approver') ||
    roles.includes('planning_editor') ||
    roles.includes('hub_admin') ||
    roles.includes('biz_exec')
  ) {
    return 'PDT经理';
  }
  if (roles.includes('rd_builder')) return '研发配置员';
  if (roles.includes('rd_member')) return 'PDT经理';
  if (roles.includes('rd_viewer')) return '研发只读成员';
  return '研发成员';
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

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new CommercialLoopError(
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
    throw new CommercialLoopError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他工程师并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

export function requireCommercialCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col || !col.model) {
    throw new CommercialLoopError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `商业闭环数据表 ${name} 尚未初始化，请先完成插件表结构初始化`,
      { collection: name },
    );
  }
  return col;
}

/**
 * Strictly verifies every referenced project ID exists in `rd_projects` inside the active transaction,
 * even when `rd_projects` is empty (never allows orphan references).
 */
export async function assertProjectsExist(
  db: Database,
  projectIds: readonly number[],
  transaction: unknown,
): Promise<void> {
  const uniqueIds = Array.from(new Set(projectIds));
  if (uniqueIds.length === 0) return;

  const projCol = db.getCollection('rd_projects');
  if (!projCol?.model || typeof projCol.model.findOne !== 'function') {
    throw new CommercialLoopError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      '研发项目主表 rd_projects 尚未初始化，无法校验项目引用完整性',
      { collection: 'rd_projects' },
    );
  }

  for (const pid of uniqueIds) {
    const found = await projCol.model.findOne({
      where: { id: pid },
      ...buildTxOpts(transaction),
    });
    if (!found) {
      throw new CommercialLoopError(
        'PROJECT_NOT_FOUND',
        404,
        `关联研发项目 #${pid} 不存在，拒绝建立孤儿引用`,
        { project_id: pid },
      );
    }
  }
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
