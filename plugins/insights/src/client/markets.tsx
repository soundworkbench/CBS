import { Select } from '@soundworkbench/workbench-kit';
import React from 'react';
import { ClientSideRowModelModule, LocaleModule, ModuleRegistry, type ColDef } from 'ag-grid-community';
import { AgGridReact } from 'ag-grid-react';
import { normalized } from '../shared/reader';
import { CatalogSearch, FacetChips, Initial, Segments, ViewTabs } from './catalog-ui';
import type { AgCartesianChartOptions } from 'ag-charts-community';
import { Chart } from './chart';
import { gridTheme } from './grid-theme';
import { beijingTime, display, useRead, type Facet, type InsightsRow, type Page, type Trends } from './api';
import { BrandMark, Detail, detailLink, Pager, ResultState, rowTitle, Visualization } from './components';

function Distribution({ title, data, empty }: { title: string; data: Facet[]; empty: string }) {
  const options = React.useMemo<AgCartesianChartOptions<Facet>>(() => {
    const labels = new Map(data.map(({ code, label }) => [code, label]));
    return {
      data, animation: { enabled: false },
      axes: {
        y: { type: 'category', position: 'left', maxThicknessRatio: 0.52, label: {
          fontSize: 11, truncate: true, formatter: ({ value }) => labels.get(String(value)) ?? String(value),
        } },
        x: { type: 'number', position: 'bottom', min: 0 },
      },
      series: [{
        type: 'bar', xKey: 'code', yKey: 'count', yName: '记录数', direction: 'horizontal',
        tooltip: { renderer: ({ datum }) => ({ heading: datum.label, data: [{ label: '记录数', value: String(datum.count) }] }) },
      }],
    };
  }, [data]);
  return <section className="sw-card cry-ins-panel">
    <h2>{title}</h2>
    {data.length > 0 ? <>
      <Chart options={options} />
      <ul className="cry-ins-sr-only" aria-label={title}>{data.map(({ code, label, count }) => <li key={code}>{label} {count}</li>)}</ul>
    </> : <p className="sw-state sw-empty">{empty}</p>}
  </section>;
}

type Reference = { id: string; name: string; hasLogo?: boolean };
type MarketRow = InsightsRow & {
  directions: Reference[]; directionCount: number;
  companies: Reference[]; companyCount: number;
  productCount: number; products?: Reference[]; segments?: Reference[];
  activityCount: number; activity: { sourceId: string; title: string; publishedAt: string }[];
};

const emptyMarkets: MarketRow[] = [];
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
ModuleRegistry.registerModules([ClientSideRowModelModule, LocaleModule]);

function Coverage({ items }: { items: MarketRow[] }) {
  const options = React.useMemo(() => {
    const data = items.map((row) => ({
      id: row.sourceId, label: rowTitle(row), companies: row.companyCount, products: row.productCount, activity: row.activityCount,
    })).filter((row) => row.companies || row.products || row.activity)
      .sort((a, b) => b.companies - a.companies || b.products - a.products || b.activity - a.activity).slice(0, 8);
    const labels = new Map(data.map(({ id, label }) => [id, label]));
    const options: AgCartesianChartOptions<(typeof data)[number]> = {
      data, animation: { enabled: false }, padding: { top: 4, bottom: 0, left: 0, right: 8 },
      axes: {
        x: { type: 'number', min: 0, label: { fontSize: 10 } },
        y: { type: 'category', maxThicknessRatio: 0.42, label: {
          fontSize: 11, truncate: true, formatter: ({ value }) => labels.get(String(value)) ?? String(value),
        } },
      },
      series: [
        { type: 'bar', direction: 'horizontal', xKey: 'id', yKey: 'companies', yName: '公司' },
        { type: 'bar', direction: 'horizontal', xKey: 'id', yKey: 'products', yName: '机型' },
        { type: 'bar', direction: 'horizontal', xKey: 'id', yKey: 'activity', yName: '近 3 个月动态' },
      ],
      legend: { position: 'bottom', item: { label: { fontSize: 10 } } },
    };
    return options;
  }, [items]);
  return <section className="sw-card cry-ins-panel cry-ins-market-coverage">
    <h2>对标产品覆盖热度</h2>
    {options.data?.length ? <>
      <Chart options={options} />
      <ul className="cry-ins-sr-only">{options.data.map(({ id, label, companies, products, activity }) =>
        <li key={id}>{label}，公司 {companies} 家，机型 {products} 款，近 3 个月动态 {activity} 条</li>)}</ul>
    </> : <p className="sw-state sw-empty">暂无覆盖度分布数据</p>}
  </section>;
}

