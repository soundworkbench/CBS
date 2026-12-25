import { DEFAULT_ALLOWLIST_TABLE } from './constants';
import type { NocoBaseDatabase, NocoBaseLogger } from '@nocobase/server';
import {
  countAllowlistEntries,
  evaluateAllowlist,
  type AllowlistEvaluation,
  type VerifiedIdTokenUser,
} from './oidc';

export type DynamicAllowlistIdentifierType =
  | 'email'
  | 'feishu_open_id'
  | 'employee_no'
  | 'department';

export type DynamicAllowlistStatus = 'active' | 'disabled';

export interface DynamicAllowlistEntry {
  identifierType: DynamicAllowlistIdentifierType;
  identifierValue: string;
  defaultRole: string | null;
  invalidDefaultRole?: true;
  status: DynamicAllowlistStatus;
}

export interface DynamicAllowlistLoadResult {
  available: boolean;
  entries: DynamicAllowlistEntry[];
}

export class DynamicAllowlistReadError extends Error {
  public readonly status = 503;
  public readonly code = 'OIDC_ALLOWLIST_UNAVAILABLE';
  public readonly cause?: unknown;

  constructor(message = '动态白名单数据表读取异常，已按安全策略拒绝登录，请稍后重试', cause?: unknown) {
    super(message);
    this.name = 'DynamicAllowlistReadError';
    this.cause = cause;
  }
}

export interface CombinedAllowlistEvaluation extends AllowlistEvaluation {
  matchedSource?: 'env' | 'dynamic';
  defaultRole?: string;
}

const VALID_IDENTIFIER_TYPES = new Set<string>([
  'email',
  'feishu_open_id',
  'employee_no',
  'department',
]);

function normalizeDynamicRole(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  switch (lower) {
    case 'pmo':
      return 'rd_pmo';
    case 'rd_builder':
    case 'rd_pmo':
    case 'plm_admin':
    case 'doc_control':
    case 'rd_member':
    case 'rd_viewer':
    case 'design_system_viewer':
    case 'ontology_reader':
    case 'qms_viewer':
    case 'crm_global_viewer':
      return lower;
    default:
      return null;
  }
}

function normalizeDynamicEntry(raw: unknown): DynamicAllowlistEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const plain =
    typeof (raw as { toJSON?: unknown }).toJSON === 'function'
      ? ((raw as { toJSON: () => Record<string, unknown> }).toJSON() ?? {})
      : (raw as Record<string, unknown>);

  const rawType = String(plain.identifier_type ?? plain.identifierType ?? '')
    .trim()
    .toLowerCase();
  if (!VALID_IDENTIFIER_TYPES.has(rawType)) return null;

  const rawVal = String(plain.identifier_value ?? plain.identifierValue ?? '').trim();
  if (!rawVal || rawVal.includes('*')) return null;

  const rawStatus = String(plain.status ?? 'active')
    .trim()
    .toLowerCase();
  if (rawStatus !== 'active' && rawStatus !== 'disabled') return null;

  let normalizedValue = rawVal;
  if (rawType === 'email') {
    const lower = rawVal.toLowerCase();
    const atIndex = lower.indexOf('@');
    if (atIndex <= 0 || lower.indexOf('@', atIndex + 1) !== -1) return null;
    const domain = lower.slice(atIndex + 1);
    if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null;
    normalizedValue = lower;
  } else if (rawType === 'employee_no') {
    normalizedValue = rawVal.toUpperCase();
  } else if (rawType === 'department') {
    normalizedValue = rawVal.replace(/\s+/g, ' ');
  }

  const rawRole = plain.default_role ?? plain.defaultRole;
  const defaultRole = normalizeDynamicRole(rawRole);
  return {
    identifierType: rawType as DynamicAllowlistIdentifierType,
    identifierValue: normalizedValue,
    defaultRole,
    ...(rawRole != null && defaultRole === null ? { invalidDefaultRole: true } : {}),
    status: rawStatus as DynamicAllowlistStatus,
  };
}

