import { planningYears, type PlanningRecordLike, type Row } from './planning-record-model.js';
import { baseYear } from './planning-record-tables.js';
import type { PlanningLineProjection } from './planning-section-rows.js';
import { projectSectionTable } from './planning-section-rows.js';

const value = (item: unknown) => item == null ? '' : String(item);
const percent = (item: unknown) => typeof item === 'number' && Number.isFinite(item) ? `${Number((item * 100).toFixed(4))}%` : '';
const wan = (amount: unknown, unit: string) => {
  const scale = ({ '万元': 1, '亿元': 10000, '元': 0.0001 } as Record<string, number>)[unit];
  return typeof amount === 'number' && scale !== undefined ? value(amount * scale) : '';
};

/** Preserve the template's columns and metric rows when prefilling one real line. */
export function materialTableRows(
  section: { number: string },
  table: { key: string; columns: string[]; templateRows: string[][] },
  index: number,
  line: PlanningLineProjection,
  record: PlanningRecordLike & { market_choices?: Row[] },
): string[][] {
  const rows = projectSectionTable('product_line', section, table, index, line).rows;
  if (section.number === '3.1' && index === 0) {
    const years = [baseYear(record), ...planningYears(record)];
    const metrics: Record<string, string> = { 收入: 'revenue', '收入·达标': 'revenue', 毛利: 'gross_profit', 毛利率: 'gross_margin_rate', 预算口径虚拟经营利润: 'virtual_profit' };
    return rows.map(row => {
      const metric = metrics[row[0].replace(/（.*?）/g, '').trim()];
      if (!metric) return row;
      const at = (year: number) => {
        if (year === years[0]) {
          const matches = record.baseline_metrics.filter((item) => item.year === year && [metric, row[0].replace(/（.*?）/g, '').trim()].includes(String(item.metric ?? '')));
          const item = matches.length === 1 ? matches[0] : null;
          return item ? metric === 'gross_margin_rate' ? percent(item.value) : wan(item.value, String(item.unit ?? '')) : '';
        }
        const matches = record.targets_3y.filter((item) => item.year === year);
        const item = matches.length === 1 ? matches[0] : null;
        if (item?.[metric] != null) return metric === 'gross_margin_rate' ? percent(item[metric]) : wan(item[metric], String(item.unit ?? ''));
        return '';
      };
      const filled = [...row];
      for (const [column, year] of [1, 2, 4, 6].map((column, i) => [column, years[i]])) if (column < filled.length) filled[column] = at(year);
      return filled;
    });
  }
  if (section.number === '3.4' && index === 0) return (line.marketChoices?.rows ?? []).map((choice) => {
    const source = record.market_choices?.find((item) => item.id === choice.id);
    const growth = source?.market_growth as { metric?: string; value?: unknown } | undefined;
    return [value(source?.region), value(choice.marketName), wan(choice.capacityValue, String(choice.capacityUnit ?? '')),
      growth?.metric === 'growth_rate' ? percent(growth.value) : '',
      [choice.lineOffersOnsale, choice.onsaleSolutions, choice.plannedSolutions].filter(Boolean).join('、'), '',
      percent(choice.expectedShare), percent(choice.expectedMarginRate), value(choice.expectedMargin), value(choice.status), value(choice.capacityCaliber), ...(projectSectionTable('product_line',section,table,index,line).columns.includes('原线')?[value(choice.source_line_id??choice.sourceLineId)]:[])];
  });
  return rows;
}
