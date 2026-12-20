import type { Database } from '@nocobase/database';

// Internal delivery and risk history, accessible only through the bridge actions.
export const QMS_PRIVATE_TABLES: readonly string[] = [
  'rd_qms_escalation_events', 'rd_plm_supplier_risks',
];

const statements = [
  `ALTER TABLE rd_plm_quality_issues
    ADD COLUMN IF NOT EXISTS source varchar(32) NOT NULL DEFAULT 'rd_test',
    ADD COLUMN IF NOT EXISTS linked_capa_no varchar(80),
    ADD COLUMN IF NOT EXISTS capa_closed_at timestamptz,
    ADD COLUMN IF NOT EXISTS capa_closure_summary text,
    ADD COLUMN IF NOT EXISTS capa_idempotency_key varchar(128)`,
  `DO $$
   BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_constraint
       WHERE conrelid = 'rd_plm_quality_issues'::regclass AND conname = 'ck_rd_qi_source') THEN
       ALTER TABLE rd_plm_quality_issues ADD CONSTRAINT ck_rd_qi_source
         CHECK (source IN ('rd_test','production','customer_rma'));
     END IF;
   END $$;`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_qi_capa_key ON rd_plm_quality_issues (capa_idempotency_key)`,
  `CREATE TABLE IF NOT EXISTS rd_qms_escalation_events (
    id bigserial PRIMARY KEY,
    escalation_key varchar(128) NOT NULL UNIQUE,
    issue_id bigint NOT NULL,
    issue_code text NOT NULL,
    source text NOT NULL CHECK (source IN ('rd_test','production','customer_rma')),
    severity text NOT NULL,
    target_flow text NOT NULL CHECK (target_flow IN ('8d','capa')),
    reason text NOT NULL,
    status text NOT NULL DEFAULT 'pending_qms_sync' CHECK (status IN ('pending_qms_sync','synced','failed')),
    linked_capa_no varchar(80),
    created_by text NOT NULL,
    created_at timestamptz(3) NOT NULL DEFAULT now(),
    UNIQUE (issue_code, target_flow)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rd_qms_events_since ON rd_qms_escalation_events (created_at, id)`,
  `CREATE TABLE IF NOT EXISTS rd_plm_supplier_risks (
    id bigserial PRIMARY KEY,
    idempotency_key varchar(128) NOT NULL UNIQUE,
    supplier_code varchar(80) NOT NULL,
    supplier_name varchar(200) NOT NULL,
    part_sap_code varchar(80),
    risk_level text NOT NULL CHECK (risk_level IN ('normal','watch','restricted','frozen')),
    freeze_preferred boolean NOT NULL DEFAULT false,
    scar_no varchar(80),
    reason text NOT NULL,
    reported_by text NOT NULL,
    expires_at timestamptz,
    active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_risk_current
    ON rd_plm_supplier_risks (supplier_code, COALESCE(part_sap_code, '')) WHERE active`,
  `CREATE INDEX IF NOT EXISTS idx_rd_risk_part ON rd_plm_supplier_risks (part_sap_code, active)`,
];

export async function ensureQmsBridgeSchema(db: Database) {
  await db.sequelize.transaction(async transaction => {
    for (const sql of statements) await db.sequelize.query(sql, { transaction });
  });
}
