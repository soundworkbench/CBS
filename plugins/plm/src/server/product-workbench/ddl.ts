import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * All Product Workbench index names — strictly <= 60 bytes.
 */
export const PRODUCT_WORKBENCH_INDEX_NAMES = [
  'uq_rd_prod_code',
  'uq_rd_prod_plan_id',
  'idx_rd_prod_ont_id',
  'idx_rd_prod_line_stage',
  'uq_rd_prod_ver_code',
  'idx_rd_prod_ver_track',
  'uq_rd_prod_proj_link',
  'idx_rd_prod_proj_item',
  'idx_rd_prod_proj_prod',
  'uq_rd_lead_attr_key',
  'idx_rd_lead_attr_src',
  'idx_rd_lead_attr_tgt',
  'idx_rd_comm_sim_prod',
  'idx_rd_comm_sim_plr',
  'uq_rd_gap_act_idemp',
  'idx_rd_gap_act_plr',
  'idx_rd_gap_act_prod',
  'uq_rd_data_gap_key',
  'idx_rd_data_gap_domain',
] as const;

export const PRODUCT_WORKBENCH_DDL_STATEMENTS: readonly string[] = [
  // 1. rd_products
  `CREATE TABLE IF NOT EXISTS "rd_products" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_code" VARCHAR(128) NOT NULL,
  "lifecycle_kind" VARCHAR(24) NOT NULL DEFAULT 'candidate',
  "lifecycle_stage" VARCHAR(32) NOT NULL DEFAULT 'planning',
  "planning_line_code" VARCHAR(128),
  "planning_product_id" VARCHAR(128),
  "ontology_entity_id" VARCHAR(128),
  "primary_sap_code" VARCHAR(128),
  "display_name" VARCHAR(255) NOT NULL,
  "eol_date" VARCHAR(32),
  "eol_replacement_product_id" BIGINT,
  "quality_health_override" VARCHAR(32),
  "owner_role" VARCHAR(128) NOT NULL DEFAULT '产品经理',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_code" ON "rd_products" ("product_code")`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_plan_id" ON "rd_products" ("planning_product_id") WHERE "planning_product_id" IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_ont_id" ON "rd_products" ("ontology_entity_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_line_stage" ON "rd_products" ("planning_line_code", "lifecycle_stage")`,

  // 2. rd_product_versions
  `CREATE TABLE IF NOT EXISTS "rd_product_versions" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_id" BIGINT NOT NULL,
  "version_code" VARCHAR(128) NOT NULL,
  "version_track" VARCHAR(24) NOT NULL DEFAULT 'in_dev',
  "status" VARCHAR(24) NOT NULL DEFAULT 'draft',
  "bom_key" VARCHAR(128),
  "bom_plant" VARCHAR(64),
  "frozen_baseline_no" VARCHAR(128),
  "launch_date" VARCHAR(32),
  "target_ga_date" VARCHAR(32),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_ver_code" ON "rd_product_versions" ("product_id", "version_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_ver_track" ON "rd_product_versions" ("product_id", "version_track", "status")`,

  // 3. rd_product_project_links (Explicit N:M Bridge — NEVER auto-match by name/code)
  `CREATE TABLE IF NOT EXISTS "rd_product_project_links" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_id" BIGINT NOT NULL,
  "project_work_item_id" VARCHAR(128) NOT NULL,
  "target_version_id" BIGINT,
  "link_role" VARCHAR(32) NOT NULL DEFAULT 'primary_delivery',
  "is_primary" BOOLEAN NOT NULL DEFAULT FALSE,
  "linked_by_user_id" VARCHAR(128) NOT NULL DEFAULT '',
  "linked_by_role" VARCHAR(128) NOT NULL DEFAULT '',
  "note" TEXT NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_proj_link" ON "rd_product_project_links" ("product_id", "project_work_item_id", COALESCE("target_version_id", 0))`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_proj_item" ON "rd_product_project_links" ("project_work_item_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_proj_prod" ON "rd_product_project_links" ("product_id")`,

  // 4. rd_product_lead_attributions (Dedicated Non-Additive Pro-Device Lead Attribution)
  `CREATE TABLE IF NOT EXISTS "rd_product_lead_attributions" (
  "id" BIGSERIAL PRIMARY KEY,
  "source_product_id" BIGINT NOT NULL,
  "source_version_id" BIGINT,
  "review_window" VARCHAR(16) NOT NULL DEFAULT 'day_90',
  "target_pro_product_id" BIGINT NOT NULL,
  "qualified_leads_count" INTEGER,
  "converted_orders_count" INTEGER,
  "attributed_pipeline_k" DOUBLE PRECISION,
  "attributed_booked_rev_k" DOUBLE PRECISION,
  "attribution_rule" VARCHAR(64) NOT NULL DEFAULT 'assist_non_additive',
  "verification_status" VARCHAR(24) NOT NULL DEFAULT 'pending_verify',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_lead_attr_key" ON "rd_product_lead_attributions" ("source_product_id", COALESCE("source_version_id", 0), "review_window", "target_pro_product_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lead_attr_src" ON "rd_product_lead_attributions" ("source_product_id", "review_window")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_lead_attr_tgt" ON "rd_product_lead_attributions" ("target_pro_product_id")`,

  // 5. rd_commercial_simulations (Physically Isolated What-If / Simulation Table)
  `CREATE TABLE IF NOT EXISTS "rd_commercial_simulations" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_id" BIGINT NOT NULL,
  "product_version_id" BIGINT,
  "base_plr_id" BIGINT,
  "scenario_name" VARCHAR(160) NOT NULL,
  "assumptions_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "simulated_metrics_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_by_user_id" VARCHAR(128) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_comm_sim_prod" ON "rd_commercial_simulations" ("product_id", "product_version_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_comm_sim_plr" ON "rd_commercial_simulations" ("base_plr_id")`,

  // 6. rd_metric_gap_actions (Atomic Transactional Idempotent Closed Loop)
  `CREATE TABLE IF NOT EXISTS "rd_metric_gap_actions" (
  "id" BIGSERIAL PRIMARY KEY,
  "idempotency_key" VARCHAR(160) NOT NULL,
  "plr_id" BIGINT NOT NULL,
  "product_id" BIGINT,
  "product_version_id" BIGINT,
  "metric_key" VARCHAR(128) NOT NULL,
  "target_value" DOUBLE PRECISION,
  "actual_value" DOUBLE PRECISION,
  "gap_summary" TEXT NOT NULL DEFAULT '',
  "requirement_id" BIGINT,
  "verification_task_id" BIGINT,
  "assignee_user_id" VARCHAR(128) NOT NULL,
  "status" VARCHAR(24) NOT NULL DEFAULT 'open',
  "verification_round" INTEGER NOT NULL DEFAULT 1,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" VARCHAR(128) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_gap_act_idemp" ON "rd_metric_gap_actions" ("idempotency_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gap_act_plr" ON "rd_metric_gap_actions" ("plr_id", "status")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_gap_act_prod" ON "rd_metric_gap_actions" ("product_id", "metric_key")`,

  // 7. rd_data_gap_registry
  `CREATE TABLE IF NOT EXISTS "rd_data_gap_registry" (
  "id" BIGSERIAL PRIMARY KEY,
  "metric_key" VARCHAR(128) NOT NULL,
  "metric_label" VARCHAR(160) NOT NULL,
  "domain" VARCHAR(48) NOT NULL DEFAULT 'commercial',
  "is_financial" BOOLEAN NOT NULL DEFAULT FALSE,
  "source_system" VARCHAR(128) NOT NULL DEFAULT '',
  "source_field" VARCHAR(255) NOT NULL DEFAULT '',
  "definition" TEXT NOT NULL DEFAULT '',
  "owner_role" VARCHAR(128) NOT NULL DEFAULT '',
  "status" VARCHAR(32) NOT NULL DEFAULT 'not_connected',
  "gap_description" TEXT NOT NULL DEFAULT '',
  "integration_plan_status" VARCHAR(64) NOT NULL DEFAULT 'planned',
  "probe_table" VARCHAR(128),
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_user_id" VARCHAR(128) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_data_gap_key" ON "rd_data_gap_registry" ("metric_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_data_gap_domain" ON "rd_data_gap_registry" ("domain", "status")`,
];

export const SSOT_TREE_IMAGE_INDEX_NAMES = [
  'idx_rd_prod_fam_ser',
  'uq_rd_prod_fam_code',
  'idx_rd_prod_fam_line',
  'uq_rd_prod_ser_key',
  'idx_rd_prod_ser_fam',
  'idx_rd_prod_img_code',
  'uq_rd_prod_img_primary',
  'idx_rd_prod_img_sha',
] as const;

export const SSOT_TREE_IMAGE_DDL_STATEMENTS: readonly string[] = [
  // Additive 4-level Product Tree & metadata columns on rd_products
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "family_code" VARCHAR(64)`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "series_key" VARCHAR(128)`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "maturity_code" VARCHAR(16)`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "tags_json" JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "note" TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "specs_json" JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "counterparts_json" JSONB NOT NULL DEFAULT '[]'::jsonb`,
  `ALTER TABLE "rd_products" ADD COLUMN IF NOT EXISTS "sort_order" INTEGER NOT NULL DEFAULT 0`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_fam_ser" ON "rd_products" ("planning_line_code", "family_code", "series_key")`,

  // 8. rd_product_families (Level 2: Canonical Line -> Family)
  `CREATE TABLE IF NOT EXISTS "rd_product_families" (
  "id" BIGSERIAL PRIMARY KEY,
  "canonical_line_code" VARCHAR(16) NOT NULL CHECK ("canonical_line_code" IN ('L1','L2','L3','L4','L5')),
  "family_code" VARCHAR(64) NOT NULL,
  "display_name" VARCHAR(200) NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'active',
  "note" TEXT NOT NULL DEFAULT '',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "source_origin" VARCHAR(32) NOT NULL DEFAULT 'rd_ssot',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_fam_code" ON "rd_product_families" ("family_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_fam_line" ON "rd_product_families" ("canonical_line_code", "sort_order")`,

  // 9. rd_product_series (Level 3 optional: Family -> Series?)
  `CREATE TABLE IF NOT EXISTS "rd_product_series" (
  "id" BIGSERIAL PRIMARY KEY,
  "canonical_line_code" VARCHAR(16) NOT NULL CHECK ("canonical_line_code" IN ('L1','L2','L3','L4','L5')),
  "family_code" VARCHAR(64) NOT NULL,
  "series_key" VARCHAR(128) NOT NULL,
  "display_name" VARCHAR(200) NOT NULL,
  "status" VARCHAR(32) NOT NULL DEFAULT 'active',
  "in_research" BOOLEAN NOT NULL DEFAULT FALSE,
  "note" TEXT NOT NULL DEFAULT '',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "source_origin" VARCHAR(32) NOT NULL DEFAULT 'rd_ssot',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_ser_key" ON "rd_product_series" ("series_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_ser_fam" ON "rd_product_series" ("family_code", "sort_order")`,

  // 10. rd_product_images (Controlled Product Image Storage — ZERO external URLs, strict MIME/magic-byte)
  `CREATE TABLE IF NOT EXISTS "rd_product_images" (
  "id" BIGSERIAL PRIMARY KEY,
  "product_code" VARCHAR(128) NOT NULL,
  "product_id" BIGINT,
  "image_role" VARCHAR(24) NOT NULL DEFAULT 'primary' CHECK ("image_role" IN ('primary', 'gallery', 'diagram')),
  "is_primary" BOOLEAN NOT NULL DEFAULT FALSE,
  "storage_key" VARCHAR(255) NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  "mime_type" VARCHAR(32) NOT NULL CHECK ("mime_type" IN ('image/png', 'image/jpeg', 'image/webp', 'image/avif')),
  "byte_size" INTEGER NOT NULL CHECK ("byte_size" > 0 AND "byte_size" <= 5242880),
  "width_px" INTEGER,
  "height_px" INTEGER,
  "alt_text" VARCHAR(200) NOT NULL DEFAULT '',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "uploaded_by_user_id" VARCHAR(128) NOT NULL DEFAULT '',
  "uploaded_by_role" VARCHAR(128) NOT NULL DEFAULT '',
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "deleted_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_img_code" ON "rd_product_images" ("product_code", "sort_order") WHERE "deleted_at" IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_prod_img_primary" ON "rd_product_images" ("product_code") WHERE "is_primary" = TRUE AND "deleted_at" IS NULL`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_prod_img_sha" ON "rd_product_images" ("sha256")`,
];

export function buildProductWorkbenchDdlStatements(): string[] {
  return [...PRODUCT_WORKBENCH_DDL_STATEMENTS, ...SSOT_TREE_IMAGE_DDL_STATEMENTS];
}

export function buildSsotTreeImageDdlStatements(): string[] {
  return [...SSOT_TREE_IMAGE_DDL_STATEMENTS];
}

export async function ensureProductWorkbenchTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildProductWorkbenchDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Product-Workbench tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
