import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdPlmBomSubstitutesCollection = defineCollection({
  name: 'rd_plm_bom_substitutes',
  title: 'PLM BOM 替代料关系（行级局部 / 全局）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_bom_sub_parent_primary', fields: ['parent_sap_code', 'primary_sap_code'] },
    { name: 'idx_rd_bom_sub_primary_sub', fields: ['primary_sap_code', 'substitute_sap_code'] },
    { name: 'idx_rd_bom_sub_bom_row', fields: ['bom_row_id'] },
    { name: 'idx_rd_bom_sub_status', fields: ['status'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'scope',
      allowNull: false,
      defaultValue: 'local_row',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '替代作用域',
        'x-component': 'Select',
        enum: [
          { value: 'local_row', label: 'BOM 行级局部替代', color: 'blue' },
          { value: 'global_part', label: '全库全局替代', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'parent_sap_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '父件/整机 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'bom_row_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联 BOM 行 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'primary_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '主料 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'substitute_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '替代料 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'priority',
      allowNull: false,
      defaultValue: 10,
      interface: 'integer',
      uiSchema: { type: 'number', title: '替代优先级 (1-99)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'qty_ratio',
      allowNull: false,
      defaultValue: 1.0,
      interface: 'number',
      uiSchema: { type: 'number', title: '用量换算比例', 'x-component': 'InputNumber' },
    },
    {
      type: 'date',
      name: 'effective_from',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '生效起始日期', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'effective_to',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '生效截止日期', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'active',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '替代状态',
        'x-component': 'Select',
        enum: [
          { value: 'active', label: '生效中', color: 'success' },
          { value: 'suspended', label: '已暂停', color: 'warning' },
          { value: 'retired', label: '已停用', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'approval_ecr_no',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '特批 ECR 编号', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'reason',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '替代原因说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建人角色', 'x-component': 'Input' },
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

export const rdPlmExGuardLocksCollection = defineCollection({
  name: 'rd_plm_ex_guard_locks',
  title: 'PLM 防爆/安规关键件禁替锁配置',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_ex_guard_part', fields: ['part_sap_code', 'status'] },
    { name: 'idx_rd_ex_guard_parent', fields: ['parent_sap_code'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'parent_sap_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '适用整机料号（空为全机型）', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'part_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '受控关键件料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'guard_type',
      allowNull: false,
      defaultValue: 'ex_proof_cdf',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '禁替保护类型',
        'x-component': 'Select',
        enum: [
          { value: 'ex_proof_cdf', label: '防爆 CDF 关键件', color: 'error' },
          { value: 'safety_critical', label: '安规关键件', color: 'warning' },
          { value: 'precision_calibrated', label: '校准关键件', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'cert_no',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联防爆/安规证书号', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'allow_substitute_with_ecr',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否允许经已批 ECR 特批替代', 'x-component': 'Checkbox' },
    },
    {
      type: 'text',
      name: 'reason',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '锁定依据/安规说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'locked',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '锁定状态',
        'x-component': 'Select',
        enum: [
          { value: 'locked', label: '禁替锁定中', color: 'error' },
          { value: 'released', label: '已解除锁定', color: 'default' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '乐观锁版本', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '安规工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '配置人角色', 'x-component': 'Input' },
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

export const rdPlmSubstituteAuditsCollection = defineCollection({
  name: 'rd_plm_substitute_audits',
  title: 'PLM BOM 替代操作与防爆拦截硬审计日志',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_sub_audit_parent', fields: ['parent_sap_code', 'created_at'] },
    { name: 'idx_rd_sub_audit_primary', fields: ['primary_sap_code', 'created_at'] },
    { name: 'idx_rd_sub_audit_action_res', fields: ['action', 'result'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'action',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '操作动作',
        'x-component': 'Select',
        enum: [
          { value: 'add_substitute', label: '新增替代料', color: 'blue' },
          { value: 'update_substitute', label: '更新替代料', color: 'geekblue' },
          { value: 'remove_substitute', label: '移除替代料', color: 'default' },
          { value: 'blocked_by_ex_guard', label: '防爆禁替拦截', color: 'error' },
          { value: 'lock_created', label: '配置防爆锁', color: 'warning' },
          { value: 'lock_released', label: '解除防爆锁', color: 'green' },
        ],
      },
    },
    {
      type: 'string',
      name: 'parent_sap_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '父件/整机料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'primary_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '主料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'substitute_sap_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '替代料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'result',
      allowNull: false,
      defaultValue: 'allowed',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '执行结果',
        'x-component': 'Select',
        enum: [
          { value: 'allowed', label: '已放行', color: 'success' },
          { value: 'blocked', label: '已拦截', color: 'error' },
        ],
      },
    },
    {
      type: 'text',
      name: 'block_reason',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '拦截/操作说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '操作人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人角色', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '操作时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const BOM_SUBSTITUTE_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmBomSubstitutesCollection,
  rdPlmExGuardLocksCollection,
  rdPlmSubstituteAuditsCollection,
];

export const BOM_SUBSTITUTE_COLLECTION_NAMES = [
  'rd_plm_bom_substitutes',
  'rd_plm_ex_guard_locks',
  'rd_plm_substitute_audits',
] as const;

/**
 * Deterministic, 100% idempotent PostgreSQL DDL for BOM Substitute & Ex-Proof Guard Isolation.
 * All index names are strictly <= 60 bytes.
 */
export const BOM_SUBSTITUTE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_bom_substitutes" (
  "id" BIGSERIAL PRIMARY KEY,
  "scope" VARCHAR(32) NOT NULL DEFAULT 'local_row',
  "parent_sap_code" VARCHAR(80),
  "bom_row_id" BIGINT,
  "primary_sap_code" VARCHAR(80) NOT NULL,
  "substitute_sap_code" VARCHAR(80) NOT NULL,
  "priority" INTEGER NOT NULL DEFAULT 10,
  "qty_ratio" DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  "effective_from" TIMESTAMPTZ,
  "effective_to" TIMESTAMPTZ,
  "status" VARCHAR(32) NOT NULL DEFAULT 'active',
  "approval_ecr_no" VARCHAR(80),
  "reason" TEXT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_bom_sub_scope_pair" ON "rd_plm_bom_substitutes" ("scope", COALESCE("parent_sap_code", ''), COALESCE("bom_row_id", 0), "primary_sap_code", "substitute_sap_code") WHERE "status" <> 'retired'`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_sub_parent_primary" ON "rd_plm_bom_substitutes" ("parent_sap_code", "primary_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_sub_primary_sub" ON "rd_plm_bom_substitutes" ("primary_sap_code", "substitute_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_sub_bom_row" ON "rd_plm_bom_substitutes" ("bom_row_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_sub_status" ON "rd_plm_bom_substitutes" ("status")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_ex_guard_locks" (
  "id" BIGSERIAL PRIMARY KEY,
  "parent_sap_code" VARCHAR(80),
  "part_sap_code" VARCHAR(80) NOT NULL,
  "guard_type" VARCHAR(32) NOT NULL DEFAULT 'ex_proof_cdf',
  "cert_no" VARCHAR(120),
  "allow_substitute_with_ecr" BOOLEAN NOT NULL DEFAULT FALSE,
  "reason" TEXT,
  "status" VARCHAR(32) NOT NULL DEFAULT 'locked',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '安规工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ex_guard_parent_part" ON "rd_plm_ex_guard_locks" (COALESCE("parent_sap_code", ''), "part_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ex_guard_part" ON "rd_plm_ex_guard_locks" ("part_sap_code", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ex_guard_parent" ON "rd_plm_ex_guard_locks" ("parent_sap_code")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_substitute_audits" (
  "id" BIGSERIAL PRIMARY KEY,
  "action" VARCHAR(40) NOT NULL,
  "parent_sap_code" VARCHAR(80),
  "primary_sap_code" VARCHAR(80) NOT NULL,
  "substitute_sap_code" VARCHAR(80),
  "result" VARCHAR(16) NOT NULL DEFAULT 'allowed',
  "block_reason" TEXT,
  "actor_user_id" BIGINT,
  "actor_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sub_audit_parent" ON "rd_plm_substitute_audits" ("parent_sap_code", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sub_audit_primary" ON "rd_plm_substitute_audits" ("primary_sap_code", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sub_audit_action_res" ON "rd_plm_substitute_audits" ("action", "result")`,
];

export function registerBomSubstituteCollections(db: Database): void {
  for (const def of BOM_SUBSTITUTE_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureBomSubstituteTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = [...BOM_SUBSTITUTE_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] BOM substitute & Ex-guard tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
