/**
 * Server entry for deterministic commercial financial calculations.
 * Re-exports pure functions from shared so backend and frontend stay 100% aligned.
 */
export {
  buildScenarioComparison,
  calculateBusinessCaseFinancials,
  calculateIrr,
  calculateIrrDetailed,
  calculateNpv,
  calculatePlrVariancePct,
  calculatePaybackMonths,
  evaluatePlrVerdict,
  FINANCIAL_MAX_CAPEX_OPEX_K,
  FINANCIAL_MAX_CASHFLOW_K,
  FINANCIAL_MAX_UNIT_PRICE,
  FINANCIAL_MAX_UNITS,
  FINANCIAL_MAX_YEAR,
  FinancialValidationError,
  resolvePlannedRevenueForWindow,
  roundTo,
  type IrrSolveResult,
  type IrrSolveStatus,
} from '../../shared/commercial-loop/financial-calc';
