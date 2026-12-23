import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import {
  PRODUCT_WORKBENCH_FINANCIAL_READ_ROLES,
  PRODUCT_WORKBENCH_FINANCIAL_WRITE_ROLES,
  PRODUCT_WORKBENCH_READ_ROLES,
  PRODUCT_WORKBENCH_WRITE_ROLES,
} from '../../shared/product-workbench/types';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { hydrateNocoBaseAuthIfNeeded } from '../auth-helpers';
import { scanZeroPiiStrict } from '../pii-guard';

const GUEST_IDENTIFIERS = new Set(['anonymous', 'guest']);

export class ProductWorkbenchError extends Error {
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
    this.name = 'ProductWorkbenchError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export interface ProductWorkbenchActor {
  userId: string;
  roles: string[];
  rolesVerifiedFromDb: boolean;
  canViewBusinessFinancials: boolean;
  roleLabel: string;
}

export function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, any> }).toJSON();
  }
  return row as Record<string, any>;
}

export function toIso(value: unknown): string {
  if (!value) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

export function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function toNullableInt(value: unknown): number | null {
  const num = toNullableNumber(value);
  return num !== null && Number.isSafeInteger(num) ? num : null;
}

export function toNullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str.length > 0 ? str : null;
}

export function isUniqueConstraintError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: string; parent?: { code?: string }; original?: { code?: string } };
  return (
    err.name === 'SequelizeUniqueConstraintError' ||
    err.code === '23505' ||
    err.parent?.code === '23505' ||
    err.original?.code === '23505'
  );
}

export function assertNoPii(value: unknown, fieldLabel: string): void {
  if (scanZeroPiiStrict(value).length > 0) {
    throw new ProductWorkbenchError(
      'ZERO_PII_VIOLATION',
      400,
      `「${fieldLabel}」触发零 PII 护栏：禁止录入个人姓名、手机号、证件号或个人邮箱`,
    );
  }
}

export function requireModel(db: Database, collectionName: string): any {
  const col = db.getCollection(collectionName);
  if (!col?.model) {
    throw new ProductWorkbenchError(
      'COLLECTION_NOT_INITIALIZED',
      503,
      `数据表 ${collectionName} 尚未初始化`,
    );
  }
  return col.model;
}

export async function runInTx<T>(db: Database, fn: (tx: unknown) => Promise<T>): Promise<T> {
  if (db.sequelize && typeof db.sequelize.transaction === 'function') {
    return db.sequelize.transaction(async (tx: unknown) => fn(tx));
  }
  return fn(undefined);
}

export function txOpts(tx: unknown): Record<string, unknown> {
  return tx ? { transaction: tx } : {};
}

export function assertCasUpdated(
  updateRes: unknown,
  entityLabel: string,
  expectedLockVersion: number,
): void {
  const affected = Array.isArray(updateRes) ? Number(updateRes[0] ?? 0) : Number(updateRes ?? 0);
  if (affected !== 1) {
    throw new ProductWorkbenchError(
      'OPTIMISTIC_LOCK_CONFLICT',
      409,
      `${entityLabel} 已被并发修改（预期版本 ${expectedLockVersion}），请刷新后重试`,
      { expectedLockVersion },
    );
  }
}

export function extractSqlRows(raw: unknown): Record<string, any>[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > 0 && Array.isArray(raw[0])) {
    return raw[0] as Record<string, any>[];
  }
  return raw as Record<string, any>[];
}

function hasAnyRole(actorRoles: readonly string[], allowedRoles: readonly string[]): boolean {
  const allowedLower = new Set(allowedRoles.map((r) => r.toLowerCase()));
  return actorRoles.some((r) => allowedLower.has(r.trim().toLowerCase()));
}

/**
 * Strictly resolves authenticated non-guest actor using DB-verified roles ONLY.
 * NEVER trusts client `X-Role` headers or session `currentUser.roles`.
 */
