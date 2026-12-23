import {
  Button, CollectionView, Popover, PopoverContent, PopoverTrigger, StatusPill,
  type CollectionFilterDef, type CollectionFilterOption, type CollectionFilterValues, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import type { DigestArchive } from '../shared/digests';
import {
  categoryGroups, categoryKey, categoryName, channels, namedRefs, newsInsight, readerTabs, stringValue,
  type Channel, type FollowTarget, type ReaderTab,
} from '../shared/reader';
import { beijingTime, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { ActionIcon, ActionLink, BrandMark, Detail, detailNavigation, ExternalLink, ResultState, rowTitle, ShareButton, StoryCover } from './components';

const NEWS_PAGE_SIZE = 15;
const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === 'string' ? err.trim() : err);
const channelFilterOptions: CollectionFilterOption[] = (Object.entries(channels) as [Channel, string][])
  .map(([value, label]) => ({ value, label }));
const baseCategoryOptions: CollectionFilterOption[] = categoryGroups.flatMap(({ items }) =>
  Object.entries(items).map(([value, label]) => ({ value, label })));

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
      const saved = await request<{ status: string | null; currentStatus?: string | null }>(api, 'triage', 'post', { section: 'news', sourceId: row.sourceId, status });
      return saved.currentStatus ?? saved.status;
    }, changed);
  }

  function toggleFollow() {
    if (!api || !target) return;
    follow.change((current) => !current, async (following) => {
      const saved = await request<{ following: boolean }>(api, 'toggleFollow', 'post', { ...target, following });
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
      <div className="cry-ins-story-meta"><StatusPill tone="info">{categoryName(payload.category)}</StatusPill><span>{channels[channel]}</span></div>
    </header>
    <div className="cry-ins-story-body">
      <div className="cry-ins-story-copy">
        <div>
          <h2><Button variant="ghost" className="cry-ins-title-button" onClick={() => open(row.sourceId)}>{rowTitle(row)}</Button></h2>
          {summary && <p className="cry-ins-story-summary">{summary}</p>}
        </div>
        <StoryCover row={row} video={channel === 'youtube'} />
      </div>
      {!!companies.length && <ul className="cry-ins-company-tags" aria-label="关联对标产品">
        {companies.map(({ id, name }, index) => <li key={id + ':' + index}><StatusPill tone="quiet">{name}</StatusPill></li>)}
      </ul>}
      {insight && <p className="cry-ins-story-insight"><strong>洞察</strong> {insight}</p>}
      {productContext && <a className="cry-ins-product-context" href={'/insights/products?' + new URLSearchParams({ companyId: productContext })}>
        对标产品参数 ›
      </a>}
      <div className="cry-ins-story-actions cry-ins-light-actions" aria-label="情报操作">
        <ExternalLink value={payload.url}><ActionIcon kind="open" />原文</ExternalLink>
        <Button size="sm" variant="outline" aria-pressed={triage.value === 'watchlist'} onClick={bookmark}><ActionIcon kind="save" />收藏</Button>
        {target && <Button size="sm" variant="outline" aria-pressed={follow.value} title={target.label} onClick={toggleFollow}>
          <ActionIcon kind="follow" />{target.target_type === 'company' ? '关注公司' : '关注来源'}
        </Button>}
        <ShareButton row={row} compact />
      </div>
      {!!row.related?.length && <Popover>
        <PopoverTrigger asChild><Button variant="ghost">关联 {row.related.length} 篇</Button></PopoverTrigger>
        <PopoverContent aria-label="关联报道" align="start">
          <StoryLinks entries={row.related} open={open} />
        </PopoverContent>
      </Popover>}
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
    <div className="cry-ins-reader-heading"><h2>{heading}</h2><ActionLink href="/insights/digests">完整日报 ›</ActionLink></div>
    <ResultState {...result} empty={!issue && Boolean(result.value)} emptyTitle="暂无已收录日报" />
    {issue && <>
      <p className="cry-ins-reading-meta">{issue.period_label} · 共 {issue.item_count} 条</p>
      <ol>{issue.highlights_json.slice(0, 3).map(({ title }, index) => <li key={index}>{title}</li>)}</ol>
    </>}
  </section>;
}

function StoryLinks({ entries, open }: { entries: StoryReference[]; open(sourceId: string): void }) {
  return <ul className="cry-ins-story-links">{entries.map(({ sourceId, title, source, publishedAt }) => <li key={sourceId}>
    <Button variant="ghost" className="cry-ins-link-button" onClick={() => open(sourceId)}>{title}</Button>
    <small>{[beijingTime(publishedAt, true), source].filter(Boolean).join(' · ')}</small>
  </li>)}</ul>;
}

function EventTimeline({ entries, open }: { entries: StoryReference[]; open(id: string): void }) {
  return <section className="cry-ins-story-timeline">
    <h3>同事件脉络</h3>
    {entries.length ? <StoryLinks entries={entries} open={open} /> : <p className="cry-ins-record-meta">暂无近期关联报道</p>}
  </section>;
}

export function News({ params }: { params: URLSearchParams }) {
  const requestedTab = params.get('tab') ?? '';
  const defaultTab: ReaderTab = Object.hasOwn(readerTabs, requestedTab) ? requestedTab as ReaderTab : 'all';
  const [tab, setTab] = React.useState<ReaderTab>(defaultTab);
  const [filters, setFilters] = React.useState<{ channel: Channel | ''; category: string; cluster: boolean }>({
    channel: '',
    category: params.get('category') ?? '',
    cluster: false,
  });
  const [searchInput, setSearchInput] = React.useState(params.get('q') ?? '');
  const [query, setQuery] = React.useState((params.get('q') ?? '').trim());
  const [page, setPage] = React.useState(1);
  const [refresh, setRefresh] = React.useState(0);
  const sourceId = params.get('sourceId');
  const [activeStoryId, setActiveStoryId] = React.useState(sourceId ?? '');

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

  const companyId = params.get('companyId');
  const result = useRead<Page<NewsRow>>('listNews', {
    tab, page,
    ...(filters.cluster && { cluster: '1' }),
    ...(filters.channel && { channel: filters.channel }),
    ...(filters.category && { category: filters.category }),
    ...(query && { q: query }),
    ...(sourceId ? { sourceId } : {}),
    ...(companyId ? { companyId } : {}),
  }, refresh, true);

  const read = useRead<{ items: NewsRow[]; timeline: StoryReference[] }>(
    'listNews',
    activeStoryId ? { storyId: activeStoryId } : null,
    refresh,
    true,
  );

  const rows = result.value?.items;
  const changed = () => setRefresh((value) => value + 1);

  React.useEffect(() => {
    if (result.value && result.value.total <= (page - 1) * result.value.pageSize && page > 1) {
      setPage(Math.max(1, Math.ceil(result.value.total / result.value.pageSize)));
    }
  }, [rows, result.value, page]);

  const detailRow = activeStoryId
    ? (rows?.find((item) => item.sourceId === activeStoryId) ?? read.value?.items[0])
    : undefined;
  const hasError = hasCollectionError(result.error);

  const views: CollectionViewPreset<NewsRow>[] = (Object.entries(readerTabs) as [ReaderTab, string][])
    .map(([id, label]) => ({ id, label }));

  const categoryOptions: CollectionFilterOption[] = filters.category
    && !baseCategoryOptions.some(option => option.value === filters.category)
    ? [...baseCategoryOptions, { value: filters.category, label: categoryName(filters.category) }]
    : baseCategoryOptions;

  const filterDefs: CollectionFilterDef<NewsRow>[] = [
    {
      key: 'channel',
      label: '来源渠道',
      pinned: true,
      options: channelFilterOptions,
    },
    {
      key: 'category',
      label: '资讯类别',
      pinned: true,
      searchable: true,
      options: categoryOptions,
    },
    {
      key: 'cluster',
      label: '按事件聚合',
      type: 'boolean',
      pinned: true,
      options: [{ value: 'true', label: '是' }],
    },
  ];

  const filterValues: Record<string, readonly string[]> = {};
  if (filters.channel) filterValues.channel = [filters.channel];
  if (filters.category) filterValues.category = [filters.category];
  if (filters.cluster) filterValues.cluster = ['true'];

  function handleFilterValuesChange(next: CollectionFilterValues) {
    const nextChannels = next.channel ?? [];
    const nextChannel = (nextChannels.find(value => value !== filters.channel) ?? nextChannels.at(-1) ?? '') as Channel | '';
    const nextCategories = next.category ?? [];
    const nextCategory = nextCategories.find(value => value !== filters.category) ?? nextCategories.at(-1) ?? '';
    const nextCluster = (next.cluster ?? []).includes('true');
    setFilters({ channel: nextChannel, category: nextCategory, cluster: nextCluster });
    setPage(1);
  }

  return <div className="cry-ins-catalog">
    {activeStoryId && !detailRow && <ResultState {...read} empty={read.value?.items.length === 0} />}
    <CollectionView<NewsRow>
      label="行业动态"
      manual
      items={rows ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => row.sourceId}
      views={views}
      defaultViewId={defaultTab}
      savedViews={[]}
      onViewChange={(view) => {
        const scope = view.value.scope;
        if (scope && Object.hasOwn(readerTabs, scope)) {
          setTab(scope as ReaderTab);
          setPage(1);
        }
      }}
      searchable
      searchPlaceholder="搜索动态"
      search={searchInput}
      onSearchChange={(next) => {
        setSearchInput(next);
        setPage(1);
      }}
      filters={filterDefs}
      filterValues={filterValues}
      onFilterValuesChange={handleFilterValuesChange}
      modes={['cards']}
      pageSize={NEWS_PAGE_SIZE}
      offset={(page - 1) * NEWS_PAGE_SIZE}
      onPageChange={(nextOffset) => setPage(Math.floor(nextOffset / NEWS_PAGE_SIZE) + 1)}
      activeId={activeStoryId || null}
      onActiveIdChange={(id) => setActiveStoryId(id ?? '')}
      loading={result.loading}
      loadingMessage="正在加载行业动态…"
      error={hasError ? result.error : undefined}
      onRetry={changed}
      emptyTitle="暂无匹配记录"
      emptyDescription={tab === 'following' ? '可调整筛选，或在右上角设置中修改关注偏好。' : undefined}
      actions={<Button size="sm" variant="outline" onClick={changed} disabled={result.loading}>刷新</Button>}
      renderers={{
        cards: (items) => <div className="cry-ins-reader-feed">
          {items.map((row) => <NewsCard key={row.id} row={row} open={setActiveStoryId} changed={changed} />)}
        </div>,
      }}
    />
    {detailRow && <Detail row={detailRow} close={() => setActiveStoryId('')} onChange={changed}
      {...detailNavigation(rows, (item) => item.sourceId === detailRow.sourceId, (item) => setActiveStoryId(item.sourceId))}>
      <EventTimeline entries={read.value?.items[0]?.sourceId === detailRow.sourceId ? read.value?.timeline ?? [] : []}
        open={setActiveStoryId} />
    </Detail>}
  </div>;
}
