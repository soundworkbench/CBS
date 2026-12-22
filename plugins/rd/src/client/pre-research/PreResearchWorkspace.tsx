import { DownloadOriginal } from './PreResearchFile';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Eye,
  FileText,
  Folder,
  LayoutGrid,
  ListChecks,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import { TabList } from '../ui/TabList';
import { injectPreResearchStyles } from './preResearch.theme';
import {
  fetchPreResearchAccess,
  fetchPreResearchDocuments,
  fetchPreResearchOverview,
  formatBytesCompact,
  getPreResearchCategoryPriority,
  mapPreResearchCategoryLabel,
  PRE_RESEARCH_DOMAIN_LABELS,
  sortPreResearchDocuments,
  type PreResearchDocumentItem,
  type PreResearchDomainKey,
  type PreResearchOverviewData,
  type PreResearchTopicSummary,
} from './preResearchApi';
import { DocQuickDrawer, IsolationInfoPopover, TopicQuickDrawer } from './PreResearchDrawers';
import { PreResearchTopicDetailPage } from './PreResearchTopicDetailPage';
import { PreResearchDocReaderPage } from './PreResearchDocReaderPage';

export type PreResearchMainTab = 'topics' | 'docs' | 'reviews_patents';

const PRE_RESEARCH_TABS: ReadonlyArray<{ key: PreResearchMainTab; label: string }> = [
  { key: 'topics', label: '预研课题' },
  { key: 'docs', label: '资料总库' },
  { key: 'reviews_patents', label: '评审与专利' },
];

const DOMAIN_FILTERS: readonly PreResearchDomainKey[] = ['all', 'chip', 'sensor', 'system'];

type DocFormatFilter = 'all' | 'html' | 'md' | 'archive' | 'other';

const DOC_FORMAT_FILTERS: ReadonlyArray<{ key: DocFormatFilter; label: string }> = [
  { key: 'all', label: '全部格式' },
  { key: 'html', label: 'HTML' },
  { key: 'md', label: 'Markdown' },
  { key: 'archive', label: '工程归档' },
  { key: 'other', label: '其他' },
];

function matchDocFormat(doc: PreResearchDocumentItem, filter: DocFormatFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'html') return doc.isInlineHtml || doc.format === 'html';
  if (filter === 'md') return doc.format === 'md' || doc.format === 'markdown';
  if (filter === 'archive') return doc.isBinary;
  return !doc.isInlineHtml && doc.format !== 'html' && doc.format !== 'md' && doc.format !== 'markdown' && !doc.isBinary;
}

export interface PreResearchWorkspaceProps {
  apiClient?: APIClientLike | null;
  accessAllowed?: boolean;
  accessLoading?: boolean;
  topicKey?: string;
  docKey?: string;
  initialTab?: PreResearchMainTab;
  onNavigateTopic?: (topicKey: string) => void;
  onNavigateDoc?: (docKey: string) => void;
  onNavigateHome?: (tab?: PreResearchMainTab) => void;
}

