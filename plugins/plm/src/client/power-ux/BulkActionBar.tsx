import { ResponsiblePersonPicker, type Person } from '../ipd-ops/ResponsiblePersonPicker';
import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import { BulkActionBar as KitBulkActionBar } from '@soundworkbench/workbench-kit';
import React, { useCallback, useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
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
const BORDER = '1px solid var(--border)';
const SURFACE = 'var(--card)';
const TEXT_PRIMARY = 'var(--foreground)';
const DANGER_BG = 'color-mix(in srgb, var(--destructive) 12%, var(--card))';
const DANGER_FG = 'var(--destructive)';

export interface BulkActionBarProps {
  entityType: BulkEditEntityType;
  selectedIds: number[];
  drawerOpen?: boolean;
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
  drawerOpen = false,
  onClearSelection,
  onBulkEdit,
  onCompleted,
}: BulkActionBarProps) {
  const [status, setStatus] = useState('');
  const [priorityOrSeverity, setPriorityOrSeverity] = useState('');
  const [assignee, setAssignee] = useState<Person>({ name: '' });
  const [dueDate, setDueDate] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  const uniqueCount = useMemo(() => new Set(selectedIds).size, [selectedIds]);
  const exceedsLimit = uniqueCount > MAX_BULK_EDIT_IDS;

  const hasPatch = Boolean(
    status || priorityOrSeverity || assignee.name || (entityType === 'tasks' && dueDate),
  );

  const resetForm = useCallback(() => {
    setStatus('');
    setPriorityOrSeverity('');
    setAssignee({ name: '' });
    setDueDate('');
  }, []);

  const handleClear = useCallback(() => {
    resetForm();
    setFeedback(null);
    onClearSelection();
  }, [onClearSelection, resetForm]);

  const handleApply = async () => {
    if (!hasPatch || exceedsLimit || submitting) return;

    const patch: BulkEditPatch = {};
    if (assignee.userId) patch.assigneeUserId = assignee.userId;
    if (assignee.departmentName) patch.departmentName = assignee.departmentName;
    if (status) patch.status = status as any;
    if (entityType === 'tasks') {
      if (priorityOrSeverity) patch.priority = priorityOrSeverity as any;
      if (assignee.name) patch.assigneeName = assignee.name;
      if (dueDate) patch.dueDate = dueDate;
    } else {
      if (priorityOrSeverity) patch.severity = priorityOrSeverity as any;
      if (assignee.name) patch.ownerName = assignee.name;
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
    <KitBulkActionBar
      selectedCount={uniqueCount}
      onClear={handleClear}
      drawerOpen={drawerOpen}
      aria-label="批量操作栏"
      selectedLabel={(count) => (
        <span data-testid="bulk-selected-count" aria-live="polite" aria-atomic="true">
          已选 {count} 项
        </span>
      )}
    >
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

      <div style={{ width: 156 }}>
        <ResponsiblePersonPicker
          above
          label="批量修改责任人"
          testId="bulk-input-assignee"
          placeholder="改责任人…"
          value={assignee}
          onChange={setAssignee}
          disabled={submitting}
        />
      </div>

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
          color: 'var(--primary-foreground)',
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

      {exceedsLimit ? (
        <span
          data-testid="bulk-limit-warning"
          style={{
            fontSize: 12,
            padding: '2px 8px',
            borderRadius: 6,
            background: DANGER_BG,
            color: DANGER_FG,
            whiteSpace: 'nowrap',
          }}
        >
          单次批量修改上限为 {MAX_BULK_EDIT_IDS} 项，请缩小勾选范围后再提交
        </span>
      ) : null}

      {feedback ? (
        <span
          data-testid="bulk-feedback"
          style={{
            fontSize: 12,
            padding: '2px 8px',
            borderRadius: 6,
            background: feedback.tone === 'danger' ? DANGER_BG : SURFACE,
            color: feedback.tone === 'danger' ? DANGER_FG : TEXT_PRIMARY,
            whiteSpace: 'nowrap',
          }}
        >
          {feedback.text}
        </span>
      ) : null}
    </KitBulkActionBar>
  );
}
