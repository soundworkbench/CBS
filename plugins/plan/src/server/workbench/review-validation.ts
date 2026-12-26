import type { ReviewSummary, TargetDifference } from '../../shared/annual-review';
import type { Chapter, Check, Table } from '../../shared/panels';
import { parseTargetAmount, targetAmountInWan } from '../../shared/legacy/target-tiers';
import { num, riskModel, text } from '../../shared/legacy/planning-record-model';
import { reviewPathColumns } from '../../shared/legacy/planning-section-rows';
import type { Query } from '../database';
import { currentTargetTiers, planningYears } from '../mcp/target-tiers';
import { listUnits, projection, recordOf, type LineRow } from './annual';
import { readPlanningAnnualRules, type PlanningAnnualRules } from './planning-settings';
import { companyTargetSummary, growthReconciliation } from './strategy';

const titles = ['四要素', '状态分开', '毛利齐全', '毛利公式', '覆盖倍数', '市场重叠'];
const pathStates = ['探索', '承诺', '批准'];
const round = (value: number) => Math.round(value * 1e6) / 1e6;
const difference = (line: string, name: string, year: number, target: number | null, total: number | null): TargetDifference =>
  ({ line, name, year, target, total, difference: target === null || total === null ? null : round(total - target) });

function check(index: number, summary: string, items: Check['items'] = [], result = items.length ? '未通过' : '通过'): Check {
  return { id: 'C' + (index + 1), title: titles[index], summary, items, result };
}

function annualTable(chapters: Chapter[], section: string, table: number): Table | undefined {
  return chapters.find(({ number }) => number === section)?.tables.find(({ index }) => index === table);
}

function usableCell(row: Table['rows'][number], column: number) {
  return row.marks[column]?.pending ? '' : row.cells[column]?.trim() ?? '';
}

// recordOf already fills in missing years, so the configured default needs the original declaration.
function declaredYears({ raw, values, source }: LineRow) {
  const record = raw ?? { ...(source?.body as Record<string, unknown> | undefined), ...source };
  return values?.planning_years ?? record.planning_years;
}

