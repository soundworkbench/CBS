import type { Database } from '@nocobase/database';
import {
  DRAWING_DIFF_CONVERT_ROLES,
  DRAWING_DIFF_DOC_CONTROL_ROLES,
  DRAWING_DIFF_MANAGE_ANY_MARKUP_ROLES,
  DRAWING_DIFF_WRITE_ROLES,
} from '../../shared/drawing-diff/index';

export class DrawingDiffError extends Error {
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
    this.name = 'DrawingDiffError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface DrawingDiffActor {
  userId: string | null;
  numericUserId: number | null;
  name: string;
  roles: string[];
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

const ROLE_DISPLAY_LABELS: Record<string, string> = {
  doc_control: '文控管理员',
  plm_admin: 'PLM管理员',
  admin: '系统管理员',
  root: '系统管理员',
  pdt_manager: 'PDT经理',
  hw_engineer: '硬件工程师',
  me_engineer: '结构工程师',
  qa_engineer: '测试负责人',
  rd_builder: '研发构建工程师',
  rd_engineer: '研发工程师',
  rd_member: '研发工程师',
  member: '研发工程师',
  mcp_readonly: '只读审计角色',
  readonly: '只读审计角色',
  viewer: '只读观察者',
  auditor: '质量审计员',
};

const ALLOWED_ROLE_TITLE_SET = new Set<string>([
  ...Object.values(ROLE_DISPLAY_LABELS),
  '嵌入式工程师',
  '安规工程师',
  '工艺工程师',
]);

const WRITE_ROLES_LOWER = new Set(DRAWING_DIFF_WRITE_ROLES.map((r) => r.toLowerCase()));
const CONVERT_ROLES_LOWER = new Set(DRAWING_DIFF_CONVERT_ROLES.map((r) => r.toLowerCase()));
const DOC_CONTROL_ROLES_LOWER = new Set(DRAWING_DIFF_DOC_CONTROL_ROLES.map((r) => r.toLowerCase()));
const MANAGE_ANY_MARKUP_ROLES_LOWER = new Set(
  DRAWING_DIFF_MANAGE_ANY_MARKUP_ROLES.map((r) => r.toLowerCase()),
);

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
 * Strict Zero-PII actor label resolver (P2-2):
 * NEVER persists arbitrary personal nicknames, real names, emails, phones, or Feishu IDs.
 * Only allows canonical role titles or anonymous business IDs (`研发用户#<id>`).
 */
export function sanitizeDrawingDiffActorName(
  rawName: string | undefined | null,
  userId: string | null,
  roles: readonly string[] = [],
): string {
  const trimmed = String(rawName ?? '').trim();
  if (trimmed && ALLOWED_ROLE_TITLE_SET.has(trimmed)) {
    return trimmed;
  }
  for (const role of roles) {
    const label = ROLE_DISPLAY_LABELS[String(role).trim().toLowerCase()];
    if (label) return label;
  }
  const numericId = parseNumericUserId(userId);
  return numericId !== null ? `研发用户#${numericId}` : '研发工程师';
}

export function assertDrawingDiffAuthenticated(
  actor: DrawingDiffActor | null | undefined,
): asserts actor is DrawingDiffActor & { userId: string } {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  const lowerId = userId.toLowerCase();
  const roles = normalizeRoleList(actor?.roles);
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  const onlyGuest = roles.length > 0 && nonGuestRoles.length === 0;

  if (!userId || GUEST_IDENTIFIERS.has(lowerId) || onlyGuest) {
    throw new DrawingDiffError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }
  if (nonGuestRoles.length === 0) {
    throw new DrawingDiffError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色，拒绝访问 2D/ECAD 图纸比对服务',
    );
  }
}

export function isDocControlActor(actor: DrawingDiffActor | null | undefined): boolean {
  if (!actor || !Array.isArray(actor.roles)) return false;
  return actor.roles.some((role) => DOC_CONTROL_ROLES_LOWER.has(String(role).trim().toLowerCase()));
}

export function assertDrawingDiffWriteAuthorized(
  actor: DrawingDiffActor | null | undefined,
  actionLabel: string,
): void {
  assertDrawingDiffAuthenticated(actor);
  const hasWriteRole = actor.roles.some((r) =>
    WRITE_ROLES_LOWER.has(String(r).trim().toLowerCase()),
  );
  if (!hasWriteRole) {
    throw new DrawingDiffError(
      'FORBIDDEN_WRITE_ROLE',
      403,
      `当前账号为只读或受限角色，无权执行「${actionLabel}」写操作`,
      { requiredRoles: [...DRAWING_DIFF_WRITE_ROLES] },
    );
  }
}

export function assertDrawingDiffConvertAuthorized(
  actor: DrawingDiffActor | null | undefined,
  actionLabel: string,
): void {
  assertDrawingDiffAuthenticated(actor);
  const hasConvertRole = actor.roles.some((r) =>
    CONVERT_ROLES_LOWER.has(String(r).trim().toLowerCase()),
  );
  if (!hasConvertRole) {
    throw new DrawingDiffError(
      'FORBIDDEN_CONVERT_ROLE',
      403,
      `当前账号无权执行「${actionLabel}」正式转单操作`,
      { requiredRoles: [...DRAWING_DIFF_CONVERT_ROLES] },
    );
  }
}

export function assertMarkupDisposalAuthorized(
  markup: { id: number; author_user_id: number },
  actor: DrawingDiffActor,
  actionLabel: string,
): void {
  const actorNumericId = actor.numericUserId ?? parseNumericUserId(actor.userId);
  const isAuthor = actorNumericId !== null && markup.author_user_id === actorNumericId;
  const canManageAny = actor.roles.some((r) =>
    MANAGE_ANY_MARKUP_ROLES_LOWER.has(String(r).trim().toLowerCase()),
  );
  if (isAuthor || canManageAny) return;
  throw new DrawingDiffError(
    'FORBIDDEN_MARKUP_OWNER',
    403,
    `无权对审图批注 #${markup.id} 执行「${actionLabel}」：仅批注创建人或评审管理/文控角色可处置`,
    { markup_id: markup.id },
  );
}

export function requireNumericActorId(actor: DrawingDiffActor): number {
  const id = actor.numericUserId ?? parseNumericUserId(actor.userId);
  if (id === null) {
    throw new DrawingDiffError(
      'INVALID_ACTOR_ID',
      400,
      '当前用户标识必须为有效的数值型用户 ID（BIGINT）',
    );
  }
  return id;
}

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? ((row as any).toJSON() as Record<string, any>)
    : { ...(row as Record<string, any>) };
}

export function toIsoString(value: unknown, fallback = ''): string {
  if (!value) return fallback;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value.toISOString();
  }
  const str = String(value).trim();
  return str || fallback;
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

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new DrawingDiffError(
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
    throw new DrawingDiffError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他工程师并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

export function requireCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col?.model) {
    throw new DrawingDiffError(
      'COLLECTION_NOT_INITIALIZED',
      500,
      `集合 ${name} 尚未注册，请先同步 2D/ECAD 审图比对集合定义`,
    );
  }
  return col;
}
