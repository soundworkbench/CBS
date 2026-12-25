import type { Database } from '@nocobase/database';
import { isPostgresDb } from '../sap-plm-service';

/**
 * Private SQL DDL for SAP Rectification weekly read-only audit findings & scan runs.
 * Strictly additive, idempotent, rollback-safe, and all index names are <= 55 bytes.
 * Deliberately NOT exposed to generic NocoBase REST CRUD; all access passes through
 * RBAC-guarded `plmWorkbench:sapRectificationList` / `sapRectificationScan`.
 */
export const SAP_RECTIFICATION_INDEX_NAMES = [
  'uq_rd_sap_rect_finding_key',
  'idx_rd_sap_rect_status_sev',
  'idx_rd_sap_rect_parent_sap',
  'idx_rd_sap_rect_child_sap',
  'idx_rd_sap_rect_resolved_at',
  'uq_rd_sap_rect_run_id',
  'idx_rd_sap_rect_run_finished',
] as const;

export const SAP_RECTIFICATION_DDL_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS "rd_plm_sap_rectifications" (
  "id" BIGSERIAL PRIMARY KEY,
  "finding_key" VARCHAR(220) NOT NULL,
  "category" VARCHAR(40) NOT NULL CHECK ("category" IN (
    'qty_1000x',
    'self_reference',
    'unit_mismatch',
    'obsolete_child_in_active_bom',
    'duplicate_or_single_source'
  )),
  "severity" VARCHAR(8) NOT NULL CHECK ("severity" IN ('P0', 'P1')),
  "status" VARCHAR(16) NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'resolved')),
  "parent_sap" VARCHAR(80),
  "parent_name" VARCHAR(300),
  "child_sap" VARCHAR(80),
  "child_name" VARCHAR(300),
  "summary" TEXT NOT NULL,
  "detail_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "first_detected_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "resolved_at" TIMESTAMPTZ,
  "last_scan_run_id" VARCHAR(80) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_sap_rect_finding_key" ON "rd_plm_sap_rectifications" ("finding_key")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_rect_status_sev" ON "rd_plm_sap_rectifications" ("status", "severity", "category")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_rect_parent_sap" ON "rd_plm_sap_rectifications" ("parent_sap")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_rect_child_sap" ON "rd_plm_sap_rectifications" ("child_sap")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_rect_resolved_at" ON "rd_plm_sap_rectifications" ("resolved_at")`,

  `CREATE TABLE IF NOT EXISTS "rd_plm_sap_rectification_runs" (
  "id" BIGSERIAL PRIMARY KEY,
  "run_id" VARCHAR(80) NOT NULL,
  "trigger_source" VARCHAR(24) NOT NULL DEFAULT 'manual' CHECK ("trigger_source" IN ('scheduled', 'manual')),
  "started_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "finished_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "duration_ms" INTEGER NOT NULL DEFAULT 0 CHECK ("duration_ms" >= 0),
  "total_findings" INTEGER NOT NULL DEFAULT 0 CHECK ("total_findings" >= 0),
  "open_findings" INTEGER NOT NULL DEFAULT 0 CHECK ("open_findings" >= 0),
  "newly_detected" INTEGER NOT NULL DEFAULT 0 CHECK ("newly_detected" >= 0),
  "reopened_count" INTEGER NOT NULL DEFAULT 0 CHECK ("reopened_count" >= 0),
  "auto_resolved" INTEGER NOT NULL DEFAULT 0 CHECK ("auto_resolved" >= 0),
  "category_counts_json" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "uq_rd_sap_rect_run_id" ON "rd_plm_sap_rectification_runs" ("run_id")`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_sap_rect_run_finished" ON "rd_plm_sap_rectification_runs" ("finished_at" DESC)`,
];

export async function ensureSapRectificationSchema(
  db: Database,
  logger?: { info?(...args: unknown[]): void; warn?(...args: unknown[]): void },
): Promise<{ executed: number }> {
  if (!isPostgresDb(db) || !db.sequelize || typeof db.sequelize.query !== 'function') {
    return { executed: 0 };
  }
  for (const sql of SAP_RECTIFICATION_DDL_STATEMENTS) {
    await db.sequelize.query(sql);
  }
  logger?.info?.(
    `[@soundworkbench/plugin-plm] SAP rectification tables ensured (${SAP_RECTIFICATION_DDL_STATEMENTS.length} idempotent DDL statements)`,
  );
  return { executed: SAP_RECTIFICATION_DDL_STATEMENTS.length };
}