export function postgresErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const error = err as { code?: string; original?: { code?: string }; parent?: { code?: string } };
  return error.code ?? error.original?.code ?? error.parent?.code;
}

export function isMissingAllowlistTableError(err: unknown): boolean {
  return postgresErrorCode(err) === '42P01';
}

/** Fall back to the static list only on PostgreSQL's undefined-table error. */
export async function loadDynamicAllowlistEntries(
  db: NocoBaseDatabase | undefined,
  logger?: NocoBaseLogger,
  table = DEFAULT_ALLOWLIST_TABLE,
): Promise<DynamicAllowlistLoadResult> {
  if (table.length > 63 || !/^[a-zA-Z_]/.test(table) || /[^a-zA-Z0-9_]/.test(table)) {
    throw new DynamicAllowlistReadError('Invalid OIDC allowlist table; sign-in is disabled');
  }
  if (!db) throw new DynamicAllowlistReadError();

  const parseRows = (rows: unknown): DynamicAllowlistEntry[] => {
    if (!Array.isArray(rows)) throw new Error('Invalid allowlist result');
    const entries: DynamicAllowlistEntry[] = [];
    for (const row of rows) {
      const normalized = normalizeDynamicEntry(row);
      if (normalized) entries.push(normalized);
    }
    return entries;
  };

  try {
    const repo =
      typeof db.getRepository === 'function' ? db.getRepository(table) : undefined;
    if (repo && typeof repo.find === 'function') {
      const rows = await repo.find({});
      return { available: true, entries: parseRows(rows) };
    }

    const col =
      typeof db.getCollection === 'function' ? db.getCollection(table) : undefined;
    const model = col?.model;
    if (model && typeof model.findAll === 'function') {
      const rows = await model.findAll();
      return { available: true, entries: parseRows(rows) };
    }

    const sequelize = db.sequelize;
    if (sequelize && typeof sequelize.query === 'function') {
      const res = await sequelize.query(
        `SELECT identifier_type, identifier_value, default_role, status FROM "${table}"`,
        { type: 'SELECT' },
      );
      return { available: true, entries: parseRows(res) };
    }
  } catch (err) {
    if (isMissingAllowlistTableError(err)) {
      return { available: false, entries: [] };
    }
    logger?.error?.(
      '[workbench-oidc] Allowlist query failed; sign-in blocked'
    );
    throw new DynamicAllowlistReadError(undefined, err);
  }

  throw new DynamicAllowlistReadError();
}

function collectUserDepartments(user: VerifiedIdTokenUser): Set<string> {
  const depts = new Set<string>();
  const addDept = (raw: string | null | undefined) => {
    if (typeof raw !== 'string') return;
    const normalized = raw.trim().replace(/\s+/g, ' ');
    if (normalized) depts.add(normalized.toLowerCase());
  };
  addDept(user.department);
  if (Array.isArray(user.departments)) {
    for (const d of user.departments) addDept(d);
  }
  return depts;
}

function entryMatchesUser(
  entry: DynamicAllowlistEntry,
  user: VerifiedIdTokenUser,
  options: { requireVerifiedEmail: boolean },
): boolean {
  const feishuIds = new Set<string>();
  if (user.unionId?.trim()) feishuIds.add(user.unionId.trim());
  if (user.sub?.trim()) feishuIds.add(user.sub.trim());
  if (user.openId?.trim()) feishuIds.add(user.openId.trim());

  switch (entry.identifierType) {
    case 'feishu_open_id':
      return feishuIds.has(entry.identifierValue);
    case 'email': {
      if (!user.email) return false;
      if (options.requireVerifiedEmail && user.emailVerified !== true) return false;
      return user.email.trim().toLowerCase() === entry.identifierValue;
    }
    case 'employee_no': {
      const emp = user.employeeNo?.trim().toUpperCase() || '';
      return Boolean(emp && emp === entry.identifierValue);
    }
    case 'department': {
      const userDepts = collectUserDepartments(user);
      return userDepts.has(entry.identifierValue.toLowerCase());
    }
  }
}

