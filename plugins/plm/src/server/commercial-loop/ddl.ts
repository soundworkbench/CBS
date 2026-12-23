import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * All commercial-loop index names — strictly <= 60 bytes (max 24 bytes).
 */
export const COMMERCIAL_LOOP_INDEX_NAMES = [
  'uq_rd_bizcase_proj_scen',
  'idx_rd_bizcase_proj_id',
  'idx_rd_bizcase_status',
  'idx_rd_bizcase_prod_id',
  'uq_rd_rm_dep_pair',
  'idx_rd_rm_dep_upstream',
  'idx_rd_rm_dep_downstream',
  'idx_rd_rm_dep_status',
  'uq_rd_plr_proj_win',
  'idx_rd_plr_bizcase',
  'idx_rd_plr_verdict',
  'idx_rd_plr_prod_id',
] as const;

export const COMMERCIAL_LOOP_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_business_cases" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT,
  "project_code" VARCHAR(64) NOT NULL,
  "product_line" VARCHAR(128) NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "scenario" VARCHAR(16) NOT NULL DEFAULT 'base',
  "discount_rate_pct" DOUBLE PRECISION NOT NULL DEFAULT 10,
  "rd_capex_k" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "rd_opex_k" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "yearly_plan_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "npv_k" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "irr_pct" DOUBLE PRECISION,
  "payback_months" DOUBLE PRECISION,
  "gross_margin_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(128) NOT NULL DEFAULT 'PDT经理',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_bizcase_proj_scen" ON "rd_business_cases" ("project_code", "scenario")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bizcase_proj_id" ON "rd_business_cases" ("project_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bizcase_status" ON "rd_business_cases" ("status", "product_line")`,

  `CREATE TABLE IF NOT EXISTS "rd_roadmap_dependencies" (
  "id" BIGSERIAL PRIMARY KEY,
  "upstream_project_id" BIGINT NOT NULL,
  "upstream_milestone" VARCHAR(128) NOT NULL,
  "downstream_project_id" BIGINT NOT NULL,
  "downstream_milestone" VARCHAR(128) NOT NULL,
  "dependency_type" VARCHAR(32) NOT NULL DEFAULT 'finish_to_start',
  "lag_days" INTEGER NOT NULL DEFAULT 0,
  "risk_level" VARCHAR(16) NOT NULL DEFAULT 'medium',
  "status" VARCHAR(16) NOT NULL DEFAULT 'active',
  "notes" TEXT,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(128) NOT NULL DEFAULT 'PDT经理',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_rm_dep_pair" ON "rd_roadmap_dependencies" ("upstream_project_id", "upstream_milestone", "downstream_project_id", "downstream_milestone")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rm_dep_upstream" ON "rd_roadmap_dependencies" ("upstream_project_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rm_dep_downstream" ON "rd_roadmap_dependencies" ("downstream_project_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_rm_dep_status" ON "rd_roadmap_dependencies" ("status", "risk_level")`,

  `CREATE TABLE IF NOT EXISTS "rd_post_launch_reviews" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT NOT NULL,
  "business_case_id" BIGINT,
  "review_window" VARCHAR(16) NOT NULL DEFAULT 'day_90',
  "planned_revenue_k" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "actual_revenue_k" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "planned_margin_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "actual_margin_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "variance_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "verdict" VARCHAR(24) NOT NULL DEFAULT 'on_track',
  "lessons_learned_md" TEXT NOT NULL DEFAULT '',
  "action_items_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_name" VARCHAR(128) NOT NULL DEFAULT 'PDT经理',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_plr_proj_win" ON "rd_post_launch_reviews" ("project_id", "review_window")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plr_bizcase" ON "rd_post_launch_reviews" ("business_case_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plr_verdict" ON "rd_post_launch_reviews" ("verdict")`,

  // Wave 1B additive nullable product links & 90-day actuals columns (NULL = 未接入, NEVER coerce NULL to 0)
  `ALTER TABLE IF EXISTS "rd_business_cases" ADD COLUMN IF NOT EXISTS "product_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_business_cases" ADD COLUMN IF NOT EXISTS "product_version_id" BIGINT`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_bizcase_prod_id" ON "rd_business_cases" ("product_id", "product_version_id")`,

  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "record_mode" VARCHAR(24) NOT NULL DEFAULT 'actual'`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "product_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "product_version_id" BIGINT`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "planned_units" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_units" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_activated_units" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_net_revenue_k" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_gross_margin_pct" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_rd_investment_k" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_gtm_investment_k" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "planned_sub_conversion_pct" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_paid_subscribers" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_sub_conversion_pct" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_recognized_sub_rev_k" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "actual_arr_k" DOUBLE PRECISION`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "data_completeness_status" VARCHAR(24) NOT NULL DEFAULT 'unconnected'`,
  `ALTER TABLE IF EXISTS "rd_post_launch_reviews" ADD COLUMN IF NOT EXISTS "evidence_source_json" JSONB NOT NULL DEFAULT '{}'::jsonb`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_plr_prod_id" ON "rd_post_launch_reviews" ("product_id", "product_version_id")`,
];

export function buildCommercialLoopDdlStatements(): string[] {
  return [...COMMERCIAL_LOOP_DDL_STATEMENTS];
}

export async function ensureCommercialLoopTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildCommercialLoopDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Commercial-Loop tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
