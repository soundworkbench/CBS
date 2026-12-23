import {
  solvePolynomialIrr,
  type IrrSolveResult,
  type IrrSolveStatus,
} from './irr-solver';
import type {
  BusinessCaseRecord,
  FinancialModelInput,
  FinancialModelOutput,
  PlrReviewWindow,
  PlrVerdict,
  ScenarioComparisonResult,
  ScenarioDeltaMetrics,
  YearlyPlanRow,
} from './types';

export type { IrrSolveResult, IrrSolveStatus };

/**
 * Safe finite business bounds preventing IEEE-754 multiplication/rounding overflow.
 */
export const FINANCIAL_MAX_CAPEX_OPEX_K = 1e11;
export const FINANCIAL_MAX_UNITS = 1e9;
export const FINANCIAL_MAX_UNIT_PRICE = 1e9;
export const FINANCIAL_MAX_CASHFLOW_K = 1e12;
export const FINANCIAL_MAX_YEAR = 20;

export class FinancialValidationError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'FinancialValidationError';
    this.code = code;
    this.details = details;
  }
}

export function roundTo(value: number, digits = 2): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new FinancialValidationError('NUMERIC_OVERFLOW', '财务计算中间值超出有效有限范围', {
      value,
    });
  }
  const factor = 10 ** digits;
  const scaled = value * factor;
  if (!Number.isFinite(scaled) || Math.abs(scaled) > Number.MAX_SAFE_INTEGER) {
    throw new FinancialValidationError('NUMERIC_OVERFLOW', '财务数值超出安全精度表示范围', {
      value,
      digits,
    });
  }
  const rounded = Math.round(scaled + (scaled >= 0 ? Number.EPSILON : -Number.EPSILON)) / factor;
  if (!Number.isFinite(rounded)) {
    throw new FinancialValidationError('NUMERIC_OVERFLOW', '财务舍入结果溢出', { value, digits });
  }
  return Object.is(rounded, -0) ? 0 : rounded;
}

function assertBoundedNonNegative(value: number, max: number, fieldName: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new FinancialValidationError(
      'INVALID_FINANCIAL_INPUT',
      `${fieldName} 必须为非负有限数值`,
      { field: fieldName, value },
    );
  }
  if (value > max) {
    throw new FinancialValidationError(
      'NUMERIC_OVERFLOW',
      `${fieldName} 超出业务允许上限 (${max})`,
      { field: fieldName, value, max },
    );
  }
  return value;
}

function assertBoundedCashflow(value: number, fieldName: string): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    Math.abs(value) > FINANCIAL_MAX_CASHFLOW_K
  ) {
    throw new FinancialValidationError(
      'NUMERIC_OVERFLOW',
      `${fieldName} 超出财务模型可安全表示范围 (±${FINANCIAL_MAX_CASHFLOW_K})`,
      { field: fieldName, value },
    );
  }
  return value;
}

/**
 * Pure NPV calculation: NPV = sum_{t=0}^{N} cf[t] / (1 + r)^t.
 * Strictly validates finite bounds so large values never silently produce Infinity or 0.
 */
export function calculateNpv(cashflows: readonly number[], discountRatePct: number): number {
  if (
    typeof discountRatePct !== 'number' ||
    !Number.isFinite(discountRatePct) ||
    discountRatePct < 0 ||
    discountRatePct > 100
  ) {
    throw new FinancialValidationError(
      'INVALID_DISCOUNT_RATE',
      '折现率 discount_rate_pct 必须在 0 ~ 100 之间',
      { discountRatePct },
    );
  }
  const r = discountRatePct / 100;
  let npv = 0;
  for (let t = 0; t < cashflows.length; t++) {
    const cf = assertBoundedCashflow(cashflows[t]!, `cashflows[${t}]`);
    const discounted = cf / (1 + r) ** t;
    if (!Number.isFinite(discounted)) {
      throw new FinancialValidationError('NUMERIC_OVERFLOW', `第 ${t} 期折现值溢出`, {
        period: t,
        value: cf,
      });
    }
    npv += discounted;
    assertBoundedCashflow(npv, 'NPV 累计值');
  }
  return roundTo(npv, 2);
}

