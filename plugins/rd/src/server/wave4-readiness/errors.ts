import type { Database } from '@nocobase/database';
import { WAVE4_SAP_APPROVER_ROLES } from '../../shared/wave4-readiness/index';

export class Wave4ReadinessError extends Error {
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
    this.name = 'Wave4ReadinessError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface Wave4ReadinessActor {
  userId: string;
  numericUserId: number;
  name: string;
  roles: string[];
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);
const EMAIL_LIKE_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const CN_MOBILE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/;
const FEISHU_ID_RE = /(?<![A-Za-z0-9_])(?:ou|on)_[a-zA-Z0-9]{6,}(?![A-Za-z0-9])/;
const WINDOWS_USER_PATH_RE = /(?:[A-Za-z]:\\(?:Users|Documents and Settings)\\|\\\\[A-Za-z0-9._-]+\\)/i;
const POSIX_HOME_PATH_RE = /\/(?:Users|home)\/[A-Za-z0-9._-]+\//;
const PRIVATE_IPV4_RE = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})\b/;

const ROLE_DISPLAY_LABELS: Record<string, string> = {
  rd_builder: '研发构建工程师',
  admin: '系统管理员',
  plm_admin: 'PLM管理员',
  pdt_manager: 'PDT经理',
  pmo: 'PMO',
  qa_engineer: '测试负责人',
  rd_engineer: '研发工程师',
  rd_member: '研发工程师',
  member: '研发工程师',
};

export function normalizeRoleList(rawRoles: readonly unknown[] | undefined | null): string[] {
  if (!Array.isArray(rawRoles)) return [];
  const out = new Set<string>();
  for (const r of rawRoles) {
    if (typeof r === 'string' && r.trim()) {
      out.add(r.trim());
    } else if (r && typeof r === 'object' && typeof (r as { name?: unknown }).name === 'string') {
      const name = String((r as { name: string }).name).trim();
      if (name) out.add(name);
    }
  }
  return Array.from(out);
}

export function parseNumericUserId(userId: string | number | null | undefined): number | null {
  if (userId === null || userId === undefined) return null;
  const trimmed = String(userId).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Strictly zero-PII actor display name: ALWAYS derives a role title from canonical
 * DB roles (or numeric user ID fallback), NEVER persisting raw user nicknames/usernames
 * which may contain real employee names.
 */
const SAFE_ROLE_TITLE_SET = new Set<string>([
  '研发构建工程师',
  '系统管理员',
  'PLM管理员',
  'PDT经理',
  'PMO',
  '测试负责人',
  '研发工程师',
  '硬件工程师',
  '结构工程师',
  '嵌入式工程师',
]);

/**
 * Projects any persisted actor display name (including legacy rows) to a guaranteed
 * zero-PII canonical role title on read boundaries.
 */
export function projectSafeRoleDisplayName(
  rawName: unknown,
  fallbackUserId?: number | null,
): string {
  const trimmed = String(rawName ?? '').trim();
  if (SAFE_ROLE_TITLE_SET.has(trimmed) || /^研发角色#\d+$/.test(trimmed)) {
    return trimmed;
  }
  return typeof fallbackUserId === 'number' && fallbackUserId > 0
    ? `研发角色#${fallbackUserId}`
    : '研发工程师';
}
export function sanitizeWave4ActorName(
  _rawName: string | undefined | null,
  userId: string | null,
  roles: readonly string[] = [],
): string {
  for (const role of roles) {
    const label = ROLE_DISPLAY_LABELS[role.toLowerCase()];
    if (label) return label;
  }
  const numericId = parseNumericUserId(userId);
  return numericId !== null ? `研发角色#${numericId}` : '研发工程师';
}

/**
 * Returns true if the input matches any known PII or private-path/network pattern
 * (email, CN mobile, Feishu open_id/union_id, local/UNC private paths, private IPv4).
 */
export function containsPiiOrPrivatePath(raw: unknown): boolean {
  const s = String(raw ?? '');
  if (!s) return false;
  return (
    EMAIL_LIKE_RE.test(s) ||
    CN_MOBILE_RE.test(s) ||
    FEISHU_ID_RE.test(s) ||
    WINDOWS_USER_PATH_RE.test(s) ||
    POSIX_HOME_PATH_RE.test(s) ||
    PRIVATE_IPV4_RE.test(s)
  );
}

/**
 * Redacts PII patterns (email, CN mobile, Feishu ID, local/UNC private paths, private IPv4)
 * from any legacy stored text on read boundaries.
 */
export function redactPiiInText(raw: unknown): string {
  const s = String(raw ?? '');
  if (!s) return '';
  return s
    .replace(new RegExp(EMAIL_LIKE_RE.source, 'g'), '[REDACTED]')
    .replace(new RegExp(CN_MOBILE_RE.source, 'g'), '[REDACTED]')
    .replace(new RegExp(FEISHU_ID_RE.source, 'g'), '[REDACTED]')
    .replace(new RegExp(WINDOWS_USER_PATH_RE.source, 'gi'), '[REDACTED]')
    .replace(new RegExp(POSIX_HOME_PATH_RE.source, 'g'), '[REDACTED]')
    .replace(new RegExp(PRIVATE_IPV4_RE.source, 'g'), '[REDACTED]');
}

export function assertZeroPiiAndNoPrivatePath(value: string, fieldLabel: string): void {
  if (!value) return;
  if (EMAIL_LIKE_RE.test(value)) {
    throw new Wave4ReadinessError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel} 严禁包含电子邮箱地址，请使用脱敏工位代号或角色称谓`,
    );
  }
  if (CN_MOBILE_RE.test(value)) {
    throw new Wave4ReadinessError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel} 严禁包含个人手机号，请使用脱敏工位代号`,
    );
  }
  if (FEISHU_ID_RE.test(value)) {
    throw new Wave4ReadinessError(
      'PII_FORBIDDEN',
      400,
      `${fieldLabel} 严禁包含飞书个人标识，请移除后重试`,
    );
  }
  if (WINDOWS_USER_PATH_RE.test(value) || POSIX_HOME_PATH_RE.test(value)) {
    throw new Wave4ReadinessError(
      'PRIVATE_PATH_FORBIDDEN',
      400,
      `${fieldLabel} 严禁包含本机私密目录或共享路径（如 C:\\Users\\... 或 UNC 路径）`,
    );
  }
  if (PRIVATE_IPV4_RE.test(value)) {
    throw new Wave4ReadinessError(
      'PRIVATE_NETWORK_FORBIDDEN',
      400,
      `${fieldLabel} 严禁记录内网私有 IP 地址，请使用脱敏工位代号`,
    );
  }
}

