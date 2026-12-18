import { type LedgerView, useDictionary } from '../admin-config/runtime';
import { Button, Checkbox, WorkbenchDataTable } from '@soundworkbench/workbench-kit/patterns';
import type { ColumnDef } from '@tanstack/react-table';
import React from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_TYPE_LABELS,
  type IpdTaskPriority,
  type IpdTaskStatus,
  type IpdTaskTreeNode,
} from '../../shared/ipd-ops/index';
import {
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  SemanticPill,
  type SemanticTone,
} from './sharedStyles';

const PRIORITY_TONE: Record<IpdTaskPriority, SemanticTone> = {
  P0: 'danger',
  P1: 'warning',
  P2: 'neutral',
};

const STATUS_TONE: Record<IpdTaskStatus, SemanticTone> = {
  todo: 'neutral',
  in_progress: 'info',
  blocked: 'danger',
  done: 'success',
  cancelled: 'neutral',
};

export interface TaskWbsTableProps {
  readOnly?: boolean;
  ledger: LedgerView;
  loading: boolean;
  visibleRows: IpdTaskTreeNode[];
  collapsedIds: Set<number>;
  selectedIds: Set<number>;
  projectOptions?: ReadonlyArray<{ projectId: string; projectName?: string }>;
  onToggleExpand: (taskId: number) => void;
  onToggleSelect: (taskId: number) => void;
  onToggleSelectAll: () => void;
  onAddSubtask: (node: IpdTaskTreeNode) => void;
  onEditTask: (node: IpdTaskTreeNode) => void;
}

type TaskRow = Pick<TaskWbsTableProps, 'onToggleExpand' | 'onToggleSelect' | 'onAddSubtask' | 'onEditTask'> & {
  typeLabel: string;
  node: IpdTaskTreeNode;
  projectName: string;
  checked: boolean;
  isCollapsed: boolean;
};

function TaskTextCell({ value }: { value?: string | null }) {
  if (!value?.trim()) return <span className="cs-muted">—</span>;
  return <div title={value} style={{
    width: '14em', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden',
  }}>{value}</div>;
}

