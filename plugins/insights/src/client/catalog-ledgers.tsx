import { Select } from '@soundworkbench/workbench-kit';
import organization from '../../../../org/default/organization.json';
import React from 'react';
import { Exhibitions } from './exhibitions';
import { formatCompanyMetric, regionLabels, relationLabels, tenderDaysLeft, tenderLabels, tenderStage, type CatalogFacet } from '../shared/catalog';
import { stringValue } from '../shared/reader';
import { beijingTime, compactDate, display, InsightsRuntime, request, useLocation, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { CatalogSearch, FacetChips, Initial, Segments, ViewTabs } from './catalog-ui';
import { ActionIcon, BrandMark, Detail, detailLink, formatBudget, Pager, ResultState, rowTitle, ShareButton, TenderBudget } from './components';

import { companyRevenue, countryLabel } from '../shared/localized-values';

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
  tenderFacets: { stages: Record<keyof typeof tenderLabels, number>; regions: CatalogFacet[];
    industries: CatalogFacet[]; applications: CatalogFacet[]; companies: CatalogFacet[] };
}

const options = (labels: Record<string, string>) => Object.entries(labels).map(([code, label]) => ({ code, label, count: 0 }));
const regionOptions = options(regionLabels);
const relationOptions = options(relationLabels).filter(({ code }) => code !== 'rival');
const statusOptions = options({ active: '招标中', closed: '已截止', awarded: '已开标', canceled: '已取消', priority: '七天内截止' });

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

function CompanyCard({ row, open }: { row: InsightsRow; open(): void }) {
  const name = rowTitle(row);
  return <article className="sw-card cry-ins-record">
    <BrandMark name={name} id={row.hasLogo ? row.sourceId : undefined} />
    <div className="cry-ins-record-body">
      <header className="cry-ins-panel-heading">
        <h2><button data-slot="button" className="cry-ins-link-button" type="button" onClick={open}>{name}</button></h2>
        {row.payload.country && <span data-slot="badge" className="cry-ins-badge">{countryLabel(row.payload.country) || '—'}</span>}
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
  const { navigate } = useLocation();
  const showTab = (path: string) => navigate ? navigate(path) : window.location.assign(path);
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [table, setTable] = React.useState(false);
  const [sort, setSort] = React.useState('recent');
  const [filters, setFilters] = React.useState({ relation: '', region: '', market: '', line: '' });
  const [sourceId, setSource] = React.useState(params.get('sourceId') ?? '');
  const [facets, setFacets] = React.useState<CompanyPage['companyFacets']>();
  const deepLink = Boolean(sourceId && sourceId === params.get('sourceId'));
  const result = useRead<CompanyPage>('list', exhibitions || deepLink ? null : {
    collection: 'ins_companies', catalog: '1', page, pageSize: table ? 25 : 10, sort, ...(query && { q: query }),
    ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
  });
  const selected = result.value?.items.find((row) => row.sourceId === sourceId);
  const direct = useRead<CompanyPage>('list', sourceId && !exhibitions && !selected
    ? { collection: 'ins_companies', catalog: '1', sourceId } : null);
  const detail = selected ?? direct.value?.items[0];
  React.useEffect(() => { if (result.value) setFacets(result.value.companyFacets); }, [result.value]);
  const filter = (name: keyof typeof filters) => (value: string) => { setFilters((current) => ({ ...current, [name]: value })); setPage(1); };

  return <div className="sw-data-table cry-ins-catalog">
    <div className="sw-table-toolbar">
      <Segments label="公司与展会" value={exhibitions ? 'exhibitions' : 'companies'}
        options={[{ code: 'companies', label: '公司库' }, { code: 'exhibitions', label: '展会日历' }]}
        onChange={(value) => showTab('/insights/' + value)} />
      {!exhibitions && <CatalogSearch placeholder="搜索企业名称" onSearch={(value) => { setQuery(value); setPage(1); }} />}
    </div>
    {exhibitions ? <Exhibitions sourceId={params.get('sourceId')} /> : <div className="cry-ins-catalog-columns">
      <section className="cry-ins-records" aria-label="对标企业列表">
        <ResultState {...result} empty={result.value?.total === 0} />
        <ResultState error={direct.error} />
        {result.value && <>
          {table ? <div className="sw-table-frame cry-ins-table-scroll"><table className="cry-ins-table">
            <thead><tr><th>企业</th><th>国家</th><th>应用市场</th><th>营收</th><th>员工数</th><th>近 3 月动态</th><th>机型数</th></tr></thead>
            <tbody>{result.value.items.map((row) => <tr key={row.id}>
              <th scope="row"><button data-slot="button" type="button" className="cry-ins-link-button" onClick={() => setSource(row.sourceId)}>{rowTitle(row)}</button></th>
              <td>{countryLabel(row.payload.country) || '—'}</td><td>{row.marketLabels?.join('、') || '—'}</td>
              <td><Revenue row={row} /></td><td className="cry-ins-nowrap">{formatCompanyMetric(row.payload.headcount)}</td>
              <td>{row.activity?.count}</td><td>{row.productCount}</td>
            </tr>)}</tbody>
          </table></div> : result.value.items.map((row) => <CompanyCard key={row.id} row={row} open={() => setSource(row.sourceId)} />)}
          <Pager page={result.value} setPage={setPage} />
        </>}
      </section>
      <aside className="sw-card sw-form-card sw-form-grid cry-ins-panel cry-ins-catalog-filter" aria-label="筛选对标企业">
        <h2>筛选 <small>{result.value ? result.value.total + ' 家' : ''}</small></h2>
        <FacetChips label="关系" options={relationOptions} value={filters.relation} onChange={filter('relation')} />
        <FacetChips label="区域" options={regionOptions} value={filters.region} onChange={filter('region')} />
        <FacetChips label="应用市场" options={facets?.markets ?? []} value={filters.market} onChange={filter('market')} />
        <FacetChips label="产品线" options={facets?.lines ?? []} value={filters.line} onChange={filter('line')} />
        <ViewTabs label="公司库视图" table={table} change={(value) => { setTable(value); setPage(1); }} />
        <label data-slot="label">排序<Select label="排序" value={sort} onValueChange={(value) => { setSort(value); setPage(1); }}
          options={[{ value: 'recent', label: '最近动态' }, { value: 'models', label: '机型数' }, { value: 'name', label: '名称' }]} /></label>
      </aside>
    </div>}
    {!exhibitions && detail && <Detail key={detail.id} row={detail} close={() => setSource('')}>
      <CompanyMetrics row={detail} details /><CompanyModels row={detail} /><CompanyNews row={detail} />
    </Detail>}
  </div>;
}

