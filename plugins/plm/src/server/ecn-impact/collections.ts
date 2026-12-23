import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdPlmEcnDispositionsCollection = defineCollection({
  name: 'rd_plm_ecn_dispositions',
  title: 'PLM 工程变更四象限库存处置账本',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'uq_rd_ecn_disp_pair',
      fields: ['ecn_no', 'affected_part_sap_code', 'affected_parent_sap_code'],
      unique: true,
    },
    { name: 'idx_rd_ecn_disp_ecn_id', fields: ['ecn_id'] },
    { name: 'idx_rd_ecn_disp_part', fields: ['affected_part_sap_code', 'status'] },
    { name: 'idx_rd_ecn_disp_parent', fields: ['affected_parent_sap_code'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'ecn_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联 ECN 主键 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'ecn_no',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'ECN 变更单号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'affected_part_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '受影响旧料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'affected_parent_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '受影响上级/整机料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'wip_action',
      allowNull: false,
      defaultValue: 'use_as_is',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '在制 (WIP) 处置',
        'x-component': 'Select',
        enum: [
          { value: 'use_as_is', label: '按原样用完', color: 'default' },
          { value: 'rework', label: '产线返工', color: 'warning' },
          { value: 'scrap', label: '报废隔离', color: 'error' },
          { value: 'freeze', label: '立即冻结', color: 'processing' },
        ],
      },
    },
    {
      type: 'string',
      name: 'stock_action',
      allowNull: false,
      defaultValue: 'use_as_is',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '库存 (Stock) 处置',
        'x-component': 'Select',
        enum: [
          { value: 'use_as_is', label: '自然消耗', color: 'default' },
          { value: 'rework', label: '返工筛选', color: 'warning' },
          { value: 'scrap', label: '报废处置', color: 'error' },
          { value: 'freeze', label: '锁库冻结', color: 'processing' },
        ],
      },
    },
    {
      type: 'string',
      name: 'on_order_action',
      allowNull: false,
      defaultValue: 'use_as_is',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '在途采购 (On-Order) 处置',
        'x-component': 'Select',
        enum: [
          { value: 'use_as_is', label: '照常收货', color: 'default' },
          { value: 'cancel', label: '取消订单', color: 'error' },
          { value: 'revise_po', label: '改单切料', color: 'warning' },
          { value: 'freeze', label: '暂停拉货', color: 'processing' },
        ],
      },
    },
    {
      type: 'string',
      name: 'field_action',
      allowNull: false,
      defaultValue: 'none',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '已出货现场 (Field) 处置',
        'x-component': 'Select',
        enum: [
          { value: 'none', label: '无需追溯', color: 'default' },
          { value: 'firmware_ota', label: '固件 OTA 兼容', color: 'blue' },
          { value: 'recall_rework', label: '召回返修', color: 'error' },
          { value: 'replace_on_rma', label: 'RMA 售后替换', color: 'warning' },
        ],
      },
    },
    {
      type: 'string',
      name: 'resulting_part_sap_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '变更后目标新料号', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '处置说明/防爆安全评估', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '处置状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿', color: 'default' },
          { value: 'confirmed', label: '已确认', color: 'processing' },
          { value: 'executed', label: '已执行', color: 'success' },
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
      name: 'updated_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '更新人角色', 'x-component': 'Input' },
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

export const rdPlmMassReplaceJobsCollection = defineCollection({
  name: 'rd_plm_mass_replace_jobs',
  title: 'PLM 跨整机 BOM 一键批量替料变更作业单',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'uq_rd_mass_repl_code', fields: ['job_code'], unique: true },
    { name: 'idx_rd_mass_repl_ecn', fields: ['ecn_no', 'created_at'] },
    { name: 'idx_rd_mass_repl_parts', fields: ['old_sap_code', 'new_sap_code'] },
    { name: 'idx_rd_mass_repl_status', fields: ['status', 'created_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'job_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '批量替料作业号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'ecn_no',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联 ECN 编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'old_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '被替换旧料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'new_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '替换新料号', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'target_parents_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '目标整机料号列表', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'ex_blocked_parents_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '防爆禁替拦截整机清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'applied_parents_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '已受控执行整机清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'previewed',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '作业状态',
        'x-component': 'Select',
        enum: [
          { value: 'previewed', label: '已预演', color: 'default' },
          { value: 'executed', label: '已全部执行', color: 'success' },
          { value: 'partial_blocked', label: '部分防爆拦截', color: 'warning' },
        ],
      },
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
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const ECN_IMPACT_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmEcnDispositionsCollection,
  rdPlmMassReplaceJobsCollection,
];

export const ECN_IMPACT_COLLECTION_NAMES = [
  'rd_plm_ecn_dispositions',
  'rd_plm_mass_replace_jobs',
] as const;

export const ECN_IMPACT_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_plm_ecn_dispositions',
  'rd_plm_mass_replace_jobs',
] as const;

/**
 * Deterministic, 100% idempotent PostgreSQL DDL for ECN Impact Dispositions & Mass Replace Jobs.
 * All index names are strictly <= 60 bytes and all foreign keys use BIGINT.
 */
export const ECN_IMPACT_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_ecn_dispositions" (
  "id" BIGSERIAL PRIMARY KEY,
  "ecn_id" BIGINT,
  "ecn_no" VARCHAR(80) NOT NULL,
  "affected_part_sap_code" VARCHAR(80) NOT NULL,
  "affected_parent_sap_code" VARCHAR(80) NOT NULL,
  "wip_action" VARCHAR(32) NOT NULL DEFAULT 'use_as_is',
  "stock_action" VARCHAR(32) NOT NULL DEFAULT 'use_as_is',
  "on_order_action" VARCHAR(32) NOT NULL DEFAULT 'use_as_is',
  "field_action" VARCHAR(32) NOT NULL DEFAULT 'none',
  "resulting_part_sap_code" VARCHAR(80),
  "notes" TEXT,
  "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "fk_rd_ecn_disp_ecn_id" FOREIGN KEY ("ecn_id") REFERENCES "rd_plm_ecns" ("id") ON DELETE SET NULL
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_ecn_disp_pair" ON "rd_plm_ecn_dispositions" ("ecn_no", "affected_part_sap_code", "affected_parent_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ecn_disp_ecn_id" ON "rd_plm_ecn_dispositions" ("ecn_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ecn_disp_part" ON "rd_plm_ecn_dispositions" ("affected_part_sap_code", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ecn_disp_parent" ON "rd_plm_ecn_dispositions" ("affected_parent_sap_code")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_mass_replace_jobs" (
  "id" BIGSERIAL PRIMARY KEY,
  "job_code" VARCHAR(80) NOT NULL,
  "ecn_no" VARCHAR(80),
  "old_sap_code" VARCHAR(80) NOT NULL,
  "new_sap_code" VARCHAR(80) NOT NULL,
  "target_parents_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "ex_blocked_parents_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "applied_parents_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "status" VARCHAR(32) NOT NULL DEFAULT 'previewed',
  "actor_user_id" BIGINT,
  "actor_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "fk_rd_mass_repl_actor_uid" FOREIGN KEY ("actor_user_id") REFERENCES "users" ("id") ON DELETE SET NULL
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_mass_repl_code" ON "rd_plm_mass_replace_jobs" ("job_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mass_repl_ecn" ON "rd_plm_mass_replace_jobs" ("ecn_no", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mass_repl_parts" ON "rd_plm_mass_replace_jobs" ("old_sap_code", "new_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_mass_repl_status" ON "rd_plm_mass_replace_jobs" ("status", "created_at" DESC)`,
  // Idempotent FK backfill for pre-existing tables created before FK constraints were added (P1-8)
  `DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_ecn_disp_ecn_id') THEN
    ALTER TABLE "rd_plm_ecn_dispositions"
      ADD CONSTRAINT "fk_rd_ecn_disp_ecn_id"
      FOREIGN KEY ("ecn_id") REFERENCES "rd_plm_ecns" ("id") ON DELETE SET NULL;
  END IF;
END $$`,
  `DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_mass_repl_actor_uid') THEN
    ALTER TABLE "rd_plm_mass_replace_jobs"
      ADD CONSTRAINT "fk_rd_mass_repl_actor_uid"
      FOREIGN KEY ("actor_user_id") REFERENCES "users" ("id") ON DELETE SET NULL;
  END IF;
END $$`,
];

export function registerEcnImpactCollections(db: Database): void {
  for (const def of ECN_IMPACT_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureEcnImpactTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = [...ECN_IMPACT_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] ECN impact & mass-replace tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
