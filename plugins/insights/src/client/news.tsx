import React from 'react';
import type { DigestArchive } from '../shared/digests';
import {
  categoryGroups, categoryKey, categoryName, channels, namedRefs, newsInsight, readerTabs, stringValue,
  type Channel, type FollowTarget, type ReaderTab,
} from '../shared/reader';
import { beijingTime, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { ActionIcon, BrandMark, Detail, ExternalLink, Pager, ResultState, rowTitle, ShareButton, StoryCover } from './components';
import { Segments } from './catalog-ui';

type StoryReference = { sourceId: string; title: string; source: string; publishedAt: string };
type NewsRow = InsightsRow & { related?: StoryReference[]; channel: Channel; triage: string | null; target?: FollowTarget; followed: boolean };
function NewsCard({ row, open, changed }: { row: NewsRow; open(sourceId: string): void; changed(): void }) {
  const api = React.useContext(InsightsRuntime)?.api;
  const { payload, channel, target } = row;
  const triage = useOptimisticAction(row.triage);
  const follow = useOptimisticAction(row.followed);
  const companies = namedRefs(payload.companies);
  const source = stringValue(payload.sourceName) || companies[0]?.name || '来源待核';
  const group = categoryKey(payload.category);
  const summary = stringValue(payload.summary);
  const insight = newsInsight(payload);
  const productContext = (group === 'product' || group === 'technology') && companies[0]?.id;

  function bookmark() {
    if (!api) return;
    triage.change((current) => current === 'watchlist' ? null : 'watchlist', async (status) => {
      const saved = await request<{ status: string | null; currentStatus?: string | null }>(api, 'triage', 'post', { section: 'news', sourceId: row.sourceId, status }, undefined, true);
      return saved.currentStatus ?? saved.status;
    }, changed);
  }

  function toggleFollow() {
    if (!api || !target) return;
    follow.change((current) => !current, async (following) => {
      const saved = await request<{ following: boolean }>(api, 'toggleFollow', 'post', { ...target, following }, undefined, true);
      return saved.following;
    }, changed);
  }

  return <article className="sw-card cry-ins-story">
    <header className="cry-ins-story-header">
      <BrandMark name={source} id={row.hasLogo ? row.sourceId : row.logoCompanyId} kind={row.hasLogo ? 'sourceLogo' : 'logo'} />
      <div className="cry-ins-source-name">
        <strong>{source}</strong>
        <span>{beijingTime(stringValue(payload.publishedAt)).split(' ')[0]}</span>
      </div>
      <div className="cry-ins-story-meta"><span data-slot="badge" className="cry-ins-category">{categoryName(payload.category)}</span><span>{channels[channel]}</span></div>
    </header>
    <div className="cry-ins-story-body">
      <div className="cry-ins-story-copy">
        <div>
          <h2><button data-slot="button" className="cry-ins-title-button" type="button" onClick={() => open(row.sourceId)}>{rowTitle(row)}</button></h2>
          {summary && <p className="cry-ins-story-summary">{summary}</p>}
        </div>
        <StoryCover row={row} video={channel === 'youtube'} />
      </div>
      {!!companies.length && <ul className="cry-ins-company-tags" aria-label="关联对标产品">
        {companies.map(({ id, name }, index) => <li key={id + ':' + index}>{name}</li>)}
      </ul>}
      {insight && <p className="cry-ins-story-insight"><strong>洞察</strong> {insight}</p>}
      {productContext && <a className="cry-ins-product-context" href={'/insights/products?' + new URLSearchParams({ companyId: productContext })}>
        对标产品参数 ›
      </a>}
      <div className="cry-ins-story-actions cry-ins-light-actions" aria-label="情报操作">
        <ExternalLink value={payload.url}><ActionIcon kind="open" />原文</ExternalLink>
        <button data-slot="button" type="button" aria-pressed={triage.value === 'watchlist'} onClick={bookmark}><ActionIcon kind="save" />收藏</button>
        {target && <button data-slot="button" type="button" aria-pressed={follow.value} title={target.label} onClick={toggleFollow}>
          <ActionIcon kind="follow" />{target.target_type === 'company' ? '关注公司' : '关注来源'}
        </button>}
        <ShareButton row={row} compact />
      </div>
      {!!row.related?.length && <details className="cry-ins-story-related">
        <summary>关联 {row.related.length} 篇</summary>
        <StoryLinks entries={row.related} open={open} />
      </details>}
      <ResultState error={triage.error || follow.error} />
    </div>
  </article>;
}

export function DigestPreview({ overview = false }: { overview?: boolean }) {
  const result = useRead<DigestArchive>('listDigests', { preview: '1' });
  const issue = result.value?.issues?.[0];
  if (overview && !issue?.highlights_json.length) return null;
  const heading = overview ? (issue?.edition_key.endsWith(beijingTime(new Date().toISOString()).slice(0, 10)) ? '今日要点' : '最新要点') : '情报日报';
  return <section className={`sw-card cry-ins-digest-teaser ${overview ? 'cry-ins-panel' : 'cry-ins-reader-panel'}`} aria-label={heading}>
    <div className="cry-ins-reader-heading"><h2>{heading}</h2><a href="/insights/digests">完整日报 ›</a></div>
    <ResultState {...result} />
    {!issue && result.value && <p className="sw-state sw-empty">暂无已收录日报</p>}
    {issue && <>
      <p className="cry-ins-reading-meta">{issue.period_label} · 共 {issue.item_count} 条</p>
      <ol>{issue.highlights_json.slice(0, 3).map(({ title }, index) => <li key={index}>{title}</li>)}</ol>
    </>}
  </section>;
}

function ReaderFilters({ filter, change, total }: {
  filter: { channel: Channel | ''; category: string; q: string };
  change: (values: Partial<typeof filter>) => void;
  total?: number;
}) {
  const [keyword, setKeyword] = React.useState(filter.q);
  const [composing, setComposing] = React.useState(false);
  const query = keyword.trim();
  React.useEffect(() => {
    if (composing || query === filter.q) return;
    const timer = window.setTimeout(() => change({ q: query }), 250);
    return () => window.clearTimeout(timer);
  }, [change, composing, filter.q, query]);

  return <details className="sw-card sw-form-card cry-ins-reader-panel cry-ins-reader-filters" open={typeof window === 'undefined' || window.innerWidth >= 1200}>
    <summary><h2>多维筛选</h2>{total !== undefined && <span>{total.toLocaleString('zh-CN')} 条</span>}</summary>
    <div className="sw-form-grid cry-ins-filter-content">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!composing && query !== filter.q) change({ q: query });
      }}>
        <label data-slot="label">
          <span className="cry-ins-sr-only">关键词</span>
          <input data-slot="input" type="search" value={keyword} maxLength={120} placeholder="搜索动态"
            onChange={(event) => setKeyword(event.currentTarget.value)}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={(event) => { setKeyword(event.currentTarget.value); setComposing(false); }} />
        </label>
      </form>
      <fieldset><legend>来源渠道</legend><div className="cry-ins-chips">
        {(Object.entries(channels) as [Channel, string][]).map(([key, label]) => <button data-slot="button" type="button"
          aria-pressed={filter.channel === key} key={key} onClick={() => change({ channel: filter.channel === key ? '' : key })}>{label}</button>)}
      </div></fieldset>
      {categoryGroups.map(({ label, items }) => <fieldset key={label}>
        <legend>{label}</legend><div className="cry-ins-chips">
          {Object.entries(items).map(([key, name]) => <button data-slot="button" type="button" aria-pressed={categoryKey(filter.category) === key} key={key}
            onClick={() => change({ category: categoryKey(filter.category) === key ? '' : key })}>{name}</button>)}
        </div>
      </fieldset>)}
      {(filter.channel || filter.category || keyword || filter.q) && <button data-slot="button" type="button" className="cry-ins-link-button" onClick={() => {
        setKeyword('');
        change({ channel: '', category: '', q: '' });
      }}>清除筛选</button>}
    </div>
  </details>;
}

