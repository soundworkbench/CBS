import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service.js';
import { auditGuardDdl } from '../ipd-ops/soft-delete-schema';

export const rdApprovalDelegationsCollection = defineCollection({
  name: 'rd_approval_delegations',
  title: '出差代理转签配置',
  createdAt: false,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_deleg_user_status', fields: ['delegator_user_id', 'status'] },
    { name: 'idx_rd_deleg_delegate_status', fields: ['delegate_user_id', 'status'] },
    { name: 'idx_rd_deleg_scope_valid', fields: ['scope', 'valid_from', 'valid_to'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'delegator_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '委托人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'delegator_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '委托人角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'delegate_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '代理人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'delegate_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '代理人角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'scope',
      allowNull: false,
      defaultValue: 'all',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '代理范围',
        'x-component': 'Select',
        enum: [
          { value: 'all', label: '全部审批与会签', color: 'purple' },
          { value: 'ipd_review', label: 'IPD 阶段评审', color: 'blue' },
          { value: 'plm_change', label: 'PLM 工程变更（ECR/ECN）', color: 'orange' },
          { value: 'drawing_signoff', label: '结构图纸包会签', color: 'cyan' },
        ],
      },
    },
    {
      type: 'date',
      name: 'valid_from',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '生效开始时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'valid_to',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '生效截止时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'text',
      name: 'reason',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '出差/委托事由', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'active',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '代理状态',
        'x-component': 'Select',
        enum: [
          { value: 'active', label: '生效中', color: 'success' },
          { value: 'revoked', label: '已撤销', color: 'default' },
          { value: 'expired', label: '已过期', color: 'warning' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本号', 'x-component': 'InputNumber' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdWorkboxAuditLogsCollection = defineCollection({
  name: 'rd_workbox_audit_logs',
  title: '个人工作台与代理转签审计日志',
  createdAt: false,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_wb_audit_deleg', fields: ['delegation_id'] },
    { name: 'idx_rd_wb_audit_actor_time', fields: ['actor_user_id', 'created_at'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'delegation_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联代理配置 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'action',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '审计动作', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '操作人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人角色/称谓', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'detail_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '变更明细', 'x-component': 'Input.JSON' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '记录时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const WORKBOX_COLLECTIONS: readonly CollectionOptions[] = [
  rdApprovalDelegationsCollection,
  rdWorkboxAuditLogsCollection,
];

export const WORKBOX_COLLECTION_NAMES = [
  'rd_approval_delegations',
  'rd_workbox_audit_logs',
] as const;

export const WORKBOX_PG_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_approval_delegations" (
  "id" BIGSERIAL PRIMARY KEY,
  "delegator_user_id" BIGINT NOT NULL,
  "delegator_name" VARCHAR(120) NOT NULL,
  "delegate_user_id" BIGINT NOT NULL,
  "delegate_name" VARCHAR(120) NOT NULL,
  "scope" VARCHAR(32) NOT NULL DEFAULT 'all',
  "valid_from" TIMESTAMPTZ NOT NULL,
  "valid_to" TIMESTAMPTZ NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "status" VARCHAR(24) NOT NULL DEFAULT 'active',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_deleg_user_status" ON "rd_approval_delegations" ("delegator_user_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_deleg_delegate_status" ON "rd_approval_delegations" ("delegate_user_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_deleg_scope_valid" ON "rd_approval_delegations" ("scope", "valid_from", "valid_to")`,

  `CREATE TABLE IF NOT EXISTS "rd_workbox_audit_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "delegation_id" BIGINT,
  "action" VARCHAR(64) NOT NULL,
  "actor_user_id" BIGINT NOT NULL,
  "actor_name" VARCHAR(120) NOT NULL,
  "detail_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_wb_audit_deleg" ON "rd_workbox_audit_logs" ("delegation_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_wb_audit_actor_time" ON "rd_workbox_audit_logs" ("actor_user_id", "created_at")`,
  auditGuardDdl,
];

export const WORKBOX_SQLITE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_approval_delegations" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "delegator_user_id" INTEGER NOT NULL,
  "delegator_name" TEXT NOT NULL,
  "delegate_user_id" INTEGER NOT NULL,
  "delegate_name" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT 'all',
  "valid_from" TEXT NOT NULL,
  "valid_to" TEXT NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'active',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (datetime('now')),
  "updated_at" TEXT NOT NULL DEFAULT (datetime('now'))
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_deleg_user_status" ON "rd_approval_delegations" ("delegator_user_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_deleg_delegate_status" ON "rd_approval_delegations" ("delegate_user_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_deleg_scope_valid" ON "rd_approval_delegations" ("scope", "valid_from", "valid_to")`,

  `CREATE TABLE IF NOT EXISTS "rd_workbox_audit_logs" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "delegation_id" INTEGER,
  "action" TEXT NOT NULL,
  "actor_user_id" INTEGER NOT NULL,
  "actor_name" TEXT NOT NULL,
  "detail_json" TEXT NOT NULL DEFAULT '{}',
  "created_at" TEXT NOT NULL DEFAULT (datetime('now'))
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_wb_audit_deleg" ON "rd_workbox_audit_logs" ("delegation_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_wb_audit_actor_time" ON "rd_workbox_audit_logs" ("actor_user_id", "created_at")`,
];

export function buildWorkboxDdlStatements(dialect: 'postgres' | 'sqlite'): string[] {
  return dialect === 'postgres' ? [...WORKBOX_PG_DDL_STATEMENTS] : [...WORKBOX_SQLITE_DDL_STATEMENTS];
}

export function registerWorkboxCollections(db: Database): void {
  if (typeof db.collection !== 'function' || typeof db.getCollection !== 'function') {
    return;
  }
  for (const def of WORKBOX_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export function detectWorkboxDialect(db: Database): 'postgres' | 'sqlite' | null {
  if (isPostgresDb(db)) return 'postgres';
  const seq = db?.sequelize as any;
  if (!seq || typeof seq.query !== 'function') return null;
  const dialect =
    typeof seq.getDialect === 'function' ? seq.getDialect() : seq.options?.dialect;
  if (dialect === 'sqlite' || dialect === 'sqlite3') return 'sqlite';
  return 'sqlite';
}

/**
 * Idempotently creates `rd_approval_delegations` and `rd_workbox_audit_logs` plus
 * <=60-byte indexes on both PostgreSQL and SQLite. Safe to call repeatedly across restarts.
 */
export async function ensureWorkboxTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ dialect: 'postgres' | 'sqlite' | 'none'; executed: number; statements: string[] }> {
  registerWorkboxCollections(db);

  const dialect = detectWorkboxDialect(db);
  if (!dialect || !db?.sequelize || typeof db.sequelize.query !== 'function') {
    return { dialect: 'none', executed: 0, statements: [] };
  }

  const statements = buildWorkboxDdlStatements(dialect);
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Workbox tables ensured on ${dialect} (${statements.length} idempotent DDL statements)`,
  );
  return { dialect, executed: statements.length, statements };
}
