import {
  Button, CollectionView, hasCollectionError, Label, Select, StatusPill, Switch, WorkbenchDataTable,
  type CollectionColumnOption, type CollectionDisplayMode, type CollectionFilterDef,
  type CollectionFilterOption, type CollectionFilterValues, type CollectionSort,
  type CollectionSortOption, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import organization from '../../../../org/default/organization.json';
import React from 'react';
import { Exhibitions } from './exhibitions';
import { parseBeijingTime } from '../shared/beijing-time';
import {
  formatCompanyMetric, regionLabels, relationLabels, specNumber, tenderDaysLeft,
  tenderDeadline, tenderLabels, tenderStage, type CatalogFacet,
} from '../shared/catalog';
import { stringValue } from '../shared/reader';
import { beijingTime, compactDate, display, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { catalogParams, CatalogToolbar, Facet, Initial, labeledOptions, useCatalogColumns, ViewTabs } from './catalog-ui';
import { ActionIcon, BrandMark, Detail, detailLink, formatBudget, pageControls, Pager, RecordPreview, ResultState, rowTitle, ShareButton, TenderBudget } from './components';

import { companyRevenue, countryLabel, referenceCnyRates, tenderSource } from '../shared/localized-values';

function Revenue({ row, details = false }: { row: InsightsRow; details?: boolean }) {
  const { label, source, rate, code } = companyRevenue(row.payload.revenue);
  return <span title={rate && rate !== 1 ? `${source} · 参考汇率 ${rate}` : source}>
    {label}{details && code && <>（{source}）</>}
  </span>;
}

interface CompanyPage extends Page<InsightsRow> {
  companyFacets: { relations: CatalogFacet[]; regions: CatalogFacet[]; markets: CatalogFacet[]; lines: CatalogFacet[] };
}
interface TenderPage extends Page<InsightsRow> {
  tenderFacets: { stages: Record<string, number>; types: CatalogFacet[]; regions: CatalogFacet[];
    industries: CatalogFacet[]; applications: CatalogFacet[]; companies: CatalogFacet[] };
}

const statusOptions = { active: tenderLabels.active, closed: tenderLabels.closed, awarded: tenderLabels.awarded,
  priority: '七天内截止', canceled: '已取消' };
const emptyCompanyFilters: Record<'relation' | 'region' | 'market' | 'line', string[]> = {
  relation: [], region: [], market: [], line: [],
};
const TENDER_PAGE_SIZE = 15;

function CompanyMetrics({ row, details = false }: { row: InsightsRow; details?: boolean }) {
  return <dl className="cry-ins-company-metrics">
    <div><dt>营收</dt><dd><Revenue row={row} details={details} /></dd></div>
    <div><dt>员工数</dt><dd>{formatCompanyMetric(row.payload.headcount)}</dd></div>
    <div><dt>近 3 个月动态</dt><dd>{(row.activity?.count ?? 0).toLocaleString('zh-CN')} 条</dd></div>
  </dl>;
}

function CompanyNews({ row }: { row: InsightsRow }) {
  const items = row.activity?.latest ?? [];
  return <section className="cry-ins-company-news" aria-label="最新动态">
    <h3>最新动态</h3>
    {items.length ? <ul>{items.map((item) => <li key={item.sourceId}>
      <a href={detailLink('news', item.sourceId)}>{item.title}</a>
      <time dateTime={item.publishedAt} title="北京时间">{beijingTime(item.publishedAt).slice(5, 10)}</time>
    </li>)}</ul> : <p>暂无关联动态</p>}
  </section>;
}

function CompanyCard({ row, open, disabled }: { row: InsightsRow; open(): void; disabled: boolean }) {
  const name = rowTitle(row);
  return <article className="sw-card cry-ins-record">
    <BrandMark name={name} id={row.hasLogo ? row.sourceId : undefined} />
    <div className="cry-ins-record-body">
      <header className="cry-ins-panel-heading">
        <h2><RecordPreview row={row} open={open} disabled={disabled} /></h2>
        {row.payload.country && <StatusPill tone="quiet">{countryLabel(row.payload.country) || '—'}</StatusPill>}
      </header>
      {Boolean(row.marketLabels?.length) && <p className="cry-ins-record-meta">{row.marketLabels?.join(' · ')}</p>}
      <CompanyMetrics row={row} />
      <CompanyNews row={row} />
      <div className="cry-ins-record-actions"><ShareButton row={row} /></div>
    </div>
  </article>;
}

function CompanyModels({ row }: { row: InsightsRow }) {
  const [page, setPage] = React.useState(1);
  const models = useRead<Page<InsightsRow>>('list', { collection: 'ins_products', companyId: row.sourceId, page, pageSize: 8 });
  return <section className="cry-ins-evidence">
    <h3>旗下对标机型</h3>
    <ResultState {...models} empty={models.value?.total === 0} />
    {models.value && <><ul>{models.value.items.map((product) => <li key={product.id}>
      <a href={detailLink('products', product.sourceId)}>{rowTitle(product)}</a>
      {product.payload.familyName && <> · {display(product.payload.familyName)}</>}
    </li>)}</ul>{models.value.total > models.value.pageSize && <Pager page={models.value} setPage={setPage} />}</>}
  </section>;
}

export function Companies({ params, exhibitions }: { params: URLSearchParams; exhibitions: boolean }) {
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [table, setTable] = React.useState(false);
  const [sort, setSort] = React.useState('recent');
  const [filters, setFilters] = React.useState(emptyCompanyFilters);
  const [sourceId, setSource] = React.useState(params.get('sourceId') ?? '');
  const [previousFacets, setFacets] = React.useState<CompanyPage['companyFacets']>();
  const deepLink = Boolean(sourceId && sourceId === params.get('sourceId'));
  const result = useRead<CompanyPage>('list', exhibitions || deepLink ? null : {
    collection: 'ins_companies', catalog: '1', page, pageSize: table ? 25 : 10, sort, ...(query && { q: query }),
    ...catalogParams(filters),
  });
  const selected = result.value?.items.find((row) => row.sourceId === sourceId);
  const direct = useRead<CompanyPage>('list', sourceId && !exhibitions && !selected
    ? { collection: 'ins_companies', catalog: '1', sourceId } : null);
  const detail = selected ?? direct.value?.items[0];
  const facets = result.value?.companyFacets ?? previousFacets;
  React.useEffect(() => { if (result.value) setFacets(result.value.companyFacets); }, [result.value]);
  const filter = (name: keyof typeof filters) => (value: string[]) => { setFilters((current) => ({ ...current, [name]: value })); setPage(1); };

  const columns = useCatalogColumns<InsightsRow>([
    { key: 'company', header: '企业', cell: row => <RecordPreview row={row} disabled={!!sourceId} open={() => setSource(row.sourceId)} /> },
    { key: 'country', header: '国家', cell: row => countryLabel(row.payload.country) || '—' },
    { key: 'markets', header: '应用市场', cell: row => row.marketLabels?.join('、') || '—' },
    { key: 'revenue', header: '营收', cell: row => <Revenue row={row} /> },
    { key: 'headcount', header: '员工数', cell: row => <span className="cry-ins-nowrap">{formatCompanyMetric(row.payload.headcount)}</span> },
    { key: 'activity', header: '近 3 月动态', cell: row => row.activity?.count },
    { key: 'products', header: '机型数', cell: row => row.productCount },
  ]);

  if (exhibitions) return <Exhibitions sourceId={params.get('sourceId')} />;
  return <div className="cry-ins-catalog">
    <CatalogToolbar placeholder="搜索企业名称" query={query} onSearch={value => { setQuery(value); setPage(1); }}
      active={Object.values(filters).some(values => values.length)} onClear={() => setFilters(emptyCompanyFilters)}
      filters={<>
        <Facet label="关系" options={labeledOptions(relationLabels, facets?.relations)} value={filters.relation} onChange={filter('relation')} />
        <Facet label="区域" options={labeledOptions(regionLabels, facets?.regions)} value={filters.region} onChange={filter('region')} />
        <Facet label="应用市场" options={facets?.markets} value={filters.market} onChange={filter('market')} />
        <Facet label="产品线" options={facets?.lines} value={filters.line} onChange={filter('line')} />
        <Label className="cry-ins-inline-label">排序<Select label="排序" value={sort} onValueChange={value => { setSort(value); setPage(1); }}
          options={[{ value: 'recent', label: '最近动态' }, { value: 'models', label: '机型数' }, { value: 'name', label: '名称' }]} /></Label>
      </>}
      actions={<>{table && columns.toggle}<ViewTabs label="公司库视图" table={table} change={value => { setTable(value); setPage(1); }} /></>}
      {...pageControls(result.value, setPage, '家')} />
    <section className="cry-ins-records" aria-label="对标企业列表">
      <ResultState {...result} empty={result.value?.total === 0} />
      <ResultState {...direct} empty={direct.value?.items.length === 0} />
      {result.value && result.value.items.length > 0 && (table ?
        <WorkbenchDataTable label="对标企业" rows={result.value.items} rowKey={row => row.id} pagination={null} columns={columns.visible} />
        : result.value.items.map(row => <CompanyCard key={row.id} row={row} disabled={!!sourceId} open={() => setSource(row.sourceId)} />))}
    </section>
    {detail && <Detail key={detail.id} row={detail} close={() => setSource('')}>
      <CompanyMetrics row={detail} details /><CompanyModels row={detail} /><CompanyNews row={detail} />
    </Detail>}
  </div>;
}

type TenderProps = { row: InsightsRow; open(conversion?: boolean): void; update(): void; disabled?: boolean };

function TenderStatus({ row }: { row: InsightsRow }) {
  const stage = row.tenderStage ?? tenderStage(row.payload);
  return <StatusPill tone={stage === 'active' ? 'ok' : 'quiet'}>{row.tenderStatus ?? tenderLabels[stage]}</StatusPill>;
}

function TenderActions({ row, open, update, disabled = false }: TenderProps) {
  const api = React.useContext(InsightsRuntime)?.api;
  const saved = useOptimisticAction(Boolean(row.bookmarked));
  function bookmark() {
    if (!api || disabled) return;
    saved.change((current) => !current, async (bookmarked) => {
      const result = await request<{ status: string | null; currentStatus?: string | null }>(api, 'triage', 'post', {
        section: 'tenders', sourceId: row.sourceId, status: bookmarked ? 'watchlist' : null,
      });
      return result.status === 'watchlist';
    }, update);
  }
  return <>
    <div className="cry-ins-record-actions cry-ins-light-actions">
      <Button size="sm" variant="outline" onClick={() => open()}><ActionIcon kind="details" />详情</Button>
      <Button size="sm" variant="outline" aria-pressed={saved.value} disabled={disabled} onClick={bookmark}>
        <ActionIcon kind="save" />收藏
      </Button>
      <Button size="sm" variant="outline" disabled={disabled} onClick={() => open(true)}>
        <ActionIcon kind="convert" />转商机
      </Button>
      <ShareButton row={row} compact />
    </div>
    <ResultState error={saved.error} />
  </>;
}

function TenderCard({ previewDisabled, ...props }: TenderProps & { previewDisabled: boolean }) {
  const { row, open } = props;
  const days = tenderDaysLeft(row.payload);
  const buyer = stringValue(row.payload.buyer) || '采购机构待核验';
  const budget = formatBudget(row);
  const deadline = stringValue(row.payload.deadline);
  const publication = stringValue(row.payload.publishedAt);
  return <article className="sw-card cry-ins-record">
    <Initial value={buyer} />
    <div className="cry-ins-record-body">
      <header className="cry-ins-panel-heading">
        <strong className="cry-ins-clamp-2">{buyer}</strong>
        <div className="cry-ins-record-badges">
          <TenderStatus row={row} />
          {row.payload.region && <StatusPill tone="quiet">{regionLabels[display(row.payload.region)] ?? display(row.payload.region)}</StatusPill>}
          {row.payload.sourceName && <span className="cry-ins-record-meta">{tenderSource(display(row.payload.sourceName))}</span>}
        </div>
      </header>
      {publication && <time className="cry-ins-record-meta cry-ins-num" dateTime={publication} title="北京时间">{compactDate(publication)}</time>}
      <h2 className="cry-ins-clamp-2"><RecordPreview row={row} open={() => open()} disabled={previewDisabled} /></h2>
      <p className="cry-ins-record-meta cry-ins-num">
        {deadline && <span data-tone={days === null ? undefined : 'green'}>截止 {compactDate(deadline)}{days !== null && ` · 剩 ${days} 天`}</span>}
        {deadline && budget !== '—' && ' · '}
        {budget !== '—' && <>预算 <TenderBudget row={row} /></>}
      </p>
      <TenderActions {...props} />
    </div>
  </article>;
}

function tenderFacetOptions(options: CatalogFacet[] = [], selected: readonly string[] = []): CollectionFilterOption[] {
  const choices: CollectionFilterOption[] = options.map(({ code, label, count }) => ({ value: code, label, count }));
  for (const code of selected) {
    if (!choices.some((item) => item.value === code)) choices.push({ value: code, label: code, count: 0 });
  }
  return choices;
}

function initialTenderState(params: URLSearchParams): {
  viewId: 'active' | 'priority' | 'all';
  filters: CollectionFilterValues;
  relevant: boolean;
} {
  const rawStatus = params.get('status');
  const relevant = params.get('relevant') !== '0';
  if (rawStatus === 'all') return { viewId: 'all', filters: {}, relevant };
  if (rawStatus === 'priority') return { viewId: 'priority', filters: { status: ['priority'] }, relevant };
  if (rawStatus && Object.hasOwn(statusOptions, rawStatus) && rawStatus !== 'active') {
    return { viewId: 'all', filters: { status: [rawStatus] }, relevant };
  }
  return { viewId: 'active', filters: { status: ['active'] }, relevant };
}

function tenderBudgetCny(row: InsightsRow): number | null {
  const raw = row.payload.budget;
  const amount = specNumber(typeof raw === 'string' ? raw.replaceAll(',', '') : raw);
  if (amount === null) return null;
  const rawCurrency = stringValue(row.payload.currency).trim().toUpperCase();
  const code = rawCurrency === 'RMB' || rawCurrency === '人民币' ? 'CNY'
    : rawCurrency || (row.payload.region === 'domestic' ? 'CNY' : '');
  const rate = code && Object.hasOwn(referenceCnyRates, code) ? referenceCnyRates[code] : 1;
  return amount * rate;
}

const tenderSortOptions: CollectionSortOption<InsightsRow>[] = [
  { key: 'published', label: '发布日期' },
  { key: 'deadline', label: '截止日期' },
  { key: 'budget', label: '预算' },
  { key: 'title', label: '招标项目' },
  { key: 'buyer', label: '采购机构' },
];

function sortTenders(items: readonly InsightsRow[], sort: CollectionSort | null): readonly InsightsRow[] {
  if (!sort) return items;
  const sign = sort.direction === 'asc' ? 1 : -1;
  const numCompare = (left: number | null, right: number | null) => {
    if (left === null || right === null) return Number(left === null) - Number(right === null);
    return sign * (left - right);
  };
  const strCompare = (left: string, right: string) => {
    const lBlank = !left || left === '—';
    const rBlank = !right || right === '—';
    if (lBlank || rBlank) return Number(lBlank) - Number(rBlank);
    return sign * left.localeCompare(right, 'zh-CN', { numeric: true });
  };
  return [...items].sort((a, b) => {
    switch (sort.key) {
      case 'published': {
        const left = parseBeijingTime(stringValue(a.payload.publishedAt));
        const right = parseBeijingTime(stringValue(b.payload.publishedAt));
        return numCompare(Number.isFinite(left) ? left : null, Number.isFinite(right) ? right : null);
      }
      case 'deadline': {
        const left = tenderDeadline(a.payload);
        const right = tenderDeadline(b.payload);
        return numCompare(Number.isFinite(left) ? left : null, Number.isFinite(right) ? right : null);
      }
      case 'budget':
        return numCompare(tenderBudgetCny(a), tenderBudgetCny(b));
      case 'title':
        return strCompare(rowTitle(a), rowTitle(b));
      case 'buyer':
        return strCompare(display(a.payload.buyer), display(b.payload.buyer));
      default:
        return 0;
    }
  });
}

export function Tenders({ params }: { params: URLSearchParams }) {
  const initial = React.useMemo(() => initialTenderState(params), [params]);
  const [displayMode, setDisplayMode] = React.useState<CollectionDisplayMode>('cards');
  const [search, setSearch] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const [filterValues, setFilterValues] = React.useState<CollectionFilterValues>(initial.filters);
  const [sort, setSort] = React.useState<CollectionSort | null>(null);
  const [relevant, setRelevant] = React.useState(initial.relevant);
  const [previousFacets, setFacets] = React.useState<TenderPage['tenderFacets']>();
  const urlSourceId = params.get('sourceId') ?? '';
  const [open, setOpen] = React.useState({ sourceId: urlSourceId, conversion: false });

  React.useEffect(() => {
    if (urlSourceId) setOpen({ sourceId: urlSourceId, conversion: false });
  }, [urlSourceId]);

  React.useEffect(() => {
    const trimmed = search.trim();
    if (trimmed === query) return;
    if (!trimmed) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [search, query]);

  const result = useRead<TenderPage>('list', {
    collection: 'ins_tenders', catalog: '1', page, pageSize: TENDER_PAGE_SIZE,
    ...(query && { q: query }),
    ...catalogParams(filterValues),
    ...(relevant && { relevant: '1' }),
  }, refresh, true);
  const facets = result.value?.tenderFacets ?? previousFacets;
  React.useEffect(() => { if (result.value) setFacets(result.value.tenderFacets); }, [result.value]);

  const detail = useRead<TenderPage>(
    'list',
    open.sourceId ? { collection: 'ins_tenders', catalog: '1', sourceId: open.sourceId } : null,
    refresh,
    true,
  );
  const detailRow = detail.value?.items[0];
  const actionsDisabled = result.loading || hasCollectionError(result.error);
  const displayedItems = React.useMemo(
    () => sortTenders(result.value?.items ?? [], sort),
    [result.value?.items, sort],
  );

  const actions = (row: InsightsRow): TenderProps => ({
    row,
    disabled: actionsDisabled,
    open: (conversion = false) => setOpen({ sourceId: row.sourceId, conversion }),
    update: () => setRefresh((current) => current + 1),
  });

  const views: CollectionViewPreset<InsightsRow>[] = [
    { id: 'active', label: '进行中', count: facets?.stages?.active, state: { filters: { status: ['active'] } } },
    { id: 'priority', label: '七天内截止', count: facets?.stages?.priority, state: { filters: { status: ['priority'] } } },
    { id: 'all', label: '全部', count: facets?.stages?.all, state: { filters: {} } },
  ];

  const filterDefs: CollectionFilterDef<InsightsRow>[] = [
    {
      key: 'status',
      label: '状态',
      pinned: true,
      options: tenderFacetOptions(
        Object.entries(statusOptions).map(([code, label]) => ({ code, label, count: facets?.stages?.[code] ?? 0 })),
        filterValues.status,
      ),
    },
    {
      key: 'tenderType',
      label: '招标类型',
      pinned: true,
      options: tenderFacetOptions(facets?.types, filterValues.tenderType),
    },
    {
      key: 'region',
      label: '地区',
      pinned: true,
      options: tenderFacetOptions(labeledOptions(regionLabels, facets?.regions), filterValues.region),
    },
    {
      key: 'industry',
      label: '行业',
      searchable: true,
      options: tenderFacetOptions(facets?.industries, filterValues.industry),
    },
    {
      key: 'application',
      label: '应用',
      searchable: true,
      options: tenderFacetOptions(facets?.applications, filterValues.application),
    },
    {
      key: 'companyId',
      label: '关联公司',
      searchable: true,
      options: tenderFacetOptions(facets?.companies, filterValues.companyId),
    },
  ];

  const columns: CollectionColumnOption<InsightsRow>[] = [
    {
      key: 'title',
      label: '招标项目',
      primary: true,
      render: (row) => {
        const title = rowTitle(row);
        return <span className="cry-ins-clamp-2" title={title}>{title}</span>;
      },
    },
    {
      key: 'buyer',
      label: '采购机构',
      render: (row) => {
        const buyer = display(row.payload.buyer);
        return <span className="cry-ins-clamp-2" title={buyer !== '—' ? buyer : undefined}>{buyer}</span>;
      },
    },
    { key: 'status', label: '状态', render: (row) => <TenderStatus row={row} /> },
    {
      key: 'region',
      label: '地区',
      render: (row) => regionLabels[display(row.payload.region)] ?? display(row.payload.region),
    },
    {
      key: 'published',
      label: '发布日期',
      align: 'right',
      render: (row) => <span className="cry-ins-num">{compactDate(row.payload.publishedAt)}</span>,
    },
    {
      key: 'deadline',
      label: '截止日期',
      align: 'right',
      render: (row) => <span className="cry-ins-num">{compactDate(row.payload.deadline)}</span>,
    },
    {
      key: 'budget',
      label: '预算',
      align: 'right',
      render: (row) => <span className="cry-ins-num"><TenderBudget row={row} /></span>,
    },
    {
      key: 'actions',
      label: '操作',
      render: (row) => <TenderActions {...actions(row)} />,
    },
  ];

  return <div className="cry-ins-catalog">
    {open.sourceId && !detailRow && <ResultState {...detail} empty={detail.value?.items.length === 0} />}
    <CollectionView<InsightsRow>
      className="cry-ins-tenders-cv"
      label="招投标线索"
      items={displayedItems}
      getItemId={(row) => row.sourceId}
      manual
      totalCount={result.value?.total}
      views={views}
      defaultViewId={initial.viewId}
      searchPlaceholder="搜索标题或采购机构"
      search={search}
      onSearchChange={(next) => { setSearch(next); setPage(1); }}
      filters={filterDefs}
      filterValues={filterValues}
      onFilterValuesChange={(next) => { setFilterValues(next); setPage(1); }}
      sortOptions={tenderSortOptions}
      sort={sort}
      onSortChange={setSort}
      columns={columns}
      modes={['list', 'cards']}
      displayMode={displayMode}
      onDisplayModeChange={setDisplayMode}
      pageSize={TENDER_PAGE_SIZE}
      offset={(page - 1) * TENDER_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / TENDER_PAGE_SIZE) + 1)}
      activeId={open.sourceId || null}
      onActiveIdChange={(id) => setOpen({ sourceId: id ?? '', conversion: false })}
      loading={result.loading}
      error={result.error}
      onRetry={() => setRefresh((current) => current + 1)}
      emptyTitle="暂无匹配记录"
      actions={<Label className="cry-ins-checkbox cry-ins-relevance">
        <Switch checked={relevant} onCheckedChange={(checked) => { setRelevant(checked); setPage(1); }} />
        只看与{organization.shortName}相关
      </Label>}
      renderers={{
        cards: (pageItems) => <div className="cry-ins-records" aria-label="招投标线索列表">
          {pageItems.map((row) => <TenderCard key={row.id} previewDisabled={!!open.sourceId} {...actions(row)} />)}
        </div>,
      }}
    />
    {detailRow && <Detail key={detailRow.id} row={detailRow} startAtAction={open.conversion}
      close={() => setOpen({ sourceId: '', conversion: false })} onChange={() => setRefresh((value) => value + 1)} />}
  </div>;
}
