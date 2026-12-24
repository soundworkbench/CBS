import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { personalOwnerIdentity } from '../pre-research/auth';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import { resolveTrustedAccessActor } from '../access-control/auth-resolver';
import { getBearerToken, getQueryString } from '../auth-helpers';
import { isPostgresDb } from '../sap-plm-service';
import {
  findMcpKeyByKeyId,
  parseMcpBearerToken,
  queryLiveUserRolesFromPgOrDb,
  resolveSafeUserDisplayName,
  touchMcpKeyUsage,
  verifyMcpSecretHash,
} from './key-service';
import {
  MCP_ADMIN_GOVERNANCE_ROLES,
  MCP_PRODUCT_WRITE_ALLOWED_ROLES,
  IPD_AGENT_ROLE,
  MCP_READ_ALLOWED_ROLES,
  MCP_WRITE_ALLOWED_ROLES,
  McpServiceError,
  type McpAuthenticatedContext,
  type McpSessionActor,
} from './types';

const FORBIDDEN_QUERY_TOKEN_KEYS = [
  'token',
  'api_key',
  'apikey',
  'access_token',
  'key',
  'secret',
  'bearer',
] as const;

function extractPgRows(result: unknown): Array<Record<string, any>> {
  if (!result) return [];
  if (Array.isArray(result)) {
    const first = result[0];
    if (Array.isArray(first)) return first as Array<Record<string, any>>;
    if (first && typeof first === 'object' && 'rows' in (first as Record<string, unknown>)) {
      const r = (first as { rows?: unknown }).rows;
      return Array.isArray(r) ? (r as Array<Record<string, any>>) : [];
    }
    return result as Array<Record<string, any>>;
  }
  if (typeof result === 'object' && 'rows' in (result as Record<string, unknown>)) {
    const r = (result as { rows?: unknown }).rows;
    return Array.isArray(r) ? (r as Array<Record<string, any>>) : [];
  }
  return [];
}

function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, any> }).toJSON();
  }
  return row as Record<string, any>;
}

export function isUserRecordDisabled(row: Record<string, any>): boolean {
  const status = String(row.status ?? '').trim().toLowerCase();
  if (status === 'disabled' || status === 'inactive' || status === 'suspended') return true;
  if (row.disabled === true || row.is_disabled === true || row.active === false || row.is_active === false) {
    return true;
  }
  return false;
}

/**
 * Verifies user existence & active status when the host `users` table/collection is available.
 * If a user record is found and disabled, or if `users` exists and the user is missing, fails closed.
 */
export async function assertUserActiveIfUsersTableAvailable(
  db: Database,
  userId: string,
): Promise<void> {
  const numericId = /^\d+$/.test(userId) ? Number(userId) : null;

  if (isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function' && numericId !== null) {
    try {
      const tableCheck = await db.sequelize.query(
        `SELECT 1 FROM information_schema.tables
         WHERE table_schema = current_schema() AND table_name = 'users'
         LIMIT 1`,
      );
      if (extractPgRows(tableCheck).length > 0) {
        const userRes = await db.sequelize.query(
          `SELECT * FROM "users" WHERE "id" = $1 LIMIT 1`,
          { bind: [numericId] },
        );
        const rows = extractPgRows(userRes);
        if (rows.length === 0) {
          throw new McpServiceError(
            'USER_NOT_FOUND',
            401,
            '该 MCP 密钥关联的用户账号不存在或已被删除',
          );
        }
        if (isUserRecordDisabled(rows[0])) {
          throw new McpServiceError(
            'USER_DISABLED',
            403,
            '该 MCP 密钥关联的用户账号已停用，拒绝访问',
          );
        }
        return;
      }
    } catch (err) {
      if (err instanceof McpServiceError) throw err;
      // Fall through to collection/repo check
    }
  }

  const usersCol = db.getCollection?.('users');
  if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
    const rec = await usersCol.model.findOne({ where: { id: numericId ?? userId } });
    if (!rec) {
      throw new McpServiceError(
        'USER_NOT_FOUND',
        401,
        '该 MCP 密钥关联的用户账号不存在或已被删除',
      );
    }
    if (isUserRecordDisabled(toPlainRow(rec))) {
      throw new McpServiceError(
        'USER_DISABLED',
        403,
        '该 MCP 密钥关联的用户账号已停用，拒绝访问',
      );
    }
  }
}

