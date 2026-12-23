import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const CBB_TRL_SCORE_INDEX_NAMES = [
  'uq_rd_tech_trl_code',
  'idx_rd_tech_trl_domain',
  'idx_rd_tech_trl_risk',
  'idx_rd_tech_trl_level',
  'idx_rd_bom_reuse_prod_at',
  'idx_rd_bom_reuse_proj',
  'idx_rd_bom_reuse_grade',
] as const;

export const rdTechTrlAssessmentsCollection = defineCollection({
  name: 'rd_tech_trl_assessments',
  title: '核心技术 TRL 1–9 成熟度追踪与立项准入卡点',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_tech_trl_code', fields: ['tech_code'], unique: true },
    { name: 'idx_rd_tech_trl_domain', fields: ['tech_domain'] },
    { name: 'idx_rd_tech_trl_risk', fields: ['risk_flag'] },
    { name: 'idx_rd_tech_trl_level', fields: ['current_trl'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'tech_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '核心技术编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'tech_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '核心技术名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'tech_domain',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '技术领域',
        'x-component': 'Select',
        enum: [
          { value: 'signal_processing', label: '信号采集' },
          { value: 'imaging', label: '机器视觉' },
          { value: 'data_processing', label: '数据处理' },
          { value: 'embedded_ai', label: '嵌入式边缘 AI 算法' },
          { value: 'safety', label: '工业安全' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'current_trl',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '当前 TRL 等级 (1-9)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'target_trl_for_npi',
      allowNull: false,
      defaultValue: 6,
      interface: 'integer',
      uiSchema: { type: 'number', title: 'NPI 立项准入目标 TRL (1-9)', 'x-component': 'InputNumber' },
    },
    {
      type: 'text',
      name: 'evidence_summary',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '成熟度验证依据摘要', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'jsonb',
      name: 'linked_project_codes_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '关联项目/整机编码清单', 'x-component': 'Input.JSON' },
    },
    {
      type: 'string',
      name: 'risk_flag',
      allowNull: false,
      defaultValue: 'blocked_low_trl',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '立项准入风险标记',
        'x-component': 'Select',
        enum: [
          { value: 'ready_for_npi', label: '可转量产立项', color: 'success' },
          { value: 'needs_pre_research', label: '需继续预研孵化', color: 'warning' },
          { value: 'blocked_low_trl', label: '低 TRL 阻断立项', color: 'error' },
        ],
      },
    },
    {
      type: 'string',
      name: 'owner_name',
      allowNull: false,
      defaultValue: '预研负责人',
      interface: 'input',
      uiSchema: { type: 'string', title: '技术负责人角色', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'assessed_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '最近评估时间', 'x-component': 'DatePicker' },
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
      name: 'updated_by_name',
      allowNull: false,
      defaultValue: '研发架构师',
      interface: 'input',
      uiSchema: { type: 'string', title: '最近维护角色称谓', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'updated_by_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '最近维护人数字 ID', 'x-component': 'InputNumber' },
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

export const rdBomReuseSnapshotsCollection = defineCollection({
  name: 'rd_bom_reuse_snapshots',
  title: '整机 BOM 通用化与 CBB 复用率评审快照',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'idx_rd_bom_reuse_prod_at', fields: ['product_sap_code', 'snapshot_at'] },
    { name: 'idx_rd_bom_reuse_proj', fields: ['project_code'] },
    { name: 'idx_rd_bom_reuse_grade', fields: ['reuse_grade'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'product_sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '整机 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'project_code',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '关联研发项目编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'data_source',
      allowNull: false,
      defaultValue: 'sap_live',
      interface: 'input',
      uiSchema: { type: 'string', title: 'BOM 数据来源口径', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'resolved_bom_key',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '选中受控根 BOM 键', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'resolved_plant',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '选中工厂代码', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'depth_truncated',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否存在层级截断', 'x-component': 'Checkbox' },
    },
    {
      type: 'boolean',
      name: 'cycle_detected',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否存在 BOM 环路', 'x-component': 'Checkbox' },
    },
    {
      type: 'string',
      name: 'audit_status',
      allowNull: false,
      defaultValue: 'complete',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '快照审计完整度状态',
        'x-component': 'Select',
        enum: [
          { value: 'complete', label: '完整受控口径' },
          { value: 'truncated', label: '层级截断受阻' },
          { value: 'cyclic', label: '环路异常受阻' },
          { value: 'source_unavailable', label: '正式数据源不可用' },
          { value: 'non_finished_product', label: '非整机成品（仅诊断预览）' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'total_unique_parts',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '唯一物料总数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'preferred_part_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '优选标准件数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'cbb_part_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: 'CBB 与跨机型复用件数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'new_custom_part_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '单机型专用新料数', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'preferred_rate_pct',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: '优选标准件占比 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'cbb_reuse_rate_pct',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: { type: 'number', title: 'CBB 复用率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'reuse_grade',
      allowNull: false,
      defaultValue: 'D_high_bloat',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '综合通用化评级',
        'x-component': 'Select',
        enum: [
          { value: 'A_excellent', label: 'A 级 · 优秀通用化', color: 'success' },
          { value: 'B_good', label: 'B 级 · 良好复用', color: 'processing' },
          { value: 'C_needs_review', label: 'C 级 · 需复审收敛', color: 'warning' },
          { value: 'D_high_bloat', label: 'D 级 · 高膨胀风险', color: 'error' },
        ],
      },
    },
    {
      type: 'boolean',
      name: 'gate_pass_recommended',
      allowNull: false,
      defaultValue: false,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '建议通过阶段评审', 'x-component': 'Checkbox' },
    },
    {
      type: 'date',
      name: 'snapshot_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '快照留痕时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      defaultValue: '研发架构师',
      interface: 'input',
      uiSchema: { type: 'string', title: '留痕角色称谓', 'x-component': 'Input' },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '留痕操作人数字 ID', 'x-component': 'InputNumber' },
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

export const CBB_TRL_SCORE_COLLECTIONS: readonly CollectionOptions[] = [
  rdTechTrlAssessmentsCollection,
  rdBomReuseSnapshotsCollection,
];

export const CBB_TRL_SCORE_COLLECTION_NAMES = [
  'rd_tech_trl_assessments',
  'rd_bom_reuse_snapshots',
] as const;

/**
 * Explicit literal REST ACL collection alias consumed by host wiring.
 */
export const RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_tech_trl_assessments',
  'rd_bom_reuse_snapshots',
] as const;

export const CBB_TRL_SCORE_RESTRICTED_REST_COLLECTION_NAMES =
  RESTRICTED_REST_COLLECTION_NAMES;

/**
 * 100% idempotent PostgreSQL DDL for `rd_tech_trl_assessments` and `rd_bom_reuse_snapshots`.
 * Every index & constraint name is strictly <= 60 bytes (max 24 bytes for indexes).
 */
export const CBB_TRL_SCORE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_tech_trl_assessments" (
  "id" BIGSERIAL PRIMARY KEY,
  "tech_code" VARCHAR(80) NOT NULL,
  "tech_name" VARCHAR(200) NOT NULL,
  "tech_domain" VARCHAR(32) NOT NULL,
  "current_trl" INTEGER NOT NULL CHECK ("current_trl" >= 1 AND "current_trl" <= 9),
  "target_trl_for_npi" INTEGER NOT NULL DEFAULT 6 CHECK ("target_trl_for_npi" >= 1 AND "target_trl_for_npi" <= 9),
  "evidence_summary" TEXT NOT NULL DEFAULT '',
  "linked_project_codes_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "risk_flag" VARCHAR(32) NOT NULL DEFAULT 'blocked_low_trl',
  "owner_name" VARCHAR(120) NOT NULL DEFAULT '预研负责人',
  "assessed_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_name" VARCHAR(120) NOT NULL DEFAULT '研发架构师',
  "updated_by_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "rd_tech_trl_assessments" ADD COLUMN IF NOT EXISTS "updated_by_user_id" BIGINT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_tech_trl_code" ON "rd_tech_trl_assessments" ("tech_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tech_trl_domain" ON "rd_tech_trl_assessments" ("tech_domain")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tech_trl_risk" ON "rd_tech_trl_assessments" ("risk_flag")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tech_trl_level" ON "rd_tech_trl_assessments" ("current_trl")`,

  `CREATE TABLE IF NOT EXISTS "rd_bom_reuse_snapshots" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "project_code" VARCHAR(128),
  "data_source" VARCHAR(32) NOT NULL DEFAULT 'sap_live',
  "resolved_bom_key" VARCHAR(120),
  "resolved_plant" VARCHAR(32),
  "depth_truncated" BOOLEAN NOT NULL DEFAULT FALSE,
  "cycle_detected" BOOLEAN NOT NULL DEFAULT FALSE,
  "audit_status" VARCHAR(32) NOT NULL DEFAULT 'complete',
  "total_unique_parts" INTEGER NOT NULL DEFAULT 0 CHECK ("total_unique_parts" >= 0),
  "preferred_part_count" INTEGER NOT NULL DEFAULT 0 CHECK ("preferred_part_count" >= 0),
  "cbb_part_count" INTEGER NOT NULL DEFAULT 0 CHECK ("cbb_part_count" >= 0),
  "new_custom_part_count" INTEGER NOT NULL DEFAULT 0 CHECK ("new_custom_part_count" >= 0),
  "preferred_rate_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "cbb_reuse_rate_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "reuse_grade" VARCHAR(32) NOT NULL DEFAULT 'D_high_bloat',
  "gate_pass_recommended" BOOLEAN NOT NULL DEFAULT FALSE,
  "snapshot_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "actor_name" VARCHAR(120) NOT NULL DEFAULT '研发架构师',
  "actor_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "data_source" VARCHAR(32) NOT NULL DEFAULT 'sap_live'`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "resolved_bom_key" VARCHAR(120)`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "resolved_plant" VARCHAR(32)`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "depth_truncated" BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "cycle_detected" BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "audit_status" VARCHAR(32) NOT NULL DEFAULT 'complete'`,
  `ALTER TABLE "rd_bom_reuse_snapshots" ADD COLUMN IF NOT EXISTS "actor_user_id" BIGINT`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_reuse_prod_at" ON "rd_bom_reuse_snapshots" ("product_sap_code", "snapshot_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_reuse_proj" ON "rd_bom_reuse_snapshots" ("project_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_reuse_grade" ON "rd_bom_reuse_snapshots" ("reuse_grade")`,
];

export function buildCbbTrlScoreDdlStatements(): string[] {
  return [...CBB_TRL_SCORE_DDL_STATEMENTS];
}

export function registerCbbTrlScoreCollections(db: Database): void {
  for (const def of CBB_TRL_SCORE_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureCbbTrlScoreTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildCbbTrlScoreDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] CBB-TRL-Score tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
