import React, { useMemo, useState } from 'react';
import { DataTableToolbar, ViewTabs } from '../ui/page';
import { WorkbenchPageHeader, WorkbenchStatCard, Table, EmptyState, Button } from '@soundworkbench/workbench-kit';
import { Globe, Crosshair, BarChart3, Building2 } from 'lucide-react';
import type { MarketCell, MarketCompetitor, MarketGrid } from '../../shared/panels';
import { DataState, useData } from '../api';
import { Dialog, DialogClose } from '../ui/dialog';

const measures = [
  { key: 'global_market_size_yi', label: '全球规模', icon: Globe },
  { key: 'serviceable_market_size_yi', label: '可服务规模', icon: Crosshair },
  { key: 'our_revenue_2025_yi', label: '2025 营收', icon: BarChart3 },
  { key: 'competitor_revenue_allocated_yi', label: '竞品营收', icon: Building2 },
] as const;
type Measure = typeof measures[number]['key'];
type Axis = 'application' | 'industry';
type AxisItem = { id: string; name: string; group: string | undefined };
const emptyGrid: MarketGrid = { rows: [] };
const format = (value: number | null | undefined) => value == null ? '—' :
  value.toLocaleString('zh-CN', { maximumFractionDigits: value >= 10 ? 0 : value >= 0.1 ? 1 : 3 });

function axes(rows: MarketCell[], axis: Axis, child = false) {
  return [...new Map<string, AxisItem>(rows.flatMap((row) => {
    const id = row[`${axis}_id`];
    const group = child ? row[`${axis}_group_id`] : undefined;
    return child && (!group || group === id) ? [] : [[key(id, group), { id, name: row[`${axis}_name`], group }]];
  })).values()];
}

function key(id: string, group?: string) {
  return group ? id + '@' + group : id;
}

function gridKey(application: AxisItem, industry: AxisItem) {
  return key(application.id, application.group) + '|' + key(industry.id, industry.group);
}

function sum(rows: MarketCell[], measure: Measure) {
  const values = rows.flatMap((row) => row[measure] == null ? [] : [row[measure]]);
  return values.length ? values.reduce((total, value) => total + value, 0) : null;
}

function CompanyBreakdown({ title, rows, parent = false }: { title: string; rows?: MarketCompetitor[]; parent?: boolean }) {
  return <section>
    <h3>{title}</h3>
    {rows?.length ? <dl className="plan-fields">{rows.map((row) => <React.Fragment key={row.company_id}>
      <dt>{row.name}</dt><dd>{format(row.allocated_revenue_yi)}{row.allocated_revenue_yi != null && (parent ? ' 亿元（父格）' : ' 亿元')}</dd>
    </React.Fragment>)}</dl> : <p className="plan-muted">—</p>}
  </section>;
}

function MarketDrawer({ cell, container, close }: { cell: MarketCell; container: HTMLElement; close(): void }) {
  const load = useData('marketDetail', { level: cell.parent_cell_key ? 2 : 1, cell: cell.cell_key });
  return <Dialog drawer container={container} title={cell.application_name + ' × ' + cell.industry_name} onClose={close}>
    <DialogClose>关闭市场明细</DialogClose>
    <dl className="plan-fields">
      {measures.map(({ key, label }) => <React.Fragment key={key}>
        <dt>{label}</dt><dd>{format(cell[key])}{cell[key] != null && ' 亿元'}</dd>
      </React.Fragment>)}
    </dl>
    <DataState load={load}>{(detail) => <>
      {detail.amount_rule && <p className="plan-muted">{detail.amount_rule}</p>}
      <h3>我方方案</h3>
      <p>在售 {detail.our_solutions_on_sale} 个 · 规划 {detail.our_solutions_planned} 个</p>
      {detail.solutions?.length ? <ul>{detail.solutions.map(({ id, name, status }) => <li key={id}>{name} · {status}</li>)}</ul>
        : <p className="plan-muted">—</p>}
      <CompanyBreakdown title="在位竞品与营收分摊" rows={detail.competitors} />
      {!!detail.parentCompetitors?.length && <CompanyBreakdown title="一级父格登记的竞品与营收分摊" rows={detail.parentCompetitors} parent />}
      {!!detail.row_only_competitors?.length && <CompanyBreakdown title="仅登记应用的竞品分摊" rows={detail.row_only_competitors} />}
      {!!detail.other_allocated_companies?.length && <CompanyBreakdown title="其他分摊公司" rows={detail.other_allocated_companies} />}
      {!!detail.segment_markets?.length && <><h3>细分市场</h3><ul>{detail.segment_markets.map(({ id, name }) =>
        <li key={id}>{name}</li>)}</ul></>}
    </>}</DataState>
  </Dialog>;
}

