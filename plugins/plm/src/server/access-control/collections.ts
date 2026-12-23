import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const ACCESS_CONTROL_INDEX_NAMES = [
  'uq_rd_acc_allow_val',
  'idx_rd_acc_allow_type_st',
  'idx_rd_acc_allow_role',
  'idx_rd_acc_audit_evt_at',
  'idx_rd_acc_audit_actor',
  'idx_rd_acc_audit_target',
  'idx_rd_acc_audit_at',
] as const;

export const ACCESS_CONTROL_CONSTRAINT_NAMES = [
  'chk_rd_acc_allow_type',
  'chk_rd_acc_allow_role',
  'chk_rd_acc_allow_stat',
  'chk_rd_acc_audit_evt',
] as const;

export const ACCESS_CONTROL_TRIGGER_NAMES = [
  'fn_rd_acc_audit_immutable',
  'trg_rd_acc_audit_immutable',
] as const;

export const rdAccessAllowlistCollection = defineCollection({
  name: 'rd_access_allowlist',
  title: '动态试用准入白名单',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_acc_allow_val', fields: ['identifier_value'], unique: true },
    { name: 'idx_rd_acc_allow_type_st', fields: ['identifier_type', 'status'] },
    { name: 'idx_rd_acc_allow_role', fields: ['default_role'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'identifier_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '准入标识类型',
        'x-component': 'Select',
        enum: [
          { value: 'email', label: '企业邮箱' },
          { value: 'feishu_open_id', label: '飞书 ID' },
          { value: 'employee_no', label: '受控工号' },
          { value: 'department', label: '部门名称' },
        ],
      },
    },
    {
      type: 'string',
      name: 'identifier_value',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '准入标识值（归一化唯一）', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'display_label',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '脱敏角色/部门标签', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'default_role',
      allowNull: false,
      defaultValue: 'rd_member',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '首次登录初始角色',
        'x-component': 'Select',
        enum: [
          { value: 'rd_builder', label: '系统管理员' },
          { value: 'rd_pmo', label: 'PMO 治理' },
          { value: 'plm_admin', label: 'PLM 管理员' },
          { value: 'doc_control', label: '文控管理员' },
          { value: 'rd_member', label: '研发成员' },
          { value: 'rd_viewer', label: '只读观察者' },
        ],
      },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'active',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '准入状态',
        'x-component': 'Select',
        enum: [
          { value: 'active', label: '已启用', color: 'success' },
          { value: 'disabled', label: '已停用', color: 'error' },
        ],
      },
    },
    {
      type: 'text',
      name: 'note',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '开通说明/备注', 'x-component': 'Input.TextArea' },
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
      type: 'bigInt',
      name: 'updated_by_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '维护操作人 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'updated_by_name',
      allowNull: false,
      defaultValue: '系统管理员',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护角色称谓', 'x-component': 'Input' },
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

