import {
  Button, CollectionView, EmptyState, WorkbenchTrendChart,
  type CollectionColumnOption, type CollectionDisplayMode, type CollectionSort,
  type CollectionSortOption, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import { normalized } from '../shared/reader';
import { Initial, Segments } from './catalog-ui';
import type { AgCartesianChartOptions } from 'ag-charts-community';
import { Chart } from './chart';
import { beijingTime, display, useLocation, useRead, type Facet, type InsightsRow, type Page, type Trends } from './api';
import { ActionLink, BrandMark, Detail, detailLink, detailNavigation, ResultState, rowTitle } from './components';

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
      <Chart label={title} options={options} />
      <ul className="cry-ins-sr-only" aria-label={title}>{data.map(({ code, label, count }) => <li key={code}>{label} {count}</li>)}</ul>
    </> : <EmptyState title={empty} />}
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
const MARKET_PAGE_SIZE = 12;
const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === 'string' ? err.trim() : err);
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });
const marketViews: CollectionViewPreset<MarketRow>[] = [
  { id: 'industries', label: '行业库' },
  { id: 'applications', label: '应用库' },
];
const marketSortOptions: CollectionSortOption<MarketRow>[] = [
  { key: 'recent', label: '最近动态' },
  { key: 'companies', label: '覆盖公司数' },
  { key: 'name', label: '名称' },
];