export function countActiveDynamicEntries(entries: readonly DynamicAllowlistEntry[]): number {
  let count = 0;
  for (const e of entries) {
    if (e.status === 'active') count += 1;
  }
  return count;
}

/**
 * Evaluates OIDC access combining environment allowlist and dynamic DB allowlist:
 * 1. Explicit `status = 'disabled'` in DB ALWAYS denies login (403 OIDC_ALLOWLIST_DISABLED),
 *    even when the same account is present in `NOCOBASE_OIDC_ALLOWLIST`.
 * 2. Fail-closed when both env allowlist and active DB allowlist are empty (ALLOWLIST_EMPTY).
 * 3. An unsafe role on any matching active rule blocks both dynamic and static access.
 */
export function evaluateCombinedAllowlist(
  user: VerifiedIdTokenUser,
  envAllowlistRaw: string,
  dynamicEntries: readonly DynamicAllowlistEntry[],
): CombinedAllowlistEvaluation {
  // 1. Explicit disabled entries ALWAYS win (deny takes precedence over env & active rules)
  for (const entry of dynamicEntries) {
    if (entry.status !== 'disabled') continue;
    if (entryMatchesUser(entry, user, { requireVerifiedEmail: false })) {
      return {
        allowed: false,
        matchedSource: 'dynamic',
        code: 'OIDC_ALLOWLIST_DISABLED',
        reason: '该账号或所属部门已被管理员停用访问权限，无法登录工作台。',
      };
    }
  }

  const activeDynamic = dynamicEntries.filter((e) => e.status === 'active');
  const envCount = countAllowlistEntries(envAllowlistRaw);

  // 2. Fail-closed if neither env nor active dynamic allowlist has any entry
  if (envCount === 0 && activeDynamic.length === 0) {
    return {
      allowed: false,
      code: 'ALLOWLIST_EMPTY',
      reason: 'NOCOBASE_OIDC_ALLOWLIST 与动态试用白名单均未配置，系统已默认拒绝访问。',
    };
  }

  // 3. Check active dynamic allowlist (prefer exact identity match over department match)
  const sortedActive = [...activeDynamic].sort((a, b) => {
    const rank = (t: DynamicAllowlistIdentifierType) =>
      t === 'feishu_open_id' ? 0 : t === 'email' ? 1 : t === 'employee_no' ? 2 : 3;
    return rank(a.identifierType) - rank(b.identifierType);
  });

  let match: CombinedAllowlistEvaluation | undefined;
  for (const entry of sortedActive) {
    if (!entryMatchesUser(entry, user, { requireVerifiedEmail: true })) continue;
    const role = normalizeDynamicRole(entry.defaultRole);
    if (entry.invalidDefaultRole || (entry.defaultRole != null && role === null)) {
      return {
        allowed: false,
        matchedSource: 'dynamic',
        code: 'OIDC_DEFAULT_ROLE_INVALID',
        reason: '白名单默认角色配置无效，请联系管理员处理。',
      };
    }
    match ??= {
      allowed: true,
      matchedSource: 'dynamic',
      matchedBy: entry.identifierType === 'email' ? 'verified_email' : 'union_id',
      defaultRole: role ?? undefined,
    };
  }
  if (match) return match;

  // 4. Union fallback to existing environment variable allowlist
  if (envCount > 0) {
    const envResult = evaluateAllowlist(user, envAllowlistRaw);
    if (envResult.allowed) {
      return {
        ...envResult,
        matchedSource: 'env',
      };
    }
    return envResult;
  }

  if (user.email && !user.emailVerified) {
    return {
      allowed: false,
      code: 'EMAIL_UNVERIFIED',
      reason: '当前账号邮箱尚未通过验证且未命中飞书账号白名单，暂无法登录。',
    };
  }

  return {
    allowed: false,
    code: 'NOT_ALLOWLISTED',
    reason: '当前账号暂未开通访问权限，请联系管理员加入试用白名单。',
  };
}
