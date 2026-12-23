import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdPlmDraftBomsCollection = defineCollection({
  name: 'rd_plm_draft_boms',
  title: 'NPI 研发草稿 BOM 头表',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_plm_draft_boms_draft_code', fields: ['draft_code'], unique: true },
    { name: 'idx_rd_plm_draft_boms_project_id', fields: ['project_id'] },
    { name: 'idx_rd_plm_draft_boms_planning_model_code', fields: ['planning_model_code'] },
    { name: 'idx_rd_plm_draft_boms_status', fields: ['status'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'draft_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '草稿 BOM 编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'project_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联 IPD 项目 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'planning_model_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联规划型号编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'product_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '整机名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'version',
      allowNull: false,
      defaultValue: 'EVT-0.1',
      interface: 'input',
      uiSchema: { type: 'string', title: '阶段版本', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'draft',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '草稿状态',
        'x-component': 'Select',
        enum: [
          { value: 'draft', label: '草稿编辑中', color: 'blue' },
          { value: 'frozen', label: '已冻结基线', color: 'orange' },
          { value: 'promoted_to_sap', label: '已转 SAP 正式', color: 'green' },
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
      type: 'string',
      name: 'created_by_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '创建人 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建人', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '负责人', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'frozen_at',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '冻结时间', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'frozen_by_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '冻结人', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'frozen_note',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '冻结基线说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'jsonb',
      name: 'frozen_snapshot_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '冻结阶段快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '备注说明', 'x-component': 'Input.TextArea' },
    },
  ],
});

export const rdPlmDraftBomRowsCollection = defineCollection({
  name: 'rd_plm_draft_bom_rows',
  title: 'NPI 研发草稿 BOM 明细行',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_plm_draft_bom_rows_bom_sort', fields: ['draft_bom_id', 'sort_order'] },
    { name: 'idx_rd_plm_draft_bom_rows_parent_row_id', fields: ['parent_row_id'] },
    { name: 'idx_rd_plm_draft_bom_rows_sap_code', fields: ['sap_code'] },
    { name: 'idx_rd_plm_draft_bom_rows_temp_part_code', fields: ['temp_part_code'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'draft_bom_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '所属草稿 BOM ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'parent_row_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '父行 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'sort_order',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '排序序号', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'item_no',
      allowNull: false,
      defaultValue: '0010',
      interface: 'input',
      uiSchema: { type: 'string', title: '行项目号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'sap_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: 'SAP 料号（未建料可空）', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'temp_part_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '研发临时料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'part_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '物料名称', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'spec',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '规格型号', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'double',
      name: 'qty',
      allowNull: false,
      defaultValue: 1,
      interface: 'number',
      uiSchema: { type: 'number', title: '用量', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'unit',
      allowNull: false,
      defaultValue: '件',
      interface: 'input',
      uiSchema: { type: 'string', title: '单位', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'ref_des',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '电路位号 (RefDes)', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'category',
      allowNull: false,
      defaultValue: '器件',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '物料分类',
        'x-component': 'Select',
        enum: [
          { value: '结构', label: '结构', color: 'blue' },
          { value: 'PCBA', label: 'PCBA', color: 'purple' },
          { value: '器件', label: '器件', color: 'green' },
          { value: '辅料', label: '辅料', color: 'default' },
        ],
      },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '备注说明', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'integer',
      name: 'lock_version',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '行乐观锁版本号', 'x-component': 'InputNumber' },
    },
  ],
});

export const rdPlmCbbTagAuditsCollection = defineCollection({
  name: 'rd_plm_cbb_tag_audits',
  title: 'CBB 货架物料认领与复用打标审计记录',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'idx_rd_plm_cbb_tag_audits_sap_code', fields: ['sap_code'] },
    { name: 'idx_rd_plm_cbb_tag_audits_new_reuse_grade', fields: ['new_reuse_grade'] },
    { name: 'idx_rd_plm_cbb_tag_audits_actor_user_id', fields: ['actor_user_id'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'part_name',
      allowNull: false,
      defaultValue: '',
      interface: 'input',
      uiSchema: { type: 'string', title: '物料名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'previous_reuse_grade',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '原复用等级', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'new_reuse_grade',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '新复用等级', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '认领责任人', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'cbb_note',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: 'CBB 复用备注', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'jsonb',
      name: 'linked_platforms_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '关联产品平台', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '操作人', 'x-component': 'Input' },
    },
    {
      type: 'jsonb',
      name: 'actor_roles_json',
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '操作人角色', 'x-component': 'Input.JSON' },
    },
  ],
});

export const DRAFT_EBOM_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmDraftBomsCollection,
  rdPlmDraftBomRowsCollection,
  rdPlmCbbTagAuditsCollection,
];

