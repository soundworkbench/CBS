import React, { useEffect, useRef, useState } from 'react';
import { InlineStatusSelect } from '@soundworkbench/workbench-kit';
import {
  Button,
  CellCode,
  DetailDrawer,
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
  DEAL_STAGE_LABELS,
  DEAL_STAGE_TONES,
  formatDealAccountLabel,
  formatShortDue,
  hasDealAction,
} from '../deal-helpers';
import { DealDetailContent } from './DealDetailContent';
import { DealSamplesSection } from '../modules/deal-samples-forecast';

export interface DealDetailDrawerProps {
  open: boolean;
  dealId: string | null;
  summaryDeal: DealRecord | null;
  metadata: DealMetadata;
  readOnly: boolean;
  position?: { current: number; total: number };
  onPrev?: () => void;
  onNext?: () => void;
  onOpenFullDetail(dealId: string): void;
  onRequestStageChange(deal: DealRecord, toStage: DealStage): void;
  onRequestReopen(deal: DealRecord): void;
  onClose(): void;
  onDealMutated(updated?: DealRecord): void;
}

export function DealDetailDrawer({
  open,
  dealId,
  summaryDeal,
  metadata,
  readOnly,
  position,
  onPrev,
  onNext,
  onOpenFullDetail,
  onRequestStageChange,
  onRequestReopen,
  onClose,
  onDealMutated,
}: DealDetailDrawerProps) {
  const [detail, setDetail] = useState<DealDetailResponse | null>(null);
  const [timeline, setTimeline] = useState<DealTimelineEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [samplesDirty, setSamplesDirty] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const seqRef = useRef(0);

  useEffect(() => {
    if (!open || !dealId) {
      setDetail(null);
      setTimeline([]);
      setLoadError(null);
      setDirty(false);
      setSamplesDirty(false);
      return;
    }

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
        setLoadError(err instanceof Error ? err.message : '加载商机详情失败');
      })
      .finally(() => {
        if (seq === seqRef.current) setLoading(false);
      });

    return () => controller.abort();
  }, [open, dealId, reloadTick]);

  const activeDeal = detail?.deal ?? summaryDeal;
  const openBlockers = detail?.blockers.filter(b => b.status === 'open') ?? [];
  const closed = activeDeal ? isClosed(activeDeal.stage) : false;
  const canStage = !readOnly && hasDealAction(metadata, 'deal.stage');
  const canWrite = !readOnly && hasDealAction(metadata, 'deal.write');
  const canReopen = !readOnly && hasDealAction(metadata, 'deal.reopen');

  const stageOptions = activeDeal
    ? [activeDeal.stage, ...(detail?.transitions ?? metadata.transitions[activeDeal.stage] ?? [])]
        .filter((val, idx, arr) => arr.indexOf(val) === idx)
        .map(stage => ({
          value: stage,
          label: DEAL_STAGE_LABELS[stage],
          tone: DEAL_STAGE_TONES[stage],
        }))
    : [];

  return (
    <DetailDrawer
      open={open}
      onOpenChange={next => {
        if (!next) onClose();
      }}
      className="sw-crm-lead-drawer"
      recordKey={dealId ?? 'empty'}
      code={activeDeal ? <CellCode>{activeDeal.dealCode}</CellCode> : undefined}
      title={activeDeal?.name ?? '商机详情'}
      description={activeDeal ? formatDealAccountLabel(activeDeal) : undefined}
      status={
        activeDeal ? (
          <StatusPill tone={DEAL_STAGE_TONES[activeDeal.stage]}>
            {DEAL_STAGE_LABELS[activeDeal.stage]}
          </StatusPill>
        ) : undefined
      }
      position={position}
      onPrev={onPrev}
      onNext={onNext}
      dirty={dirty || samplesDirty}
      onOpenFullDetail={activeDeal ? () => onOpenFullDetail(activeDeal.id) : undefined}
      footer={
        activeDeal ? (
          <div className="sw-crm-drawer-footer">
            <div className="sw-crm-drawer-footer-group">
              <span className="sw-crm-cell-sub">
                下一步：{activeDeal.nextAction || '未设定'}（{formatShortDue(activeDeal.nextActionDueAt)}）
              </span>
              {openBlockers.length > 0 && (
                <StatusPill tone="danger">卡点 {openBlockers.length}</StatusPill>
              )}
            </div>
            <div className="sw-crm-drawer-footer-group">
              {closed ? (
                canReopen ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onRequestReopen(activeDeal)}
                  >
                    特批重启
                  </Button>
                ) : (
                  <StatusPill tone={DEAL_STAGE_TONES[activeDeal.stage]}>
                    已结单锁定
                  </StatusPill>
                )
              ) : (
                <InlineStatusSelect<DealStage>
                  label="快速切换阶段"
                  value={activeDeal.stage}
                  options={stageOptions}
                  readOnly={!canStage}
                  onValueChange={nextStage => onRequestStageChange(activeDeal, nextStage)}
                />
              )}
            </div>
          </div>
        ) : undefined
      }
    >
      {loading && !detail ? (
        <WorkbenchLoading message="正在加载商机详情…" />
      ) : loadError ? (
        <WorkbenchError
          message={loadError}
          retryLabel="重试"
          onRetry={() => setReloadTick(t => t + 1)}
        />
      ) : detail ? (
        <div className="sw-crm-stack">
          <DealDetailContent
            detail={detail}
            timeline={timeline}
            metadata={metadata}
            readOnly={readOnly}
            onDirtyChange={setDirty}
            onReload={() => {
              setReloadTick(t => t + 1);
              onDealMutated();
            }}
            onDealPatched={patched => onDealMutated(patched)}
          />
          <DealSamplesSection
            dealId={detail.deal.id}
            defaultAssigneeId={detail.deal.ownerId ?? null}
            readOnly={readOnly}
            canWrite={canWrite}
            onDirtyChange={setSamplesDirty}
            onMutated={() => {
              setReloadTick(t => t + 1);
              onDealMutated();
            }}
          />
        </div>
      ) : null}
    </DetailDrawer>
  );
}
