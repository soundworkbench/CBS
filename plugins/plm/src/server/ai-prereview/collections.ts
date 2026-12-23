import { REVIEW_NODE_OPTIONS } from '../../shared/ai-prereview';
import { defineCollection, type CollectionOptions, type Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Wave 3C Lane H (Issue #55) — AI Pre-Review & One-Page Executive Brief Schema.
 * All PostgreSQL index names are strictly <= 60 bytes and 100% idempotent.
 *
 * Logical BIGINT References:
 * `project_id` and `actor_user_id` intentionally use logical BIGINT columns without
 * physical FOREIGN KEY / ON DELETE CASCADE constraints so immutable pre-review audit
 * snapshots survive upstream project archival or user deactivation.
 */

export const rdAiPrereviewRunsCollection = defineCollection({
  name: 'rd_ai_prereview_runs',
  title: 'AI 评审预审与高管简报留痕',
  createdAt: true,
  updatedAt: false,
  indexes: [
    {
      name: 'idx_rd_ai_prev_proj_stage',
      fields: ['project_id', 'stage_code'],
    },
    {
      name: 'idx_rd_ai_prev_code_stage',
      fields: ['project_code', 'stage_code'],
    },
    {
      name: 'idx_rd_ai_prev_verdict',
      fields: ['overall_verdict'],
    },
    {
      name: 'idx_rd_ai_prev_actor',
      fields: ['actor_user_id'],
    },
  ],
  fields: [
    {
      type: 'bigInt',
      name: 'project_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '研发项目逻辑主键 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'project_code',
      allowNull: false,
      interface: 'input',
      uiSchema: { type: 'string', title: '项目编号 / 工作项 ID', 'x-component': 'Input' },
    },
    {
      type: 'string',
      name: 'stage_code',
      allowNull: false,
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '评审阶段关口',
        'x-component': 'Select',
        enum: [
          ...REVIEW_NODE_OPTIONS,
          { value: 'CDCP', label: 'CDCP', color: 'blue' },
          { value: 'PDCP', label: 'PDCP', color: 'geekblue' },
          { value: 'TR1', label: 'TR1', color: 'cyan' },
          { value: 'TR2', label: 'TR2', color: 'cyan' },
          { value: 'TR3', label: 'TR3', color: 'purple' },
          { value: 'TR4', label: 'TR4', color: 'purple' },
          { value: 'TR4A', label: 'TR4A', color: 'orange' },
          { value: 'TR5', label: 'TR5', color: 'orange' },
          { value: 'TR6', label: 'TR6', color: 'green' },
          { value: 'GA', label: 'GA', color: 'green' },
        ],
      },
    },
    {
      type: 'string',
      name: 'run_mode',
      allowNull: false,
      defaultValue: 'deterministic_audit',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '预审运行模式',
        'x-component': 'Select',
        enum: [
          { value: 'deterministic_audit', label: '规则硬审计', color: 'blue' },
          { value: 'ai_assisted', label: 'AI 辅助预审', color: 'purple' },
        ],
      },
    },
    {
      type: 'string',
      name: 'overall_verdict',
      allowNull: false,
      defaultValue: 'conditional_pass',
      interface: 'select',
      uiSchema: {
        type: 'string',
        title: '总体预审结论',
        'x-component': 'Select',
        enum: [
          { value: 'pending', label: '待补核验', color: 'warning' },
          { value: 'failed', label: '评审不通过', color: 'error' },
          { value: 'ready', label: '预审通过', color: 'success' },
          { value: 'conditional_pass', label: '有条件通过', color: 'warning' },
          { value: 'veto_blocked', label: '一票否决不通过', color: 'error' },
        ],
      },
    },
    {
      type: 'integer',
      name: 'readiness_score',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '上会就绪分 (0-100)', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'veto_fail_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '一票否决未通过数', 'x-component': 'InputNumber' },
    },
    {
      type: 'integer',
      name: 'mandatory_missing_count',
      allowNull: false,
      defaultValue: 0,
      interface: 'integer',
      uiSchema: { type: 'number', title: '必交交付件缺失/阻断数', 'x-component': 'InputNumber' },
    },
    {
      type: 'jsonb',
      name: 'findings_json',
      allowNull: false,
      defaultValue: [],
      interface: 'json',
      uiSchema: { type: 'array', title: '带库表溯源的预审发现明细', 'x-component': 'Input.JSON' },
    },
    {
      type: 'jsonb',
      name: 'snapshot_json',
      allowNull: true,
      interface: 'json',
      uiSchema: { type: 'object', title: '六维核验与九条否决不可变快照', 'x-component': 'Input.JSON' },
    },
    {
      type: 'text',
      name: 'brief_markdown',
      allowNull: false,
      defaultValue: '',
      interface: 'textarea',
      uiSchema: { type: 'string', title: '一页纸高管评审简报 (Markdown)', 'x-component': 'Input.TextArea' },
    },
    {
      type: 'bigInt',
      name: 'actor_user_id',
      allowNull: true,
      interface: 'integer',
      uiSchema: { type: 'number', title: '发起评审人逻辑用户 ID', 'x-component': 'InputNumber' },
    },
    {
      type: 'string',
      name: 'actor_name',
      allowNull: false,
      defaultValue: 'PMO评审员',
      interface: 'input',
      uiSchema: { type: 'string', title: '发起评审人角色（零 PII）', 'x-component': 'Input' },
    },
    {
      type: 'date',
      name: 'created_at',
      allowNull: false,
      interface: 'datetime',
      uiSchema: { type: 'string', title: '预审执行时间', 'x-component': 'DatePicker' },
    },
  ],
});