function directionSummary(row: MarketRow) {
  return row.directions.map(({ name }) => name).join(' · ') || (row.payload.description ? display(row.payload.description) : '');
}

function Activity({ entries }: { entries: MarketRow['activity'] }) {
  return entries.length ? <ul>{entries.map(({ sourceId, title, publishedAt }) => <li key={sourceId}>
    <a href={detailLink('news', sourceId)}>{title}</a>
    <time dateTime={publishedAt} title="北京时间">{beijingTime(publishedAt).slice(5, 10)}</time>
  </li>)}</ul> : <p>暂无关联动态</p>;
}

function MarketCard({ row, open }: { row: MarketRow; open(): void }) {
  const name = rowTitle(row);
  return <article className="sw-card cry-ins-record cry-ins-market-card">
    <Initial value={name} />
    <div className="cry-ins-record-body">
      <h3><button data-slot="button" type="button" className="cry-ins-link-button" onClick={open}>{name}</button></h3>
      <p className="cry-ins-market-directions">{directionSummary(row)}</p>
      <dl className="cry-ins-company-metrics cry-ins-market-metrics">
        <div><dt>公司</dt><dd className="cry-ins-market-company-badges">
          <span className="cry-ins-brand-stack">{row.companies.map(({ id, name, hasLogo }) =>
            <a key={id} href={detailLink('companies', id)} title={name} aria-label={name}><BrandMark compact name={name} id={hasLogo ? id : undefined} /></a>)}
          </span>
          <button data-slot="button" type="button" className="cry-ins-company-total" onClick={open}
            aria-label={`查看全部 ${row.companyCount} 家对标企业`}>+{row.companyCount}</button>
        </dd></div>
        <div><dt>近 3 个月动态</dt><dd>{row.activityCount.toLocaleString('zh-CN')} 条</dd></div>
      </dl>
      <section className="cry-ins-company-news"><h3>最新动态</h3><Activity entries={row.activity} /></section>
    </div>
  </article>;
}

function MarketGrid({ rows, open }: { rows: MarketRow[]; open(id: string): void }) {
  const columns = React.useMemo<ColDef<MarketRow>[]>(() => [
    { headerName: '名称', minWidth: 140, flex: 1, valueGetter: ({ data }) => data && rowTitle(data),
      cellRenderer: ({ data }: { data: MarketRow }) => <button data-slot="button" type="button" className="cry-ins-link-button"
        onClick={() => open(data.sourceId)}>{rowTitle(data)}</button> },
    { headerName: '细分方向', width: 220, valueGetter: ({ data }) => data && directionSummary(data) },
    { headerName: '公司', field: 'companyCount', width: 100 },
    { headerName: '机型', field: 'productCount', width: 100 },
    { headerName: '近 3 个月动态', field: 'activityCount', width: 135 },
  ], [open]);
  return <Visualization>{(container) => <div className="cry-ins-grid">
    <AgGridReact<MarketRow> rowData={rows} columnDefs={columns} theme={gridTheme} rowHeight={44}
      localeText={{ noRowsToShow: '暂无记录' }} themeStyleContainer={container} popupParent={container}
      getRowId={({ data }) => data.sourceId} />
  </div>}</Visualization>;
}

