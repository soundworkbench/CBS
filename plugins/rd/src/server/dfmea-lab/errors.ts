import type { Database } from '@nocobase/database';
import {
  DFMEA_LAB_DELETE_ADMIN_ROLES,
  DFMEA_LAB_READ_ROLES,
  DFMEA_LAB_WRITE_ROLES,
  type DfmeaControlledOwnerRole,
  type DfmeaProjectOption,
} from '../../shared/dfmea-lab/index';

export class DfmeaLabError extends Error {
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
    this.name = 'DfmeaLabError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface DfmeaLabActor {
  userId: string | null;
  numericUserId: number | null;
  /** Strictly derived from canonical DB role labels (never OIDC nickname/username) */
  name: DfmeaControlledOwnerRole;
  roles: string[];
}

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

const ROLE_DISPLAY_PRIORITY: ReadonlyArray<readonly [string, DfmeaControlledOwnerRole]> = [
  ['root', '系统管理员'],
  ['admin', '系统管理员'],
  ['rd_builder', '研发构建工程师'],
  ['plm_admin', 'PLM管理员'],
  ['rd_admin', '研发管理员'],
  ['pdt_manager', 'PDT经理'],
  ['rd_manager', '研发经理'],
  ['pmo', 'PMO专员'],
  ['rd_pmo', 'PMO专员'],
  ['rd_pm', '项目经理'],
  ['plm_engineer', 'PLM工程师'],
  ['test_lead', '测试负责人'],
  ['qa_engineer', '质量工程师'],
  ['lab_engineer', '实验室工程师'],
  ['test_engineer', '测试工程师'],
  ['rd_engineer', '研发工程师'],
  ['rd_member', '研发工程师'],
  ['rd_viewer', '只读评审角色'],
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

/**
 * Parses and validates positive safe BIGINT IDs (1 .. Number.MAX_SAFE_INTEGER).
 * Rejects overflows above MAX_SAFE_INTEGER so JS Number never silently corrupts DB IDs.
 */
export function parseSafeBigIntId(
  raw: unknown,
  fieldName = 'id',
): number {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw <= 0 || !Number.isSafeInteger(raw)) {
      throw new DfmeaLabError(
        'INVALID_BIGINT_ID',
        400,
        `${fieldName} 必须为安全范围内的正整数 (<= ${Number.MAX_SAFE_INTEGER})`,
        { fieldName, raw },
      );
    }
    return raw;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      throw new DfmeaLabError('INVALID_BIGINT_ID', 400, `${fieldName} 必须为正整数`, {
        fieldName,
      });
    }
    const big = BigInt(trimmed);
    if (big <= 0n || big > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new DfmeaLabError(
        'INVALID_BIGINT_ID',
        400,
        `${fieldName} 超出安全整数范围 (<= ${Number.MAX_SAFE_INTEGER})`,
        { fieldName, raw: trimmed },
      );
    }
    return Number(big);
  }
  throw new DfmeaLabError('INVALID_BIGINT_ID', 400, `${fieldName} 无效`, { fieldName });
}

export function parseNumericUserId(userId: string | null | undefined): number | null {
  if (!userId) return null;
  const trimmed = String(userId).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const big = BigInt(trimmed);
  if (big <= 0n || big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(big);
}

/**
 * Runtime Zero-PII role-title derivation:
 * NEVER uses OIDC nickname, username, or email. Always maps strictly from canonical DB roles.
 */
export function deriveCanonicalRoleLabel(
  roles: readonly string[],
  fallback: DfmeaControlledOwnerRole = '研发工程师',
): DfmeaControlledOwnerRole {
  const lowerRoles = new Set(roles.map((r) => r.trim().toLowerCase()));
  for (const [roleKey, label] of ROLE_DISPLAY_PRIORITY) {
    if (lowerRoles.has(roleKey)) return label;
  }
  return fallback;
}

function getNonGuestRoles(actor: DfmeaLabActor | null | undefined): string[] {
  const userId = actor?.userId ? String(actor.userId).trim() : '';
  const lowerId = userId.toLowerCase();
  const roles = normalizeRoleList(actor?.roles);
  const nonGuestRoles = roles.filter((r) => !GUEST_IDENTIFIERS.has(r.toLowerCase()));
  const onlyGuest = roles.length > 0 && nonGuestRoles.length === 0;

  if (!userId || GUEST_IDENTIFIERS.has(lowerId) || onlyGuest) {
    throw new DfmeaLabError(
      'UNAUTHORIZED',
      401,
      '请先登录研发工作台有效账号后再访问 DFMEA 与型式试验指标库',
    );
  }
  if (nonGuestRoles.length === 0) {
    throw new DfmeaLabError(
      'FORBIDDEN',
      403,
      '当前账号未分配有效的研发工作台业务角色，拒绝访问',
    );
  }
  return nonGuestRoles;
}

export function assertDfmeaReadAuthorized(
  actor: DfmeaLabActor | null | undefined,
): asserts actor is DfmeaLabActor & { userId: string } {
  const nonGuestRoles = getNonGuestRoles(actor);
  const allowed = new Set(DFMEA_LAB_READ_ROLES.map((r) => r.toLowerCase()));
  if (!nonGuestRoles.some((r) => allowed.has(r.toLowerCase()))) {
    throw new DfmeaLabError(
      'FORBIDDEN',
      403,
      '当前账号缺少访问 DFMEA 与型式试验指标库的授权研发/评审角色',
      { requiredRoles: [...DFMEA_LAB_READ_ROLES] },
    );
  }
}

export function assertDfmeaWriteAuthorized(
  actor: DfmeaLabActor | null | undefined,
  actionLabel: string,
): void {
  const nonGuestRoles = getNonGuestRoles(actor);
  const allowed = new Set(DFMEA_LAB_WRITE_ROLES.map((r) => r.toLowerCase()));
  if (!nonGuestRoles.some((role) => allowed.has(role.toLowerCase()))) {
    throw new DfmeaLabError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」的研发写权限`,
      { requiredRoles: [...DFMEA_LAB_WRITE_ROLES] },
    );
  }
}

export function assertDfmeaDeleteAuthorized(
  actor: DfmeaLabActor | null | undefined,
  actionLabel: string,
): void {
  const nonGuestRoles = getNonGuestRoles(actor);
  const allowed = new Set(DFMEA_LAB_DELETE_ADMIN_ROLES.map((r) => r.toLowerCase()));
  if (!nonGuestRoles.some((role) => allowed.has(role.toLowerCase()))) {
    throw new DfmeaLabError(
      'FORBIDDEN',
      403,
      `当前账号缺少执行「${actionLabel}」的管理员权限（仅限 rd_builder / admin）`,
      { requiredRoles: [...DFMEA_LAB_DELETE_ADMIN_ROLES] },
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
    throw new DfmeaLabError(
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
  return { transaction, lock: tx.LOCK?.UPDATE ?? 'UPDATE' };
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
    throw new DfmeaLabError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被其他工程师并发修改，请刷新后重试`,
      { entityLabel, expectedLockVersion, affectedCount: affected },
    );
  }
}