function StoryLinks({ entries, open }: { entries: StoryReference[]; open(sourceId: string): void }) {
  return <ul className="cry-ins-story-links">{entries.map(({ sourceId, title, source, publishedAt }) => <li key={sourceId}>
    <button data-slot="button" type="button" className="cry-ins-link-button" onClick={() => open(sourceId)}>{title}</button>
    <small>{[beijingTime(publishedAt, true), source].filter(Boolean).join(' · ')}</small>
  </li>)}</ul>;
}

function EventTimeline({ entries, open }: { entries: StoryReference[]; open(id: string): void }) {
  return <section className="cry-ins-story-timeline">
    <h3>同事件脉络</h3>
    {entries.length ? <StoryLinks entries={entries} open={open} /> : <p className="cry-ins-record-meta">暂无近期关联报道</p>}
  </section>;
}

function ReadingPane({ row, timeline, open, review }: {
  row: NewsRow; timeline: StoryReference[]; open(id: string): void; review(): void;
}) {
  return <section className="sw-card cry-ins-reader-panel cry-ins-reading-pane" aria-label="资讯阅读">
    <p className="cry-ins-record-meta">{[row.payload.sourceName, beijingTime(stringValue(row.payload.publishedAt))].filter(Boolean).join(' · ')}</p>
    <h2>{rowTitle(row)}</h2>
    {row.payload.summary && <p>{stringValue(row.payload.summary)}</p>}
    {newsInsight(row.payload) && <p className="cry-ins-story-insight"><strong>洞察</strong> {newsInsight(row.payload)}</p>}
    <div className="cry-ins-record-actions">
      <ExternalLink value={row.payload.url}>原文 ↗</ExternalLink>
      <button data-slot="button" type="button" onClick={review}>研判详情</button>
      <ShareButton row={row} />
    </div>
    <EventTimeline entries={timeline} open={open} />
  </section>;
}

