import { DownloadOriginal, HtmlPreview } from './PreResearchFile';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { ArrowLeft, ExternalLink, FileText, Lock, RefreshCw } from 'lucide-react';
import { RdSelect } from '../ui/RdSelect';
import { TabList } from '../ui/TabList';
import {
  fetchPreResearchDocumentMeta,
  fetchPreResearchTopicDetail,
  formatBytesCompact,
  getPreResearchCategoryPriority,
  mapPreResearchCategoryLabel,
  sortPreResearchDocuments,
  type PreResearchDocumentItem,
  type PreResearchDocumentMeta,
  type PreResearchTopicDetailData,
} from './preResearchApi';
import { PreResearchMarkdown } from './PreResearchMarkdown';

export type PreResearchTopicDetailTab = 'report' | 'progress' | 'docs';

const TOPIC_DETAIL_TABS: ReadonlyArray<{ key: PreResearchTopicDetailTab; label: string }> = [
  { key: 'report', label: '可行性报告' },
  { key: 'progress', label: '进展与盲审' },
  { key: 'docs', label: '原始资料' },
];

export interface PreResearchTopicDetailPageProps {
  topicKey: string;
  apiClient?: APIClientLike | null;
  onBack: () => void;
  onOpenDoc: (docKey: string) => void;
}

function isMarkdownDoc(doc: PreResearchDocumentItem): boolean {
  const fmt = doc.format.toLowerCase();
  return !doc.isBinary && (fmt === 'md' || fmt === 'markdown');
}

function isHtmlDoc(doc: PreResearchDocumentItem): boolean {
  return doc.isInlineHtml === true || doc.format.toLowerCase() === 'html';
}

function htmlReportRank(doc: PreResearchDocumentItem): number {
  const cat = mapPreResearchCategoryLabel(doc.category);
  if (cat === '可行性研究报告') return 0;
  if (cat === '交互总书' || doc.rawCategory?.toLowerCase() === 'html_explainer') return 1;
  return 2;
}

export function selectPrimaryReportDocs(docs: readonly PreResearchDocumentItem[]): PreResearchDocumentItem[] {
  const htmlCandidates = docs
    .filter((doc) => {
      if (!isHtmlDoc(doc)) return false;
      const cat = mapPreResearchCategoryLabel(doc.category);
      return (
        cat === '可行性研究报告' ||
        cat === '交互总书' ||
        doc.rawCategory?.toLowerCase() === 'html_explainer' ||
        doc.isInlineHtml === true
      );
    })
    .sort((a, b) => htmlReportRank(a) - htmlReportRank(b));

  const mdFeasibility = docs.filter(
    (doc) => isMarkdownDoc(doc) && mapPreResearchCategoryLabel(doc.category) === '可行性研究报告',
  );
  const mdConcept = docs.filter(
    (doc) => isMarkdownDoc(doc) && mapPreResearchCategoryLabel(doc.category) === '单品构想书',
  );
  const prioritized = [...htmlCandidates, ...mdFeasibility, ...mdConcept];
  if (prioritized.length > 0) return prioritized;

  return docs.filter((doc) => isMarkdownDoc(doc));
}

