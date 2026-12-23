import {
  Button, CollectionView, StatusPill,
  type CollectionFilterDef, type CollectionFilterOption, type CollectionFilterValues, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import React from 'react';
import type { DigestArchive } from '../shared/digests';
import {
  categoryGroups, categoryKey, categoryName, channels, externalLink, namedRefs, newsInsight, normalized,
  readerTabs, stringValue, type Channel, type FollowTarget, type ReaderTab,
} from '../shared/reader';
import { beijingTime, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { ActionIcon, ActionLink, BrandMark, ChannelIcon, Detail, detailNavigation, ExternalLink, ResultState, rowTitle, ShareButton, StoryCover } from './components';

const NEWS_PAGE_SIZE = 15;
const MAX_SEARCH_LENGTH = 120;
const SUMMARY_PREVIEW_LENGTH = 160;

const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === 'string' ? err.trim() : err);
const channelFilterOptions: CollectionFilterOption[] = (Object.entries(channels) as [Channel, string][])
  .map(([value, label]) => ({ value, label }));
const baseCategoryOptions: CollectionFilterOption[] = categoryGroups.flatMap(({ items }) =>
  Object.entries(items).map(([value, label]) => ({ value, label })));

const quickCategoryFilters: readonly { value: string; label: string }[] = [
  { value: 'product', label: '新品' },
  { value: 'technology', label: '技术' },
  { value: 'earnings', label: '财报' },
];
const quickChannelFilters: readonly { value: Channel; label: string }[] = [
  { value: 'wechat', label: channels.wechat },
  { value: 'linkedin', label: channels.linkedin },
  { value: 'official', label: channels.official },
];

export function splitSearchTerms(input: string): string[] {
  const clipped = input.trim().slice(0, MAX_SEARCH_LENGTH);
  return clipped ? [...new Set(clipped.split(/\s+/).filter(Boolean))] : [];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function highlightText(text: string, terms: readonly string[]): React.ReactNode {
  if (!text || !terms.length) return text;
  const pattern = [...terms].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
  if (!pattern) return text;
  const parts = text.split(new RegExp(`(${pattern})`, 'gi'));
  if (parts.length === 1) return text;
  return parts.map((part, index) => (
    index % 2 === 1 ? <mark key={index} className="cry-ins-highlight">{part}</mark> : part
  ));
}

function compactCompareText(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function prepareSummary(rawSummary: string, title: string): { text: string; truncated: boolean; preview: string } {
  let cleaned = rawSummary.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!cleaned) return { text: '', truncated: false, preview: '' };
  const normTitle = compactCompareText(title);
  const normSummary = compactCompareText(cleaned);
  if (!normSummary) return { text: '', truncated: false, preview: '' };
  if (normTitle && (normSummary === normTitle || normTitle.includes(normSummary))) {
    return { text: '', truncated: false, preview: '' };
  }
  const trimmedTitle = title.trim();
  if (trimmedTitle && cleaned.startsWith(trimmedTitle)) {
    const remainder = cleaned.slice(trimmedTitle.length).replace(/^[\s:：\-—–·.,，。]+/, '').trim();
    if (!remainder || compactCompareText(remainder) === normTitle) {
      return { text: '', truncated: false, preview: '' };
    }
    cleaned = remainder;
  }
  const chars = Array.from(cleaned);
  if (chars.length <= SUMMARY_PREVIEW_LENGTH) {
    return { text: cleaned, truncated: false, preview: cleaned };
  }
  return {
    text: cleaned,
    truncated: true,
    preview: chars.slice(0, SUMMARY_PREVIEW_LENGTH).join('').trimEnd() + '…',
  };
}

export function resolveStoryIdentity(row: InsightsRow): {
  name: string;
  logoId: string;
  logoKind: 'sourceLogo' | 'logo';
} {
  const companies = namedRefs(row.payload.companies);
  const sourceName = stringValue(row.payload.sourceName).trim();
  if (sourceName) {
    const normSource = normalized(sourceName);
    const matchedCompany = companies.find((company) => normalized(company.name) === normSource);
    if (matchedCompany) {
      if (row.hasLogo) return { name: sourceName, logoId: row.sourceId, logoKind: 'sourceLogo' };
      if (row.logoCompanyId && row.logoCompanyId === matchedCompany.id) {
        return { name: sourceName, logoId: row.logoCompanyId, logoKind: 'logo' };
      }
      return { name: sourceName, logoId: '', logoKind: 'sourceLogo' };
    }
    return {
      name: sourceName,
      logoId: row.hasLogo ? row.sourceId : '',
      logoKind: 'sourceLogo',
    };
  }
  const primaryCompany = companies[0];
  if (primaryCompany) {
    return {
      name: primaryCompany.name,
      logoId: row.logoCompanyId && row.logoCompanyId === primaryCompany.id ? row.logoCompanyId : '',
      logoKind: 'logo',
    };
  }
  return { name: '来源待核', logoId: '', logoKind: 'sourceLogo' };
}

type NewsUrlState = {
  tab: ReaderTab;
  channel: Channel | '';
  category: string;
  cluster: boolean;
  searchInput: string;
  query: string;
  page: number;
  companyId: string;
  sourceId: string;
};

function parseNewsUrlState(params: URLSearchParams): NewsUrlState {
  const rawTab = params.get('tab') ?? '';
  const tab: ReaderTab = Object.hasOwn(readerTabs, rawTab) ? (rawTab as ReaderTab) : 'all';
  const rawChannel = params.get('channel') ?? '';
  const channel: Channel | '' = Object.hasOwn(channels, rawChannel) ? (rawChannel as Channel) : '';
  const category = params.get('category') ?? '';
  const rawCluster = params.get('cluster') ?? '';
  const cluster = rawCluster === '1' || rawCluster === 'true';
  const searchInput = (params.get('q') ?? '').slice(0, MAX_SEARCH_LENGTH);
  const rawPage = Number(params.get('page'));
  const page = Number.isInteger(rawPage) && rawPage > 1 ? rawPage : 1;
  return {
    tab,
    channel,
    category,
    cluster,
    searchInput,
    query: searchInput.trim(),
    page,
    companyId: params.get('companyId') ?? '',
    sourceId: params.get('sourceId') ?? '',
  };
}

function buildNewsSearch(state: Omit<NewsUrlState, 'searchInput'>): string {
  const next = new URLSearchParams();
  if (state.tab !== 'all') next.set('tab', state.tab);
  if (state.channel) next.set('channel', state.channel);
  if (state.category) next.set('category', state.category);
  if (state.cluster) next.set('cluster', '1');
  if (state.query) next.set('q', state.query.slice(0, MAX_SEARCH_LENGTH));
  if (state.page > 1) next.set('page', String(state.page));
  if (state.companyId) next.set('companyId', state.companyId);
  if (state.sourceId) next.set('sourceId', state.sourceId);
  return next.toString();
}

type StoryReference = { sourceId: string; title: string; source: string; publishedAt: string };
type NewsRow = InsightsRow & { related?: StoryReference[]; channel: Channel; triage: string | null; target?: FollowTarget; followed: boolean };

function NewsCard({ row, terms, read, open, changed }: {
  row: NewsRow;
  terms: readonly string[];
  read: boolean;
  open(sourceId: string): void;
  changed(): void;
}) {
  const api = React.useContext(InsightsRuntime)?.api;
  const { payload, channel, target } = row;
  const triage = useOptimisticAction(row.triage);
  const follow = useOptimisticAction(row.followed);
  const [summaryExpanded, setSummaryExpanded] = React.useState(false);
  const [relatedExpanded, setRelatedExpanded] = React.useState(false);
  const companies = namedRefs(payload.companies);
  const identity = resolveStoryIdentity(row);
  const title = rowTitle(row);
  const group = categoryKey(payload.category);
  const summary = prepareSummary(stringValue(payload.summary), title);
  const insight = newsInsight(payload);
  const productContext = (group === 'product' || group === 'technology') && companies[0]?.id;
  const hasOriginalLink = Boolean(externalLink(payload.url));
  const publishedDate = beijingTime(stringValue(payload.publishedAt)).split(' ')[0];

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

  return <article className="cry-ins-story" data-read={read ? 'true' : undefined}>
    <header className="cry-ins-story-header">
      <BrandMark name={identity.name} id={identity.logoId} kind={identity.logoKind} />
      <div className="cry-ins-source-name">
        <strong>{identity.name}</strong>
        {publishedDate && <span>{publishedDate}</span>}
      </div>
      <div className="cry-ins-story-meta">
        <StatusPill tone="info">{categoryName(payload.category)}</StatusPill>
        <span className="cry-ins-channel-badge" data-channel={channel}>
          <ChannelIcon channel={channel} />
          <span>{channels[channel]}</span>
        </span>
      </div>
    </header>
    <div className="cry-ins-story-body">
      <div className="cry-ins-story-copy">
        <div>
          <h2><Button variant="ghost" className="cry-ins-title-button" onClick={() => open(row.sourceId)}>{highlightText(title, terms)}</Button></h2>
          {summary.text && <p className="cry-ins-story-summary" data-expanded={summaryExpanded ? 'true' : undefined}>
            {highlightText(summaryExpanded || !summary.truncated ? summary.text : summary.preview, terms)}
            {summary.truncated && <button type="button" className="cry-ins-summary-toggle" aria-expanded={summaryExpanded}
              onClick={() => setSummaryExpanded((value) => !value)}>
              {summaryExpanded ? '收起' : '展开'}
            </button>}
          </p>}
        </div>
        <StoryCover row={row} video={channel === 'youtube'} />
      </div>
      {!!companies.length && <ul className="cry-ins-company-tags" aria-label="关联对标产品">
        {companies.map(({ id, name }, index) => <li key={id + ':' + index}><StatusPill tone="quiet">{name}</StatusPill></li>)}
      </ul>}
      {insight && <p className="cry-ins-story-insight"><strong>洞察</strong> {highlightText(insight, terms)}</p>}
      {productContext && <a className="cry-ins-product-context" href={'/insights/products?' + new URLSearchParams({ companyId: productContext })}>
        对标产品参数 ›
      </a>}
      <div className="cry-ins-story-actions cry-ins-light-actions" aria-label="情报操作">
        {hasOriginalLink
          ? <ExternalLink value={payload.url}><ActionIcon kind="open" />原文</ExternalLink>
          : <Button size="sm" variant="outline" onClick={() => open(row.sourceId)}><ActionIcon kind="details" />详情</Button>}
        <Button size="sm" variant="outline" aria-pressed={triage.value === 'watchlist'} onClick={bookmark}><ActionIcon kind="save" />收藏</Button>
        {target && <Button size="sm" variant="outline" aria-pressed={follow.value} title={target.label} onClick={toggleFollow}>
          <ActionIcon kind="follow" />{target.target_type === 'company' ? '关注公司' : '关注来源'}
        </Button>}
        <ShareButton row={row} compact />
      </div>
      {!!row.related?.length && <div className="cry-ins-story-related">
        <button type="button" className="cry-ins-related-toggle" aria-expanded={relatedExpanded}
          onClick={() => setRelatedExpanded((value) => !value)}>
          <span>另 {row.related.length} 条相关</span>
          <ActionIcon kind={relatedExpanded ? 'collapse' : 'expand'} />
        </button>
        {relatedExpanded && <StoryLinks entries={row.related} open={open} />}
      </div>}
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
  const initial = React.useMemo(() => parseNewsUrlState(params), []);
  const [tab, setTab] = React.useState<ReaderTab>(initial.tab);
  const [filters, setFilters] = React.useState<{ channel: Channel | ''; category: string; cluster: boolean }>({
    channel: initial.channel,
    category: initial.category,
    cluster: initial.cluster,
  });
  const [searchInput, setSearchInput] = React.useState(initial.searchInput);
  const [query, setQuery] = React.useState(initial.query);
  const [composing, setComposing] = React.useState(false);
  const [page, setPage] = React.useState(initial.page);
  const [companyId, setCompanyId] = React.useState(initial.companyId);
  const [refresh, setRefresh] = React.useState(0);
  const sourceId = initial.sourceId;
  const [activeStoryId, setActiveStoryId] = React.useState(sourceId);
  const [readIds, setReadIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const syncedSearchRef = React.useRef<string>(buildNewsSearch({
    tab: initial.tab,
    channel: initial.channel,
    category: initial.category,
    cluster: initial.cluster,
    query: initial.query,
    page: initial.page,
    companyId: initial.companyId,
    sourceId: initial.sourceId,
  }));
  const prevQueryRef = React.useRef(initial.query);

  React.useEffect(() => {
    if (composing) return;
    const trimmed = searchInput.trim().slice(0, MAX_SEARCH_LENGTH);
    if (trimmed === query) return;
    if (!trimmed) {
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => setQuery(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, query, composing]);

  React.useEffect(() => {
    const nextSearch = buildNewsSearch({
      tab,
      channel: filters.channel,
      category: filters.category,
      cluster: filters.cluster,
      query,
      page,
      companyId,
      sourceId,
    });
    const onlyQueryChanged = prevQueryRef.current !== query;
    prevQueryRef.current = query;
    if (nextSearch === syncedSearchRef.current) return;
    syncedSearchRef.current = nextSearch;
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const nextUrl = window.location.pathname + (nextSearch ? '?' + nextSearch : '') + window.location.hash;
    if (onlyQueryChanged || !window.history.pushState) {
      window.history.replaceState(null, '', nextUrl);
    } else {
      window.history.pushState(null, '', nextUrl);
    }
  }, [tab, filters.channel, filters.category, filters.cluster, query, page, companyId, sourceId]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const restored = parseNewsUrlState(new URLSearchParams(window.location.search));
      syncedSearchRef.current = buildNewsSearch(restored);
      prevQueryRef.current = restored.query;
      setTab(restored.tab);
      setFilters({ channel: restored.channel, category: restored.category, cluster: restored.cluster });
      setSearchInput(restored.searchInput);
      setQuery(restored.query);
      setPage(restored.page);
      setCompanyId(restored.companyId);
      setActiveStoryId(restored.sourceId);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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

  React.useEffect(() => {
    const openedId = detailRow?.sourceId;
    if (!openedId) return;
    setReadIds((current) => (current.has(openedId) ? current : new Set(current).add(openedId)));
  }, [detailRow?.sourceId]);

  const hasError = hasCollectionError(result.error);
  const terms = React.useMemo(() => splitSearchTerms(query), [query]);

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

  function toggleQuickCategory(value: string) {
    handleFilterValuesChange({
      ...filterValues,
      category: filters.category === value ? [] : [value],
    });
  }

  function toggleQuickChannel(value: Channel) {
    handleFilterValuesChange({
      ...filterValues,
      channel: filters.channel === value ? [] : [value],
    });
  }

  function handleClearAllFilters() {
    setFilters({ channel: '', category: '', cluster: false });
    setSearchInput('');
    setQuery('');
    setCompanyId('');
    setPage(1);
  }

  const companyLabel = React.useMemo(() => {
    if (!companyId) return '';
    for (const row of rows ?? []) {
      const match = namedRefs(row.payload.companies).find((entry) => entry.id === companyId);
      if (match?.name) return match.name;
    }
    return companyId;
  }, [companyId, rows]);

  const contextKey = `${companyId}:${sourceId}`;

  const quickBar = <div className="cry-ins-quick-filters" role="group" aria-label="快捷筛选">
    <div className="cry-ins-quick-group" role="group" aria-label="常用类别">
      {quickCategoryFilters.map(({ value, label }) => (
        <button key={value} type="button" className="cry-ins-quick-chip"
          aria-pressed={filters.category === value}
          onClick={() => toggleQuickCategory(value)}>
          {label}
        </button>
      ))}
    </div>
    <span className="cry-ins-quick-divider" aria-hidden="true" />
    <div className="cry-ins-quick-group" role="group" aria-label="常用渠道">
      {quickChannelFilters.map(({ value, label }) => (
        <button key={value} type="button" className="cry-ins-quick-chip"
          aria-pressed={filters.channel === value}
          onClick={() => toggleQuickChannel(value)}>
          <ChannelIcon channel={value} />
          <span>{label}</span>
        </button>
      ))}
    </div>
    {companyId && <span className="cry-ins-scope-chip">
      <span>公司：{companyLabel}</span>
      <button type="button" aria-label="清除公司范围" onClick={() => { setCompanyId(''); setPage(1); }}>
        <ActionIcon kind="close" />
      </button>
    </span>}
  </div>;

  return <div
    className="cry-ins-catalog"
    onCompositionStart={(event) => {
      if ((event.target as HTMLElement | null)?.getAttribute('type') === 'search') setComposing(true);
    }}
    onCompositionEnd={(event) => {
      const target = event.target as HTMLInputElement | null;
      if (target?.getAttribute('type') === 'search') {
        setComposing(false);
        setSearchInput(target.value.slice(0, MAX_SEARCH_LENGTH));
      }
    }}
  >
    {activeStoryId && !detailRow && <ResultState {...read} empty={read.value?.items.length === 0} />}
    <CollectionView<NewsRow>
      label="行业动态"
      manual
      items={rows ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => row.sourceId}
      views={views}
      defaultViewId={initial.tab}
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
        setSearchInput(next.slice(0, MAX_SEARCH_LENGTH));
        if (!composing) setPage(1);
      }}
      filters={filterDefs}
      filterValues={filterValues}
      onFilterValuesChange={handleFilterValuesChange}
      contextKey={contextKey}
      contextBar={quickBar}
      onClearAllFilters={handleClearAllFilters}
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
          {items.map((row) => (
            <NewsCard
              key={row.id}
              row={row}
              terms={terms}
              read={readIds.has(row.sourceId)}
              open={setActiveStoryId}
              changed={changed}
            />
          ))}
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
