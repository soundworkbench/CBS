import {
  Button, CollectionView, searchTerms, StatusPill,
  type CollectionFilterDef, type CollectionFilterOption, type CollectionFilterValues, type CollectionViewPreset,
} from '@soundworkbench/workbench-kit';
import { FileText, Globe, Newspaper, ShieldCheck, X } from 'lucide-react';
import React from 'react';
import type { DigestArchive } from '../shared/digests';
import {
  categoryGroups, categoryKey, categoryName, channels, externalLink, namedRefs, newsInsight, normalized, readerTabs, stringValue,
  type Channel, type FollowTarget, type ReaderTab,
} from '../shared/reader';
import { beijingTime, InsightsRuntime, request, useOptimisticAction, useRead, type InsightsRow, type Page } from './api';
import { ActionIcon, ActionLink, BrandMark, Detail, detailNavigation, ExternalLink, ResultState, rowTitle, ShareButton, StoryCover } from './components';

const NEWS_PAGE_SIZE = 15;
const MAX_SEARCH_LENGTH = 120;
const SUMMARY_COLLAPSE_LENGTH = 160;
const SUMMARY_MAX_LENGTH = 480;

const hasCollectionError = (err: unknown): boolean => Boolean(typeof err === 'string' ? err.trim() : err);
const channelFilterOptions: CollectionFilterOption[] = (Object.entries(channels) as [Channel, string][])
  .map(([value, label]) => ({ value, label }));
const baseCategoryOptions: CollectionFilterOption[] = categoryGroups.flatMap(({ items }) =>
  Object.entries(items).map(([value, label]) => ({ value, label })));

export interface QuickFilterItem {
  field: 'category' | 'channel';
  value: string;
  label: string;
}

export const NEWS_QUICK_FILTERS: readonly QuickFilterItem[] = [
  { field: 'category', value: 'product', label: '新品' },
  { field: 'category', value: 'technology', label: '技术' },
  { field: 'category', value: 'earnings', label: '财报' },
  { field: 'channel', value: 'wechat', label: '公众号' },
  { field: 'channel', value: 'linkedin', label: '领英' },
  { field: 'channel', value: 'official', label: '官网' },
];

type StoryReference = { sourceId: string; title: string; source: string; publishedAt: string };
type NewsRow = InsightsRow & { related?: StoryReference[]; channel: Channel; triage: string | null; target?: FollowTarget; followed: boolean };

interface NewsUrlState {
  tab: ReaderTab;
  channel: Channel | '';
  category: string;
  cluster: boolean;
  q: string;
  page: number;
  companyId: string;
  sourceId: string;
}

function parseNewsParams(params: URLSearchParams): NewsUrlState {
  const rawTab = params.get('tab') ?? '';
  const tab: ReaderTab = Object.hasOwn(readerTabs, rawTab) ? (rawTab as ReaderTab) : 'all';
  const rawChannel = params.get('channel') ?? '';
  const channel: Channel | '' = Object.hasOwn(channels, rawChannel) ? (rawChannel as Channel) : '';
  const category = (params.get('category') ?? '').trim();
  const cluster = params.get('cluster') === '1';
  const q = (params.get('q') ?? '').trim().slice(0, MAX_SEARCH_LENGTH);
  const rawPage = Number.parseInt(params.get('page') ?? '', 10);
  const page = Number.isFinite(rawPage) && rawPage > 1 ? rawPage : 1;
  const companyId = (params.get('companyId') ?? '').trim();
  const sourceId = (params.get('sourceId') ?? '').trim();
  return { tab, channel, category, cluster, q, page, companyId, sourceId };
}

function serializeNewsParams(state: NewsUrlState): string {
  const next = new URLSearchParams();
  if (state.tab !== 'all') next.set('tab', state.tab);
  if (state.channel) next.set('channel', state.channel);
  if (state.category) next.set('category', state.category);
  if (state.cluster) next.set('cluster', '1');
  if (state.q) next.set('q', state.q);
  if (state.page > 1) next.set('page', String(state.page));
  if (state.companyId) next.set('companyId', state.companyId);
  if (state.sourceId) next.set('sourceId', state.sourceId);
  return next.toString();
}

