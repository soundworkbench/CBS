import type { Database } from '@nocobase/database';
import {
  DOC_RMA_PILOT_READ_ROLES,
  DOC_RMA_PILOT_WRITE_ROLES,
  DOC_TEMPLATE_ADMIN_ROLES,
} from '../../shared/doc-rma-pilot/index';

export class DocRmaPilotError extends Error {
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
    this.name = 'DocRmaPilotError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface DocRmaPilotActor {
  userId: string | null;
  numericUserId: number | null;
  name: string;
  roles: string[];
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const CN_MOBILE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const CN_LANDLINE_RE = /(?<!\d)0\d{2,3}[-\s]\d{7,8}(?!\d)/;
const INTL_PHONE_RE = /\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/;
const FEISHU_ID_RE = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/;

const ROLE_DISPLAY_LABELS: Record<string, string> = {
  rd_builder: '研发构建工程师',
  admin: '系统管理员',
  root: '系统管理员',
  plm_admin: 'PLM管理员',
  rd_engineer: '研发工程师',
  rd_member: '研发工程师',
  member: '研发工程师',
  pdt_manager: 'PDT经理',
};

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

export function detectContactPii(
  input: string | null | undefined,
): { kind: 'email' | 'phone' | 'feishu_id' } | null {
  const val = String(input ?? '');
  if (!val) return null;
  if (EMAIL_RE.test(val)) return { kind: 'email' };
  if (CN_MOBILE_RE.test(val) || CN_LANDLINE_RE.test(val) || INTL_PHONE_RE.test(val)) {
    return { kind: 'phone' };
  }
  if (FEISHU_ID_RE.test(val)) return { kind: 'feishu_id' };
  return null;
}

/**
 * Enforces Zero-PII across RMA symptom descriptions, owner fields, and notes.
 */
export function assertNoContactPii(value: string | null | undefined, fieldLabel: string): void {
  const hit = detectContactPii(value);
  if (hit) {
    throw new DocRmaPilotError(
      'PII_VIOLATION',
      400,
      `${fieldLabel}严禁包含客户或个人手机号、固话、邮箱或飞书个人 ID 等敏感 PII 信息`,
      { field: fieldLabel, kind: hit.kind },
    );
  }
}

/**
 * Validates every string property in a final persistence payload against contact PII.
 * Always invoke AFTER sanitization on the exact object passed to model.create / model.update.
 */
export function assertRecordStringsPiiFree(
  payload: Record<string, unknown>,
  fieldLabels: Record<string, string>,
): void {
  for (const [key, val] of Object.entries(payload)) {
    if (typeof val === 'string' && val.length > 0) {
      assertNoContactPii(val, fieldLabels[key] ?? key);
    }
  }
}

/**
 * Sanitizes actor display names so personal email/phone/Feishu open_id never persists in DB.
 */
export function sanitizeActorName(
  rawName: string | undefined | null,
  userId: string | null,
  roles: readonly string[] = [],
  fallback = '研发工程师',
): string {
  const trimmed = String(rawName ?? '').trim();
  if (trimmed && !detectContactPii(trimmed)) {
    return trimmed.slice(0, 120);
  }
  for (const role of roles) {
    const label = ROLE_DISPLAY_LABELS[role.toLowerCase()];
    if (label) return label;
  }
  const numericId = parseNumericUserId(userId);
  return numericId !== null ? `研发用户#${numericId}` : fallback;
}

export { sanitizePlainText } from '../plain-text';

export function assertDocRmaAuthenticated(
  actor: DocRmaPilotActor | null | undefined,
): asserts actor is DocRmaPilotActor & { userId: string } {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  const lowerId = userId.toLowerCase();
  const roles = normalizeRoleList(actor?.roles);
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  const onlyGuest = roles.length > 0 && nonGuestRoles.length === 0;

  if (!userId || GUEST_IDENTIFIERS.has(lowerId) || onlyGuest) {
    throw new DocRmaPilotError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }
  if (nonGuestRoles.length === 0) {
    throw new DocRmaPilotError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色，拒绝执行受控操作',
    );
  }
}

const READ_ROLES_LOWER = new Set(DOC_RMA_PILOT_READ_ROLES.map((r) => r.toLowerCase()));
const WRITE_ROLES_LOWER = new Set(DOC_RMA_PILOT_WRITE_ROLES.map((r) => r.toLowerCase()));
const ADMIN_ROLES_LOWER = new Set(DOC_TEMPLATE_ADMIN_ROLES.map((r) => r.toLowerCase()));

export function assertDocRmaReadAuthorized(
  actor: DocRmaPilotActor | null | undefined,
  actionLabel = '查询研发文档、RMA 与试制台账',
): void {
  assertDocRmaAuthenticated(actor);
  const roles = normalizeRoleList(actor.roles).filter(
    (r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()),
  );
  const permitted = roles.some((r) => READ_ROLES_LOWER.has(r.toLowerCase()));
  if (!permitted) {
    throw new DocRmaPilotError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」的研发工作台只读或业务角色权限`,
      { requiredRoles: [...DOC_RMA_PILOT_READ_ROLES] },
    );
  }
}

export function assertDocRmaWriteAuthorized(
  actor: DocRmaPilotActor | null | undefined,
  actionLabel: string,
): void {
  assertDocRmaAuthenticated(actor);
  const roles = normalizeRoleList(actor.roles).filter(
    (r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()),
  );
  const permitted = roles.some((r) => WRITE_ROLES_LOWER.has(r.toLowerCase()));
  if (!permitted) {
    throw new DocRmaPilotError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」的研发写入角色权限（只读角色与非研发角色禁止写入）`,
      { requiredRoles: [...DOC_RMA_PILOT_WRITE_ROLES] },
    );
  }
}

export function assertDocTemplateAdminAuthorized(
  actor: DocRmaPilotActor | null | undefined,
  actionLabel: string,
): void {
  assertDocRmaAuthenticated(actor);
  const roles = normalizeRoleList(actor.roles).filter(
    (r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()),
  );
  const permitted = roles.some((r) => ADMIN_ROLES_LOWER.has(r.toLowerCase()));
  if (!permitted) {
    throw new DocRmaPilotError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」的模板受控管理权限（仅限 rd_builder / admin）`,
      { requiredRoles: [...DOC_TEMPLATE_ADMIN_ROLES] },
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

export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  if (!db.sequelize || typeof db.sequelize.transaction !== 'function') {
    throw new DocRmaPilotError(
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
    throw new DocRmaPilotError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他工程师并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

/**
 * Computes two deterministic signed 32-bit integers for PostgreSQL
 * `pg_advisory_xact_lock(int4, int4)` serialization of sequence namespaces.
 */
export function computeAdvisoryLockPair(namespace: string, key: string): [number, number] {
  const hash32 = (s: string): number => {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h | 0;
  };
  return [hash32(namespace), hash32(key)];
}