/**
 * Unified exact polynomial IRR solver in x = 1 / (1 + r).
 * Delegates to `solvePolynomialIrr` using analytic linear/quadratic discriminants and
 * Rolle's-Theorem recursive isolation for degree >= 3.
 */
export function calculateIrrDetailed(cashflows: readonly number[]): IrrSolveResult {
  return solvePolynomialIrr(cashflows, FINANCIAL_MAX_CASHFLOW_K, roundTo);
}

/**
 * Deterministic IRR solver returning percentage (e.g. 24.53 for 24.53%) or `null`.
 */
export function calculateIrr(cashflows: readonly number[]): number | null {
  return calculateIrrDetailed(cashflows).irrPct;
}

/**
 * Computes undiscounted payback period in months across true annual timeline [Year 1..maxYear].
 * Handles zero initial investment with Year-1 deficit accurately (recovers cumulative deficit).
 * Returns `null` if cumulative cashflow never recovers or never becomes positive.
 */
export function calculatePaybackMonths(
  initialInvestmentK: number,
  yearlyNetCashflowsK: readonly number[],
): number | null {
  assertBoundedNonNegative(initialInvestmentK, FINANCIAL_MAX_CASHFLOW_K, 'initialInvestmentK');

  let cumulative = -initialInvestmentK;
  let everNegative = initialInvestmentK > 1e-9;

  for (let i = 0; i < yearlyNetCashflowsK.length; i++) {
    const cf = assertBoundedCashflow(yearlyNetCashflowsK[i]!, `yearlyNetCashflowsK[${i}]`);
    const prev = cumulative;
    cumulative += cf;
    assertBoundedCashflow(cumulative, 'cumulativeCashflowK');

    if (cumulative < -1e-9) {
      everNegative = true;
      continue;
    }

    if (!everNegative) {
      if (cf > 1e-9) {
        return 0;
      }
      continue;
    }

    // Crossed from negative back to >= 0 during year (i + 1)
    if (cf <= 0) {
      return roundTo(i * 12, 1);
    }
    const fraction = Math.max(0, Math.min(1, -prev / cf));
    return roundTo((i + fraction) * 12, 1);
  }

  return null;
}

/**
 * Deterministic Business Case P&L / NPV / IRR / Payback engine.
 * - Preserves raw unit economics losslessly so subsequent metadata updates never drift financials.
 * - Maps cashflows onto true calendar years [0..maxYear] (gaps filled with 0 cashflow).
 */
