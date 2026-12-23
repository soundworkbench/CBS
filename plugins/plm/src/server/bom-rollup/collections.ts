import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const rdPlmPartTargetCostsCollection = defineCollection({
  name: 'rd_plm_part_target_costs',
  title: 'PLM 物料工程目标参考价（非采购底价）',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_part_target_cost_code', fields: ['sap_code'], unique: true },
    { name: 'idx_rd_part_target_cost_tier', fields: ['cost_tier'] },
    { name: 'idx_rd_part_target_cost_year', fields: ['effective_year'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'sap_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: 'SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'double',
      name: 'target_unit_cost_cny',
      allowNull: false,
      defaultValue: 0,
      interface: 'number',
      uiSchema: {
        type: 'number',
        title: '工程目标参考单价 (CNY)',
        'x-component': 'InputNumber',
      },
    },
    {
      type: 'string',
      name: 'cost_tier',
      allowNull: false,
      defaultValue: 'medium',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '成本区间档位',
        'x-component': 'Select',
        enum: [
          { value: 'low', label: '低价通用件', color: 'default' },
          { value: 'medium', label: '常规组件', color: 'blue' },
          { value: 'high', label: '高值器件', color: 'orange' },
          { value: 'key_component', label: '核心关键件', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'source_basis',
      allowNull: false,
      defaultValue: 'engineering_estimate',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '参考依据类型',
        'x-component': 'Select',
        enum: [
          { value: 'engineering_estimate', label: '工程估算', color: 'blue' },
          { value: 'market_public', label: '公开行情参考', color: 'cyan' },
          { value: 'target_budget', label: '立项目标预算', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'basis_ref',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '可追溯工程依据编号', 'x-component': 'Input' },
    },
    {
      type: 'integer',
      name: 'effective_year',
      allowNull: false,
      defaultValue: 2026,
      interface: 'integer',
      uiSchema: { type: 'number', title: '适用年度', 'x-component': 'InputNumber' },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: true,
      interface: 'textarea',
      uiSchema: { type: 'string', title: '工程估算说明（严禁含采购底价）', 'x-component': 'Input.TextArea' },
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
      defaultValue: 'PLM管理员',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护人角色', 'x-component': 'Input' },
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

export const rdPlmBomCostTargetsCollection = defineCollection({
  name: 'rd_plm_bom_cost_targets',
  title: 'PLM 整机 BOM 目标成本基线与风险快照',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_bom_cost_target_prod', fields: ['product_sap_code'], unique: true },
    { name: 'idx_rd_bom_cost_target_risk', fields: ['risk_score'] },
    { name: 'idx_rd_bom_cost_target_snap', fields: ['snapshot_at'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'product_sap_code',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '整机 SAP 料号', 'x-component': 'Input' },
    },
    {
      type: 'double',
      name: 'target_bom_cost_cny',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '整机目标成本基线 (CNY)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'source_basis',
      allowNull: true,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '基线依据类型',
        'x-component': 'Select',
        enum: [
          { value: 'engineering_estimate', label: '工程估算', color: 'blue' },
          { value: 'market_public', label: '公开行情参考', color: 'cyan' },
          { value: 'target_budget', label: '立项目标预算', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'basis_ref',
      allowNull: true,
      interface: 'input',
      uiSchema: { type: 'string', title: '可追溯立项/评审依据编号', 'x-component': 'Input' },
    },
    {
      type: 'double',
      name: 'last_rollup_cost_cny',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '最近卷算参考成本 (CNY)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'cost_coverage_pct',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '参考价覆盖率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'risk_score',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: 'BOM 健康总分 (0-100)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'single_source_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '单供无替代件数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'eol_part_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '停产/冻结件数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'ex_critical_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '防爆/安规锁件数', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'cbb_reuse_pct',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: 'CBB 复用率 (%)', 'x-component': 'InputNumber' },
    },
    {
      type: 'date',
      name: 'snapshot_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '快照保存时间', 'x-component': 'DatePicker' },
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
      defaultValue: 'PLM管理员',
      interface: 'input',
      uiSchema: { type: 'string', title: '维护人角色', 'x-component': 'Input' },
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

export const rdPlmCostSourceApprovalsCollection = defineCollection({
  name: 'rd_plm_cost_source_approvals',
  title: 'PLM 工程目标参考成本已批准来源台账',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_cost_source_ref', fields: ['basis_ref'], unique: true },
    { name: 'idx_rd_cost_source_sap_status', fields: ['target_type', 'sap_code', 'status'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'basis_ref',
      unique: true,
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '批准工程依据编号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'target_type',
      allowNull: false,
      defaultValue: 'part',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '适用对象类型',
        'x-component': 'Select',
        enum: [
          { value: 'part', label: '单料参考价', color: 'blue' },
          { value: 'bom', label: '整机目标基线', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'sap_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '绑定料号/整机料号', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'source_basis',
      allowNull: false,
      defaultValue: 'engineering_estimate',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '参考依据类型',
        'x-component': 'Select',
        enum: [
          { value: 'engineering_estimate', label: '工程估算', color: 'blue' },
          { value: 'market_public', label: '公开行情参考', color: 'cyan' },
          { value: 'target_budget', label: '立项目标预算', color: 'purple' },
        ],
      },
    },
    {
      type: 'double',
      name: 'approved_cost_cny',
      allowNull: false,
      interface: 'number',
      uiSchema: { type: 'number', title: '批准脱敏工程参考成本 (CNY)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'pending',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '审批状态',
        'x-component': 'Select',
        enum: [
          { value: 'pending', label: '待评审', color: 'warning' },
          { value: 'approved', label: '已批准', color: 'success' },
          { value: 'rejected', label: '已驳回', color: 'error' },
          { value: 'revoked', label: '已撤销', color: 'default' },
        ],
      },
    },
    {
      type: 'string',
      name: 'approved_by_name',
      allowNull: false,
      defaultValue: 'PLM管理员',
      interface: 'input',
      uiSchema: { type: 'string', title: '审批人角色', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'approved_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '批准时间', 'x-component': 'DatePicker' },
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

export const BOM_ROLLUP_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlmPartTargetCostsCollection,
  rdPlmBomCostTargetsCollection,
  rdPlmCostSourceApprovalsCollection,
];

export const BOM_ROLLUP_COLLECTION_NAMES = [
  'rd_plm_part_target_costs',
  'rd_plm_bom_cost_targets',
  'rd_plm_cost_source_approvals',
] as const;

/**
 * All three cost tables are excluded from direct `loggedIn` native REST `list`/`get`
 * so all engineering target cost access flows exclusively through RBAC-governed
 * `plmWorkbench:*` actions (preventing raw cost table dumps).
 */
export const BOM_ROLLUP_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_plm_part_target_costs',
  'rd_plm_bom_cost_targets',
  'rd_plm_cost_source_approvals',
] as const;

/**
 * Deterministic, 100% idempotent PostgreSQL DDL for BOM Target Cost Rollup & Risk Heatmap.
 * Every index identifier is strictly <= 60 bytes (max 28 bytes).
 */
export const BOM_ROLLUP_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_part_target_costs" (
  "id" BIGSERIAL PRIMARY KEY,
  "sap_code" VARCHAR(80) NOT NULL,
  "target_unit_cost_cny" DOUBLE PRECISION NOT NULL CHECK ("target_unit_cost_cny" >= 0 AND "target_unit_cost_cny" <= 1000000000 AND "target_unit_cost_cny" <> 'NaN'::double precision),
  "cost_tier" VARCHAR(32) NOT NULL DEFAULT 'medium',
  "source_basis" VARCHAR(32) NOT NULL DEFAULT 'engineering_estimate',
  "basis_ref" VARCHAR(120),
  "effective_year" INTEGER NOT NULL DEFAULT 2026,
  "notes" TEXT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_name" VARCHAR(160) NOT NULL DEFAULT 'PLM管理员',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "rd_plm_part_target_costs" ADD COLUMN IF NOT EXISTS "basis_ref" VARCHAR(120)`,
  `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rd_part_cost_finite') THEN ALTER TABLE "rd_plm_part_target_costs" ADD CONSTRAINT "chk_rd_part_cost_finite" CHECK ("target_unit_cost_cny" >= 0 AND "target_unit_cost_cny" <= 1000000000 AND "target_unit_cost_cny" <> 'NaN'::double precision); END IF; END $$`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_part_target_cost_code" ON "rd_plm_part_target_costs" ("sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_part_target_cost_tier" ON "rd_plm_part_target_costs" ("cost_tier")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_part_target_cost_year" ON "rd_plm_part_target_costs" ("effective_year")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_bom_cost_targets" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_sap_code" VARCHAR(80) NOT NULL,
  "target_bom_cost_cny" DOUBLE PRECISION CHECK ("target_bom_cost_cny" IS NULL OR ("target_bom_cost_cny" >= 0 AND "target_bom_cost_cny" <= 10000000000 AND "target_bom_cost_cny" <> 'NaN'::double precision)),
  "source_basis" VARCHAR(32),
  "basis_ref" VARCHAR(120),
  "last_rollup_cost_cny" DOUBLE PRECISION CHECK ("last_rollup_cost_cny" IS NULL OR ("last_rollup_cost_cny" >= 0 AND "last_rollup_cost_cny" <= 10000000000 AND "last_rollup_cost_cny" <> 'NaN'::double precision)),
  "cost_coverage_pct" DOUBLE PRECISION CHECK ("cost_coverage_pct" IS NULL OR ("cost_coverage_pct" >= 0 AND "cost_coverage_pct" <= 100 AND "cost_coverage_pct" <> 'NaN'::double precision)),
  "risk_score" INTEGER CHECK ("risk_score" IS NULL OR ("risk_score" >= 0 AND "risk_score" <= 100)),
  "single_source_count" INTEGER NOT NULL DEFAULT 0,
  "eol_part_count" INTEGER NOT NULL DEFAULT 0,
  "ex_critical_count" INTEGER NOT NULL DEFAULT 0,
  "cbb_reuse_pct" DOUBLE PRECISION CHECK ("cbb_reuse_pct" IS NULL OR ("cbb_reuse_pct" >= 0 AND "cbb_reuse_pct" <= 100 AND "cbb_reuse_pct" <> 'NaN'::double precision)),
  "snapshot_at" TIMESTAMPTZ,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_name" VARCHAR(160) NOT NULL DEFAULT 'PLM管理员',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "rd_plm_bom_cost_targets" ADD COLUMN IF NOT EXISTS "source_basis" VARCHAR(32)`,
  `ALTER TABLE "rd_plm_bom_cost_targets" ADD COLUMN IF NOT EXISTS "basis_ref" VARCHAR(120)`,
  `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rd_bom_cost_finite') THEN ALTER TABLE "rd_plm_bom_cost_targets" ADD CONSTRAINT "chk_rd_bom_cost_finite" CHECK ("target_bom_cost_cny" IS NULL OR ("target_bom_cost_cny" >= 0 AND "target_bom_cost_cny" <= 10000000000 AND "target_bom_cost_cny" <> 'NaN'::double precision)); END IF; END $$`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_bom_cost_target_prod" ON "rd_plm_bom_cost_targets" ("product_sap_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_cost_target_risk" ON "rd_plm_bom_cost_targets" ("risk_score")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bom_cost_target_snap" ON "rd_plm_bom_cost_targets" ("snapshot_at" DESC)`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_cost_source_approvals" (
  "id" BIGSERIAL PRIMARY KEY,
  "basis_ref" VARCHAR(80) NOT NULL,
  "target_type" VARCHAR(16) NOT NULL DEFAULT 'part',
  "sap_code" VARCHAR(80) NOT NULL,
  "source_basis" VARCHAR(32) NOT NULL DEFAULT 'engineering_estimate',
  "approved_cost_cny" DOUBLE PRECISION NOT NULL CHECK ("approved_cost_cny" >= 0 AND "approved_cost_cny" <= 10000000000 AND "approved_cost_cny" <> 'NaN'::double precision),
  "status" VARCHAR(24) NOT NULL DEFAULT 'pending',
  "approved_by_name" VARCHAR(160) NOT NULL DEFAULT 'PLM管理员',
  "approved_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_cost_source_ref" ON "rd_plm_cost_source_approvals" ("basis_ref")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_cost_source_sap_status" ON "rd_plm_cost_source_approvals" ("target_type", "sap_code", "status")`,
];

export function registerBomRollupCollections(db: Database): void {
  for (const def of BOM_ROLLUP_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureBomRollupTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = [...BOM_ROLLUP_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] BOM cost rollup tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