export const rdAccessAuditLogsCollection = defineCollection({
  name: 'rd_access_audit_logs',
  title: '权限与敏感操作不可变审计台账',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_acc_audit_evt_at', fields: ['event_type', 'created_at'] },
    { name: 'idx_rd_acc_audit_actor', fields: ['actor_user_id'] },
    { name: 'idx_rd_acc_audit_target', fields: ['target_user_id'] },
    { name: 'idx_rd_acc_audit_at', fields: ['created_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'event_type',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '审计事件类型',
        'x-component': 'Select',
        enum: [
          { value: 'role_assigned', label: '角色授予' },
          { value: 'role_revoked', label: '角色回收' },
          { value: 'allowlist_added', label: '白名单新增' },
          { value: 'allowlist_updated', label: '白名单变更' },
          { value: 'allowlist_disabled', label: '白名单停用' },
          { value: 'user_status_changed', label: '状态变更' },
          { value: 'sensitive_action', label: '敏感操作' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '操作人 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'actor_role_label',
      allowNull: false,
      defaultValue: '系统管理员',
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人规范角色称谓', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'target_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '目标用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'target_identifier',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '目标标识', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'before_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '变更前快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'after_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '变更后快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'reason',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '变更原因', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '审计留痕时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const ACCESS_CONTROL_COLLECTIONS: readonly CollectionOptions[] = [
  rdAccessAllowlistCollection,
  rdAccessAuditLogsCollection,
];

export const ACCESS_CONTROL_COLLECTION_NAMES = [
  'rd_access_allowlist',
  'rd_access_audit_logs',
] as const;

/**
 * Explicit literal REST ACL collection alias consumed by host wiring.
 */
export const RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_access_allowlist',
  'rd_access_audit_logs',
] as const;

export const ACCESS_CONTROL_RESTRICTED_REST_COLLECTION_NAMES =
  RESTRICTED_REST_COLLECTION_NAMES;

/**
 * 100% idempotent PostgreSQL DDL for `rd_access_allowlist` and append-only `rd_access_audit_logs`.
 * Every index, constraint, function, and trigger name is strictly <= 60 bytes.
 */
export const ACCESS_CONTROL_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_access_allowlist" (
  "id" BIGSERIAL PRIMARY KEY,
  "identifier_type" VARCHAR(32) NOT NULL
    CONSTRAINT "chk_rd_acc_allow_type"
    CHECK ("identifier_type" IN ('email', 'feishu_open_id', 'employee_no', 'department')),
  "identifier_value" VARCHAR(200) NOT NULL,
  "display_label" VARCHAR(120) NOT NULL DEFAULT '',
  "default_role" VARCHAR(32) NOT NULL DEFAULT 'rd_member'
    CONSTRAINT "chk_rd_acc_allow_role"
    CHECK ("default_role" IN ('rd_builder', 'rd_pmo', 'plm_admin', 'doc_control', 'rd_member', 'rd_viewer')),
  "status" VARCHAR(16) NOT NULL DEFAULT 'active'
    CONSTRAINT "chk_rd_acc_allow_stat"
    CHECK ("status" IN ('active', 'disabled')),
  "note" TEXT NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_user_id" BIGINT,
  "updated_by_name" VARCHAR(120) NOT NULL DEFAULT '系统管理员',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "rd_access_allowlist" ADD COLUMN IF NOT EXISTS "lock_version" INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE "rd_access_allowlist" ADD COLUMN IF NOT EXISTS "updated_by_user_id" BIGINT`,
  `ALTER TABLE "rd_access_allowlist" ADD COLUMN IF NOT EXISTS "updated_by_name" VARCHAR(120) NOT NULL DEFAULT '系统管理员'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_acc_allow_val" ON "rd_access_allowlist" ("identifier_value")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_acc_allow_type_st" ON "rd_access_allowlist" ("identifier_type", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_acc_allow_role" ON "rd_access_allowlist" ("default_role")`,

  `CREATE TABLE IF NOT EXISTS "rd_access_audit_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "event_type" VARCHAR(32) NOT NULL
    CONSTRAINT "chk_rd_acc_audit_evt"
    CHECK ("event_type" IN (
      'role_assigned',
      'role_revoked',
      'allowlist_added',
      'allowlist_updated',
      'allowlist_disabled',
      'user_status_changed',
      'sensitive_action'
    )),
  "actor_user_id" BIGINT,
  "actor_role_label" VARCHAR(120) NOT NULL DEFAULT '系统管理员',
  "target_user_id" BIGINT,
  "target_identifier" VARCHAR(200) NOT NULL DEFAULT '',
  "before_json" JSONB,
  "after_json" JSONB,
  "reason" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_acc_audit_evt_at" ON "rd_access_audit_logs" ("event_type", "created_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_acc_audit_actor" ON "rd_access_audit_logs" ("actor_user_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_acc_audit_target" ON "rd_access_audit_logs" ("target_user_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_acc_audit_at" ON "rd_access_audit_logs" ("created_at")`,

  `CREATE OR REPLACE FUNCTION "fn_rd_acc_audit_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'rd_access_audit_logs is append-only; UPDATE and DELETE are forbidden (op=%)', TG_OP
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
      AND c.relname = 'rd_access_audit_logs'
      AND t.tgname = 'trg_rd_acc_audit_immutable'
      AND NOT t.tgisinternal
  ) THEN
    CREATE TRIGGER "trg_rd_acc_audit_immutable"
      BEFORE UPDATE OR DELETE ON "rd_access_audit_logs"
      FOR EACH ROW EXECUTE FUNCTION "fn_rd_acc_audit_immutable"();
  END IF;
END $$`,
];

export function buildAccessControlDdlStatements(): string[] {
  return [...ACCESS_CONTROL_DDL_STATEMENTS];
}

export function registerAccessControlCollections(db: Database): void {
  for (const def of ACCESS_CONTROL_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureAccessControlTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildAccessControlDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Access-Control tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
