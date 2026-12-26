import { planningCell } from './planning-copy.js';
import type { PlanningScope } from './planning-units.js';

type Table = { key: string; columns: string[]; templateRows?: string[][] };
type Scope = PlanningScope;

const tableNames: Partial<Record<Scope, Record<string, string[]>>> = {
  company: { '1.4': ['七维', 'TPBC'], '2.1': ['财务目标', '4+4 指标'], '2.3': ['增量桥', '路径池'],
    '2.6': ['产品组合', '路标'], '2.9': ['啮合项', '三口径对账'], '4.1': ['年度指标', '年度桥'] },
  product_line: { '2.6': ['七维', 'TPBC'], '3.1': ['财务目标', '4+4 指标'], '3.3': ['增量桥', '路径池', '评审收敛'],
    '3.4': ['市场分析', 'SPAN'], '3.5': ['产品目标', '产品年度目标'], '3.6': ['销售目标', '销售年度目标'],
    '3.7': ['产品组合', '产品定位', '四类成本'], '3.13': ['资源比例', '资源投入'], '3.14': ['节点汇总', '年度目标', '节点清单'],
    '3.15': ['节点分类', '节点预测'], '3.17': ['客户目标', '客户年度目标'], '3.18': ['资源比例', '资源台账'],
    '3.19': ['啮合项', '三口径对账'], '4.2': ['人员结构', '人员规划', '人工成本'],
    '5.1': ['年度指标', '年度桥'], '5.6': ['费用包', '费用明细'] },
  sales: { '1.2': ['收入结构', '节点分类'], '2.2': ['目标分解', '毛利与回款'], '2.3': ['增量桥', '路径池'],
    '4.1': ['年度指标', '年度桥'], '4.5': ['费用包', '共享单元分摊'] },
  research: { '1.1': ['现有指标', '能力域费用'] },
  function: { '1.1': ['现有指标', '职能费用'] },
};
export const planningTableName = (scope: Scope, section: string, index: number) => tableNames[scope]?.[section]?.[index] ?? '';

const plain = (value: string) => value.replace(/\*\*|`/g, '').trim();
const optionList = (value: string): string[] | null => {
  const match = plain(value).match(/^<([^<>]+\/[^<>]+)>$/);
  return match ? match[1].split('/').map(item => item.trim()) : null;
};

/** These are option lists in the source template, never business records. */
export function planningTemplateLayout(scope: Scope, section: string, table: Table) {
  const options: Record<number, string[]> = {};
  let rows = (table.templateRows ?? []).map(row => [...row]);
  for (const row of rows) row.forEach((value, column) => {
    const values = optionList(value);
    if (values) options[column] = [...new Set([...(options[column] ?? []), ...values])];
  });
  if (scope === 'company') {
    const listColumns: Record<string, number[]> = { '1.3': [0, 1], '5.1': [1], '5.2': [0] };
    const columns = listColumns[section] ?? [];
    rows = rows.filter(row => {
      let list = false;
      for (const column of columns) {
        const value = plain(row[column] ?? '');
        if (value.includes('/')) { options[column] = [...new Set([...(options[column] ?? []), ...value.split('/').map(item => item.trim())])]; list = true; }
      }
      return !list;
    });
    if (section === '1.4' && table.key.endsWith('table-2')) rows = rows.flatMap(row =>
      /^T\s*\/\s*P\s*\/\s*B\s*\/\s*C$/.test(plain(row[0])) ? ['T', 'P', 'B', 'C'].map(name => [name, ...row.slice(1)]) : [row]);
  }
  // The eleven generic strategies are choices, not eleven named paths.
  if (scope === 'product_line' && section === '5.3') {
    options[1] = rows.filter(row => /^PATH-\d+$/.test(plain(row[0]))).map(row => plain(row[1]));
    rows = rows.filter(row => !/^PATH-\d+$/.test(plain(row[0])));
  }
  return { rows, options };
}

const shortHeaders: Record<string, string> = {
  '产品线/市场/客户/产品/技术': '对象', '市场/客户/产品/技术': '对象',
  '产品线/客户/产品/节点/动作': '对象/动作', '承接组织/责任角色': '承接组织',
  '主要对手/购买标准': '对手与购买标准', 'Charter/DCP 状态': 'Charter/DCP',
  '产出节点/责任角色': '产出节点', '对应收入/毛利目标': '收入/毛利目标',
  '预算口径虚拟经营利润': '虚拟经营利润', '实现的产品 R 版本': '产品版本',
};
export function planningHeader(value: string) {
  if (/^短期.*批准比例/.test(value)) return '短期 %';
  if (/^中期.*批准比例/.test(value)) return '中期 %';
  if (/^远期.*批准比例/.test(value)) return '远期 %';
  if (/^年度重点（提示/.test(value)) return '年度重点';
  return shortHeaders[planningCell(value)] ?? planningCell(value);
}

/** Only template cells pass here. Actual record values must not be scrubbed as instructions. */
export function planningTemplateCell(value: string, scope: Scope, section: string, column: number) {
  const text = planningCell(value);
  if (scope === 'product_line' && section === '6.2' && column === 1) return '';
  if (/^(?:引用上表$|同上$|与\s*.+(?:对账|一致)|财务净确认收入应与|可保有存量\s*\+\s*承诺增量\s*=|=\s*5\.7|BASE\+Y\+SHARED$|STRATEGIC$|非承诺$|拟议，待批准$)/.test(text)) return '';
  return text.replace(/（(?:3\.5|3\.6|3\.14—3\.17)）/g, '').trim();
}