export function News({ params }: { params: URLSearchParams }) {
  const requestedTab = params.get('tab') ?? '';
  const [tab, setTab] = React.useState<ReaderTab>(Object.hasOwn(readerTabs, requestedTab) ? requestedTab as ReaderTab : 'all');
  const [filters, setFilters] = React.useState<{ channel: Channel | ''; category: string; q: string }>({
    channel: '', category: params.get('category') ?? '', q: params.get('q') ?? '',
  });
  const [page, setPage] = React.useState(1);
  const changeFilters = React.useCallback((values: Partial<typeof filters>) => {
    setPage(1);
    setFilters((current) => ({ ...current, ...values }));
  }, []);
  const [refresh, setRefresh] = React.useState(0);
  const [detail, setDetail] = React.useState<NewsRow>();
  const [cluster, setCluster] = React.useState(false);
  const sourceId = params.get('sourceId');
  const [readingId, setReading] = React.useState(sourceId ?? '');
  const readingPanel = React.useRef<HTMLDivElement>(null);
  const scrollReading = React.useRef(false);
  const read = useRead<{ items: NewsRow[]; timeline: StoryReference[] }>('listNews', readingId ? { storyId: readingId } : null, refresh, true);
  const reading = read.value?.items[0];
  React.useEffect(() => {
    if (scrollReading.current && reading) {
      scrollReading.current = false;
      readingPanel.current?.scrollIntoView({ block: 'start' });
    }
  }, [reading]);
  function openStory(id: string) {
    if (window.matchMedia('(width < 1200px)').matches) {
      if (id === reading?.sourceId) readingPanel.current?.scrollIntoView({ block: 'start' });
      else scrollReading.current = true;
    }
    setReading(id);
  }
  const companyId = params.get('companyId');
  const result = useRead<Page<NewsRow>>('listNews', {
    tab, page, ...(cluster && { cluster: '1' }), ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value)),
    ...(sourceId ? { sourceId } : {}), ...(companyId ? { companyId } : {}),
  }, refresh, true);
  const rows = result.value?.items;
  const changed = () => setRefresh((value) => value + 1);
  React.useEffect(() => {
    if (result.value && result.value.total <= (page - 1) * result.value.pageSize && page > 1) {
      setPage(Math.max(1, Math.ceil(result.value.total / result.value.pageSize)));
    }
  }, [rows, result.value, page]);

  return <>
    <div className="cry-ins-reader">
      <div className="sw-data-table cry-ins-reader-main">
        <div className="sw-table-toolbar cry-ins-reader-controls">
          <Segments label="资讯阅读范围" value={tab}
            options={(Object.entries(readerTabs) as [ReaderTab, string][]).map(([code, label]) => ({ code, label }))}
            onChange={(value) => { setTab(value); setPage(1); }} />
          <label data-slot="label" className="cry-ins-checkbox"><input className="sw-checkbox" type="checkbox" checked={cluster}
            onChange={(event) => { setCluster(event.target.checked); setPage(1); }} />按事件聚合</label>
          {sourceId && <a href="/insights/news">返回全部资讯</a>}
        </div>
        <div className="cry-ins-reader-feed">
          <ResultState {...result} empty={Boolean(rows && !rows.length && tab !== 'following')} />
          {tab === 'following' && rows?.length === 0 && <p className="sw-state sw-empty">暂无匹配动态。可调整筛选，或在右上角设置中修改关注偏好。</p>}
          {rows?.map((row) => <NewsCard key={row.id} row={row} open={openStory} changed={changed} />)}
          {result.value && result.value.total > result.value.pageSize && <Pager page={result.value} setPage={setPage} />}
        </div>
      </div>
      <aside className="cry-ins-reader-rail" aria-label="阅读栏、日报与筛选">
        {readingId && <div ref={readingPanel} className="cry-ins-reading-slot">
          <ResultState {...read} />
          {reading && <ReadingPane key={reading.sourceId} row={reading} timeline={read.value?.timeline ?? []}
            open={openStory} review={() => setDetail(reading)} />}
        </div>}
        <DigestPreview />
        <ReaderFilters filter={filters} total={result.value?.total} change={changeFilters} />
      </aside>
    </div>
    {detail && <Detail key={detail.id} row={rows?.find((item) => item.sourceId === detail.sourceId) ?? (reading?.sourceId === detail.sourceId ? reading : detail)} close={() => setDetail(undefined)} onChange={changed}>
      <EventTimeline entries={reading?.sourceId === detail.sourceId ? read.value?.timeline ?? [] : []}
        open={(id) => { setDetail(undefined); openStory(id); }} />
    </Detail>}
  </>;
}