export function hasMcpReadRole(roles: readonly string[]): boolean {
  return roles.some(role => MCP_READ_ALLOWED_ROLES.has(role.trim()) || role === IPD_AGENT_ROLE || role === 'rd_line_owner');
}

export function computeMcpCapabilitiesFromRoles(
  roles: readonly string[],
  verifiedFromDb: boolean,
): {
  canRead: boolean;
  canWrite: boolean;
  canWriteProduct: boolean;
  canViewFinancials: boolean;
  canManageTeam: boolean;
} {
  if (!verifiedFromDb || roles.length === 0) {
    return {
      canRead: false,
      canWrite: false,
      canWriteProduct: false,
      canViewFinancials: false,
      canManageTeam: false,
    };
  }
  const normalized = roles.map((r) => String(r ?? '').trim()).filter(Boolean);
  return {
    canRead: hasMcpReadRole(normalized),
    canWrite: normalized.some((r) => MCP_WRITE_ALLOWED_ROLES.has(r)),
    canWriteProduct: normalized.some((r) => MCP_PRODUCT_WRITE_ALLOWED_ROLES.has(r)),
    canViewFinancials: hasFinancialViewRole(normalized),
    canManageTeam: normalized.some((r) =>
      (MCP_ADMIN_GOVERNANCE_ROLES as readonly string[]).includes(r),
    ),
  };
}

/**
 * STRICT FAIL-CLOSED BEARER GUARD for `plmWorkbench:mcp`.
 * - Rejects any URL query token parameters (401).
 * - Completely ignores Cookie, `ctx.state.currentUser`, and `X-Role` headers.
 * - Verifies `Authorization: Bearer swb_mcp_<keyId>.<secret>` with `timingSafeEqual`.
 * - Enforces non-revoked, non-expired lifecycle & live DB user/role inheritance on EVERY request.
 */
