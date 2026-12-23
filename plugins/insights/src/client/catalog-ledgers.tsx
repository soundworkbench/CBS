import {
  Button, CollectionView, StatusPill,
  type CollectionColumnOption, type CollectionDisplayMode, type CollectionFilterDef,
  type CollectionFilterOption, type CollectionFilterValues, type CollectionSort,
  type CollectionSortOption, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import organization from '../../../../org/default/organization.json';
import React from 'react';
import { Exhibitions } from './exhibitions';
import { formatCompanyMetric, regionLabels, relationLabels, tenderDaysLeft, tenderLabels, tenderStage, type CatalogFacet } from '../shared/catalog';
import { stringValue } from '../shared/reader';
import { beijingTime, compactDate, display, InsightsRuntime, request, useLocation, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { catalogParams, Initial, labeledOptions, Segments } from './catalog-ui';
import { ActionIcon, ActionLink, BrandMark, Detail, detailLink, detailNavigation, formatBudget, Pager, RecordPreview, ResultState, rowTitle, ShareButton, TenderBudget } from './components';

import { companyRevenue, countryLabel, tenderSource } from '../shared/localized-values';

function Revenue({ row, details = false }: { row: InsightsRow; details?: boolean }) {
  const { label, source, rate, code } = companyRevenue(row.payload.revenue);
  return <span className="cry-ins-num" title={rate && rate !== 1 ? `${source} · 参考汇率 ${rate}` : source}>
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

const statusOptions = {
  closed: tenderLabels.closed,
  awarded: '已中标',
  canceled: '已取消',
} as const;
const deadlineOptions = {
  priority: '七天内截止',
} as const;
const COMPANY_PAGE_SIZE = 10;
const TENDER_PAGE_SIZE = 15;
const companyFilterKeys = ['relation', 'region', 'market', 'line'] as const;
const tenderFilterKeys = ['region', 'industry', 'application', 'companyId', 'tenderType', 'status', 'deadline', 'relevant'] as const;
const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === "string" ? err.trim() : err);
const emptyCompanyFilters: Record<typeof companyFilterKeys[number], string[]> = {
  relation: [], region: [], market: [], line: [],
};
const companySortOptions: CollectionSortOption<InsightsRow>[] = [
  { key: 'recent', label: '最近动态' },
  { key: 'models', label: '机型数' },
  { key: 'name', label: '名称' },
];
const emptyTenderFilters: Record<typeof tenderFilterKeys[number], string[]> = {
  region: [], industry: [], application: [], companyId: [], tenderType: [], status: [], deadline: [], relevant: [],
};

function toFilterOptions(options: CatalogFacet[] = [], selected: readonly string[] = []): CollectionFilterOption[] {
  const choices: CollectionFilterOption[] = options.map(({ code, label, count }) => ({ value: code, label, count }));
  for (const code of selected) {
    if (!choices.some(item => item.value === code)) choices.push({ value: code, label: code, count: 0 });
  }
  return choices;
}

function normalizeCompanyFilters(values: CollectionFilterValues): typeof emptyCompanyFilters {
  return {
    relation: [...(values.relation ?? [])],
    region: [...(values.region ?? [])],
    market: [...(values.market ?? [])],
    line: [...(values.line ?? [])],
  };
}

function toCompanyFilterValues(filters: typeof emptyCompanyFilters): CollectionFilterValues {
  const next: Record<string, readonly string[]> = {};
  for (const key of companyFilterKeys) {
    if (filters[key].length) next[key] = filters[key];
  }
  return next;
}

function normalizeTenderFilters(values: CollectionFilterValues): typeof emptyTenderFilters {
  return {
    region: [...(values.region ?? [])],
    industry: [...(values.industry ?? [])],
    application: [...(values.application ?? [])],
    companyId: [...(values.companyId ?? [])],
    tenderType: [...(values.tenderType ?? [])],
    status: [...(values.status ?? [])],
    deadline: [...(values.deadline ?? [])],
    relevant: [...(values.relevant ?? [])],
  };
}

function toCollectionFilterValues(filters: typeof emptyTenderFilters): CollectionFilterValues {
  const next: Record<string, readonly string[]> = {};
  for (const key of tenderFilterKeys) {
    if (filters[key].length) next[key] = filters[key];
  }
  return next;
}

export function formatOptionalCount(value: number | null | undefined, suffix = ''): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString('zh-CN') + suffix;
}

export function companyNewsLink(companyId?: string, from?: string): string {
  const next = new URLSearchParams();
  if (companyId) next.set('companyId', companyId);
  next.set('from', from || (companyId ? `/insights/companies?${new URLSearchParams({ sourceId: companyId })}` : '/insights/companies'));
  return '/insights/news?' + next.toString();
}

function CompanyMetrics({ row, details = false }: { row: InsightsRow; details?: boolean }) {
  return <dl className="cry-ins-company-metrics">
    <div><dt>营收</dt><dd><Revenue row={row} details={details} /></dd></div>
    <div><dt>员工数</dt><dd>{formatCompanyMetric(row.payload.headcount)}</dd></div>
    <div><dt>近 3 个月动态</dt><dd>{formatOptionalCount(row.activity?.count, ' 条')}</dd></div>
  </dl>;
}

function CompanyNews({ row, profile = false }: { row: InsightsRow; profile?: boolean }) {
  const items = row.activity?.latest ?? [];
  const heading = profile ? '近期关联动态' : '最新动态';
  return <section
    className={profile ? 'cry-ins-profile-section cry-ins-company-news' : 'cry-ins-company-news'}
    data-profile-part={profile ? 'activity' : undefined}
    aria-label={heading}
  >
    <div className="cry-ins-panel-heading">
      <h3>{heading}</h3>
      {profile && <ActionLink href={companyNewsLink(row.sourceId)}>查看全部动态</ActionLink>}
    </div>
    {items.length ? <ul>{items.map((item) => <li key={item.sourceId}>
      <a href={detailLink('news', item.sourceId)}>{item.title}</a>
      <time dateTime={item.publishedAt} title="北京时间">{beijingTime(item.publishedAt).slice(5, 10)}</time>
    </li>)}</ul> : <p>暂无关联动态</p>}
  </section>;
}

function CompanyCard({ row, open, disabled }: { row: InsightsRow; open(): void; disabled: boolean }) {
  const name = rowTitle(row);
  return <article className="sw-card cry-ins-record cry-ins-company-card">
    <BrandMark name={name} id={row.hasLogo ? row.sourceId : undefined} />
    <div className="cry-ins-record-body">
      <header className="cry-ins-panel-heading">
        <h2><RecordPreview row={row} open={open} disabled={disabled} /></h2>
        {row.payload.country && <StatusPill tone="quiet">{countryLabel(row.payload.country) || '—'}</StatusPill>}
      </header>
      {Boolean(row.marketLabels?.length) && <p className="cry-ins-record-meta">{row.marketLabels?.join(' · ')}</p>}
      <CompanyMetrics row={row} />
      <CompanyNews row={row} />
      <div className="cry-ins-record-actions">
        <ActionLink href={companyNewsLink(row.sourceId)}>公司动态</ActionLink>
        <ShareButton row={row} />
      </div>
    </div>
  </article>;
}

function CompanyModels({ row }: { row: InsightsRow }) {
  const [page, setPage] = React.useState(1);
  const models = useRead<Page<InsightsRow>>('list', { collection: 'ins_products', companyId: row.sourceId, page, pageSize: 8 });
  return <section className="cry-ins-profile-section cry-ins-evidence" data-profile-part="models" aria-label="旗下对标机型">
    <h3>旗下对标机型</h3>
    <ResultState {...models} empty={models.value?.total === 0} />
    {models.value && <><ul>{models.value.items.map((product) => <li key={product.id}>
      <a href={detailLink('products', product.sourceId)}>{rowTitle(product)}</a>
      {product.payload.familyName && <> · {display(product.payload.familyName)}</>}
    </li>)}</ul>{models.value.total > models.value.pageSize && <Pager page={models.value} setPage={setPage} />}</>}
  </section>;
}

export function Companies({ params, exhibitions }: { params: URLSearchParams; exhibitions: boolean }) {
  const { navigate } = useLocation();
  const [searchInput, setSearchInput] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [mode, setMode] = React.useState<CollectionDisplayMode>('cards');
  const [sort, setSort] = React.useState<CollectionSort | null>({ key: 'recent', direction: 'desc' });
  const [filters, setFilters] = React.useState(emptyCompanyFilters);
  const [refresh, setRefresh] = React.useState(0);
  const [sourceId, setSource] = React.useState(params.get('sourceId') ?? '');
  const [previousFacets, setFacets] = React.useState<CompanyPage['companyFacets']>();

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === query) return;
    if (!trimmed) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, query]);

  const deepLink = Boolean(sourceId && sourceId === params.get('sourceId'));
  const sortKey = sort?.key && companySortOptions.some(option => option.key === sort.key) ? sort.key : 'recent';
  const result = useRead<CompanyPage>('list', exhibitions || deepLink ? null : {
    collection: 'ins_companies', catalog: '1', page, pageSize: COMPANY_PAGE_SIZE, sort: sortKey, ...(query && { q: query }),
    ...catalogParams(filters),
  }, refresh);
  const selected = result.value?.items.find((row) => row.sourceId === sourceId);
  const direct = useRead<CompanyPage>('list', sourceId && !exhibitions && !selected
    ? { collection: 'ins_companies', catalog: '1', sourceId } : null, refresh);
  const detail = selected ?? direct.value?.items[0];
  const facets = result.value?.companyFacets ?? previousFacets;
  React.useEffect(() => { if (result.value) setFacets(result.value.companyFacets); }, [result.value]);
  const hasError = hasCollectionError(result.error);

  const filterDefs: CollectionFilterDef<InsightsRow>[] = [
    {
      key: 'relation',
      label: '关系',
      pinned: true,
      options: toFilterOptions(labeledOptions(relationLabels, facets?.relations), filters.relation),
    },
    {
      key: 'region',
      label: '地区',
      pinned: true,
      options: toFilterOptions(labeledOptions(regionLabels, facets?.regions), filters.region),
    },
    {
      key: 'market',
      label: '应用市场',
      pinned: true,
      options: toFilterOptions(facets?.markets, filters.market),
    },
    {
      key: 'line',
      label: '产品线',
      pinned: true,
      options: toFilterOptions(facets?.lines, filters.line),
    },
  ];

  const columns: CollectionColumnOption<InsightsRow>[] = [
    { key: 'company', label: '企业', primary: true, locked: true, sortKey: 'name', render: row => rowTitle(row) },
    { key: 'country', label: '国家', render: row => countryLabel(row.payload.country) || '—' },
    { key: 'markets', label: '应用市场', render: row => row.marketLabels?.join('、') || '—' },
    { key: 'revenue', label: '营收', align: 'right', render: row => <Revenue row={row} /> },
    { key: 'headcount', label: '员工数', align: 'right', render: row => <span className="cry-ins-nowrap cry-ins-num">{formatCompanyMetric(row.payload.headcount)}</span> },
    { key: 'activity', label: '近 3 月动态', align: 'right', sortKey: 'recent', render: row => <span className="cry-ins-num">{formatOptionalCount(row.activity?.count)}</span> },
    { key: 'products', label: '机型数', align: 'right', sortKey: 'models', render: row => <span className="cry-ins-num">{formatOptionalCount(row.productCount)}</span> },
  ];

  if (exhibitions) return <Exhibitions sourceId={params.get('sourceId')} />;
  return <section className="cry-ins-catalog" aria-label="对标企业列表">
    {!selected && sourceId && <ResultState {...direct} empty={direct.value?.items.length === 0} />}
    <CollectionView<InsightsRow>
      label="对标企业"
      manual
      items={result.value?.items ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => row.sourceId}
      searchable
      searchPlaceholder="搜索企业名称"
      search={searchInput}
      onSearchChange={(next) => {
        setSearchInput(next);
        setPage(1);
      }}
      filters={filterDefs}
      filterValues={toCompanyFilterValues(filters)}
      onFilterValuesChange={(next) => {
        setFilters(normalizeCompanyFilters(next));
        setPage(1);
      }}
      sortOptions={companySortOptions}
      sort={sort}
      onSortChange={(next) => {
        setSort(next);
        setPage(1);
      }}
      columns={columns}
      modes={['cards', 'list']}
      displayMode={mode}
      onDisplayModeChange={setMode}
      pageSize={COMPANY_PAGE_SIZE}
      offset={(page - 1) * COMPANY_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / COMPANY_PAGE_SIZE) + 1)}
      activeId={sourceId || null}
      onActiveIdChange={(id) => setSource(id ?? '')}
      loading={result.loading}
      loadingMessage="正在加载对标企业…"
      error={hasError ? result.error : undefined}
      onRetry={() => setRefresh((value) => value + 1)}
      emptyTitle="暂无匹配记录"
      actions={<Segments
        label="公司库与动态"
        value="catalog"
        options={[{ code: 'catalog', label: '公司库' }, { code: 'news', label: '动态' }]}
        onChange={(next) => {
          if (next === 'news') navigate(companyNewsLink(sourceId || undefined));
        }}
      />}
      renderers={{
        cards: (items) => <div className="cry-ins-company-grid-wrap">
          <div className="cry-ins-records cry-ins-company-grid">
            {items.map(row => <CompanyCard key={row.id} row={row} disabled={!!sourceId} open={() => setSource(row.sourceId)} />)}
          </div>
        </div>,
      }}
    />
    {detail && <Detail row={detail} close={() => setSource('')}
      {...detailNavigation(result.value?.items, (item) => item.sourceId === detail.sourceId, (item) => setSource(item.sourceId))}>
      <CompanyModels row={detail} />
      <CompanyNews row={detail} profile />
    </Detail>}
  </section>;
}

