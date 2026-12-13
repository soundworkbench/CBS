import { sanitizePlainText } from '../plain-text';
import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import {
  ALLOWLIST_IDENTIFIER_TYPES,
  type AllowlistIdentifierType,
} from '../../shared/access-control/index';

export class AccessControlError extends Error {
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
    this.name = 'AccessControlError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface AccessControlActor {
  userId: string;
  numericUserId: number | null;
  roleLabel: string;
  dbRoles: string[];
  effectiveRoles: string[];
  rolesVerifiedFromDb: boolean;
}

/**
 * Strict DB-only admin role whitelist for the 6 access-control governance mutations & reads.
 * Explicitly excludes `root`, `rd_pmo`, `pmo`, `plm_admin`, `doc_control`, `rd_member`, `rd_viewer`.
 */
export const ACCESS_CONTROL_ADMIN_ROLES = ['rd_builder', 'admin'] as const;

const CANONICAL_ROLE_LABELS: ReadonlyArray<readonly [string, string]> = [
  ['rd_builder', '系统管理员'],
  ['admin', '宿主管理员'],
  ['rd_pmo', 'PMO 治理'],
  ['pmo', 'PMO 治理'],
  ['plm_admin', 'PLM 管理员'],
  ['doc_control', '文控管理员'],
  ['rd_member', '研发成员'],
  ['rd_viewer', '只读观察者'],
];

const CN_MOBILE_PATTERN = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const CN_MOBILE_GLOBAL = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const CN_ID_CARD_PATTERN = /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/;
const CN_ID_CARD_GLOBAL = /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g;
const GENERIC_18_ID_PATTERN = /(?<!\d)\d{17}[\dXx](?!\d)/;
const GENERIC_18_ID_GLOBAL = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const EMAIL_EMBEDDED_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const EMAIL_EMBEDDED_GLOBAL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const FEISHU_ID_EMBEDDED_PATTERN = /\b(?:ou|on)_[A-Za-z0-9_-]{6,}\b/;
const FEISHU_ID_EMBEDDED_GLOBAL = /\b(?:ou|on)_[A-Za-z0-9_-]{6,}\b/g;
const STRICT_EMAIL_PATTERN = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const EMPLOYEE_NO_PATTERN = /^[A-Z0-9][A-Z0-9._-]{1,63}$/;
const FEISHU_ID_SAFE_PATTERN = /^[A-Za-z0-9._:-]{3,128}$/;

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  return typeof (row as any).toJSON === 'function'
    ? (row as any).toJSON()
    : (row as Record<string, any>);
}

export { sanitizePlainText };

export function assertNoSensitivePiiText(value: string, fieldLabel: string): void {
  if (!value) return;
  if (CN_MOBILE_PATTERN.test(value)) {
    throw new AccessControlError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel}禁止录入个人手机号等敏感隐私信息`,
      { field: fieldLabel, kind: 'phone' },
    );
  }
  if (CN_ID_CARD_PATTERN.test(value) || GENERIC_18_ID_PATTERN.test(value)) {
    throw new AccessControlError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel}禁止录入身份证号等敏感证件信息`,
      { field: fieldLabel, kind: 'id_card' },
    );
  }
  if (EMAIL_EMBEDDED_PATTERN.test(value)) {
    throw new AccessControlError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel}禁止录入个人邮箱地址等敏感隐私信息`,
      { field: fieldLabel, kind: 'email' },
    );
  }
  if (FEISHU_ID_EMBEDDED_PATTERN.test(value)) {
    throw new AccessControlError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel}禁止录入飞书个人标识（ou_/on_）等敏感隐私信息`,
      { field: fieldLabel, kind: 'feishu_id' },
    );
  }
}

export function assertNoPhonePii(value: string, fieldLabel: string): void {
  assertNoSensitivePiiText(value, fieldLabel);
}

export function redactSensitivePiiText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(EMAIL_EMBEDDED_GLOBAL, (m) => {
      const atIdx = m.indexOf('@');
      const local = atIdx > 0 ? m.slice(0, atIdx) : '';
      const domain = atIdx > 0 ? m.slice(atIdx + 1) : '';
      const prefix = local.slice(0, Math.min(2, local.length));
      const domPrefix = domain.slice(0, 1);
      return `${prefix}***@${domPrefix}***`;
    })
    .replace(CN_ID_CARD_GLOBAL, (m) => `${m.slice(0, 4)}**********${m.slice(-4)}`)
    .replace(GENERIC_18_ID_GLOBAL, (m) => `${m.slice(0, 4)}**********${m.slice(-4)}`)
    .replace(CN_MOBILE_GLOBAL, (m) => `${m.slice(0, 3)}****${m.slice(-4)}`)
    .replace(FEISHU_ID_EMBEDDED_GLOBAL, (m) => `${m.slice(0, 3)}****${m.slice(-4)}`);
}

export function redactPiiPayload(value: unknown, redactText?: (text: string) => string): unknown {
  if (typeof value === 'string') {
    return (redactText ?? redactSensitivePiiText)(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactPiiPayload(item, redactText));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [
      redactText ? redactText(key) : key,
      redactPiiPayload(child, redactText),
    ]));
  }
  return value;
}

export function formatAllowlistAuditTargetRef(entry: {
  id?: string | number | null;
  identifierType: AllowlistIdentifierType;
  identifierValue: string;
}): string {
  const idStr = entry.id !== undefined && entry.id !== null ? String(entry.id).trim() : '';
  if (idStr && /^\d+$/.test(idStr)) {
    return `allowlist#${idStr}`;
  }
  const digest = createHash('sha256')
    .update(`${entry.identifierType}:${entry.identifierValue}`, 'utf8')
    .digest('hex')
    .slice(0, 12);
  return `allowlist:${entry.identifierType}:sha256:${digest}`;
}

