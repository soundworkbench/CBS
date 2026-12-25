import React, { useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  DetailDrawer,
} from '@soundworkbench/workbench-kit';
import { Button, StatusPill } from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import {
  decidePlanChange,
  PLAN_CHANGE_REVIEW_LABEL_BY_KEY,
  planChangeRoleLabel,
  submitPlanChange,
  withdrawPlanChange,
  type PlanChangeRequestRecord,
  type PlanChangeStatus,
} from './planChangeApi';

type ConfirmAction = 'approve' | 'reject' | 'withdraw' | 'submit';

export const PLAN_CHANGE_STATUS_META: Record<
  PlanChangeStatus,
  { label: string; tone: 'quiet' | 'info' | 'ok' | 'danger' | 'warn' }
> = {
  draft: { label: '草稿', tone: 'quiet' },
  pending: { label: '审批中', tone: 'info' },
  approved: { label: '已通过', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  withdrawn: { label: '已撤回', tone: 'warn' },
};

export function activePlanChangeStep(record: PlanChangeRequestRecord) {
  if (record.status !== 'pending') return null;
  return record.approvalSteps.find((s) => !s.decision) ?? null;
}

export function isMyPendingPlanChange(record: PlanChangeRequestRecord, userId?: string): boolean {
  if (!userId || record.status !== 'pending' || record.applicantUserId === userId) return false;
  return activePlanChangeStep(record)?.userId === userId;
}

export interface PlanChangeDetailDrawerProps {
  record: PlanChangeRequestRecord | null;
  projectName?: string;
  currentUserId?: string;
  canWrite?: boolean;
  onClose: () => void;
  onOpenProject?: (projectId: string) => void;
  onUpdated?: (updated: PlanChangeRequestRecord) => void | Promise<void>;
  onToast?: (msg: string) => void;
}

export function PlanChangeDetailDrawer({
  record,
  projectName,
  currentUserId,
  canWrite = true,
  onClose,
  onOpenProject,
  onUpdated,
  onToast,
}: PlanChangeDetailDrawerProps) {
  const [comment, setComment] = useState('');
  const [commentHint, setCommentHint] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const commentRef = useRef<HTMLTextAreaElement | null>(null);

  const isApprover = record ? isMyPendingPlanChange(record, currentUserId) : false;
  const isApplicant = Boolean(record && currentUserId && record.applicantUserId === currentUserId);

  const handleClickReject = () => {
    if (!comment.trim()) {
      setCommentHint('请先填写驳回意见');
      commentRef.current?.focus();
      return;
    }
    setCommentHint(null);
    setConfirmAction('reject');
  };

  const executeConfirmAction = async () => {
    if (!record || !confirmAction) return;
    setActionBusy(true);
    setActionError(null);
    try {
      let updated: PlanChangeRequestRecord;
      if (confirmAction === 'approve' || confirmAction === 'reject') {
        updated = await decidePlanChange({
          projectId: record.projectId,
          requestNo: record.requestNo,
          expectedLockVersion: record.lockVersion,
          decision: confirmAction,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
        });
      } else if (confirmAction === 'withdraw') {
        updated = await withdrawPlanChange({
          projectId: record.projectId,
          requestNo: record.requestNo,
          expectedLockVersion: record.lockVersion,
        });
      } else {
        updated = await submitPlanChange({
          projectId: record.projectId,
          requestNo: record.requestNo,
          expectedLockVersion: record.lockVersion,
        });
      }
      setConfirmAction(null);
      setComment('');
      setCommentHint(null);
      const labelMap: Record<ConfirmAction, string> = {
        approve: '已同意该计划变更申请',
        reject: '已驳回该计划变更申请',
        withdraw: '已撤回该计划变更申请',
        submit: '已提交审批',
      };
      onToast?.(labelMap[confirmAction]);
      await onUpdated?.(updated);
    } catch (err) {
      setActionError(errorText(err, '操作计划变更申请失败'));
      setConfirmAction(null);
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <>
      <DetailDrawer
        open={Boolean(record)}
        onOpenChange={(next) => {
          if (!next && !actionBusy) {
            setConfirmAction(null);
            setComment('');
            setCommentHint(null);
            setActionError(null);
            onClose();
          }
        }}
        size="lg"
        code={record?.requestNo}
        title="计划变更审批详情"
        description={record ? (projectName ?? record.projectId) : undefined}
        status={
          record ? (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <StatusPill tone={PLAN_CHANGE_STATUS_META[record.status].tone}>
                {PLAN_CHANGE_STATUS_META[record.status].label}
              </StatusPill>
              {record.isSpecialApproval && <StatusPill tone="danger">特批</StatusPill>}
            </div>
          ) : null
        }
      >
        {record && (
          <div data-plan-change-detail-drawer="true" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            {actionError && (
              <div role="alert" style={{ padding: '10px 12px', borderRadius: 6, border: '1px solid var(--border)', color: 'var(--destructive)', fontSize: 13 }}>
                {actionError}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12.5 }}>
              <span style={{ color: 'var(--muted-foreground)' }}>
                项目级别：{record.projectGrade === 'company' ? '公司级' : '部门级'} · 申请人：{record.applicantUserId}
              </span>
              {onOpenProject && (
                <Button size="sm" variant="outline" onClick={() => onOpenProject(record.projectId)}>
                  查看项目
                </Button>
              )}
            </div>

            <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <strong style={{ fontSize: 13 }}>拟延期评审</strong>
              {(record.versions ?? []).map((v) => (
                <div key={v.nodeKey} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, fontVariantNumeric: 'tabular-nums' }}>
                  <span>{PLAN_CHANGE_REVIEW_LABEL_BY_KEY[v.nodeKey] ?? v.nodeKey}</span>
                  <span>{v.previous} → {v.plannedEnd}</span>
                </div>
              ))}
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)', marginTop: 4 }}>变更总述：{record.reason}</div>
              <div style={{ fontSize: 12, color: 'var(--muted-foreground)' }}>
                成本影响：{record.impact?.amountCny ?? 0} 元 · 累计周期偏差：{record.impact?.cumulativeDeviationPct ?? 0}%
              </div>
            </div>

            <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 }}>
              <strong style={{ fontSize: 13 }}>五项变更要素</strong>
              <div><span style={{ color: 'var(--muted-foreground)' }}>延期原因：</span>{record.checklist?.cause || '—'}</div>
              <div><span style={{ color: 'var(--muted-foreground)' }}>影响评估：</span>{record.checklist?.impact || '—'}</div>
              <div><span style={{ color: 'var(--muted-foreground)' }}>纠偏措施：</span>{record.checklist?.correction || '—'}</div>
              <div><span style={{ color: 'var(--muted-foreground)' }}>纠偏截止日：</span>{record.checklist?.correctionDue || '—'}</div>
              <div><span style={{ color: 'var(--muted-foreground)' }}>上轮复盘：</span>{record.checklist?.retrospective || '—'}</div>
            </div>

            <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <strong style={{ fontSize: 13 }}>审批路径与进度</strong>
              {record.approvalSteps.length === 0 ? (
                <span style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>草稿状态，提交后生成审批人</span>
              ) : (
                record.approvalSteps.map((step, idx) => (
                  <div key={`${step.userId}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                    <div>
                      <strong>{step.roleKeys.map(planChangeRoleLabel).join('、')}</strong>
                      <span style={{ color: 'var(--muted-foreground)', marginLeft: 6 }}>审批人 {step.userId}</span>
                      {step.comment && <div style={{ color: 'var(--muted-foreground)', marginTop: 2 }}>意见：{step.comment}</div>}
                    </div>
                    <StatusPill tone={step.decision === 'approve' ? 'ok' : step.decision === 'reject' ? 'danger' : 'info'}>
                      {step.decision === 'approve' ? '已同意' : step.decision === 'reject' ? '已驳回' : '待审批'}
                    </StatusPill>
                  </div>
                ))
              )}
            </div>

            {isApprover && (
              <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
                  <span>审批意见（驳回必填）</span>
                  <textarea
                    ref={commentRef}
                    aria-label="审批意见"
                    placeholder="填写同意说明或驳回理由"
                    value={comment}
                    disabled={actionBusy}
                    onChange={(e) => {
                      setComment(e.target.value);
                      if (e.target.value.trim()) setCommentHint(null);
                    }}
                    style={{
                      width: '100%', minHeight: 72, padding: '8px 10px', borderRadius: 6,
                      border: '1px solid var(--border)', background: 'var(--background)',
                      color: 'var(--foreground)', fontSize: 13, fontFamily: 'inherit',
                    }}
                  />
                </label>
                {commentHint && (
                  <div role="alert" data-plan-change-reject-hint="true" style={{ fontSize: 12.5, color: 'var(--destructive)' }}>
                    {commentHint}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <Button variant="outline" disabled={actionBusy} data-plan-change-reject-btn="true" onClick={handleClickReject}>
                    驳回
                  </Button>
                  <Button disabled={actionBusy} data-plan-change-approve-btn="true" onClick={() => setConfirmAction('approve')}>
                    同意
                  </Button>
                </div>
              </div>
            )}

            {isApplicant && record.status === 'pending' && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button variant="outline" disabled={actionBusy} data-plan-change-withdraw-btn="true" onClick={() => setConfirmAction('withdraw')}>
                  撤回申请
                </Button>
              </div>
            )}

            {isApplicant && record.status === 'draft' && canWrite && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button disabled={actionBusy} data-plan-change-submit-draft-btn="true" onClick={() => setConfirmAction('submit')}>
                  提交审批
                </Button>
              </div>
            )}
          </div>
        )}
      </DetailDrawer>

      <AlertDialog open={Boolean(confirmAction)} onOpenChange={(next) => { if (!next && !actionBusy) setConfirmAction(null); }}>
        <AlertDialogContent style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <AlertDialogTitle style={{ margin: 0 }}>
            {confirmAction === 'approve' ? '确认同意该计划变更申请？'
              : confirmAction === 'reject' ? '确认驳回该计划变更申请？'
                : confirmAction === 'withdraw' ? '确认撤回该计划变更申请？' : '确认提交该草稿进入审批？'}
          </AlertDialogTitle>
          <AlertDialogDescription style={{ margin: 0 }}>
            {confirmAction === 'approve'
              ? '同意后将流转至下一审批节点；终审通过将同步更新阶段基线并计入变更折算。'
              : confirmAction === 'reject'
                ? `驳回意见：${comment.trim()}`
                : confirmAction === 'withdraw'
                  ? '撤回后本次审批流程将终止，如需变更请重新发起申请。'
                  : '提交后将锁定当前变更方案并通知首节点审批人。'}
          </AlertDialogDescription>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <AlertDialogCancel disabled={actionBusy}>取消</AlertDialogCancel>
            <Button disabled={actionBusy} data-plan-change-confirm-btn="true" onClick={() => void executeConfirmAction()}>
              {actionBusy ? '处理中…' : '确认'}
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
