import React, { useMemo } from 'react';
import { Trash2 } from 'lucide-react';
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
  InlineEditableTable, type InlineEditableColumn, type InlineEditableRow,
} from '@soundworkbench/workbench-kit';
import { EmptyState } from '@soundworkbench/workbench-kit/patterns';
import {
  IPD_TIMESHEET_CATEGORY_LABELS, IPD_TIMESHEET_ONSITE_LABELS, IPD_TIMESHEET_ONSITE_TYPES,
  IPD_TIMESHEET_WORK_TYPES, IPD_TIMESHEET_WORK_TYPE_LABELS,
  type IpdTimesheetOnsiteType, type IpdTimesheetRecord, type IpdTimesheetUpdateInput,
  type IpdTimesheetWorkType,
} from '../../shared/ipd-ops/index';
import { errorText } from '../api/feedback';
import { Button } from '../ui/timesheetControls';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { canEdit } from './writeback';
import type { ProjectOption } from './TimesheetView';

const SR_ONLY_STYLE: React.CSSProperties = {
  position: 'absolute',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: 'hidden',
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
  border: 0,
};

const MEEGLE_FIELD_MAP: Record<string, string> = {
  projectId: 'project_id',
  workType: 'work_type',
  hours: 'hours',
  summary: 'summary',
};

export interface TimesheetInlineTableProps {
  rows: IpdTimesheetRecord[];
  loading: boolean;
  readOnly: boolean;
  isAdmin: boolean;
  currentUserId?: string;
  fixedProjectId?: string;
  derivedProjects: ProjectOption[];
  deleting: boolean;
  confirmDeleteId: number | null;
  onSetConfirmDeleteId: (id: number | null) => void;
  onConfirmDelete: (entry: IpdTimesheetRecord) => Promise<void>;
  onEditDrawer: (entry: IpdTimesheetRecord) => void;
  onUpdateTimesheet: (id: number, input: IpdTimesheetUpdateInput) => Promise<IpdTimesheetRecord>;
  onRowSaved: (saved: IpdTimesheetRecord) => void;
  onError: (message: string | null) => void;
}

