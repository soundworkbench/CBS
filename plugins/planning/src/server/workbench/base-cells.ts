import type { Figures, Metrics, UnitFigures } from './base-figures';

export type BaseCell = { table: number; row: number; col: number; value: string };
type Table = { columns: string[]; templateRows: string[][] };
type Section = { number: string; tables: Table[] };
export type BasePrefill = { source: string; cells: BaseCell[] };

export const COMPANY_BASE_SECTIONS = ['1.1', '4.3'];
export const LINE_BASE_SECTIONS = ['2.1', '5.1', '5.6', '5.7'];

const plain = (value: string | undefined) => (value ?? '').replace(/\*\*|`/g, '').trim();
const label = (value: string | undefined) => plain(value).replace(/（.*?）/g, '').trim();
const placeholder = (value: string) => value === '' || /^<[^<>]*>$/.test(value);
export const baseSource = (figures: Figures) => `经营数据看板（${figures.year}年1–${figures.month}月累计，收入含税）`;

const PRODUCT_PACKAGES = { research: '产研', market: '产品管理及市场费用包', service: '技术服务费用包' } as const;
const CATEGORIES = ['人力成本', '业务费用', '管理分摊费用'];
const ratio = (value: number | null, base: number | null) => value === null || !base ? null : value / base;
const sum = (values: (number | null)[]) => values.some(value => value === null) ? null : values.reduce<number>((total, value) => total + value!, 0);

type Entity = { metrics: Metrics; budget: { std: number | null; challenge: number | null }; packages: UnitFigures['packages'] };
const packageTotal = (entity: Entity, name: string) => entity.packages[name] ? Object.values(entity.packages[name]).reduce((a, b) => a + b, 0) : null;

type Format = { amount: (value: number | null) => string | undefined; rate: (value: number | null, plainNumber: boolean) => string | undefined; count: (value: number | null) => string | undefined; perHead: (value: number | null) => string | undefined };
const thousands = (value: number) => Math.round(value).toLocaleString('en-US');
const one = (value: number) => String(Number(value.toFixed(1)));
const lineFormat: Format = {
  amount: value => value === null ? undefined : thousands(value),
  rate: (value, plainNumber) => value === null ? undefined : plainNumber ? one(value * 100) : `${one(value * 100)}%`,
  count: value => value === null ? undefined : one(value),
  perHead: value => value === null ? undefined : one(value),
};
const companyFormat: Format = {
  ...lineFormat,
  amount: value => value === null ? undefined : `${thousands(value)} 万元`,
  count: value => value === null ? undefined : `${one(value)} 人`,
  perHead: value => value === null ? undefined : `${one(value)} 万元/人`,
};

type RowSpec = { label: string; value?: string | undefined; share?: string | undefined; formula?: string | undefined };
type Layout = { labelCol: number; value?: RegExp; share?: RegExp; formula?: RegExp; source?: RegExp };

function fill(section: Section, tableIndex: number, layout: Layout, rows: RowSpec[], source: string, append = false): BaseCell[] {
  const table = section.tables[tableIndex];
  if (!table) return [];
  const column = (pattern?: RegExp) => pattern ? table.columns.findIndex(header => pattern.test(plain(header))) : -1;
  const cols = { value: column(layout.value), share: column(layout.share), formula: column(layout.formula), source: column(layout.source) };
  const cells: BaseCell[] = [];
  let extra = table.templateRows.length;
  for (const spec of rows) {
    let row = table.templateRows.findIndex(candidate => label(candidate[layout.labelCol]) === spec.label);
    if (row < 0 && append) { row = extra; extra += 1; cells.push({ table: tableIndex, row, col: layout.labelCol, value: spec.label }); }
    if (row < 0) continue;
    const existing = (col: number) => { const value = plain(table.templateRows[row]?.[col]); return placeholder(value) ? '' : value; };
    const put = (col: number, value: string | undefined) => { if (col >= 0 && value !== undefined) cells.push({ table: tableIndex, row, col, value }); };
    put(cols.value, spec.value); put(cols.share, spec.share);
    const filled = spec.value !== undefined || spec.share !== undefined || spec.formula !== undefined;
    if (!filled) continue;
    if (cols.source >= 0 && cols.source === cols.formula) put(cols.source, [spec.formula ?? existing(cols.source), source].filter(Boolean).join('；'));
    else { put(cols.formula, spec.formula); put(cols.source, source); }
  }
  return cells;
}

function lineEntity(figures: Figures, lineId: string): Entity | null {
  const units = figures.units.filter(unit => unit.lineId === lineId && unit.metrics.expense !== null);
  if (!units.length) return null;
  if (units.length === 1) return units[0];
  const metrics = (key: keyof Metrics) => sum(units.map(unit => unit.metrics[key]));
  const packages: UnitFigures['packages'] = Object.create(null);
  for (const unit of units) for (const [name, categories] of Object.entries(unit.packages)) for (const [category, amount] of Object.entries(categories)) {
    const bucket = packages[name] ??= Object.create(null); bucket[category] = (bucket[category] ?? 0) + amount;
  }
  const gross = metrics('gross'), heads = metrics('heads');
  return { metrics: { shipped: metrics('shipped'), revenue: metrics('revenue'), gross, expense: metrics('expense'), heads, perHead: ratio(gross, heads) }, budget: { std: null, challenge: null }, packages };
}

/** 指标行（收入、毛利、毛利率、费用包、人数、人均毛利），产品线 2.1 与 5.1 共用。 */
function indicatorRows(entity: Entity, format: Format, plainRate: boolean): RowSpec[] {
  const { shipped, revenue, gross, expense, heads, perHead } = entity.metrics;
  return [
    { label: '收入', value: format.amount(shipped) }, { label: '毛利', value: format.amount(gross) },
    { label: '毛利率', value: format.rate(ratio(gross, revenue), plainRate) },
    { label: '费用包', value: format.amount(expense) }, { label: '人数', value: format.count(heads) }, { label: '人均毛利', value: format.perHead(perHead) },
  ];
}

const pct = (value: number | null) => value === null ? undefined : `${one(value * 100)}%`;
const packageList = (unit: UnitFigures) => Object.entries(unit.packages)
  .filter(([name]) => name !== '战略补贴费用包')
  .map(([name, categories]) => [name || '未分类', Object.values(categories).reduce((a, b) => a + b, 0)] as const)
  .filter(([, amount]) => Math.abs(amount) >= 0.5).sort((a, b) => b[1] - a[1])
  .map(([name, amount]) => `${name} ${thousands(amount)}`).join('；');
const budgetText = (budget: { std: number | null; challenge: number | null }) =>
  budget.std === null && budget.challenge === null ? '' : `预算比例 达标${pct(budget.std) ?? '—'}／挑战${pct(budget.challenge) ?? '—'}`;
const joined = (values: (string | undefined)[]) => values.every(value => value === undefined) ? undefined : values.map(value => value ?? '—').join(' / ');

export function companyBaseCells(figures: Figures, section: Section): BaseCell[] {
  const source = baseSource(figures), f = companyFormat;
  const { shipped, revenue, gross, expense, heads, perHead, subsidy } = figures.company;
  if (section.number === '1.1') {
    const rows = indicatorRows({ metrics: { shipped, revenue, gross, expense, heads, perHead }, budget: figures.companyBudget, packages: {} }, f, false);
    return fill(section, 0, { labelCol: 1, value: /基准年/, source: /口径\/来源/ }, rows, source);
  }
  if (section.number !== '4.3') return [];
  const lines = figures.units.filter(unit => unit.kind === 'line'), sales = figures.units.filter(unit => unit.kind === 'sales'), management = figures.units.find(unit => unit.kind === 'function');
  const linePackage = (name: string) => lines.length ? lines.reduce((total, unit) => total + (packageTotal(unit, name) ?? 0), 0) : null;
  const triple = (values: (number | null)[]) => ({ value: joined(values.map(value => f.amount(value))), share: joined(values.map(value => pct(ratio(value, gross)))) });
  const product = triple([linePackage(PRODUCT_PACKAGES.research), linePackage(PRODUCT_PACKAGES.market), linePackage(PRODUCT_PACKAGES.service)]);
  const selling = triple([sum(sales.map(unit => unit.metrics.expense)), management?.metrics.expense ?? null, null]);
  const rows: RowSpec[] = [
    { label: '收入 / 毛利率 / 毛利', value: joined([f.amount(shipped), f.rate(ratio(gross, revenue), false), f.amount(gross)]) },
    { label: '产品研发 / 产品市场 / 技术服务', ...product }, { label: '销售 / 管理分摊 / 节点费用', ...selling },
    { label: '预算费用包合计', value: f.amount(expense), share: pct(ratio(expense, gross)), formula: ['三产品线+公研+职能管理+销售', budgetText(figures.companyBudget)].filter(Boolean).join('；') },
    { label: '战略投入/补贴', value: f.amount(subsidy), share: pct(ratio(subsidy, gross)), formula: budgetText(figures.subsidyBudget) || undefined },
    { label: '人数 / 人均毛利 / 人均费用 / 人均薪酬', value: joined([f.count(heads), f.perHead(perHead), f.perHead(ratio(expense, heads)), undefined]) },
  ];
  const layout = { labelCol: 0, value: /基准年/, share: /占毛利比/, formula: /公式\/参数/, source: /来源\/状态/ };
  const unitRows: RowSpec[] = [...figures.units.map(unit => ({ label: unit.name, value: f.amount(unit.metrics.expense), share: pct(ratio(unit.metrics.expense, unit.metrics.gross)),
    formula: [budgetText(unit.budget), packageList(unit)].filter(Boolean).join('；') || undefined })),
  { label: '战略补贴', value: f.amount(subsidy), share: pct(ratio(subsidy, gross)), formula: budgetText(figures.subsidyBudget) || undefined }].filter(row => row.value !== undefined);
  return [...fill(section, 0, layout, rows, source), ...fill(section, 0, layout, unitRows, source, true)];
}

export function lineBaseCells(figures: Figures, lineId: string, section: Section): BaseCell[] {
  const entity = lineEntity(figures, lineId);
  if (!entity) return [];
  const source = baseSource(figures), f = lineFormat, { shipped, revenue, gross, expense, heads } = entity.metrics;
  if (section.number === '2.1' || section.number === '5.1') {
    const percentCell = (table: Table | undefined) => (table?.templateRows ?? []).some(row => label(row[1]) === '毛利率' && /（%）/.test(plain(row[1])));
    const rows = indicatorRows(entity, f, percentCell(section.tables[0]));
    return fill(section, 0, { labelCol: 1, value: /基准年/, source: section.number === '2.1' ? /口径\/来源/ : /来源/ }, rows, source);
  }
  const pack = (name: string) => packageTotal(entity, name);
  if (section.number === '5.6') {
    const share = (value: number | null) => pct(ratio(value, gross));
    const direct = [['产品及市场费用包', PRODUCT_PACKAGES.market], ['技术服务费用包', PRODUCT_PACKAGES.service], ['产品研发费用包', PRODUCT_PACKAGES.research]] as const;
    const summary: RowSpec[] = [
      { label: '产品线收入', value: f.amount(shipped) }, { label: '毛利率', share: pct(ratio(gross, revenue)) }, { label: '产品线毛利', value: f.amount(gross) },
      ...direct.map(([name, key]) => ({ label: name, value: f.amount(pack(key)), share: share(pack(key)) })),
      { label: '费用包合计', value: f.amount(expense), share: share(expense) },
    ];
    const detail: BaseCell[] = [];
    const table = section.tables[1];
    if (table) {
      const labelOf = (row: string[]) => label(row[0]);
      const rowOf = (name: string) => table.templateRows.findIndex(row => labelOf(row) === name);
      const col = (pattern: RegExp) => table.columns.findIndex(header => pattern.test(plain(header)));
      const cols = [col(/人力成本/), col(/业务费用/), col(/管理分摊/)], subtotal = col(/小计/), proportion = col(/占产品线毛利比/);
      const totals = [0, 0, 0]; let totalSum = 0, any = false;
      for (const [name, key] of direct) {
        const row = rowOf(name.replace('费用包', ''));
        const categories = entity.packages[key];
        if (!categories) continue;
        any = true;
        const parts = CATEGORIES.map(category => categories[category] ?? 0), subtotalValue = parts.reduce((a, b) => a + b, 0);
        parts.forEach((value, index) => { totals[index] += value; }); totalSum += subtotalValue;
        if (row >= 0) {
          cols.forEach((target, index) => { if (target >= 0) detail.push({ table: 1, row, col: target, value: f.amount(parts[index])! }); });
          if (subtotal >= 0) detail.push({ table: 1, row, col: subtotal, value: f.amount(subtotalValue)! });
          if (proportion >= 0 && share(subtotalValue)) detail.push({ table: 1, row, col: proportion, value: share(subtotalValue)! });
        }
      }
      const totalRow = rowOf('合计');
      if (any && totalRow >= 0) {
        cols.forEach((target, index) => { if (target >= 0) detail.push({ table: 1, row: totalRow, col: target, value: f.amount(totals[index])! }); });
        if (subtotal >= 0) detail.push({ table: 1, row: totalRow, col: subtotal, value: f.amount(totalSum)! });
        if (proportion >= 0 && share(totalSum)) detail.push({ table: 1, row: totalRow, col: proportion, value: share(totalSum)! });
      }
    }
    return [...fill(section, 0, { labelCol: 0, value: /基准年.*金额/, share: /基准年.*占比/, source: /变化原因\/批准状态/ }, summary, source), ...detail];
  }
  if (section.number === '5.7') {
    const share = (value: number | null) => pct(ratio(value, gross));
    const rows: RowSpec[] = [
      { label: '收入', value: f.amount(shipped) }, { label: '毛利率', value: pct(ratio(gross, revenue)) }, { label: '毛利', value: f.amount(gross) },
      { label: '可支配费用比例', value: pct(entity.budget.std) },
      { label: '预算费用包', value: f.amount(expense), share: share(expense) },
      { label: '产品研发费用', value: f.amount(pack(PRODUCT_PACKAGES.research)), share: share(pack(PRODUCT_PACKAGES.research)) },
      { label: '产品与市场费用', value: f.amount(pack(PRODUCT_PACKAGES.market)), share: share(pack(PRODUCT_PACKAGES.market)) },
      { label: '技术服务费用', value: f.amount(pack(PRODUCT_PACKAGES.service)), share: share(pack(PRODUCT_PACKAGES.service)) },
      { label: '人数', value: f.count(heads) }, { label: '人均毛利', value: f.perHead(entity.metrics.perHead) },
      { label: '人均费用', value: f.perHead(ratio(expense, heads)) },
    ];
    return fill(section, 0, { labelCol: 1, value: /基准年/, share: /^占比$/, formula: /口径\/公式/, source: /口径\/公式/ }, rows, source);
  }
  return [];
}

/** 预填值在公司/产品线板块里能对上的单元格；没有同步数据或对不上则为空。 */
export function basePrefill(figures: Figures | null, scope: 'company' | 'product_line', lineId: string | undefined, section: Section): BasePrefill | null {
  if (!figures) return null;
  const cells = scope === 'company' ? companyBaseCells(figures, section) : lineId ? lineBaseCells(figures, lineId, section) : [];
  return cells.length ? { source: baseSource(figures), cells } : null;
}
