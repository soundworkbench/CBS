import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * 2D/ECAD Drawing Overlay Diff & Markup Collections.
 * All PostgreSQL index names are strictly <= 60 bytes, all FK columns use BIGINT,
 * and all DDL statements are 100% idempotent.
 */

export const rdPlm2dMarkupsCollection = defineCollection({
  name: 'rd_plm_2d_markups',
  title: '2D/ECAD 审图叠加批注',
  createdAt: true,
  updatedAt: true,
  indexes: [
    {
      name: 'idx_rd_2d_markups_files',
      fields: ['base_file_id', 'compare_file_id'],
    },
    {
      name: 'idx_rd_2d_markups_status_sev',
      fields: ['status', 'severity'],
    },
    {
      name: 'idx_rd_2d_markups_author',
      fields: ['author_user_id'],
    },
    {
      name: 'idx_rd_2d_markups_kind_page',
      fields: ['drawing_kind', 'page_number'],
    },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'base_file_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '基准图档 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'compare_file_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '对比图档 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'drawing_kind',
      allowNull: false,
      defaultValue: 'pdf_2d',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '图纸类型',
        'x-component': 'Select',
        enum: [
          { value: 'pdf_2d', label: 'PDF 2D 工程图', color: 'cyan' },
          { value: 'dxf_2d', label: 'DXF 2D 工程图', color: 'blue' },
          { value: 'ecad_sch', label: 'ECAD 原理图', color: 'purple' },
          { value: 'ecad_pcb', label: 'ECAD PCB 布局', color: 'geekblue' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'page_number',
      allowNull: false,
      defaultValue: 1,
      interface: 'integer',
      uiSchema: { type: 'number', title: '页码', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'x_ratio',
      allowNull: false,
      defaultValue: 0.5,
      interface: 'number',
      uiSchema: { type: 'number', title: 'X 相对坐标 (0..1)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'y_ratio',
      allowNull: false,
      defaultValue: 0.5,
      interface: 'number',
      uiSchema: { type: 'number', title: 'Y 相对坐标 (0..1)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'width_ratio',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '框选宽度比例 (0..1)', 'x-component': 'InputNumber' },
    },
    {
      type: 'double',
      name: 'height_ratio',
      allowNull: true,
      interface: 'number',
      uiSchema: { type: 'number', title: '框选高度比例 (0..1)', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'diff_layer',
      allowNull: false,
      defaultValue: 'overlay',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '所属比对图层',
        'x-component': 'Select',
        enum: [
          { value: 'overlay', label: '红蓝叠加层', color: 'blue' },
          { value: 'base_only', label: '仅基准版（红）', color: 'red' },
          { value: 'compare_only', label: '仅新版（蓝）', color: 'cyan' },
          { value: 'netlist_diff', label: '网表/位号差异层', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'severity',
      allowNull: false,
      defaultValue: 'minor',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '严重等级',
        'x-component': 'Select',
        enum: [
          { value: 'info', label: '提示', color: 'default' },
          { value: 'minor', label: '轻微', color: 'blue' },
          { value: 'major', label: '重要', color: 'warning' },
          { value: 'critical', label: '严重', color: 'error' },
        ],
      },
    },
    {
      type: 'string',
      name: 'title',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '批注标题', 'x-component': 'Input' },
    },
    {
      type: 'text',
      name: 'comment_text',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '审图批注详情', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'string',
      name: 'status',
      allowNull: false,
      defaultValue: 'open',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '批注状态',
        'x-component': 'Select',
        enum: [
          { value: 'open', label: '待处理', color: 'warning' },
          { value: 'resolved', label: '已解决', color: 'success' },
          { value: 'converted_defect', label: '已转缺陷', color: 'error' },
          { value: 'converted_ecr', label: '已转 ECR', color: 'blue' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'linked_defect_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联缺陷 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'linked_defect_table',
      allowNull: true,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '关联缺陷目标表',
        'x-component': 'Select',
        enum: [
          { value: 'rd_ipd_issues', label: 'IPD 统一问题池' },
          { value: 'rd_plm_quality_issues', label: 'PLM 质量 CAPA 台账' },
        ],
      },
    },
    {
      type: 'bigInt',
      name: 'linked_ecr_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '关联 ECR ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'author_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '批注人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'author_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '批注人角色/名称', 'x-component': 'Input' },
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
      type: 'date',
      name: 'created_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
    {
      type: 'date',
      name: 'updated_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '更新时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const rdPlmDiffSessionsCollection = defineCollection({
  name: 'rd_plm_diff_sessions',
  title: '2D/ECAD 两版比对会话与结构化差异摘要',
  createdAt: true,
  updatedAt: false,
  indexes: [
    {
      name: 'idx_rd_diff_sess_pair',
      fields: ['base_file_id', 'compare_file_id'],
    },
    {
      name: 'idx_rd_diff_sess_kind_time',
      fields: ['drawing_kind', 'created_at'],
    },
    {
      name: 'idx_rd_diff_sess_creator',
      fields: ['created_by_user_id'],
    },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'base_file_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '基准图档 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'bigInt',
      name: 'compare_file_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '对比图档 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'drawing_kind',
      allowNull: false,
      defaultValue: 'pdf_2d',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '图纸类型',
        'x-component': 'Select',
        enum: [
          { value: 'pdf_2d', label: 'PDF 2D 工程图', color: 'cyan' },
          { value: 'dxf_2d', label: 'DXF 2D 工程图', color: 'blue' },
          { value: 'ecad_sch', label: 'ECAD 原理图', color: 'purple' },
          { value: 'ecad_pcb', label: 'ECAD PCB 布局', color: 'geekblue' },
        ],
      },
    },
    {
      type: 'jsonb',
      name: 'diff_summary_json',
      allowNull: false,
      defaultValue: {},
      interface: 'json',
      uiSchema: { type: 'object', title: '结构化差异摘要 (JSON)', 'x-component': 'Input.JSON' },
    },
    {
      type: 'bigInt',
      name: 'created_by_user_id',
      allowNull: false,
      interface: 'integer',
      uiSchema: { type: 'number', title: '创建人用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'created_by_name',
      allowNull: false,
      defaultValue: '研发工程师',
      interface: 'input',
      uiSchema: { type: 'string', title: '创建人角色/名称', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: true,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '创建时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const DRAWING_DIFF_COLLECTIONS: readonly CollectionOptions[] = [
  rdPlm2dMarkupsCollection,
  rdPlmDiffSessionsCollection,
];

export const DRAWING_DIFF_COLLECTION_NAMES = [
  'rd_plm_2d_markups',
  'rd_plm_diff_sessions',
] as const;

/**
 * Both tables are excluded from direct `loggedIn` native REST `list`/`get` so
 * signoff-locked controlled drawings can never leak diff summaries or markups
 * bypassing `plmWorkbench:*` sign-before-download lock checks.
 */
export const DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES = [
  'rd_plm_2d_markups',
  'rd_plm_diff_sessions',
] as const;

export const RESTRICTED_REST_COLLECTION_NAMES = DRAWING_DIFF_RESTRICTED_REST_COLLECTION_NAMES;

export const DRAWING_DIFF_INDEX_NAMES = [
  'idx_rd_2d_markups_files',
  'idx_rd_2d_markups_status_sev',
  'idx_rd_2d_markups_author',
  'idx_rd_2d_markups_kind_page',
  'idx_rd_diff_sess_pair',
  'idx_rd_diff_sess_kind_time',
  'idx_rd_diff_sess_creator',
] as const;

export const DRAWING_DIFF_CONSTRAINT_NAMES = [
  'ck_rd_2d_mk_defect_pair',
  'fk_rd_2d_mk_base_file',
  'fk_rd_2d_mk_cmp_file',
  'fk_rd_2d_mk_ecr',
  'fk_rd_diff_sess_base',
  'fk_rd_diff_sess_cmp',
] as const;

export const DRAWING_DIFF_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_2d_markups" (
  "id" BIGSERIAL PRIMARY KEY,
  "base_file_id" BIGINT NOT NULL,
  "compare_file_id" BIGINT,
  "drawing_kind" VARCHAR(32) NOT NULL DEFAULT 'pdf_2d',
  "page_number" INTEGER NOT NULL DEFAULT 1,
  "x_ratio" DOUBLE PRECISION NOT NULL CHECK ("x_ratio" >= 0 AND "x_ratio" <= 1),
  "y_ratio" DOUBLE PRECISION NOT NULL CHECK ("y_ratio" >= 0 AND "y_ratio" <= 1),
  "width_ratio" DOUBLE PRECISION CHECK ("width_ratio" IS NULL OR ("width_ratio" >= 0 AND "width_ratio" <= 1)),
  "height_ratio" DOUBLE PRECISION CHECK ("height_ratio" IS NULL OR ("height_ratio" >= 0 AND "height_ratio" <= 1)),
  "diff_layer" VARCHAR(32) NOT NULL DEFAULT 'overlay',
  "severity" VARCHAR(16) NOT NULL DEFAULT 'minor',
  "title" VARCHAR(200) NOT NULL,
  "comment_text" TEXT NOT NULL DEFAULT '',
  "status" VARCHAR(32) NOT NULL DEFAULT 'open',
  "linked_defect_id" BIGINT,
  "linked_defect_table" VARCHAR(40),
  "linked_ecr_id" BIGINT,
  "author_user_id" BIGINT NOT NULL,
  "author_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "ck_rd_2d_mk_defect_pair" CHECK (
    ("linked_defect_id" IS NULL AND "linked_defect_table" IS NULL)
    OR (
      "linked_defect_id" IS NOT NULL
      AND "linked_defect_table" IS NOT NULL
      AND "linked_defect_table" IN ('rd_ipd_issues', 'rd_plm_quality_issues')
    )
  )
)`,
  `ALTER TABLE IF EXISTS "rd_plm_2d_markups" ADD COLUMN IF NOT EXISTS "linked_defect_table" VARCHAR(40)`,
  `DO $$ DECLARE v_def TEXT; BEGIN SELECT pg_get_constraintdef(c.oid) INTO v_def FROM pg_constraint c WHERE c.conname = 'ck_rd_2d_mk_defect_pair' AND c.conrelid = to_regclass('rd_plm_2d_markups'); IF v_def IS NULL OR position('LINKED_DEFECT_TABLE IS NOT NULL' IN upper(replace(v_def, '"', ''))) = 0 THEN ALTER TABLE "rd_plm_2d_markups" DROP CONSTRAINT IF EXISTS "ck_rd_2d_mk_defect_pair"; ALTER TABLE "rd_plm_2d_markups" ADD CONSTRAINT "ck_rd_2d_mk_defect_pair" CHECK (("linked_defect_id" IS NULL AND "linked_defect_table" IS NULL) OR ("linked_defect_id" IS NOT NULL AND "linked_defect_table" IS NOT NULL AND "linked_defect_table" IN ('rd_ipd_issues', 'rd_plm_quality_issues'))); END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_2d_mk_base_file') THEN ALTER TABLE "rd_plm_2d_markups" ADD CONSTRAINT "fk_rd_2d_mk_base_file" FOREIGN KEY ("base_file_id") REFERENCES "rd_plm_files" ("id") ON DELETE RESTRICT; END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_2d_mk_cmp_file') THEN ALTER TABLE "rd_plm_2d_markups" ADD CONSTRAINT "fk_rd_2d_mk_cmp_file" FOREIGN KEY ("compare_file_id") REFERENCES "rd_plm_files" ("id") ON DELETE SET NULL; END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_ecrs') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_2d_mk_ecr') THEN ALTER TABLE "rd_plm_2d_markups" ADD CONSTRAINT "fk_rd_2d_mk_ecr" FOREIGN KEY ("linked_ecr_id") REFERENCES "rd_plm_ecrs" ("id") ON DELETE SET NULL; END IF; END $$`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_2d_markups_files" ON "rd_plm_2d_markups" ("base_file_id", "compare_file_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_2d_markups_status_sev" ON "rd_plm_2d_markups" ("status", "severity")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_2d_markups_author" ON "rd_plm_2d_markups" ("author_user_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_2d_markups_kind_page" ON "rd_plm_2d_markups" ("drawing_kind", "page_number")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_diff_sessions" (
  "id" BIGSERIAL PRIMARY KEY,
  "base_file_id" BIGINT NOT NULL,
  "compare_file_id" BIGINT NOT NULL,
  "drawing_kind" VARCHAR(32) NOT NULL DEFAULT 'pdf_2d',
  "diff_summary_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" BIGINT NOT NULL,
  "created_by_name" VARCHAR(160) NOT NULL DEFAULT '研发工程师',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_diff_sess_base') THEN ALTER TABLE "rd_plm_diff_sessions" ADD CONSTRAINT "fk_rd_diff_sess_base" FOREIGN KEY ("base_file_id") REFERENCES "rd_plm_files" ("id") ON DELETE RESTRICT; END IF; END $$`,
  `DO $$ BEGIN IF to_regclass('rd_plm_files') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_rd_diff_sess_cmp') THEN ALTER TABLE "rd_plm_diff_sessions" ADD CONSTRAINT "fk_rd_diff_sess_cmp" FOREIGN KEY ("compare_file_id") REFERENCES "rd_plm_files" ("id") ON DELETE RESTRICT; END IF; END $$`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_diff_sess_pair" ON "rd_plm_diff_sessions" ("base_file_id", "compare_file_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_diff_sess_kind_time" ON "rd_plm_diff_sessions" ("drawing_kind", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_diff_sess_creator" ON "rd_plm_diff_sessions" ("created_by_user_id")`,
];

export function registerDrawingDiffCollections(db: Database): void {
  for (const def of DRAWING_DIFF_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureDrawingDiffTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...DRAWING_DIFF_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] 2D/ECAD drawing diff tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
