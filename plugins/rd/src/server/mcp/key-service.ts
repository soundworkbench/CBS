import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { scanZeroPiiStrict } from '../pii-guard';
import { isPostgresDb } from '../sap-plm-service';
import {
  MCP_MAX_ACTIVE_KEYS_PER_USER,
  McpKeyCreateInputSchema,
  McpKeyRevokeInputSchema,
  McpServiceError,
  type McpActionKind,
  type McpAdminApiKeyRecord,
  type McpAdminKeysListFilter,
  type McpApiKeyInternalRecord,
  type McpApiKeyPublicRecord,
  type McpAuditListFilter,
  type McpAuditLogRecord,
  type McpAuditStatus,
  type McpKeyStatus,
} from './types';

const TOKEN_PATTERN = /^swb_mcp_([a-f0-9]{16})\.([A-Za-z0-9_-]{32,128})$/;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toPlainRow(row: unknown): Record<string, any> {
  if (!row || typeof row !== 'object') return {};
  if (typeof (row as { toJSON?: unknown }).toJSON === 'function') {
    return (row as { toJSON: () => Record<string, any> }).toJSON();
  }
  return row as Record<string, any>;
}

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

function usePgSql(db: Database): boolean {
  return Boolean(isPostgresDb(db) && db.sequelize && typeof db.sequelize.query === 'function');
}

function toIso(value: unknown): string {
  if (!value) return new Date(0).toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toISOString();
}

function toNullableIso(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  return toIso(value);
}

export function parseNumericUserId(rawUserId: string | number): number {
  const s = String(rawUserId ?? '').trim();
  if (!/^\d+$/.test(s)) {
    throw new McpServiceError(
      'INVALID_USER_ID',
      400,
      '用户标识必须为有效的数字 ID',
      { userId: s },
    );
  }
  const num = Number(s);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw new McpServiceError('INVALID_USER_ID', 400, '用户标识超出有效范围');
  }
  return num;
}

export function hashMcpSecret(secret: string): string {
  return `sha256:${createHash('sha256').update(secret, 'utf8').digest('hex')}`;
}

