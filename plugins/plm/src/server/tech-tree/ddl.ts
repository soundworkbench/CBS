import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * All Tech Tree SSOT index names — strictly <= 60 bytes.
 */
export const TECH_TREE_INDEX_NAMES = [
  'uq_rd_tt_node_code',
  'idx_rd_tt_node_parent',
  'idx_rd_tt_node_domain',
  'idx_rd_tt_node_trl',
  'uq_rd_tt_plat_code',
  'uq_rd_tt_link_edge',
  'idx_rd_tt_link_src',
  'idx_rd_tt_link_tgt',
  'idx_rd_tt_audit_ent',
] as const;

export const TECH_TREE_DDL_STATEMENTS: readonly string[] = [
  // 1. rd_tech_tree_nodes (3-level: domain -> technology -> subtechnology)
  `CREATE TABLE IF NOT EXISTS "rd_tech_tree_nodes" (
  "id" BIGSERIAL PRIMARY KEY,
  "node_code" VARCHAR(80) NOT NULL,
  "node_kind" VARCHAR(24) NOT NULL CHECK ("node_kind" IN ('domain', 'technology', 'subtechnology')),
  "parent_code" VARCHAR(80),
  "domain_code" VARCHAR(80) NOT NULL,
  "display_name" VARCHAR(200) NOT NULL,
  "statuses_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "trl_tech_code" VARCHAR(80),
  "owner_role" VARCHAR(120) NOT NULL DEFAULT '研发架构师',
  "summary" TEXT NOT NULL DEFAULT '',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "source_origin" VARCHAR(32) NOT NULL DEFAULT 'rd_ssot',
  "archived_at" TIMESTAMPTZ,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_tt_node_code" ON "rd_tech_tree_nodes" ("node_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tt_node_parent" ON "rd_tech_tree_nodes" ("parent_code", "sort_order")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tt_node_domain" ON "rd_tech_tree_nodes" ("domain_code", "node_kind")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tt_node_trl" ON "rd_tech_tree_nodes" ("trl_tech_code") WHERE "trl_tech_code" IS NOT NULL`,

  // 2. rd_tech_tree_platforms (Technology Platforms grouping core technologies)
  `CREATE TABLE IF NOT EXISTS "rd_tech_tree_platforms" (
  "id" BIGSERIAL PRIMARY KEY,
  "platform_code" VARCHAR(80) NOT NULL,
  "display_name" VARCHAR(200) NOT NULL,
  "technical_scope" TEXT NOT NULL DEFAULT '',
  "owner_role" VARCHAR(120) NOT NULL DEFAULT '系统架构师',
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "source_origin" VARCHAR(32) NOT NULL DEFAULT 'rd_ssot',
  "archived_at" TIMESTAMPTZ,
  "lock_version" INTEGER NOT NULL DEFAULT 1,
  "updated_by_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW(),
  "updatedAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_tt_plat_code" ON "rd_tech_tree_platforms" ("platform_code")`,

  // 3. rd_tech_tree_links (Typed edges: platform_tech, tech_product, tech_cbb)
  `CREATE TABLE IF NOT EXISTS "rd_tech_tree_links" (
  "id" BIGSERIAL PRIMARY KEY,
  "link_type" VARCHAR(32) NOT NULL CHECK ("link_type" IN ('platform_tech', 'tech_product', 'tech_cbb')),
  "source_code" VARCHAR(128) NOT NULL,
  "target_code" VARCHAR(128) NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "created_by_user_id" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_tt_link_edge" ON "rd_tech_tree_links" ("link_type", "source_code", "target_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tt_link_src" ON "rd_tech_tree_links" ("link_type", "source_code")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tt_link_tgt" ON "rd_tech_tree_links" ("link_type", "target_code")`,

  // 4. rd_tech_tree_audits (Transactional Audit Trail)
  `CREATE TABLE IF NOT EXISTS "rd_tech_tree_audits" (
  "id" BIGSERIAL PRIMARY KEY,
  "entity_type" VARCHAR(32) NOT NULL,
  "entity_code" VARCHAR(128) NOT NULL,
  "action_type" VARCHAR(32) NOT NULL,
  "before_json" JSONB,
  "after_json" JSONB,
  "actor_user_id" BIGINT,
  "actor_role" VARCHAR(120) NOT NULL DEFAULT '',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "createdAt" TIMESTAMPTZ DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_tt_audit_ent" ON "rd_tech_tree_audits" ("entity_type", "entity_code", "created_at")`,
];

export function buildTechTreeDdlStatements(): string[] {
  return [...TECH_TREE_DDL_STATEMENTS];
}

export async function ensureTechTreeTables(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number; statements: string[] }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0, statements: [] };
  }
  const statements = buildTechTreeDdlStatements();
  for (const sql of statements) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] Tech Tree SSOT tables ensured (${statements.length} idempotent DDL statements)`,
  );
  return { executed: statements.length, statements };
}