type TenderProps = { row: InsightsRow; open(conversion?: boolean): void; update(): void; writeDisabled?: boolean };

function TenderStatus({ row }: { row: InsightsRow }) {
  const stage = row.tenderStage ?? tenderStage(row.payload);
  return <StatusPill tone={stage === 'active' ? 'ok' : 'quiet'}>{row.tenderStatus ?? tenderLabels[stage]}</StatusPill>;
}

function TenderActions({ row, open, update, writeDisabled = false }: TenderProps) {
  const api = React.useContext(InsightsRuntime)?.api;
  const saved = useOptimisticAction(Boolean(row.bookmarked));
  function bookmark() {
    if (!api || writeDisabled) return;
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
        <Button size="sm" variant="outline" aria-pressed={saved.value} disabled={writeDisabled} onClick={bookmark}><ActionIcon kind="save" />收藏</Button>
        <Button size="sm" variant="outline" disabled={writeDisabled} onClick={() => { if (!writeDisabled) open(true); }}><ActionIcon kind="convert" />转商机</Button>
        <ShareButton row={row} compact />
      </div>
      <ResultState error={saved.error} />
  </>;
}

function TenderCard({ disabled, ...props }: TenderProps & { disabled: boolean }) {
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
        <strong>{buyer}</strong>
        <div className="cry-ins-record-badges">
          <TenderStatus row={row} />
          {row.payload.region && <StatusPill tone="quiet">{regionLabels[display(row.payload.region)] ?? display(row.payload.region)}</StatusPill>}
          {row.payload.sourceName && <span className="cry-ins-record-meta">{tenderSource(display(row.payload.sourceName))}</span>}
        </div>
      </header>
      {publication && <time className="cry-ins-record-meta" dateTime={publication} title="北京时间">{compactDate(publication)}</time>}
      <h2><RecordPreview row={row} open={() => open()} disabled={disabled} /></h2>
      <p className="cry-ins-record-meta">
        {deadline && <span data-tone={days === null ? undefined : 'green'}>截止 {compactDate(deadline)}{days !== null && ` · 剩 ${days} 天`}</span>}
        {deadline && budget !== '—' && ' · '}
        {budget !== '—' && <>预算 <TenderBudget row={row} /></>}
      </p>
      <TenderActions {...props} />
    </div>
  </article>;
}

export function Tenders({ params }: { params: URLSearchParams }) {
  const initialStatus = params.get('status');
  const initialRelevant = params.get('relevant') !== '0';
  const defaultViewId: 'active' | 'priority' | 'all' = initialStatus === 'all'
    ? 'all'
    : initialStatus === 'priority'
      ? 'priority'
      : initialStatus && Object.hasOwn(statusOptions, initialStatus)
        ? 'all'
        : 'active';
  const [viewScope, setViewScope] = React.useState<'active' | 'priority' | 'all'>(defaultViewId);
  const [mode, setMode] = React.useState<CollectionDisplayMode>('cards');
  const [searchInput, setSearchInput] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const [filters, setFilters] = React.useState({
    ...emptyTenderFilters,
    status: initialStatus && Object.hasOwn(statusOptions, initialStatus) ? [initialStatus] : [],
    deadline: initialStatus === 'priority' ? ['priority'] : [],
    relevant: initialRelevant && initialStatus !== 'all' ? ['true'] : [],
  });
  const [previousFacets, setFacets] = React.useState<TenderPage['tenderFacets']>();
  const [open, setOpen] = React.useState({ sourceId: params.get('sourceId') ?? '', conversion: false });

  React.useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === query) return;
    if (!trimmed) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, query]);

  const combinedStatus = [...filters.status, ...filters.deadline];
  const effectiveStatus = combinedStatus.length > 0
    ? combinedStatus
    : viewScope === 'active'
      ? ['active']
      : [];
  const relevant = filters.relevant.includes('true');
  const result = useRead<TenderPage>('list', {
    collection: 'ins_tenders', catalog: '1', page, pageSize: TENDER_PAGE_SIZE, ...(query && { q: query }),
    ...catalogParams({
      region: filters.region,
      industry: filters.industry,
      application: filters.application,
      companyId: filters.companyId,
      tenderType: filters.tenderType,
      status: effectiveStatus,
    }),
    ...(relevant && { relevant: '1' }),
  }, refresh, true);
  const facets = result.value?.tenderFacets ?? previousFacets;
  React.useEffect(() => { if (result.value) setFacets(result.value.tenderFacets); }, [result.value]);

  const selectedFromList = open.sourceId ? result.value?.items.find((row) => row.sourceId === open.sourceId) : undefined;
  const detail = useRead<TenderPage>(
    'list',
    open.sourceId && !selectedFromList ? { collection: 'ins_tenders', catalog: '1', sourceId: open.sourceId } : null,
    refresh,
    true,
  );
  const detailRow = selectedFromList ?? detail.value?.items[0];
  const hasError = hasCollectionError(result.error);
  const writeDisabled = Boolean(result.loading || hasError);
  const detailWriteDisabled = Boolean(writeDisabled || detail.loading || hasCollectionError(detail.error));

  const actions = (row: InsightsRow): TenderProps => ({
    row,
    open: (conversion = false) => setOpen({ sourceId: row.sourceId, conversion }),
    update: () => setRefresh(current => current + 1),
    writeDisabled,
  });

  const views: CollectionViewPreset<InsightsRow>[] = [
    { id: 'active', label: '进行中', count: facets?.stages.active, state: { filters: { relevant: ['true'] } } },
    { id: 'priority', label: '七天内截止', count: facets?.stages.priority, state: { filters: { deadline: ['priority'], relevant: ['true'] } } },
    { id: 'all', label: '全部', state: { filters: {} } },
  ];

  const filterDefs: CollectionFilterDef<InsightsRow>[] = [
    {
      key: 'tenderType',
      label: '招标类型',
      pinned: true,
      options: toFilterOptions(facets?.types, filters.tenderType),
    },
    {
      key: 'region',
      label: '地区',
      pinned: true,
      options: toFilterOptions(labeledOptions(regionLabels, facets?.regions), filters.region),
    },
    {
      key: 'deadline',
      label: '截止时间',
      pinned: true,
      options: Object.entries(deadlineOptions).map(([code, label]) => ({
        value: code,
        label,
        count: facets?.stages[code] ?? 0,
      })),
    },
    {
      key: 'status',
      label: '状态',
      pinned: false,
      options: Object.entries(statusOptions).map(([code, label]) => ({
        value: code,
        label,
        count: facets?.stages[code] ?? 0,
      })),
    },
    {
      key: 'relevant',
      label: `与${organization.shortName}相关`,
      type: 'boolean',
      pinned: false,
      options: [{ value: 'true', label: '是' }],
    },
    {
      key: 'industry',
      label: '行业',
      pinned: false,
      options: toFilterOptions(facets?.industries, filters.industry),
    },
    {
      key: 'application',
      label: '应用',
      pinned: false,
      options: toFilterOptions(facets?.applications, filters.application),
    },
    {
      key: 'companyId',
      label: '关联公司',
      pinned: false,
      options: toFilterOptions(facets?.companies, filters.companyId),
    },
  ];

  const columns: CollectionColumnOption<InsightsRow>[] = [
    { key: 'title', label: '招标项目', primary: true, locked: true, render: row => rowTitle(row) },
    { key: 'buyer', label: '采购机构', render: row => display(row.payload.buyer) },
    { key: 'status', label: '状态', render: row => <TenderStatus row={row} /> },
    { key: 'region', label: '地区', render: row => regionLabels[display(row.payload.region)] ?? display(row.payload.region) },
    { key: 'published', label: '发布日期', render: row => compactDate(row.payload.publishedAt) },
    { key: 'deadline', label: '截止日期', render: row => compactDate(row.payload.deadline) },
    { key: 'budget', label: '预算', align: 'right', render: row => <TenderBudget row={row} /> },
    { key: 'actions', label: '操作', render: row => <TenderActions {...actions(row)} /> },
  ];

  return <div className="cry-ins-catalog">
    {!selectedFromList && open.sourceId && <ResultState {...detail} empty={detail.value?.items.length === 0} />}
    <CollectionView<InsightsRow>
      label="招投标线索"
      manual
      items={result.value?.items ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => row.sourceId}
      views={views}
      defaultViewId={defaultViewId}
      onViewChange={(view) => {
        const scope = view.value.scope;
        if (scope === 'active' || scope === 'priority' || scope === 'all') setViewScope(scope);
        setPage(1);
      }}
      savedViews={[]}
      searchable
      searchPlaceholder="搜索标题或采购机构"
      search={searchInput}
      onSearchChange={(next) => {
        setSearchInput(next);
        setPage(1);
      }}
      filters={filterDefs}
      filterValues={toCollectionFilterValues(filters)}
      onFilterValuesChange={(next) => {
        setFilters(normalizeTenderFilters(next));
        setPage(1);
      }}
      columns={columns}
      modes={['cards', 'list']}
      displayMode={mode}
      onDisplayModeChange={setMode}
      pageSize={TENDER_PAGE_SIZE}
      offset={(page - 1) * TENDER_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / TENDER_PAGE_SIZE) + 1)}
      activeId={open.sourceId || null}
      onActiveIdChange={(id) => setOpen({ sourceId: id ?? '', conversion: false })}
      loading={result.loading}
      loadingMessage="正在加载招投标线索…"
      error={hasError ? result.error : undefined}
      onRetry={() => setRefresh((value) => value + 1)}
      emptyTitle="暂无匹配记录"
      renderers={{
        cards: (items) => <div className="cry-ins-records">
          {items.map(row => <TenderCard key={row.id} disabled={!!open.sourceId} {...actions(row)} />)}
        </div>,
      }}
    />
    {detailRow && <Detail row={detailRow} startAtAction={open.conversion}
      writeDisabled={detailWriteDisabled}
      close={() => setOpen({ sourceId: '', conversion: false })} onChange={() => setRefresh((value) => value + 1)}
      {...detailNavigation(result.value?.items, (item) => item.sourceId === detailRow.sourceId, (item) => setOpen({ sourceId: item.sourceId, conversion: false }))} />}
  </div>;
}
