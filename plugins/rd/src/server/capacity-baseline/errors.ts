import type { Database } from '@nocobase/database';

export class CapacityBaselineError extends Error {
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
    this.name = 'CapacityBaselineError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface CapacityBaselineActor {
  userId: string;
  name: string;
  roles: string[];
}

export const CAPACITY_BASELINE_WRITE_ROLES = [
  'rd_builder',
  'admin',
  'pmo',
  'rd_pmo',
] as const;

export const CAPACITY_ROLE_DISPLAY_TITLES: Readonly<Record<string, string>> = {
  pmo: 'PMO管理员',
  rd_pmo: 'PMO管理员',
  rd_builder: '研发项目经理',
  admin: '系统管理员',
  rd_member: '研发成员',
};

const ALLOWED_ROLE_TITLES = new Set<string>([
  ...Object.values(CAPACITY_ROLE_DISPLAY_TITLES),
  '研发工程师',
]);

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

export function assertNoContactPii(value: string, fieldLabel: string): void {
  const hit = containsContactPii(value);
  if (hit) {
    throw new CapacityBaselineError(
      'PII_VIOLATION',
      400,
      `${fieldLabel}禁止包含个人邮箱或手机号等敏感信息`,
      { field: fieldLabel, kind: hit.kind },
    );
  }
}

export { sanitizePlainText } from '../plain-text';

/**
 * Runtime zero-PII display label generator: derives label strictly from canonical
 * DB roles. NEVER reads or returns OIDC nickname, username, real name, or email.
 */
export function resolveRoleDisplayTitle(roles: readonly string[] | undefined | null): string {
  const list = Array.isArray(roles) ? roles : [];
  const priority = ['pmo', 'rd_builder', 'admin', 'rd_member'] as const;
  for (const role of priority) {
    if (list.includes(role)) {
      return CAPACITY_ROLE_DISPLAY_TITLES[role]!;
    }
  }
  return '研发工程师';
}

/**
 * Sanitizes persisted actor display labels on read so legacy/untrusted rows
 * containing real names or emails are never returned to clients.
 */
export function normalizePersistedRoleTitle(
  raw: unknown,
  fallback = 'PMO管理员',
): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (ALLOWED_ROLE_TITLES.has(trimmed)) {
      return trimmed;
    }
  }
  return fallback;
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

export function requireCapacityCollection(db: Database, name: string) {
  const col = db.getCollection(name);
  if (!col || !col.model) {
    throw new CapacityBaselineError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `产能与基线数据表 ${name} 尚未初始化，请先完成插件表结构初始化`,
      { collection: name },
    );
  }
  return col;
}

export async function readCollectionRowsSafe(
  db: Database,
  name: string,
  degradedSources?: string[],
): Promise<Array<Record<string, any>>> {
  const col = db.getCollection(name);
  if (!col?.model || typeof col.model.findAll !== 'function') {
    if (degradedSources && !degradedSources.includes(name)) {
      degradedSources.push(name);
    }
    return [];
  }
  try {
    const rows = await col.model.findAll();
    return Array.isArray(rows) ? rows.map(toPlainRow) : [];
  } catch {
    if (degradedSources && !degradedSources.includes(name)) {
      degradedSources.push(name);
    }
    return [];
  }
}

export async function runInCapacityTransaction<T>(
  db: Database,
  fn: (transaction?: unknown) => Promise<T>,
  options: { requireTransaction?: boolean } = {},
): Promise<T> {
  const sequelize = db.sequelize as
    | { transaction?: <R>(cb: (tx: unknown) => Promise<R>) => Promise<R> }
    | undefined;
  if (sequelize && typeof sequelize.transaction === 'function') {
    return sequelize.transaction(async (tx) => fn(tx));
  }
  if (options.requireTransaction) {
    throw new CapacityBaselineError(
      'TRANSACTION_UNAVAILABLE',
      503,
      '数据库事务不可用，系统按失败关闭策略拒绝执行写操作',
    );
  }
  return fn(undefined);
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