function productChecks(line: LineRow, chapters: Chapter[], base: number | null, stretch: number | null,
  rules: PlanningAnnualRules): Check[] {
  const record = recordOf(line);
  const projected = projection(line, record);
  const paths = projected?.paths.rows ?? [];
  const sourcePaths = Array.isArray(record.growth_paths) ? record.growth_paths as Record<string, unknown>[] : [];
  const pathTable = annualTable(chapters, '3.3', 1);
  const pathRows = pathTable?.rows ?? [];
  const market = annualTable(chapters, '3.4', 0);
  const missingNames: Check['items'] = [];
  const illegalStates: Check['items'] = [];
  const missingMargins: Check['items'] = [];
  const invalidFormulas: Check['items'] = [];
  const markets = new Map<string, { name: string; counted: boolean }[]>();
  const coveredPaths = new Set<string>();
  const states = new Map<string, number>();
  let coverage = 0;
  const inputs = Object.fromEntries(Object.entries(reviewPathColumns)
    .map(([key, label]) => [key, pathTable?.columns.indexOf(label) ?? -1])) as Record<keyof typeof reviewPathColumns, number>;
  const cells = (row: Table['rows'][number] | undefined, key: keyof typeof inputs) => {
    const column = inputs[key];
    return row?.marks[column]?.pending === false ? usableCell(row, column) : undefined;
  };
  const split = (value: string) => value.split(/[、,，;；\n]+/).map((item) => item.trim()).filter(Boolean);
  const sourceText = (value: unknown[]) => value.map((item) => typeof item === 'string' ? item : text(
    (item as { name?: unknown; id?: unknown } | null)?.name ?? (item as { id?: unknown } | null)?.id)).filter(Boolean);
  type Path = (typeof paths)[number];
  const entries: { path?: Path; row?: Table['rows'][number] }[] = paths.map((path) => ({
    path, row: pathRows.find((row) => !row.added && usableCell(row, 0) === path.id),
  }));
  entries.push(...pathRows.filter((row) => row.added && row.cells.some((_, col) => usableCell(row, col))).map((row) => ({ row })));

  for (const { path, row } of entries) {
    const id = path?.id ?? (row ? usableCell(row, 0) : '');
    const name = path?.name ?? (row ? usableCell(row, 3) || id || row.key : '');
    const source = sourcePaths.find((item) => item.id === id);
    const groups = {
      market: path?.targetMarkets.map(({ id }) => id) ?? [],
      customers: path?.targetCustomers ?? [],
      products: sourceText(path?.products ?? []),
      technologies: sourceText(path?.technologies ?? (Array.isArray(source?.technologies) ? source.technologies : [])),
    };
    const named = (Object.keys(groups) as (keyof typeof groups)[]).map((key) => {
      const override = cells(row, key);
      return override === undefined ? groups[key] : split(override);
    });
    const missing = ['市场', '客户类别', '产品', '技术'].filter((_, index) => !named[index].length);
    if (missing.length || !id) missingNames.push({ name, detail: '缺少' + [...(!id ? ['路径编号'] : []), ...missing].join('、') });

    const state = cells(row, 'state') ?? path?.state ?? '';
    const role = cells(row, 'role') ?? path?.revenueRole ?? '';
    if (!pathStates.includes(state)) illegalStates.push({ name, detail: '状态应为探索、承诺或批准' });
    if (!['产品与服务', '渠道归因'].includes(role)) illegalStates.push({ name, detail: '收入归因应为产品与服务或渠道归因' });
    states.set(state, (states.get(state) ?? 0) + 1);

    const revenueInput = cells(row, 'revenue');
    const marginInput = cells(row, 'margin');
    const ordinaryRevenue = row ? usableCell(row, 4) : '';
    const hasRevenue = Boolean(revenueInput || path?.revenue || ordinaryRevenue);
    const revenue = revenueInput !== undefined ? parseTargetAmount(revenueInput)
      : path?.revenue ? targetAmountInWan(path.revenue.base, path.revenue.unit ?? '万元') : parseTargetAmount(ordinaryRevenue);
    const margin = marginInput !== undefined ? parseTargetAmount(marginInput)
      : num(path?.margin) ?? parseTargetAmount(row && usableCell(row, 5));
    if (hasRevenue && revenue === null) missingMargins.push({ name, detail: '收入金额或单位无效' });
    if (hasRevenue && margin === null) missingMargins.push({ name, detail: '已填收入，缺少有效毛利' });

    if (coveredPaths.has(id)) {
      missingNames.push({ name, detail: '路径编号重复，请合并重复行' });
      continue;
    }
    coveredPaths.add(id);
    const counted = role === '产品与服务' && revenue !== null && revenue > 0;
    if (counted) coverage += revenue;
    for (const marketId of new Set(named[0])) {
      if (!markets.has(marketId)) markets.set(marketId, []);
      markets.get(marketId)!.push({ name, counted });
    }
  }
  if (!entries.length) missingNames.push({ name: line.name, detail: '缺少可核验的产品线增量路径' });

  const column = (pattern: RegExp) => market?.columns.findIndex((label) => pattern.test(label)) ?? -1;
  const [capacityColumn, shareColumn, rateColumn, resultColumn, nameColumn] =
    [/容量/, /预计份额/, /预计毛利率/, /预计毛利(?!率)/, /细分市场/].map(column);
  const asRate = (value: string) => {
    if (!/^\d+(?:\.\d+)?%?$/.test(value)) return null;
    const rate = num(Number(value.replace(/%$/, '')));
    return rate === null ? null : value.endsWith('%') ? rate / 100 : rate;
  };
  let formulaCount = 0;
  if (market && [capacityColumn, shareColumn, rateColumn, resultColumn].every((index) => index >= 0)) {
    for (const row of market.rows.filter(({ total }) => !total)) {
      const capacityInput = usableCell(row, capacityColumn);
      const shareInput = usableCell(row, shareColumn);
      const rateInput = usableCell(row, rateColumn);
      const resultInput = usableCell(row, resultColumn);
      const marketName = usableCell(row, nameColumn);
      const facts = projected?.marketChoices?.rows.filter((item) => String(item.marketName) === marketName);
      const source = facts?.length === 1 ? facts[0] : undefined;
      const hasSourceCapacity = num(source?.capacityValue) !== null;
      if (!capacityInput && !shareInput && !rateInput && !resultInput && !hasSourceCapacity) continue;

      const capacity = parseTargetAmount(capacityInput);
      const share = asRate(shareInput);
      const rate = asRate(rateInput);
      const actual = parseTargetAmount(resultInput);
      const validRates = share !== null && rate !== null && share >= 0 && share <= 1 && rate >= 0 && rate <= 1;
      // Imported foreign-currency facts carry the legacy formula result and its input ratios.
      const legacyFormula = !capacityInput && hasSourceCapacity && source?.expectedShare === share
        && source?.expectedMarginRate === rate ? num(source?.expectedMargin) : null;
      const expected = validRates ? (capacity === null ? legacyFormula : capacity * share * rate) : null;
      if (expected === null || actual === null || Math.abs(expected - actual) > 0.050001) {
        invalidFormulas.push({ name: marketName || usableCell(row, 0) || row.key, detail: '请核对容量、份额、毛利率与预计毛利（万元）' });
      } else formulaCount++;
    }
  }

  const targetDetail = (label: string, value: number | null) =>
    ({ name: label, detail: value === null || value <= 0 ? '缺少有效目标' : (coverage / value).toFixed(2) + ' 倍' });
  const coverageItems = [targetDetail('达标', base), targetDetail('挑战', stretch)];
  const coverageStatus = base === null || stretch === null || base <= 0 || stretch <= 0
    || coverage < base * rules.minBaseCoverageRatio
    ? '未通过' : coverage < stretch * rules.minStretchCoverageRatio ? '提示' : '通过';
  const overlaps = [...markets].filter(([, paths]) => paths.length > 1);
  const duplicateRevenue = overlaps.some(([, paths]) => paths.filter(({ counted }) => counted).length > 1);
  return [
    check(0, '逐条核对市场、客户类别、产品和技术。', missingNames),
    check(1, [...states].map(([state, count]) => state + ' ' + count + ' 条').join('、') || '没有可核验的路径状态。', illegalStates),
    check(2, '每条有收入的路径都须有毛利。', missingMargins),
    check(3, `容量 × 份额 × 毛利率，已核算 ${formulaCount} 行。`, invalidFormulas,
      invalidFormulas.length ? '未通过' : formulaCount ? '通过' : '提示'),
    check(4, `去重后的产品与服务路径收入 ${round(coverage)} 万元，渠道归因单列。`, coverageItems, coverageStatus),
    check(5, '同一细分市场只可有一条计入产品与服务收入的路径。',
      overlaps.map(([name, paths]) => ({ name, detail: paths.map((path) => path.name).join('、') })),
      duplicateRevenue ? '未通过' : overlaps.length ? '提示' : '通过'),
  ];
}

