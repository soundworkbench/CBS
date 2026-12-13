import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { FLOATING_ACTION_LAYER } from '../ui/overlayStack';
import React, { useMemo, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import {
  IPD_ISSUE_SEVERITIES,
  IPD_ISSUE_SEVERITY_LABELS,
  IPD_ISSUE_STATUS_LABELS,
  IPD_ISSUE_STATUSES,
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_STATUSES,
} from '../../shared/ipd-ops/index';
import {
  MAX_BULK_EDIT_IDS,
  type BulkEditEntityType,
  type BulkEditPatch,
  type BulkEditWorkItemsInput,
  type BulkEditWorkItemsResult,
} from '../../shared/power-ux/index';
import { bulkEditWorkItemsApi } from './powerUxApi';

const BRAND = 'var(--cs-brand)';
const BORDER = '1px solid var(--cs-border-subtle)';
const SURFACE = 'var(--cs-surface)';
const SURFACE_MUTED = 'var(--cs-subtle)';
const TEXT_PRIMARY = 'var(--cs-text-heading)';
const TEXT_SECONDARY = 'var(--cs-muted)';

export interface BulkActionBarProps {
  entityType: BulkEditEntityType;
  selectedIds: number[];
  assigneeOptions?: string[];
  onClearSelection: () => void;
  onBulkEdit?: (input: BulkEditWorkItemsInput) => Promise<BulkEditWorkItemsResult>;
  onCompleted?: (result: BulkEditWorkItemsResult) => void;
}

const CONTROL_STYLE: React.CSSProperties = {
  height: 30,
  padding: '0 8px',
  border: BORDER,
  borderRadius: 6,
  background: SURFACE,
  color: TEXT_PRIMARY,
  fontSize: 12,
  outline: 'none',
};

export function BulkActionBar({
  entityType,
  selectedIds,
  assigneeOptions,
  onClearSelection,
  onBulkEdit,
  onCompleted,
}: BulkActionBarProps) {
  const [status, setStatus] = useState('');
  const [priorityOrSeverity, setPriorityOrSeverity] = useState('');
  const [assignee, setAssignee] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  const uniqueCount = useMemo(() => new Set(selectedIds).size, [selectedIds]);
  const exceedsLimit = uniqueCount > MAX_BULK_EDIT_IDS;

  const hasPatch = Boolean(
    status || priorityOrSeverity || assignee.trim() || (entityType === 'tasks' && dueDate),
  );

  if (uniqueCount === 0) return null;

  const resetForm = () => {
    setStatus('');
    setPriorityOrSeverity('');
    setAssignee('');
    setDueDate('');
  };

  const handleApply = async () => {
    if (!hasPatch || exceedsLimit || submitting) return;

    const patch: BulkEditPatch = {};
    if (status) patch.status = status as any;
    if (entityType === 'tasks') {
      if (priorityOrSeverity) patch.priority = priorityOrSeverity as any;
      if (assignee.trim()) patch.assigneeName = assignee.trim();
      if (dueDate) patch.dueDate = dueDate;
    } else {
      if (priorityOrSeverity) patch.severity = priorityOrSeverity as any;
      if (assignee.trim()) patch.ownerName = assignee.trim();
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const payload: BulkEditWorkItemsInput = {
        entityType,
        ids: Array.from(new Set(selectedIds)),
        patch,
      };
      const result = onBulkEdit
        ? await onBulkEdit(payload)
        : await bulkEditWorkItemsApi(payload);

      const summaryText = `已更新 ${result.updatedIds.length} 项${
        result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 项` : ''
      }${result.failed.length > 0 ? `，失败 ${result.failed.length} 项` : ''}`;
      setFeedback({
        tone: result.failed.length > 0 ? 'danger' : 'info',
        text: summaryText,
      });
      resetForm();
      onCompleted?.(result);
    } catch (err: any) {
      setFeedback({
        tone: 'danger',
        text: errorText(err, '批量修改失败，请重试'),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const statusOptions =
    entityType === 'tasks'
      ? IPD_TASK_STATUSES.map((s) => ({ value: s, label: IPD_TASK_STATUS_LABELS[s] }))
      : IPD_ISSUE_STATUSES.map((s) => ({ value: s, label: IPD_ISSUE_STATUS_LABELS[s] }));

  const levelOptions =
    entityType === 'tasks'
      ? IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] }))
      : IPD_ISSUE_SEVERITIES.map((s) => ({ value: s, label: IPD_ISSUE_SEVERITY_LABELS[s] }));

  return (
    <div
      role="region"
      aria-label="批量操作栏"
      data-testid="bulk-action-bar"
      style={{
        position: 'fixed',
        left: '50%',
        bottom: 20,
        transform: 'translateX(-50%)',
        zIndex: FLOATING_ACTION_LAYER,
        maxWidth: 'calc(100vw - 32px)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        padding: '10px 14px',
        border: BORDER,
        borderRadius: 12,
        background: SURFACE,
        boxShadow: '0 12px 32px rgba(15, 23, 42, 0.14)',
        color: TEXT_PRIMARY,
        fontSize: 12,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        }}
      >
        <span
          data-testid="bulk-selected-count"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '4px 10px',
            borderRadius: 999,
            border: BORDER,
            background: SURFACE_MUTED,
            fontWeight: 600,
            fontVariantNumeric: 'tabular-nums',
            whiteSpace: 'nowrap',
          }}
        >
          <span
            aria-hidden="true"
            style={{
              width: 6,
              height: 6,
              borderRadius: 999,
              background: exceedsLimit ? 'var(--cs-danger-fg)' : BRAND,
            }}
          />
          已选 {uniqueCount} 项
        </span>

        <RdSelect
          aria-label="批量修改状态"
          data-testid="bulk-select-status"
          value={status}
          onValueChange={(nextValue) => setStatus(nextValue)}
          style={CONTROL_STYLE}
          options={[
            { value: '', label: '改状态…' },
            ...statusOptions.map((opt) => ({ value: opt.value, label: opt.label })),
          ]}
        />

        <RdSelect
          aria-label={entityType === 'tasks' ? '批量修改优先级' : '批量修改严重等级'}
          data-testid="bulk-select-level"
          value={priorityOrSeverity}
          onValueChange={(nextValue) => setPriorityOrSeverity(nextValue)}
          style={CONTROL_STYLE}
          options={[
            { value: '', label: entityType === 'tasks' ? '改优先级…' : '改严重等级…' },
            ...levelOptions.map((opt) => ({ value: opt.value, label: opt.label })),
          ]}
        />

        {assigneeOptions && assigneeOptions.length > 0 ? (
          <RdSelect
            aria-label="批量修改负责人"
            data-testid="bulk-input-assignee"
            value={assignee}
            onValueChange={(nextValue) => setAssignee(nextValue)}
            style={CONTROL_STYLE}
            options={[
              { value: '', label: '改负责角色…' },
              ...assigneeOptions.map((name) => ({ value: name, label: name })),
            ]}
          />
        ) : (
          <input
            type="text"
            aria-label="批量修改负责人"
            data-testid="bulk-input-assignee"
            value={assignee}
            onChange={(e) => setAssignee(e.target.value)}
            placeholder="改负责角色/称谓"
            style={{ ...CONTROL_STYLE, width: 132 }}
          />
        )}

        {entityType === 'tasks' ? (
          <input
            type="date"
            aria-label="批量修改计划截止日"
            data-testid="bulk-input-due-date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
            style={CONTROL_STYLE}
          />
        ) : null}

        <button
          type="button"
          data-testid="bulk-submit-btn"
          disabled={!hasPatch || exceedsLimit || submitting}
          onClick={() => void handleApply()}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            height: 30,
            padding: '0 12px',
            border: `1px solid ${BRAND}`,
            borderRadius: 6,
            background: BRAND,
            color: 'var(--cs-on-brand)',
            fontSize: 12,
            fontWeight: 500,
            cursor: !hasPatch || exceedsLimit || submitting ? 'not-allowed' : 'pointer',
            opacity: !hasPatch || exceedsLimit || submitting ? 0.5 : 1,
            whiteSpace: 'nowrap',
          }}
        >
          {submitting ? <Loader2 size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
          <span>应用修改</span>
        </button>

        <button
          type="button"
          data-testid="bulk-clear-btn"
          onClick={() => {
            resetForm();
            setFeedback(null);
            onClearSelection();
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            height: 30,
            padding: '0 10px',
            border: BORDER,
            borderRadius: 6,
            background: SURFACE,
            color: TEXT_SECONDARY,
            fontSize: 12,
            cursor: 'pointer',
            whiteSpace: 'nowrap',
          }}
        >
          <X size={13} aria-hidden="true" />
          <span>取消选择</span>
        </button>
      </div>

      {exceedsLimit ? (
        <div
          data-testid="bulk-limit-warning"
          style={{ fontSize: 11, color: 'var(--cs-danger-fg)' }}
        >
          单次批量修改上限为 {MAX_BULK_EDIT_IDS} 项，请缩小勾选范围后再提交
        </div>
      ) : null}

      {feedback ? (
        <div
          data-testid="bulk-feedback"
          style={{
            fontSize: 11,
            color: feedback.tone === 'danger' ? 'var(--cs-danger-fg)' : TEXT_SECONDARY,
          }}
        >
          {feedback.text}
        </div>
      ) : null}
    </div>
  );
}