function MarketMatrix({ primary, secondary, container }: { primary: MarketGrid; secondary: MarketGrid; container: HTMLElement }) {
  const [measure, setMeasure] = useState<Measure>(measures[0].key);
  const [query, setQuery] = useState('');
  const [openApps, setOpenApps] = useState<string[]>([]);
  const [openIndustries, setOpenIndustries] = useState<string[]>([]);
  const [active, select] = useState<MarketCell>();
  const apps = useMemo(() => axes(primary.rows, 'application'), [primary]);
  const industries = useMemo(() => axes(primary.rows, 'industry'), [primary]);
  const cellMap = useMemo(() => new Map([...primary.rows, ...secondary.rows].map((row) => [
    gridKey({ id: row.application_id, name: row.application_name,
      group: row.application_id === row.application_group_id ? undefined : row.application_group_id },
    { id: row.industry_id, name: row.industry_name,
      group: row.industry_id === row.industry_group_id ? undefined : row.industry_group_id }), row,
  ])), [primary, secondary]);
  const childApps = useMemo(() => axes(secondary.rows, 'application', true), [secondary]);
  const childIndustries = useMemo(() => axes(secondary.rows, 'industry', true), [secondary]);
  const gaps = useMemo(() => primary.rows.filter(({ coverage_gap }) => coverage_gap)
    .sort((a, b) => (b.competitor_count ?? 0) - (a.competitor_count ?? 0)), [primary]);

  const needle = query.trim().toLocaleLowerCase();
  function matches(item: AxisItem, axis: Axis) {
    return [item.id, item.name, ...primary.aliases?.[axis]?.[item.id] ?? []]
      .some((value) => value.toLocaleLowerCase().includes(needle));
  }
  const matchingApps = apps.filter((item) => matches(item, 'application') ||
    childApps.some((child) => child.group === item.id && matches(child, 'application')));
  const matchingIndustries = industries.filter((item) => matches(item, 'industry') ||
    childIndustries.some((child) => child.group === item.id && matches(child, 'industry')));
  const baseApps = matchingApps.length || !matchingIndustries.length ? matchingApps : apps;
  const baseIndustries = matchingIndustries.length || !matchingApps.length ? matchingIndustries : industries;
  const renderedApps = baseApps.flatMap((item) => [item, ...childApps.filter((child) => child.group === item.id &&
    (openApps.includes(item.id) || (!!needle && matches(child, 'application'))))]);
  const renderedIndustries = baseIndustries.flatMap((item) => [item, ...childIndustries.filter((child) => child.group === item.id &&
    (openIndustries.includes(item.id) || (!!needle && matches(child, 'industry'))))]);
  const visibleRows = primary.rows.filter((row) => baseApps.some(({ id }) => row.application_id === id) &&
    baseIndustries.some(({ id }) => row.industry_id === id));
  const visibleGaps = gaps.filter((row) => visibleRows.includes(row));
  const highest = Math.max(0, ...primary.rows.map((row) => row[measure] ?? 0));
  const total = sum(visibleRows, measure);

  function moveTo(cell: MarketCell) {
    select(cell);
    const element = document.getElementById('plan-market-cell-' + cell.cell_key);
    element?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    element?.focus({ preventScroll: true });
  }

  function toggle(item: AxisItem, axis: Axis) {
    const isApp = axis === 'application';
    if (item.group || !(isApp ? childApps : childIndustries).some(({ group }) => group === item.id)) return null;
    const update = isApp ? setOpenApps : setOpenIndustries;
    const open = (isApp ? openApps : openIndustries).includes(item.id);
    return <Button size="sm" variant="ghost" className="plan-market-expand" type="button" aria-expanded={open}
      aria-label={(open ? '收起' : '展开') + item.name} onClick={() =>
        update((current) => open ? current.filter((id) => id !== item.id) : [...current, item.id])}>{open ? '−' : '+'}</Button>;
  }

  function cellButton(app: AxisItem, industry: AxisItem) {
    const cell = cellMap.get(gridKey(app, industry));
    if (!cell) return <span className="plan-market-empty">—</span>;
    const value = cell[measure];
    const range = highest > 0 ? (value ?? 0) / highest : 0;
    const heat = value == null ? 0 : range >= 0.65 ? 4 : range >= 0.35 ? 3 : range >= 0.17 ? 2 : 1;
    const name = app.name + ' × ' + industry.name;
    return <Button size="lg" variant="ghost" type="button" className="plan-market-cell" id={'plan-market-cell-' + cell.cell_key} data-heat={heat}
      data-planned={!cell.our_solutions_on_sale && cell.our_solutions_planned > 0} aria-pressed={active?.cell_key === cell.cell_key}
      aria-label={name + ' · ' + format(value) + (value == null ? '' : ' 亿元') + (cell.coverage_gap ? ' · 缺口' : '')}
      onClick={() => select(cell)}>
      <span>{format(value)}</span>
      {cell.coverage_gap && <span className="plan-market-gap" aria-hidden="true">△</span>}
    </Button>;
  }

  return <>
    <div className="plan-metrics">
      {measures.map(({ key, label, icon }) => {
        const aggregate = sum(visibleRows, key);
        return <WorkbenchStatCard key={key} icon={icon}
          label={key === 'competitor_revenue_allocated_yi' ? label + '（D 级分摊）' : label}
          value={aggregate == null ? '—' : format(aggregate) + ' 亿'} />;
      })}
    </div>
    <ViewTabs<Measure> label="市场口径" value={measure} options={measures.map(({ key, label }) => ({ value: key, label }))} onChange={setMeasure}>
      <div className="plan-market-layout">
        <section className="plan-market-main" aria-label="细分市场矩阵">
          <DataTableToolbar label="找应用或行业" value={query} onChange={(value) => { setQuery(value); select(undefined); }}
            placeholder="查找应用或行业"
            summary={`${baseApps.length} 个应用 · ${baseIndustries.length} 个行业 · ${visibleRows.length} 个市场格（亿元）`}>
            <Button size="sm" variant="outline" disabled={!childApps.length && !childIndustries.length}
              onClick={() => { setOpenApps(apps.map(({ id }) => id)); setOpenIndustries(industries.map(({ id }) => id)); }}>全部展开</Button>
            <Button size="sm" variant="outline" disabled={!openApps.length && !openIndustries.length}
              onClick={() => { setOpenApps([]); setOpenIndustries([]); }}>全部收起</Button>
          </DataTableToolbar>
          {!visibleRows.length ? <EmptyState title="没有符合条件的市场格。" /> : <div className="plan-market-scroll" tabIndex={0}>
            <Table className="plan-market-table">
              <thead><tr><th scope="col">应用 / 行业</th>{renderedIndustries.map((industry) =>
                <th scope="col" key={key(industry.id, industry.group)} data-child={!!industry.group}>{industry.name}{toggle(industry, 'industry')}</th>)}
                <th scope="col">合计</th></tr></thead>
              <tbody>{renderedApps.map((app) => <tr key={key(app.id, app.group)}>
                <th scope="row" data-child={!!app.group}>{toggle(app, 'application')}{app.name}</th>
                {renderedIndustries.map((industry) => <td key={key(industry.id, industry.group)}>{cellButton(app, industry)}</td>)}
                <td>{app.group ? '—' : format(sum(visibleRows.filter((row) => row.application_id === app.id), measure))}</td>
              </tr>)}</tbody>
              <tfoot><tr><th scope="row">合计</th>{renderedIndustries.map(({ id, group }) =>
                <td key={key(id, group)}>{group ? '—' : format(sum(visibleRows.filter((row) => row.industry_id === id), measure))}</td>)}
                <td>{format(total)}</td></tr></tfoot>
            </Table>
          </div>}
          <p className="plan-market-legend"><span className="plan-market-gap">△</span> 缺口 <span className="plan-market-stripe" /> 只有规划方案</p>
        </section>
        <aside className="plan-market-panel" aria-label="市场缺口">
          <h2>缺口 {visibleGaps.length} 格</h2>
          <p className="plan-muted">竞品在位不少于 3 家、我方还没有在售方案，按竞品家数排行。</p>
          <ol>{visibleGaps.map((cell) => <li key={cell.cell_key}>
            <Button size="sm" variant="ghost" type="button" onClick={() => moveTo(cell)}>
              <strong>{cell.application_name} × {cell.industry_name}</strong>
              <small>竞品 {cell.competitor_count} 家，我方规划 {cell.our_solutions_planned} 个</small>
            </Button>
          </li>)}</ol>
        </aside>
      </div>
    </ViewTabs>
    {active && <MarketDrawer key={active.cell_key} cell={active} container={container} close={() => select(undefined)} />}
  </>;
}

export function MarketsPanel({ container }: { container: HTMLElement }) {
  const primary = useData('marketCells', { level: 1 });
  const secondary = useData('marketCells', { level: 2 });
  return <>
    <WorkbenchPageHeader title="市场总览" description="按应用和行业查看市场规模、营收及方案覆盖缺口。"
      actions={<Button size="default" variant="outline" disabled={primary.loading || secondary.loading || primary.forbidden || secondary.forbidden}
        onClick={() => { primary.reload(); secondary.reload(); }}>刷新数据</Button>} />
    <DataState load={primary}>{(data) => data?.rows.length ? <>
      <MarketMatrix container={container} primary={data} secondary={secondary.data ?? emptyGrid} />
      {secondary.error && <DataState load={secondary}>{() => null}</DataState>}
    </> : <EmptyState title="尚未导入市场总览数据。" />}</DataState>
  </>;
}