export async function validateAnnual(query: Query, line: LineRow, chapters: Chapter[]): Promise<ReviewSummary> {
  const record = recordOf(line);
  const rules = await readPlanningAnnualRules(query);
  const outOfTolerance = (value: number | null) => value === null || !(Math.abs(value) <= rules.targetDiffToleranceWan);
  const years = planningYears(declaredYears(line), line.recordId, rules.defaultBaseYear);
  const [units, forecasts] = await Promise.all([listUnits(query), growthReconciliation(query, rules.defaultBaseYear)]);
  const products = units.filter(({ scope }) => scope === 'product_line');
  const tiers = await currentTargetTiers(query, [...new Set([line.id, ...products.map(({ id }) => id)])]);
  const own = tiers.get(line.id);
  const crossLine = forecasts.map(({ line, name, year, target, forecast }) => difference(line, name, year, target, forecast));
  const productYears = line.scope === 'company' ? await query<{ line_id: string; record_id: string; years: unknown }>(`SELECT line_id, record_id,
      coalesce(line_values->'planning_years', mcp_plan->'planning_years', source_records->0->'record'->'planning_years') AS years
    FROM planning.planning_lines WHERE line_id = ANY($1::text[])`, [products.map(({ id }) => id)]) : [];
  const yearsByLine = new Map(productYears.map((row) => [row.line_id, planningYears(row.years, row.record_id, rules.defaultBaseYear)]));
  const official = companyTargetSummary(record, years, []);
  const company = line.scope === 'company' ? years.map((year, index) => {
    const amounts = products.map(({ id }) => tiers.get(id)?.达标[yearsByLine.get(id)?.indexOf(year) ?? -1]);
    const total = amounts.length && amounts.every((amount): amount is number => amount != null)
      ? round(amounts.reduce((sum, value) => sum + value, 0)) : null;
    return difference(line.id, line.name, year, official.find((item) => item.year === year)?.amount ?? own?.达标[index] ?? null, total);
  }) : [];
  const checks = line.scope === 'product_line' ? productChecks(line, chapters, own?.达标[0] ?? null, own?.挑战[0] ?? null, rules)
    : titles.map((title, index) => ({ id: 'C' + (index + 1), title, summary: '本项适用于产品线增量路径。', result: '不适用', items: [] }));
  const blockers = checks.filter(({ result }) => result === '未通过')
    .map(({ id, title, summary, items }) => ({ code: id, message: title + ' · ' + summary, items }));
  const redFlags = checks.filter(({ result }) => result === '提示')
    .map(({ id, title, summary, items }) => ({ code: id, message: title + ' · ' + summary, items }));
  const sales = line.scope === 'sales' ? official.map(({ year, amount }) =>
    difference(line.id, line.name, year, amount, own?.达标[years.indexOf(year)] ?? null)) : [];
  const required = line.scope === 'company' ? company : [...sales, ...crossLine.filter((row) => row.line === line.id)];
  for (const row of required) {
    if (outOfTolerance(row.difference)) blockers.push({
      code: 'TARGET_RECONCILIATION',
      message: row.name + ' ' + row.year + (row.difference === null ? ' 年缺少可对账的达标目标或合计。' : ` 年达标目标差额 ${row.difference} 万元。`),
      items: [],
    });
  }
  if (line.scope === 'sales' && own?.达标[0] == null) {
    blockers.push({ code: 'TARGET_RECONCILIATION', message: '请填写或确认销售单元的年度达标目标。', items: [] });
  }
  const filled = chapters.some(({ tables }) => tables.some(({ rows }) => rows.some((row) =>
    row.marks.some((mark, index) => mark && !mark.pending && Boolean(usableCell(row, index))))));
  if (!filled && !record.targets_3y.length && !record.sections.some((section) => section.table_rows?.length)) {
    blockers.push({ code: 'ANNUAL_CONTENT_MISSING', message: '请先填写年度规划内容。', items: [] });
  }
  for (const row of crossLine.filter((item) => item.line !== line.id && outOfTolerance(item.difference))) {
    redFlags.push({ code: 'CROSS_LINE_TARGET', message: row.name + ' ' + row.year +
      (row.difference === null ? ' 年缺少对账数据。' : ` 年达标目标差额 ${row.difference} 万元。`), items: [] });
  }
  const riskSection = line.scope === 'company' ? '5.1' : '6.1';
  for (const risk of riskModel(record, riskSection)) {
    if ((risk.impact ?? 0) * (risk.likelihood ?? 0) >= rules.highRiskScoreThreshold) {
      redFlags.push({ code: 'HIGH_RISK', message: risk.name + ' · ' + (risk.mitigation || '待补缓释措施'), items: [] });
    }
  }
  return { checks, blockers, redFlags, differences: [...company, ...sales, ...crossLine] };
}