export function verifyMcpSecretHash(secret: string, storedHash: string): boolean {
  if (!secret || !storedHash || !storedHash.startsWith('sha256:')) {
    return false;
  }
  const computed = hashMcpSecret(secret);
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(storedHash, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function parseMcpBearerToken(
  token: string,
): { keyId: string; secret: string } | null {
  const trimmed = String(token ?? '').trim();
  const match = TOKEN_PATTERN.exec(trimmed);
  if (!match) return null;
  return { keyId: match[1], secret: match[2] };
}

export function generateMcpApiKeyMaterial(): {
  keyId: string;
  secret: string;
  token: string;
  keyPrefix: string;
  secretHash: string;
} {
  const keyId = randomBytes(8).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  const token = `swb_mcp_${keyId}.${secret}`;
  const keyPrefix = `swb_mcp_${keyId.slice(0, 4)}••••`;
  const secretHash = hashMcpSecret(secret);
  return { keyId, secret, token, keyPrefix, secretHash };
}

export function deriveKeyStatus(
  record: { revokedAt: string | null; expiresAt: string },
  nowMs = Date.now(),
): McpKeyStatus {
  if (record.revokedAt) return 'revoked';
  const expMs = Date.parse(record.expiresAt);
  if (Number.isNaN(expMs) || expMs <= nowMs) return 'expired';
  return 'active';
}

function mapInternalKeyRow(raw: unknown): McpApiKeyInternalRecord {
  const p = toPlainRow(raw);
  return {
    id: Number(p.id ?? 0),
    keyId: String(p.key_id ?? ''),
    keyPrefix: String(p.key_prefix ?? ''),
    secretHash: String(p.secret_hash ?? ''),
    userId: String(p.user_id ?? ''),
    name: String(p.name ?? ''),
    expiresAt: toIso(p.expires_at),
    revokedAt: toNullableIso(p.revoked_at),
    revokedBy:
      p.revoked_by !== null && p.revoked_by !== undefined ? String(p.revoked_by) : null,
    revokeReason: String(p.revoke_reason ?? ''),
    lastUsedAt: toNullableIso(p.last_used_at),
    callCount: Number(p.call_count ?? 0),
    createdAt: toIso(p.created_at ?? p.createdAt),
  };
}

export function toPublicMcpKeyRecord(
  internal: McpApiKeyInternalRecord,
  nowMs = Date.now(),
): McpApiKeyPublicRecord {
  return {
    id: internal.id,
    keyId: internal.keyId,
    keyPrefix: internal.keyPrefix,
    userId: internal.userId,
    name: internal.name,
    status: deriveKeyStatus(internal, nowMs),
    expiresAt: internal.expiresAt,
    revokedAt: internal.revokedAt,
    revokedBy: internal.revokedBy,
    revokeReason: internal.revokeReason,
    lastUsedAt: internal.lastUsedAt,
    callCount: internal.callCount,
    createdAt: internal.createdAt,
  };
}

function mapAuditLogRow(raw: unknown): McpAuditLogRecord {
  const p = toPlainRow(raw);
  return {
    id: Number(p.id ?? 0),
    keyId: String(p.key_id ?? ''),
    userId: String(p.user_id ?? ''),
    toolName: String(p.tool_name ?? ''),
    actionKind: (String(p.action_kind ?? 'protocol') as McpActionKind),
    targetEntity: String(p.target_entity ?? ''),
    targetId: String(p.target_id ?? ''),
    status: (String(p.status ?? 'ok') as McpAuditStatus),
    deniedReason: String(p.denied_reason ?? ''),
    durationMs: Number(p.duration_ms ?? 0),
    createdAt: toIso(p.created_at ?? p.createdAt),
  };
}

function assertZeroPiiText(value: unknown, label: string): void {
  const violations = scanZeroPiiStrict(value);
  if (violations.length > 0) {
    throw new McpServiceError(
      'ZERO_PII_VIOLATION',
      400,
      `「${label}」触发零 PII 护栏：禁止包含邮箱、手机号或个人标识`,
      { violations },
    );
  }
}

function sanitizeSafeDisplayName(rawName: unknown, userId: string): string {
  const candidate = typeof rawName === 'string' ? rawName.trim() : '';
  if (!candidate) return `用户#${userId}`;
  if (scanZeroPiiStrict(candidate).length > 0) {
    return `用户#${userId}`;
  }
  return candidate.slice(0, 60);
}

export async function resolveSafeUserDisplayName(
  db: Database,
  userId: string,
): Promise<string> {
  const fallback = `用户#${userId}`;
  const numericId = /^\d+$/.test(userId) ? Number(userId) : null;

  if (usePgSql(db) && numericId !== null) {
    try {
      const res = await db.sequelize.query(
        `SELECT "nickname", "username" FROM "users" WHERE "id" = $1 LIMIT 1`,
        { bind: [numericId] },
      );
      const rows = extractPgRows(res);
      if (rows[0]) {
        return sanitizeSafeDisplayName(rows[0].nickname || rows[0].username, userId);
      }
    } catch {
      // Fall through to repo/collection lookup
    }
  }

  try {
    const usersRepo =
      typeof db.getRepository === 'function' ? db.getRepository('users') : null;
    if (usersRepo && typeof usersRepo.findOne === 'function') {
      const rec = await usersRepo.findOne({ filterByTk: numericId ?? userId });
      if (rec) {
        const plain = toPlainRow(rec);
        return sanitizeSafeDisplayName(plain.nickname || plain.username, userId);
      }
    }
    const usersCol = db.getCollection?.('users');
    if (usersCol?.model && typeof usersCol.model.findOne === 'function') {
      const rec = await usersCol.model.findOne({ where: { id: numericId ?? userId } });
      if (rec) {
        const plain = toPlainRow(rec);
        return sanitizeSafeDisplayName(plain.nickname || plain.username, userId);
      }
    }
  } catch {
    // Fallback
  }

  return fallback;
}

export async function queryLiveUserRolesFromPgOrDb(
  db: Database,
  userId: string,
): Promise<{ roles: string[]; verifiedFromDb: boolean; hasOnlyGuestRole: boolean }> {
  const primary = await queryCanonicalDbRoles(db, userId);
  if (primary.verifiedFromDb) {
    return primary;
  }

  // Fallback for raw PG16 / PGlite databases where `rolesUsers` table exists without Sequelize model registration
  if (usePgSql(db) && /^\d+$/.test(userId)) {
    const numericId = Number(userId);
    const guestIds = new Set(['anonymous', 'guest']);
    for (const [table, userCol, roleCol] of [
      ['rolesUsers', 'userId', 'roleName'],
      ['roles_users', 'user_id', 'role_name'],
    ] as const) {
      try {
        const res = await db.sequelize.query(
          `SELECT "${roleCol}" AS role_name FROM "${table}" WHERE "${userCol}" = $1`,
          { bind: [numericId] },
        );
        const rows = extractPgRows(res);
        const allRoles = Array.from(
          new Set(
            rows
              .map((r) => String(r.role_name ?? '').trim())
              .filter(Boolean),
          ),
        );
        const nonGuest = allRoles.filter((r) => !guestIds.has(r.toLowerCase()));
        return {
          roles: nonGuest,
          verifiedFromDb: true,
          hasOnlyGuestRole: allRoles.length > 0 && nonGuest.length === 0,
        };
      } catch {
        // Table variant does not exist; try next
      }
    }
  }

  return primary;
}

function requireMockCollection(db: Database, name: 'rd_mcp_api_keys' | 'rd_mcp_audit_logs'): any {
  const col = db.getCollection?.(name);
  if (!col?.model) {
    throw new McpServiceError(
      'MCP_STORAGE_UNAVAILABLE',
      503,
      `MCP 存储表 ${name} 尚未初始化`,
    );
  }
  return col.model;
}

export async function findMcpKeyByKeyId(
  db: Database,
  keyId: string,
): Promise<McpApiKeyInternalRecord | null> {
  if (usePgSql(db)) {
    const res = await db.sequelize.query(
      `SELECT "id", "key_id", "key_prefix", "secret_hash", "user_id", "name",
              "expires_at", "revoked_at", "revoked_by", "revoke_reason",
              "last_used_at", "call_count", "created_at"
       FROM "rd_mcp_api_keys"
       WHERE "key_id" = $1
       LIMIT 1`,
      { bind: [keyId] },
    );
    const rows = extractPgRows(res);
    return rows[0] ? mapInternalKeyRow(rows[0]) : null;
  }

  const model = requireMockCollection(db, 'rd_mcp_api_keys');
  const row = await model.findOne({ where: { key_id: keyId } });
  return row ? mapInternalKeyRow(row) : null;
}

export async function touchMcpKeyUsage(
  db: Database,
  keyId: string,
  nowMs = Date.now(),
): Promise<void> {
  const nowIso = new Date(nowMs).toISOString();
  if (usePgSql(db)) {
    await db.sequelize.query(
      `UPDATE "rd_mcp_api_keys"
       SET "last_used_at" = $1,
           "call_count" = "call_count" + 1,
           "updatedAt" = $1
       WHERE "key_id" = $2`,
      { bind: [nowIso, keyId] },
    );
    return;
  }

  const model = requireMockCollection(db, 'rd_mcp_api_keys');
  const row = await model.findOne({ where: { key_id: keyId } });
  if (!row) return;
  const plain = toPlainRow(row);
  await model.update(
    {
      last_used_at: new Date(nowMs),
      call_count: Number(plain.call_count ?? 0) + 1,
      updatedAt: new Date(nowMs),
    },
    { where: { key_id: keyId } },
  );
}

export async function listPersonalMcpKeys(
  db: Database,
  userId: string | number,
  nowMs = Date.now(),
): Promise<{ items: McpApiKeyPublicRecord[]; total: number; activeCount: number }> {
  const numericUserId = parseNumericUserId(userId);
  let internals: McpApiKeyInternalRecord[];

  if (usePgSql(db)) {
    const res = await db.sequelize.query(
      `SELECT "id", "key_id", "key_prefix", "secret_hash", "user_id", "name",
              "expires_at", "revoked_at", "revoked_by", "revoke_reason",
              "last_used_at", "call_count", "created_at"
       FROM "rd_mcp_api_keys"
       WHERE "user_id" = $1
       ORDER BY "created_at" DESC, "id" DESC`,
      { bind: [numericUserId] },
    );
    internals = extractPgRows(res).map(mapInternalKeyRow);
  } else {
    const model = requireMockCollection(db, 'rd_mcp_api_keys');
    const rows = await model.findAll({ where: { user_id: numericUserId } });
    internals = rows
      .map(mapInternalKeyRow)
      .sort((a: McpApiKeyInternalRecord, b: McpApiKeyInternalRecord) => b.id - a.id);
  }

  const items = internals.map((r) => toPublicMcpKeyRecord(r, nowMs));
  const activeCount = items.filter((k) => k.status === 'active').length;
  return { items, total: items.length, activeCount };
}

export async function createPersonalMcpKey(
  db: Database,
  userId: string | number,
  rawInput: unknown,
  nowMs = Date.now(),
): Promise<{ token: string; key: McpApiKeyPublicRecord }> {
  const numericUserId = parseNumericUserId(userId);
  const parsed = McpKeyCreateInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const isTtl = issue?.path?.[0] === 'ttlDays';
    throw new McpServiceError(
      isTtl ? 'INVALID_TTL' : 'INVALID_INPUT',
      400,
      issue?.message ?? '创建 MCP 密钥参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const { name, ttlDays } = parsed.data;
  assertZeroPiiText({ name }, '密钥名称');

  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + ttlDays * MS_PER_DAY).toISOString();

  // Enforce max 10 active keys per user
  let activeCount = 0;
  if (usePgSql(db)) {
    const countRes = await db.sequelize.query(
      `SELECT COUNT(*)::int AS cnt
       FROM "rd_mcp_api_keys"
       WHERE "user_id" = $1
         AND "revoked_at" IS NULL
         AND "expires_at" > $2`,
      { bind: [numericUserId, nowIso] },
    );
    activeCount = Number(extractPgRows(countRes)[0]?.cnt ?? 0);
  } else {
    const existing = await listPersonalMcpKeys(db, numericUserId, nowMs);
    activeCount = existing.activeCount;
  }

  if (activeCount >= MCP_MAX_ACTIVE_KEYS_PER_USER) {
    throw new McpServiceError(
      'MAX_ACTIVE_KEYS_EXCEEDED',
      409,
      `单人最多同时保有 ${MCP_MAX_ACTIVE_KEYS_PER_USER} 个有效 MCP 密钥，请先吊销不再使用的密钥`,
      { activeCount, maxActiveKeys: MCP_MAX_ACTIVE_KEYS_PER_USER },
    );
  }

  const material = generateMcpApiKeyMaterial();

  let internal: McpApiKeyInternalRecord;
  if (usePgSql(db)) {
    const insertRes = await db.sequelize.query(
      `INSERT INTO "rd_mcp_api_keys" (
         "key_id", "key_prefix", "secret_hash", "user_id", "name",
         "expires_at", "revoke_reason", "call_count", "created_at", "createdAt", "updatedAt"
       )
       VALUES ($1, $2, $3, $4, $5, $6, '', 0, $7, $7, $7)
       RETURNING "id", "key_id", "key_prefix", "secret_hash", "user_id", "name",
                 "expires_at", "revoked_at", "revoked_by", "revoke_reason",
                 "last_used_at", "call_count", "created_at"`,
      {
        bind: [
          material.keyId,
          material.keyPrefix,
          material.secretHash,
          numericUserId,
          name,
          expiresIso,
          nowIso,
        ],
      },
    );
    internal = mapInternalKeyRow(extractPgRows(insertRes)[0]);
  } else {
    const model = requireMockCollection(db, 'rd_mcp_api_keys');
    const created = await model.create({
      key_id: material.keyId,
      key_prefix: material.keyPrefix,
      secret_hash: material.secretHash,
      user_id: numericUserId,
      name,
      expires_at: new Date(expiresIso),
      revoked_at: null,
      revoked_by: null,
      revoke_reason: '',
      last_used_at: null,
      call_count: 0,
      created_at: new Date(nowIso),
      createdAt: new Date(nowIso),
      updatedAt: new Date(nowIso),
    });
    internal = mapInternalKeyRow(created);
  }

  return {
    token: material.token,
    key: toPublicMcpKeyRecord(internal, nowMs),
  };
}

export async function revokePersonalMcpKey(
  db: Database,
  actorUserId: string | number,
  rawInput: unknown,
  nowMs = Date.now(),
): Promise<{ key: McpApiKeyPublicRecord; alreadyRevoked: boolean }> {
  const numericUserId = parseNumericUserId(actorUserId);
  const parsed = McpKeyRevokeInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new McpServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '吊销 MCP 密钥参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const { keyId, reason } = parsed.data;
  if (reason) assertZeroPiiText({ reason }, '吊销原因');
  const cleanReason = reason || '本人自助吊销';
  const nowIso = new Date(nowMs).toISOString();

  if (usePgSql(db)) {
    const updateRes = await db.sequelize.query(
      `UPDATE "rd_mcp_api_keys"
       SET "revoked_at" = $1,
           "revoked_by" = $2,
           "revoke_reason" = $3,
           "updatedAt" = $1
       WHERE "key_id" = $4
         AND "user_id" = $2
         AND "revoked_at" IS NULL
       RETURNING "id", "key_id", "key_prefix", "secret_hash", "user_id", "name",
                 "expires_at", "revoked_at", "revoked_by", "revoke_reason",
                 "last_used_at", "call_count", "created_at"`,
      { bind: [nowIso, numericUserId, cleanReason, keyId] },
    );
    const updatedRows = extractPgRows(updateRes);
    if (updatedRows[0]) {
      const publicKey = toPublicMcpKeyRecord(mapInternalKeyRow(updatedRows[0]), nowMs);
      await appendMcpAuditLog(
        db,
        {
          keyId,
          userId: String(numericUserId),
          toolName: 'mcp_key_revoke',
          actionKind: 'write',
          targetEntity: 'rd_mcp_api_keys',
          targetId: keyId,
          status: 'ok',
          deniedReason: '',
          durationMs: 0,
        },
        nowMs,
      );
      return { key: publicKey, alreadyRevoked: false };
    }

    const existing = await findMcpKeyByKeyId(db, keyId);
    if (!existing || existing.userId !== String(numericUserId)) {
      throw new McpServiceError('KEY_NOT_FOUND', 404, '未找到属于当前账号的 MCP 密钥');
    }
    return { key: toPublicMcpKeyRecord(existing, nowMs), alreadyRevoked: true };
  }

  const model = requireMockCollection(db, 'rd_mcp_api_keys');
  const existingRow = await model.findOne({ where: { key_id: keyId, user_id: numericUserId } });
  if (!existingRow) {
    throw new McpServiceError('KEY_NOT_FOUND', 404, '未找到属于当前账号的 MCP 密钥');
  }
  const existing = mapInternalKeyRow(existingRow);
  if (existing.revokedAt) {
    return { key: toPublicMcpKeyRecord(existing, nowMs), alreadyRevoked: true };
  }
  await model.update(
    {
      revoked_at: new Date(nowIso),
      revoked_by: numericUserId,
      revoke_reason: cleanReason,
      updatedAt: new Date(nowIso),
    },
    { where: { key_id: keyId, user_id: numericUserId } },
  );
  const refreshed = await findMcpKeyByKeyId(db, keyId);
  await appendMcpAuditLog(
    db,
    {
      keyId,
      userId: String(numericUserId),
      toolName: 'mcp_key_revoke',
      actionKind: 'write',
      targetEntity: 'rd_mcp_api_keys',
      targetId: keyId,
      status: 'ok',
      deniedReason: '',
      durationMs: 0,
    },
    nowMs,
  );
  return {
    key: toPublicMcpKeyRecord(refreshed ?? { ...existing, revokedAt: nowIso, revokedBy: String(numericUserId), revokeReason: cleanReason }, nowMs),
    alreadyRevoked: false,
  };
}

export async function adminRevokeMcpKey(
  db: Database,
  adminUserId: string | number,
  rawInput: unknown,
  nowMs = Date.now(),
): Promise<{ key: McpApiKeyPublicRecord; alreadyRevoked: boolean }> {
  const numericAdminId = parseNumericUserId(adminUserId);
  const parsed = McpKeyRevokeInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new McpServiceError(
      'INVALID_INPUT',
      400,
      parsed.error.issues[0]?.message ?? '管理员吊销 MCP 密钥参数校验失败',
      { issues: parsed.error.issues },
    );
  }

  const { keyId, reason } = parsed.data;
  if (reason) assertZeroPiiText({ reason }, '吊销原因');
  const cleanReason = reason || '管理员强制吊销';
  const nowIso = new Date(nowMs).toISOString();

  if (usePgSql(db)) {
    const updateRes = await db.sequelize.query(
      `UPDATE "rd_mcp_api_keys"
       SET "revoked_at" = $1,
           "revoked_by" = $2,
           "revoke_reason" = $3,
           "updatedAt" = $1
       WHERE "key_id" = $4
         AND "revoked_at" IS NULL
       RETURNING "id", "key_id", "key_prefix", "secret_hash", "user_id", "name",
                 "expires_at", "revoked_at", "revoked_by", "revoke_reason",
                 "last_used_at", "call_count", "created_at"`,
      { bind: [nowIso, numericAdminId, cleanReason, keyId] },
    );
    const updatedRows = extractPgRows(updateRes);
    if (updatedRows[0]) {
      const publicKey = toPublicMcpKeyRecord(mapInternalKeyRow(updatedRows[0]), nowMs);
      await appendMcpAuditLog(
        db,
        {
          keyId,
          userId: String(numericAdminId),
          toolName: 'mcp_admin_key_revoke',
          actionKind: 'admin_revoke',
          targetEntity: 'rd_mcp_api_keys',
          targetId: keyId,
          status: 'ok',
          deniedReason: '',
          durationMs: 0,
        },
        nowMs,
      );
      return { key: publicKey, alreadyRevoked: false };
    }

    const existing = await findMcpKeyByKeyId(db, keyId);
    if (!existing) {
      throw new McpServiceError('KEY_NOT_FOUND', 404, `未找到 MCP 密钥：${keyId}`);
    }
    return { key: toPublicMcpKeyRecord(existing, nowMs), alreadyRevoked: true };
  }

  const model = requireMockCollection(db, 'rd_mcp_api_keys');
  const existingRow = await model.findOne({ where: { key_id: keyId } });
  if (!existingRow) {
    throw new McpServiceError('KEY_NOT_FOUND', 404, `未找到 MCP 密钥：${keyId}`);
  }
  const existing = mapInternalKeyRow(existingRow);
  if (existing.revokedAt) {
    return { key: toPublicMcpKeyRecord(existing, nowMs), alreadyRevoked: true };
  }
  await model.update(
    {
      revoked_at: new Date(nowIso),
      revoked_by: numericAdminId,
      revoke_reason: cleanReason,
      updatedAt: new Date(nowIso),
    },
    { where: { key_id: keyId } },
  );
  const refreshed = await findMcpKeyByKeyId(db, keyId);
  await appendMcpAuditLog(
    db,
    {
      keyId,
      userId: String(numericAdminId),
      toolName: 'mcp_admin_key_revoke',
      actionKind: 'admin_revoke',
      targetEntity: 'rd_mcp_api_keys',
      targetId: keyId,
      status: 'ok',
      deniedReason: '',
      durationMs: 0,
    },
    nowMs,
  );
  return {
    key: toPublicMcpKeyRecord(refreshed ?? { ...existing, revokedAt: nowIso, revokedBy: String(numericAdminId), revokeReason: cleanReason }, nowMs),
    alreadyRevoked: false,
  };
}

export async function listAdminMcpKeys(
  db: Database,
  filter: McpAdminKeysListFilter = {},
  nowMs = Date.now(),
): Promise<{
  items: McpAdminApiKeyRecord[];
  total: number;
  limit: number;
  offset: number;
  summary: {
    total: number;
    activeCount: number;
    revokedCount: number;
    expiredCount: number;
  };
}> {
  let internals: McpApiKeyInternalRecord[];
  if (usePgSql(db)) {
    const res = await db.sequelize.query(
      `SELECT "id", "key_id", "key_prefix", "secret_hash", "user_id", "name",
              "expires_at", "revoked_at", "revoked_by", "revoke_reason",
              "last_used_at", "call_count", "created_at"
       FROM "rd_mcp_api_keys"
       ORDER BY "created_at" DESC, "id" DESC`,
    );
    internals = extractPgRows(res).map(mapInternalKeyRow);
  } else {
    const model = requireMockCollection(db, 'rd_mcp_api_keys');
    const rows = await model.findAll({});
    internals = rows
      .map(mapInternalKeyRow)
      .sort((a: McpApiKeyInternalRecord, b: McpApiKeyInternalRecord) => b.id - a.id);
  }

  const allPublic = internals.map((r) => toPublicMcpKeyRecord(r, nowMs));
  const summary = {
    total: allPublic.length,
    activeCount: allPublic.filter((k) => k.status === 'active').length,
    revokedCount: allPublic.filter((k) => k.status === 'revoked').length,
    expiredCount: allPublic.filter((k) => k.status === 'expired').length,
  };

  // Enrich distinct users with safe display name + live canonical DB roles
  const uniqueUserIds = Array.from(new Set(allPublic.map((k) => k.userId)));
  const userInfoMap = new Map<string, { displayName: string; roles: string[] }>();
  await Promise.all(
    uniqueUserIds.map(async (uid) => {
      const [displayName, roleResult] = await Promise.all([
        resolveSafeUserDisplayName(db, uid),
        queryLiveUserRolesFromPgOrDb(db, uid),
      ]);
      userInfoMap.set(uid, {
        displayName,
        roles: roleResult.verifiedFromDb ? roleResult.roles : [],
      });
    }),
  );

  const enriched: McpAdminApiKeyRecord[] = allPublic.map((key) => {
    const info = userInfoMap.get(key.userId) ?? { displayName: `用户#${key.userId}`, roles: [] };
    return {
      ...key,
      userDisplayName: info.displayName,
      userRoles: info.roles,
    };
  });

  const userIdFilter = filter.userId?.trim() ?? '';
  const statusFilter = filter.status;
  const q = filter.q?.trim().toLowerCase() ?? '';

  const filtered = enriched.filter((item) => {
    if (userIdFilter && item.userId !== userIdFilter) return false;
    if (statusFilter && item.status !== statusFilter) return false;
    if (q) {
      const hay = `${item.name} ${item.keyPrefix} ${item.keyId} ${item.userDisplayName} ${item.userRoles.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const limit = Math.min(Math.max(1, Number(filter.limit ?? 50) || 50), 200);
  const offset = Math.max(0, Number(filter.offset ?? 0) || 0);
  return {
    items: filtered.slice(offset, offset + limit),
    total: filtered.length,
    limit,
    offset,
    summary,
  };
}

export interface AppendMcpAuditEntry {
  keyId: string;
  userId: string | number;
  toolName: string;
  actionKind: McpActionKind;
  targetEntity?: string;
  targetId?: string;
  status: McpAuditStatus;
  deniedReason?: string;
  durationMs?: number;
}

export async function appendMcpAuditLog(
  db: Database,
  entry: AppendMcpAuditEntry,
  nowMs = Date.now(),
  transaction?: unknown,
): Promise<McpAuditLogRecord> {
  const numericUserId = /^\d+$/.test(String(entry.userId ?? '').trim())
    ? Number(String(entry.userId).trim())
    : 0;
  const nowIso = new Date(nowMs).toISOString();
  const keyId = String(entry.keyId ?? '').slice(0, 32);
  const toolName = String(entry.toolName ?? '').slice(0, 80);
  const targetEntity = String(entry.targetEntity ?? '').slice(0, 64);
  const targetId = String(entry.targetId ?? '').slice(0, 80);
  const deniedReason = String(entry.deniedReason ?? '').slice(0, 200);
  const durationMs = Math.max(0, Math.round(Number(entry.durationMs ?? 0) || 0));

  if (usePgSql(db)) {
    const res = await db.sequelize.query(
      `INSERT INTO "rd_mcp_audit_logs" (
         "key_id", "user_id", "tool_name", "action_kind",
         "target_entity", "target_id", "status", "denied_reason",
         "duration_ms", "created_at", "createdAt"
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)
       RETURNING "id", "key_id", "user_id", "tool_name", "action_kind",
                 "target_entity", "target_id", "status", "denied_reason",
                 "duration_ms", "created_at"`,
      {
        transaction,
        bind: [
          keyId,
          numericUserId,
          toolName,
          entry.actionKind,
          targetEntity,
          targetId,
          entry.status,
          deniedReason,
          durationMs,
          nowIso,
        ],
      },
    );
    return mapAuditLogRow(extractPgRows(res)[0]);
  }

  const model = requireMockCollection(db, 'rd_mcp_audit_logs');
  const created = await model.create({
    key_id: keyId,
    user_id: numericUserId,
    tool_name: toolName,
    action_kind: entry.actionKind,
    target_entity: targetEntity,
    target_id: targetId,
    status: entry.status,
    denied_reason: deniedReason,
    duration_ms: durationMs,
    created_at: new Date(nowIso),
    createdAt: new Date(nowIso),
  }, { transaction });
  return mapAuditLogRow(created);
}

async function queryMcpAuditLogs(
  db: Database,
  filter: McpAuditListFilter,
): Promise<{ items: McpAuditLogRecord[]; total: number; limit: number; offset: number }> {
  const limit = Math.min(Math.max(1, Number(filter.limit ?? 50) || 50), 200);
  const offset = Math.max(0, Number(filter.offset ?? 0) || 0);

  if (usePgSql(db)) {
    const clauses: string[] = [];
    const binds: unknown[] = [];
    const addClause = (sqlFrag: string, value: unknown) => {
      binds.push(value);
      clauses.push(`${sqlFrag} $${binds.length}`);
    };

    if (filter.userId) {
      addClause('"user_id" =', parseNumericUserId(filter.userId));
    }
    if (filter.keyId) {
      addClause('"key_id" =', filter.keyId.trim());
    }
    if (filter.status) {
      addClause('"status" =', filter.status);
    }
    if (filter.toolName) {
      addClause('"tool_name" =', filter.toolName.trim());
    }
    if (filter.actionKind) {
      addClause('"action_kind" =', filter.actionKind);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const countRes = await db.sequelize.query(
      `SELECT COUNT(*)::int AS cnt FROM "rd_mcp_audit_logs" ${whereSql}`,
      { bind: binds },
    );
    const total = Number(extractPgRows(countRes)[0]?.cnt ?? 0);

    const listBinds = [...binds, limit, offset];
    const rowsRes = await db.sequelize.query(
      `SELECT "id", "key_id", "user_id", "tool_name", "action_kind",
              "target_entity", "target_id", "status", "denied_reason",
              "duration_ms", "created_at"
       FROM "rd_mcp_audit_logs"
       ${whereSql}
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT $${listBinds.length - 1} OFFSET $${listBinds.length}`,
      { bind: listBinds },
    );
    const items = extractPgRows(rowsRes).map(mapAuditLogRow);
    return { items, total, limit, offset };
  }

  const model = requireMockCollection(db, 'rd_mcp_audit_logs');
  const rows = (await model.findAll({})).map(mapAuditLogRow);
  const filtered = rows
    .filter((row: McpAuditLogRecord) => {
      if (filter.userId && row.userId !== String(filter.userId).trim()) return false;
      if (filter.keyId && row.keyId !== filter.keyId.trim()) return false;
      if (filter.status && row.status !== filter.status) return false;
      if (filter.toolName && row.toolName !== filter.toolName.trim()) return false;
      if (filter.actionKind && row.actionKind !== filter.actionKind) return false;
      return true;
    })
    .sort((a: McpAuditLogRecord, b: McpAuditLogRecord) => b.id - a.id);

  return {
    items: filtered.slice(offset, offset + limit),
    total: filtered.length,
    limit,
    offset,
  };
}

export async function listPersonalMcpAuditLogs(
  db: Database,
  actorUserId: string | number,
  filter: Omit<McpAuditListFilter, 'userId'> = {},
): Promise<{ items: McpAuditLogRecord[]; total: number; limit: number; offset: number }> {
  const numericUserId = parseNumericUserId(actorUserId);
  return queryMcpAuditLogs(db, { ...filter, userId: String(numericUserId) });
}

export async function listAdminMcpAuditLogs(
  db: Database,
  filter: McpAuditListFilter = {},
): Promise<{ items: McpAuditLogRecord[]; total: number; limit: number; offset: number }> {
  return queryMcpAuditLogs(db, filter);
}