function InlineMarkdownReport({
  doc,
  apiClient,
}: {
  doc: PreResearchDocumentItem;
  apiClient?: APIClientLike | null;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [meta, setMeta] = useState<PreResearchDocumentMeta | null>(null);
  const [attempt, retry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setMeta(null);
    void fetchPreResearchDocumentMeta(doc.docKey, apiClient)
      .then((data) => {
        if (active) setMeta(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '加载报告正文失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [doc.docKey, apiClient, attempt]);

  if (loading && !meta) {
    return <div className="pr-empty-box" role="status">正在加载可行性报告正文…</div>;
  }
  if (error && !meta) {
    return (
      <div className="pr-empty-box" role="alert">
        <div>报告加载失败：{error}</div>
        <button type="button" className="pr-btn pr-btn--sm" style={{ marginTop: 12 }} onClick={() => retry((n) => n + 1)}>
          重试
        </button>
      </div>
    );
  }
  return <PreResearchMarkdown content={meta?.content || doc.summary || ''} showToc />;
}

function metricStatusTagClass(status?: string): string {
  const s = (status ?? '').toLowerCase();
  if (s.includes('signoff') || s.includes('签核') || s.includes('passed') || s.includes('达标')) return 'pr-tag pr-tag--ok';
  if (s.includes('measured') || s.includes('实测')) return 'pr-tag pr-tag--brand';
  if (s.includes('concept') || s.includes('概念') || s.includes('warn') || s.includes('边界')) return 'pr-tag pr-tag--warn';
  return 'pr-tag pr-tag--info';
}

function metricStatusText(status?: string, label?: string): string {
  if (label) return label;
  const s = (status ?? '').toLowerCase();
  if (s === 'measured') return '实测';
  if (s === 'signoff') return '签核';
  if (s === 'concept') return '概念边界';
  if (s === 'passed') return '已达标';
  if (s === 'warning') return '边界关注';
  return status || '实测';
}

export function PreResearchTopicDetailPage({
  topicKey,
  apiClient,
  onBack,
  onOpenDoc,
}: PreResearchTopicDetailPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detail, setDetail] = useState<PreResearchTopicDetailData | null>(null);
  const [activeTab, setActiveTab] = useState<PreResearchTopicDetailTab>('report');
  const [selectedReportKey, setSelectedReportKey] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchPreResearchTopicDetail(topicKey, apiClient);
      setDetail(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载课题详情失败');
    } finally {
      setLoading(false);
    }
  }, [topicKey, apiClient]);

  useEffect(() => {
    void load();
  }, [load]);

  const sortedDocs = useMemo(
    () => sortPreResearchDocuments(detail?.documents ?? []),
    [detail?.documents],
  );

  const primaryReports = useMemo(
    () => selectPrimaryReportDocs(sortedDocs),
    [sortedDocs],
  );

  const activeReport = useMemo(() => {
    if (primaryReports.length === 0) return null;
    return primaryReports.find((d) => d.docKey === selectedReportKey) ?? primaryReports[0]!;
  }, [primaryReports, selectedReportKey]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const d of sortedDocs) {
      const label = mapPreResearchCategoryLabel(d.category);
      if (label) set.add(label);
    }
    const sorted = Array.from(set).sort(
      (a, b) => getPreResearchCategoryPriority(a) - getPreResearchCategoryPriority(b),
    );
    return ['ALL', ...sorted];
  }, [sortedDocs]);

  const filteredDocs = useMemo(() => {
    if (selectedCategory === 'ALL') return sortedDocs;
    return sortedDocs.filter((d) => mapPreResearchCategoryLabel(d.category) === selectedCategory);
  }, [sortedDocs, selectedCategory]);

  return (
    <WorkbenchPage as="section" className="pr-reader-shell" data-pr-topic-detail-page="true" data-topic-key={topicKey} data-pr-detail-tab={activeTab}>
      <div className="pr-breadcrumb-bar">
        <div className="pr-breadcrumb-left">
          <button
            type="button"
            className="pr-btn pr-btn--sm"
            data-pr-back-workbench="true"
            onClick={onBack}
          >
            <ArrowLeft size={14} aria-hidden="true" />
            返回技术预研
          </button>
          <span className="pr-crumb-text">技术预研</span>
          <span className="pr-crumb-sep">/</span>
          <span className="pr-crumb-current">{detail?.topic.title || topicKey}</span>
          {detail?.topic.trl && <span className="pr-tag pr-tag--brand">{detail.topic.trl}</span>}
          {detail?.topic.stage && <span className="pr-tag">{detail.topic.stage}</span>}
        </div>
        <div className="pr-header-right">
          <span className="pr-tag pr-tag--brand">
            <Lock size={12} aria-hidden="true" />
            仅授权负责人可见
          </span>
          <button
            type="button"
            className="pr-btn pr-btn--sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={13} aria-hidden="true" />
            刷新
          </button>
        </div>
      </div>

      <div className="pr-detail-body">
        {loading && !detail ? (
          <div className="pr-empty-box" role="status">正在加载课题全量详情…</div>
        ) : error && !detail ? (
          <div className="pr-empty-box" role="alert">
            <div>加载失败：{error}</div>
            <button type="button" className="pr-btn pr-btn--sm" style={{ marginTop: 12 }} onClick={() => void load()}>
              重试
            </button>
          </div>
        ) : detail ? (
          <>
            <div className="pr-tabs-bar">
              <TabList className="pr-tabs-list" aria-label="课题详情视图" data-pr-topic-tabs="true">
                {TOPIC_DETAIL_TABS.map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.key}
                    className="pr-tab-btn"
                    data-pr-topic-tab={tab.key}
                    data-state={activeTab === tab.key ? 'active' : 'inactive'}
                    onClick={() => setActiveTab(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </TabList>
              <div className="pr-badges">
                <span className="pr-tag pr-tag--brand">{detail.topic.domainLabel}</span>
                <span className="pr-tag">{detail.topic.trl}</span>
                <span className="pr-status-dot-wrap">
                  <span
                    className={`pr-status-dot ${
                      detail.topic.statusTone === 'warn'
                        ? 'pr-status-dot--warn'
                        : detail.topic.statusTone === 'muted'
                          ? 'pr-status-dot--muted'
                          : ''
                    }`}
                  />
                  {detail.topic.statusLabel}
                </span>
              </div>
            </div>

            {/* 页签 1 · 可行性报告（默认首屏） */}
            {activeTab === 'report' && (
              <div data-pr-topic-report-panel="true">
                {!activeReport ? (
                  <div className="pr-empty-box" data-pr-report-empty="true">
                    暂无可行性报告文档，请切换至「原始资料」查看其他受控文件。
                  </div>
                ) : (
                  <div className="pr-report-shell">
                    <div className="pr-report-bar">
                      <div className="pr-report-bar-left">
                        {primaryReports.length > 1 ? (
                          <span data-pr-report-selector="true">
                            <RdSelect
                              className="pr-report-select"
                              aria-label="切换主报告"
                              value={activeReport.docKey}
                              options={primaryReports.map((doc) => ({
                                value: doc.docKey,
                                label: `${mapPreResearchCategoryLabel(doc.category)} · ${doc.title}`,
                              }))}
                              onValueChange={(next) => setSelectedReportKey(next)}
                            />
                          </span>
                        ) : (
                          <div className="pr-report-title-wrap">
                            <span className="pr-tag pr-tag--brand">
                              {mapPreResearchCategoryLabel(activeReport.category)}
                            </span>
                            <span className="pr-report-title">{activeReport.title}</span>
                          </div>
                        )}
                        <span className="pr-tag">{activeReport.format.toUpperCase()}</span>
                        {activeReport.version && <span className="pr-tag">{activeReport.version}</span>}
                      </div>
                      <div className="pr-report-bar-actions">
                        <button
                          type="button"
                          className="pr-btn pr-btn--primary pr-btn--sm"
                          data-pr-report-fullscreen="true"
                          onClick={() => onOpenDoc(activeReport.docKey)}
                        >
                          <ExternalLink size={12} aria-hidden="true" />
                          独立全屏
                        </button>
                        <DownloadOriginal doc={activeReport} apiClient={apiClient} />
                      </div>
                    </div>

                    {isHtmlDoc(activeReport) ? (
                      <div className="pr-report-iframe-host" data-pr-report-html="true">
                        <HtmlPreview key={activeReport.docKey} doc={activeReport} apiClient={apiClient} />
                      </div>
                    ) : (
                      <div className="pr-report-md-host" data-pr-report-md="true">
                        <InlineMarkdownReport key={activeReport.docKey} doc={activeReport} apiClient={apiClient} />
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* 页签 2 · 进展与盲审 */}
            {activeTab === 'progress' && (
              <div data-pr-topic-progress-panel="true">
                <div className="pr-section-card" data-pr-topic-roadmap="true">
                  <div className="pr-section-head">
                    <h2 className="pr-section-title">课题定位与成熟度路线</h2>
                    <div className="pr-badges">
                      <span className="pr-tag pr-tag--brand">{detail.topic.domainLabel}</span>
                      <span className="pr-tag">{detail.topic.trl}</span>
                      <span className="pr-status-dot-wrap">
                        <span
                          className={`pr-status-dot ${
                            detail.topic.statusTone === 'warn'
                              ? 'pr-status-dot--warn'
                              : detail.topic.statusTone === 'muted'
                                ? 'pr-status-dot--muted'
                                : ''
                          }`}
                        />
                        {detail.topic.statusLabel}
                      </span>
                    </div>
                  </div>
                  <p className="pr-positioning">{detail.topic.positioning || '暂无定位描述。'}</p>
                  <div className="pr-roadmap-steps">
                    {detail.roadmapSteps.slice(0, 5).map((step) => (
                      <div
                        key={step.step}
                        className={`pr-step-card ${
                          step.status === 'done'
                            ? 'pr-step-card--done'
                            : step.status === 'current'
                              ? 'pr-step-card--current'
                              : ''
                        }`}
                      >
                        <span className="pr-step-num">STEP {step.step}</span>
                        <span className="pr-step-label">{step.label}</span>
                        {step.note && <span className="pr-step-note">{step.note}</span>}
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pr-section-card" data-pr-topic-metrics="true">
                  <div className="pr-section-head">
                    <h2 className="pr-section-title">全量关键指标矩阵</h2>
                    <span className="pr-crumb-text">共 {detail.metrics.length} 项指标</span>
                  </div>
                  {detail.metrics.length === 0 ? (
                    <div className="pr-positioning">暂无指标数据。</div>
                  ) : (
                    <div className="pr-grid-table" role="grid" aria-label="关键指标矩阵">
                      <div className="pr-grid-head pr-grid-metrics" role="row">
                        <div role="columnheader">指标名称</div>
                        <div role="columnheader">当前值</div>
                        <div role="columnheader">目标边界</div>
                        <div role="columnheader">状态类型</div>
                        <div role="columnheader">说明</div>
                      </div>
                      {detail.metrics.map((m, idx) => (
                        <div key={idx} className="pr-grid-row pr-grid-metrics" role="row">
                          <div role="gridcell" style={{ fontWeight: 500 }}>{m.label}</div>
                          <div role="gridcell" style={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{m.value}</div>
                          <div role="gridcell" style={{ fontVariantNumeric: 'tabular-nums' }}>{m.target || '—'}</div>
                          <div role="gridcell">
                            <span className={metricStatusTagClass(m.status)}>
                              {metricStatusText(m.status, m.statusLabel)}
                            </span>
                          </div>
                          <div role="gridcell">{m.note || '—'}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pr-section-card" data-pr-topic-reviews="true">
                  <div className="pr-section-head">
                    <h2 className="pr-section-title">多席盲审收敛结论</h2>
                  </div>
                  {detail.reviews.length === 0 ? (
                    <div className="pr-positioning">暂无盲审收敛记录。</div>
                  ) : (
                    <div className="pr-grid-table" role="grid" aria-label="课题盲审收敛台账">
                      <div className="pr-grid-head pr-grid-reviews" role="row">
                        <div role="columnheader">评审议题</div>
                        <div role="columnheader">席位与日期</div>
                        <div role="columnheader">结论</div>
                        <div role="columnheader">收敛要点</div>
                        <div role="columnheader">原卷</div>
                      </div>
                      {detail.reviews.map((rev) => (
                        <div key={rev.id} className="pr-grid-row pr-grid-reviews" role="row">
                          <div role="gridcell" style={{ fontWeight: 500 }}>{rev.title}</div>
                          <div role="gridcell">{rev.panelLabel || rev.reviewedAt || '多席盲审'}</div>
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
                                onClick={() => onOpenDoc(rev.docKey!)}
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

                <div className="pr-section-card" data-pr-topic-patents="true">
                  <div className="pr-section-head">
                    <h2 className="pr-section-title">核心专利卡位与防规避</h2>
                  </div>
                  {detail.patents.length === 0 ? (
                    <div className="pr-positioning">暂无专利卡位记录。</div>
                  ) : (
                    <div className="pr-patent-grid">
                      {detail.patents.map((pat) => (
                        <div key={pat.id} className="pr-patent-card">
                          <div className="pr-card-top">
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{pat.title}</div>
                            <span className="pr-tag pr-tag--brand">{pat.status || '已卡位'}</span>
                          </div>
                          {pat.code && <div className="pr-crumb-text">编号：{pat.code}</div>}
                          {pat.filingWindow && <div className="pr-positioning">申请窗口：{pat.filingWindow}</div>}
                          {pat.ftoSummary && <div className="pr-positioning">实施分析：{pat.ftoSummary}</div>}
                          {pat.claimFocus && <div className="pr-positioning">核心权项：{pat.claimFocus}</div>}
                          {pat.avoidanceNote && <div className="pr-positioning">防规避策略：{pat.avoidanceNote}</div>}
                          {pat.docKey && (
                            <div style={{ marginTop: 4 }}>
                              <button
                                type="button"
                                className="pr-btn pr-btn--sm"
                                onClick={() => onOpenDoc(pat.docKey!)}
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

            {/* 页签 3 · 原始资料 */}
            {activeTab === 'docs' && (
              <div className="pr-section-card" data-pr-topic-docs="true">
                <div className="pr-section-head">
                  <h2 className="pr-section-title">课题专属原始资料</h2>
                  <div className="pr-filter-group">
                    {categories.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        className={`pr-pill ${selectedCategory === cat ? 'pr-pill--active' : ''}`}
                        onClick={() => setSelectedCategory(cat)}
                      >
                        {cat === 'ALL' ? '全部分类' : cat}
                      </button>
                    ))}
                  </div>
                </div>
                {filteredDocs.length === 0 ? (
                  <div className="pr-positioning">当前分类下暂无原始资料。</div>
                ) : (
                  <div className="pr-grid-table" role="grid" aria-label="课题原始资料清单">
                    <div className="pr-grid-head pr-grid-docs" role="row">
                      <div role="columnheader">文档标题</div>
                      <div role="columnheader">分类</div>
                      <div role="columnheader">格式与版本</div>
                      <div role="columnheader">体积与校验</div>
                      <div role="columnheader">操作</div>
                    </div>
                    {filteredDocs.map((doc) => (
                      <div key={doc.docKey} className="pr-grid-row pr-grid-docs" role="row">
                        <div role="gridcell">
                          <div style={{ fontWeight: 500, display: 'flex', alignItems: 'center', gap: 6 }}>
                            <FileText size={14} aria-hidden="true" />
                            <span>{doc.title}</span>
                          </div>
                          {doc.summary && <div className="pr-crumb-text" style={{ marginTop: 2 }}>{doc.summary}</div>}
                        </div>
                        <div role="gridcell">{mapPreResearchCategoryLabel(doc.category)}</div>
                        <div role="gridcell">
                          <span className="pr-tag">{doc.format.toUpperCase()}</span>
                          {doc.version && <span style={{ marginLeft: 6, fontSize: 12 }}>{doc.version}</span>}
                        </div>
                        <div role="gridcell" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {formatBytesCompact(doc.sizeBytes, doc.sizeLabel)}
                        </div>
                        <div role="gridcell" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className="pr-btn pr-btn--primary pr-btn--sm"
                            onClick={() => onOpenDoc(doc.docKey)}
                          >
                            <ExternalLink size={12} aria-hidden="true" />
                            独立阅读页
                          </button>
                          <DownloadOriginal doc={doc} apiClient={apiClient} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </WorkbenchPage>
  );
}
