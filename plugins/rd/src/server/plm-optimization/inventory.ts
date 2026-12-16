import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { runInTransaction } from '../bom-substitute/errors';
import { runPgSelect } from '../sap-plm-service';
import type { Actor } from '../plm-media/common';

const quantity = z.number().finite().nonnegative().max(1e15);
const plant = z.object({
  plant: z.string().regex(/^[A-Z0-9]{1,4}$/),
  total_stock_qty: quantity,
  unrestricted_qty: quantity.optional(),
  quality_qty: quantity.optional(),
}).strict();
const row = z.object({
  sap_code: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,79}$/),
  total_stock_qty: quantity,
  unrestricted_qty: quantity,
  quality_qty: quantity.default(0),
  plant_summary_json: z.array(plant).max(200).default([]),
  last_movement_date: z.string().date().nullable(),
  unit_cost: quantity.nullish(), stock_value: quantity.nullish(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullish(),
}).strict().refine(r => r.unrestricted_qty <= r.total_stock_qty - r.quality_qty + 1e-9 &&
  ((r.unit_cost == null && r.stock_value == null) || !!r.currency) &&
  new Set(r.plant_summary_json.map(p => p.plant)).size === r.plant_summary_json.length);
const batch = z.object({
  synced_at: z.string().datetime({ precision: null }).refine(t => Date.parse(t) <= Date.now() + 300000),
  items: z.array(row).min(1).max(1000),
}).strict().refine(b => new Set(b.items.map(r => r.sap_code)).size === b.items.length &&
  b.items.every(r => !r.last_movement_date || r.last_movement_date <= b.synced_at.slice(0,10)));

// Match the active-version rules in plm/bom-service. Orphaned rows and redline deletions
// must never make an unused part appear to have current demand.
export const activeBom = `SELECT r.id, r.bom_key, h.material AS parent,
  COALESCE(NULLIF(r.child_material,''),r.sap_code) AS component, r.qty, h.plant
  FROM rd_plm_bom_rows r JOIN rd_plm_bom_headers h ON h.bom_key=r.bom_key
  WHERE lower(trim(COALESCE(h.bom_version_status,''))) IN ('active','released','1','01','')
    AND r.diff_type IS DISTINCT FROM 'del' AND r.qty>0`;

export async function syncInventory(db: Database, actor: Actor, input: unknown) {
  const { items, synced_at } = batch.parse(input);
  return runInTransaction(db, async tx => {
    const [result] = await runPgSelect(db, `
      WITH incoming AS (
        SELECT x.*, ($2::timestamptz AT TIME ZONE 'UTC')::date - last_movement_date AS days
        FROM jsonb_to_recordset($1::jsonb) AS x(sap_code text,total_stock_qty numeric,
          unrestricted_qty numeric,quality_qty numeric,plant_summary_json jsonb,last_movement_date date,
          unit_cost numeric,stock_value numeric,currency text)
      ), usage AS (
        SELECT component, count(DISTINCT bom_key)::int AS n FROM (${activeBom}) b
        JOIN incoming ON incoming.sap_code=b.component GROUP BY component
      ), changed AS (
        INSERT INTO rd_plm_part_inventory AS i (sap_code,total_stock_qty,unrestricted_qty,quality_qty,
          plant_summary_json,last_movement_date,aging_days,aging_bucket,bom_usage_count,
          unit_cost,stock_value,currency,synced_at)
        SELECT sap_code,total_stock_qty,unrestricted_qty,quality_qty,plant_summary_json,last_movement_date,days,
          CASE WHEN days IS NULL THEN 'unknown' WHEN days>=365 THEN '365d'
            WHEN days>=180 THEN '180d' ELSE 'current' END, COALESCE(n,0),
          unit_cost,COALESCE(stock_value,unit_cost*total_stock_qty),currency,$2::timestamptz
        FROM incoming LEFT JOIN usage ON component=sap_code ORDER BY sap_code
        ON CONFLICT (sap_code) DO UPDATE SET
          total_stock_qty=excluded.total_stock_qty, unrestricted_qty=excluded.unrestricted_qty,
          quality_qty=excluded.quality_qty, plant_summary_json=excluded.plant_summary_json,
          last_movement_date=excluded.last_movement_date, aging_days=excluded.aging_days,
          aging_bucket=excluded.aging_bucket, bom_usage_count=excluded.bom_usage_count,
          unit_cost=excluded.unit_cost, stock_value=excluded.stock_value, currency=excluded.currency,
          synced_at=excluded.synced_at, lock_version=i.lock_version+1
        WHERE excluded.synced_at>i.synced_at OR (excluded.synced_at=i.synced_at
          AND excluded.bom_usage_count<>i.bom_usage_count AND
          (excluded.total_stock_qty,excluded.unrestricted_qty,excluded.quality_qty,excluded.plant_summary_json,
           excluded.last_movement_date,excluded.unit_cost,excluded.stock_value,excluded.currency)
          IS NOT DISTINCT FROM
          (i.total_stock_qty,i.unrestricted_qty,i.quality_qty,i.plant_summary_json,
           i.last_movement_date,i.unit_cost,i.stock_value,i.currency))
        RETURNING sap_code,lock_version
      ), logged AS (
        INSERT INTO rd_plm_part_audit_logs (sap_code,source,actor_user_id,actor_name,reason,
          lock_version_before,lock_version_after,after_json,"createdAt","updatedAt",changed_at)
        SELECT sap_code,'manual',$3,'库存同步','SAP 只读库存快照',lock_version-1,lock_version,
          jsonb_build_object('inventory_synced_at',$2::timestamptz),now(),now(),now() FROM changed RETURNING id
      ) SELECT count(*)::int AS updated FROM logged`, [JSON.stringify(items), synced_at, actor.userId], tx);
    return { received: items.length, updated: result.updated };
  });
}
