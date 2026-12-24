import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  InlineStatusSelect,
  RecordDetailLayout,
  type RecordDetailTab,
} from '@soundworkbench/workbench-kit';
import {
  Button,
  StatusPill,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import { isClosed, type DealStage } from '../../shared/deal-domain';
import {
  fetchDealDetail,
  fetchDealTimeline,
  type DealDetailResponse,
  type DealMetadata,
  type DealRecord,
  type DealTimelineEntry,
} from '../api';
import {
  CONTROL_LEVEL_LABELS,
  DEAL_STAGE_LABELS,
  DEAL_STAGE_TONES,
  formatDealAccountLabel,
  formatDealMoney,
  formatDealOwnerLabel,
  formatExpectedMonth,
  hasDealAction,
} from '../deal-helpers';
import { formatProductLineLabel } from '../lead-helpers';
import { DealDetailContent } from './DealDetailContent';

export interface DealFullDetailPanelProps {
  dealId: string;
  metadata: DealMetadata;
  readOnly: boolean;
  onBack(): void;
  onRequestStageChange(deal: DealRecord, toStage: DealStage): void;
  onRequestReopen(deal: DealRecord): void;
  onDealMutated(updated?: DealRecord): void;
}

export function DealFullDetailPanel({
  dealId,
  metadata,
  readOnly,
  onBack,
  onRequestStageChange,
  onRequestReopen,
  onDealMutated,
}: DealFullDetailPanelProps) {
  const [detail, setDetail] = useState<DealDetailResponse | null>(null);
  const [timeline, setTimeline] = useState<DealTimelineEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [aiFactorsOpen, setAiFactorsOpen] = useState(false);
  const seqRef = useRef(0);

  useEffect(() => {
    setAiFactorsOpen(false);
  }, [dealId]);

  useEffect(() => {
    const seq = ++seqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    Promise.all([
      fetchDealDetail(dealId, controller.signal),
      fetchDealTimeline({ dealId }, controller.signal).catch(() => ({
        accountId: '',
        dealId,
        items: [],
      })),
    ])
      .then(([detailRes, timelineRes]) => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setDetail(detailRes);
        setTimeline(timelineRes.items);
      })
      .catch(err => {
        if (controller.signal.aborted || seq !== seqRef.current) return;
        setLoadError(err instanceof Error ? err.message : '加载完整详情失败');
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [dealId, reloadTick]);

  if (loading && !detail) {
    return <WorkbenchLoading message="正在加载商机完整详情…" />;
  }
  if (loadError || !detail) {
    return (
      <WorkbenchError
        message={loadError ?? '未找到商机详情'}
        retryLabel="重试"
        onRetry={() => setReloadTick(t => t + 1)}
      />
    );
  }

  const { deal } = detail;
  const closed = isClosed(deal.stage);
  const canStage = !readOnly && hasDealAction(metadata, 'deal.stage');
  const canReopen = !readOnly && hasDealAction(metadata, 'deal.reopen');
  const openBlockers = detail.blockers.filter(b => b.status === 'open');

  const stageOptions = [deal.stage, ...detail.transitions]
    .filter((val, idx, arr) => arr.indexOf(val) === idx)
    .map(stage => ({
      value: stage,
      label: DEAL_STAGE_LABELS[stage],
      tone: DEAL_STAGE_TONES[stage],
    }));

  const tabs: RecordDetailTab[] = [
    {
      id: 'timeline',
      label: '共享时间轴',
      count: timeline.length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="timeline"
          onReload={() => {
            setReloadTick(t => t + 1);
            onDealMutated();
          }}
          onDealPatched={patched => onDealMutated(patched)}
        />
      ),
    },
    {
      id: 'comments',
      label: '内部评论',
      count: timeline.filter(item => item.source === 'note').length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="comments"
          onReload={() => {
            setReloadTick(t => t + 1);
            onDealMutated();
          }}
          onDealPatched={patched => onDealMutated(patched)}
        />
      ),
    },
    {
      id: 'items',
      label: '产品与卡点',
      count: detail.items.length + detail.blockers.length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="items-blockers"
          onReload={() => {
            setReloadTick(t => t + 1);
            onDealMutated();
          }}
          onDealPatched={patched => onDealMutated(patched)}
        />
      ),
    },
    {
      id: 'contacts',
      label: '关联联系人',
      count: detail.contacts.length,
      content: (
        <DealDetailContent
          detail={detail}
          timeline={timeline}
          metadata={metadata}
          readOnly={readOnly}
          sections="contacts"
          onReload={() => {
            setReloadTick(t => t + 1);
            onDealMutated();
          }}
          onDealPatched={patched => onDealMutated(patched)}
        />
      ),
    },
  ];

  return (
    <div className="sw-crm-full-detail-shell" data-testid="deal-full-detail">
      <RecordDetailLayout
        code={deal.dealCode}
        title={deal.name}
        subtitle={`${formatDealAccountLabel(deal)} · ${formatDealOwnerLabel(deal)}`}
        status={
          closed ? (
            <StatusPill tone={DEAL_STAGE_TONES[deal.stage]}>
              {DEAL_STAGE_LABELS[deal.stage]}
            </StatusPill>
          ) : (
            <InlineStatusSelect<DealStage>
              label="切换商机阶段"
              value={deal.stage}
              options={stageOptions}
              readOnly={!canStage}
              onValueChange={next => onRequestStageChange(deal, next)}
            />
          )
        }
        metric={
          <span className="sw-crm-num">
            {formatDealMoney(deal.amount)}（加权 {formatDealMoney(deal.weightedAmount)}）
          </span>
        }
        actions={
          closed && canReopen ? (
            <Button type="button" size="sm" variant="outline" onClick={() => onRequestReopen(deal)}>
              特批重启
            </Button>
          ) : undefined
        }
        onBack={onBack}
        backLabel="返回商机列表"
        properties={[
          {
            id: 'meta',
            title: '核心属性',
            content: (
              <div className="sw-crm-stack">
                <dl className="sw-crm-kv-grid">
                  <div className="sw-crm-kv-item">
                    <dt>预计结单</dt>
                    <dd className="sw-crm-num">{formatExpectedMonth(deal.expectedEndDate)}</dd>
                  </div>
                  <div className="sw-crm-kv-item">
                    <dt>本阶段停留</dt>
                    <dd className="sw-crm-num">{deal.health?.stageWorkdays ?? 0} 天</dd>
                  </div>
                  <div className="sw-crm-kv-item">
                    <dt>控制级别</dt>
                    <dd>{CONTROL_LEVEL_LABELS[deal.controlLevel]}</dd>
                  </div>
                  <div className="sw-crm-kv-item">
                    <dt>产品线</dt>
                    <dd>{formatProductLineLabel(deal.productLine)}</dd>
                  </div>
                </dl>
                <div className="sw-crm-ai-factors-section" data-testid="deal-ai-factors">
                  <button
                    type="button"
                    className="sw-crm-ai-factors-trigger"
                    aria-expanded={aiFactorsOpen}
                    onClick={() => setAiFactorsOpen(prev => !prev)}
                  >
                    <span className="sw-crm-ai-factors-title">
                      {aiFactorsOpen ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
                      <span>AI 评分因子</span>
                    </span>
                    <StatusPill tone="info">
                      <span className="sw-crm-num">{deal.aiScore} 分</span>
                    </StatusPill>
                  </button>
                  {aiFactorsOpen && (
                    <ul className="sw-crm-factor-list">
                      {deal.aiScoreFactors.map(factor => (
                        <li key={factor.key} className="sw-crm-factor-item">
                          <span>
                            {factor.label}（{factor.reason}）
                          </span>
                          <strong className="sw-crm-num sw-crm-factor-score">
                            {factor.points}/{factor.weight}
                          </strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ),
          },
        ]}
        tabs={tabs}
        alertCount={openBlockers.length}
        related={
          <div className="sw-crm-stack">
            <div className="sw-crm-surface">
              <strong>归属客户</strong>
              <p className="sw-crm-summary-text">{formatDealAccountLabel(deal)}</p>
            </div>
            <div className="sw-crm-surface">
              <strong>活跃跨部门卡点（{openBlockers.length}）</strong>
              {openBlockers.length === 0 ? (
                <p className="sw-crm-cell-sub">暂无活跃卡点</p>
              ) : (
                <ul className="sw-crm-factor-list">
                  {openBlockers.map(b => (
                    <li key={b.id} className="sw-crm-factor-item">
                      <span>{b.title}</span>
                      <StatusPill tone={b.pastDue ? 'danger' : 'warn'}>
                        {b.pastDue ? '已超期' : '处理中'}
                      </StatusPill>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="sw-crm-surface">
              <strong>已关联联系人（{detail.contacts.length}）</strong>
              {detail.contacts.length === 0 ? (
                <p className="sw-crm-cell-sub">暂未关联</p>
              ) : (
                <ul className="sw-crm-factor-list">
                  {detail.contacts.map(c => (
                    <li key={c.id} className="sw-crm-factor-item">
                      <span>{c.name}</span>
                      <span className="sw-crm-cell-sub">{c.decisionRole}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        }
      />
    </div>
  );
}
