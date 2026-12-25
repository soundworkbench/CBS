import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Eye, RefreshCw, RotateCcw } from 'lucide-react';
import {
  Button,
  Input,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback.js';
import { RdSelect } from '../ui/RdSelect.js';
import {
  fetchIpdStageDeliverableReviews,
  saveIpdDeliverableContent,
} from './ipdEngineApi.js';
import type {
  ProjectDocsStageSummaryDto,
  StageDeliverableReviewFilter,
  StageDeliverableReviewItemDto,
  StageDeliverableVerificationStatus,
} from './ipdClientTypes.js';
import { DeliverablePreviewModal, type PreviewModalItem } from './DeliverablePreviewModal.js';

export interface ProjectDocsSpotCheckViewProps {
  projectId: string;
  stages: ReadonlyArray<ProjectDocsStageSummaryDto>;
  initialStageKey?: string;
  canEdit?: boolean;
  onCompleteNode?: (nodeKey: string) => Promise<boolean>;
  onDataChanged?: () => Promise<void> | void;
  onToast?: (msg: string) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ value: StageDeliverableReviewFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'pending_review', label: '待核验' },
  { value: 'auto_verified', label: '自动通过待抽查' },
  { value: 'rejected', label: '已退回' },
];

const VERIFICATION_STATUS_META: Record<
  StageDeliverableVerificationStatus,
  { label: string; tone: 'ok' | 'warn' | 'danger' | 'quiet' }
> = {
  pending_review: { label: '待核验', tone: 'warn' },
  auto_verified: { label: '自动通过', tone: 'ok' },
  manual_verified: { label: '人工通过', tone: 'ok' },
  rejected: { label: '已退回', tone: 'danger' },
};

const NODE_STATUS_TEXT: Record<string, string> = {
  done: '已完成',
  in_progress: '进行中',
  not_started: '未开始',
  blocked: '已阻塞',
  skipped: '已跳过',
};

function formatUploadTime(iso?: string | null): string {
  if (!iso) return '—';
  return iso.length >= 16 ? iso.slice(0, 16).replace('T', ' ') : iso;
}

