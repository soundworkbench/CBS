import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * All GTM PostgreSQL index names — strictly <= 63 bytes (max 26 bytes).
 */
export const GTM_INDEX_NAMES = [
  'uq_rd_gtm_lp_plan_code',
  'idx_rd_gtm_lp_proj_node',
  'idx_rd_gtm_lp_status_gate',
  'idx_rd_gtm_vp_proj_node',
  'idx_rd_gtm_vp_type_status',
  'uq_rd_gtm_sk_kit_code',
  'idx_rd_gtm_sk_proj_node',
  'idx_rd_gtm_sk_type_status',
  'idx_rd_gtm_fo_proj_node',
  'idx_rd_gtm_fo_line_stage',
  'idx_rd_gtm_fo_type_outcome',
] as const;

/**
 * All GTM PostgreSQL CHECK constraint names — strictly <= 63 bytes (max 23 bytes).
 */
export const GTM_CONSTRAINT_NAMES = [
  'chk_gtm_lp_tier',
  'chk_gtm_lp_gate',
  'chk_gtm_lp_status',
  'chk_gtm_lp_score',
  'chk_gtm_lp_lock_ver',
  'chk_gtm_vp_type',
  'chk_gtm_vp_status',
  'chk_gtm_vp_lock_ver',
  'chk_gtm_sk_type',
  'chk_gtm_sk_audience',
  'chk_gtm_sk_approval',
  'chk_gtm_sk_internal_faq',
  'chk_gtm_sk_word_cnt',
  'chk_gtm_sk_lock_ver',
  'chk_gtm_fo_type',
  'chk_gtm_fo_slot',
  'chk_gtm_fo_stage',
  'chk_gtm_fo_outcome',
  'chk_gtm_fo_lock_ver',
] as const;

