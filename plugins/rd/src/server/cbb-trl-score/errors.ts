import { sanitizePlainText } from '../plain-text';
import type { Database } from '@nocobase/database';
import { ALLOWED_TECH_OWNER_ROLES, type AllowedTechOwnerRole } from '../../shared/cbb-trl-score/index';

export class CbbTrlScoreError extends Error {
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
    this.name = 'CbbTrlScoreError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface CbbTrlScoreActor {
  userId: string;
  numericUserId: number | null;
  /** Strictly derived from canonical DB role title (ZERO OIDC nickname/username/email PII). */
  name: string;
  roles: string[];
  /** True ONLY when roles were positively queried from a DB role source without failure. */
  rolesVerifiedFromDb: boolean;
}

/**
 * Governance write roles allowed to mutate TRL assessments or persist formal BOM reuse snapshots.
 * Strictly excludes `root`, `member`, `rd_member`, and `rd_viewer`.
 */
export const CBB_TRL_SCORE_WRITE_ROLES = [
  'rd_builder',
  'admin',
  'pmo',
  'plm_admin',
] as const;

const CANONICAL_ROLE_TITLES: ReadonlyArray<readonly [string, string]> = [
  ['admin', '研发系统管理员'],
  ['plm_admin', 'PLM管理员'],
  ['pmo', 'PMO管理员'],
  ['rd_builder', '研发架构师'],
  ['rd_member', '研发工程师'],
  ['rd_viewer', '研发观察员'],
  ['member', '研发成员'],
];

const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const CN_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const INTL_PHONE_PATTERN = /\+\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/;
const FEISHU_PERSONAL_ID_PATTERN = /\b(?:ou|on)_[A-Za-z0-9]{10,}\b/;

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

export function containsSensitivePii(
  input: string,
): { kind: 'email' | 'phone' | 'feishu_id' } | null {
  if (!input) return null;
  if (EMAIL_PATTERN.test(input)) return { kind: 'email' };
  if (CN_MOBILE_PATTERN.test(input) || INTL_PHONE_PATTERN.test(input)) {
    return { kind: 'phone' };
  }
  if (FEISHU_PERSONAL_ID_PATTERN.test(input)) {
    return { kind: 'feishu_id' };
  }
  return null;
}

export function assertNoSensitivePii(value: string, fieldLabel: string): void {
  const hit = containsSensitivePii(value);
  if (hit) {
    throw new CbbTrlScoreError(
      'PII_VIOLATION',
      400,
      `${fieldLabel}禁止包含个人邮箱、手机号或飞书个人 ID 等敏感信息`,
      { field: fieldLabel, kind: hit.kind },
    );
  }
}

export { sanitizePlainText };

export function parseNumericUserId(rawId: string | number | null | undefined): number | null {
  if (typeof rawId === 'number') {
    return Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
  }
  if (typeof rawId === 'string') {
    const trimmed = rawId.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
    }
  }
  return null;
}

/**
 * Strictly derives a zero-PII actor display label ONLY from canonical DB roles.
 * NEVER reads OIDC `nickname`, `username`, `email`, or arbitrary free-text identity fields.
 */
export function resolveActorRoleTitle(roles: readonly string[]): string {
  const normalized = new Set(roles.map((r) => String(r).trim().toLowerCase()).filter(Boolean));
  for (const [roleCode, title] of CANONICAL_ROLE_TITLES) {
    if (normalized.has(roleCode)) {
      return title;
    }
  }
  return '研发成员';
}

/**
 * Enforces strict whitelist validation for `ownerName` so free-text personal names cannot persist.
 */
export function validateControlledOwnerRole(rawOwner: unknown): AllowedTechOwnerRole {
  if (rawOwner === undefined || rawOwner === null || String(rawOwner).trim() === '') {
    return '预研负责人';
  }
  const cleaned = sanitizePlainText(String(rawOwner));
  if ((ALLOWED_TECH_OWNER_ROLES as readonly string[]).includes(cleaned)) {
    return cleaned as AllowedTechOwnerRole;
  }
  throw new CbbTrlScoreError(
    'INVALID_OWNER_ROLE',
    400,
    `技术负责人仅允许选择规范岗位角色称谓（禁止录入个人姓名），允许列表：${ALLOWED_TECH_OWNER_ROLES.join(' / ')}`,
    { allowedRoles: [...ALLOWED_TECH_OWNER_ROLES] },
  );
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

export function requireCbbTrlCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col || !col.model) {
    throw new CbbTrlScoreError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `CBB 与 TRL 治理数据表 ${name} 尚未初始化，请先完成插件表结构初始化`,
      { collection: name },
    );
  }
  return col;
}

export function getOptionalModel(db: Database, name: string): any | null {
  const col = db.getCollection?.(name);
  if (col?.model && typeof col.model.findAll === 'function') {
    return col.model;
  }
  return null;
}

export function buildTxOpts(transaction?: unknown): Record<string, unknown> {
  return transaction ? { transaction } : {};
}

export function extractAffectedRowCount(result: unknown): number {
  if (typeof result === 'number' && Number.isFinite(result)) {
    return result;
  }
  if (Array.isArray(result) && typeof result[0] === 'number' && Number.isFinite(result[0])) {
    return result[0];
  }
  return 0;
}

/**
 * Strictly fail-closed transaction runner for write services.
 * Refuses to execute un-transacted writes when `db.sequelize.transaction` is unavailable (503).
 */
export async function runInCbbTrlTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  const sequelize = db?.sequelize as
    | { transaction?: <R>(cb: (tx: unknown) => Promise<R>) => Promise<R> }
    | undefined;
  if (!sequelize || typeof sequelize.transaction !== 'function') {
    throw new CbbTrlScoreError(
      'TRANSACTION_UNAVAILABLE',
      503,
      '数据库事务服务不可用，为保证并发一致性已拒绝非事务写操作',
    );
  }
  return sequelize.transaction(async (tx) => fn(tx));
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

export function parseStringArrayJson(raw: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(raw)) {
    list = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) list = parsed;
    } catch {
      list = [];
    }
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const cleaned = sanitizePlainText(item).slice(0, 80);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}
