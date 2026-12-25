import React, { useCallback, useMemo, useState } from 'react';
import { Check, Loader2 } from 'lucide-react';
import {
  SavedViewsBar,
  type CollectionViewPreset,
  type SavedView,
} from '@soundworkbench/workbench-kit';
import {
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUSES,
  IPD_TASK_STATUS_LABELS,
  type IpdTaskRecord,
  type RdDashboardModule,
  type RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { MAX_BULK_EDIT_IDS, type BulkEditPatch } from '../../shared/power-ux/index';
import { errorText } from '../api/feedback';
import { pages } from '../api/routeCache';
import { deferPanel } from '../deferPanel';
import { bulkEditWorkItemsApi } from '../power-ux/powerUxApi';
import { RdSelect } from '../ui/RdSelect';
import { useViewer } from '../viewer';
import { ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';

const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

const BULK_CONTROL_STYLE: React.CSSProperties = {
  height: 30,
  padding: '0 8px',
  border: '1px solid var(--border)',
  borderRadius: 6,
  background: 'var(--card)',
  color: 'var(--foreground)',
  fontSize: 12,
  outline: 'none',
};

const BULK_BADGE_BASE: React.CSSProperties = {
  fontSize: 12,
  padding: '2px 8px',
  borderRadius: 6,
  whiteSpace: 'nowrap',
};

const BULK_DANGER_BADGE: React.CSSProperties = {
  ...BULK_BADGE_BASE,
  background: 'color-mix(in srgb, var(--destructive) 12%, var(--card))',
  color: 'var(--destructive)',
};

const BULK_INFO_BADGE: React.CSSProperties = {
  ...BULK_BADGE_BASE,
  background: 'var(--card)',
  color: 'var(--foreground)',
};

const BULK_SUBMIT_BASE: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 5,
  height: 30,
  padding: '0 12px',
  border: '1px solid var(--primary)',
  borderRadius: 6,
  background: 'var(--primary)',
  color: 'var(--primary-foreground)',
  fontSize: 12,
  fontWeight: 500,
  whiteSpace: 'nowrap',
};

export interface TasksWbsOverviewSectionProps {
  density: 'comfortable' | 'compact';
  collectionViews: readonly CollectionViewPreset<IpdTaskRecord>[];
  onSwitchView: (viewId: string) => void;
  onFetchDashboard?: (params: { module: RdDashboardModule; productLine?: string }) => Promise<RdDashboardResponse>;
}

export function TasksWbsOverviewSection({
  density,
  collectionViews,
  onSwitchView,
  onFetchDashboard,
}: TasksWbsOverviewSectionProps) {
  const boardPresets = useMemo<readonly [SavedView<Record<string, never>>, ...SavedView<Record<string, never>>[]]>(
    () =>
      collectionViews.map((v) => ({ id: v.id, label: v.label, value: {} })) as [
        SavedView<Record<string, never>>,
        ...SavedView<Record<string, never>>[],
      ],
    [collectionViews],
  );

  return (
    <div className="sw-cv">
      <div className="sw-cv-main">
        <SavedViewsBar<Record<string, never>>
          label="任务视图"
          density={density}
          presets={boardPresets}
          activeId="board"
          currentValue={{}}
          readOnly
          onChange={(view) => onSwitchView(view.id)}
        />
        <RdSubmoduleOverviewBoard module="tasks" onFetchDashboard={onFetchDashboard} />
      </div>
    </div>
  );
}

export interface TasksWbsBulkActionsBarProps {
  selectedTasks: IpdTaskRecord[];
  clear: () => void;
  hasInitialData: boolean;
  onReloadTasks: () => Promise<void>;
  bulkFeedback: { tone: 'info' | 'danger'; text: string } | null;
  onBulkFeedback: (feedback: { tone: 'info' | 'danger'; text: string } | null) => void;
}

export function TasksWbsBulkActionsBar({
  selectedTasks,
  clear,
  hasInitialData,
  onReloadTasks,
  bulkFeedback,
  onBulkFeedback,
}: TasksWbsBulkActionsBarProps) {
  const viewer = useViewer();
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkPriority, setBulkPriority] = useState('');
  const [bulkAssignee, setBulkAssignee] = useState<Person>({ name: '' });
  const [bulkDueDate, setBulkDueDate] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);

  const uniqueCount = new Set(selectedTasks.map((t) => t.id)).size;
  const exceedsLimit = uniqueCount > MAX_BULK_EDIT_IDS;
  const hasPatch = Boolean(bulkStatus || bulkPriority || bulkAssignee.name || bulkDueDate);
  const disabled = !hasPatch || exceedsLimit || bulkSubmitting;

  const handleApplyBulkEdit = useCallback(async () => {
    const ids = Array.from(new Set(selectedTasks.map((t) => t.id)));
    if (!hasPatch || ids.length === 0 || ids.length > MAX_BULK_EDIT_IDS || bulkSubmitting) return;

    const patch: BulkEditPatch = {};
    if (bulkAssignee.userId) patch.assigneeUserId = bulkAssignee.userId;
    if (bulkAssignee.departmentName) patch.departmentName = bulkAssignee.departmentName;
    if (bulkStatus) patch.status = bulkStatus as any;
    if (bulkPriority) patch.priority = bulkPriority as any;
    if (bulkAssignee.name) patch.assigneeName = bulkAssignee.name;
    if (bulkDueDate) patch.dueDate = bulkDueDate;

    setBulkSubmitting(true);
    onBulkFeedback(null);
    try {
      const result = await bulkEditWorkItemsApi({ entityType: 'tasks', ids, patch });
      const summaryText = `已更新 ${result.updatedIds.length} 项${
        result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 项` : ''
      }${result.failed.length > 0 ? `，失败 ${result.failed.length} 项` : ''}`;
      onBulkFeedback({ tone: result.failed.length > 0 ? 'danger' : 'info', text: summaryText });
      setBulkStatus('');
      setBulkPriority('');
      setBulkAssignee({ name: '' });
      setBulkDueDate('');
      clear();
      if (!hasInitialData) {
        pages.tasks.invalidate(viewer);
        void onReloadTasks();
      }
    } catch (err: any) {
      onBulkFeedback({ tone: 'danger', text: errorText(err, '批量修改失败，请重试') });
    } finally {
      setBulkSubmitting(false);
    }
  }, [
    bulkAssignee,
    bulkDueDate,
    bulkPriority,
    bulkStatus,
    bulkSubmitting,
    clear,
    hasInitialData,
    hasPatch,
    onBulkFeedback,
    onReloadTasks,
    selectedTasks,
    viewer,
  ]);

  return (
    <>
      <RdSelect
        aria-label="批量修改状态"
        data-testid="bulk-select-status"
        value={bulkStatus}
        onValueChange={setBulkStatus}
        style={BULK_CONTROL_STYLE}
        options={[
          { value: '', label: '改状态…' },
          ...IPD_TASK_STATUSES.map((s) => ({ value: s, label: IPD_TASK_STATUS_LABELS[s] })),
        ]}
      />
      <RdSelect
        aria-label="批量修改优先级"
        data-testid="bulk-select-level"
        value={bulkPriority}
        onValueChange={setBulkPriority}
        style={BULK_CONTROL_STYLE}
        options={[
          { value: '', label: '改优先级…' },
          ...IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] })),
        ]}
      />
      <div style={{ width: 156 }}>
        <ResponsiblePersonPicker
          above
          label="批量修改责任人"
          testId="bulk-input-assignee"
          placeholder="改责任人…"
          value={bulkAssignee}
          onChange={setBulkAssignee}
          disabled={bulkSubmitting}
        />
      </div>
      <input
        type="date"
        aria-label="批量修改计划截止日"
        data-testid="bulk-input-due-date"
        value={bulkDueDate}
        onChange={(e) => setBulkDueDate(e.target.value)}
        style={BULK_CONTROL_STYLE}
      />
      <button
        type="button"
        data-testid="bulk-submit-btn"
        disabled={disabled}
        onClick={() => void handleApplyBulkEdit()}
        style={{
          ...BULK_SUBMIT_BASE,
          cursor: disabled ? 'not-allowed' : 'pointer',
          opacity: disabled ? 0.5 : 1,
        }}
      >
        {bulkSubmitting ? <Loader2 size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
        <span>应用修改</span>
      </button>
      {exceedsLimit ? (
        <span data-testid="bulk-limit-warning" style={BULK_DANGER_BADGE}>
          单次批量修改上限为 {MAX_BULK_EDIT_IDS} 项，请缩小勾选范围后再提交
        </span>
      ) : null}
      {bulkFeedback ? (
        <span
          data-testid="bulk-feedback"
          style={bulkFeedback.tone === 'danger' ? BULK_DANGER_BADGE : BULK_INFO_BADGE}
        >
          {bulkFeedback.text}
        </span>
      ) : null}
    </>
  );
}