export function PreResearchWorkspace(props: PreResearchWorkspaceProps) {
  const { apiClient, accessAllowed, accessLoading } = props;
  injectPreResearchStyles();

  const shouldProbeLocally = accessAllowed === undefined;
  const [localAccess, setLocalAccess] = useState({
    apiClient,
    loading: shouldProbeLocally,
    allowed: false,
  });
  useEffect(() => {
    if (!shouldProbeLocally) return;
    let cancelled = false;
    setLocalAccess({ apiClient, loading: true, allowed: false });
    void fetchPreResearchAccess(apiClient).then((res) => {
      if (!cancelled) setLocalAccess({ apiClient, loading: false, allowed: res.allowed === true });
    });
    return () => {
      cancelled = true;
    };
  }, [apiClient, shouldProbeLocally]);
  const resolvedLoading = shouldProbeLocally ? localAccess.apiClient !== apiClient || localAccess.loading : Boolean(accessLoading);
  const resolvedAllowed = shouldProbeLocally ? localAccess.allowed : accessAllowed === true;

  if (resolvedLoading) {
    return (
      <section className="pr-locked-shell" data-pr-access-state="checking">
        <div className="pr-locked-card" role="status">
          <div className="pr-locked-icon">
            <Lock size={22} aria-hidden="true" />
          </div>
          <div className="pr-section-title">正在核验访问权限…</div>
        </div>
      </section>
    );
  }

  if (!resolvedAllowed) {
    return (
      <section className="pr-locked-shell" data-pr-access-state="locked" data-pr-locked-page="true">
        <div className="pr-locked-card">
          <div className="pr-locked-icon">
            <Lock size={22} aria-hidden="true" />
          </div>
          <h2 className="pr-section-title">仅授权负责人可访问</h2>
          <p className="pr-positioning">
            技术预研空间实行全链路独立隔离保护，当前账号未在授权负责人名单内，无法查看预研课题与受控资料。
          </p>
        </div>
      </section>
    );
  }

  // Unmount all private data and previews while access is unknown or denied.
  return <AuthorizedWorkspace {...props} />;
}

