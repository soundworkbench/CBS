import type { Table, Growth, Reconciliation, Targets, TargetTiers } from '../../shared/panels';
import { num, text } from '../../shared/legacy/planning-record-model';
import { baseYear, metricValue, recordFinanceCell, recordTargetForYear } from '../../shared/legacy/planning-record-tables';
import { hasValue, type StoredRow } from '../../shared/legacy/planning-cell-grid';
import { parseTargetAmount, readTierYears, targetAmountInWan, TIER_TABLES, TARGET_TIERS, isTierScope, type TierYears } from '../../shared/legacy/target-tiers';
import { planningYears, targetTierList, workbenchTargetTiers } from '../mcp/target-tiers';
import type { Query } from '../database';
import { sectionConfirmed } from '../section-confirmation';
import { chapters, liveLines, readLine, recordOf, type Actor } from './annual';
import { loadFigures, type Metrics } from './base-figures';

const targetSections = {
  company: { financial: '2.1', positioning: '2.6' },
  product_line: { financial: '3.1', positioning: '3.7' },
  sales: { financial: '2.1', positioning: '2.4' },
  research: { financial: '2.1', positioning: '2.2' },
  function: { financial: '2.1', positioning: '2.2' },
};

export async function targets(query: Query, actor: Actor, lineId: string): Promise<Targets> {
  const line = await readLine(query, lineId);
  const record = recordOf(line);
  const years = planningYears(record.planning_years, line.recordId);
  const baseline = baseYear(record);
  const { financial, positioning } = targetSections[line.scope];
  const figures = await loadFigures(query, baseline);
  const panels = await chapters(query, line, actor, [financial, positioning], figures);
  const metrics = line.scope === 'company' ? figures?.company : figures?.units.find((unit) => unit.lineId === line.id || unit.name === line.name)?.metrics;
  const finance = panels.find((chapter) => chapter.number === financial)?.tables ?? [];
  const targetSummary = finance[0]
    ? financialTargetTiers(finance[0], record, years, line.scope)
    : displayTargetTiers(record, years, line.scope, (await workbenchTargetTiers(query, [line.id])).get(line.id));
  return {
    years, baseYear: baseline, tiers: targetSummary,
    financial: finance[0] ?? null, scorecard: finance[1] ? scorecard(finance[1], finance[0], record, years, line.scope, metrics) : null,
    positioning: panels.find((chapter) => chapter.number === positioning)?.tables ?? [],
    actual: figures && metrics ? {
      year: figures.year, month: figures.month, revenue: metrics.shipped, gross: metrics.gross, perHead: metrics.perHead,
      marginRate: metrics.gross !== null && metrics.revenue ? metrics.gross / metrics.revenue : null,
    } : null,
  };
}

function financialTargetTiers(financial: Table, record: ReturnType<typeof recordOf>, years: number[], scope: string): TargetTiers {
  if (!isTierScope(scope)) return [];
  const layout = TIER_TABLES[scope];
  return TARGET_TIERS.flatMap((tier) => {
    const row = financial.rows.find(({ key }) => key === layout.rows[tier]);
    return layout.columns.flatMap((column, index): TargetTiers => {
      const year = years[index];
      const amount = parseTargetAmount(row?.cells[Number(column)]);
      if (amount === null || !Number.isFinite(year)) return [];
      const mark = row?.marks[Number(column)];
      if (mark?.pending) return [{ tier, year, amount, unit: '万元', source: '三年目标表（预填待确认）', prefill: true }];
      if (scope === 'company' && tier === '达标' && !mark) {
        const approval = text(recordTargetForYear(record, year)?.approval_status);
        if (approval === '批准') return [{ tier, year, amount, unit: '万元', source: '公司规划正本（已批准）' }];
        if (approval === '拟议') return [{ tier, year, amount, unit: '万元', source: '公司规划正本（拟议）', proposed: true }];
      }
      return [{ tier, year, amount, unit: '万元', source: '三年目标表' }];
    });
  });
}