export const GTM_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_gtm_launch_plans" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT,
  "product_tree_node_id" VARCHAR(128),
  "plan_code" VARCHAR(64) NOT NULL,
  "title" VARCHAR(255) NOT NULL,
  "product_line" VARCHAR(128) NOT NULL,
  "launch_tier" VARCHAR(32) NOT NULL DEFAULT 'tier2_major',
  "target_ga_date" VARCHAR(32),
  "ipd_gate_anchor" VARCHAR(32) NOT NULL DEFAULT 'PDCP',
  "readiness_items_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "readiness_score" INTEGER NOT NULL DEFAULT 0,
  "blocking_count" INTEGER NOT NULL DEFAULT 0,
  "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" VARCHAR(64) NOT NULL,
  "updated_by_user_id" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_gtm_lp_tier" CHECK ("launch_tier" IN ('tier1_flagship', 'tier2_major', 'tier3_update')),
  CONSTRAINT "chk_gtm_lp_gate" CHECK ("ipd_gate_anchor" IN ('CDCP', 'PDCP', 'TR4A', 'TR5', 'LDCP_GA')),
  CONSTRAINT "chk_gtm_lp_status" CHECK ("status" IN ('draft', 'active', 'ready_for_ga', 'launched', 'archived')),
  CONSTRAINT "chk_gtm_lp_score" CHECK ("readiness_score" >= 0 AND "readiness_score" <= 100 AND "blocking_count" >= 0),
  CONSTRAINT "chk_gtm_lp_lock_ver" CHECK ("lock_version" >= 1)
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gtm_lp_plan_code" ON "rd_gtm_launch_plans" ("plan_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_lp_proj_node" ON "rd_gtm_launch_plans" ("project_id", "product_tree_node_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_lp_status_gate" ON "rd_gtm_launch_plans" ("status", "ipd_gate_anchor")`,

  `CREATE TABLE IF NOT EXISTS "rd_gtm_value_propositions" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT,
  "product_tree_node_id" VARCHAR(128),
  "item_type" VARCHAR(32) NOT NULL DEFAULT 'ffab_card',
  "title" VARCHAR(255) NOT NULL,
  "target_segment" VARCHAR(160) NOT NULL,
  "appeals_scores_json" JSONB,
  "ffab_json" JSONB,
  "battlecard_json" JSONB,
  "status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_gtm_vp_type" CHECK ("item_type" IN ('appeals_profile', 'ffab_card', 'battlecard')),
  CONSTRAINT "chk_gtm_vp_status" CHECK ("status" IN ('draft', 'verified', 'archived')),
  CONSTRAINT "chk_gtm_vp_lock_ver" CHECK ("lock_version" >= 1)
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_vp_proj_node" ON "rd_gtm_value_propositions" ("project_id", "product_tree_node_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_vp_type_status" ON "rd_gtm_value_propositions" ("item_type", "status")`,

  `CREATE TABLE IF NOT EXISTS "rd_gtm_sales_kits" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT,
  "product_tree_node_id" VARCHAR(128),
  "kit_code" VARCHAR(64) NOT NULL,
  "kit_type" VARCHAR(32) NOT NULL,
  "target_roles_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "title" VARCHAR(255) NOT NULL,
  "summary_content" TEXT NOT NULL DEFAULT '',
  "word_count" INTEGER NOT NULL DEFAULT 0,
  "audience_scope" VARCHAR(32) NOT NULL DEFAULT 'internal_only',
  "external_share_allowed" BOOLEAN NOT NULL DEFAULT FALSE,
  "version_label" VARCHAR(32) NOT NULL DEFAULT 'v1.0',
  "approval_status" VARCHAR(32) NOT NULL DEFAULT 'draft',
  "created_by_user_id" VARCHAR(64) NOT NULL,
  "reviewer_user_id" VARCHAR(64),
  "published_at" TIMESTAMPTZ,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_gtm_sk_type" CHECK ("kit_type" IN ('one_pager', 'presales_deck', 'config_quote', 'sales_playbook', 'internal_faq', 'case_study')),
  CONSTRAINT "chk_gtm_sk_audience" CHECK ("audience_scope" IN ('internal_only', 'channel', 'customer')),
  CONSTRAINT "chk_gtm_sk_approval" CHECK ("approval_status" IN ('draft', 'in_review', 'published', 'superseded')),
  CONSTRAINT "chk_gtm_sk_internal_faq" CHECK ("kit_type" <> 'internal_faq' OR ("audience_scope" = 'internal_only' AND "external_share_allowed" = FALSE)),
  CONSTRAINT "chk_gtm_sk_word_cnt" CHECK ("word_count" >= 0),
  CONSTRAINT "chk_gtm_sk_lock_ver" CHECK ("lock_version" >= 1)
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gtm_sk_kit_code" ON "rd_gtm_sales_kits" ("kit_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_sk_proj_node" ON "rd_gtm_sales_kits" ("project_id", "product_tree_node_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_sk_type_status" ON "rd_gtm_sales_kits" ("kit_type", "approval_status")`,

  `CREATE TABLE IF NOT EXISTS "rd_gtm_first_orders" (
  "id" BIGSERIAL PRIMARY KEY,
  "project_id" BIGINT,
  "product_tree_node_id" VARCHAR(128),
  "record_type" VARCHAR(32) NOT NULL DEFAULT 'lighthouse_order',
  "order_slot" VARCHAR(16),
  "customer_segment_label" VARCHAR(200) NOT NULL,
  "funnel_stage" VARCHAR(32) NOT NULL DEFAULT 'target_customer',
  "is_existing_customer" BOOLEAN NOT NULL DEFAULT TRUE,
  "outcome" VARCHAR(24) NOT NULL DEFAULT 'in_progress',
  "win_loss_reasons_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "product_line" VARCHAR(128) NOT NULL,
  "shelf_promotion_recommended" BOOLEAN NOT NULL DEFAULT FALSE,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" VARCHAR(64) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW(),
  CONSTRAINT "chk_gtm_fo_type" CHECK ("record_type" IN ('lighthouse_order', 'win_loss_review')),
  CONSTRAINT "chk_gtm_fo_slot" CHECK (("record_type" = 'win_loss_review' AND "order_slot" IS NULL) OR ("record_type" = 'lighthouse_order' AND ("order_slot" IS NULL OR "order_slot" IN ('1', '2', '3', 'scale')))),
  CONSTRAINT "chk_gtm_fo_stage" CHECK ("funnel_stage" IN ('target_customer', 'validation_proto', 'first_three_lighthouse', 'scale_replication')),
  CONSTRAINT "chk_gtm_fo_outcome" CHECK ("outcome" IN ('in_progress', 'won', 'lost')),
  CONSTRAINT "chk_gtm_fo_lock_ver" CHECK ("lock_version" >= 1)
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_fo_proj_node" ON "rd_gtm_first_orders" ("project_id", "product_tree_node_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_fo_line_stage" ON "rd_gtm_first_orders" ("product_line", "funnel_stage")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gtm_fo_type_outcome" ON "rd_gtm_first_orders" ("record_type", "outcome")`,
];

export function buildGtmDdlStatements(): string[] {
  return [...GTM_DDL_STATEMENTS];
}

export async function ensureGtmTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildGtmDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] GTM Hub tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
