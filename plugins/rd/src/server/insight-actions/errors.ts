import type { Database } from '@nocobase/database';
import {
  INSIGHT_ACTIONS_WRITE_ROLES,
  INSIGHT_ALLOWED_SECTIONS,
  type InsightAllowedSection,
} from '../../shared/insight-actions/index';

export class InsightActionsError extends Error {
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
    this.name = 'InsightActionsError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface InsightActionsActor {
  userId: string;
  numericUserId: number | null;
  /** Strictly canonical Chinese role title, NEVER raw username/nickname/email PII */
  name: string;
  roles: string[];
  rolesVerifiedFromDb: boolean;
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const ALLOWED_SECTION_SET = new Set<string>(INSIGHT_ALLOWED_SECTIONS);

const CANONICAL_ROLE_TITLES: Record<string, string> = {
  rd_builder: '研发架构师',
  admin: '系统管理员',
  rd_pmo: 'PMO专员',
  pmo: 'PMO专员',
  plm_admin: 'PLM管理员',
  rd_member: '研发工程师',
  pdt_manager: 'PDT经理',
  rd_viewer: '研发只读成员',
  mcp_readonly: '只读集成账号',
};

export function projectCanonicalRoleTitle(value: unknown): string | null {
  return typeof value === 'string' &&
    (value === '研发成员' || Object.values(CANONICAL_ROLE_TITLES).includes(value))
    ? value
    : null;
}

export function normalizeRoleList(rawRoles: readonly unknown[] | undefined | null): string[] {
  if (!Array.isArray(rawRoles)) return [];
  const out = new Set<string>();
  for (const r of rawRoles) {
    if (typeof r === 'string' && r.trim()) {
      out.add(r.trim());
    } else if (r && typeof r === 'object') {
      const obj = r as { name?: unknown; roleName?: unknown; role_name?: unknown };
      const raw = obj.name ?? obj.roleName ?? obj.role_name;
      if (typeof raw === 'string' && raw.trim()) {
        out.add(raw.trim());
      }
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
 * Resolves a zero-PII canonical Chinese role title purely from DB-verified roles.
 * Never consumes raw OIDC nicknames, usernames, emails, or personal identifiers.
 */
export function resolveCanonicalRoleTitle(roles: readonly string[]): string {
  for (const preferred of INSIGHT_ACTIONS_WRITE_ROLES) {
    if (roles.some((r) => r.toLowerCase() === preferred)) {
      return CANONICAL_ROLE_TITLES[preferred] ?? '研发工程师';
    }
  }
  for (const role of roles) {
    const mapped = CANONICAL_ROLE_TITLES[role.toLowerCase()];
    if (mapped) return mapped;
  }
  return '研发成员';
}

export function assertInsightReadAuthorized(
  actor: InsightActionsActor | null | undefined,
): asserts actor is InsightActionsActor {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  if (!actor || !userId || GUEST_IDENTIFIERS.has(userId.toLowerCase())) {
    throw new InsightActionsError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效内部账号后再查看洞察行动建议',
    );
  }
  if (!actor.rolesVerifiedFromDb || actor.roles.length === 0) {
    throw new InsightActionsError('FORBIDDEN', 403, '未取得有效的数据库角色');
  }
}

export function assertInsightWriteAuthorized(
  actor: InsightActionsActor | null | undefined,
  actionLabel: string,
): void {
  assertInsightReadAuthorized(actor);

  const allowedLower = new Set(INSIGHT_ACTIONS_WRITE_ROLES.map((r) => r.toLowerCase()));
  const permitted = actor.roles.some((r) => allowedLower.has(r.toLowerCase()));
  if (!permitted) {
    throw new InsightActionsError(
      'FORBIDDEN',
      403,
      `当前角色无权执行「${actionLabel}」（仅限受控研发写角色，只读/访客/root 角色禁止写入）`,
      { requiredRoles: [...INSIGHT_ACTIONS_WRITE_ROLES] },
    );
  }
}

export function assertAllowedInsightSection(rawSection: unknown): InsightAllowedSection {
  if (typeof rawSection !== 'string') {
    throw new InsightActionsError('FORBIDDEN_INSIGHT_SECTION', 400, '洞察栏目参数必须为字符串');
  }
  const normalized = rawSection.trim().toLowerCase().replace(/^\/+|\/+$/g, '');
  if (normalized === 'people' || normalized.includes('people')) {
    throw new InsightActionsError(
      'FORBIDDEN_INSIGHT_SECTION',
      400,
      '安全红线：严禁访问或同步洞察中心 people（人员）栏目',
    );
  }
  if (!ALLOWED_SECTION_SET.has(normalized)) {
    throw new InsightActionsError(
      'FORBIDDEN_INSIGHT_SECTION',
      400,
      `不支持的洞察栏目（仅允许白名单：${INSIGHT_ALLOWED_SECTIONS.join(', ')}）`,
    );
  }
  return normalized as InsightAllowedSection;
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

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? ((row as any).toJSON() as Record<string, any>)
    : (row as Record<string, any>);
}

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new InsightActionsError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务引擎不可用，拒绝执行非事务写操作',
    );
  }
  return db.sequelize.transaction(async (tx: unknown) => fn(tx));
}

export async function runInTransactionWithUniqueRetry<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  for (let retry = 0; ; retry += 1) {
    try {
      return await runInTransaction(db, fn);
    } catch (err) {
      if (!isUniqueConstraintError(err) || retry >= 2) throw err;
    }
  }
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
    throw new InsightActionsError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他成员并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}