function TenderCard({ row, open, update }: { row: InsightsRow; open(conversion?: boolean): void; update(): void }) {
  const api = React.useContext(InsightsRuntime)?.api;
  const saved = useOptimisticAction(Boolean(row.bookmarked));
  const days = tenderDaysLeft(row.payload);
  const buyer = stringValue(row.payload.buyer) || '采购机构待核验';
  const stage = row.tenderStage ?? tenderStage(row.payload);
  const status = row.tenderStatus ?? tenderLabels[stage];
  const budget = formatBudget(row);
  const deadline = stringValue(row.payload.deadline);
  const publication = stringValue(row.payload.publishedAt);
  function bookmark() {
    if (!api) return;
    saved.change((current) => !current, async (bookmarked) => {
      const result = await request<{ status: string | null; currentStatus?: string | null }>(api, 'triage', 'post', {
        section: 'tenders', sourceId: row.sourceId, status: bookmarked ? 'watchlist' : null,
      }, undefined, true);
      return result.status === 'watchlist';
    }, update);
  }
  return <article className="sw-card cry-ins-record">
    <Initial value={buyer} />
    <div className="cry-ins-record-body">
      <header className="cry-ins-panel-heading">
        <strong>{buyer}</strong>
        <div className="cry-ins-record-badges">
          <span data-slot="badge" className="cry-ins-badge" data-tone={stage === 'active' ? 'green' : undefined}>{status}</span>
          {row.payload.region && <span data-slot="badge" className="cry-ins-badge">{regionLabels[display(row.payload.region)] ?? display(row.payload.region)}</span>}
          {row.payload.sourceName && <span className="cry-ins-record-meta">{display(row.payload.sourceName)}</span>}
        </div>
      </header>
      {publication && <time className="cry-ins-record-meta" dateTime={publication} title="北京时间">{compactDate(publication)}</time>}
      <h2><button data-slot="button" className="cry-ins-link-button" type="button" onClick={() => open()}>{rowTitle(row)}</button></h2>
      <p className="cry-ins-record-meta">
        {deadline && <span data-tone={days === null ? undefined : 'green'}>截止 {compactDate(deadline)}{days !== null && ` · 剩 ${days} 天`}</span>}
        {deadline && budget !== '—' && ' · '}
        {budget !== '—' && <>预算 <TenderBudget row={row} /></>}
      </p>
      <div className="cry-ins-record-actions cry-ins-light-actions">
        <button data-slot="button" type="button" onClick={() => open()}><ActionIcon kind="details" />详情</button>
        <button data-slot="button" type="button" aria-pressed={saved.value} onClick={bookmark}><ActionIcon kind="save" />收藏</button>
        <button data-slot="button" type="button" onClick={() => open(true)}><ActionIcon kind="convert" />转商机</button>
        <ShareButton row={row} compact />
      </div>
      <ResultState error={saved.error} />
    </div>
  </article>;
}