const scorecardMetrics = [
  [/新(?:产品|业务).*占比/, 'new_business_revenue_rate'],
  [/人均毛利/, 'per_person_gross_profit'],
  [/非薪酬包费用占比降低率/, 'non_payroll_expense_rate_reduction'],
  [/核心产品.*占比/, 'core_product_revenue_rate'],
  [/优质客户与核心区域.*占比/, 'quality_customer_core_region_revenue_rate'],
  [/预研成果与 CBB.*占比/, 'research_cbb_revenue_rate'],
  [/员工结构.*占比/, 'qualified_employee_rate'],
] as const;

function scorecard(table: Table, financial: Table | undefined, record: ReturnType<typeof recordOf>,
  years: number[], scope: string, metrics?: Metrics): Table {
  const revenue = financial?.rows.find(({ cells }) => /收入[·・]?达标/.test(cells[0]));
  const profit = financial?.rows.find(({ cells }) => /^毛利(?!率)/.test(cells[0]));
  const company = scope === 'company';
  const baseline = baseYear(record);
  const displayedYears = [baseline, ...years];
  return {
    ...table,
    rows: table.rows.map((row) => {
      const label = row.cells[1] ?? '';
      const key = scorecardMetrics.find(([pattern]) => pattern.test(label))?.[1];
      const combined = /收入.*毛利/.test(label);
      if (!key && !combined) return row;
      const cells = [...row.cells];
      const marks = [...row.marks];
      displayedYears.forEach((year, index) => {
        const column = index + 2;
        if (column >= cells.length) return;
        const source = company || index === 0 ? index + 1 : 2 * index;
        const sales = revenue?.cells[source];
        const fromFinancial = company && combined && index > 0 && parseTargetAmount(sales) !== null;
        if (!fromFinancial && (marks[column] || (hasValue(cells[column]) && cells[column] !== '引用上表'))) return;
        if (fromFinancial && !revenue?.marks[source] && !profit?.marks[source]) {
          const fromRecord = recordFinanceCell(record, year, displayedYears[index - 1], !revenue?.marks[source - 1]);
          if (fromRecord) {
            cells[column] = fromRecord;
            marks[column] = null;
            return;
          }
        }
        if (combined) {
          const grossCell = profit?.cells[source];
          const gross = company ? grossCell?.split('/')[0]?.trim() : grossCell;
          const fromBase = (amount?: number | null) => index === 0 && amount != null ? amount + ' 万元' : undefined;
          const financeValue = (entry: string | undefined, actual?: number | null) =>
            entry && hasValue(entry) ? entry : fromBase(actual);
          const sale = financeValue(sales, metrics?.shipped);
          const margin = financeValue(gross, metrics?.gross);
          const growth = (entry: typeof revenue) => {
            const explicit = entry?.cells[source + 1];
            if (!company && index && explicit && hasValue(explicit)) return '（同比 ' + explicit + '）';
            return '';
          };
          if (sale || margin) {
            cells[column] = [sale && '收入 ' + sale + growth(revenue), margin && '毛利 ' + margin + growth(profit)].filter(Boolean).join(' / ');
            marks[column] = [revenue?.marks[source], profit?.marks[source]].find((mark) => mark?.pending) ??
              revenue?.marks[source] ?? profit?.marks[source] ?? null;
          } else if (cells[column] === '引用上表') cells[column] = '—';
        } else if (key) {
          cells[column] = metricValue(record, year, key) ||
            (key === 'per_person_gross_profit' && index === 0 && metrics?.perHead != null ? metrics.perHead + ' 万元/人' : cells[column]);
        }
      });
      return { ...row, cells, marks };
    }),
  };
}

export function displayTargetTiers(record: ReturnType<typeof recordOf>, years: number[], scope: string,
  tiers: { accepted: TierYears; available: TierYears } | undefined): TargetTiers {
  const accepted = targetTierList(tiers?.accepted, years);
  const confirmed = scope === 'company' ? companyTargetSummary(record, years, accepted) : accepted;
  const prefills = targetTierList(tiers?.available, years)
    .filter((candidate) => !confirmed.some(({ year, tier }) => candidate.year === year && candidate.tier === tier))
    .map((item) => ({ ...item, source: '三年目标表（预填待确认）', prefill: true }));
  return [...confirmed, ...prefills];
}

