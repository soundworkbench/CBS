import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

export const CAPACITY_BASELINE_INDEX_NAMES = [
  'uq_rd_cap_dept_ym',
  'idx_rd_cap_ym',
  'uq_rd_sched_bl_proj_tag',
  'idx_rd_sched_bl_active_proj',
  'idx_rd_sched_bl_proj_active',
  'idx_rd_sched_bl_proj_code',
  'idx_rd_sched_bl_gate',
] as const;

export const rdDeptCapacityBudgetsCollection = defineCollection({
  name: 'rd_dept_capacity_budgets',
  title: '研发专业组月度 FTE 产能预算池',
  createdAt: true,
  updatedAt: true,
  indexes: [
    { name: 'uq_rd_cap_dept_ym', fields: ['dept_code', 'year_month'], unique: true },
    { name: 'idx_rd_cap_ym', fields: ['year_month'] },
  ],
  fields: [
    {
      type: 'string',
      name: 'dept_code',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '专业组编码',
        'x-component': 'Select',
        enum: [
          { value: 'measurement', label: '测量组' },
          { value: 'hardware', label: '硬件组' },
          { value: 'embedded', label: '嵌入式组' },
          { value: 'mechanical', label: '结构组' },
          { value: 'software', label: '软件与算法组' },
          { value: 'test_qa', label: '测试与质量组' },
          { value: 'pm_pmo', label: '项目管理(PMO)' },
        ],
      },
    },
    {
      type: 'string',
      name: 'dept_name',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '专业组名称', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'year_month',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '年月 (YYYY-MM)', 'x-component': 'Input' },
    },
    {
      type: 'double',
      name: 'headcount_fte',
      allowNull: false,
      interface: 'number',
      uiSchema: { type: 'number', title: '标准可用 FTE 人力', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'available_hours',
      allowNull: false,
      interface: 'number',
      uiSchema: { type: 'number', title: '月度可用总工时（小时）', 'x-component': 'InputNumber' },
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
      defaultValue: 'PMO管理员',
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

export const rdProjectScheduleBaselinesCollection = defineCollection({
  name: 'rd_project_schedule_baselines',
  title: '项目 PDCP/CDCP 计划基线冻结快照',
  createdAt: true,
  updatedAt: false,
  indexes: [
    { name: 'uq_rd_sched_bl_proj_tag', fields: ['project_id', 'baseline_tag'], unique: true },
    { name: 'idx_rd_sched_bl_proj_active', fields: ['project_id', 'is_active'] },
    { name: 'idx_rd_sched_bl_proj_code', fields: ['project_code'] },
    { name: 'idx_rd_sched_bl_gate', fields: ['gate_code'] },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'project_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联项目 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'project_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '项目编码', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'baseline_tag',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '基线版本标签', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'gate_code',
      allowNull: false,
      defaultValue: 'PDCP',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '冻结评审关口',
        'x-component': 'Select',
        enum: [
          { value: 'CDCP', label: 'CDCP 概念决策评审' },
          { value: 'PDCP', label: 'PDCP 计划决策评审' },
          { value: 'TR3', label: 'TR3 概要设计评审' },
          { value: 'TR4', label: 'TR4 模块与原型评审' },
        ],
      },
    },
    {
      type: 'jsonb',
      name: 'milestones_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '冻结节点计划日期快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'date',
      name: 'frozen_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '冻结时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'bigInt',
      name: 'frozen_by_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '冻结人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'frozen_by_name',
      allowNull: false,
      defaultValue: 'PMO管理员',
      interface: 'input',
      uiSchema: { type: 'string', title: '冻结角色称谓', 'x-component': 'Input' },
    },
    {
      type: 'boolean',
      name: 'is_active',
      allowNull: false,
      defaultValue: true,
      interface: 'checkbox',
      uiSchema: { type: 'boolean', title: '是否当前生效基线', 'x-component': 'Checkbox' },
    },
    {
      type: 'text',
      name: 'notes',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '冻结说明与变更依据', 'x-component': 'Input.TextArea' },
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

export const CAPACITY_BASELINE_COLLECTIONS: readonly CollectionOptions[] = [
  rdDeptCapacityBudgetsCollection,
  rdProjectScheduleBaselinesCollection,
];

export const CAPACITY_BASELINE_COLLECTION_NAMES = [
  'rd_dept_capacity_budgets',
  'rd_project_schedule_baselines',
] as const;

export const CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_dept_capacity_budgets',
  'rd_project_schedule_baselines',
] as const;

export const RESTRICTED_REST_COLLECTION_NAMES =
  CAPACITY_BASELINE_RESTRICTED_REST_COLLECTION_NAMES;

/**
 * 100% idempotent PostgreSQL DDL for `rd_dept_capacity_budgets` and `rd_project_schedule_baselines`.
 * - Every index/constraint/trigger name is strictly <= 60 bytes (max 27 bytes).
 * - Partial unique index `idx_rd_sched_bl_active_proj` guarantees at most 1 active baseline per project.
 * - Immutable history trigger `trg_rd_sched_bl_immutable` blocks DELETE and any content UPDATE
 *   (allowing ONLY `is_active` transition `TRUE -> FALSE` with all snapshot columns unchanged).
 * - Foreign key `fk_rd_sched_bl_project_id` is added idempotently ONLY when `rd_projects` exists
 *   in `current_schema()`, preserving non-public schema isolation.
 */
export const CAPACITY_BASELINE_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_dept_capacity_budgets" (
  "id" BIGSERIAL PRIMARY KEY,
  "dept_code" VARCHAR(32) NOT NULL,
  "dept_name" VARCHAR(120) NOT NULL,
  "year_month" VARCHAR(7) NOT NULL,
  "headcount_fte" DOUBLE PRECISION NOT NULL CHECK ("headcount_fte" > 0),
  "available_hours" DOUBLE PRECISION NOT NULL CHECK ("available_hours" > 0),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_name" VARCHAR(120) NOT NULL DEFAULT 'PMO管理员',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_cap_dept_ym" ON "rd_dept_capacity_budgets" ("dept_code", "year_month")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_cap_ym" ON "rd_dept_capacity_budgets" ("year_month")`,

  `CREATE TABLE IF NOT EXISTS "rd_project_schedule_baselines" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT NOT NULL,
  "project_code" VARCHAR(128) NOT NULL,
  "baseline_tag" VARCHAR(64) NOT NULL,
  "gate_code" VARCHAR(16) NOT NULL DEFAULT 'PDCP',
  "milestones_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "frozen_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "frozen_by_user_id" BIGINT NOT NULL,
  "frozen_by_name" VARCHAR(120) NOT NULL DEFAULT 'PMO管理员',
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "notes" TEXT NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_sched_bl_proj_tag" ON "rd_project_schedule_baselines" ("project_id", "baseline_tag")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "idx_rd_sched_bl_active_proj" ON "rd_project_schedule_baselines" ("project_id") WHERE "is_active" = TRUE`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sched_bl_proj_active" ON "rd_project_schedule_baselines" ("project_id", "is_active")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sched_bl_proj_code" ON "rd_project_schedule_baselines" ("project_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sched_bl_gate" ON "rd_project_schedule_baselines" ("gate_code")`,

  `DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema()
      AND c.relname = 'rd_projects'
      AND c.relkind IN ('r', 'p')
  )
  AND NOT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = current_schema()
      AND rel.relname = 'rd_project_schedule_baselines'
      AND con.conname = 'fk_rd_sched_bl_project_id'
  ) THEN
    ALTER TABLE "rd_project_schedule_baselines"
      ADD CONSTRAINT "fk_rd_sched_bl_project_id"
      FOREIGN KEY ("project_id")
      REFERENCES "rd_projects" ("id")
      ON DELETE RESTRICT;
  END IF;
END $$`,

  `CREATE OR REPLACE FUNCTION "fn_rd_sched_bl_immutable"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'rd_project_schedule_baselines rows are immutable and cannot be deleted'
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD."is_active" IS TRUE
       AND NEW."is_active" IS FALSE
       AND NEW."id" = OLD."id"
       AND NEW."project_id" = OLD."project_id"
       AND NEW."project_code" IS NOT DISTINCT FROM OLD."project_code"
       AND NEW."baseline_tag" IS NOT DISTINCT FROM OLD."baseline_tag"
       AND NEW."gate_code" IS NOT DISTINCT FROM OLD."gate_code"
       AND NEW."milestones_json" IS NOT DISTINCT FROM OLD."milestones_json"
       AND NEW."frozen_at" IS NOT DISTINCT FROM OLD."frozen_at"
       AND NEW."frozen_by_user_id" IS NOT DISTINCT FROM OLD."frozen_by_user_id"
       AND NEW."frozen_by_name" IS NOT DISTINCT FROM OLD."frozen_by_name"
       AND NEW."notes" IS NOT DISTINCT FROM OLD."notes"
       AND NEW."created_at" IS NOT DISTINCT FROM OLD."created_at"
       AND NEW."createdAt" IS NOT DISTINCT FROM OLD."createdAt"
       AND (to_jsonb(NEW) - ARRAY['is_active', 'updated_at', 'updatedAt'])
           IS NOT DISTINCT FROM
           (to_jsonb(OLD) - ARRAY['is_active', 'updated_at', 'updatedAt'])
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'rd_project_schedule_baselines snapshot content is immutable; only is_active true->false deactivation is permitted'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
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
      AND c.relname = 'rd_project_schedule_baselines'
      AND t.tgname = 'trg_rd_sched_bl_immutable'
      AND NOT t.tgisinternal
  ) THEN
    CREATE TRIGGER "trg_rd_sched_bl_immutable"
      BEFORE UPDATE OR DELETE ON "rd_project_schedule_baselines"
      FOR EACH ROW EXECUTE FUNCTION "fn_rd_sched_bl_immutable"();
  END IF;
END $$`,
];

export function buildCapacityBaselineDdlStatements(): string[] {
  return [...CAPACITY_BASELINE_DDL_STATEMENTS];
}

export function registerCapacityBaselineCollections(db: Database): void {
  for (const def of CAPACITY_BASELINE_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureCapacityBaselineTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildCapacityBaselineDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Capacity-Baseline tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
