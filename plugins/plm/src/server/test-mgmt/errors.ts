import { canPlmAction, plmDefaults, plmRoles } from '../rbac-policy';
import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { AccessControlError } from '../access-control/errors';
import type { WorkbenchActor } from '../auth-helpers';
import { scanWorkItemsSyncPii } from '../ipd-ops/pii-check';
import { scanZeroPiiStrict } from '../pii-guard';

export const TEST_MGMT_WRITE_ALLOWED_ROLES = plmDefaults['test.write'];

export const TEST_MGMT_READ_ALLOWED_ROLES = plmDefaults['test.read'];

export class TestMgmtError extends Error {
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
    this.name = 'TestMgmtError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface TestMgmtActor {
  userId: string;
  roleLabel: string;
  effectiveRoles: string[];
  rolesVerifiedFromDb: boolean;
}

export function toWorkbenchActor(actor: TestMgmtActor): WorkbenchActor {
  return {
    userId: actor.userId,
    name: actor.roleLabel || `user#${actor.userId}`,
  };
}

export async function resolveTestMgmtActor(
  ctx: ActionContext,
  fallbackDb: Database,
): Promise<TestMgmtActor> {
  try {
    const trusted = await resolveTrustedAccessActor(ctx, fallbackDb);
    return {
      userId: trusted.userId,
      roleLabel: trusted.roleLabel,
      effectiveRoles: trusted.effectiveRoles,
      rolesVerifiedFromDb: trusted.rolesVerifiedFromDb,
    };
  } catch (err) {
    if (err instanceof AccessControlError) {
      throw new TestMgmtError(
        err.status === 401 ? 'UNAUTHENTICATED' : err.code,
        err.status,
        err.message,
        err.details,
      );
    }
    throw err;
  }
}

export function assertTestMgmtReadAccess(actor: TestMgmtActor, actionLabel: string): void {
  const hasRole = canPlmAction('test.read', actor.effectiveRoles.map(r => r.trim().toLowerCase()));
  if (!actor.rolesVerifiedFromDb || !hasRole) {
    throw new TestMgmtError(
      'FORBIDDEN_READ_ROLE',
      403,
      `当前账号角色无权执行「${actionLabel}」`,
      { requiredRoles: plmRoles('test.read') },
    );
  }
}

export function assertTestMgmtWriteAccess(actor: TestMgmtActor, actionLabel: string): void {
  const hasRole = canPlmAction('test.write', actor.effectiveRoles.map(r => r.trim().toLowerCase()));
  if (!actor.rolesVerifiedFromDb || !hasRole) {
    throw new TestMgmtError(
      'FORBIDDEN_WRITE_ROLE',
      403,
      `当前账号角色无权执行「${actionLabel}」（只读或未授权角色已阻断）`,
      { requiredRoles: plmRoles('test.write') },
    );
  }
}

export function assertTestMgmtZeroPii(payload: unknown, label: string): void {
  const strictHits = scanZeroPiiStrict(payload);
  const workItemHits = scanWorkItemsSyncPii(payload);
  if (strictHits.length > 0 || workItemHits.length > 0) {
    throw new TestMgmtError(
      'PII_REJECTED',
      400,
      `「${label}」触发零 PII 护栏：禁止录入个人姓名、手机号、邮箱、证件号或个人社交标识`,
      { violationCount: strictHits.length + workItemHits.length },
    );
  }
}

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, any> }).toJSON();
  }
  return row as Record<string, any>;
}

export function toIso(value: unknown): string {
  if (!value) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  const dt = new Date(String(value));
  return Number.isNaN(dt.getTime()) ? String(value) : dt.toISOString();
}

export function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return toIso(value);
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as {
    name?: string;
    code?: string;
    parent?: { code?: string };
    original?: { code?: string };
    message?: string;
  };
  return (
    err.name === 'SequelizeUniqueConstraintError' ||
    err.code === '23505' ||
    err.parent?.code === '23505' ||
    err.original?.code === '23505' ||
    (typeof err.message === 'string' && /unique constraint|duplicate key/i.test(err.message))
  );
}

export function requireModel(db: Database, collectionName: string): any {
  const col = db.getCollection(collectionName);
  if (!col?.model) {
    throw new TestMgmtError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `数据表 ${collectionName} 尚未初始化`,
    );
  }
  return col.model;
}

export async function readCollectionRowsSafe(
  db: Database,
  collectionName: string,
  where?: Record<string, unknown>,
  tx?: unknown,
): Promise<Array<Record<string, any>>> {
  const col = db.getCollection(collectionName);
  if (!col?.model || typeof col.model.findAll !== 'function') return [];
  try {
    const opts: Record<string, unknown> = {};
    const isTestCase = collectionName === 'rd_test_cases';
    // Keep SQL filtering on Sequelize. In-memory rows can omit the nullable column.
    if (isTestCase && col.model.rawAttributes?.deleted_at) opts.where = { ...where, deleted_at: null };
    else if (where) opts.where = where;
    if (tx) opts.transaction = tx;
    const rows = await col.model.findAll(opts);
    const records = Array.isArray(rows) ? rows.map(toPlainRow) : [];
    return isTestCase ? records.filter(row => !row.deleted_at) : records;
  } catch {
    return [];
  }
}

export async function runInTestTx<T>(db: Database, fn: (tx: unknown) => Promise<T>): Promise<T> {
  if (db.sequelize && typeof db.sequelize.transaction === 'function') {
    return db.sequelize.transaction(async (tx: unknown) => fn(tx));
  }
  return fn(undefined);
}

export function txOpts(tx: unknown): Record<string, unknown> {
  return tx ? { transaction: tx } : {};
}

export function nextSeqNumber(existingCodes: readonly string[], pattern: RegExp): number {
  let max = 0;
  for (const code of existingCodes) {
    const match = pattern.exec(code);
    if (match?.[1]) {
      const n = Number.parseInt(match[1], 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }
  return max + 1;
}

export function assertCasUpdated(
  updateRes: unknown,
  entityLabel: string,
  expectedLockVersion: number,
): void {
  const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
  if (affected !== 1) {
    throw new TestMgmtError(
      'VERSION_CONFLICT',
      409,
      `${entityLabel} 已被其他成员并发更新（预期版本 v${expectedLockVersion}），请刷新后重试`,
      { expectedLockVersion },
    );
  }
}

export async function auditTestWrite(
  db: Database, tx: unknown, actor: TestMgmtActor, action: string, detail: Record<string, unknown>,
) {
  if (!tx) throw new TestMgmtError('TRANSACTION_UNAVAILABLE', 500, '测试管理写入需要事务');
  await requireModel(db, 'rd_workbox_audit_logs').create({
    action, actor_user_id: actor.userId, actor_name: '工作台成员', detail_json: detail, created_at: new Date(),
  }, txOpts(tx));
}

export async function activeRuns(db: Database, runs: Record<string, any>[], tx?: unknown) {
  const ids = [...new Set(runs.map(r => r.case_id).filter(id => id != null))];
  if (!ids.length) return runs;
  const cases = await requireModel(db, 'rd_test_cases').findAll({
    attributes: ['id'], where: { id: ids, deleted_at: null }, ...txOpts(tx),
  });
  const visible = new Set(cases.map((row: unknown) => String(toPlainRow(row).id)));
  return runs.filter(r => visible.has(String(r.case_id)));
}