export async function resolveProductWorkbenchActor(
  ctx: ActionContext,
  fallbackDb: Database,
): Promise<ProductWorkbenchActor> {
  await hydrateNocoBaseAuthIfNeeded(ctx);
  const user = ctx.state?.currentUser as Record<string, unknown> | undefined;
  if (!user || typeof user !== 'object') {
    throw new ProductWorkbenchError('UNAUTHENTICATED', 401, '请先登录研发工作台有效内部账号');
  }
  const rawId = user.id !== undefined && user.id !== null ? String(user.id).trim() : '';
  const rawUsername = String(user.username ?? '').trim().toLowerCase();
  if (
    !rawId ||
    GUEST_IDENTIFIERS.has(rawId.toLowerCase()) ||
    GUEST_IDENTIFIERS.has(rawUsername) ||
    user.isGuest === true
  ) {
    throw new ProductWorkbenchError('UNAUTHENTICATED', 401, '匿名或访客会话无权访问产品工作台服务');
  }

  const lookupDb = (ctx.db as Database | undefined) ?? fallbackDb;
  const { roles: dbRoles, verifiedFromDb, hasOnlyGuestRole } = await queryCanonicalDbRoles(
    lookupDb,
    rawId,
  );
  if (hasOnlyGuestRole) {
    throw new ProductWorkbenchError('UNAUTHENTICATED', 401, '访客账号无权访问产品工作台内部服务');
  }
  const effectiveRoles = verifiedFromDb ? dbRoles : [];
  const canViewBusinessFinancials =
    verifiedFromDb === true && hasFinancialViewRole(effectiveRoles);

  return {
    userId: rawId,
    roles: effectiveRoles,
    rolesVerifiedFromDb: verifiedFromDb,
    canViewBusinessFinancials,
    roleLabel: effectiveRoles[0] ?? '未分配角色',
  };
}

export function assertProductReadAccess(
  actor: ProductWorkbenchActor,
  actionLabel: string,
): void {
  if (!actor.rolesVerifiedFromDb || !hasAnyRole(actor.roles, PRODUCT_WORKBENCH_READ_ROLES)) {
    throw new ProductWorkbenchError(
      'FORBIDDEN',
      403,
      `当前账号角色无权执行「${actionLabel}」`,
      { requiredRoles: [...PRODUCT_WORKBENCH_READ_ROLES] },
    );
  }
}

export function assertProductWriteAccess(
  actor: ProductWorkbenchActor,
  actionLabel: string,
): void {
  if (!actor.rolesVerifiedFromDb || !hasAnyRole(actor.roles, PRODUCT_WORKBENCH_WRITE_ROLES)) {
    throw new ProductWorkbenchError(
      'FORBIDDEN',
      403,
      `当前账号角色无权执行「${actionLabel}」`,
      { requiredRoles: [...PRODUCT_WORKBENCH_WRITE_ROLES] },
    );
  }
}

export function assertFinancialReadAccess(
  actor: ProductWorkbenchActor,
  actionLabel: string,
): void {
  if (
    !actor.rolesVerifiedFromDb ||
    !actor.canViewBusinessFinancials ||
    !hasAnyRole(actor.roles, PRODUCT_WORKBENCH_FINANCIAL_READ_ROLES)
  ) {
    throw new ProductWorkbenchError(
      'FORBIDDEN_FINANCIAL_ACCESS',
      403,
      `当前账号无经营与财务数据访问权限，已按 fail-closed 护栏拒绝「${actionLabel}」`,
      { requiredRoles: [...PRODUCT_WORKBENCH_FINANCIAL_READ_ROLES] },
    );
  }
}

export function assertFinancialWriteAccess(
  actor: ProductWorkbenchActor,
  actionLabel: string,
): void {
  if (
    !actor.rolesVerifiedFromDb ||
    !actor.canViewBusinessFinancials ||
    !hasAnyRole(actor.roles, PRODUCT_WORKBENCH_FINANCIAL_WRITE_ROLES)
  ) {
    throw new ProductWorkbenchError(
      'FORBIDDEN_FINANCIAL_ACCESS',
      403,
      `当前账号无经营与财务数据写入权限，已按 fail-closed 护栏拒绝「${actionLabel}」`,
      { requiredRoles: [...PRODUCT_WORKBENCH_FINANCIAL_WRITE_ROLES] },
    );
  }
}
