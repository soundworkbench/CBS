import { defineCollection, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdMcpApiKeysCollection = defineCollection({
  name: 'rd_mcp_api_keys',
  title: '个人 MCP 接入密钥台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_mcp_keys_key_id', fields: ['key_id'], unique: true },
    { name: 'idx_rd_mcp_keys_user_stat', fields: ['user_id', 'revoked_at', 'expires_at'] },
  ],
  fields: [
    { type: 'string', name: 'key_id', allowNull: false, unique: true },
    { type: 'string', name: 'key_prefix', allowNull: false },
    { type: 'string', name: 'secret_hash', allowNull: false },
    { type: 'bigInt', name: 'user_id', allowNull: false },
    { type: 'string', name: 'name', allowNull: false },
    { type: 'date', name: 'expires_at', allowNull: false },
    { type: 'date', name: 'revoked_at', allowNull: true },
    { type: 'bigInt', name: 'revoked_by', allowNull: true },
    { type: 'string', name: 'revoke_reason', allowNull: false, defaultValue: '' },
    { type: 'date', name: 'last_used_at', allowNull: true },
    { type: 'bigInt', name: 'call_count', allowNull: false, defaultValue: 0 },
    { type: 'date', name: 'created_at', allowNull: false },
  ],
});

export const rdMcpAuditLogsCollection = defineCollection({
  name: 'rd_mcp_audit_logs',
  title: 'MCP 不可变调用审计日志',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_mcp_aud_user_at', fields: ['user_id', 'created_at'] },
    { name: 'idx_rd_mcp_aud_key_at', fields: ['key_id', 'created_at'] },
    { name: 'idx_rd_mcp_aud_stat_at', fields: ['status', 'created_at'] },
  ],
  fields: [
    { type: 'string', name: 'key_id', allowNull: false },
    { type: 'bigInt', name: 'user_id', allowNull: false },
    { type: 'string', name: 'tool_name', allowNull: false },
    { type: 'string', name: 'action_kind', allowNull: false },
    { type: 'string', name: 'target_entity', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'target_id', allowNull: false, defaultValue: '' },
    { type: 'string', name: 'status', allowNull: false },
    { type: 'string', name: 'denied_reason', allowNull: false, defaultValue: '' },
    { type: 'integer', name: 'duration_ms', allowNull: false, defaultValue: 0 },
    { type: 'date', name: 'created_at', allowNull: false },
  ],
});

export const MCP_COLLECTIONS = [
  rdMcpApiKeysCollection,
  rdMcpAuditLogsCollection,
] as const;

export const MCP_COLLECTION_NAMES = [
  'rd_mcp_api_keys',
  'rd_mcp_audit_logs',
] as const;

/**
 * Security redline: BOTH MCP tables MUST remain strictly restricted from native REST ACL
 * (`READONLY_REST_COLLECTION_NAMES` MUST NEVER contain them).
 */
export const RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_mcp_api_keys',
  'rd_mcp_audit_logs',
] as const;

export const MCP_RESTRICTED_REST_COLLECTION_NAMES = RESTRICTED_REST_COLLECTION_NAMES;

/**
 * 100% idempotent PostgreSQL 16 DDL for `rd_mcp_api_keys` and append-only `rd_mcp_audit_logs`.
 * Every constraint, index, function, and trigger name is strictly <= 60 bytes.
 */
export const MCP_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_mcp_api_keys" (
  "id" BIGSERIAL PRIMARY KEY,
  "key_id" VARCHAR(32) NOT NULL,
  "key_prefix" VARCHAR(32) NOT NULL,
  "secret_hash" VARCHAR(128) NOT NULL,
  "user_id" BIGINT NOT NULL,
  "name" VARCHAR(80) NOT NULL,
  "expires_at" TIMESTAMPTZ NOT NULL,
  "revoked_at" TIMESTAMPTZ,
  "revoked_by" BIGINT,
  "revoke_reason" VARCHAR(200) NOT NULL DEFAULT '',
  "last_used_at" TIMESTAMPTZ,
  "call_count" BIGINT NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_rd_mcp_key_ttl" CHECK ("expires_at" > "created_at"),
  CONSTRAINT "chk_rd_mcp_key_cnt" CHECK ("call_count" >= 0)
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_mcp_keys_key_id"
  ON "rd_mcp_api_keys" ("key_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mcp_keys_user_stat"
  ON "rd_mcp_api_keys" ("user_id", "revoked_at", "expires_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mcp_keys_exp"
  ON "rd_mcp_api_keys" ("expires_at") WHERE "revoked_at" IS NULL`,

  `CREATE TABLE IF NOT EXISTS "rd_mcp_audit_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "key_id" VARCHAR(32) NOT NULL,
  "user_id" BIGINT NOT NULL,
  "tool_name" VARCHAR(80) NOT NULL,
  "action_kind" VARCHAR(24) NOT NULL
    CONSTRAINT "chk_rd_mcp_aud_kind"
    CHECK ("action_kind" IN ('read', 'write', 'protocol', 'admin_revoke')),
  "target_entity" VARCHAR(64) NOT NULL DEFAULT '',
  "target_id" VARCHAR(80) NOT NULL DEFAULT '',
  "status" VARCHAR(16) NOT NULL
    CONSTRAINT "chk_rd_mcp_aud_stat"
    CHECK ("status" IN ('ok', 'denied', 'error')),
  "denied_reason" VARCHAR(200) NOT NULL DEFAULT '',
  "duration_ms" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mcp_aud_user_at"
  ON "rd_mcp_audit_logs" ("user_id", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mcp_aud_key_at"
  ON "rd_mcp_audit_logs" ("key_id", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mcp_aud_stat_at"
  ON "rd_mcp_audit_logs" ("status", "created_at" DESC)`,

  `CREATE OR REPLACE FUNCTION "fn_rd_mcp_audit_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'rd_mcp_audit_logs is append-only; UPDATE and DELETE are forbidden (op=%)', TG_OP
    USING ERRCODE = '42501';
END;
$$ LANGUAGE plpgsql`,

  `DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema()
      AND c.relname = 'rd_mcp_audit_logs'
      AND t.tgname = 'trg_rd_mcp_audit_immutable'
      AND NOT t.tgisinternal
  ) THEN
    CREATE TRIGGER "trg_rd_mcp_audit_immutable"
      BEFORE UPDATE OR DELETE ON "rd_mcp_audit_logs"
      FOR EACH ROW EXECUTE FUNCTION "fn_rd_mcp_audit_immutable"();
  END IF;
END $$`,
];

export function buildMcpDdlStatements(): string[] {
  return [...MCP_DDL_STATEMENTS];
}

export function registerMcpCollections(db: Database): void {
  for (const def of MCP_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureMcpTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildMcpDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] MCP self-service tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
