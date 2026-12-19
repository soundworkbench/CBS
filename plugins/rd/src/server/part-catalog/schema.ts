import type { Database } from '@nocobase/database';

export const CATALOG_DDL = [
  `CREATE TABLE IF NOT EXISTS rd_plm_part_specs (
    id bigserial PRIMARY KEY, sap_code varchar(80) NOT NULL, revision integer NOT NULL,
    taxonomy_standard text NOT NULL CHECK (taxonomy_standard IN ('digikey_v4','gb_iso_mech','whole_machine')),
    category_path text NOT NULL, manufacturer text, mpn text, package_case text, mounting_type text,
    rohs_status text, lifecycle_status text NOT NULL CHECK (lifecycle_status IN ('Active','NRND','Obsolete','LastTimeBuy','Unknown')),
    operating_temp text, datasheet_url text, catalog_photo_url text,
    parameters_json jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(parameters_json)='array'),
    spec_normalized text NOT NULL, cleansing_status text NOT NULL CHECK (cleansing_status IN ('pending','pending_review','external_draft','approved','conflict')),
    cleansing_source text NOT NULL CHECK (cleansing_source IN ('digikey_v4','mouser','lcsc','rule','manual')),
    provider_part_id text, cleansing_confidence double precision NOT NULL CHECK (cleansing_confidence BETWEEN 0 AND 1),
    conflicts_json jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(conflicts_json)='array'),
    input_hash char(64) NOT NULL, proposed_by text NOT NULL, approved_by text, approved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(), lock_version integer NOT NULL DEFAULT 1,
    superseded_at timestamptz, UNIQUE(sap_code,revision),
    CHECK (cleansing_status <> 'approved' OR (approved_by IS NOT NULL AND proposed_by <> approved_by
      AND approved_at IS NOT NULL AND cleansing_confidence >= 0.95 AND conflicts_json='[]'::jsonb))
  )`,
  `DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='rd_plm_part_specs'::regclass
      AND conname='rd_plm_part_specs_cleansing_status_check'
      AND position('pending_review' IN pg_get_constraintdef(oid))=0) THEN
      ALTER TABLE rd_plm_part_specs DROP CONSTRAINT rd_plm_part_specs_cleansing_status_check,
        ADD CONSTRAINT rd_plm_part_specs_cleansing_status_check
        CHECK (cleansing_status IN ('pending','pending_review','external_draft','approved','conflict'));
    END IF;
  END $$`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_part_spec_draft ON rd_plm_part_specs(sap_code)
    WHERE superseded_at IS NULL AND cleansing_status <> 'approved'`,
  `CREATE UNIQUE INDEX IF NOT EXISTS uq_rd_part_spec_current ON rd_plm_part_specs(sap_code)
    WHERE superseded_at IS NULL AND cleansing_status = 'approved'`,
  'CREATE INDEX IF NOT EXISTS ix_rd_part_spec_status ON rd_plm_part_specs(cleansing_status,sap_code) WHERE superseded_at IS NULL',
  `CREATE TABLE IF NOT EXISTS rd_plm_catalog_cache (
    provider text NOT NULL, normalized_query_key text NOT NULL, payload_json jsonb NOT NULL,
    etag text, expires_at timestamptz NOT NULL, PRIMARY KEY(provider,normalized_query_key)
  )`,
];

export async function ensurePartCatalog(db: Database) {
  for (const sql of CATALOG_DDL) await db.sequelize.query(sql);
}
