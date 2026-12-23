import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { QMS_SUPPLIER_GRADES, type QmsSupplierScorecard } from '../../shared/supplierQuality';
import type { TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { readScorecardRules } from '../platform-settings';
import { insertTimestamps } from '../timestamps';
import { audit, code, listRecords, parse, positiveId, record, type Params } from './inspectionDb';

const periodKey = z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2]|Q[1-4])$/);

export function listSupplierScorecards(db: Database, query: Params) {
  return listRecords<QmsSupplierScorecard>(db, 'qms_supplier_scorecards', query, {
    periodKey, supplierName: code(200), supplierCode: code(80), grade: z.enum(QMS_SUPPLIER_GRADES),
  });
}

export async function getSupplierScorecard(db: Database, query: Params, tx?: unknown) {
  const id = query.id ?? query.scorecardId;
  const [row] = id !== undefined
    ? await execSql(db, 'SELECT * FROM qms_supplier_scorecards WHERE id=$1', [parse(positiveId, id)], tx)
    : await execSql(db, 'SELECT * FROM qms_supplier_scorecards WHERE scorecard_code=$1',
      [parse(code(), query.scorecardCode)], tx);
  return record<QmsSupplierScorecard>(row);
}

// Aggregate each source independently so multiple SCARs never multiply inspection quantities.
// A SCAR belongs to its issue period (legacy rows use creation time). Only timely closure counts.
const rollup = (timestamps: Awaited<ReturnType<typeof insertTimestamps>>) => `WITH lots AS (
  SELECT supplier_name, count(*) AS lots, count(*) FILTER (WHERE verdict='pass') AS passed,
    sum(sample_qty) AS samples, sum(defect_qty) AS defects
  FROM qms_inspections WHERE stage='iqc' AND inspected_at >= $1 AND inspected_at < $2
    AND btrim(supplier_name) <> '' AND ($3::text IS NULL OR supplier_name=$3)
  GROUP BY supplier_name
), scars AS (
  SELECT supplier_name, count(*) AS total,
    count(*) FILTER (WHERE status='closed' AND closed_at <= due_at) AS timely,
    count(*) FILTER (WHERE status <> 'closed' AND due_at < now()) AS overdue,
    count(DISTINCT nullif(supplier_code,'')) AS codes, max(supplier_code) AS supplier_code
  FROM qms_scar WHERE status NOT IN ('draft','cancelled')
    AND coalesce(issued_at,created_at) >= $1 AND coalesce(issued_at,created_at) < $2
    AND btrim(supplier_name) <> '' AND ($3::text IS NULL OR supplier_name=$3)
  GROUP BY supplier_name
), metrics AS (
  SELECT supplier_name, CASE WHEN codes=1 THEN supplier_code ELSE '' END AS supplier_code,
    coalesce(lots,0) AS lots, coalesce(passed,0) AS passed, 100.0*passed/lots AS pass_rate,
    coalesce(samples,0) AS samples, coalesce(defects,0) AS defects, round(1000000.0*defects/samples) AS dppm,
    coalesce(total,0) AS total, coalesce(timely,0) AS timely, 100.0*timely/total AS timely_rate,
    coalesce(overdue,0) AS overdue, coalesce(codes>1,false) AS conflict
  FROM lots FULL JOIN scars USING (supplier_name)
), scores AS (
  SELECT *, $6::numeric*pass_rate + $7::numeric*greatest(0,100-dppm/$9::numeric)
      + $8::numeric*coalesce(timely_rate,100) AS score,
    nextval(pg_get_serial_sequence('qms_supplier_scorecards','id')) AS seq
  FROM metrics ORDER BY supplier_name
)
INSERT INTO qms_supplier_scorecards AS card
  (id,scorecard_code,period_key,supplier_code,supplier_name,lot_count,passed_lot_count,lot_pass_rate_pct,
   sample_qty,defect_qty,dppm,scar_total,scar_on_time_count,scar_on_time_rate_pct,composite_score,grade,
   trust_level,plm_risk_level,snapshot_json,computed_by,computed_at${timestamps.columns})
SELECT seq,'SSC-' || replace($4::text,'-','') || '-' || lpad(seq::text,greatest(4,length(seq::text)),'0'),
  $4::text,supplier_code,supplier_name,lots,passed,pass_rate,samples,defects,dppm,total,timely,timely_rate,score,
  CASE WHEN lots<$10::int THEN 'insufficient_sample' WHEN overdue>0 THEN 'D'
       WHEN score>=$11::numeric THEN 'A' WHEN score>=$12::numeric THEN 'B' WHEN score>=$13::numeric THEN 'C' ELSE 'D' END,
  CASE WHEN lots<$10::int THEN 'empirical_estimate' ELSE 'certified_rule' END, 'normal',
  jsonb_build_object('start',$1::timestamptz,'end',$2::timestamptz,'overdueOpen',overdue,'supplierCodeConflict',conflict,
    'configVersion',$14::int,'rules',$15::jsonb),
  $5,now()${timestamps.values}
FROM scores
ON CONFLICT (period_key,supplier_name) DO UPDATE SET
  supplier_code=excluded.supplier_code, lot_count=excluded.lot_count, passed_lot_count=excluded.passed_lot_count,
  lot_pass_rate_pct=excluded.lot_pass_rate_pct, sample_qty=excluded.sample_qty, defect_qty=excluded.defect_qty,
  dppm=excluded.dppm, scar_total=excluded.scar_total, scar_on_time_count=excluded.scar_on_time_count,
  scar_on_time_rate_pct=excluded.scar_on_time_rate_pct, composite_score=excluded.composite_score,
  grade=excluded.grade, trust_level=excluded.trust_level, snapshot_json=excluded.snapshot_json,
  computed_by=excluded.computed_by, computed_at=excluded.computed_at, row_version=card.row_version+1
RETURNING *`;

export async function computeSupplierScorecards(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(z.object({ periodKey, supplierName: code(200).optional() }), raw);
  const [year, token] = input.periodKey.split('-');
  const quarter = token.startsWith('Q');
  const month = quarter ? (Number(token.slice(1)) - 1) * 3 : Number(token) - 1;
  const start = new Date(Date.UTC(Number(year), month)).toISOString();
  const end = new Date(Date.UTC(Number(year), month + (quarter ? 3 : 1))).toISOString();
  const { value: rules, configVersion } = await readScorecardRules(db);
  return withQmsTransaction(db, async tx => {
    const timestamps = await insertTimestamps(db, 'qms_supplier_scorecards', tx);
    const rows = await execSql(db, rollup(timestamps), [
      start, end, input.supplierName ?? null, input.periodKey, actor.displayName,
      rules.lotPassWeight, rules.dppmWeight, rules.scarTimelyWeight, rules.dppmScale, rules.minSampleLots,
      rules.gradeAMin, rules.gradeBMin, rules.gradeCMin, configVersion, JSON.stringify(rules),
    ], tx);
    const items = rows.map(row => record<QmsSupplierScorecard>(row));
    for (const item of items) {
      await audit(db, tx, actor, 'qms_supplier_scorecards', item.scorecardCode, '卷算供应商绩效', { ...item });
    }
    return { periodKey: input.periodKey, items, total: items.length };
  });
}