export function nextSeqNumber(existingCodes: readonly string[], regex: RegExp): number {
  let max = 0;
  for (const code of existingCodes) {
    const m = regex.exec(code);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > max) max = n;
    }
  }
  return max + 1;
}

/**
 * Verifies a real `rd_projects` row exists (matching numeric `id` or `work_item_id`)
 * and returns its canonical WBS project identifier. Throws 404 if not found.
 */
export async function resolveAndVerifyProject(
  db: Database,
  projectRef: number | string,
  txOpts: Record<string, unknown> = {},
): Promise<DfmeaProjectOption> {
  const col = db.getCollection('rd_projects');
  if (!col?.model) {
    throw new DfmeaLabError(
      'PROJECTS_COLLECTION_MISSING',
      500,
      'rd_projects 研发项目表尚未注册，无法核验项目引用',
    );
  }

  let found: unknown = null;
  if (typeof projectRef === 'number') {
    const safeId = parseSafeBigIntId(projectRef, 'project_id');
    found = await col.model.findOne({ where: { id: safeId }, ...txOpts });
    if (!found) {
      found = await col.model.findOne({ where: { work_item_id: String(safeId) }, ...txOpts });
    }
  } else {
    const trimmed = String(projectRef ?? '').trim();
    if (!trimmed) {
      throw new DfmeaLabError('PROJECT_REQUIRED', 400, '必须指定有效的研发项目标识');
    }
    found = await col.model.findOne({ where: { work_item_id: trimmed }, ...txOpts });
    if (!found && /^\d+$/.test(trimmed)) {
      const safeId = parseSafeBigIntId(trimmed, 'project_id');
      found = await col.model.findOne({ where: { id: safeId }, ...txOpts });
    }
  }

  if (!found) {
    throw new DfmeaLabError(
      'PROJECT_NOT_FOUND',
      404,
      `关联研发项目不存在（${String(projectRef)}），请选择真实的 IPD 研发项目`,
      { project_id: projectRef },
    );
  }

  const plain = toPlain(found);
  const id = parseSafeBigIntId(plain.id, 'rd_projects.id');
  const workItemId = String(plain.work_item_id ?? '').trim() || String(id);
  return {
    id,
    work_item_id: workItemId,
    name: String(plain.name ?? workItemId),
  };
}

/**
 * Verifies an optional `vault_file_id` exists in `rd_plm_files`. Throws 404 if missing.
 */
export async function assertVaultFileExists(
  db: Database,
  vaultFileId: number | null | undefined,
  txOpts: Record<string, unknown> = {},
): Promise<void> {
  if (vaultFileId === null || vaultFileId === undefined) return;
  const safeId = parseSafeBigIntId(vaultFileId, 'vault_file_id');
  const col = db.getCollection('rd_plm_files');
  if (!col?.model) {
    throw new DfmeaLabError(
      'VAULT_COLLECTION_MISSING',
      500,
      'rd_plm_files 受控电子仓表尚未注册，无法核验附件引用',
    );
  }
  const found = await col.model.findOne({ where: { id: safeId }, ...txOpts });
  if (!found) {
    throw new DfmeaLabError(
      'VAULT_FILE_NOT_FOUND',
      404,
      `关联的受控电子仓文件 #${safeId} 不存在`,
      { vault_file_id: safeId },
    );
  }
}