export function ProjectDocsSpotCheckView({
  projectId,
  stages,
  initialStageKey = '',
  canEdit = false,
  onCompleteNode,
  onDataChanged,
  onToast,
}: ProjectDocsSpotCheckViewProps) {
  const [statusFilter, setStatusFilter] = useState<StageDeliverableReviewFilter>('all');
  const [stageFilter, setStageFilter] = useState(initialStageKey);
  const [items, setItems] = useState<StageDeliverableReviewItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewIndex, setPreviewIndex] = useState(0);

  const loadReviews = useCallback(
    async (signal?: AbortSignal) => {
      if (!projectId) return;
      setLoading(true);
      setError(null);
      try {
        const res = await fetchIpdStageDeliverableReviews(
          {
            projectId,
            ...(stageFilter ? { stageKey: stageFilter } : {}),
            filter: statusFilter,
          },
          signal,
        );
        if (signal?.aborted) return;
        setItems(res.items ?? []);
      } catch (err) {
        if (signal?.aborted) return;
        setError(errorText(err, '加载待核验与抽查清单失败'));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [projectId, stageFilter, statusFilter],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    void loadReviews(ctrl.signal);
    return () => ctrl.abort();
  }, [loadReviews]);

  const previewItems = useMemo<PreviewModalItem[]>(() => {
    return items.map((item) => {
      const firstAtt = item.attachments[0];
      return {
        key: `spot:${String(item.id ?? `${item.nodeKey}:${item.deliverableName}`)}`,
        deliverableId: item.id,
        deliverableName: item.deliverableName,
        nodeKey: item.nodeKey,
        nodeName: item.nodeName,
        stageLabel: item.stageLabel,
        status: item.status,
        lastVerifiedStatus: item.lastVerifiedStatus,
        hasContent: item.hasContent,
        attachmentId: firstAtt?.id,
        attachmentFilename: firstAtt?.filename,
        inlineMarkdown: !firstAtt && item.hasMarkdown ? item.contentMarkdown : undefined,
      };
    });
  }, [items]);

  const openPreview = (index: number) => {
    if (index < 0 || index >= previewItems.length) return;
    setPreviewIndex(index);
    setPreviewOpen(true);
  };

  const handleApprove = async (item: StageDeliverableReviewItemDto) => {
    if (!canEdit || item.id == null || busyId) return;
    const key = String(item.id);
    const wasNodeDone = item.nodeStatus === 'done';
    setBusyId(key);
    setError(null);
    setNotice(null);
    try {
      await saveIpdDeliverableContent({
        projectId,
        nodeKey: item.nodeKey,
        deliverableId: item.id,
        status: 'verified',
        ...(item.lockVersion > 0 ? { expectedLockVersion: item.lockVersion } : {}),
      });
      let completedNode = false;
      if (onCompleteNode && !wasNodeDone) {
        completedNode = await onCompleteNode(item.nodeKey).catch(() => false);
      }
      const msg = completedNode
        ? `交付件「${item.deliverableName}」已核验通过，对应节点已完成`
        : `交付件「${item.deliverableName}」已核验通过`;
      setNotice(msg);
      onToast?.(msg);
      await loadReviews();
      await onDataChanged?.();
    } catch (err) {
      const msg = errorText(err, '核验通过失败，请刷新后重试');
      setError(msg);
      onToast?.(msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectSubmit = async (item: StageDeliverableReviewItemDto) => {
    if (!canEdit || item.id == null || busyId) return;
    const reason = rejectionReason.trim();
    if (!reason) {
      setError('退回时请填写整改意见');
      return;
    }
    const key = String(item.id);
    setBusyId(key);
    setError(null);
    setNotice(null);
    try {
      await saveIpdDeliverableContent({
        projectId,
        nodeKey: item.nodeKey,
        deliverableId: item.id,
        status: 'blocked',
        rejectionReason: reason,
        ...(item.lockVersion > 0 ? { expectedLockVersion: item.lockVersion } : {}),
      });
      setRejectingId(null);
      setRejectionReason('');
      const msg = `交付件「${item.deliverableName}」已退回，对应节点已回退为进行中`;
      setNotice(msg);
      onToast?.(msg);
      await loadReviews();
      await onDataChanged?.();
    } catch (err) {
      const msg = errorText(err, '退回交付件失败，请刷新后重试');
      setError(msg);
      onToast?.(msg);
    } finally {
      setBusyId(null);
    }
  };

  const stageOptions = useMemo(
    () => [
      { value: '', label: '全部阶段' },
      ...stages.map((s) => ({ value: s.stageKey, label: s.stageLabel })),
    ],
    [stages],
  );

  return (
    <div
      data-testid="project-docs-spot-check-view"
      style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          flexWrap: 'wrap',
          padding: '10px 12px',
          borderRadius: 'var(--radius-md)',
          border: '1px solid var(--border)',
          background: 'var(--card)',
        }}
      >
        <div role="group" aria-label="抽查状态筛选" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {FILTER_OPTIONS.map((opt) => {
            const active = statusFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                data-spot-filter={opt.value}
                aria-pressed={active}
                onClick={() => setStatusFilter(opt.value)}
                style={{
                  height: 28,
                  padding: '0 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid var(--border)',
                  background: active ? 'var(--primary)' : 'var(--background)',
                  color: active ? 'var(--primary-foreground)' : 'var(--foreground)',
                  fontSize: 12,
                  fontWeight: active ? 600 : 500,
                  cursor: 'pointer',
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <RdSelect
            aria-label="按阶段筛选"
            value={stageFilter}
            options={stageOptions}
            onValueChange={(value) => setStageFilter(value)}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void loadReviews()}
          >
            <RefreshCw size={13} aria-hidden="true" />
            <span>刷新</span>
          </Button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          data-testid="spot-check-notice"
          style={{
            fontSize: 12.5,
            color: 'var(--foreground)',
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--muted)',
          }}
        >
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          data-testid="spot-check-error"
          style={{
            fontSize: 12.5,
            color: 'var(--destructive)',
            padding: '8px 12px',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--destructive)',
            background: 'var(--card)',
          }}
        >
          {error}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div role="status" style={{ padding: 20, textAlign: 'center', fontSize: 13, color: 'var(--muted-foreground)' }}>
          正在加载待核验与抽查清单…
        </div>
      ) : items.length === 0 ? (
        <div
          data-testid="spot-check-empty"
          style={{
            padding: 20,
            textAlign: 'center',
            fontSize: 13,
            color: 'var(--muted-foreground)',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--card)',
          }}
        >
          当前筛选条件下暂无已上传的非评审节点交付件。
        </div>
      ) : (
        <div
          style={{
            overflowX: 'auto',
            borderRadius: 'var(--radius-md)',
            border: '1px solid var(--border)',
            background: 'var(--card)',
          }}
        >
          <Table className="w-full text-left text-[12.5px]" data-testid="spot-check-table">
            <TableHeader className="bg-muted">
              <TableRow>
                <TableHead className="p-2 font-medium">节点与阶段</TableHead>
                <TableHead className="p-2 font-medium">交付件名称</TableHead>
                <TableHead className="p-2 font-medium">预检结果</TableHead>
                <TableHead className="p-2 font-medium">核验状态</TableHead>
                <TableHead className="p-2 font-medium">上传人与时间</TableHead>
                <TableHead className="p-2 font-medium">快捷操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item, idx) => {
                const rowId = String(item.id ?? `${item.nodeKey}-${idx}`);
                const statusMeta =
                  VERIFICATION_STATUS_META[item.verificationStatus] ??
                  VERIFICATION_STATUS_META.pending_review;
                const isRejecting = rejectingId === rowId;
                const rowBusy = busyId === rowId;
                const canApprove =
                  canEdit &&
                  item.id != null &&
                  item.verificationStatus === 'pending_review' &&
                  item.quickPrecheck?.passed !== false;
                const canReject =
                  canEdit &&
                  item.id != null &&
                  item.verificationStatus !== 'rejected';

                return (
                  <React.Fragment key={rowId}>
                    <TableRow
                      className="border-t border-border"
                      data-testid={`spot-check-row-${rowId}`}
                    >
                      <TableCell className="p-2">
                        <div style={{ fontWeight: 500, color: 'var(--foreground)' }}>
                          {item.nodeCode ? `${item.nodeCode} ` : ''}
                          {item.nodeName}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--muted-foreground)' }}>
                          {item.stageLabel}
                          {item.nodeStatus ? ` · ${NODE_STATUS_TEXT[item.nodeStatus] ?? item.nodeStatus}` : ''}
                        </div>
                      </TableCell>

                      <TableCell className="p-2">
                        <button
                          type="button"
                          data-testid={`spot-check-preview-${rowId}`}
                          onClick={() => openPreview(idx)}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 5,
                            padding: 0,
                            border: 0,
                            background: 'transparent',
                            color: 'var(--primary)',
                            fontWeight: 500,
                            fontSize: 12.5,
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <Eye size={13} aria-hidden="true" style={{ flexShrink: 0 }} />
                          <span>{item.deliverableName}</span>
                        </button>
                        {item.isRequired && (
                          <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--muted-foreground)' }}>
                            必交
                          </span>
                        )}
                      </TableCell>

                      <TableCell className="p-2">
                        {item.quickPrecheck ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <StatusPill tone={item.quickPrecheck.passed ? 'ok' : 'danger'}>
                              {item.quickPrecheck.passed ? '预检通过' : '预检未达标'}
                            </StatusPill>
                            <span style={{ fontSize: 11.5, color: item.quickPrecheck.passed ? 'var(--muted-foreground)' : 'var(--destructive)' }}>
                              {item.quickPrecheck.passed
                                ? item.quickPrecheck.summary
                                : item.quickPrecheck.issues.join('；') || item.quickPrecheck.summary}
                            </span>
                          </div>
                        ) : (
                          <span style={{ color: 'var(--muted-foreground)' }}>—</span>
                        )}
                      </TableCell>

                      <TableCell className="p-2">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                          <StatusPill tone={statusMeta.tone}>{statusMeta.label}</StatusPill>
                          {item.verificationStatus === 'rejected' && item.rejectionReason && (
                            <span
                              data-testid={`spot-check-rejection-reason-${rowId}`}
                              style={{ fontSize: 11.5, color: 'var(--destructive)', fontWeight: 500 }}
                            >
                              整改意见：{item.rejectionReason}
                            </span>
                          )}
                        </div>
                      </TableCell>

                      <TableCell className="p-2">
                        <div style={{ color: 'var(--foreground)' }}>
                          {item.uploadedBy || item.owner.role || '—'}
                        </div>
                        <div style={{ fontSize: 11.5, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                          {formatUploadTime(item.uploadedAt)}
                        </div>
                      </TableCell>

                      <TableCell className="p-2">
                        {canEdit ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            {canApprove && (
                              <Button
                                size="sm"
                                data-testid={`spot-check-approve-${rowId}`}
                                disabled={busyId !== null}
                                onClick={() => void handleApprove(item)}
                              >
                                <Check size={12} aria-hidden="true" />
                                <span>{rowBusy ? '处理中…' : '通过'}</span>
                              </Button>
                            )}
                            {canReject && (
                              <Button
                                size="sm"
                                variant="outline"
                                data-testid={`spot-check-reject-${rowId}`}
                                disabled={busyId !== null}
                                onClick={() => {
                                  setRejectingId(isRejecting ? null : rowId);
                                  setRejectionReason('');
                                  setError(null);
                                }}
                              >
                                <RotateCcw size={12} aria-hidden="true" />
                                <span>退回</span>
                              </Button>
                            )}
                            {!canApprove && !canReject && (
                              <span style={{ fontSize: 11.5, color: 'var(--muted-foreground)' }}>待责任人重传</span>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontSize: 11.5, color: 'var(--muted-foreground)' }}>只读</span>
                        )}
                      </TableCell>
                    </TableRow>

                    {isRejecting && (
                      <TableRow data-testid={`spot-check-reject-form-${rowId}`}>
                        <TableCell colSpan={6} className="bg-muted p-2">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <Input
                              aria-label="退回整改意见"
                              placeholder="填写一句整改意见，提交后将回退对应节点并提醒责任人重传"
                              value={rejectionReason}
                              maxLength={1000}
                              disabled={rowBusy}
                              onChange={(e) => setRejectionReason(e.target.value)}
                              style={{ flex: '1 1 260px', height: 30, fontSize: 12 }}
                            />
                            <Button
                              size="sm"
                              data-testid={`spot-check-reject-confirm-${rowId}`}
                              disabled={rowBusy || !rejectionReason.trim()}
                              onClick={() => void handleRejectSubmit(item)}
                            >
                              {rowBusy ? '提交中…' : '确认退回'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={rowBusy}
                              onClick={() => {
                                setRejectingId(null);
                                setRejectionReason('');
                              }}
                            >
                              取消
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    )}
                  </React.Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {previewOpen && previewItems.length > 0 && (
        <DeliverablePreviewModal
          open={previewOpen}
          projectId={projectId}
          items={previewItems}
          initialIndex={previewIndex}
          canEdit={false}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  );
}
