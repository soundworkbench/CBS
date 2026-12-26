import { num, planningYears, riskModel, text, type PlanningRecordLike as PlanningRecord, type Row } from './planning-record-model.js';
import type { GridRow } from './planning-cell-grid.js';
import { parseTargetAmount, TIER_TABLES } from './target-tiers.js';

type PlanningTemplateTable = { columns: string[]; templateRows: string[][] };

const metricAliases: Record<string, string[]> = {
  revenue: ['revenue', '收入'], gross_profit: ['gross_profit', '毛利'], gross_margin_rate: ['gross_margin_rate', '毛利率'],
  expense: ['expense', 'expense_package', '费用包'], core_product_revenue_rate: ['core_product_revenue_rate', '核心产品线/核心产品收入占比'],
  core_customer_revenue_rate: ['core_customer_revenue_rate', '核心客户收入占比'], new_customer_revenue_rate: ['new_customer_revenue_rate', '新客户收入占比'],
  new_business_revenue_rate: ['new_business_revenue_rate', 'new_product_revenue_rate', '新产品/新业务收入占比'],
  non_payroll_expense_rate_reduction: ['non_payroll_expense_rate_reduction', '非薪酬包费用占比降低率'],
  quality_customer_core_region_revenue_rate: ['quality_customer_core_region_revenue_rate', '优质客户与核心区域收入占比'],
  research_cbb_revenue_rate: ['research_cbb_revenue_rate', '预研成果与 CBB 支撑收入占比'],
  qualified_employee_rate: ['qualified_employee_rate', '员工结构与合格产出人员占比'],
  headcount: ['headcount', '人数'], per_person_gross_profit: ['per_person_gross_profit', '人均毛利'],
};
const rateMetrics = new Set(['gross_margin_rate', 'core_product_revenue_rate', 'core_customer_revenue_rate', 'new_customer_revenue_rate', 'new_business_revenue_rate', 'non_payroll_expense_rate_reduction',
  'quality_customer_core_region_revenue_rate', 'research_cbb_revenue_rate', 'qualified_employee_rate']);
export const baseYear = (record: PlanningRecord) => Array.isArray(record.planning_years) ? planningYears(record)[0] - 1 : num(record.planning_years.base) ?? ((planningYears(record)[0] ?? 0) - 1);
const format = (value: number, unit: string, rate = false) => rate ? `${value * 100}%` : `${value} ${unit}`.trim();
function baseline(record: PlanningRecord, key: string): Row | undefined {
  const year = baseYear(record), matches = record.baseline_metrics.filter(row => row.year === year && metricAliases[key]?.includes(text(row.metric)));
  const row = matches.length === 1 ? matches[0] : undefined;
  return row && num(row.value) !== null && text(row.unit) && text(row.caliber) ? row : undefined;
}
const baselineValue = (record: PlanningRecord, key: string) => { const row = baseline(record, key); return row ? format(row.value as number, text(row.unit), rateMetrics.has(key)) : '—'; };
export function recordTargetForYear(record: PlanningRecord, year: number): Row | undefined {
  const matches = record.targets_3y.filter(row => row.year === year), row = matches.length === 1 ? matches[0] : undefined;
  return row && text(row.unit) && text(row.caliber) && ['拟议', '批准'].includes(text(row.approval_status)) ? row : undefined;
}
export function metricValue(record: PlanningRecord, year: number, key: string) {
  if (year === baseYear(record)) {
    const row = baseline(record, key);
    return row ? baselineValue(record, key) : '';
  }
  const row = recordTargetForYear(record, year);
  if (!row) return '';
  const value = num(metricAliases[key]?.map((alias) => row[alias]).find((entry) => num(entry) !== null));
  return value === null ? '' : format(value, key === 'headcount' ? '人' : key === 'per_person_gross_profit' ? text(row.unit) + '/人' : text(row.unit), rateMetrics.has(key));
}

export function recordFinanceCell(record: PlanningRecord, year: number, previousYear: number,
  previousRevenueFromRecord = true, tableRevenue?: string) {
  const row = recordTargetForYear(record, year), previous = previousYear === baseYear(record) ? baseline(record, 'revenue') : recordTargetForYear(record, previousYear);
  const previousProfit = previousYear === baseYear(record) ? baseline(record, 'gross_profit') : previous;
  if (!row) return tableRevenue === undefined ? undefined : '收入 ' + tableRevenue;
  const unit = text(row.unit), revenue = num(row.revenue), profit = num(row.gross_profit);
  if (tableRevenue === undefined && revenue === null && profit === null) return undefined;
  const compatibleRevenue = previousRevenueFromRecord && previous && text(previous.unit) === unit && text(previous.caliber) === text(row.caliber) ? num(previousYear === baseYear(record) ? previous.value : previous.revenue) : null;
  const compatibleProfit = previousProfit && text(previousProfit.unit) === unit && text(previousProfit.caliber) === text(row.caliber) ? num(previousYear === baseYear(record) ? previousProfit.value : previousProfit.gross_profit) : null;
  const growth = (value: number | null, old: number | null) => value === null || old === null || old === 0 ? '—' : `${((value - old) / old * 100).toFixed(1)}%`;
  const shownRevenue = tableRevenue ?? (revenue === null ? '—' : format(revenue, unit));
  const revenueGrowth = tableRevenue === undefined ? growth(revenue, compatibleRevenue) : '—';
  return `收入 ${shownRevenue}（同比 ${revenueGrowth}）\n毛利 ${profit === null ? '—' : format(profit, unit)}（同比 ${growth(profit, compatibleProfit)}）`;
}
function baselineFinanceCell(record: PlanningRecord) {
  return `收入 ${baselineValue(record, 'revenue')}（同比 —）\n毛利 ${baselineValue(record, 'gross_profit')}（同比 —）`;
}