// Stable cell renderers keep focus on the disclosure button while the tree changes.
const taskColumns: ColumnDef<TaskRow>[] = [
  { id: 'title', header: '任务编号 / WBS 层级标题', cell: ({ row }) => {
    const { node, projectName, isCollapsed, onToggleExpand } = row.original;
    const hasChildren = node.children.length > 0;
    return (
      <div data-task-row={node.taskCode} style={{ display: 'flex', alignItems: 'center', gap: 6, paddingLeft: node.depth * 20 }}>
        {hasChildren ? (
          <button
            type="button"
            aria-expanded={!isCollapsed}
            aria-label={`${isCollapsed ? '展开' : '折叠'} ${projectName}：${node.title}（${node.taskCode}）`}
            data-task-toggle={node.taskCode}
            onClick={() => onToggleExpand(node.id)}
            style={{
              width: 22,
              height: 22,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: NEUTRAL_BORDER,
              borderRadius: 5,
              background: IPD_OPS_TOKENS.surface,
              color: IPD_OPS_TOKENS.textSecondary,
              cursor: 'pointer',
              flexShrink: 0,
            }}
          >
            {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
          </button>
        ) : (
          <span style={{ width: 22, display: 'inline-block', flexShrink: 0 }} />
        )}
        <div style={{ minWidth: 0 }}>
          <div title={node.title} style={{
            fontWeight: 500, color: IPD_OPS_TOKENS.textPrimary, overflowWrap: 'anywhere',
            display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden',
          }}>
            {node.title}
            {node.sourceSystem === 'meegle' && (
              <span className="rd-ro-badge" data-task-sync-badge={node.taskCode} style={{ marginLeft: 6 }}>
                {node.localEditedFields && node.localEditedFields.length > 0 ? '飞书同步 · 已编辑' : '飞书同步'}
              </span>
            )}
          </div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              flexWrap: 'wrap',
              overflowWrap: 'anywhere',
              fontSize: 11.5,
              color: IPD_OPS_TOKENS.textSecondary,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>{node.taskCode}</span>
            <span>{projectName}</span>
            {hasChildren ? <span>{node.children.length} 项子任务</span> : null}
            {node.rollupHint?.needsStatusSync && node.rollupHint.message ? (
              <span data-rollup-hint="true" style={{ color: IPD_OPS_TOKENS.warning }}>
                {node.rollupHint.message}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    );
  } },
  { id: 'description', header: '任务描述', cell: ({ row }) => <TaskTextCell value={row.original.node.description} /> },
  { id: 'progress', header: '任务进展', cell: ({ row }) => <TaskTextCell value={row.original.node.progress} /> },
  { id: 'type', header: '类型 / 阶段', cell: ({ row: { original: { node, typeLabel } } }) => <div className="rd-col-nowrap">
    <div>{typeLabel}</div><small>{node.phase}</small>
  </div> },
  { id: 'priority', header: '优先级', cell: ({ row }) => {
    const { priority } = row.original.node;
    return <span className="rd-col-nowrap"><SemanticPill label={IPD_TASK_PRIORITY_LABELS[priority]} tone={PRIORITY_TONE[priority]} /></span>;
  } },
  { id: 'status', header: '状态', cell: ({ row }) => {
    const { status } = row.original.node;
    return <span className="rd-col-nowrap"><SemanticPill label={IPD_TASK_STATUS_LABELS[status]} tone={STATUS_TONE[status]} /></span>;
  } },
  { id: 'owner', header: '负责角色', cell: ({ row }) => {
    const { ownerRole, assigneeName } = row.original.node;
    return <div className="rd-col-nowrap">{ownerRole}{assigneeName && assigneeName !== ownerRole && <small>{assigneeName}</small>}</div>;
  } },
  { id: 'hours', header: () => <span className="rd-align-right">预计/已录工时</span>, cell: ({ row }) => {
    const { estimatedHours, loggedHours } = row.original.node;
    if (estimatedHours == null && loggedHours == null) return <span className="cs-muted rd-align-right">—</span>;
    const est = Number(estimatedHours ?? 0);
    const logged = Number(loggedHours ?? 0);
    const pct = est > 0 ? Math.min(100, Math.round((logged / est) * 100)) : logged > 0 ? 100 : 0;
    const tone = est > 0 && logged > est ? 'danger' : pct >= 100 ? 'ok' : undefined;
    return (
      <div className="rd-mini-bar-wrap rd-align-right rd-col-nowrap" data-task-hours={row.original.node.taskCode}>
        <div className="rd-mini-bar">
          <div className="rd-mini-bar-fill" data-tone={tone} style={{ width: `${pct}%` }} />
        </div>
        <span>{logged}h / {est > 0 ? `${est}h` : '—'}</span>
      </div>
    );
  } },
  { id: 'dates', header: '计划起止', cell: ({ row }) => {
    const { plannedStart, plannedEnd } = row.original.node;
    return <span className="rd-col-nowrap">{plannedStart || '—'} ~ {plannedEnd || '—'}</span>;
  } },
  { id: 'actions', header: '操作', cell: ({ row }) => {
    const { node, onAddSubtask, onEditTask } = row.original;
    return <div className="rd-inline-actions">
      <Button size="sm" variant="outline" data-add-subtask={node.taskCode} onClick={() => onAddSubtask(node)}>+ 子任务</Button>
      <Button size="sm" variant="outline" data-edit-task={node.taskCode} onClick={() => onEditTask(node)}>编辑</Button>
    </div>;
  } },
];

function TaskSelection({ node, checked, onToggleSelect }: TaskRow) {
  return <span onClick={e => e.stopPropagation()}><Checkbox aria-label={`选择任务 ${node.taskCode}`} data-task-select={node.id}
    checked={checked} onCheckedChange={() => onToggleSelect(node.id)} /></span>;
}

export function TaskWbsTable({
  readOnly,
  ledger,
  loading,
  visibleRows,
  collapsedIds,
  selectedIds,
  projectOptions = [],
  onToggleExpand,
  onToggleSelect,
  onToggleSelectAll,
  onAddSubtask,
  onEditTask,
}: TaskWbsTableProps) {
  const types = useDictionary('task_type');
  const ordered = ledger.order(taskColumns, true);
  const projectNames = new Map(projectOptions.map(({ projectId, projectName }) => [projectId, projectName]));
  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedIds.has(r.id));

  const data = visibleRows.map(node => ({
    node, typeLabel: types.label(node.taskType, IPD_TASK_TYPE_LABELS[node.taskType]), projectName: projectNames.get(node.projectId) || node.projectId,
    checked: selectedIds.has(node.id), isCollapsed: collapsedIds.has(node.id),
    onToggleExpand, onToggleSelect, onAddSubtask, onEditTask,
  }));
  return (
    <div data-ipd-ops-table="tasks">
      <WorkbenchDataTable<TaskRow> label="研发任务表" data={data} rowKey={row => row.node.id}
        loading={loading && !data.length} selected={row => row.checked}
        pagination={null} empty="暂无匹配的研发任务记录"
        columns={readOnly ? ordered.filter(c => c.id !== 'actions') : [{
          id: 'select',
          header: () => <Checkbox aria-label="全选研发任务" checked={allVisibleSelected} onCheckedChange={onToggleSelectAll} />,
          cell: ({ row }) => <TaskSelection {...row.original} />,
        }, ...ordered]}
      />
    </div>
  );
}