export function assertPayloadTreeZeroPii(value: unknown, fieldPath: string, depth = 0): void {
  if (depth > 8 || value === null || value === undefined) return;
  if (typeof value === 'string') {
    assertZeroPiiAndNoPrivatePath(value, fieldPath);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertPayloadTreeZeroPii(value[i], `${fieldPath}[${i}]`, depth + 1);
    }
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      assertPayloadTreeZeroPii(v, `${fieldPath}.${k}`, depth + 1);
    }
  }
}

export function assertWave4Authenticated(
  actor: Partial<Wave4ReadinessActor> | null | undefined,
): asserts actor is Wave4ReadinessActor {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  const lowerId = userId.toLowerCase();
  const roles = normalizeRoleList(actor?.roles);
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  const onlyGuest = roles.length > 0 && nonGuestRoles.length === 0;

  if (!userId || GUEST_IDENTIFIERS.has(lowerId) || onlyGuest) {
    throw new Wave4ReadinessError('UNAUTHORIZED', 401, '请先登录研发工作台有效账号后再执行此操作');
  }
  if (nonGuestRoles.length === 0) {
    throw new Wave4ReadinessError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色，拒绝访问',
    );
  }
  if (
    typeof actor?.numericUserId !== 'number' ||
    !Number.isSafeInteger(actor.numericUserId) ||
    actor.numericUserId <= 0
  ) {
    throw new Wave4ReadinessError(
      'UNAUTHORIZED',
      401,
      '当前登录账号缺少有效的数字用户 ID，拒绝执行受控操作',
    );
  }
}

export function hasWave4PrivilegedRole(roles: readonly string[]): boolean {
  const allowedLower = new Set(WAVE4_SAP_APPROVER_ROLES.map((r) => r.toLowerCase()));
  return normalizeRoleList(roles)
    .filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()))
    .some((role) => allowedLower.has(role.toLowerCase()));
}

export function assertSapApproverAuthorized(
  actor: Partial<Wave4ReadinessActor> | null | undefined,
  actionLabel: string,
): void {
  assertWave4Authenticated(actor);
  if (!hasWave4PrivilegedRole(actor.roles)) {
    throw new Wave4ReadinessError(
      'FORBIDDEN',
      403,
      `当前账号无权执行「${actionLabel}」（仅限 rd_builder / admin 角色）`,
      { requiredRoles: [...WAVE4_SAP_APPROVER_ROLES] },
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
    /unique constraint|duplicate key/i.test(msg)
  );
}

export function toPlain(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  const maybe = row as { toJSON?: () => Record<string, any> };
  if (typeof maybe.toJSON === 'function') {
    return maybe.toJSON();
  }
  return { ...(row as Record<string, any>) };
}

export function toIsoStringOrNull(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : raw.toISOString();
  }
  const str = String(raw).trim();
  if (!str) return null;
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? str : parsed.toISOString();
}

export function buildTxOpts(transaction: unknown, withLock = false): Record<string, unknown> {
  const opts: Record<string, unknown> = {};
  if (transaction) {
    opts.transaction = transaction;
    if (withLock) {
      opts.lock = 'UPDATE';
    }
  }
  return opts;
}

/**
 * Strictly fail-closed transaction wrapper with explicit REPEATABLE READ isolation:
 * refuses to execute controlled state transitions without an active database transaction.
 */
export async function runInTransaction<T>(
  db: Database,
  fn: (transaction: unknown) => Promise<T>,
): Promise<T> {
  const sequelize = db?.sequelize as
    | {
        transaction?: (
          optionsOrCb: Record<string, unknown> | ((t: unknown) => Promise<T>),
          cb?: (t: unknown) => Promise<T>,
        ) => Promise<T>;
      }
    | undefined;
  if (!sequelize || typeof sequelize.transaction !== 'function') {
    throw new Wave4ReadinessError(
      'TRANSACTION_UNAVAILABLE',
      500,
      '数据库事务能力不可用，拒绝在无事务保护下执行受控写操作',
    );
  }
  const txOptions = { isolationLevel: 'REPEATABLE READ' };
  if (sequelize.transaction.length >= 2) {
    return sequelize.transaction(txOptions, (t) => fn(t));
  }
  return sequelize.transaction((t) => fn(t));
}

export function getModelOrThrow(db: Database, collectionName: string): any {
  const col = db?.getCollection?.(collectionName);
  if (!col?.model) {
    throw new Wave4ReadinessError(
      'COLLECTION_NOT_READY',
      500,
      `数据表 ${collectionName} 尚未初始化，请确认插件启动迁移已完成`,
    );
  }
  return col.model;
}

export function getOptionalModel(db: Database, collectionName: string): any | null {
  try {
    const col = db?.getCollection?.(collectionName);
    return col?.model ?? null;
  } catch {
    return null;
  }
}