export function TimesheetInlineTable({
  rows,
  loading,
  readOnly,
  isAdmin,
  currentUserId,
  fixedProjectId,
  derivedProjects,
  deleting,
  confirmDeleteId,
  onSetConfirmDeleteId,
  onConfirmDelete,
  onEditDrawer,
  onUpdateTimesheet,
  onRowSaved,
  onError,
}: TimesheetInlineTableProps) {
  const rowMap = useMemo(() => {
    const map = new Map<string, IpdTimesheetRecord>();
    for (const row of rows) map.set(String(row.id), row);
    return map;
  }, [rows]);

  const projectOptions = useMemo(
    () => derivedProjects.map((p) => ({
      value: p.projectId,
      label: formatProjectDisplayName(p.projectId, p.projectName),
    })),
    [derivedProjects],
  );

  const columns = useMemo<InlineEditableColumn[]>(() => [
    { key: 'entryDate', label: '日期' },
    {
      key: 'projectId',
      label: '所属项目',
      editable: !fixedProjectId && projectOptions.length > 0,
      inputType: 'select',
      options: projectOptions,
    },
    { key: 'department', label: '部门' },
    {
      key: 'workType',
      label: '工作类型',
      editable: true,
      inputType: 'select',
      options: IPD_TIMESHEET_WORK_TYPES.map((type) => ({
        value: type,
        label: IPD_TIMESHEET_WORK_TYPE_LABELS[type],
      })),
    },
    { key: 'category', label: '费用类别' },
    {
      key: 'hours',
      label: '实际工时',
      unit: 'h',
      align: 'right',
      editable: true,
      inputType: 'number',
      validate: (raw) => {
        const n = Number(raw);
        if (!raw.trim() || !Number.isFinite(n) || n < 0.5 || n > 24) {
          return '工时须在 0.5–24 小时之间';
        }
        return null;
      },
    },
    {
      key: 'onsiteType',
      label: '驻场状态',
      editable: true,
      inputType: 'select',
      options: IPD_TIMESHEET_ONSITE_TYPES.map((type) => ({
        value: type,
        label: IPD_TIMESHEET_ONSITE_LABELS[type],
      })),
    },
    {
      key: 'summary',
      label: '工作摘要',
      editable: true,
      inputType: 'text',
      validate: (raw) => {
        const text = raw.trim();
        if (!text) return '工作摘要不能为空';
        if (text.length > 600) return '工作摘要不能超过 600 字';
        return null;
      },
    },
  ], [fixedProjectId, projectOptions]);

  const inlineRows = useMemo<InlineEditableRow[]>(() => rows.map((row) => ({
    id: String(row.id),
    values: {
      entryDate: row.entryDate,
      projectId: row.projectId,
      department: row.department || '—',
      workType: row.workType,
      category: IPD_TIMESHEET_CATEGORY_LABELS[row.category],
      hours: row.hours,
      onsiteType: row.onsiteType,
      summary: row.summary,
    },
  })), [rows]);

  const isCellEditable = (inlineRow: InlineEditableRow, column: InlineEditableColumn): boolean => {
    if (readOnly) return false;
    const record = rowMap.get(inlineRow.id);
    if (!record) return false;
    const canModify = isAdmin || (Boolean(currentUserId) && record.submittedByUserId === currentUserId);
    if (!canModify) return false;
    if (record.sourceSystem === 'meegle') {
      const mapped = MEEGLE_FIELD_MAP[column.key];
      if (!mapped) return false;
      return canEdit(record, mapped) && (mapped !== 'project_id' || !fixedProjectId);
    }
    return true;
  };

  const handleCommitCell = async (
    rowId: string,
    colKey: string,
    nextValue: string | number,
  ): Promise<boolean> => {
    const record = rowMap.get(rowId);
    if (!record || readOnly) return false;
    const patch: IpdTimesheetUpdateInput = { lockVersion: record.lockVersion };

    if (colKey === 'hours') {
      const numeric = Number(nextValue);
      if (!Number.isFinite(numeric) || numeric < 0.5 || numeric + record.transitHours > 24) {
        onError('实际工时与在途时长合计不能超过 24 小时');
        return false;
      }
      patch.hours = numeric;
    } else if (colKey === 'summary') {
      const text = String(nextValue).trim();
      if (!text) return false;
      patch.summary = text;
    } else if (colKey === 'projectId') {
      const nextProjectId = String(nextValue).trim();
      if (!nextProjectId) return false;
      const proj = derivedProjects.find((item) => item.projectId === nextProjectId);
      patch.projectId = nextProjectId;
      patch.projectName = proj?.projectName || nextProjectId;
      patch.taskId = null;
      patch.taskCode = null;
    } else if (colKey === 'workType') {
      patch.workType = String(nextValue) as IpdTimesheetWorkType;
    } else if (colKey === 'onsiteType') {
      const nextOnsite = String(nextValue) as IpdTimesheetOnsiteType;
      patch.onsiteType = nextOnsite;
      if (nextOnsite === 'none') {
        patch.onsiteAllowanceEligible = false;
        patch.transitHours = 0;
      } else {
        patch.onsiteAllowanceEligible = true;
      }
    } else {
      return false;
    }

    onError(null);
    try {
      const saved = await onUpdateTimesheet(record.id, patch);
      onRowSaved(saved);
      return true;
    } catch (err) {
      onError(errorText(err, '更新工时失败'));
      return false;
    }
  };

  const renderRowActions = (inlineRow: InlineEditableRow) => {
    const entry = rowMap.get(inlineRow.id);
    if (!entry) return null;
    const rowMarker = (
      <span style={SR_ONLY_STYLE} data-timesheet-row={entry.id}>
        {entry.entryDate}
      </span>
    );
    if (readOnly) {
      return <>{rowMarker}<span className="cs-muted">只读</span></>;
    }
    const canDelete = isAdmin || (Boolean(currentUserId) && entry.submittedByUserId === currentUserId);
    if (!canDelete) return <>{rowMarker}<span className="cs-muted">只读</span></>;
    if (entry.sourceSystem === 'meegle') {
      return (
        <>
          {rowMarker}
          {entry.writebackEnabled
            ? <Button size="sm" variant="ghost" onClick={() => onEditDrawer(entry)}>编辑</Button>
            : <span>飞书只读</span>}
        </>
      );
    }
    if (confirmDeleteId === entry.id) {
      return (
        <>
          {rowMarker}
          <AlertDialog open onOpenChange={(open) => { if (!open && !deleting) onSetConfirmDeleteId(null); }}>
            <AlertDialogContent>
              <AlertDialogTitle>确认删除这条工时记录？</AlertDialogTitle>
              <AlertDialogDescription>{entry.entryDate} · {entry.projectName} · {entry.totalHours} h</AlertDialogDescription>
              <AlertDialogCancel disabled={deleting}>取消</AlertDialogCancel>
              <Button variant="danger" size="sm" data-confirm-delete-timesheet={entry.id}
                loading={deleting} onClick={() => void onConfirmDelete(entry)}>确认删除</Button>
            </AlertDialogContent>
          </AlertDialog>
        </>
      );
    }
    return (
      <>
        {rowMarker}
        <Button size="sm" variant="ghost" aria-label={`删除工时记录 ${entry.id}`}
          data-delete-timesheet={entry.id} disabled={deleting} onClick={() => onSetConfirmDeleteId(entry.id)}>
          <Trash2 size={16} aria-hidden="true" />
        </Button>
      </>
    );
  };

  if (loading) {
    return <div role="status" className="cs-muted" style={{ padding: '20px 14px' }}>加载工时明细…</div>;
  }

  if (!inlineRows.length) {
    return <EmptyState title="没有匹配的工时记录" />;
  }

  return (
    <div className="rd-timesheet-inline-wrap" style={{ width: '100%', overflowX: 'auto' }}>
      <InlineEditableTable
        aria-label="近期工时填报明细"
        columns={columns}
        rows={inlineRows}
        readOnly={readOnly}
        isCellEditable={isCellEditable}
        onCommitCell={handleCommitCell}
        renderRowActions={renderRowActions}
        rowActionsLabel={readOnly ? '状态' : '操作'}
      />
    </div>
  );
}