export function resolveNewsIdentity(row: Pick<NewsRow, 'sourceId' | 'hasLogo' | 'logoCompanyId' | 'payload'>): {
  name: string;
  brandId: string;
  brandKind: 'sourceLogo' | 'logo';
} {
  const companies = namedRefs(row.payload.companies);
  const sourceName = stringValue(row.payload.sourceName).trim();
  if (sourceName) {
    if (row.hasLogo) {
      return { name: sourceName, brandId: row.sourceId, brandKind: 'sourceLogo' };
    }
    const matchedCompany = row.logoCompanyId
      ? companies.find((company) => company.id === row.logoCompanyId && normalized(company.name) === normalized(sourceName))
      : undefined;
    if (matchedCompany) {
      return { name: matchedCompany.name, brandId: matchedCompany.id, brandKind: 'logo' };
    }
    return { name: sourceName, brandId: '', brandKind: 'sourceLogo' };
  }
  const primary = companies[0];
  if (primary) {
    const matchedLogo = Boolean(row.logoCompanyId && primary.id && primary.id === row.logoCompanyId);
    return { name: primary.name, brandId: matchedLogo ? primary.id : '', brandKind: 'logo' };
  }
  return { name: '来源待核', brandId: '', brandKind: 'sourceLogo' };
}