export function recordTable(table: PlanningTemplateTable, record: PlanningRecord, scope: PlanningRecord['scope'],
  section: string, index: number, acceptedCompanyRevenue?: (number | null)[], companyRevenue?: GridRow) {
  if (scope === 'company' && section === '1.1') {
    const keys = ['revenue', 'gross_profit', 'gross_margin_rate', 'expense', 'core_product_revenue_rate', 'core_customer_revenue_rate', 'new_customer_revenue_rate', 'new_business_revenue_rate', 'headcount', 'per_person_gross_profit'];
    return { columns: table.columns, rows: table.templateRows.map((row, i) => row.map((cell, c) => c === 2 ? baselineValue(record, keys[i]) : c === 3 && baseline(record, keys[i]) ? '1.1' : cell)) };
  }
  if (scope === 'company' && section === '2.1' && index === 0) {
    const years = planningYears(record);
    const unitValue = (row: Row | undefined, key: string) => { const value = row ? num(row[key]) : null; return value === null ? '—' : format(value, text(row?.unit), key === 'gross_margin_rate'); };
    const pair = (row: Row | undefined) => row ? [unitValue(row, 'gross_profit'), unitValue(row, 'gross_margin_rate')].join(' / ') : '—';
    const standard = years.map((year, offset) => {
      const target = recordTargetForYear(record, year);
      if (text(target?.approval_status) === '拟议' && acceptedCompanyRevenue?.[offset] != null) return '';
      return unitValue(target, 'revenue');
    });
    const revenueDone = ['收入·达标（万元）', baselineValue(record, 'revenue'), ...standard, '2.1 表1'];
    const revenueChallenge = ['收入·挑战（万元）', '', ...years.map(() => ''), ''];
    const margin = ['毛利 / 毛利率', [baselineValue(record, 'gross_profit'), baselineValue(record, 'gross_margin_rate')].join(' / '), ...years.map(year => pair(recordTargetForYear(record, year))), '2.1 表1'];
    const virtual = ['预算口径虚拟经营利润', '—', ...years.map(year => unitValue(recordTargetForYear(record, year), 'virtual_profit')), '2.1 表1'];
    return { columns: table.columns, rows: [revenueDone, revenueChallenge, margin, virtual] };
  }
  if (scope === 'company' && section === '2.1' && index === 1) {
    const years = planningYears(record), base = baseYear(record);
    const selectedRevenue = TIER_TABLES.company.columns.map((column) => {
      const value = companyRevenue?.cells[Number(column)];
      const mark = companyRevenue?.marks[Number(column)];
      return mark && !mark.pending && parseTargetAmount(value) !== null ? value : undefined;
    });
    const annual = years.map((year, offset) => recordFinanceCell(record, year, offset ? years[offset - 1] : base,
      selectedRevenue[offset - 1] === undefined, selectedRevenue[offset]));
    return { columns: table.columns, rows: table.templateRows.map((row, i) => i ? row : [
      row[0], row[1], baseline(record, 'revenue') || baseline(record, 'gross_profit') ? baselineFinanceCell(record) : row[2],
      ...annual.map((value, offset) => value ?? row[offset + 3] ?? ''), '2.1 表1',
    ]) };
  }
  if (scope === 'company' && section === '4.1' && index === 0) {
    const groups = [['revenue', 'gross_profit', 'gross_margin_rate', 'expense'], ['core_product_revenue_rate', 'core_customer_revenue_rate', 'new_customer_revenue_rate', 'new_business_revenue_rate'], ['headcount', 'per_person_gross_profit']];
    return { columns: table.columns, rows: table.templateRows.map((row, i) => row.map((cell, c) => c === 1 ? groups[i].map(key => baselineValue(record, key)).join(' / ') : c === 5 ? '1.1' : cell)) };
  }
  if ((scope === 'company' && section === '5.1') || (scope === 'product_line' && section === '6.1')) {
    const columns = table.columns.length === 8 ? [...table.columns.slice(0, 4), '影响（1–5）', '可能性（1–5）', ...table.columns.slice(4)] : table.columns;
    const rows = riskModel(record, section).map(item => {
      const raw = item.raw;
      return [item.id, text(raw.category) || text(raw.risk_category), text(raw.target) || text(raw.affected_target), item.name, item.impact === null ? '—' : String(item.impact), item.likelihood === null ? '—' : String(item.likelihood), text(raw.trigger) || text(raw.signal), item.mitigation, item.owner, text(raw.support_request)];
    });
    return { columns, rows: rows.length ? rows : [Array<string>(columns.length).fill('—')] };
  }
  return null;
}