function Coverage({ items }: { items: MarketRow[] }) {
  const coverage = React.useMemo(() => items.map((row) => ({
      id: row.sourceId, label: rowTitle(row), companies: row.companyCount, products: row.productCount, activity: row.activityCount,
    })).filter((row) => row.companies || row.products || row.activity)
      .sort((a, b) => b.companies - a.companies || b.products - a.products || b.activity - a.activity).slice(0, 8), [items]);
  // The kit uses the same label for ticks, accessible names and tooltips.
  // Limit only the SVG ticks to 66 units within the narrowest slot (580 / 8).
  const formatTicks = React.useCallback((panel: HTMLElement | null) => {
    panel?.querySelectorAll('[data-slot="chart-x-axis"] text').forEach((tick, index) => {
      const letters = Array.from(coverage[index].label);
      if (letters.length > 6) tick.textContent = letters.slice(0, 5).join('') + '…';
    });
  }, [coverage]);
  return <section ref={formatTicks} className="sw-card cry-ins-panel cry-ins-market-coverage">
    <h2>对标产品覆盖热度</h2>
    {coverage.length ? <>
      <WorkbenchTrendChart type="bar" label="对标产品覆盖热度" data={coverage} series={[
        { key: 'companies', label: '公司', colorVar: '--chart-1' },
        { key: 'products', label: '机型', colorVar: '--chart-2' },
        { key: 'activity', label: '近 3 个月动态', colorVar: '--chart-3' },
      ]} />
      <ul className="cry-ins-sr-only">{coverage.map(({ id, label, companies, products, activity }) =>
        <li key={id}>{label}，公司 {companies} 家，机型 {products} 款，近 3 个月动态 {activity} 条</li>)}</ul>
    </> : <EmptyState title="暂无覆盖度分布数据" />}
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

export function marketNewsLink({
  tab, row, query,
}: {
  tab: 'industries' | 'applications';
  row?: Omit<InsightsRow, 'activity'> & { companies: readonly Reference[] };
  query?: string;
}): string {
  const next = new URLSearchParams({ scope: 'related_companies' });
  const backParams = new URLSearchParams();
  if (tab === 'applications') backParams.set('tab', 'applications');
  if (row) {
    backParams.set('sourceId', row.sourceId);
    const title = rowTitle(row as InsightsRow);
    next.set('scopeLabel', title);
    if (row.companies.length === 1) {
      next.set('companyId', row.companies[0].id);
    } else if (title) {
      next.set('q', title);
    }
  } else if (query?.trim()) {
    const trimmed = query.trim();
    next.set('scopeLabel', trimmed);
    next.set('q', trimmed);
  }
  const back = '/insights/markets' + (backParams.toString() ? '?' + backParams.toString() : '');
  next.set('from', back);
  return '/insights/news?' + next.toString();
}

function MarketCard({ row, tab, open }: { row: MarketRow; tab: 'industries' | 'applications'; open(): void }) {
  const name = rowTitle(row);
  return <article className="sw-card cry-ins-record cry-ins-market-card">
    <Initial value={name} />
    <div className="cry-ins-record-body">
      <h3><Button variant="ghost" className="cry-ins-link-button" onClick={open}>{name}</Button></h3>
      <p className="cry-ins-market-directions">{directionSummary(row)}</p>
      <dl className="cry-ins-company-metrics cry-ins-market-metrics">
        <div><dt>公司</dt><dd className="cry-ins-market-company-badges">
          <span className="cry-ins-brand-stack">{row.companies.map(({ id, name, hasLogo }) =>
            <a key={id} href={detailLink('companies', id)} title={name} aria-label={name}><BrandMark compact name={name} id={hasLogo ? id : undefined} /></a>)}
          </span>
          <Button variant="outline" className="cry-ins-company-total" onClick={open}
            aria-label={`查看全部 ${row.companyCount} 家对标企业`}>共 {row.companyCount} 家</Button>
        </dd></div>
        <div><dt>近 3 个月动态</dt><dd>{row.activityCount.toLocaleString('zh-CN')} 条</dd></div>
      </dl>
      <section className="cry-ins-company-news">
        <div className="cry-ins-panel-heading">
          <h3>最新动态</h3>
          <ActionLink href={marketNewsLink({ tab, row })}>相关企业动态</ActionLink>
        </div>
        <Activity entries={row.activity} />
      </section>
    </div>
  </article>;
}

function MarketDetails({ row, tab }: { row: MarketRow; tab: 'industries' | 'applications' }) {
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
    <section className="cry-ins-company-news">
      <div className="cry-ins-panel-heading">
        <h3>近 3 个月动态 · {row.activityCount}</h3>
        <ActionLink href={marketNewsLink({ tab, row })}>查看相关企业动态</ActionLink>
      </div>
      <Activity entries={row.activity} />
    </section>
  </>;
}

export function Markets({ params }: { params: URLSearchParams }) {
  const { navigate } = useLocation();
  const initialTab = params.get('tab') === 'applications' || params.get('section') === 'applications'
    ? 'applications' : 'industries';
  const [tab, setTab] = React.useState<'industries' | 'applications'>(initialTab);
  const [query, setQuery] = React.useState('');
  const [sort, setSort] = React.useState<CollectionSort | null>({ key: 'recent', direction: 'desc' });
  const [mode, setMode] = React.useState<CollectionDisplayMode>('cards');
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const [open, setOpen] = React.useState(params.get('sourceId') ?? '');
  const trends = useRead<Page<InsightsRow> & { trends: Trends }>('list', { collection: 'ins_markets', pageSize: 1, report: 'market_trends' });
  const result = useRead<{ items: MarketRow[] }>('list', { collection: 'ins_markets', report: 'market_catalog', section: tab }, refresh);
  const detail = useRead<{ items: MarketRow[] }>('list', open ? {
    collection: 'ins_markets', report: 'market_catalog', section: tab, sourceId: open,
  } : null, refresh);
  const items = result.value?.items ?? emptyMarkets;
  const matching = React.useMemo(() => {
    const sortKey = sort?.key ?? 'recent';
    const sign = sort?.direction === 'asc' ? 1 : -1;
    return items.filter((row) =>
      !query.trim() || normalized(rowTitle(row) + ' ' + directionSummary(row)).includes(normalized(query))).sort((a, b) => {
      const rank = sortKey === 'recent'
        ? sign * (a.activity[0]?.publishedAt ?? '').localeCompare(b.activity[0]?.publishedAt ?? '')
        : sortKey === 'companies'
          ? sign * (a.companyCount - b.companyCount)
          : sortKey === 'name'
            ? sign * collator.compare(rowTitle(a), rowTitle(b))
            : 0;
      return rank || collator.compare(rowTitle(a), rowTitle(b));
    });
  }, [items, query, sort]);
  const selected = detail.value?.items[0];
  const rows = matching.slice((page - 1) * MARKET_PAGE_SIZE, page * MARKET_PAGE_SIZE);
  const hasError = hasCollectionError(result.error);

  const columns: CollectionColumnOption<MarketRow>[] = [
    { key: 'name', label: '名称', primary: true, locked: true, sortKey: 'name', render: row => rowTitle(row) },
    { key: 'directions', label: '细分方向', render: directionSummary },
    { key: 'companyCount', label: '公司', align: 'right', sortKey: 'companies', render: row => <span className="cry-ins-num">{row.companyCount.toLocaleString('zh-CN')}</span> },
    { key: 'productCount', label: '机型', align: 'right', render: row => <span className="cry-ins-num">{row.productCount.toLocaleString('zh-CN')}</span> },
    { key: 'activityCount', label: '近 3 个月动态', align: 'right', sortKey: 'recent', render: row => <span className="cry-ins-num">{row.activityCount.toLocaleString('zh-CN')}</span> },
  ];

  return <div className="cry-ins-catalog">
    {open && <ResultState {...detail} empty={detail.value?.items.length === 0} />}
    <CollectionView<MarketRow>
      label={tab === 'industries' ? '行业库' : '应用库'}
      manual
      items={rows}
      totalCount={matching.length}
      getItemId={(row) => row.sourceId}
      views={marketViews}
      defaultViewId={initialTab}
      onViewChange={(view) => {
        setTab(view.id === 'applications' ? 'applications' : 'industries');
        setOpen('');
        setPage(1);
      }}
      savedViews={[]}
      searchable
      searchPlaceholder="搜索名称或细分方向"
      search={query}
      onSearchChange={(value) => {
        setQuery(value);
        setPage(1);
      }}
      sortOptions={marketSortOptions}
      sort={sort}
      onSortChange={(next) => {
        setSort(next);
        setPage(1);
      }}
      columns={columns}
      modes={['cards', 'list']}
      displayMode={mode}
      onDisplayModeChange={setMode}
      pageSize={MARKET_PAGE_SIZE}
      offset={(page - 1) * MARKET_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / MARKET_PAGE_SIZE) + 1)}
      contextBar={<div className="cry-ins-catalog">
        <Coverage items={items} />
        <details className="cry-ins-market-distribution">
          <summary>招投标分布分析</summary>
          <ResultState {...trends} />
          {trends.value?.trends && <div className="cry-ins-charts">
            <Distribution title="招投标地域分布" data={trends.value.trends.regions} empty="暂无地域分布数据" />
            <Distribution title="招投标行业分布" data={trends.value.trends.industries} empty="暂无行业分布数据" />
          </div>}
        </details>
      </div>}
      onClearAllFilters={() => {}}
      activeId={open || null}
      onActiveIdChange={(id) => setOpen(id ?? '')}
      loading={result.loading}
      loadingMessage="正在加载行业与应用…"
      error={hasError ? result.error : undefined}
      onRetry={() => setRefresh((value) => value + 1)}
      emptyTitle="暂无匹配记录"
      actions={<Segments
        label="库与相关企业动态"
        value="catalog"
        options={[{ code: 'catalog', label: '库' }, { code: 'news', label: '相关企业动态' }]}
        onChange={(next) => {
          if (next === 'news') navigate(marketNewsLink({ tab, row: selected, query }));
        }}
      />}
      renderers={{
        cards: (visibleRows) => <div className="cry-ins-records">
          {visibleRows.map((row) => <MarketCard key={row.id} row={row} tab={tab} open={() => setOpen(row.sourceId)} />)}
        </div>,
      }}
    />
    {selected && <Detail row={selected} marketSegments={selected.segments} close={() => setOpen('')}
      {...detailNavigation(rows, (item) => item.sourceId === selected.sourceId, (item) => setOpen(item.sourceId))}>
      <MarketDetails row={selected} tab={tab} />
    </Detail>}
  </div>;
}