export async function authenticateMcpBearerRequest(
  ctx: ActionContext,
  db: Database,
  nowMs = Date.now(),
): Promise<McpAuthenticatedContext> {
  // 1. Strictly reject any URL query token attempt
  for (const paramKey of FORBIDDEN_QUERY_TOKEN_KEYS) {
    const val = getQueryString(ctx, paramKey);
    if (val !== undefined && val !== '') {
      throw new McpServiceError(
        'QUERY_TOKEN_FORBIDDEN',
        401,
        '禁止通过 URL Query 传递 MCP 密钥，请使用 Authorization: Bearer 请求头',
      );
    }
  }

  // 2. Parse Bearer header ONLY (never trust Cookie, session, or X-Role)
  const rawBearer = getBearerToken(ctx);
  const parsedToken = parseMcpBearerToken(rawBearer);
  if (!parsedToken) {
    throw new McpServiceError(
      'UNAUTHORIZED_BEARER',
      401,
      '缺少或格式错误的 Authorization Bearer MCP 密钥',
    );
  }

  // 3. Lookup key metadata & verify hash in constant time
  const keyRow = await findMcpKeyByKeyId(db, parsedToken.keyId);
  if (!keyRow || !verifyMcpSecretHash(parsedToken.secret, keyRow.secretHash)) {
    throw new McpServiceError(
      'INVALID_API_KEY',
      401,
      'MCP 密钥无效或凭证校验失败',
    );
  }

  // 4. Verify lifecycle: revoked_at IS NULL && expires_at > NOW()
  if (keyRow.revokedAt !== null) {
    throw new McpServiceError(
      'KEY_REVOKED',
      401,
      '该 MCP 密钥已被吊销，请重新签发个人密钥',
    );
  }
  const expiresMs = Date.parse(keyRow.expiresAt);
  if (Number.isNaN(expiresMs) || expiresMs <= nowMs) {
    throw new McpServiceError(
      'KEY_EXPIRED',
      401,
      '该 MCP 密钥已过期，请前往「设置 → MCP 接入」重新签发',
    );
  }

  // 5. Verify live user status & load live canonical DB roles (never cached on key row!)
  await assertUserActiveIfUsersTableAvailable(db, keyRow.userId);
  const roleResult = await queryLiveUserRolesFromPgOrDb(db, keyRow.userId);
  if (!roleResult.verifiedFromDb || roleResult.hasOnlyGuestRole || roleResult.roles.length === 0) {
    throw new McpServiceError(
      'FORBIDDEN_NO_ROLES',
      403,
      '当前密钥所属账号在数据库中无有效工作台角色，已按 fail-closed 策略拒绝访问',
    );
  }

  const caps = computeMcpCapabilitiesFromRoles(roleResult.roles, roleResult.verifiedFromDb);
  if (!caps.canRead) {
    throw new McpServiceError(
      'FORBIDDEN_READ_ROLE',
      403,
      '当前账号角色无权访问产品工作台 MCP 接口',
      { roles: roleResult.roles },
    );
  }

  // 6. Lightweight usage telemetry update
  try {
    await touchMcpKeyUsage(db, keyRow.keyId, nowMs);
  } catch {
    // Usage counter update failure must never break an already-verified request
  }

  const displayName = await resolveSafeUserDisplayName(db, keyRow.userId);
  const numericUserId = /^\d+$/.test(keyRow.userId) ? Number(keyRow.userId) : null;

  return {
    ...await personalOwnerIdentity(db, keyRow.userId),
    keyId: keyRow.keyId,
    keyPrefix: keyRow.keyPrefix,
    keyName: keyRow.name,
    userId: keyRow.userId,
    numericUserId,
    displayName,
    roles: roleResult.roles,
    canRead: caps.canRead,
    canWrite: caps.canWrite,
    canWriteProduct: caps.canWriteProduct,
    canViewFinancials: caps.canViewFinancials,
    canManageTeam: caps.canManageTeam,
  };
}

/**
 * Resolves the browser-authenticated session actor for personal MCP key & audit actions.
 * Uses DB-verified canonical roles (fail-closed on anonymous/guest sessions).
 */
export async function resolveMcpSessionActor(
  ctx: ActionContext,
  db: Database,
): Promise<McpSessionActor> {
  const trusted = await resolveTrustedAccessActor(ctx, db);
  let roles = trusted.effectiveRoles;
  let verified = trusted.rolesVerifiedFromDb;

  if (!verified) {
    const pgFallback = await queryLiveUserRolesFromPgOrDb(db, trusted.userId);
    if (pgFallback.verifiedFromDb) {
      roles = pgFallback.roles;
      verified = true;
    }
  }

  const caps = computeMcpCapabilitiesFromRoles(roles, verified);
  const displayName = await resolveSafeUserDisplayName(db, trusted.userId);

  return {
    userId: trusted.userId,
    numericUserId: trusted.numericUserId,
    displayName,
    roles,
    rolesVerifiedFromDb: verified,
    canManageTeam: caps.canManageTeam,
    canViewFinancials: caps.canViewFinancials,
    canWrite: caps.canWrite,
    canWriteProduct: caps.canWriteProduct,
  };
}

/**
 * Strictly requires DB-verified admin governance role (`root`/`admin`/`rd_admin`/`rd_builder`).
 * Fail-closed 403 for any other role or unverified DB source.
 */
export async function requireMcpAdminActor(
  ctx: ActionContext,
  db: Database,
  actionLabel: string,
): Promise<McpSessionActor> {
  const actor = await resolveMcpSessionActor(ctx, db);
  if (!actor.rolesVerifiedFromDb || !actor.canManageTeam) {
    throw new McpServiceError(
      'FORBIDDEN_MCP_ADMIN',
      403,
      `当前账号角色无权执行「${actionLabel}」（仅限 root / admin / rd_admin / rd_builder）`,
      { requiredRoles: [...MCP_ADMIN_GOVERNANCE_ROLES] },
    );
  }
  return actor;
}
