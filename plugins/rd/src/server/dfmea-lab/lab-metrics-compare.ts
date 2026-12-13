import type { Database } from '@nocobase/database';
import {
  LAB_TEST_DOMAINS,
  type LabMetricsCompareFilter,
  type LabMetricsCompareResponse,
  type LabMetricTrendPoint,
  type LabMetricTrendSeries,
  type LabTestDomain,
  type LabTestMetricRecord,
} from '../../shared/dfmea-lab/index';
import {
  assertDfmeaReadAuthorized,
  DfmeaLabError,
  toPlain,
  type DfmeaLabActor,
} from './errors';
import { mapLabMetricRow } from './lab-metrics-service';
import {
  convertDeltaToTargetUnit,
  convertToTargetUnit,
  extractMeasurementAndUnit,
  lookupUnitDef,
  roundTrendNumber,
} from './unit-normalizer';

function compareHwRevNatural(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

function isNewerReport(candidate: LabTestMetricRecord, existing: LabTestMetricRecord): boolean {
  const ct = Date.parse(candidate.tested_at) || 0;
  const et = Date.parse(existing.tested_at) || 0;
  if (ct !== et) return ct > et;
  return candidate.id > existing.id;
}

/**
 * Normalizes a targetSpec string for equivalence detection (preserving SI prefix case
 * and normalizing equivalent physical limits like `<= 2000 ms` vs `<= 2 s`).
 */
function normalizeTargetSpecKey(rawSpec: string, fallbackUnit: string): string {
  const unified = rawSpec
    .trim()
    .replace(/<=/g, '≤')
    .replace(/>=/g, '≥')
    .replace(/\s+/g, '');
  const m = /^(≤|≥|<|>|=|±)?([+-]?\d+(?:\.\d+)?)(.*)$/.exec(unified);
  if (m) {
    const op = m[1] ?? '';
    const num = Number.parseFloat(m[2]!);
    const inlineUnit = (m[3] ?? '').trim();
    const unitRaw = inlineUnit || fallbackUnit.trim();
    const def = lookupUnitDef(unitRaw);
    if (Number.isFinite(num) && def) {
      const baseVal = op === '±' ? num * def.deltaScale : def.toBase(num);
      const rounded = Math.round(baseVal * 1e6) / 1e6;
      return `${op}${rounded}[${def.family}]`;
    }
    // If targetSpec already specifies an explicit inline unit, never append measurement fallbackUnit
    if (inlineUnit) return unified;
    const canonicalFallback = lookupUnitDef(fallbackUnit)?.canonical ?? fallbackUnit.trim();
    return canonicalFallback ? `${unified}${canonicalFallback}` : unified;
  }
  return unified;
}

/**
 * Cross-hardware-revision metric trend comparison (e.g. V1.0 vs V1.2).
 * - Groups strictly by `(test_domain, normalized test_standard, metric.key)`.
 * - Selects the single latest valid report per `(test_domain, test_standard, hw_rev)`.
 * - Normalizes case-sensitive SI units (`1 mΩ === 0.001 Ω`, `500 ms` vs `1 s` -> `+500 ms`).
 * - Uses relative delta scaling for margins (`+2 °C` -> `+3 K` => improved, no 273.15 offset).
 * - Detects `limit_changed` across revisions and forbids marking limit relaxation as performance improvement.
 */
export async function compareLabMetricsAcrossRevs(
  db: Database,
  filter: LabMetricsCompareFilter,
  actor?: DfmeaLabActor,
): Promise<LabMetricsCompareResponse> {
  if (actor) assertDfmeaReadAuthorized(actor);
  const productSap = String(filter.product_sap_code ?? '').trim();
  if (!productSap) {
    throw new DfmeaLabError('PRODUCT_SAP_REQUIRED', 400, '跨硬件版本对比必须指定 product_sap_code');
  }
  if (filter.test_domain && !LAB_TEST_DOMAINS.includes(filter.test_domain)) {
    throw new DfmeaLabError('INVALID_TEST_DOMAIN', 400, `不支持的试验域：${filter.test_domain}`);
  }

  const col = db.getCollection('rd_plm_lab_test_metrics');
  if (!col?.model) {
    throw new DfmeaLabError(
      'LAB_METRICS_COLLECTION_MISSING',
      500,
      'rd_plm_lab_test_metrics 数据表尚未注册',
    );
  }

  const rawRows = await col.model.findAll({ order: [['id', 'ASC']] });
  const hwRevFilterSet =
    Array.isArray(filter.hw_revs) && filter.hw_revs.length > 0
      ? new Set(filter.hw_revs.map((v) => v.trim().toLowerCase()).filter(Boolean))
      : null;

  const matchedAll = rawRows
    .map((r: unknown) => mapLabMetricRow(toPlain(r)))
    .filter((r) => {
      if (r.product_sap_code.toLowerCase() !== productSap.toLowerCase()) return false;
      if (filter.test_domain && r.test_domain !== filter.test_domain) return false;
      if (hwRevFilterSet && !hwRevFilterSet.has(r.hw_rev.toLowerCase())) return false;
      return true;
    });

  // Deduplicate: keep ONLY the single latest valid report per (test_domain, normalized standard, hw_rev)
  const latestPerConditionRev = new Map<string, LabTestMetricRecord>();
  for (const rep of matchedAll) {
    const condRevKey = `${rep.test_domain}::${rep.test_standard.trim().toLowerCase()}::${rep.hw_rev.trim().toLowerCase()}`;
    const prev = latestPerConditionRev.get(condRevKey);
    if (!prev || isNewerReport(rep, prev)) {
      latestPerConditionRev.set(condRevKey, rep);
    }
  }

  const canonicalReports = Array.from(latestPerConditionRev.values()).sort((a, b) => {
    const revCmp = compareHwRevNatural(a.hw_rev, b.hw_rev);
    if (revCmp !== 0) return revCmp;
    return a.id - b.id;
  });

  const hwRevOrder: string[] = [];
  const hwRevSeen = new Set<string>();
  for (const r of canonicalReports) {
    const revKey = r.hw_rev.trim();
    if (!hwRevSeen.has(revKey.toLowerCase())) {
      hwRevSeen.add(revKey.toLowerCase());
      hwRevOrder.push(revKey);
    }
  }

  const seriesMap = new Map<
    string,
    {
      group_key: string;
      test_domain: LabTestDomain;
      test_standard: string;
      key: string;
      label: string;
      unit: string;
      targetSpec: string;
      points: Array<LabMetricTrendPoint & { _marginUnit: string; _normLimitKey: string }>;
    }
  >();

  for (const report of canonicalReports) {
    const stdKey = report.test_standard.trim().toLowerCase();
    for (const metric of report.metrics_json) {
      const groupKey = `${report.test_domain}::${stdKey}::${metric.key.toLowerCase()}`;
      const parsedVal = extractMeasurementAndUnit(metric.measuredValue, metric.unit);
      const parsedMargin = extractMeasurementAndUnit(metric.margin, parsedVal.unit);
      const canonicalPtUnit = lookupUnitDef(parsedVal.unit)?.canonical ?? parsedVal.unit;
      const normLimitKey = normalizeTargetSpecKey(metric.targetSpec, canonicalPtUnit);

      let bucket = seriesMap.get(groupKey);
      if (!bucket) {
        bucket = {
          group_key: groupKey,
          test_domain: report.test_domain,
          test_standard: report.test_standard,
          key: metric.key,
          label: metric.label,
          unit: canonicalPtUnit,
          targetSpec: metric.targetSpec,
          points: [],
        };
        seriesMap.set(groupKey, bucket);
      }

      bucket.points.push({
        report_id: report.id,
        report_code: report.report_code,
        hw_rev: report.hw_rev,
        fw_version: report.fw_version,
        tested_at: report.tested_at,
        measuredValue: metric.measuredValue,
        unit: canonicalPtUnit,
        numericValue: parsedVal.numericValue,
        normalizedValue: null,
        normalizedUnit: null,
        targetSpec: metric.targetSpec,
        margin: metric.margin,
        numericMargin: parsedMargin.numericValue,
        passed: metric.passed,
        _marginUnit: parsedMargin.unit,
        _normLimitKey: normLimitKey,
      });
    }
  }

  const series: LabMetricTrendSeries[] = Array.from(seriesMap.values()).map((bucket) => {
    const distinctRevs = new Set(bucket.points.map((p) => p.hw_rev.trim().toLowerCase()));
    const comparableRevCount = distinctRevs.size;
    const first = bucket.points[0];
    const last = bucket.points[bucket.points.length - 1];

    const distinctLimitKeys = new Set(bucket.points.map((p) => p._normLimitKey));
    const limitChanged = distinctLimitKeys.size > 1;
    const displayTargetSpec = limitChanged
      ? Array.from(new Set(bucket.points.map((p) => p.targetSpec.trim()))).join(' → ')
      : bucket.targetSpec;

    let comparable = false;
    let delta: number | null = null;
    let deltaSummary = '—';
    let improved: boolean | null = null;
    let seriesUnit = bucket.unit;

    if (comparableRevCount >= 2 && first && last) {
      if (first.numericValue !== null && last.numericValue !== null) {
        const targetUnit = first.unit || last.unit;
        const normFirst = convertToTargetUnit(first.numericValue, first.unit, targetUnit);
        const normLast = convertToTargetUnit(last.numericValue, last.unit, targetUnit);
        if (normFirst && normLast) {
          comparable = true;
          seriesUnit = normFirst.unit;
          for (const pt of bucket.points) {
            if (pt.numericValue !== null) {
              const conv = convertToTargetUnit(pt.numericValue, pt.unit, targetUnit);
              if (conv) {
                pt.normalizedValue = roundTrendNumber(conv.value);
                pt.normalizedUnit = conv.unit;
              }
            }
          }
          delta = roundTrendNumber(normLast.value - normFirst.value);
          const sign = delta > 0 ? '+' : '';
          deltaSummary = `${sign}${delta}${seriesUnit ? ` ${seriesUnit}` : ''}`;
        } else {
          deltaSummary = '单位不可比';
        }
      }

      if (limitChanged) {
        // Limit relaxation/tightening MUST NOT be reported as hardware performance improvement
        improved = null;
      } else if (first.passed !== last.passed) {
        improved = last.passed;
      } else if (first.numericMargin !== null && last.numericMargin !== null) {
        const marginTargetUnit = first._marginUnit || last._marginUnit || seriesUnit;
        const mFirst = convertDeltaToTargetUnit(first.numericMargin, first._marginUnit, marginTargetUnit);
        const mLast = convertDeltaToTargetUnit(last.numericMargin, last._marginUnit, marginTargetUnit);
        if (mFirst && mLast && mLast.value !== mFirst.value) {
          improved = mLast.value > mFirst.value;
        }
      }
    }

    const cleanPoints: LabMetricTrendPoint[] = bucket.points.map(
      ({ _marginUnit: _m, _normLimitKey: _l, ...pt }) => pt,
    );
    return {
      group_key: bucket.group_key,
      test_domain: bucket.test_domain,
      test_standard: bucket.test_standard,
      key: bucket.key,
      label: bucket.label,
      unit: seriesUnit,
      targetSpec: displayTargetSpec,
      points: cleanPoints,
      comparable,
      comparable_rev_count: comparableRevCount,
      limit_changed: limitChanged,
      delta,
      deltaSummary,
      improved,
    };
  });

  return {
    product_sap_code: productSap,
    test_domain: filter.test_domain ?? null,
    hw_revs: hwRevOrder,
    reports: canonicalReports,
    series,
  };
}