/**
 * Safely parses positive integer / BIGINT string IDs without losing precision on unsafe JS numbers.
 */
export function parseSafeEntityId(raw: unknown, fieldLabel = '记录 ID'): string {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw <= 0) {
      throw new AccessControlError('INVALID_ID', 400, `${fieldLabel}必须为有效正整数`);
    }
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed) && !/^0+$/.test(trimmed)) {
      return trimmed.replace(/^0+/, '');
    }
  }
  throw new AccessControlError('INVALID_ID', 400, `${fieldLabel}格式无效`);
}

export function parseOptionalNumericId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw > 0 ? raw : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed > 0 && String(parsed) === trimmed) {
        return parsed;
      }
    }
  }
  return null;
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

export function resolveActorRoleLabel(roles: readonly string[]): string {
  const lowerSet = new Set(roles.map((r) => String(r).trim().toLowerCase()).filter(Boolean));
  for (const [code, label] of CANONICAL_ROLE_LABELS) {
    if (lowerSet.has(code)) return label;
  }
  return '研发成员';
}

export function parseIdentifierType(raw: unknown): AllowlistIdentifierType {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if ((ALLOWLIST_IDENTIFIER_TYPES as readonly string[]).includes(val)) {
    return val as AllowlistIdentifierType;
  }
  throw new AccessControlError(
    'INVALID_IDENTIFIER_TYPE',
    400,
    `不支持的准入标识类型，仅支持 ${ALLOWLIST_IDENTIFIER_TYPES.join(' / ')}`,
    { allowed: [...ALLOWLIST_IDENTIFIER_TYPES] },
  );
}

export function normalizeIdentifierValue(
  identifierType: AllowlistIdentifierType,
  raw: unknown,
): string {
  const cleaned = sanitizePlainText(String(raw ?? ''));
  if (!cleaned || cleaned.length > 200) {
    throw new AccessControlError(
      'INVALID_IDENTIFIER_VALUE',
      400,
      '准入标识值不能为空且长度不能超过 200 个字符',
    );
  }
  if (cleaned.includes('*')) {
    throw new AccessControlError(
      'WILDCARD_FORBIDDEN',
      400,
      '安全策略禁止在白名单标识中使用通配符 *',
    );
  }

  switch (identifierType) {
    case 'email': {
      const lower = cleaned.toLowerCase();
      if (!STRICT_EMAIL_PATTERN.test(lower) || lower.includes('..')) {
        throw new AccessControlError(
          'INVALID_EMAIL_IDENTIFIER',
          400,
          '企业邮箱标识格式无效，请提供完整邮箱地址',
        );
      }
      return lower;
    }
    case 'feishu_open_id': {
      if (!FEISHU_ID_SAFE_PATTERN.test(cleaned)) {
        throw new AccessControlError(
          'INVALID_FEISHU_IDENTIFIER',
          400,
          '飞书 ID 格式无效（需为 3-128 位字母、数字、下划线或短横线组合）',
        );
      }
      return cleaned;
    }
    case 'employee_no': {
      const upper = cleaned.toUpperCase();
      if (!EMPLOYEE_NO_PATTERN.test(upper)) {
        throw new AccessControlError(
          'INVALID_EMPLOYEE_NO',
          400,
          '工号标识格式无效（需为 2-64 位字母、数字、短横线或下划线）',
        );
      }
      return upper;
    }
    case 'department': {
      const normalized = cleaned.replace(/\s+/g, ' ');
      if (normalized.length < 1 || normalized.length > 120) {
        throw new AccessControlError(
          'INVALID_DEPARTMENT_IDENTIFIER',
          400,
          '部门名称长度需在 1-120 个字符之间',
        );
      }
      assertNoPhonePii(normalized, '部门名称');
      return normalized;
    }
  }
}

export function requireAccessCollection(db: Database, name: string) {
  const col = db.getCollection?.(name);
  if (!col || !col.model) {
    throw new AccessControlError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `权限治理数据表 ${name} 尚未初始化，请先完成插件表结构初始化`,
      { collection: name },
    );
  }
  return col;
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
 * Strictly fail-closed transaction runner: refuses un-transacted governance mutations (503).
 */
export async function runInAccessTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  const sequelize = db?.sequelize as
    | { transaction?: <R>(cb: (tx: unknown) => Promise<R>) => Promise<R> }
    | undefined;
  if (!sequelize || typeof sequelize.transaction !== 'function') {
    throw new AccessControlError(
      'TRANSACTION_UNAVAILABLE',
      503,
      '数据库事务服务不可用，为保证权限与审计原子一致性已拒绝写操作',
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

export function toNullableIsoTimestamp(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const dt = new Date(value);
    if (Number.isFinite(dt.getTime())) return dt.toISOString();
  }
  return null;
}

export function clampPagination(
  page?: number,
  pageSize?: number,
): { page: number; pageSize: number; offset: number } {
  const safePage = Number.isInteger(page) && (page as number) > 0 ? (page as number) : 1;
  const rawSize =
    Number.isInteger(pageSize) && (pageSize as number) > 0 ? (pageSize as number) : 20;
  const safePageSize = Math.min(Math.max(rawSize, 1), 100);
  return {
    page: safePage,
    pageSize: safePageSize,
    offset: (safePage - 1) * safePageSize,
  };
}
