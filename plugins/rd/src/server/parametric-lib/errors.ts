import type { Database } from '@nocobase/database';
import { PARAMETRIC_BATCH_PRIVILEGED_ROLES } from '../../shared/parametric-lib/index';

export class ParametricLibError extends Error {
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
    this.name = 'ParametricLibError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface ParametricLibActor {
  userId: string | null;
  numericUserId: number | null;
  name: string;
  roles: string[];
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const ROLE_DISPLAY_ORDER: ReadonlyArray<readonly [string, string]> = [
  ['plm_admin', 'PLM管理员'],
  ['rd_builder', '研发构建工程师'],
  ['admin', '系统管理员'],
  ['root', '系统管理员'],
  ['pdt_manager', 'PDT经理'],
  ['hw_engineer', '硬件工程师'],
  ['me_engineer', '结构工程师'],
  ['qa_lead', '测试负责人'],
  ['rd_engineer', '研发工程师'],
  ['rd_member', '研发工程师'],
  ['member', '研发工程师'],
];

export function normalizeRoleList(rawRoles: readonly unknown[] | undefined | null): string[] {
  if (!Array.isArray(rawRoles)) return [];
  const out = new Set<string>();
  for (const r of rawRoles) {
    if (typeof r === 'string' && r.trim()) {
      out.add(r.trim());
    } else if (r && typeof r === 'object' && typeof (r as any).name === 'string') {
      const name = String((r as any).name).trim();
      if (name) out.add(name);
    }
  }
  return Array.from(out);
}

export function parseNumericUserId(userId: string | null | undefined): number | null {
  if (!userId) return null;
  const trimmed = String(userId).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Zero-PII actor display name generator: ALWAYS derives the stored actor title
 * strictly from canonical RBAC roles or the fixed institutional label `研发成员`
 * so real names, emails, phones, Feishu IDs, and account IDs never persist to DB.
 */
export function sanitizeParametricActorName(
  _rawName: string | undefined | null,
  _userId: string | null,
  roles: readonly string[] = [],
): string {
  const roleSet = new Set(roles.map((r) => String(r ?? '').trim().toLowerCase()).filter(Boolean));
  for (const [roleKey, label] of ROLE_DISPLAY_ORDER) {
    if (roleSet.has(roleKey)) {
      return label;
    }
  }
  return '研发成员';
}

export function assertParametricAuthenticated(
  actor: ParametricLibActor | null | undefined,
): asserts actor is ParametricLibActor & { userId: string } {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  const lowerId = userId.toLowerCase();
  const roles = normalizeRoleList(actor?.roles);
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  const onlyGuest = roles.length > 0 && nonGuestRoles.length === 0;

  if (!userId || GUEST_IDENTIFIERS.has(lowerId) || onlyGuest) {
    throw new ParametricLibError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }
  if (nonGuestRoles.length === 0) {
    throw new ParametricLibError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色，拒绝访问参数化规格库',
    );
  }
}

export function assertParametricBatchAuthorized(
  actor: ParametricLibActor | null | undefined,
  actionLabel: string,
): void {
  assertParametricAuthenticated(actor);
  const roles = normalizeRoleList(actor.roles).filter(
    (r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()),
  );
  const allowedLower = new Set(PARAMETRIC_BATCH_PRIVILEGED_ROLES.map((r) => r.toLowerCase()));
  const permitted = roles.some((role) => allowedLower.has(role.toLowerCase()));
  if (!permitted) {
    throw new ParametricLibError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」的受控角色权限（仅限 rd_builder / admin / plm_admin）`,
      { requiredRoles: [...PARAMETRIC_BATCH_PRIVILEGED_ROLES] },
    );
  }
}

export function isUniqueConstraintError(err: unknown): boolean {
  const e = err as Record<string, any> | null | undefined;
  if (!e || typeof e !== 'object') return false;
  const name = String(e.name ?? '');
  const code = String(e.code ?? e.original?.code ?? e.parent?.code ?? '');
  const msg = String(e.message ?? '');
  return (
    name === 'SequelizeUniqueConstraintError' ||
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    /unique constraint|duplicate key/i.test(msg)
  );
}

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? ((row as any).toJSON() as Record<string, any>)
    : (row as Record<string, any>);
}

export function toIsoString(value: unknown, fallback = ''): string {
  if (!value) return fallback;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  }
  const str = String(value).trim();
  return str || fallback;
}

export function buildTxOpts(tx?: unknown): Record<string, unknown> {
  return tx ? { transaction: tx } : {};
}

export function buildLockTxOpts(tx?: unknown): Record<string, unknown> {
  if (!tx) return {};
  const lockUpdate = (tx as { LOCK?: { UPDATE?: unknown } })?.LOCK?.UPDATE ?? 'UPDATE';
  return { transaction: tx, lock: lockUpdate };
}

export async function runInTransaction<T>(
  db: Database,
  work: (tx: unknown) => Promise<T>,
): Promise<T> {
  const seq = (db as any)?.sequelize;
  if (!seq || typeof seq.transaction !== 'function') {
    throw new ParametricLibError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务能力不可用，拒绝执行非事务受控写入',
    );
  }
  return seq.transaction(async (tx: unknown) => {
    if (!tx) {
      throw new ParametricLibError(
        'TRANSACTION_UNAVAILABLE',
        500,
        '数据库事务句柄初始化失败，拒绝执行非事务受控写入',
      );
    }
    return work(tx);
  });
}

export function assertCasAffectedOne(
  updateResult: unknown,
  entityLabel: string,
  expectedLockVersion: number,
): void {
  const affected = Array.isArray(updateResult)
    ? Number(updateResult[0] ?? 0)
    : Number(updateResult ?? 0);
  if (!Number.isFinite(affected) || affected < 1) {
    throw new ParametricLibError(
      'LOCK_VERSION_CONFLICT',
      409,
      `${entityLabel}已被其他用户并发修改（期望乐观锁版本 v${expectedLockVersion}），请刷新后重试`,
      { expected_lock_version: expectedLockVersion },
    );
  }
}