export const AI_PREREVIEW_COLLECTIONS: readonly CollectionOptions[] = [
  rdAiPrereviewRunsCollection,
];

export const AI_PREREVIEW_COLLECTION_NAMES = ['rd_ai_prereview_runs'] as const;

/**
 * Security Redline: `rd_ai_prereview_runs` must be restricted from direct generic REST writes
 * and mutated only through the RBAC-enforced `aiPrereviewRun` action.
 */
export const AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES = ['rd_ai_prereview_runs'] as const;

export const AI_PREREVIEW_INDEX_NAMES = [
  'idx_rd_ai_prev_proj_stage',
  'idx_rd_ai_prev_code_stage',
  'idx_rd_ai_prev_verdict',
  'idx_rd_ai_prev_actor',
] as const;

/**
 * Deterministic, 100% idempotent PostgreSQL DDL for `rd_ai_prereview_runs`.
 * Every index identifier is strictly <= 60 bytes.
 * `project_id` and `actor_user_id` are logical BIGINT references (decoupled for immutable retention).
 */
export const AI_PREREVIEW_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_ai_prereview_runs" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT,
  "project_code" VARCHAR(120) NOT NULL,
  "stage_code" VARCHAR(16) NOT NULL,
  "run_mode" VARCHAR(32) NOT NULL DEFAULT 'deterministic_audit',
  "overall_verdict" VARCHAR(32) NOT NULL DEFAULT 'conditional_pass',
  "readiness_score" INTEGER NOT NULL DEFAULT 0 CHECK ("readiness_score" >= 0 AND "readiness_score" <= 100),
  "veto_fail_count" INTEGER NOT NULL DEFAULT 0,
  "mandatory_missing_count" INTEGER NOT NULL DEFAULT 0,
  "findings_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "snapshot_json" JSONB,
  "brief_markdown" TEXT NOT NULL DEFAULT '',
  "actor_user_id" BIGINT,
  "actor_name" VARCHAR(160) NOT NULL DEFAULT 'PMO评审员',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE IF EXISTS "rd_ai_prereview_runs" ADD COLUMN IF NOT EXISTS "snapshot_json" JSONB`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ai_prev_proj_stage" ON "rd_ai_prereview_runs" ("project_id", "stage_code", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ai_prev_code_stage" ON "rd_ai_prereview_runs" ("project_code", "stage_code", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ai_prev_verdict" ON "rd_ai_prereview_runs" ("overall_verdict", "created_at" DESC)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_ai_prev_actor" ON "rd_ai_prereview_runs" ("actor_user_id", "created_at" DESC)`,
];

export function registerAiPrereviewCollections(db: Database): void {
  for (const def of AI_PREREVIEW_COLLECTIONS) {
    if (!db.getCollection(def.name)) {
      db.collection(def);
    }
  }
}

export async function ensureAiPrereviewTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }

  const statements = [...AI_PREREVIEW_DDL_STATEMENTS];
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] AI Pre-Review tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
