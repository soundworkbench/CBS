import React from 'react';
import { Alert, Button, PropertyGrid, StatusPill, Textarea } from '@soundworkbench/workbench-kit';
import {
  diffCalendarDays,
  formatRoleLabel,
  REVIEW_LABEL_BY_NODE,
  type PlanChangeRecord,
} from './planChangeApi';

export interface PlanChangeDetailContentProps {
  item: PlanChangeRecord;
  projectLabel: string;
  canDecide: boolean;
  canWithdraw: boolean;
  canSubmitDraft: boolean;
  acting: boolean;
  comment: string;
  commentError: string | null;
  actionError: string | null;
  commentRef: React.RefObject<HTMLTextAreaElement>;
  onCommentChange: (value: string) => void;
  onRequestReject: (item: PlanChangeRecord) => void;
  onRequestApprove: (item: PlanChangeRecord) => void;
  onRequestWithdraw: (item: PlanChangeRecord) => void;
  onRequestSubmit: (item: PlanChangeRecord) => void;
}

export function formatPlanChangeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PlanChangeDetailContent({
  item,
  projectLabel,
  canDecide,
  canWithdraw,
  canSubmitDraft,
  acting,
  comment,
  commentError,
  actionError,
  commentRef,
  onCommentChange,
  onRequestReject,
  onRequestApprove,
  onRequestWithdraw,
  onRequestSubmit,
}: PlanChangeDetailContentProps) {
  return (
    <div data-plan-change-detail-drawer={item.requestNo} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {actionError && <Alert variant="destructive">{actionError}</Alert>}

      <PropertyGrid
        title="申请概况"
        columns={2}
        items={[
          { label: '所属项目', value: projectLabel },
          { label: '项目等级', value: item.projectGrade === 'company' ? '公司级' : '部门级' },
          { label: '特批标记', value: item.isSpecialApproval ? '触发总经理特批' : '常规审批' },
          { label: '3.22 研发评审后', value: item.isPostDevReview ? '是（计入折算）' : '否' },
          { label: '成本影响（元）', value: String(item.impact?.amountCny ?? 0), tabular: true },
          { label: '累计周期偏差', value: `${item.impact?.cumulativeDeviationPct ?? 0}%`, tabular: true },
          { label: '变更原因', value: item.reason, span: 2 },
        ]}
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <strong style={{ fontSize: 13 }}>拟延期受控评审</strong>
        {item.versions.map((v) => {
          const days = diffCalendarDays(v.previous, v.plannedEnd);
          return (
            <div
              key={v.nodeKey}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                gap: 8,
                padding: '8px 10px',
                border: '1px solid var(--border)',
                borderRadius: 6,
                fontSize: 12.5,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <span style={{ fontWeight: 500 }}>{REVIEW_LABEL_BY_NODE.get(v.nodeKey) ?? v.nodeKey}</span>
              <span>
                {v.previous} → {v.plannedEnd}
                {days !== null && days > 0 ? `（+${days} 天）` : ''}
              </span>
            </div>
          );
        })}
      </div>

      <PropertyGrid
        title="五项审查要素"
        columns={1}
        items={[
          { label: '延期根因', value: item.checklist?.cause || '—' },
          { label: '影响评估', value: item.checklist?.impact || '—' },
          { label: '纠偏措施', value: item.checklist?.correction || '—' },
          { label: '纠偏截止日', value: item.checklist?.correctionDue || '—', tabular: true },
          { label: '上轮复盘', value: item.checklist?.retrospective || '—' },
        ]}
      />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <strong style={{ fontSize: 13 }}>审批进度</strong>
        {item.approvalSteps.length === 0 ? (
          <span style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>
            尚未提交审批，提交后将自动生成审批路径。
          </span>
        ) : (
          item.approvalSteps.map((step, idx) => (
            <div
              key={`${step.userId}-${idx}`}
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
                padding: '8px 10px',
                border: '1px solid var(--border)',
                borderRadius: 6,
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontWeight: 500 }}>
                  第 {idx + 1} 步 · {step.roleKeys.map(formatRoleLabel).join(' / ')}
                  {step.special ? '（特批）' : ''}
                </span>
                <StatusPill tone={step.decision === 'approve' ? 'ok' : step.decision === 'reject' ? 'danger' : 'info'}>
                  {step.decision === 'approve' ? '已同意' : step.decision === 'reject' ? '已驳回' : '待审批'}
                </StatusPill>
              </div>
              {step.comment && <span style={{ color: 'var(--muted-foreground)' }}>意见：{step.comment}</span>}
              {step.decidedAt && (
                <span style={{ fontSize: 12, color: 'var(--muted-foreground)', fontVariantNumeric: 'tabular-nums' }}>
                  {formatPlanChangeTime(step.decidedAt)}
                </span>
              )}
            </div>
          ))
        )}
      </div>

      {canDecide && (
        <div
          data-plan-change-decision-box="true"
          style={{
            borderTop: '1px solid var(--border)',
            paddingTop: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12.5 }}>
            <span>审批意见（驳回必填）</span>
            <Textarea
              ref={commentRef}
              rows={3}
              aria-label="审批意见"
              placeholder="填写同意说明或驳回原因…"
              value={comment}
              disabled={acting}
              onChange={(e) => onCommentChange(e.target.value)}
            />
          </label>
          {commentError && (
            <p role="alert" data-plan-change-comment-error="true" style={{ margin: 0, fontSize: 12.5, color: 'var(--destructive)' }}>
              {commentError}
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button
              type="button"
              variant="outline"
              disabled={acting}
              data-plan-change-reject="true"
              onClick={() => onRequestReject(item)}
            >
              驳回
            </Button>
            <Button
              type="button"
              disabled={acting}
              data-plan-change-approve="true"
              onClick={() => onRequestApprove(item)}
            >
              同意
            </Button>
          </div>
        </div>
      )}

      {(canWithdraw || canSubmitDraft) && (
        <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {canWithdraw && (
            <Button
              type="button"
              variant="outline"
              disabled={acting}
              data-plan-change-withdraw="true"
              onClick={() => onRequestWithdraw(item)}
            >
              撤回申请
            </Button>
          )}
          {canSubmitDraft && (
            <Button
              type="button"
              disabled={acting}
              data-plan-change-submit-draft="true"
              onClick={() => onRequestSubmit(item)}
            >
              提交审批
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
