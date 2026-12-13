import type { WorkbenchActor } from '../auth-helpers.js';
import { scanMeegleSyncPii } from '../pii-guard.js';

export const MAX_PG_BIGINT = 9223372036854775807n;

export interface WorkboxActor extends WorkbenchActor {
  roles: readonly string[];
  /** Indicates roles were verified against a canonical DB role table (e.g. `rolesUsers`). */
  dbRolesVerified?: boolean;
}

export class WorkboxServiceError extends Error {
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
    this.name = 'WorkboxServiceError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function toPlain(record: unknown): Record<string, any> {
  if (!record || typeof record !== 'object') return {};
  const maybeModel = record as { toJSON?: () => Record<string, any> };
  if (typeof maybeModel.toJSON === 'function') {
    return maybeModel.toJSON();
  }
  return record as Record<string, any>;
}

const ROLE_DISPLAY_FALLBACKS: ReadonlyArray<readonly [string, string]> = [
  ['root', '研发管理员'],
  ['admin', '研发管理员'],
  ['rd_admin', '研发管理员'],
  ['plm_admin', 'PLM管理员'],
  ['rd_builder', '研发工程师'],
  ['pdt_manager', 'PDT经理'],
  ['rd_pm', '研发项目经理'],
  ['rd_hardware', '硬件工程师'],
  ['hardware_engineer', '硬件工程师'],
  ['rd_structural', '结构工程师'],
  ['structural_engineer', '结构工程师'],
  ['rd_qa', '测试负责人'],
  ['qa_engineer', '测试负责人'],
  ['rd_engineer', '研发工程师'],
];

/**
 * Ensures actor_name persisted to `rd_workbox_audit_logs` / `rd_approval_delegations`
 * NEVER leaks email, phone, Feishu open_id/union_id, or Meegle user_key PII.
 */
export function sanitizeWorkboxActorName(
  rawName: string | null | undefined,
  userId: string,
  roles: readonly string[],
): string {
  const trimmed = typeof rawName === 'string' ? rawName.trim() : '';
  if (trimmed && scanMeegleSyncPii(trimmed).length === 0) {
    return trimmed.slice(0, 80);
  }
  for (const [roleKey, label] of ROLE_DISPLAY_FALLBACKS) {
    if (roles.includes(roleKey)) {
      return `${label}#${userId}`;
    }
  }
  return `研发成员#${userId}`;
}

/**
 * Parses a positive 64-bit PostgreSQL BIGINT user ID into an exact decimal string.
 * Avoids JS IEEE-754 `Number` precision loss for IDs > 2^53 - 1 (e.g. snowflake IDs).
 */
export function parseBigIntUserId(raw: unknown, fieldName: string): string {
  if (typeof raw === 'bigint') {
    if (raw <= 0n || raw > MAX_PG_BIGINT) {
      throw new WorkboxServiceError(
        'INVALID_USER_ID',
        400,
        `${fieldName} 必须为有效的正整数 BIGINT 用户 ID`,
        { field: fieldName },
      );
    }
    return raw.toString();
  }
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw <= 0) {
      throw new WorkboxServiceError(
        'INVALID_USER_ID',
        400,
        `${fieldName} 必须为正整数用户 ID`,
        { field: fieldName },
      );
    }
    return String(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^[1-9]\d{0,18}$/.test(trimmed)) {
      throw new WorkboxServiceError(
        'INVALID_USER_ID',
        400,
        `${fieldName} 必须为正整数用户 ID`,
        { field: fieldName },
      );
    }
    try {
      const parsed = BigInt(trimmed);
      if (parsed <= 0n || parsed > MAX_PG_BIGINT) {
        throw new Error('BIGINT_OUT_OF_RANGE');
      }
      return parsed.toString();
    } catch {
      throw new WorkboxServiceError(
        'INVALID_USER_ID',
        400,
        `${fieldName} 超出 64 位有符号 BIGINT 范围`,
        { field: fieldName },
      );
    }
  }
  throw new WorkboxServiceError(
    'INVALID_USER_ID',
    400,
    `缺少有效的 ${fieldName}`,
    { field: fieldName },
  );
}

export function assertNoPiiText(text: string, fieldName: string): void {
  const violations = scanMeegleSyncPii(text);
  if (violations.length > 0) {
    throw new WorkboxServiceError(
      'PII_FORBIDDEN',
      400,
      `字段 ${fieldName} 严禁包含邮箱、手机号或个人标识信息`,
      { field: fieldName, violations },
    );
  }
}

export function normalizeIsoTimestamp(raw: unknown, fieldName: string): string {
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw.toISOString();
  }
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = new Date(raw.trim());
    if (Number.isFinite(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  throw new WorkboxServiceError(
    'INVALID_TIMESTAMP',
    400,
    `${fieldName} 必须为有效的 ISO 日期时间格式`,
    { field: fieldName },
  );
}
