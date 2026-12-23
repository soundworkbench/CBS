import type { Database } from '@nocobase/database';

export const OPTIMIZATION_DDL = [
  `CREATE TABLE IF NOT EXISTS rd_plm_part_inventory (
    sap_code varchar(80) PRIMARY KEY,
    total_stock_qty numeric NOT NULL CHECK (total_stock_qty >= 0),
    unrestricted_qty numeric NOT NULL CHECK (unrestricted_qty >= 0),
    quality_qty numeric NOT NULL CHECK (quality_qty >= 0),
    plant_summary_json jsonb NOT NULL CHECK (jsonb_typeof(plant_summary_json)='array'),
    last_movement_date date, aging_days integer CHECK (aging_days >= 0),
    aging_bucket text NOT NULL CHECK (aging_bucket IN ('unknown','current','180d','365d')),
    bom_usage_count integer NOT NULL CHECK (bom_usage_count >= 0),
    unit_cost numeric CHECK (unit_cost >= 0), stock_value numeric CHECK (stock_value >= 0),
    currency varchar(3), synced_at timestamptz NOT NULL,
    data_source text NOT NULL DEFAULT 'sap_live' CHECK (data_source='sap_live'),
    lock_version integer NOT NULL DEFAULT 1,
    CHECK (unrestricted_qty + quality_qty <= total_stock_qty)
  )`,
  `CREATE INDEX IF NOT EXISTS ix_rd_inventory_age ON rd_plm_part_inventory(aging_days DESC,sap_code)
    WHERE total_stock_qty > 0`,
  `CREATE TABLE IF NOT EXISTS rd_plm_part_normalization_decisions (
    id bigserial PRIMARY KEY, cluster_key text NOT NULL, sap_code varchar(80) NOT NULL,
    preferred_sap_code varchar(80) NOT NULL, decision text NOT NULL CHECK (decision IN ('Preferred','NRND')),
    spec_revision integer NOT NULL, lock_version integer NOT NULL, actor_user_id text NOT NULL,
    decided_at timestamptz NOT NULL DEFAULT now(), UNIQUE (sap_code,lock_version),
    CHECK ((decision='Preferred') = (sap_code=preferred_sap_code))
  )`,
  `CREATE TABLE IF NOT EXISTS rd_plm_deadstock_actions (
    id bigserial PRIMARY KEY, sap_code varchar(80) NOT NULL, inventory_version integer NOT NULL,
    bom_row_id bigint NOT NULL, primary_sap_code varchar(80) NOT NULL, parent_sap_code varchar(80) NOT NULL,
    substitute_id bigint NOT NULL UNIQUE, actor_user_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (primary_sap_code <> sap_code)
  )`,
];

export async function ensurePlmOptimization(db: Database) {
  for (const sql of OPTIMIZATION_DDL) await db.sequelize.query(sql);
}
