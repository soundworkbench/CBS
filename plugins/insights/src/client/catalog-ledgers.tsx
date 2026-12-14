import { StatusPill, Button, Label, Select, Switch, WorkbenchDataTable } from '@soundworkbench/workbench-kit';
import organization from '../../../../org/default/organization.json';
import React from 'react';
import { Exhibitions } from './exhibitions';
import { formatCompanyMetric, regionLabels, relationLabels, tenderDaysLeft, tenderLabels, tenderStage, type CatalogFacet } from '../shared/catalog';
import { stringValue } from '../shared/reader';
import { beijingTime, compactDate, display, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { catalogParams, CatalogToolbar, Facet, Initial, labeledOptions, useCatalogColumns, ViewTabs } from './catalog-ui';
import { ActionIcon, BrandMark, Detail, detailLink, formatBudget, pageControls, Pager, RecordPreview, ResultState, rowTitle, ShareButton, TenderBudget } from './components';

import { companyRevenue, countryLabel, tenderSource } from '../shared/localized-values';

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
const emptyTenderFilters: Record<'region' | 'industry' | 'application' | 'companyId' | 'tenderType' | 'status', string[]> = {
  region: [], industry: [], application: [], companyId: [], tenderType: [], status: [],
};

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

type TenderProps = { row: InsightsRow; open(conversion?: boolean): void; update(): void };

function TenderStatus({ row }: { row: InsightsRow }) {
  const stage = row.tenderStage ?? tenderStage(row.payload);
  return <StatusPill tone={stage === 'active' ? 'ok' : 'quiet'}>{row.tenderStatus ?? tenderLabels[stage]}</StatusPill>;
}

function TenderActions({ row, open, update }: TenderProps) {
  const api = React.useContext(InsightsRuntime)?.api;
  const saved = useOptimisticAction(Boolean(row.bookmarked));
  function bookmark() {
    if (!api) return;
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
        <Button size="sm" variant="outline" aria-pressed={saved.value} onClick={bookmark}><ActionIcon kind="save" />收藏</Button>
        <Button size="sm" variant="outline" onClick={() => open(true)}><ActionIcon kind="convert" />转商机</Button>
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
  const [table, setTable] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const [filters, setFilters] = React.useState({
    ...emptyTenderFilters,
    status: initialStatus === 'all' ? [] : [initialStatus && Object.hasOwn(statusOptions, initialStatus) ? initialStatus : 'active'],
  });
  const [relevant, setRelevant] = React.useState(params.get('relevant') !== '0');
  const [previousFacets, setFacets] = React.useState<TenderPage['tenderFacets']>();
  const [open, setOpen] = React.useState({ sourceId: params.get('sourceId') ?? '', conversion: false });
  const result = useRead<TenderPage>('list', {
    collection: 'ins_tenders', catalog: '1', page, pageSize: 15, ...(query && { q: query }),
    ...catalogParams(filters), ...(relevant && { relevant: '1' }),
  }, refresh, true);
  const facets = result.value?.tenderFacets ?? previousFacets;
  React.useEffect(() => { if (result.value) setFacets(result.value.tenderFacets); }, [result.value]);
  const detail = useRead<TenderPage>('list', open.sourceId ? { collection: 'ins_tenders', catalog: '1', sourceId: open.sourceId } : null, refresh, true);
  const detailRow = detail.value?.items[0];
  const filter = (name: keyof typeof filters) => (value: string[]) => { setFilters((current) => ({ ...current, [name]: value })); setPage(1); };
  const actions = (row: InsightsRow): TenderProps => ({
    row, open: (conversion = false) => setOpen({ sourceId: row.sourceId, conversion }),
    update: () => setRefresh(current => current + 1),
  });
  const columns = useCatalogColumns<InsightsRow>([
    { key: 'title', header: '招标项目', cell: row => <RecordPreview row={row} disabled={!!open.sourceId} open={() => actions(row).open()} /> },
    { key: 'buyer', header: '采购机构', cell: row => display(row.payload.buyer) },
    { key: 'status', header: '状态', cell: row => <TenderStatus row={row} /> },
    { key: 'region', header: '地区', cell: row => regionLabels[display(row.payload.region)] ?? display(row.payload.region) },
    { key: 'published', header: '发布日期', cell: row => compactDate(row.payload.publishedAt) },
    { key: 'deadline', header: '截止日期', cell: row => compactDate(row.payload.deadline) },
    { key: 'budget', header: '预算', cell: row => <TenderBudget row={row} /> },
    { key: 'actions', header: '操作', cell: row => <TenderActions {...actions(row)} /> },
  ]);

  return <div className="cry-ins-catalog">
    <CatalogToolbar placeholder="搜索标题或采购机构" query={query} onSearch={value => { setQuery(value); setPage(1); }}
      active={relevant || Object.values(filters).some(values => values.length)}
      onClear={() => { setFilters(emptyTenderFilters); setRelevant(false); }}
      {...pageControls(result.value, setPage)} filters={<>
        <div role="group" aria-label="招投标状态分栏">
          <Facet label="状态" value={filters.status} onChange={filter('status')}
            options={Object.entries(statusOptions).map(([code, label]) => ({ code, label, count: facets?.stages[code] ?? 0 }))} />
        </div>
        <Facet label="招标类型" options={facets?.types} value={filters.tenderType} onChange={filter('tenderType')} />
        <Facet label="地区" options={labeledOptions(regionLabels, facets?.regions)} value={filters.region} onChange={filter('region')} />
        <Facet label="行业" options={facets?.industries} value={filters.industry} onChange={filter('industry')} />
        <Facet label="应用" options={facets?.applications} value={filters.application} onChange={filter('application')} />
        <Facet label="关联公司" options={facets?.companies} value={filters.companyId} onChange={filter('companyId')} />
        <Label className="cry-ins-checkbox cry-ins-relevance">
          <Switch checked={relevant} onCheckedChange={checked => { setRelevant(checked); setPage(1); }} />
          只看与{organization.shortName}相关
        </Label>
      </>}
      actions={<>{table && columns.toggle}<ViewTabs label="招标视图" table={table} change={setTable} /></>} />
    <section className="cry-ins-records" aria-label="招投标线索列表">
      <ResultState {...result} empty={result.value?.total === 0} />
      <ResultState {...detail} empty={detail.value?.items.length === 0} />
      {table && result.value?.items.length ?
        <WorkbenchDataTable label="招投标线索" rows={result.value.items} rowKey={row => row.id} pagination={null} columns={columns.visible} />
        : result.value?.items.map(row => <TenderCard key={row.id} disabled={!!open.sourceId} {...actions(row)} />)}
    </section>
    {detailRow && <Detail key={detailRow.id} row={detailRow} startAtAction={open.conversion}
      close={() => setOpen({ sourceId: '', conversion: false })} onChange={() => setRefresh((value) => value + 1)} />}
  </div>;
}