export function Tenders({ params }: { params: URLSearchParams }) {
  const initialStatus = params.get('status');
  const [status, setStatus] = React.useState(initialStatus && ['priority', 'active', 'closed', 'awarded', 'all'].includes(initialStatus) ? initialStatus : 'active');
  const [query, setQuery] = React.useState('');
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const [filters, setFilters] = React.useState({ region: '', industry: '', application: '', companyId: '' });
  const [relevant, setRelevant] = React.useState(params.get('relevant') !== '0');
  const [facets, setFacets] = React.useState<TenderPage['tenderFacets']>();
  const [open, setOpen] = React.useState({ sourceId: params.get('sourceId') ?? '', conversion: false });
  const result = useRead<TenderPage>('list', {
    collection: 'ins_tenders', catalog: '1', page, pageSize: 15, status, ...(query && { q: query }),
    ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)), ...(relevant && { relevant: '1' }),
  }, refresh, true);
  React.useEffect(() => { if (result.value) setFacets(result.value.tenderFacets); }, [result.value]);
  const detail = useRead<TenderPage>('list', open.sourceId ? { collection: 'ins_tenders', catalog: '1', sourceId: open.sourceId } : null, refresh, true);
  const detailRow = detail.value?.items[0];
  const filter = (name: keyof typeof filters) => (value: string) => { setFilters((current) => ({ ...current, [name]: value })); setPage(1); };
  const changeStatus = (value: string) => { setStatus(value || 'all'); setPage(1); };

  return <div className="sw-data-table cry-ins-catalog">
    <div className="sw-table-toolbar">
      <Segments label="招投标状态分栏" value={status} onChange={changeStatus}
        options={Object.entries(tenderLabels).map(([code, label]) => ({
          code, label: <>{label}{facets && <small>{facets.stages[code as keyof typeof tenderLabels]}</small>}</>,
        }))} />
      <label data-slot="label" className="cry-ins-checkbox cry-ins-relevance">
        <input className="sw-checkbox" type="checkbox" checked={relevant} onChange={(event) => { setRelevant(event.target.checked); setPage(1); }} />
        只看与{organization.shortName}相关
      </label>
      <CatalogSearch placeholder="搜索标题或采购机构" onSearch={(value) => { setQuery(value); setPage(1); }} />
    </div>
    <div className="cry-ins-catalog-columns">
      <section className="cry-ins-records" aria-label="招投标线索列表">
        <ResultState {...result} empty={result.value?.total === 0} />
        <ResultState loading={detail.loading} error={detail.error} />
        {result.value && <>
          {result.value.items.map((row) => <TenderCard key={row.id} row={row}
            open={(conversion = false) => setOpen({ sourceId: row.sourceId, conversion })}
            update={() => setRefresh((current) => current + 1)} />)}
          <Pager page={result.value} setPage={setPage} />
        </>}
      </section>
      <aside className="sw-card sw-form-card sw-form-grid cry-ins-panel cry-ins-catalog-filter" aria-label="筛选招投标线索">
        <h2>筛选 <small>{result.value ? result.value.total + ' 条' : ''}</small></h2>
        <FacetChips label="地区" options={regionOptions} value={filters.region} onChange={filter('region')} />
        <FacetChips label="状态" options={statusOptions} value={status} onChange={changeStatus} />
        <FacetChips label="行业" options={facets?.industries ?? []} value={filters.industry} onChange={filter('industry')} />
        <FacetChips label="应用" options={facets?.applications ?? []} value={filters.application} onChange={filter('application')} />
        <FacetChips label="关联公司" options={facets?.companies ?? []} value={filters.companyId} onChange={filter('companyId')} />
      </aside>
    </div>
    {detailRow && <Detail key={detailRow.id} row={detailRow} startAtAction={open.conversion}
      close={() => setOpen({ sourceId: '', conversion: false })} onChange={() => setRefresh((value) => value + 1)} />}
  </div>;
}
