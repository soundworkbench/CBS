import { DownloadOriginal, HtmlPreview } from './PreResearchFile';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import {
  PropertyGrid,
  RecordDetailLayout,
  RelatedRecordsSection,
  type RecordDetailTab,
} from '@soundworkbench/workbench-kit';
import { ArrowLeft, ExternalLink, FileText, Lock, RefreshCw } from 'lucide-react';
import { RdSelect } from '../ui/RdSelect';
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
  const detailHostRef = useRef<HTMLDivElement | null>(null);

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

  useLayoutEffect(() => {
    const host = detailHostRef.current;
    if (!host) return;
    const backBtn = host.querySelector<HTMLButtonElement>('.sw-rc-identity button');
    if (backBtn) backBtn.setAttribute('data-pr-back-workbench', 'true');
    for (const tab of TOPIC_DETAIL_TABS) {
      const trigger = host.querySelector<HTMLButtonElement>(`.sw-rc-activity [data-slot="tabs-trigger"][data-value="${tab.key}"]`);
      if (trigger) {
        trigger.setAttribute('data-pr-topic-tab', tab.key);
        trigger.setAttribute('data-state', activeTab === tab.key ? 'active' : 'inactive');
      }
    }
  }, [detail, activeTab]);

  if (!detail) {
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
            <span className="pr-crumb-current">{topicKey}</span>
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
          {loading ? (
            <div className="pr-empty-box" role="status">正在加载课题全量详情…</div>
          ) : error ? (
            <div className="pr-empty-box" role="alert">
              <div>加载失败：{error}</div>
              <button type="button" className="pr-btn pr-btn--sm" style={{ marginTop: 12 }} onClick={() => void load()}>
                重试
              </button>
            </div>
          ) : null}
        </div>
      </WorkbenchPage>
    );
  }

  const reportContent = (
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
  );

  const progressContent = (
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
  );

  const docsContent = (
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
  );

  const detailTabs: RecordDetailTab[] = [
    { id: 'report', label: '可行性报告', content: reportContent },
    { id: 'progress', label: '进展与盲审', content: progressContent },
    { id: 'docs', label: '原始资料', content: docsContent },
  ];

  const detailProperties = [
    {
      id: 'topic-summary',
      title: '课题摘要',
      content: (
        <PropertyGrid
          columns={1}
          items={[
            { id: 'domain', label: '技术领域', value: detail.topic.domainLabel },
            { id: 'trl', label: '成熟度', value: detail.topic.trl },
            { id: 'stage', label: '当前阶段', value: detail.topic.stage || '—' },
            { id: 'docs', label: '原始资料', value: `${sortedDocs.length} 份`, tabular: true },
            { id: 'reviews', label: '盲审记录', value: `${detail.reviews.length} 条`, tabular: true },
            { id: 'patents', label: '专利卡位', value: `${detail.patents.length} 项`, tabular: true },
          ]}
        />
      ),
    },
    ...(detail.metrics.length > 0
      ? [{
          id: 'topic-metrics',
          title: '核心指标',
          content: (
            <PropertyGrid
              columns={1}
              items={detail.metrics.slice(0, 4).map((m, i) => ({
                id: `metric-${i}`,
                label: m.label,
                value: m.value,
                tabular: true,
              }))}
            />
          ),
        }]
      : []),
  ];

  const relatedPanel = (
    <>
      <RelatedRecordsSection
        title="受控资料"
        count={sortedDocs.length}
        emptyText="暂无受控资料"
        items={sortedDocs.slice(0, 6).map((doc) => ({
          id: doc.docKey,
          code: doc.format.toUpperCase(),
          title: doc.title,
          meta: [mapPreResearchCategoryLabel(doc.category), doc.version].filter(Boolean).join(' · '),
          onClick: () => onOpenDoc(doc.docKey),
        }))}
      />
      <RelatedRecordsSection
        title="多席盲审"
        count={detail.reviews.length}
        emptyText="暂无盲审记录"
        items={detail.reviews.slice(0, 4).map((rev) => ({
          id: rev.id,
          title: rev.title,
          meta: rev.panelLabel || rev.reviewedAt || '多席盲审',
          status: {
            label: rev.verdict,
            tone: rev.verdictTone === 'ok' ? 'ok' : rev.verdictTone === 'warn' ? 'warn' : 'info',
          },
          onClick: rev.docKey ? () => onOpenDoc(rev.docKey!) : () => setActiveTab('progress'),
        }))}
      />
      <RelatedRecordsSection
        title="专利卡位"
        count={detail.patents.length}
        emptyText="暂无专利卡位"
        items={detail.patents.slice(0, 4).map((pat) => ({
          id: pat.id,
          code: pat.code,
          title: pat.title,
          meta: pat.filingWindow || pat.status || '已卡位',
          onClick: pat.docKey ? () => onOpenDoc(pat.docKey!) : () => setActiveTab('progress'),
        }))}
      />
    </>
  );

  return (
    <WorkbenchPage as="section" className="pr-reader-shell" data-pr-topic-detail-page="true" data-topic-key={topicKey} data-pr-detail-tab={activeTab}>
      <div ref={detailHostRef} data-pr-topic-tabs="true">
        <RecordDetailLayout
          code={detail.topic.topicKey || topicKey}
          title={detail.topic.title || topicKey}
          subtitle={
            <div className="pr-badges">
              <span className="pr-tag pr-tag--brand">{detail.topic.domainLabel}</span>
              {detail.topic.stage && <span className="pr-tag">{detail.topic.stage}</span>}
              <span className="pr-tag pr-tag--brand">
                <Lock size={12} aria-hidden="true" />
                仅授权负责人可见
              </span>
            </div>
          }
          status={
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
          }
          metric={detail.topic.trl || detail.topic.stage || ''}
          backLabel="返回技术预研"
          onBack={onBack}
          actions={
            <>
              <button
                type="button"
                className="pr-btn pr-btn--sm"
                onClick={() => void load()}
                disabled={loading}
              >
                <RefreshCw size={13} aria-hidden="true" />
                刷新
              </button>
              {activeReport && (
                <button
                  type="button"
                  className="pr-btn pr-btn--primary pr-btn--sm"
                  onClick={() => onOpenDoc(activeReport.docKey)}
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  全屏阅读
                </button>
              )}
            </>
          }
          properties={detailProperties}
          tabs={detailTabs}
          activeTab={activeTab}
          onTabChange={(id) => setActiveTab(id as PreResearchTopicDetailTab)}
          related={relatedPanel}
          alertCount={detail.reviews.filter((r) => r.verdictTone === 'warn').length}
        />
      </div>
    </WorkbenchPage>
  );
}