function AuthorizedWorkspace({
  apiClient,
  topicKey,
  docKey,
  initialTab = 'topics',
  onNavigateTopic,
  onNavigateDoc,
  onNavigateHome,
}: PreResearchWorkspaceProps) {
  // Support both controlled routing (via RdWorkbenchApp) and internal fallback (standalone / unit test)
  const [internalTopicKey, setInternalTopicKey] = useState<string | undefined>(undefined);
  const [internalDocKey, setInternalDocKey] = useState<string | undefined>(undefined);
  const activeTopicKey = topicKey ?? internalTopicKey;
  const activeDocKey = docKey ?? internalDocKey;

  const [activeTab, setActiveTab] = useState<PreResearchMainTab>(initialTab);
  const [isolationOpen, setIsolationOpen] = useState(false);

  // Overview & Docs state
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [overview, setOverview] = useState<PreResearchOverviewData>({
    topics: [],
    reviews: [],
    patents: [],
  });

  const [docsLoading, setDocsLoading] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [rawDocuments, setDocuments] = useState<PreResearchDocumentItem[]>([]);
  const [docsLoadedOnce, setDocsLoadedOnce] = useState(false);

  // Tab 1 filters
  const [domainFilter, setDomainFilter] = useState<PreResearchDomainKey>('all');
  const [topicQuery, setTopicQuery] = useState('');
  const [topicViewMode, setTopicViewMode] = useState<'card' | 'list'>('card');
  const [previewTopic, setPreviewTopic] = useState<PreResearchTopicSummary | null>(null);

  // Tab 2 filters
  const [selectedTreeTopic, setSelectedTreeTopic] = useState<string>('ALL');
  const [selectedTreeCategory, setSelectedTreeCategory] = useState<string>('ALL');
  const [expandedTopics, setExpandedTopics] = useState<ReadonlySet<string>>(() => new Set());
  const [docFormatFilter, setDocFormatFilter] = useState<DocFormatFilter>('all');
  const [docQuery, setDocQuery] = useState('');
  const [previewDoc, setPreviewDoc] = useState<PreResearchDocumentItem | null>(null);

  // Tab 3 filters
  const [patentTopicFilter, setPatentTopicFilter] = useState<string>('ALL');

  const openTopicPage = useCallback(
    (nextTopicKey: string) => {
      setPreviewTopic(null);
      setPreviewDoc(null);
      if (onNavigateTopic) {
        onNavigateTopic(nextTopicKey);
      } else {
        setInternalDocKey(undefined);
        setInternalTopicKey(nextTopicKey);
      }
    },
    [onNavigateTopic],
  );

  const openDocPage = useCallback(
    (nextDocKey: string) => {
      setPreviewTopic(null);
      setPreviewDoc(null);
      if (onNavigateDoc) {
        onNavigateDoc(nextDocKey);
      } else {
        setInternalTopicKey(undefined);
        setInternalDocKey(nextDocKey);
      }
    },
    [onNavigateDoc],
  );

  const goHome = useCallback(
    (tab?: PreResearchMainTab) => {
      if (tab) setActiveTab(tab);
      if (onNavigateHome) {
        onNavigateHome(tab);
      } else {
        setInternalTopicKey(undefined);
        setInternalDocKey(undefined);
      }
    },
    [onNavigateHome],
  );

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const data = await fetchPreResearchOverview(apiClient);
      setOverview(data);
    } catch (err) {
      setOverviewError(err instanceof Error ? err.message : '加载预研总览失败');
    } finally {
      setOverviewLoading(false);
    }
  }, [apiClient]);

  const loadDocuments = useCallback(async () => {
    setDocsLoading(true);
    setDocsError(null);
    try {
      const list = await fetchPreResearchDocuments(apiClient);
      setDocuments(list);
      setDocsLoadedOnce(true);
      setExpandedTopics((prev) => {
        if (prev.size > 0) return prev;
        return new Set(list.map((d) => d.topicKey).filter(Boolean));
      });
    } catch (err) {
      setDocsError(err instanceof Error ? err.message : '加载资料总库失败');
    } finally {
      setDocsLoading(false);
    }
  }, [apiClient]);

  useEffect(() => {
    if (activeTopicKey || activeDocKey) return;
    void loadOverview();
  }, [activeTopicKey, activeDocKey, loadOverview]);

  useEffect(() => {
    if (activeTopicKey || activeDocKey) return;
    if (activeTab === 'docs' && !docsLoadedOnce) {
      void loadDocuments();
    }
  }, [activeTopicKey, activeDocKey, activeTab, docsLoadedOnce, loadDocuments]);

  const filteredTopics = useMemo(() => {
    const q = topicQuery.trim().toLowerCase();
    return overview.topics.filter((t) => {
      if (domainFilter !== 'all' && t.domain !== domainFilter) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.topicKey.toLowerCase().includes(q) ||
        t.positioning.toLowerCase().includes(q) ||
        t.domainLabel.toLowerCase().includes(q)
      );
    });
  }, [overview.topics, domainFilter, topicQuery]);

  const documents = useMemo(() => {
    const titles = new Map(overview.topics.map(topic => [topic.topicKey, topic.title]));
    return sortPreResearchDocuments(
      rawDocuments.map(doc => ({
        ...doc,
        topicTitle: titles.get(doc.topicKey) ?? doc.topicTitle,
        category: mapPreResearchCategoryLabel(doc.category),
      })),
    );
  }, [overview.topics, rawDocuments]);

  const docTree = useMemo(() => {
    const map = new Map<
      string,
      { topicKey: string; topicTitle: string; count: number; categories: Map<string, number> }
    >();
    for (const doc of documents) {
      const key = doc.topicKey || 'ungrouped';
      const entry = map.get(key) ?? {
        topicKey: key,
        topicTitle: doc.topicTitle || key,
        count: 0,
        categories: new Map<string, number>(),
      };
      entry.count += 1;
      const cat = mapPreResearchCategoryLabel(doc.category);
      entry.categories.set(cat, (entry.categories.get(cat) ?? 0) + 1);
      map.set(key, entry);
    }
    return Array.from(map.values()).map((entry) => ({
      ...entry,
      categories: new Map(
        Array.from(entry.categories.entries()).sort(
          ([a], [b]) => getPreResearchCategoryPriority(a) - getPreResearchCategoryPriority(b),
        ),
      ),
    }));
  }, [documents]);

  const filteredDocuments = useMemo(() => {
    const q = docQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      if (selectedTreeTopic !== 'ALL' && (doc.topicKey || 'ungrouped') !== selectedTreeTopic) return false;
      if (selectedTreeCategory !== 'ALL' && (doc.category || '原始资料') !== selectedTreeCategory) return false;
      if (!matchDocFormat(doc, docFormatFilter)) return false;
      if (!q) return true;
      return (
        doc.title.toLowerCase().includes(q) ||
        doc.topicTitle.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        doc.format.toLowerCase().includes(q)
      );
    });
  }, [documents, selectedTreeTopic, selectedTreeCategory, docFormatFilter, docQuery]);

  const filteredPatents = useMemo(() => {
    if (patentTopicFilter === 'ALL') return overview.patents;
    return overview.patents.filter((p) => p.topicKey === patentTopicFilter);
  }, [overview.patents, patentTopicFilter]);

  if (activeDocKey) {
    return (
      <PreResearchDocReaderPage
        key={activeDocKey}
        docKey={activeDocKey}
        apiClient={apiClient}
        onBackToDocs={() => goHome('docs')}
        onOpenTopic={openTopicPage}
      />
    );
  }

  if (activeTopicKey) {
    return (
      <PreResearchTopicDetailPage
        key={activeTopicKey}
        topicKey={activeTopicKey}
        apiClient={apiClient}
        onBack={() => goHome('topics')}
        onOpenDoc={openDocPage}
      />
    );
  }

  return (
    <section className="pr-page" data-pr-workbench="true" data-pr-active-tab={activeTab}>
      <header className="pr-header">
        <div className="pr-header-left">
          <h1 className="pr-title">技术预研</h1>
        </div>
        <div className="pr-header-right">
          <button
            type="button"
            className="pr-badge-confidential"
            data-pr-confidential-badge="true"
            aria-expanded={isolationOpen}
            onClick={() => setIsolationOpen((prev) => !prev)}
          >
            <Lock size={13} aria-hidden="true" />
            <span>仅授权负责人可见 · 独立隔离</span>
          </button>
          {isolationOpen && <IsolationInfoPopover onClose={() => setIsolationOpen(false)} />}
          <button
            type="button"
            className="pr-btn pr-btn--sm"
            data-pr-refresh-btn="true"
            disabled={overviewLoading || docsLoading}
            onClick={() => {
              void loadOverview();
              if (activeTab === 'docs' || docsLoadedOnce) void loadDocuments();
            }}
          >
            <RefreshCw size={13} aria-hidden="true" />
            刷新
          </button>
        </div>
      </header>

      <div className="pr-tabs-bar">
        <TabList className="pr-tabs-list" aria-label="技术预研主视图" data-pr-main-tabs="true">
          {PRE_RESEARCH_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.key}
              className="pr-tab-btn"
              data-pr-tab={tab.key}
              data-state={activeTab === tab.key ? 'active' : 'inactive'}
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </TabList>
      </div>

      {/* 页签 1 · 预研课题 */}
      {activeTab === 'topics' && (
        <div data-pr-panel="topics">
          <div className="pr-toolbar">
            <div className="pr-filter-group" role="group" aria-label="按预研领域筛选">
              {DOMAIN_FILTERS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className={`pr-pill ${domainFilter === key ? 'pr-pill--active' : ''}`}
                  data-pr-domain-filter={key}
                  onClick={() => setDomainFilter(key)}
                >
                  {PRE_RESEARCH_DOMAIN_LABELS[key]}
                </button>
              ))}
            </div>
            <div className="pr-toolbar-right">
              <div className="pr-search-wrap">
                <Search size={14} className="pr-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="pr-search-input"
                  placeholder="搜索课题名称、代号或定位"
                  aria-label="搜索预研课题"
                  value={topicQuery}
                  onChange={(e) => setTopicQuery(e.target.value)}
                />
              </div>
              <div className="pr-view-toggle" role="group" aria-label="视图切换">
                <button
                  type="button"
                  className={`pr-view-btn ${topicViewMode === 'card' ? 'pr-view-btn--active' : ''}`}
                  onClick={() => setTopicViewMode('card')}
                >
                  <LayoutGrid size={13} aria-hidden="true" />
                  卡片
                </button>
                <button
                  type="button"
                  className={`pr-view-btn ${topicViewMode === 'list' ? 'pr-view-btn--active' : ''}`}
                  onClick={() => setTopicViewMode('list')}
                >
                  <ListChecks size={13} aria-hidden="true" />
                  列表
                </button>
              </div>
            </div>
          </div>

          {overviewLoading && overview.topics.length === 0 ? (
            <div className="pr-empty-box" role="status">正在加载预研课题…</div>
          ) : overviewError && overview.topics.length === 0 ? (
            <div className="pr-empty-box" role="alert">加载失败：{overviewError}</div>
          ) : filteredTopics.length === 0 ? (
            <div className="pr-empty-box">未找到匹配的预研课题。</div>
          ) : topicViewMode === 'card' ? (
            <div className="pr-cards-grid" data-pr-topics-cards="true">
              {filteredTopics.map((topic) => (
                <article key={topic.topicKey} className="pr-card" data-pr-topic-card={topic.topicKey}>
                  <div className="pr-card-top">
                    <h2 className="pr-card-title">{topic.title}</h2>
                    <span className="pr-status-dot-wrap">
                      <span
                        className={`pr-status-dot ${
                          topic.statusTone === 'warn'
                            ? 'pr-status-dot--warn'
                            : topic.statusTone === 'muted'
                              ? 'pr-status-dot--muted'
                              : ''
                        }`}
                      />
                      {topic.statusLabel}
                    </span>
                  </div>

                  <div className="pr-badges">
                    <span className="pr-tag pr-tag--brand">{topic.domainLabel}</span>
                    <span className="pr-tag">{topic.trl}</span>
                    {topic.stage && <span className="pr-tag">{topic.stage}</span>}
                  </div>

                  <p className="pr-positioning">{topic.positioning || '暂无定位说明。'}</p>

                  {topic.coreMetrics.length > 0 && (
                    <div className="pr-metrics-strip">
                      {topic.coreMetrics.slice(0, 3).map((m, idx) => (
                        <div key={idx} className="pr-metric-mini">
                          <span className="pr-metric-mini-label">{m.label}</span>
                          <span className="pr-metric-mini-val">{m.value}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="pr-card-meta-row">
                    <span>{topic.docSummary || `原始资料 ${topic.docCount} 份`}</span>
                    <span>
                      {topic.patentSummary || `专利 ${topic.patentCount} 项`}
                      {topic.reviewSummary ? ` · ${topic.reviewSummary}` : ''}
                    </span>
                  </div>

                  <div className="pr-card-footer">
                    <button
                      type="button"
                      className="pr-btn pr-btn--sm"
                      aria-haspopup="dialog"
                      data-pr-quick-preview-topic={topic.topicKey}
                      onClick={() => setPreviewTopic(topic)}
                    >
                      <Eye size={13} aria-hidden="true" />
                      快速预览
                    </button>
                    <button
                      type="button"
                      className="pr-btn pr-btn--primary pr-btn--sm"
                      data-pr-enter-topic={topic.topicKey}
                      onClick={() => openTopicPage(topic.topicKey)}
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                      进入详情页
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="pr-grid-table" role="grid" aria-label="预研课题列表" data-pr-topics-list="true">
              <div className="pr-grid-head pr-grid-topics" role="row">
                <div role="columnheader">课题名称</div>
                <div role="columnheader">领域与成熟度</div>
                <div role="columnheader">核心定位与实测指标</div>
                <div role="columnheader">资料与盲审</div>
                <div role="columnheader">操作</div>
              </div>
              {filteredTopics.map((topic) => (
                <div key={topic.topicKey} className="pr-grid-row pr-grid-topics" role="row">
                  <div role="gridcell" style={{ fontWeight: 600 }}>{topic.title}</div>
                  <div role="gridcell" className="pr-badges">
                    <span className="pr-tag pr-tag--brand">{topic.domainLabel}</span>
                    <span className="pr-tag">{topic.trl}</span>
                  </div>
                  <div role="gridcell">
                    <div>{topic.positioning}</div>
                    {topic.coreMetrics.length > 0 && (
                      <div className="pr-crumb-text" style={{ marginTop: 2 }}>
                        {topic.coreMetrics.slice(0, 3).map((m) => `${m.label}: ${m.value}`).join(' · ')}
                      </div>
                    )}
                  </div>
                  <div role="gridcell">
                    <div>{topic.docSummary || `${topic.docCount} 份资料`}</div>
                    <div className="pr-crumb-text">{topic.reviewSummary || `${topic.patentCount} 项专利`}</div>
                  </div>
                  <div role="gridcell" style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="pr-btn pr-btn--sm"
                      aria-haspopup="dialog"
                      onClick={() => setPreviewTopic(topic)}
                    >
                      快速预览
                    </button>
                    <button
                      type="button"
                      className="pr-btn pr-btn--primary pr-btn--sm"
                      onClick={() => openTopicPage(topic.topicKey)}
                    >
                      进入详情页
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 页签 2 · 资料总库 */}
      {activeTab === 'docs' && (
        <div className="pr-docs-shell" data-pr-panel="docs">
          <div className="pr-docs-layout">
            <nav className="pr-tree-panel" aria-label="课题与分类目录树" data-pr-doc-tree="true">
            <div className="pr-tree-title">课题与分类目录</div>
            <ul className="pr-tree-list">
              <li>
                <button
                  type="button"
                  className={`pr-tree-btn ${selectedTreeTopic === 'ALL' ? 'pr-tree-btn--active' : ''}`}
                  onClick={() => {
                    setSelectedTreeTopic('ALL');
                    setSelectedTreeCategory('ALL');
                  }}
                >
                  <span className="pr-tree-label">
                    <Folder size={14} aria-hidden="true" />
                    <span>全部受控资料</span>
                  </span>
                  <span className="pr-tree-count">{documents.length}</span>
                </button>
              </li>
              {docTree.map((group) => {
                const isExpanded = expandedTopics.has(group.topicKey);
                const isTopicActive =
                  selectedTreeTopic === group.topicKey && selectedTreeCategory === 'ALL';
                return (
                  <li key={group.topicKey}>
                    <button
                      type="button"
                      className={`pr-tree-btn ${isTopicActive ? 'pr-tree-btn--active' : ''}`}
                      onClick={() => {
                        setSelectedTreeTopic(group.topicKey);
                        setSelectedTreeCategory('ALL');
                        setExpandedTopics((prev) => {
                          const next = new Set(prev);
                          if (next.has(group.topicKey)) next.delete(group.topicKey);
                          else next.add(group.topicKey);
                          return next;
                        });
                      }}
                    >
                      <span className="pr-tree-label">
                        {isExpanded ? <ChevronDown size={13} aria-hidden="true" /> : <ChevronRight size={13} aria-hidden="true" />}
                        <span>{group.topicTitle}</span>
                      </span>
                      <span className="pr-tree-count">{group.count}</span>
                    </button>
                    {isExpanded && group.categories.size > 0 && (
                      <ul className="pr-tree-children">
                        {Array.from(group.categories.entries()).map(([cat, count]) => {
                          const isCatActive =
                            selectedTreeTopic === group.topicKey && selectedTreeCategory === cat;
                          return (
                            <li key={cat}>
                              <button
                                type="button"
                                className={`pr-tree-btn ${isCatActive ? 'pr-tree-btn--active' : ''}`}
                                onClick={() => {
                                  setSelectedTreeTopic(group.topicKey);
                                  setSelectedTreeCategory(cat);
                                }}
                              >
                                <span className="pr-tree-label">{cat}</span>
                                <span className="pr-tree-count">{count}</span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="pr-docs-main">
            <div className="pr-toolbar">
              <div className="pr-filter-group" role="group" aria-label="按文档格式筛选">
                {DOC_FORMAT_FILTERS.map((fmt) => (
                  <button
                    key={fmt.key}
                    type="button"
                    className={`pr-pill ${docFormatFilter === fmt.key ? 'pr-pill--active' : ''}`}
                    onClick={() => setDocFormatFilter(fmt.key)}
                  >
                    {fmt.label}
                  </button>
                ))}
              </div>
              <div className="pr-search-wrap">
                <Search size={14} className="pr-search-icon" aria-hidden="true" />
                <input
                  type="search"
                  className="pr-search-input"
                  placeholder="搜索文档标题、分类或格式"
                  aria-label="搜索受控资料"
                  value={docQuery}
                  onChange={(e) => setDocQuery(e.target.value)}
                />
              </div>
            </div>

            {docsLoading && documents.length === 0 ? (
              <div className="pr-empty-box" role="status">正在加载资料总库…</div>
            ) : docsError && documents.length === 0 ? (
              <div className="pr-empty-box" role="alert">加载失败：{docsError}</div>
            ) : filteredDocuments.length === 0 ? (
              <div className="pr-empty-box">当前筛选条件下暂无资料。</div>
            ) : (
              <div className="pr-grid-table" role="grid" aria-label="资料总库列表" data-pr-docs-grid="true">
                <div className="pr-grid-head pr-grid-docs" role="row">
                  <div role="columnheader">资料名称</div>
                  <div role="columnheader">所属课题与分类</div>
                  <div role="columnheader">格式与版本</div>
                  <div role="columnheader">体积与校验</div>
                  <div role="columnheader">操作</div>
                </div>
                {filteredDocuments.map((doc) => (
                  <div key={doc.docKey} className="pr-grid-row pr-grid-docs" role="row">
                    <div role="gridcell">
                      <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <FileText size={14} aria-hidden="true" />
                        <span>{doc.title}</span>
                      </div>
                      {doc.summary && <div className="pr-crumb-text" style={{ marginTop: 2 }}>{doc.summary}</div>}
                    </div>
                    <div role="gridcell">
                      <div>{doc.topicTitle}</div>
                      <div className="pr-crumb-text">{doc.category}</div>
                    </div>
                    <div role="gridcell">
                      <span className="pr-tag">{doc.format.toUpperCase()}</span>
                      {doc.version && <div className="pr-crumb-text" style={{ marginTop: 2 }}>{doc.version}</div>}
                    </div>
                    <div role="gridcell">
                      <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {formatBytesCompact(doc.sizeBytes, doc.sizeLabel)}
                      </div>
                      <div className="pr-crumb-text" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <ShieldCheck size={12} aria-hidden="true" />
                        {doc.sha256Verified ? '已校验' : '待校验'}
                      </div>
                    </div>
                    <div role="gridcell" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="pr-btn pr-btn--sm"
                        aria-haspopup="dialog"
                        data-pr-quick-preview-doc={doc.docKey}
                        onClick={() => setPreviewDoc(doc)}
                      >
                        快捷预览
                      </button>
                      <button
                        type="button"
                        className="pr-btn pr-btn--primary pr-btn--sm"
                        data-pr-open-doc-reader={doc.docKey}
                        onClick={() => openDocPage(doc.docKey)}
                      >
                        独立阅读页
                      </button>
                      <DownloadOriginal doc={doc} apiClient={apiClient} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          </div>
        </div>
      )}

      {/* 页签 3 · 评审与专利 */}
      {activeTab === 'reviews_patents' && (
        <div data-pr-panel="reviews_patents">
          <div className="pr-section-card">
            <div className="pr-section-head">
              <h2 className="pr-section-title">多席独立盲审与红队收敛台账</h2>
              <span className="pr-crumb-text">共 {overview.reviews.length} 条记录</span>
            </div>
            {overview.reviews.length === 0 ? (
              <div className="pr-positioning">暂无盲审收敛记录。</div>
            ) : (
              <div className="pr-grid-table" role="grid" aria-label="多席盲审与红队收敛台账">
                <div className="pr-grid-head pr-grid-reviews" role="row">
                  <div role="columnheader">评审议题与课题</div>
                  <div role="columnheader">席位信息</div>
                  <div role="columnheader">收敛结论</div>
                  <div role="columnheader">红队收敛摘要</div>
                  <div role="columnheader">操作</div>
                </div>
                {overview.reviews.map((rev) => (
                  <div key={rev.id} className="pr-grid-row pr-grid-reviews" role="row">
                    <div role="gridcell">
                      <div style={{ fontWeight: 500 }}>{rev.title}</div>
                      {rev.topicTitle && <div className="pr-crumb-text">{rev.topicTitle}</div>}
                    </div>
                    <div role="gridcell">{rev.panelLabel || rev.reviewedAt || '多席独立盲审'}</div>
                    <div role="gridcell">
                      <span className={`pr-tag ${rev.verdictTone === 'ok' ? 'pr-tag--ok' : rev.verdictTone === 'warn' ? 'pr-tag--warn' : 'pr-tag--info'}`}>
                        {rev.verdict}
                      </span>
                    </div>
                    <div role="gridcell">{rev.summary}</div>
                    <div role="gridcell">
                      {rev.docKey ? (
                        <button
                          type="button"
                          className="pr-btn pr-btn--sm"
                          data-pr-review-open-doc={rev.docKey}
                          onClick={() => openDocPage(rev.docKey!)}
                        >
                          查原卷
                        </button>
                      ) : '—'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="pr-section-card">
            <div className="pr-section-head">
              <h2 className="pr-section-title">核心专利卡位与防规避总览</h2>
              <div className="pr-filter-group" role="group" aria-label="按课题筛选专利">
                <button
                  type="button"
                  className={`pr-pill ${patentTopicFilter === 'ALL' ? 'pr-pill--active' : ''}`}
                  onClick={() => setPatentTopicFilter('ALL')}
                >
                  全部课题
                </button>
                {overview.topics.map((t) => (
                  <button
                    key={t.topicKey}
                    type="button"
                    className={`pr-pill ${patentTopicFilter === t.topicKey ? 'pr-pill--active' : ''}`}
                    onClick={() => setPatentTopicFilter(t.topicKey)}
                  >
                    {t.title}
                  </button>
                ))}
              </div>
            </div>
            {filteredPatents.length === 0 ? (
              <div className="pr-positioning">当前筛选条件下暂无专利卡位记录。</div>
            ) : (
              <div className="pr-patent-grid">
                {filteredPatents.map((pat) => (
                  <div key={pat.id} className="pr-patent-card">
                    <div className="pr-card-top">
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{pat.title}</div>
                      <span className="pr-tag pr-tag--brand">{pat.status || '已卡位'}</span>
                    </div>
                    <div className="pr-crumb-text">
                      {pat.code ? `${pat.code} · ` : ''}{pat.topicTitle || pat.topicKey}
                    </div>
                    {pat.filingWindow && <div className="pr-positioning">申请窗口：{pat.filingWindow}</div>}
                    {pat.ftoSummary && <div className="pr-positioning">实施分析：{pat.ftoSummary}</div>}
                    {pat.claimFocus && <div className="pr-positioning">卡位焦点：{pat.claimFocus}</div>}
                    {pat.avoidanceNote && <div className="pr-positioning">防规避要点：{pat.avoidanceNote}</div>}
                    {pat.docKey && (
                      <div style={{ marginTop: 4 }}>
                        <button
                          type="button"
                          className="pr-btn pr-btn--sm"
                          data-pr-patent-open-doc={pat.docKey}
                          onClick={() => openDocPage(pat.docKey!)}
                        >
                          查看交底原件
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <TopicQuickDrawer
        topic={previewTopic}
        onClose={() => setPreviewTopic(null)}
        onOpenDetailPage={openTopicPage}
      />
      <DocQuickDrawer
        apiClient={apiClient}
        doc={previewDoc}
        onClose={() => setPreviewDoc(null)}
        onOpenReaderPage={openDocPage}
      />
    </section>
  );
}