export function companyTargetSummary(record: ReturnType<typeof recordOf>, years: number[], filled: TargetTiers): TargetTiers {
  const standard = years.flatMap((year): TargetTiers => {
    const target = recordTargetForYear(record, year);
    const revenue = num(target?.revenue);
    if (target && text(target.approval_status) === '批准' && revenue !== null) {
      const amount = targetAmountInWan(revenue, text(target.unit));
      if (amount !== null) return [{ tier: '达标', year, amount, unit: '万元', source: '公司规划正本（已批准）' }];
    }
    return filled.filter((item) => item.tier === '达标' && item.year === year);
  });
  return [...standard, ...filled.filter((item) => item.tier === '挑战')];
}

const growthSections = {
  company: ['2.3', '2.9', '4.1', '4.2'],
  product_line: ['3.3', '3.15', '3.19', '5.1', '5.3', '5.5'],
  sales: ['2.3', '2.10', '4.1', '4.2'],
  research: ['2.2'],
  function: ['2.2'],
};

type GrowthSource = {
  line: string; name: string; record_id: string; planning_years: unknown;
  target: StoredRow[] | null; forecast: StoredRow[] | null; confirmed: string[];
};

function forecastTotal(rows: StoredRow[] | null, confirmed: boolean) {
  const value = (row: StoredRow, index: number) => {
    const cell = row.cells?.[index];
    return cell?.src === 'assistant' && !confirmed ? undefined : cell?.v;
  };
  const live = rows?.filter((row) => !row.deleted) ?? [];
  // 3.15 表 2 的 t0 是年度切片，t1 是同一切片的合计。
  for (const row of live.filter(({ key }) => key === 't1' || key === 't0').sort((a, b) => b.key.localeCompare(a.key))) {
    const total = parseTargetAmount(value(row, 5));
    if (total !== null) return total;
  }
  const amounts = live.filter(({ key }) => key.startsWith('n')).map((row) => parseTargetAmount(value(row, 5)));
  return amounts.length && amounts.every((amount) => amount !== null)
    ? amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0) : null;
}

export async function growth(query: Query, actor: Actor, lineId: string): Promise<Growth> {
  const line = await readLine(query, lineId);
  const [sections, reconciliation] = await Promise.all([
    chapters(query, line, actor, growthSections[line.scope]), growthReconciliation(query),
  ]);
  return { reconciliation, sections };
}

export async function growthReconciliation(query: Query, defaultBaseYear?: number): Promise<Reconciliation[]> {
  const scope = 'product_line';
  const data = await query<GrowthSource>(`SELECT l.line_id AS line, l.name, l.record_id,
      coalesce(l.mcp_plan->'planning_years', l.line_values->'planning_years', l.source_records->0->'record'->'planning_years') AS planning_years,
      target.rows AS target, forecast.rows AS forecast, confirmed.sections AS confirmed
      FROM planning.planning_lines l
      LEFT JOIN planning.plan_line_owner_state owner ON owner.product_line_id = l.product_line_id
      CROSS JOIN LATERAL (
        SELECT ARRAY(SELECT s.section_number FROM planning.plan_sections s
          LEFT JOIN planning.plan_section_statuses status ON status.product_line_id = l.product_line_id
            AND status.scope = s.scope AND status.section_number = s.section_number
          WHERE s.scope = $1 AND s.section_number IN ($2, '3.15') AND ${sectionConfirmed}) AS sections
      ) confirmed
      LEFT JOIN planning.plan_table_contents target ON target.line_id = l.line_id AND target.scope = $1
        AND target.section_number = $2 AND target.table_index = 0
      LEFT JOIN planning.plan_table_contents forecast ON forecast.line_id = l.line_id AND forecast.scope = $1
        AND forecast.section_number = '3.15' AND forecast.table_index = 1
      WHERE ${liveLines} AND l.status = 'active'
      ORDER BY l.position, l.line_id`, [scope, TIER_TABLES[scope].section]);
  return data.map((row): Reconciliation => {
    const year = planningYears(row.planning_years, row.record_id, defaultBaseYear)[0];
    const target = readTierYears(row.target, scope, row.confirmed.includes(TIER_TABLES[scope].section)).达标[0];
    const forecast = forecastTotal(row.forecast, row.confirmed.includes('3.15'));
    return {
      line: row.line, name: row.name, year, target, forecast,
      difference: target === null || forecast === null ? null : Math.round((forecast - target) * 1e6) / 1e6,
    };
  });
}
