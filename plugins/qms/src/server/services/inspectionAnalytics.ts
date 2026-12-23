import type { Database } from '@nocobase/database';
import {
  QMS_INSPECTION_STAGES, type QmsInspectionAnalytics, type QmsInspectionStage,
  type QmsInspectionStats, type QmsTrustLevel,
} from '../../shared/inspection';
import { execSql } from '../db';
import { readInspectionRules, readQmsLineCatalog } from '../platform-settings';
import type { Params } from './inspectionDb';

export function percentage(count: number, total: number) {
  return total ? Math.round(count * 10000 / total) / 100 : null;
}

function trust(total: number, minLots: number): QmsTrustLevel {
  return total < minLots ? 'empirical_estimate' : 'certified_rule';
}

function summarize(minLots: number, row?: Params): QmsInspectionStats {
  const total = Number(row?.total ?? 0);
  const passed = Number(row?.passed ?? 0);
  const sampleQty = Number(row?.samples ?? 0);
  const defectQty = Number(row?.defects ?? 0);
  return {
    total, passed, passRatePct: percentage(passed, total), sampleQty, defectQty,
    yieldPct: percentage(sampleQty - defectQty, sampleQty), trustLevel: trust(total, minLots),
  };
}

export async function inspectionAnalytics(db: Database): Promise<QmsInspectionAnalytics> {
  const { value: { minConfidenceLots } } = await readInspectionRules(db);
  const { lines } = await readQmsLineCatalog(db);
  const stats = (row?: Params) => summarize(minConfidenceLots, row);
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
  // The unclassified 'other' and lines missing from the catalog appear only while inspections refer to them.
  const used = rows.filter(r => r.product_line).map(r => String(r.product_line)).sort();
  const lineCodes = new Set([...lines.map(line => line.code).filter(code => code !== 'other'), ...used]);
  let cumulative = 0;
  return {
    ...overall,
    byStage: QMS_INSPECTION_STAGES.map(stage => ({
      stage, ...stats(rows.find(r => r.stage === stage && !r.month)),
    })),
    monthlyTrend: rows.filter(r => r.month).map(r => ({
      month: String(r.month), stage: r.stage as QmsInspectionStage, ...stats(r),
    })),
    byProductLine: [...lineCodes].map(productLine => ({
      productLine, ...stats(rows.find(r => r.product_line === productLine)),
    })),
    pareto: rows.filter(r => r.category && Number(r.defects) > 0).slice(0, 10).map(r => {
      const defectQty = Number(r.defects);
      cumulative += defectQty;
      return {
        defectCategory: String(r.category), defectQty, cumulativePct: percentage(cumulative, overall.defectQty)!,
        trustLevel: trust(Number(r.total), minConfidenceLots),
      };
    }),
  };
}
