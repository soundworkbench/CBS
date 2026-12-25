import type {
  CollectionColumnOption,
  CollectionFilterDef,
  HierarchyTreeColumn,
  HierarchyTreeNode,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { ChevronDown, ChevronRight } from 'lucide-react';
import React from 'react';
import { defaultHidden, headings, locked } from '../../shared/adminConfig';
import {
  computeTaskOverdueDays,
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUSES,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_TYPE_LABELS,
  type IpdTaskPriority,
  type IpdTaskRecord,
  type IpdTaskStatus,
  type IpdTaskTreeNode,
} from '../../shared/ipd-ops/index';
import { columnWidth, type LedgerView } from '../admin-config/runtime';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import {
  cleanOwnerDisplayName,
  groupItems,
  groupItemsByOwner,
  type ListGroup,
  type ListGroupBy,
} from '../ui/listGrouping';
import { IPD_OPS_TOKENS, SemanticPill, type SemanticTone } from './sharedStyles';

const TASK_LOCKED_KEYS = new Set(locked.tasks);
const TASK_DEFAULT_HIDDEN_KEYS = new Set(defaultHidden.tasks);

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

function TaskTextCell({ value }: { value?: string | null }) {
  if (!value?.trim()) return <span className="cs-muted">—</span>;
  return (
    <div
      title={value}
      style={{
        maxWidth: '18em',
        whiteSpace: 'pre-wrap',
        overflowWrap: 'anywhere',
        display: '-webkit-box',
        WebkitBoxOrient: 'vertical',
        WebkitLineClamp: 2,
        overflow: 'hidden',
      }}
    >
      {value}
    </div>
  );
}

export function buildTaskHierarchyNodes(
  nodes: readonly IpdTaskTreeNode[],
): HierarchyTreeNode<IpdTaskRecord>[] {
  return nodes.map((node) => ({
    id: String(node.id),
    title: node.title,
    subtitle:
      node.rollupHint?.needsStatusSync && node.rollupHint.message ? (
        <span data-rollup-hint="true" style={{ color: IPD_OPS_TOKENS.warning }}>
          {node.rollupHint.message}
        </span>
      ) : undefined,
    data: node,
    ...(node.children.length > 0 ? { children: buildTaskHierarchyNodes(node.children) } : {}),
  }));
}

export function collectTaskTreeExpandableIds(nodes: readonly IpdTaskTreeNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: readonly IpdTaskTreeNode[]) => {
    for (const node of list) {
      if (node.children.length > 0) {
        ids.push(String(node.id));
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

export function buildTaskCollectionFilters({
  scopeFlat,
  phaseOptions,
  lineOptions,
  availableProjects,
  createRequest,
  projectId,
}: {
  scopeFlat: readonly IpdTaskRecord[];
  phaseOptions: ReadonlyArray<{ value: string; label: string; count?: number }>;
  lineOptions: ReadonlyArray<{ value: string; label: string }>;
  availableProjects: ReadonlyArray<{ projectId: string; projectName?: string }>;
  createRequest?: number;
  projectId?: string;
}): CollectionFilterDef<IpdTaskRecord>[] {
  const defs: CollectionFilterDef<IpdTaskRecord>[] = [
    {
      key: 'status',
      label: '状态',
      pinned: true,
      options: IPD_TASK_STATUSES.map((value) => ({
        value,
        label: IPD_TASK_STATUS_LABELS[value],
        count: scopeFlat.filter((t) => t.status === value).length,
      })),
    },
    {
      key: 'priority',
      label: '优先级',
      pinned: true,
      options: IPD_TASK_PRIORITIES.map((value) => ({
        value,
        label: IPD_TASK_PRIORITY_LABELS[value],
        count: scopeFlat.filter((t) => t.priority === value).length,
      })),
    },
    {
      key: 'phase',
      label: '项目阶段',
      pinned: true,
      options: [...phaseOptions],
    },
  ];
  if (createRequest === undefined) {
    defs.push({
      key: 'line',
      label: '产品线',
      pinned: true,
      options: [...lineOptions],
    });
  }
  if (!projectId && availableProjects.length > 0) {
    defs.push({
      key: 'project',
      label: '项目',
      pinned: true,
      options: availableProjects.map((p) => ({
        value: p.projectId,
        label: formatProjectDisplayName(p.projectId, p.projectName),
        count: scopeFlat.filter((t) => t.projectId === p.projectId).length,
      })),
    });
  }
  return defs;
}

export function buildTaskCollectionColumns(
  ledgerColumns: LedgerView['columns'],
  readOnly: boolean,
  options?: {
    projectNames?: ReadonlyMap<string, string | undefined>;
    typeLabelMap?: ReadonlyMap<string, string>;
  },
): CollectionColumnOption<IpdTaskRecord>[] {
  const widthByKey = new Map(ledgerColumns.map((c) => [c.key, c.width]));
  const orderedKeys: string[] = [];
  for (const col of ledgerColumns) {
    if (Object.hasOwn(headings.tasks, col.key) && !orderedKeys.includes(col.key)) {
      orderedKeys.push(col.key);
    }
  }
  for (const key of Object.keys(headings.tasks)) {
    if (!orderedKeys.includes(key)) orderedKeys.push(key);
  }
  const projectNames = options?.projectNames;
  const typeLabelMap = options?.typeLabelMap;
  const filterMetaByKey: Record<
    string,
    { filter: 'text' | 'number' | 'date'; filterValueGetter: (task: IpdTaskRecord) => string | number | null }
  > = {
    title: { filter: 'text', filterValueGetter: (t) => `${t.taskCode} ${t.title}`.trim() },
    projectName: {
      filter: 'text',
      filterValueGetter: (t) => formatProjectDisplayName(t.projectId, projectNames?.get(t.projectId)),
    },
    description: { filter: 'text', filterValueGetter: (t) => t.description || '' },
    progress: { filter: 'text', filterValueGetter: (t) => t.progress || '' },
    taskType: {
      filter: 'text',
      filterValueGetter: (t) => typeLabelMap?.get(t.taskType) ?? IPD_TASK_TYPE_LABELS[t.taskType] ?? t.taskType,
    },
    phase: { filter: 'text', filterValueGetter: (t) => t.phase?.trim() || '' },
    priority: { filter: 'text', filterValueGetter: (t) => IPD_TASK_PRIORITY_LABELS[t.priority] ?? t.priority },
    status: { filter: 'text', filterValueGetter: (t) => IPD_TASK_STATUS_LABELS[t.status] ?? t.status },
    ownerName: {
      filter: 'text',
      filterValueGetter: (t) => {
        const ext = t as IpdTaskRecord & { ownerName?: string | null };
        return cleanOwnerDisplayName(t.assigneeName) || cleanOwnerDisplayName(ext.ownerName) || '待分配';
      },
    },
    ownerRole: { filter: 'text', filterValueGetter: (t) => t.ownerRole || '' },
    hours: { filter: 'number', filterValueGetter: (t) => t.loggedHours ?? t.estimatedHours ?? null },
    dates: { filter: 'date', filterValueGetter: (t) => t.plannedEnd?.trim() || t.plannedStart?.trim() || '' },
  };
  return orderedKeys
    .filter((key) => !readOnly || key !== 'actions')
    .map((key) => {
      const tier = widthByKey.get(key) ?? 'standard';
      const px = columnWidth(tier);
      const isTitle = key === 'title';
      const filterMeta = filterMetaByKey[key];
      return {
        key,
        label: headings.tasks[key] ?? key,
        primary: isTitle,
        ...(isTitle ? { pinned: 'left' as const } : {}),
        locked: TASK_LOCKED_KEYS.has(key),
        defaultHidden: TASK_DEFAULT_HIDDEN_KEYS.has(key),
        ...(isTitle
          ? { minWidth: tier === 'wide' ? 240 : tier === 'compact' ? 180 : 220 }
          : { width: px, minWidth: px }),
        ...(filterMeta ? { filter: filterMeta.filter, filterValueGetter: filterMeta.filterValueGetter } : {}),
      };
    });
}

export interface BuildTaskTreeColumnsParams {
  ledgerColumns: LedgerView['columns'];
  readOnly: boolean;
  projectNames: ReadonlyMap<string, string | undefined>;
  typeLabelMap: ReadonlyMap<string, string>;
  onAddSubtask: (task: IpdTaskRecord) => void;
  onEditTask: (task: IpdTaskRecord) => void;
}

export function buildTaskTreeColumns({
  ledgerColumns,
  readOnly,
  projectNames,
  typeLabelMap,
  onAddSubtask,
  onEditTask,
}: BuildTaskTreeColumnsParams): HierarchyTreeColumn<IpdTaskRecord>[] {
  const renderersByKey: Record<string, (task: IpdTaskRecord) => React.ReactNode> = {
    projectName: (task) => {
      const name = formatProjectDisplayName(task.projectId, projectNames.get(task.projectId));
      return (
        <span className="rd-col-nowrap" title={name}>
          {name}
        </span>
      );
    },
    description: (task) => <TaskTextCell value={task.description} />,
    progress: (task) => <TaskTextCell value={task.progress} />,
    taskType: (task) => (
      <span className="rd-col-nowrap">
        {typeLabelMap.get(task.taskType) ?? IPD_TASK_TYPE_LABELS[task.taskType] ?? task.taskType}
      </span>
    ),
    phase: (task) => {
      const label = task.phase?.trim();
      return label ? (
        <span className="rd-col-nowrap" title={label} data-task-phase={task.taskCode}>
          {label}
        </span>
      ) : (
        <span className="cs-muted">—</span>
      );
    },
    priority: (task) => (
      <span className="rd-col-nowrap">
        <SemanticPill label={IPD_TASK_PRIORITY_LABELS[task.priority]} tone={PRIORITY_TONE[task.priority]} />
      </span>
    ),
    status: (task) => {
      const showOverdue =
        typeof task.overdueDays === 'number' &&
        task.overdueDays > 0 &&
        task.status !== 'done' &&
        task.status !== 'cancelled';
      return (
        <span
          className="rd-col-nowrap"
          data-task-row={task.taskCode}
          onClick={(e) => {
            e.stopPropagation();
            onEditTask(task);
          }}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}
        >
          <SemanticPill label={IPD_TASK_STATUS_LABELS[task.status]} tone={STATUS_TONE[task.status]} />
          {showOverdue ? (
            <span data-task-overdue={task.taskCode}>
              <SemanticPill label={`超期 ${task.overdueDays} 天`} tone="danger" />
            </span>
          ) : null}
        </span>
      );
    },
    ownerName: (task) => {
      const ext = task as IpdTaskRecord & { ownerName?: string | null };
      return (
        <span className="rd-col-nowrap">
          {cleanOwnerDisplayName(task.assigneeName) || cleanOwnerDisplayName(ext.ownerName) || '待分配'}
        </span>
      );
    },
    ownerRole: (task) => <span className="rd-col-nowrap">{task.ownerRole || '—'}</span>,
    hours: (task) => {
      const { estimatedHours, loggedHours } = task;
      if (estimatedHours == null && loggedHours == null) {
        return <span className="cs-muted rd-align-right">—</span>;
      }
      const est = Number(estimatedHours ?? 0);
      const logged = Number(loggedHours ?? 0);
      const pct = est > 0 ? Math.min(100, Math.round((logged / est) * 100)) : logged > 0 ? 100 : 0;
      const tone = est > 0 && logged > est ? 'danger' : pct >= 100 ? 'ok' : undefined;
      return (
        <div className="rd-mini-bar-wrap rd-align-right rd-col-nowrap" data-task-hours={task.taskCode}>
          <div className="rd-mini-bar">
            <div className="rd-mini-bar-fill" data-tone={tone} style={{ width: `${pct}%` }} />
          </div>
          <span>
            {logged}h / {est > 0 ? `${est}h` : '—'}
          </span>
        </div>
      );
    },
    dates: (task) => {
      const start = task.plannedStart?.trim() || '';
      const end = task.plannedEnd?.trim() || '';
      if (!start && !end) return <span className="cs-muted">—</span>;
      const label =
        start && end
          ? start === end
            ? end
            : `${start} – ${end}`
          : end
            ? `截止 ${end}`
            : `${start} 起`;
      const isClosed = task.status === 'done' || task.status === 'cancelled';
      const overdueDays = !isClosed
        ? typeof task.overdueDays === 'number' && task.overdueDays > 0
          ? task.overdueDays
          : computeTaskOverdueDays(task.status, end)
        : 0;
      const isOverdue = overdueDays > 0;
      return (
        <span
          className="rd-col-nowrap"
          data-task-time={task.taskCode}
          data-task-time-overdue={isOverdue ? 'true' : undefined}
          style={isOverdue ? { color: IPD_OPS_TOKENS.danger, fontWeight: 500 } : undefined}
          title={isOverdue ? `${label}（已逾期 ${overdueDays} 天）` : label}
        >
          {label}
          {isOverdue ? `（已逾期 ${overdueDays} 天）` : null}
        </span>
      );
    },
    actions: (task) => (
      <div className="rd-inline-actions">
        <Button
          size="sm"
          variant="ghost"
          data-add-subtask={task.taskCode}
          onClick={(e) => {
            e.stopPropagation();
            onAddSubtask(task);
          }}
        >
          + 子任务
        </Button>
        <Button
          size="sm"
          variant="ghost"
          data-edit-task={task.taskCode}
          onClick={(e) => {
            e.stopPropagation();
            onEditTask(task);
          }}
        >
          编辑
        </Button>
      </div>
    ),
  };

  const orderedKeys: string[] = [];
  for (const col of ledgerColumns) {
    if (Object.hasOwn(headings.tasks, col.key) && col.key !== 'title' && !orderedKeys.includes(col.key)) {
      orderedKeys.push(col.key);
    }
  }
  for (const key of Object.keys(headings.tasks)) {
    if (key !== 'title' && !orderedKeys.includes(key)) orderedKeys.push(key);
  }

  return orderedKeys
    .filter((key) => !readOnly || key !== 'actions')
    .map((key) => ({
      key,
      label: headings.tasks[key] ?? key,
      align: key === 'hours' ? ('right' as const) : undefined,
      render: renderersByKey[key]!,
    }));
}

export function groupTasksForList(
  rows: readonly IpdTaskRecord[],
  groupBy: ListGroupBy,
  projectLines: ReadonlyMap<string, string>,
  projectNames: ReadonlyMap<string, string | undefined>,
): ListGroup<IpdTaskRecord>[] | null {
  if (groupBy === 'none') return null;
  if (groupBy === 'productLine') {
    return groupItems(rows, (task) => projectLines.get(task.projectId), '未分类产品线');
  }
  if (groupBy === 'project') {
    return groupItems(
      rows,
      (task) => (task.projectId ? formatProjectDisplayName(task.projectId, projectNames.get(task.projectId)) : ''),
      '未关联项目',
    );
  }
  return groupItemsByOwner(
    rows,
    (task) => {
      const ext = task as IpdTaskRecord & { ownerUserId?: string | null; ownerName?: string | null };
      return {
        userId: task.assigneeUserId,
        name: task.assigneeName,
        fallbackUserId: ext.ownerUserId,
        fallbackName: ext.ownerName,
      };
    },
    '待分配',
  );
}

export function TasksGroupedList({
  groups,
  columns,
  collapsedGroups,
  selectedIds,
  onToggleGroup,
  onOpenDetail,
}: {
  groups: readonly ListGroup<IpdTaskRecord>[];
  columns: readonly HierarchyTreeColumn<IpdTaskRecord>[];
  collapsedGroups: ReadonlySet<string>;
  selectedIds: ReadonlySet<number>;
  onToggleGroup: (key: string) => void;
  onOpenDetail: (task: IpdTaskRecord) => void;
}) {
  return (
    <div data-slot="collection-grouped-list" className="rd-ledger-table-wrap">
      {groups.map((group) => {
        const isCollapsed = collapsedGroups.has(group.key);
        return (
          <div key={group.key} style={{ borderBottom: '1px solid var(--border)' }}>
            <div
              data-list-group-header={group.key}
              data-collapsed={isCollapsed ? 'true' : 'false'}
              style={{ background: 'var(--muted)', padding: '6px 12px' }}
            >
              <button
                type="button"
                aria-expanded={!isCollapsed}
                data-group-toggle={group.key}
                onClick={() => onToggleGroup(group.key)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  width: '100%',
                  border: 0,
                  background: 'transparent',
                  padding: 0,
                  cursor: 'pointer',
                  color: 'var(--foreground)',
                  fontWeight: 600,
                  fontSize: 12.5,
                  textAlign: 'left',
                }}
              >
                {isCollapsed ? <ChevronRight size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
                <span>{group.label}</span>
                <span
                  data-group-count={group.items.length}
                  style={{
                    fontSize: 12,
                    fontWeight: 500,
                    color: 'var(--muted-foreground)',
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  ({group.items.length})
                </span>
              </button>
            </div>
            {!isCollapsed &&
              group.items.map((task) => (
                <div
                  key={task.id}
                  role="row"
                  data-selected={selectedIds.has(task.id)}
                  data-clickable="true"
                  onClick={(event) => {
                    const target = event.target as Element;
                    if (target.closest('button, input, [role="checkbox"]')) return;
                    onOpenDetail(task);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '6px 12px',
                    borderTop: '1px solid var(--border)',
                    cursor: 'pointer',
                  }}
                >
                  <div role="gridcell" style={{ flex: '1 1 220px', minWidth: 180, overflow: 'hidden' }}>
                    <button
                      type="button"
                      className="sw-cv-open"
                      data-record-id={String(task.id)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenDetail(task);
                      }}
                    >
                      {task.title}
                    </button>
                  </div>
                  {columns.map((col) => (
                    <div
                      key={col.key}
                      role="gridcell"
                      style={{ flex: '0 0 120px', minWidth: 80, overflow: 'hidden' }}
                    >
                      {'render' in col ? col.render(task) : null}
                    </div>
                  ))}
                </div>
              ))}
          </div>
        );
      })}
    </div>
  );
}
