import React from 'react';
import type { PreResearchOverviewData } from './preResearchApi';

export interface PreResearchReviewsPatentsTabProps {
  overview: PreResearchOverviewData;
  filteredPatents: PreResearchOverviewData['patents'];
  patentFilterBar: React.ReactNode;
  onOpenDoc: (docKey: string) => void;
}

export function PreResearchReviewsPatentsTab({
  overview,
  filteredPatents,
  patentFilterBar,
  onOpenDoc,
}: PreResearchReviewsPatentsTabProps) {
  return (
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

      <div className="pr-section-card">
        <div className="pr-section-head">
          <h2 className="pr-section-title">核心专利卡位与防规避总览</h2>
          {patentFilterBar}
        </div>
        {filteredPatents.length === 0 ? (
          <div className="pr-positioning">当前筛选条件下暂无专利卡位记录。</div>
        ) : (
          <div className="pr-patent-grid">
            {filteredPatents.map((pat) => {
              const statusLabel = pat.status || '已卡位';
              return (
                <div key={pat.id} className="pr-patent-card">
                  <div className="pr-card-top min-w-0 gap-2" style={{ minWidth: 0, gap: 8 }}>
                    <div className="min-w-0" style={{ fontWeight: 600, fontSize: 14, minWidth: 0, flex: '1 1 auto' }}>{pat.title}</div>
                    <span
                      className="pr-tag pr-tag--brand max-w-[45%] truncate"
                      title={statusLabel}
                      style={{ maxWidth: '45%', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', flexShrink: 0 }}
                    >
                      {statusLabel}
                    </span>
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
                        onClick={() => onOpenDoc(pat.docKey!)}
                      >
                        查看交底原件
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
