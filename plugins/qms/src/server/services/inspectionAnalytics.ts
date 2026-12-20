import type { Database } from '@nocobase/database';
import {
  QMS_INSPECTION_STAGES, QMS_PRODUCT_LINES, type QmsInspectionAnalytics, type QmsInspectionStage,
  type QmsInspectionStats, type QmsTrustLevel,
} from '../../shared/inspection';
import { execSql } from '../db';
import type { Params } from './inspectionDb';

export function percentage(count: number, total: number) {
  return total ? Math.round(count * 10000 / total) / 100 : null;
}

function trust(total: number): QmsTrustLevel {
  return total < 5 ? 'empirical_estimate' : 'certified_rule';
}

function stats(row?: Params): QmsInspectionStats {
  const total = Number(row?.total ?? 0);
  const passed = Number(row?.passed ?? 0);
  const sampleQty = Number(row?.samples ?? 0);
  const defectQty = Number(row?.defects ?? 0);
  return {
    total, passed, passRatePct: percentage(passed, total), sampleQty, defectQty,
    yieldPct: percentage(sampleQty - defectQty, sampleQty), trustLevel: trust(total),
  };
}

export async function inspectionAnalytics(db: Database): Promise<QmsInspectionAnalytics> {
  // One snapshot for every dimension, including the Pareto denominator.
  const rows = await execSql(db, `WITH data AS (
    SELECT stage, product_line, to_char(inspected_at AT TIME ZONE 'UTC','YYYY-MM') AS month,
           coalesce(nullif(defect_category,''),'未分类') AS category, verdict, sample_qty, defect_qty
    FROM qms_inspections
  )
  SELECT stage, product_line, month, category, count(*) AS total,
         count(*) FILTER (WHERE verdict='pass') AS passed, sum(sample_qty) AS samples, sum(defect_qty) AS defects
  FROM data GROUP BY GROUPING SETS ((), (stage), (stage,month), (product_line), (category))
  ORDER BY month,stage,defects DESC,category`);
  const overall = stats(rows.find(r => !r.stage && !r.product_line && !r.category));
  let cumulative = 0;
  return {
    ...overall,
    byStage: QMS_INSPECTION_STAGES.map(stage => ({
      stage, ...stats(rows.find(r => r.stage === stage && !r.month)),
    })),
    monthlyTrend: rows.filter(r => r.month).map(r => ({
      month: String(r.month), stage: r.stage as QmsInspectionStage, ...stats(r),
    })),
    byProductLine: QMS_PRODUCT_LINES.filter(line => line !== 'other' || rows.some(r => r.product_line === line))
      .map(productLine => ({ productLine, ...stats(rows.find(r => r.product_line === productLine)) })),
    pareto: rows.filter(r => r.category && Number(r.defects) > 0).slice(0, 10).map(r => {
      const defectQty = Number(r.defects);
      cumulative += defectQty;
      return {
        defectCategory: String(r.category), defectQty, cumulativePct: percentage(cumulative, overall.defectQty)!,
        trustLevel: trust(Number(r.total)),
      };
    }),
  };
}
