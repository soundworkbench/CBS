import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { BomSubstituteServiceError, runInTransaction } from '../bom-substitute/errors';
import { addBomSubstitute } from '../bom-substitute/substitute-service';
import { code, positive, fail, type Actor } from '../plm-media/common';
import { runPgSelect } from '../sap-plm-service';
import { activeBom } from './inventory';
import { approvedParts, type Page } from './normalization';

const dead = 'i.total_stock_qty>0 AND (i.aging_days>=180 OR i.bom_usage_count=0)';
const eligible = `a.cluster_key=b.cluster_key AND a.sap_code<>b.sap_code
  AND a.lifecycle_status NOT IN ('Obsolete','LastTimeBuy') AND i.unrestricted_qty>0`;

export async function summary(db: Database, financial: boolean) {
  // Never combine currencies or count the same stock once for every compatible BOM.
  const [counts] = await runPgSelect(db, `WITH parts AS (${approvedParts}),
    used AS (SELECT DISTINCT b.cluster_key,b.sap_code FROM parts b JOIN (${activeBom}) r ON r.component=b.sap_code),
    stock AS (
      SELECT i.aging_days,i.bom_usage_count,
        EXISTS (SELECT 1 FROM used b WHERE ${eligible}) AS compatible
        ${financial ? ',i.currency,i.stock_value,i.unrestricted_qty,i.total_stock_qty' : ''}
      FROM rd_plm_part_inventory i LEFT JOIN parts a ON i.sap_code=a.sap_code WHERE ${dead}
    ) SELECT count(*)::int AS total,
      count(*) FILTER (WHERE aging_days>=180)::int AS "aged180",
      count(*) FILTER (WHERE aging_days>=365)::int AS "aged365",
      count(*) FILTER (WHERE bom_usage_count=0)::int AS "zeroBom",
      count(*) FILTER (WHERE compatible)::int AS substitutable
      ${financial ? `,(SELECT COALESCE(jsonb_agg(v ORDER BY currency),'[]') FROM (
        SELECT currency,sum(stock_value) AS "totalDeadstockValue",
          COALESCE(sum(stock_value*unrestricted_qty/total_stock_qty) FILTER (WHERE compatible),0) AS "substitutableValue"
        FROM stock WHERE stock_value IS NOT NULL GROUP BY currency) v) AS valuations` : ''}
      FROM stock`);
  return counts;
}

export async function deadstock(db: Database, { q, page, pageSize }: Page, financial: boolean, deadstockScope: string[]) {
  const rows = await runPgSelect(db, `SELECT i.sap_code,p.name,i.aging_days,i.aging_bucket,i.bom_usage_count,
    i.total_stock_qty,i.unrestricted_qty,i.quality_qty,i.lock_version,i.last_movement_date
    ${financial ? ',i.unit_cost,i.stock_value,i.currency' : ''},count(*) OVER()::int AS total
    FROM rd_plm_part_inventory i LEFT JOIN rd_plm_parts p ON p.sap_code=i.sap_code
    WHERE ${dead} AND concat_ws(' ',i.sap_code,p.name) ILIKE '%' || $1 || '%'
      AND (cardinality($2::text[])=0 OR ('180d'=ANY($2) AND i.aging_days>=180)
        OR ('365d'=ANY($2) AND i.aging_days>=365) OR ('zero_bom'=ANY($2) AND i.bom_usage_count=0))
    ORDER BY aging_days DESC NULLS LAST,i.sap_code LIMIT $3 OFFSET $4`, [q,deadstockScope,pageSize,(page-1)*pageSize]);
  return { items: rows, total: rows[0]?.total ?? 0 };
}

