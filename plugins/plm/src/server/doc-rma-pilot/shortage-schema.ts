// Private detail table. Reads and writes require access to the parent batch.
export const pilotShortageStatements = [
  `CREATE TABLE IF NOT EXISTS "rd_pilot_batch_shortages" (
  "id" BIGSERIAL PRIMARY KEY,
  "pilot_batch_id" BIGINT NOT NULL REFERENCES "rd_pilot_batches" ("id") ON DELETE CASCADE,
  "material_sap_code" VARCHAR(80) NOT NULL,
  "material_name" VARCHAR(160) NOT NULL DEFAULT '',
  "material_spec" VARCHAR(500) NOT NULL DEFAULT '',
  "required_qty" INTEGER NOT NULL CHECK ("required_qty" > 0),
  "shortage_qty" INTEGER NOT NULL CHECK ("shortage_qty" BETWEEN 0 AND "required_qty"),
  "is_blocking" BOOLEAN NOT NULL DEFAULT FALSE,
  "supply_status" VARCHAR(24) NOT NULL DEFAULT 'pending_po'
    CHECK ("supply_status" IN ('pending_po','in_transit','iqc_pending','arrived','substituted')),
  "po_number" VARCHAR(80) NOT NULL DEFAULT '',
  "eta_date" DATE,
  "follow_up_notes" TEXT NOT NULL DEFAULT '',
  "substitute_sap_code" VARCHAR(80),
  "substitute_name" VARCHAR(160),
  "substitute_note" TEXT,
  "linked_issue_id" BIGINT,
  "urge_count" INTEGER NOT NULL DEFAULT 0,
  "last_urged_at" TIMESTAMPTZ,
  "last_urged_by_name" VARCHAR(120),
  "last_urge_note" TEXT,
  "urge_history_json" JSONB NOT NULL DEFAULT '[]'::jsonb,
  "created_by_name" VARCHAR(120) NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`,
  `CREATE INDEX IF NOT EXISTS "idx_rd_pilot_shortages_batch" ON "rd_pilot_batch_shortages" ("pilot_batch_id")`,
] as const;