function normalizeForComparison(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

function bigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.slice(i, i + 2);
    counts.set(gram, (counts.get(gram) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    const remaining = counts.get(gram) ?? 0;
    if (remaining > 0) {
      overlap += 1;
      counts.set(gram, remaining - 1);
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1));
}

export function cleanNewsSummary(rawSummary: string, title: string): string {
  if (!rawSummary) return '';
  let text = rawSummary
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/(^|\n)\s*#{1,6}\s+/g, '$1')
    .replace(/(^|\n)\s*>\s?/g, '$1')
    .replace(/(^|\n)\s*(?:[-*+]|\d+\.)\s+/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  const normSummary = normalizeForComparison(text);
  const normTitle = normalizeForComparison(title);
  if (!normSummary) return '';
  if (normTitle) {
    if (normSummary === normTitle || normTitle.includes(normSummary)) return '';
    if (normSummary.startsWith(normTitle) && normSummary.length - normTitle.length < 8) return '';
    if (bigramSimilarity(normTitle, normSummary) >= 0.8) return '';
  }
  if (text.length > SUMMARY_MAX_LENGTH) {
    text = text.slice(0, SUMMARY_MAX_LENGTH).trimEnd() + '…';
  }
  return text;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function HighlightText({ text, query }: { text: string; query: string }) {
  if (!query.trim() || !text) return <>{text}</>;
  const terms = [...new Set(searchTerms(query, 'allWords').filter(Boolean))].sort((a, b) => b.length - a.length);
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const parts = text.split(pattern);
  if (parts.length <= 1) return <>{text}</>;
  return <>{parts.map((part, index) => (
    index % 2 === 1
      ? <mark key={index} className="cry-ins-highlight">{part}</mark>
      : <React.Fragment key={index}>{part}</React.Fragment>
  ))}</>;
}

export function ChannelIcon({ channel }: { channel: Channel }) {
  switch (channel) {
    case 'official':
      return <Globe aria-hidden="true" className="cry-ins-channel-icon" size={14} />;
    case 'media':
      return <Newspaper aria-hidden="true" className="cry-ins-channel-icon" size={14} />;
    case 'standard':
      return <ShieldCheck aria-hidden="true" className="cry-ins-channel-icon" size={14} />;
    case 'earnings':
      return <FileText aria-hidden="true" className="cry-ins-channel-icon" size={14} />;
    case 'wechat':
      return <svg aria-hidden="true" className="cry-ins-channel-icon" width="14" height="14" viewBox="0 0 16 16" fill="none">
        <path d="M6.4 2.5C3.5 2.5 1.2 4.4 1.2 6.8c0 1.4.8 2.6 2 3.4l-.5 1.7 1.9-.9c.6.2 1.2.3 1.8.3.2 0 .4 0 .6-.03A4.1 4.1 0 0 1 6.7 9.7c0-2.1 2-3.8 4.5-3.8.2 0 .5 0 .7.04C11.4 3.9 9.1 2.5 6.4 2.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
        <path d="M11.2 6.8c-2 0-3.6 1.3-3.6 3s1.6 3 3.6 3c.5 0 .9-.08 1.3-.22l1.4.7-.35-1.25c.78-.58 1.25-1.36 1.25-2.23 0-1.7-1.6-3-3.6-3Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>;
    case 'linkedin':
      return <svg aria-hidden="true" className="cry-ins-channel-icon" width="14" height="14" viewBox="0 0 16 16" fill="none">
        <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="2.5" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="5.25" cy="5.25" r="0.85" fill="currentColor" />
        <path d="M5.25 7.25v4M8 11.25V7.25m0 1.3c.35-.75 1-1.3 1.9-1.3 1.15 0 1.85.75 1.85 2v2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>;
    case 'youtube':
      return <svg aria-hidden="true" className="cry-ins-channel-icon" width="14" height="14" viewBox="0 0 16 16" fill="none">
        <rect x="1.5" y="3.2" width="13" height="9.6" rx="2.4" stroke="currentColor" strokeWidth="1.2" />
        <path d="M6.8 6.1 10.4 8 6.8 9.9V6.1Z" fill="currentColor" />
      </svg>;
  }
}

function NewsCard({ row, open, changed, query, read }: {
  row: NewsRow;
  open(sourceId: string): void;
  changed(): void;
  query: string;
  read: boolean;
}) {
  const api = React.useContext(InsightsRuntime)?.api;
  const { payload, channel, target } = row;
  const triage = useOptimisticAction(row.triage);
  const follow = useOptimisticAction(row.followed);
  const [summaryExpanded, setSummaryExpanded] = React.useState(false);
  const [relatedOpen, setRelatedOpen] = React.useState(false);
  const companies = namedRefs(payload.companies);
  const identity = resolveNewsIdentity(row);
  const title = rowTitle(row);
  const group = categoryKey(payload.category);
  const summary = cleanNewsSummary(stringValue(payload.summary), title);
  const canCollapseSummary = summary.length > SUMMARY_COLLAPSE_LENGTH;
  const displayedSummary = canCollapseSummary && !summaryExpanded
    ? summary.slice(0, SUMMARY_COLLAPSE_LENGTH).trimEnd() + '…'
    : summary;
  const insight = newsInsight(payload);
  const originalHref = externalLink(payload.url);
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

  return <article className="cry-ins-story" data-read={read ? 'true' : undefined}>
    <header className="cry-ins-story-header">
      <BrandMark name={identity.name} id={identity.brandId} kind={identity.brandKind} />
      <div className="cry-ins-source-name">
        <strong><HighlightText text={identity.name} query={query} /></strong>
        <span>{beijingTime(stringValue(payload.publishedAt)).split(' ')[0]}</span>
      </div>
      <div className="cry-ins-story-meta">
        <StatusPill tone="info">{categoryName(payload.category)}</StatusPill>
        <span className="cry-ins-channel-badge" data-channel={channel} title={channels[channel]}>
          <ChannelIcon channel={channel} />
          <span>{channels[channel]}</span>
        </span>
      </div>
    </header>
    <div className="cry-ins-story-body">
      <div className="cry-ins-story-copy">
        <div>
          <h2>
            <Button variant="ghost" className="cry-ins-title-button" onClick={() => open(row.sourceId)}>
              <HighlightText text={title} query={query} />
            </Button>
          </h2>
          {summary && <div className="cry-ins-story-summary-wrap">
            <p className="cry-ins-story-summary" data-clamped={canCollapseSummary && !summaryExpanded ? 'true' : undefined}>
              <HighlightText text={displayedSummary} query={query} />
            </p>
            {canCollapseSummary && <button
              type="button"
              className="cry-ins-summary-toggle"
              aria-expanded={summaryExpanded}
              onClick={() => setSummaryExpanded((value) => !value)}
            >
              {summaryExpanded ? '收起摘要' : '展开摘要'}
            </button>}
          </div>}
        </div>
        <StoryCover row={row} video={Boolean(payload.hasVideo)} onOpen={() => open(row.sourceId)} />
      </div>
      {!!companies.length && <ul className="cry-ins-company-tags" aria-label="关联对标产品">
        {companies.map(({ id, name }, index) => <li key={id + ':' + index}><StatusPill tone="quiet">{name}</StatusPill></li>)}
      </ul>}
      {insight && <p className="cry-ins-story-insight"><strong>洞察</strong> <HighlightText text={insight} query={query} /></p>}
      {productContext && <a className="cry-ins-product-context" href={'/insights/products?' + new URLSearchParams({ companyId: productContext })}>
        对标产品参数 ›
      </a>}
      {!!row.related?.length && <div className="cry-ins-related-fold">
        <Button
          size="sm"
          variant="ghost"
          className="cry-ins-related-toggle"
          aria-expanded={relatedOpen}
          onClick={() => setRelatedOpen((value) => !value)}
        >
          另 {row.related.length} 条相关 <ActionIcon kind="details" />
        </Button>
        {relatedOpen && <div className="cry-ins-related-list" aria-label="关联报道">
          <StoryLinks entries={row.related} open={open} />
        </div>}
      </div>}
      <div className="cry-ins-story-actions cry-ins-light-actions" aria-label="情报操作">
        {originalHref
          ? <ExternalLink value={originalHref}><ActionIcon kind="open" />原文</ExternalLink>
          : <Button size="sm" variant="outline" onClick={() => open(row.sourceId)}><ActionIcon kind="details" />详情</Button>}
        <Button size="sm" variant="outline" aria-pressed={triage.value === 'watchlist'} onClick={bookmark}><ActionIcon kind="save" />收藏</Button>
        {target && <Button size="sm" variant="outline" aria-pressed={follow.value} title={target.label} onClick={toggleFollow}>
          <ActionIcon kind="follow" />{target.target_type === 'company' ? '关注公司' : '关注来源'}
        </Button>}
        <ShareButton row={row} compact />
      </div>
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
  const initial = React.useMemo(() => parseNewsParams(params), [params]);
  const [tab, setTab] = React.useState<ReaderTab>(initial.tab);
  const [filters, setFilters] = React.useState<{ channel: Channel | ''; category: string; cluster: boolean }>({
    channel: initial.channel,
    category: initial.category,
    cluster: initial.cluster,
  });
  const [searchInput, setSearchInput] = React.useState(initial.q);
  const [query, setQuery] = React.useState(initial.q);
  const [composing, setComposing] = React.useState(false);
  const [page, setPage] = React.useState(initial.page);
  const [companyId, setCompanyId] = React.useState(initial.companyId);
  const [sourceId, setSourceId] = React.useState(initial.sourceId);
  const [refresh, setRefresh] = React.useState(0);
  const [activeStoryId, setActiveStoryId] = React.useState(initial.sourceId);
  const [readIds, setReadIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const [historyRevision, setHistoryRevision] = React.useState(0);

  const lastSyncedRef = React.useRef<string>(serializeNewsParams(initial));
  const skipNextHistoryRef = React.useRef(false);
  const replaceNextHistoryRef = React.useRef(false);

  React.useEffect(() => {
    if (composing) return;
    const trimmed = searchInput.trim().slice(0, MAX_SEARCH_LENGTH);
    if (trimmed === query) return;
    if (!trimmed) {
      replaceNextHistoryRef.current = true;
      setQuery('');
      return;
    }
    const timer = window.setTimeout(() => {
      replaceNextHistoryRef.current = true;
      setQuery(trimmed);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput, query, composing]);

  React.useEffect(() => {
    const serialized = serializeNewsParams({
      tab,
      channel: filters.channel,
      category: filters.category,
      cluster: filters.cluster,
      q: query,
      page,
      companyId,
      sourceId,
    });
    if (serialized === lastSyncedRef.current) {
      skipNextHistoryRef.current = false;
      replaceNextHistoryRef.current = false;
      return;
    }
    lastSyncedRef.current = serialized;
    if (skipNextHistoryRef.current) {
      skipNextHistoryRef.current = false;
      replaceNextHistoryRef.current = false;
      return;
    }
    if (typeof window === 'undefined' || !window.history) return;
    const nextUrl = window.location.pathname + (serialized ? '?' + serialized : '') + window.location.hash;
    const currentUrl = window.location.pathname + window.location.search + window.location.hash;
    if (nextUrl !== currentUrl) {
      if (replaceNextHistoryRef.current) {
        window.history.replaceState(window.history.state, '', nextUrl);
      } else {
        window.history.pushState(window.history.state, '', nextUrl);
      }
    }
    replaceNextHistoryRef.current = false;
  }, [tab, filters.channel, filters.category, filters.cluster, query, page, companyId, sourceId]);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const restored = parseNewsParams(new URLSearchParams(window.location.search));
      skipNextHistoryRef.current = true;
      lastSyncedRef.current = serializeNewsParams(restored);
      setTab(restored.tab);
      setFilters({ channel: restored.channel, category: restored.category, cluster: restored.cluster });
      setSearchInput(restored.q);
      setQuery(restored.q);
      setPage(restored.page);
      setCompanyId(restored.companyId);
      setSourceId(restored.sourceId);
      setActiveStoryId(restored.sourceId);
      setHistoryRevision((value) => value + 1);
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
    setReadIds((prev) => {
      if (prev.has(openedId)) return prev;
      const next = new Set(prev);
      next.add(openedId);
      return next;
    });
  }, [detailRow?.sourceId]);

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

  function toggleQuickFilter(item: QuickFilterItem) {
    if (item.field === 'category') {
      const nextCategory = filters.category === item.value ? '' : item.value;
      handleFilterValuesChange({
        ...filterValues,
        category: nextCategory ? [nextCategory] : [],
      });
      return;
    }
    const nextChannel = filters.channel === item.value ? '' : item.value;
    handleFilterValuesChange({
      ...filterValues,
      channel: nextChannel ? [nextChannel] : [],
    });
  }

  function handleClearAllFilters() {
    setFilters({ channel: '', category: '', cluster: false });
    setSearchInput('');
    setQuery('');
    setCompanyId('');
    setPage(1);
  }

  const companyScopeLabel = React.useMemo(() => {
    if (!companyId) return '';
    for (const row of rows ?? []) {
      const matched = namedRefs(row.payload.companies).find((entry) => entry.id === companyId);
      if (matched?.name) return matched.name;
    }
    return companyId;
  }, [companyId, rows]);

  function handleCompositionStart(event: React.CompositionEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
      setComposing(true);
    }
  }

  function handleCompositionEnd(event: React.CompositionEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
      const nextValue = event.target.value;
      setComposing(false);
      if (nextValue !== searchInput) {
        setSearchInput(nextValue);
        setPage(1);
      }
    }
  }

  const contextBar = <div className="cry-ins-quick-bar">
    <div className="cry-ins-chips cry-ins-quick-strip" role="group" aria-label="快捷筛选">
      {NEWS_QUICK_FILTERS.map((item) => {
        const pressed = item.field === 'category'
          ? filters.category === item.value
          : filters.channel === item.value;
        return <Button
          key={`${item.field}:${item.value}`}
          size="sm"
          variant="outline"
          aria-pressed={pressed}
          data-quick-filter={`${item.field}:${item.value}`}
          onClick={() => toggleQuickFilter(item)}
        >
          {item.field === 'channel' && <ChannelIcon channel={item.value as Channel} />}
          <span>{item.label}</span>
        </Button>;
      })}
    </div>
    {companyId && <div className="cry-ins-scope-chip" role="group" aria-label="公司范围">
      <span>公司范围：{companyScopeLabel}</span>
      <button
        type="button"
        className="cry-ins-scope-clear"
        aria-label="清除公司范围"
        onClick={() => {
          setCompanyId('');
          setPage(1);
        }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>}
  </div>;

  return <div
    className="cry-ins-catalog"
    onCompositionStart={handleCompositionStart}
    onCompositionEnd={handleCompositionEnd}
  >
    {activeStoryId && !detailRow && <ResultState {...read} empty={read.value?.items.length === 0} />}
    <CollectionView<NewsRow>
      key={historyRevision}
      label="行业动态"
      manual
      items={rows ?? []}
      totalCount={result.value?.total}
      getItemId={(row) => row.sourceId}
      views={views}
      defaultViewId={tab}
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
      contextKey={`${companyId}:${sourceId}`}
      contextBar={contextBar}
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
          {items.map((row) => <NewsCard
            key={row.id}
            row={row}
            open={setActiveStoryId}
            changed={changed}
            query={query}
            read={readIds.has(row.sourceId)}
          />)}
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
