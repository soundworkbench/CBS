import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * All Test Management index names — strictly <= 60 bytes.
 */
export const TEST_MGMT_INDEX_NAMES = [
  'uq_rd_test_suite_code',
  'idx_rd_test_suite_parent',
  'idx_rd_test_suite_line_tag',
  'uq_rd_test_case_code',
  'idx_rd_test_case_suite_st',
  'idx_rd_test_case_type_prio',
  'uq_rd_test_plan_code',
  'idx_rd_test_plan_proj_st',
  'idx_rd_test_plan_gate',
  'uq_rd_test_round_plan_no',
  'uq_rd_test_run_plan_round_case',
  'idx_rd_test_run_plan_round',
  'idx_rd_test_run_plan_res',
  'idx_rd_test_run_case_exec',
  'idx_rd_test_run_issue_id',
] as const;

/**
 * 100% idempotent PostgreSQL 16 DDL for native Test Management (`rd_test_*`).
 * All index names <= 60 bytes, safe across repeated restarts/upgrades.
 */
export const TEST_MGMT_DDL_STATEMENTS: readonly string[] = [
  // 1. rd_test_suites
  `CREATE TABLE IF NOT EXISTS "rd_test_suites" (
  "id" BIGSERIAL PRIMARY KEY,
  "suite_code" VARCHAR(64) NOT NULL,
  "parent_id" BIGINT,
  "name" VARCHAR(200) NOT NULL,
  "product_line" VARCHAR(128) NOT NULL DEFAULT '',
  "standard_tag" VARCHAR(64) NOT NULL DEFAULT '',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "created_by" VARCHAR(128) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_test_suite_code" ON "rd_test_suites" ("suite_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_suite_parent" ON "rd_test_suites" ("parent_id", "sort_order")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_suite_line_tag" ON "rd_test_suites" ("product_line", "standard_tag")`,

  // 2. rd_test_cases
  `CREATE TABLE IF NOT EXISTS "rd_test_cases" (
  "id" BIGSERIAL PRIMARY KEY,
  "case_code" VARCHAR(64) NOT NULL,
  "suite_id" BIGINT,
  "title" VARCHAR(255) NOT NULL,
  "case_type" VARCHAR(32) NOT NULL DEFAULT 'functional',
  "priority" VARCHAR(16) NOT NULL DEFAULT 'P1',
  "status" VARCHAR(24) NOT NULL DEFAULT 'active',
  "preconditions" TEXT NOT NULL DEFAULT '',
  "steps_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "linked_req_ids" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "owner_role" VARCHAR(128) NOT NULL DEFAULT '测试工程师',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by" VARCHAR(128) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_test_case_code" ON "rd_test_cases" ("case_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_case_suite_st" ON "rd_test_cases" ("suite_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_case_type_prio" ON "rd_test_cases" ("case_type", "priority")`,

  `ALTER TABLE "rd_test_cases"
    ADD COLUMN IF NOT EXISTS "source" VARCHAR(32) NOT NULL DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS "project_id" VARCHAR(128),
    ADD COLUMN IF NOT EXISTS "deleted_at" TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS "deleted_by_user_id" VARCHAR(128)`,

  // 3. rd_test_plans
  `CREATE TABLE IF NOT EXISTS "rd_test_plans" (
  "id" BIGSERIAL PRIMARY KEY,
  "plan_code" VARCHAR(64) NOT NULL,
  "project_id" VARCHAR(128) NOT NULL DEFAULT '',
  "stage" VARCHAR(32) NOT NULL DEFAULT 'DVT',
  "test_type" VARCHAR(64) NOT NULL DEFAULT 'functional',
  "name" VARCHAR(255) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'draft',
  "owner_role" VARCHAR(128) NOT NULL DEFAULT '测试负责人',
  "planned_start" VARCHAR(32),
  "planned_end" VARCHAR(32),
  "review_gate_key" VARCHAR(128),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by" VARCHAR(128) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_test_plan_code" ON "rd_test_plans" ("plan_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_plan_proj_st" ON "rd_test_plans" ("project_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_plan_gate" ON "rd_test_plans" ("project_id", "review_gate_key")`,

  `ALTER TABLE "rd_test_plans"
    ADD COLUMN IF NOT EXISTS "owner_user_id" VARCHAR(128),
    ADD COLUMN IF NOT EXISTS "owner_name" VARCHAR(128),
    ADD COLUMN IF NOT EXISTS "hw_version" VARCHAR(64) DEFAULT '',
    ADD COLUMN IF NOT EXISTS "fw_version" VARCHAR(64) DEFAULT '',
    ADD COLUMN IF NOT EXISTS "sw_version" VARCHAR(64) DEFAULT '',
    ADD COLUMN IF NOT EXISTS "archived_at" TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS "archived_prev_status" VARCHAR(24),
    ADD COLUMN IF NOT EXISTS "current_round" INTEGER NOT NULL DEFAULT 1`,

  // 4. Preserve the original round of plans created before this migration.
  `CREATE TABLE IF NOT EXISTS "rd_test_plan_rounds" (
    "id" BIGSERIAL PRIMARY KEY,
    "plan_id" BIGINT NOT NULL,
    "round_no" INTEGER NOT NULL CHECK ("round_no" > 0),
    "name" VARCHAR(64),
    "scope" VARCHAR(32) CHECK ("scope" IN ('failed_blocked', 'all')),
    "hw_version" VARCHAR(64),
    "fw_version" VARCHAR(64),
    "sw_version" VARCHAR(64),
    "change_note" TEXT,
    "started_at" TIMESTAMPTZ,
    "created_by" VARCHAR(128),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_test_round_plan_no" ON "rd_test_plan_rounds" ("plan_id", "round_no")`,
  // db.sync() can create both NOT NULL timestamps without SQL defaults.
  `ALTER TABLE "rd_test_plan_rounds"
    ALTER COLUMN "created_at" SET DEFAULT NOW(),
    ALTER COLUMN "updated_at" SET DEFAULT NOW()`,
  `INSERT INTO "rd_test_plan_rounds"
    ("plan_id", "round_no", "name", "scope", "hw_version", "fw_version", "sw_version",
     "change_note", "started_at", "created_by", "created_at", "updated_at")
    SELECT p."id", 1, '第 1 轮', 'all',
      COALESCE(p."hw_version", ''), COALESCE(p."fw_version", ''), COALESCE(p."sw_version", ''),
      '', COALESCE(p."created_at", NOW()), COALESCE(p."created_by", ''),
      COALESCE(p."created_at", NOW()), COALESCE(p."updated_at", p."created_at", NOW())
    FROM "rd_test_plans" p WHERE NOT EXISTS
      (SELECT 1 FROM "rd_test_plan_rounds" r WHERE r.plan_id = p.id AND r.round_no = 1)
    ON CONFLICT (plan_id, round_no) DO NOTHING`,

  // 5. rd_test_plan_runs
  `CREATE TABLE IF NOT EXISTS "rd_test_plan_runs" (
  "id" BIGSERIAL PRIMARY KEY,
  "plan_id" BIGINT NOT NULL,
  "case_id" BIGINT NOT NULL,
  "case_code" VARCHAR(64) NOT NULL,
  "case_title" VARCHAR(255) NOT NULL,
  "suite_name" VARCHAR(200) NOT NULL DEFAULT '',
  "result" VARCHAR(24) NOT NULL DEFAULT 'untested',
  "actual_note" TEXT NOT NULL DEFAULT '',
  "linked_issue_id" BIGINT,
  "linked_issue_code" VARCHAR(64),
  "executed_by" VARCHAR(128),
  "executed_at" TIMESTAMPTZ,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `ALTER TABLE "rd_test_plan_runs"
    ADD COLUMN IF NOT EXISTS "round_no" INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS "step_results_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS "evidence_attachment_ids" JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_test_run_plan_round_case" ON "rd_test_plan_runs" ("plan_id", "round_no", "case_id")`,
  `DROP INDEX IF EXISTS "uq_rd_test_run_plan_case"`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_run_plan_round" ON "rd_test_plan_runs" ("plan_id", "round_no")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_run_plan_res" ON "rd_test_plan_runs" ("plan_id", "result")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_run_case_exec" ON "rd_test_plan_runs" ("case_id", "executed_at")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_test_run_issue_id" ON "rd_test_plan_runs" ("linked_issue_id")`,
];

export function buildTestMgmtDdlStatements(): string[] {
  return [...TEST_MGMT_DDL_STATEMENTS];
}

export async function ensureTestMgmtTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildTestMgmtDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Test Management tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
