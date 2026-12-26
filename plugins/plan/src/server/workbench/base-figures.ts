import organization from '../../shared/default-organization.json';
import type { Query } from '../database';

const BASE_TABLES = {
  profit: { id: organization.tableIds.profit },
  expense: { id: organization.tableIds.expense },
  budgetRatio: { id: organization.tableIds.budgetRatio },
};

/** shipped：含税出货额（公司收入口径 K-01）；revenue：不含税出货额，仅用于毛利率分母。 */
export type Metrics = { shipped: number | null; revenue: number | null; gross: number | null; expense: number | null; heads: number | null; perHead: number | null };
export type Budget = { std: number | null; challenge: number | null };
export type UnitFigures = {
  name: string; kind: 'line' | 'research' | 'function' | 'sales'; lineId: string | null; position: number;
  metrics: Metrics; budget: Budget;
  /** 万元，按费用包分类、费用一级大类汇总（年初至截止月）。 */
  packages: Record<string, Record<string, number>>;
};
export type Figures = {
  year: number; month: number; units: UnitFigures[];
  company: Metrics & { subsidy: number | null }; companyBudget: Budget; subsidyBudget: Budget;
};

/** 文本字段有三种形状：纯文本、文本数组、公式或引用字段返回的 [{text,type}] 数组。 */
const txt = (key: string) => `coalesce(fields->'${key}'->0->>'text', fields->'${key}'->>0, fields->>'${key}')`;
const num = (key: string) => `CASE WHEN trim(fields->>'${key}') ~ '^[+-]?[0-9]+([.][0-9]+)?$' THEN (fields->>'${key}')::numeric END`;
const syncYear = `substring(trim(${txt('年度')}) from '^([0-9]{4})[[:space:]]*年?$')`;
const n = (value: unknown) => value === null || value === undefined ? null : Number(value);

type ProfitRow = { dim: string | null; line: string | null; sales: string | null; month: string | null } & Record<'shipped' | 'revenue' | 'gross' | 'expense' | 'monthExpense' | 'heads' | 'perHead', unknown>;

/** 读取同步库中的损益、费用、预算比例；没有同步数据时返回 null。金额单位：万元。 */
export async function loadFigures(query: Query, year: number): Promise<Figures | null> {
  const profit = await query<ProfitRow>(`SELECT ${txt('维度')} dim, ${txt('产品线')} line, ${txt('销售线')} sales, ${txt('月份')} "month",
    ${num('累计出货额')} shipped, ${num('累计出货额（不含税）')} revenue, ${num('累计毛利额')} gross, ${num('累计实际费用')} expense, ${num('实际费用')} "monthExpense",
    ${num('平均实际人数')} heads, ${num('累计人均毛利额')} "perHead"
    FROM planning.base_sync_records WHERE table_id = $1 AND ${syncYear} = $2`, [BASE_TABLES.profit.id, String(year)]);
  const cutoffs = profit.filter(row => {
    const month = Number(row.month);
    return row.dim === '公司' && (n(row.monthExpense) ?? 0) > 0 && Number.isInteger(month) && month >= 1 && month <= 12;
  });
  if (!cutoffs.length) return null;
  const month = Math.max(...cutoffs.map((row) => Number(row.month)));
  const at = profit.filter(row => Number(row.month) === month);
  const metrics = (row: ProfitRow | undefined): Metrics => ({ shipped: n(row?.shipped), revenue: n(row?.revenue), gross: n(row?.gross), expense: n(row?.expense), heads: n(row?.heads), perHead: n(row?.perHead) });

  const expense = await query<{ unit: string | null; pkg: string | null; cat: string | null; amount: unknown }>(`SELECT ${txt('业务单元')} unit, ${txt('费用包分类')} pkg, ${txt('费用一级大类')} cat, sum(${num('金额（人民币）')}) amount
    FROM planning.base_sync_records WHERE table_id = $1 AND ${syncYear} = $2 AND ${num(' 会计期间 ')} BETWEEN 1 AND $3 GROUP BY 1, 2, 3`,
  [BASE_TABLES.expense.id, String(year), month]);
  // 预算比例也支持原来不分年度的配置行，优先使用同一基准年的专属配置。
  const budgets = await query<{ unit: string | null; std: unknown; challenge: unknown }>(`SELECT ${txt('业务单元')} unit, ${num('达标费用包比例')} std, ${num('挑战费用包比例')} challenge
    FROM planning.base_sync_records WHERE table_id = $1 AND (${syncYear} = $2 OR ${txt('年度')} IS NULL)
    ORDER BY (${syncYear} = $2) DESC NULLS LAST, record_id`, [BASE_TABLES.budgetRatio.id, String(year)]);
  const budgetOf = (unit: string): Budget => { const row = budgets.find(item => item.unit === unit); return { std: n(row?.std), challenge: n(row?.challenge) }; };
  const map = await query<{ unit: string; kind: UnitFigures['kind']; lineId: string | null; position: number }>(
    `SELECT business_unit unit, kind, line_id "lineId", position FROM planning.base_unit_map ORDER BY position`);

  const units = map.map<UnitFigures>(item => {
    const row = at.find(candidate => item.kind === 'line' ? candidate.dim === '产品线' && candidate.line === item.unit
      : item.kind === 'sales' && item.unit.endsWith('销售部') ? candidate.dim === '销售线' && candidate.sales === item.unit : candidate.dim === item.unit);
    const packages: UnitFigures['packages'] = Object.create(null);
    for (const entry of expense.filter(candidate => candidate.unit === item.unit)) {
      const bucket = packages[entry.pkg ?? ''] ??= Object.create(null);
      bucket[entry.cat ?? ''] = (bucket[entry.cat ?? ''] ?? 0) + (n(entry.amount) ?? 0) / 10000;
    }
    return { name: item.unit, kind: item.kind, lineId: item.lineId, position: Number(item.position), metrics: metrics(row), budget: budgetOf(item.unit), packages };
  });
  const companyRow = metrics(at.find(row => row.dim === '公司'));
  const known = units.filter(unit => unit.metrics.expense !== null);
  return {
    year, month, units,
    company: { ...companyRow, expense: known.length ? known.reduce((sum, unit) => sum + unit.metrics.expense!, 0) : null, subsidy: metrics(at.find(row => row.dim === '战略补贴')).expense },
    companyBudget: budgetOf('公司'), subsidyBudget: budgetOf('战略补贴'),
  };
}
