import type { Database } from '@nocobase/database';
import { shanghaiDay } from '../../shared/ipd/calendarDay';
import type { PilotBatchRecord } from '../../shared/doc-rma-pilot';

export const openShortage = "shortage_qty > 0 AND supply_status NOT IN ('arrived','substituted')";

export async function attachShortageSummary(db: Database, batches: PilotBatchRecord[]) {
  const ids = batches.filter(batch => !batch.voided_at).map(batch => batch.id);
  const byBatch = new Map<number, Record<string, unknown>>();
  if (ids.length) {
    // The least-covered material limits full kits. Round once after scaling to the batch plan.
    const [rows] = await db.sequelize.query(`SELECT pilot_batch_id, COUNT(*) AS shortage_count,
      COUNT(*) FILTER (WHERE is_blocking) AS blocking_shortage_count,
      COUNT(*) FILTER (WHERE eta_date < $2::date) AS overdue_shortage_count,
      MAX(eta_date)::text AS latest_eta_date,
      MIN(FLOOR((required_qty - shortage_qty)::numeric * b.planned_qty / required_qty)) AS kitable_qty
      FROM rd_pilot_batch_shortages s JOIN rd_pilot_batches b ON b.id = s.pilot_batch_id
      WHERE pilot_batch_id = ANY($1::bigint[]) AND b.voided_at IS NULL AND ${openShortage}
      GROUP BY pilot_batch_id`, { bind: [ids, shanghaiDay(Date.now())] });
    for (const row of rows) byBatch.set(Number(row.pilot_batch_id), row);
  }
  let blockingShortageBatchCount = 0;
  for (const batch of batches) {
    const summary = byBatch.get(batch.id);
    batch.shortage_count = Number(summary?.shortage_count ?? 0);
    batch.blocking_shortage_count = Number(summary?.blocking_shortage_count ?? 0);
    batch.overdue_shortage_count = Number(summary?.overdue_shortage_count ?? 0);
    batch.latest_eta_date = summary?.latest_eta_date ? String(summary.latest_eta_date) : null;
    batch.kitable_qty = batch.voided_at ? 0 : Number(summary?.kitable_qty ?? batch.planned_qty);
    batch.shortage_status = batch.blocking_shortage_count ? 'blocking_shortage'
      : batch.shortage_count ? 'partial_shortage' : 'kitted';
    if (batch.blocking_shortage_count) blockingShortageBatchCount++;
  }
  return blockingShortageBatchCount;
}