export const DRAFT_EBOM_COLLECTION_NAMES = [
  'rd_plm_draft_boms',
  'rd_plm_draft_bom_rows',
  'rd_plm_cbb_tag_audits',
] as const;

/**
 * Deterministic, 100% idempotent PostgreSQL DDL statements:
 * - CREATE TABLE IF NOT EXISTS for NPI Draft EBOM & CBB audit tables
 * - CREATE [UNIQUE] INDEX IF NOT EXISTS for query performance
 * - ALTER TABLE IF EXISTS "rd_plm_bom_rows" ADD COLUMN IF NOT EXISTS "ref_des" TEXT
 */
export const DRAFT_EBOM_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_draft_boms" (
  "id" BIGSERIAL PRIMARY KEY,
  "draft_code" VARCHAR(255) NOT NULL UNIQUE,
  "project_id" VARCHAR(255),
  "planning_model_code" VARCHAR(255),
  "product_name" VARCHAR(255) NOT NULL,
  "version" VARCHAR(255) NOT NULL DEFAULT 'EVT-0.1',
  "status" VARCHAR(255) NOT NULL DEFAULT 'draft',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" VARCHAR(255),
  "created_by_name" VARCHAR(255) NOT NULL DEFAULT '研发工程师',
  "owner_name" VARCHAR(255) NOT NULL DEFAULT '研发工程师',
  "frozen_at" VARCHAR(255),
  "frozen_by_name" VARCHAR(255),
  "frozen_note" TEXT,
  "frozen_snapshot_json" JSONB,
  "notes" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "idx_rd_plm_draft_boms_draft_code" ON "rd_plm_draft_boms" ("draft_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_boms_project_id" ON "rd_plm_draft_boms" ("project_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_boms_planning_model_code" ON "rd_plm_draft_boms" ("planning_model_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_boms_status" ON "rd_plm_draft_boms" ("status")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_draft_bom_rows" (
  "id" BIGSERIAL PRIMARY KEY,
  "draft_bom_id" BIGINT NOT NULL,
  "parent_row_id" BIGINT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "item_no" VARCHAR(255) NOT NULL DEFAULT '0010',
  "sap_code" VARCHAR(255),
  "temp_part_code" VARCHAR(255),
  "part_name" VARCHAR(255) NOT NULL,
  "spec" TEXT NOT NULL DEFAULT '',
  "qty" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "unit" VARCHAR(255) NOT NULL DEFAULT '件',
  "ref_des" TEXT NOT NULL DEFAULT '',
  "category" VARCHAR(255) NOT NULL DEFAULT '器件',
  "notes" TEXT NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_plm_draft_bom_rows" ADD COLUMN IF NOT EXISTS "lock_version" INTEGER NOT NULL DEFAULT 1`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_bom_rows_bom_sort" ON "rd_plm_draft_bom_rows" ("draft_bom_id", "sort_order")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_bom_rows_parent_row_id" ON "rd_plm_draft_bom_rows" ("parent_row_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_bom_rows_sap_code" ON "rd_plm_draft_bom_rows" ("sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_draft_bom_rows_temp_part_code" ON "rd_plm_draft_bom_rows" ("temp_part_code")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_cbb_tag_audits" (
  "id" BIGSERIAL PRIMARY KEY,
  "sap_code" VARCHAR(255) NOT NULL,
  "part_name" VARCHAR(255) NOT NULL DEFAULT '',
  "previous_reuse_grade" VARCHAR(255),
  "new_reuse_grade" VARCHAR(255) NOT NULL,
  "owner_name" VARCHAR(255),
  "cbb_note" TEXT NOT NULL DEFAULT '',
  "linked_platforms_json" JSONB DEFAULT '[]'::jsonb,
  "actor_user_id" VARCHAR(255),
  "actor_name" VARCHAR(255) NOT NULL DEFAULT '研发工程师',
  "actor_roles_json" JSONB DEFAULT '[]'::jsonb,
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_cbb_tag_audits_sap_code" ON "rd_plm_cbb_tag_audits" ("sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_cbb_tag_audits_new_reuse_grade" ON "rd_plm_cbb_tag_audits" ("new_reuse_grade")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plm_cbb_tag_audits_actor_user_id" ON "rd_plm_cbb_tag_audits" ("actor_user_id")`,

  // Idempotent incremental column on rd_plm_bom_rows for future RefDes display & comparison
  `ALTER TABLE IF EXISTS "rd_plm_bom_rows" ADD COLUMN IF NOT EXISTS "ref_des" TEXT`,
];

export function buildDraftEbomDdlStatements(): string[] {
  return [...DRAFT_EBOM_DDL_STATEMENTS];
}

export async function ensureDraftEbomSchema(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = buildDraftEbomDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Draft EBOM & CBB schema ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
