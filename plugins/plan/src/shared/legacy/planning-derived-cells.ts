import { planningCell } from './planning-copy.js';
import { baseYear } from './planning-record-tables.js';
import { num, planningYears, text, type PlanningRecordLike, type Row } from './planning-record-model.js';

/**
 * Values of the template rows that are derived from the plan record (the rows
 * `calculatedRow` locks): the 3.3 bridge opening/closing rows and the 5.7
 * gross profit row. Amounts are shown in 万元 with thousands separators; a value that
 * the record cannot support stays empty.
 */

/** Revenue in the plan is tax-inclusive (K-01), the gross margin rate is on tax-exclusive revenue. */
export const REVENUE_TAX_FACTOR = 1.05;

const SCALE: Record<string, number> = { '万元': 1, '亿元': 10000, '元': 0.0001 };
/** Thousands separators, like the cells owners fill by hand. */
const shown = (value: number) => Number(value.toFixed(4)).toLocaleString('en-US', { maximumFractionDigits: 4 });
const amount = (value: unknown, unit: unknown) => { const n = num(value), scale = SCALE[text(unit)]; return n === null || scale === undefined ? null : n * scale; };

type Money = { revenue: number | null; profit: number | null; rate: number | null };
const only = (rows: Row[]) => rows.length === 1 ? rows[0] : undefined;
const NONE: Money = { revenue: null, profit: null, rate: null };

function baselineMoney(record: PlanningRecordLike | null | undefined, year: number): Money {
  if (!record) return NONE;
  const metric = (names: string[]) => only(record.baseline_metrics.filter(row => row.year === year && names.includes(text(row.metric))));
  const revenue = metric(['revenue', '收入']), profit = metric(['gross_profit', '毛利']), rate = metric(['gross_margin_rate', '毛利率']);
  return { revenue: revenue ? amount(revenue.value, revenue.unit) : null, profit: profit ? amount(profit.value, profit.unit) : null, rate: rate ? num(rate.value) : null };
}
function targetMoney(record: PlanningRecordLike | null | undefined, year: number): Money {
  const row = record ? only(record.targets_3y.filter(item => item.year === year)) : undefined;
  return row ? { revenue: amount(row.revenue, row.unit), profit: amount(row.gross_profit, row.unit), rate: num(row.gross_margin_rate) } : NONE;
}

/** "8,550" → 8550; "74%" → 0.74 (also a bare number under a （%） label). */
function parseCell(raw: string, label: string, rate: boolean): number | null {
  const value = planningCell(raw).replace(/[,，\s]/g, '');
  if (!/^-?\d+(?:\.\d+)?%?$/.test(value)) return null;
  const n = Number(value.replace('%', ''));
  if (!rate) return n * (SCALE[(label.match(/（(万元|亿元|元)）/) ?? [])[1]] ?? 1);
  return value.endsWith('%') || /（%）/.test(label) ? n / 100 : n;
}

/**
 * Money read from the owner's 3.1 first table (指标 | 基准年 | 第 1 年 | 增长率 | 第 2 年 | 增长率 | 第 3 年 | 增长率).
 * `rows` are that table's cells with stored content merged in; position 0 is the base year, 1–3 the plan years.
 */
function financeMoney(rows: string[][] | undefined, position: number): Money {
  const column = [1, 2, 4, 6][position];
  const find = (names: string[]) => rows?.find(row => names.includes(planningCell(row[0] ?? '').replace(/（.*?）/g, '').trim()));
  const read = (names: string[], rate: boolean) => { const row = find(names); return row && column < row.length ? parseCell(row[column] ?? '', planningCell(row[0] ?? ''), rate) : null; };
  return { revenue: read(['收入·达标', '收入'], false), profit: read(['毛利'], false), rate: read(['毛利率'], true) };
}

/** Gross profit as the line filled it; otherwise tax-exclusive revenue × margin rate. */
export function grossProfit(money: Money): number | null {
  if (money.profit !== null) return money.profit;
  return money.revenue !== null && money.rate !== null ? money.revenue / REVENUE_TAX_FACTOR * money.rate : null;
}

export type OwnContent = { rows: { key: string; deleted?: boolean; cells: Record<string, { v: string }> }[] } | null;
export type DerivedSource = { record?: PlanningRecordLike | null; years?: { base: number; plan: number[] }; finance?: string[][]; own?: OwnContent };

/** Derived cells of one product-line table; `rows` are the base rows of that table. The owner's 3.1 cells win over the plan record. */
export function derivedCells(section: string, index: number, rows: string[][], source: DerivedSource): string[][] {
  const { record, finance, own } = source;
  const years = source.years ?? (record ? { base: baseYear(record), plan: planningYears(record).slice(0, 3) } : null);
  if (!years) return rows;
  const pick = (position: number): Money => {
    const own = financeMoney(finance, position), year = position === 0 ? years.base : years.plan[position - 1];
    const fallback = position === 0 ? baselineMoney(record, year) : targetMoney(record, year);
    return { revenue: own.revenue ?? fallback.revenue, profit: own.profit ?? fallback.profit, rate: own.rate ?? fallback.rate };
  };
  if (section === '3.3' && index === 0) {
    // Opening = base year for year 1, the previous year's target afterwards; closing = this year's 3.1 target.
    const churn = (kind: 'revenue' | 'profit', position: number): number | null => {
      const at = rows.findIndex(row => new RegExp(`^流失、退出及不可复用${kind === 'revenue' ? '收入' : '毛利'}`).test(text(row[0])));
      const stored = at < 0 ? undefined : own?.rows.find(item => item.key === `t${at}` && !item.deleted)?.cells[String(position + 1)]?.v;
      return stored === undefined ? null : parseCell(stored, '', false);
    };
    return rows.map(row => {
      const label = text(row[0]);
      const retained = /^可保有存量收入/.test(label) ? 'revenue' : /^可保有存量毛利/.test(label) ? 'profit' : null;
      if (retained) {
        const next = [...row];
        for (let position = 0; position < 3; position++) {
          const open = pick(position), lost = churn(retained, position);
          const opening = retained === 'revenue' ? open.revenue : open.profit;
          if (opening !== null && lost !== null && position + 1 < next.length) next[position + 1] = shown(opening - lost);
        }
        return next;
      }
      const kind = /^期初收入/.test(label) ? 'open-revenue' : /^期初毛利/.test(label) ? 'open-profit' : /^期末目标收入/.test(label) ? 'close-revenue' : /^期末目标毛利/.test(label) ? 'close-profit' : '';
      if (!kind) return row;
      const next = [...row];
      for (let position = 0; position < 3; position++) {
        const money = pick(kind.startsWith('open') ? position : position + 1);
        const value = kind.endsWith('revenue') ? money.revenue : grossProfit(money);
        if (value !== null && position + 1 < next.length) next[position + 1] = shown(value);
      }
      return next;
    });
  }
  if (section === '5.7') {
    return rows.map(row => {
      if (text(row[1]) !== '毛利') return row;
      const next = [...row];
      [2, 3].forEach(column => { const value = grossProfit(pick(column - 2)); if (value !== null && column < next.length) next[column] = shown(value); });
      return next;
    });
  }
  return rows;
}
