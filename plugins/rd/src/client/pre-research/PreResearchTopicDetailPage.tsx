import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { ArrowLeft, Download, ExternalLink, FileText, Lock, RefreshCw } from 'lucide-react';
import {
  buildPreResearchDownloadUrl,
  fetchPreResearchTopicDetail,
  formatBytesCompact,
  type PreResearchTopicDetailData,
} from './preResearchApi';

export interface PreResearchTopicDetailPageProps {
  topicKey: string;
  apiClient?: APIClientLike | null;
  onBack: () => void;
  onOpenDoc: (docKey: string) => void;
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

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const d of detail?.documents ?? []) {
      if (d.category) set.add(d.category);
    }
    return ['ALL', ...Array.from(set)];
  }, [detail?.documents]);

  const filteredDocs = useMemo(() => {
    const docs = detail?.documents ?? [];
    if (selectedCategory === 'ALL') return docs;
    return docs.filter((d) => d.category === selectedCategory);
  }, [detail?.documents, selectedCategory]);

  return (
    <WorkbenchPage as="section" className="pr-reader-shell" data-pr-topic-detail-page="true" data-topic-key={topicKey}>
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
            {/* 1. 课题定位与 5 步成熟度路线条 */}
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

            {/* 2. 全量关键实测/签核/概念边界宽幅指标矩阵 */}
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

            {/* 3. 课题专属原始资料清单 */}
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
                      <div role="gridcell">{doc.category}</div>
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
                        <a
                          className="pr-btn pr-btn--sm"
                          href={buildPreResearchDownloadUrl(doc.docKey)}
                          download
                        >
                          <Download size={12} aria-hidden="true" />
                          下载原件
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 4. 多席盲审收敛结论与专利卡位卡片 */}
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
          </>
        ) : null}
      </div>
    </WorkbenchPage>
  );
}