export function calculateBusinessCaseFinancials(input: FinancialModelInput): FinancialModelOutput {
  if (
    typeof input.discountRatePct !== 'number' ||
    !Number.isFinite(input.discountRatePct) ||
    input.discountRatePct < 0 ||
    input.discountRatePct > 100
  ) {
    throw new FinancialValidationError(
      'INVALID_DISCOUNT_RATE',
      '折现率 discount_rate_pct 必须在 0 ~ 100 之间',
      { discountRatePct: input.discountRatePct },
    );
  }
  const rdCapexK = assertBoundedNonNegative(
    input.rdCapexK,
    FINANCIAL_MAX_CAPEX_OPEX_K,
    'rd_capex_k',
  );
  const rdOpexK = assertBoundedNonNegative(
    input.rdOpexK,
    FINANCIAL_MAX_CAPEX_OPEX_K,
    'rd_opex_k',
  );

  if (!Array.isArray(input.yearlyPlan) || input.yearlyPlan.length === 0) {
    throw new FinancialValidationError(
      'INVALID_YEARLY_PLAN',
      'yearly_plan_json 至少需要包含 1 年预测数据',
    );
  }
  if (input.yearlyPlan.length > 10) {
    throw new FinancialValidationError(
      'INVALID_YEARLY_PLAN',
      'yearly_plan_json 最多支持 10 年预测周期',
    );
  }

  const seenYears = new Set<number>();
  const yearlyPlan: YearlyPlanRow[] = input.yearlyPlan.map((raw, idx) => {
    const year = raw.year;
    if (!Number.isInteger(year) || year < 1 || year > FINANCIAL_MAX_YEAR) {
      throw new FinancialValidationError(
        'INVALID_YEARLY_PLAN',
        `第 ${idx + 1} 行年份必须为 1 ~ ${FINANCIAL_MAX_YEAR} 的整数`,
        { index: idx, year },
      );
    }
    if (seenYears.has(year)) {
      throw new FinancialValidationError(
        'DUPLICATE_PLAN_YEAR',
        `年度预测包含重复年份 Year ${year}`,
        { year },
      );
    }
    seenYears.add(year);

    const units = assertBoundedNonNegative(raw.units, FINANCIAL_MAX_UNITS, `Year ${year} units`);
    const asp = assertBoundedNonNegative(raw.asp, FINANCIAL_MAX_UNIT_PRICE, `Year ${year} asp`);
    const unitCost = assertBoundedNonNegative(
      raw.unitCost,
      FINANCIAL_MAX_UNIT_PRICE,
      `Year ${year} unitCost`,
    );
    const opexK = assertBoundedNonNegative(
      raw.opexK,
      FINANCIAL_MAX_CAPEX_OPEX_K,
      `Year ${year} opexK`,
    );

    const rawRevenueK = assertBoundedCashflow((units * asp) / 1000, `Year ${year} revenueK`);
    const rawCogsK = assertBoundedCashflow((units * unitCost) / 1000, `Year ${year} cogsK`);
    const revenueK = roundTo(rawRevenueK, 2);
    const grossProfitK = roundTo(
      assertBoundedCashflow(rawRevenueK - rawCogsK, `Year ${year} grossProfitK`),
      2,
    );
    const netCashflowK = roundTo(
      assertBoundedCashflow(grossProfitK - opexK, `Year ${year} netCashflowK`),
      2,
    );

    // Losslessly retain raw units, asp, unitCost, opexK so re-computation never drifts
    return {
      year,
      units,
      asp,
      unitCost,
      revenueK,
      grossProfitK,
      opexK,
      netCashflowK,
    };
  });

  yearlyPlan.sort((a, b) => a.year - b.year);

  const totalInvestmentK = roundTo(
    assertBoundedCashflow(rdCapexK + rdOpexK, 'totalInvestmentK'),
    2,
  );
  const totalRevenueK = roundTo(
    assertBoundedCashflow(
      yearlyPlan.reduce((sum, row) => sum + row.revenueK, 0),
      'totalRevenueK',
    ),
    2,
  );
  const totalGrossProfitK = roundTo(
    assertBoundedCashflow(
      yearlyPlan.reduce((sum, row) => sum + row.grossProfitK, 0),
      'totalGrossProfitK',
    ),
    2,
  );
  const totalOpexK = roundTo(
    assertBoundedCashflow(
      yearlyPlan.reduce((sum, row) => sum + row.opexK, 0),
      'totalOpexK',
    ),
    2,
  );
  const totalNetCashflowK = roundTo(
    assertBoundedCashflow(
      yearlyPlan.reduce((sum, row) => sum + row.netCashflowK, 0) - totalInvestmentK,
      'totalNetCashflowK',
    ),
    2,
  );
  const grossMarginPct =
    totalRevenueK > 0 ? roundTo((totalGrossProfitK / totalRevenueK) * 100, 2) : 0;

  // Build true year-indexed cashflow vector [0..maxYear] (gaps filled with 0)
  const maxYear = yearlyPlan[yearlyPlan.length - 1]!.year;
  const cfByYear = new Map(yearlyPlan.map((row) => [row.year, row.netCashflowK]));
  const timelineYearlyCfs: number[] = [];
  for (let y = 1; y <= maxYear; y++) {
    timelineYearlyCfs.push(cfByYear.get(y) ?? 0);
  }
  const fullCashflows = [-totalInvestmentK, ...timelineYearlyCfs];

  const npvK = calculateNpv(fullCashflows, input.discountRatePct);
  const irrPct = calculateIrr(fullCashflows);
  const paybackMonths = calculatePaybackMonths(totalInvestmentK, timelineYearlyCfs);

  return {
    yearlyPlan,
    totalInvestmentK,
    totalRevenueK,
    totalGrossProfitK,
    totalOpexK,
    totalNetCashflowK,
    grossMarginPct,
    npvK,
    irrPct,
    paybackMonths,
  };
}