function MarketDetails({ row }: { row: MarketRow }) {
  return <>
    {row.directions.length > 0 && <section className="cry-ins-evidence"><h3>细分方向</h3>
      <ul>{row.directions.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
    </section>}
    <section className="cry-ins-evidence"><h3>关联对标企业 · {row.companyCount}</h3>
      {row.companies.length ? <ul>{row.companies.map(({ id, name }) => <li key={id}>
        <a href={detailLink('companies', id)}>{name}</a></li>)}</ul> : <p>暂无关联对标企业</p>}
    </section>
    <section className="cry-ins-evidence"><h3>关联产品 · {row.productCount}</h3>
      {row.products?.length ? <ul>{row.products.map(({ id, name }) => <li key={id}>
        <a href={detailLink('products', id)}>{name}</a></li>)}</ul> : <p>暂无关联产品</p>}
    </section>
    <section className="cry-ins-company-news"><h3>近 3 个月动态 · {row.activityCount}</h3><Activity entries={row.activity} /></section>
  </>;
}

export function Markets({ params }: { params: URLSearchParams }) {
  const [tab, setTab] = React.useState(params.get('tab') === 'applications' || params.get('section') === 'applications'
    ? 'applications' : 'industries');
  const [query, setQuery] = React.useState('');
  const [filter, setFilter] = React.useState('');
  const [sort, setSort] = React.useState('recent');
  const [table, setTable] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [open, setOpen] = React.useState(params.get('sourceId') ?? '');
  const trends = useRead<Page<InsightsRow> & { trends: Trends }>('list', { collection: 'ins_markets', pageSize: 1, report: 'market_trends' });
  const result = useRead<{ items: MarketRow[] }>('list', { collection: 'ins_markets', report: 'market_catalog', section: tab });
  const detail = useRead<{ items: MarketRow[] }>('list', open ? {
    collection: 'ins_markets', report: 'market_catalog', section: tab, sourceId: open,
  } : null);
  const items = result.value?.items ?? emptyMarkets;
  const matching = React.useMemo(() => items.filter((row) => (!filter || filter === row.sourceId)
    && (!query || normalized(rowTitle(row) + ' ' + directionSummary(row)).includes(normalized(query)))).sort((a, b) => {
    const rank = sort === 'recent' ? (b.activity[0]?.publishedAt ?? '').localeCompare(a.activity[0]?.publishedAt ?? '')
      : sort === 'companies' ? b.companyCount - a.companyCount : 0;
    return rank || collator.compare(rowTitle(a), rowTitle(b));
  }), [items, query, filter, sort]);
  const selected = detail.value?.items[0];
  const pageSize = table ? 30 : 12;
  const rows = matching.slice((page - 1) * pageSize, page * pageSize);
  const chooseTab = (value: string) => { setTab(value); setFilter(''); setOpen(''); setPage(1); };
  return <div className="sw-data-table cry-ins-catalog">
    <div className="sw-table-toolbar">
      <Segments label="行业与应用" value={tab} options={[{ code: 'industries', label: '行业库' }, { code: 'applications', label: '应用库' }]}
        onChange={chooseTab} />
      <CatalogSearch placeholder="搜索名称或细分方向" onSearch={(value) => { setQuery(value); setPage(1); }} />
    </div>
    <Coverage items={items} />
    <details className="cry-ins-market-distribution">
      <summary>招投标分布分析</summary>
      <ResultState {...trends} />
      {trends.value?.trends && <div className="cry-ins-charts">
        <Distribution title="招投标地域分布" data={trends.value.trends.regions} empty="暂无地域分布数据" />
        <Distribution title="招投标行业分布" data={trends.value.trends.industries} empty="暂无行业分布数据" />
      </div>}
    </details>
    <div className="cry-ins-catalog-columns">
      <section className="cry-ins-records" aria-label={tab === 'industries' ? '行业列表' : '应用列表'}>
        <ResultState {...result} empty={Boolean(result.value && !rows.length)} />
        <ResultState {...detail} />
        {rows.length > 0 && (table ? <MarketGrid rows={rows} open={setOpen} />
          : rows.map((row) => <MarketCard key={row.id} row={row} open={() => setOpen(row.sourceId)} />))}
        {matching.length > pageSize && <Pager page={{ items: rows, total: matching.length, page, pageSize }} setPage={setPage} />}
      </section>
      <aside className="sw-card sw-form-card sw-form-grid cry-ins-panel cry-ins-catalog-filter" aria-label="筛选行业与应用">
        <h2>筛选 <small>{matching.length} 条</small></h2>
        <FacetChips label={tab === 'industries' ? '行业' : '应用'} options={items.map((row) => ({
          code: row.sourceId, label: rowTitle(row), count: row.companyCount,
        }))} value={filter} onChange={(value) => { setFilter(value); setPage(1); }} />
        <ViewTabs label="市场视图" table={table} change={(value) => { setTable(value); setPage(1); }} />
        <label data-slot="label">排序<Select label="排序" value={sort} onValueChange={(value) => { setSort(value); setPage(1); }}
          options={[{ value: 'recent', label: '最近动态' }, { value: 'companies', label: '覆盖公司数' }, { value: 'name', label: '名称' }]} /></label>
      </aside>
    </div>
    {selected && <Detail key={selected.id} row={selected} marketSegments={selected.segments} close={() => setOpen('')}>
      <MarketDetails row={selected} />
    </Detail>}
  </div>;
}