function targets(financial: boolean) {
  return `WITH parts AS (${approvedParts})
    SELECT r.id::text AS bom_row_id,r.parent,r.component,r.plant,r.qty,b.name,i.lock_version,
      md5(jsonb_build_array(r.id,r.bom_key,r.parent,r.component,r.qty,a.revision,b.revision,
        a.eng_lock_version,b.eng_lock_version,i.lock_version)::text) AS version
      ${financial ? ',cost.currency,least(i.unrestricted_qty,r.qty)*cost.unit_cost AS savings' : ''}
    FROM rd_plm_part_inventory i JOIN parts a ON a.sap_code=i.sap_code
    JOIN parts b ON ${eligible} JOIN (${activeBom}) r ON r.component=b.sap_code
    ${financial ? 'LEFT JOIN rd_plm_part_inventory cost ON cost.sap_code=b.sap_code' : ''}
    WHERE ${dead} AND i.sap_code=$1 AND r.parent<>i.sap_code
      AND NOT EXISTS (SELECT 1 FROM rd_plm_bom_substitutes s WHERE s.status<>'retired'
        AND s.primary_sap_code=r.component AND s.substitute_sap_code=i.sap_code
        AND (s.scope='global_part' OR (s.parent_sap_code=r.parent AND (s.bom_row_id IS NULL OR s.bom_row_id=r.id))))`;
}

export async function options(db: Database, sap: string, financial: boolean, page: Page) {
  const items = await runPgSelect(db, `SELECT t.*,count(*) OVER()::int AS total FROM (${targets(financial)}) t
    ORDER BY parent,bom_row_id LIMIT $2 OFFSET $3`,[code.parse(sap),page.pageSize,(page.page-1)*page.pageSize]);
  return { items, total: items[0]?.total ?? 0 };
}

const substitution = z.object({
  sap_code: code, bom_row_id: z.string().regex(/^[1-9]\d{0,17}$/),
  expected_lock_version: positive, version: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();

export async function substitute(db: Database, actor: Actor, body: unknown) {
  const input = substitution.parse(body);
  const result = await runInTransaction(db, async tx => {
    const [row] = await runPgSelect(db, `SELECT r.sap_code,r.child_material FROM rd_plm_bom_rows r
      JOIN rd_plm_bom_headers h ON r.bom_key=h.bom_key WHERE r.id=$1 FOR UPDATE OF r,h`,[input.bom_row_id],tx);
    if (!row) fail(409,'STALE_BOM','BOM 行已变更');
    await runPgSelect(db,`SELECT p.sap_code FROM rd_plm_parts p JOIN rd_plm_part_specs s ON p.sap_code=s.sap_code
      WHERE p.sap_code IN ($1,$2) AND s.superseded_at IS NULL AND s.cleansing_status='approved'
      ORDER BY p.sap_code FOR UPDATE OF p,s`,[input.sap_code,row.child_material || row.sap_code],tx);
    await runPgSelect(db,'SELECT sap_code FROM rd_plm_part_inventory WHERE sap_code=$1 FOR UPDATE',[input.sap_code],tx);
    const [target] = await runPgSelect(db,`${targets(false)} AND r.id=$2`,[input.sap_code,input.bom_row_id],tx);
    if (!target || target.version !== input.version || target.lock_version !== input.expected_lock_version ||
        !Number.isSafeInteger(Number(input.bom_row_id))) {
      fail(409,'STALE_SUBSTITUTION','库存或可替代清单已变化，请刷新后重试');
    }
    const saved = await addBomSubstitute(db, {
      scope:'local_row', parent_sap_code:target.parent, bom_row_id:Number(input.bom_row_id),
      primary_sap_code:target.component, substitute_sap_code:input.sap_code, reason:'呆滞库存同规格替代',
    }, actor, actor.roles, tx).catch(error => {
      // A rejected substitute has only written its guard audit. Commit that evidence.
      if (error instanceof BomSubstituteServiceError && error.code === 'EX_PROOF_SUBSTITUTION_BLOCKED') return error;
      throw error;
    });
    if (saved instanceof BomSubstituteServiceError) return saved;
    await runPgSelect(db,`INSERT INTO rd_plm_deadstock_actions
      (sap_code,inventory_version,bom_row_id,primary_sap_code,parent_sap_code,substitute_id,actor_user_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [input.sap_code,target.lock_version,input.bom_row_id,target.component,target.parent,saved.id,actor.userId],tx);
    return { substitute_id:saved.id };
  });
  if (result instanceof BomSubstituteServiceError) throw result;
  return result;
}