function sumRevenueK(rec: BusinessCaseRecord): number {
  return roundTo(
    (rec.yearly_plan_json ?? []).reduce((acc, row) => acc + (Number(row.revenueK) || 0), 0),
    2,
  );
}

function computeDelta(
  target: BusinessCaseRecord | null,
  base: BusinessCaseRecord | null,
): ScenarioDeltaMetrics | null {
  if (!target || !base) return null;
  return {
    revenueDeltaK: roundTo(sumRevenueK(target) - sumRevenueK(base), 2),
    npvDeltaK: roundTo(target.npv_k - base.npv_k, 2),
    grossMarginDeltaPct: roundTo(target.gross_margin_pct - base.gross_margin_pct, 2),
    irrDeltaPct:
      target.irr_pct !== null && base.irr_pct !== null
        ? roundTo(target.irr_pct - base.irr_pct, 2)
        : null,
    paybackDeltaMonths:
      target.payback_months !== null && base.payback_months !== null
        ? roundTo(target.payback_months - base.payback_months, 1)
        : null,
  };
}

export function buildScenarioComparison(
  projectCode: string,
  cases: readonly BusinessCaseRecord[],
): ScenarioComparisonResult {
  const base = cases.find((c) => c.scenario === 'base') ?? null;
  const bull = cases.find((c) => c.scenario === 'bull') ?? null;
  const bear = cases.find((c) => c.scenario === 'bear') ?? null;

  return {
    project_code: projectCode,
    base,
    bull,
    bear,
    deltas: {
      bullVsBase: computeDelta(bull, base),
      bearVsBase: computeDelta(bear, base),
    },
  };
}

export function resolvePlannedRevenueForWindow(
  yearlyPlan: readonly YearlyPlanRow[],
  reviewWindow: PlrReviewWindow,
): number {
  const year1Row = yearlyPlan.find((r) => r.year === 1) ?? yearlyPlan[0];
  const year1Revenue = Number(year1Row?.revenueK ?? 0);
  if (!Number.isFinite(year1Revenue) || year1Revenue <= 0) return 0;
  if (reviewWindow === 'day_90') return roundTo(year1Revenue * 0.25, 2);
  if (reviewWindow === 'day_180') return roundTo(year1Revenue * 0.5, 2);
  return roundTo(year1Revenue, 2);
}

export function calculatePlrVariancePct(plannedRevenueK: number, actualRevenueK: number): number {
  if (!Number.isFinite(plannedRevenueK) || !Number.isFinite(actualRevenueK)) return 0;
  if (plannedRevenueK <= 0) {
    return actualRevenueK > 0 ? 100 : 0;
  }
  return roundTo(((actualRevenueK - plannedRevenueK) / plannedRevenueK) * 100, 2);
}

export function evaluatePlrVerdict(variancePct: number): PlrVerdict {
  if (!Number.isFinite(variancePct)) return 'on_track';
  if (variancePct >= 10) return 'exceeded';
  if (variancePct >= -10) return 'on_track';
  if (variancePct >= -25) return 'below_plan';
  return 'pivot_needed';
}
