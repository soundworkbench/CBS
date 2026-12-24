import { type LedgerView, useDictionary } from '../admin-config/runtime';
import {
  Button,
  Checkbox,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@soundworkbench/workbench-kit/patterns';
import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import {
  computeTaskOverdueDays,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUS_LABELS,
  IPD_TASK_TYPE_LABELS,
  type IpdTaskPriority,
  type IpdTaskStatus,
  type IpdTaskTreeNode,
} from '../../shared/ipd-ops/index';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import {
  cleanOwnerDisplayName,
  groupItems,
  groupItemsByOwner,
  ListGroupHeaderRow,
  useCollapsedGroups,
  type ListGroupBy,
} from '../ui/listGrouping';
import {
  IPD_OPS_TOKENS,
  SemanticPill,
  type SemanticTone,
} from './sharedStyles';

const TREE_BASE_LEFT = 12;
const TREE_INDENT_STEP = 22;
const TREE_TOGGLE_SIZE = 20;

function treeGuideX(depth: number): number {
  return TREE_BASE_LEFT + Math.max(0, depth) * TREE_INDENT_STEP + 9.5;
}

interface TreeGuidePass {
  depth: number;
  left: number;
  ownerRowKey: string;
}

interface TreeGuideInfo {
  hasVisibleChildren: boolean;
  stemLeft: number | null;
  passThroughs: TreeGuidePass[];
  elbow: {
    depth: number;
    left: number;
    ownerRowKey: string;
  } | null;
}

export function computeOutlineNumbers(depths: number[]): string[] {
  const counters: number[] = [];
  return depths.map((rawDepth) => {
    const lvl = Math.max(0, rawDepth);
    while (counters.length < lvl) counters.push(1);
    if (counters.length === lvl) counters.push(0);
    counters.length = lvl + 1;
    counters[lvl] = (counters[lvl] ?? 0) + 1;
    return counters.join('.');
  });
}

export function computeTreeGuides(
  rows: Array<{ depth: number; rowKey: string }>,
): TreeGuideInfo[] {
  const stack: Array<{ index: number; depth: number; rowKey: string }> = [];
  const parentOf: Array<{ index: number; depth: number; rowKey: string } | null> = [];
  const ancestorsOf: Array<Array<{ index: number; depth: number; rowKey: string }>> = [];
  const lastChildIndexOfParent = new Map<number, number>();

  for (let i = 0; i < rows.length; i++) {
    const { depth, rowKey } = rows[i]!;
    while (stack.length > 0 && stack[stack.length - 1]!.depth >= depth) {
      stack.pop();
    }
    const parent = stack.length > 0 ? stack[stack.length - 1]! : null;
    parentOf.push(parent);
    ancestorsOf.push([...stack]);
    if (parent) {
      lastChildIndexOfParent.set(parent.index, i);
    }
    stack.push({ index: i, depth, rowKey });
  }

  return rows.map(({ depth }, i) => {
    const hasVisibleChildren = lastChildIndexOfParent.has(i);
    const parent = parentOf[i];
    const passThroughs: TreeGuidePass[] = [];
    for (const anc of ancestorsOf[i]!) {
      const lastChildIdx = lastChildIndexOfParent.get(anc.index) ?? -1;
      if (i < lastChildIdx) {
        passThroughs.push({
          depth: anc.depth,
          left: treeGuideX(anc.depth),
          ownerRowKey: anc.rowKey,
        });
      }
    }
    return {
      hasVisibleChildren,
      stemLeft: hasVisibleChildren ? treeGuideX(depth) : null,
      passThroughs,
      elbow: parent
        ? {
            depth: parent.depth,
            left: treeGuideX(parent.depth),
            ownerRowKey: parent.rowKey,
          }
        : null,
    };
  });
}

export function TreeGuidesOverlay(_props: {
  guideInfo: TreeGuideInfo;
  depth: number;
  rowKey: string;
  hoveredRowKey: string | null;
  contentPadLeft: number;
}) {
  return null;
}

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
  density?: 'comfortable' | 'compact';
  groupBy?: ListGroupBy;
  visibleRows: IpdTaskTreeNode[];
  collapsedIds: Set<number>;
  selectedIds: Set<number>;
  projectOptions?: ReadonlyArray<{ projectId: string; projectName?: string; productLine?: string }>;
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
  outlineNo: string;
};

interface TaskColumnSpec {
  id: string;
  header: React.ReactNode;
  size?: number;
  cellClassName?: string;
  cellStyle?: React.CSSProperties;
  stopRowClick?: boolean;
  render: (row: TaskRow) => React.ReactNode;
}

function TaskTextCell({ value }: { value?: string | null }) {
  if (!value?.trim()) return <span className="cs-muted">—</span>;
  return <div title={value} style={{
    width: '14em', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
    display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 2, overflow: 'hidden',
  }}>{value}</div>;
}

const taskColumns: TaskColumnSpec[] = [
  {
    id: 'title',
    header: '任务标题',
    cellClassName: 'tree-cell rd-tree-cell',
    cellStyle: { paddingLeft: 0 },
    render: (row) => {
      const { node, projectName, isCollapsed, onToggleExpand, onEditTask } = row;
      const hasChildren = node.children.length > 0;
      const depth = Math.max(0, node.depth);
      const contentPadLeft =
        depth === 0
          ? TREE_BASE_LEFT
          : TREE_BASE_LEFT + depth * TREE_INDENT_STEP + (hasChildren ? 0 : TREE_TOGGLE_SIZE + 6);
      return (
        <div data-task-row={node.taskCode} style={{ position: 'relative' }}>
          <div className="tree-content" style={{ paddingLeft: `${contentPadLeft}px` }}>
            {hasChildren ? (
              <button
                type="button"
                className="rd-tree-toggle"
                aria-expanded={!isCollapsed}
                aria-label={`${isCollapsed ? '展开' : '折叠'} ${projectName}：${node.title}`}
                data-task-toggle={node.taskCode}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleExpand(node.id);
                }}
              >
                {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              </button>
            ) : null}
            <div style={{ minWidth: 0 }}>
              <button
                type="button"
                title={node.title}
                className="rd-cell-clamp-2 rd-tree-title-link"
                data-task-title-link={node.taskCode}
                onClick={(e) => {
                  e.stopPropagation();
                  onEditTask(node);
                }}
                style={{
                  fontWeight: 500,
                  overflowWrap: 'anywhere',
                  display: '-webkit-box',
                  WebkitBoxOrient: 'vertical',
                  WebkitLineClamp: 2,
                  overflow: 'hidden',
                }}
              >
                {node.title}
              </button>
              {hasChildren || (node.rollupHint?.needsStatusSync && node.rollupHint.message) ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: IPD_OPS_TOKENS.textSecondary }}>
                  {hasChildren ? <span>{node.children.length} 项子任务</span> : null}
                  {node.rollupHint?.needsStatusSync && node.rollupHint.message ? (
                    <span data-rollup-hint="true" style={{ color: IPD_OPS_TOKENS.warning }}>
                      {node.rollupHint.message}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      );
    },
  },
  {
    id: 'projectName',
    header: '所属项目',
    render: ({ projectName }) => (
      <span className="rd-col-nowrap" title={projectName}>{projectName}</span>
    ),
  },
  {
    id: 'description',
    header: '任务描述',
    render: ({ node }) => <TaskTextCell value={node.description} />,
  },
  {
    id: 'progress',
    header: '任务进展',
    render: ({ node }) => <TaskTextCell value={node.progress} />,
  },
  {
    id: 'taskType',
    header: '任务类型',
    render: ({ typeLabel }) => <span className="rd-col-nowrap">{typeLabel}</span>,
  },
  {
    id: 'phase',
    header: '项目阶段',
    render: ({ node }) => {
      const label = node.phase?.trim();
      return label ? (
        <span className="rd-col-nowrap" title={label} data-task-phase={node.taskCode}>{label}</span>
      ) : (
        <span className="cs-muted">—</span>
      );
    },
  },
  {
    id: 'priority',
    header: '优先级',
    render: ({ node }) => (
      <span className="rd-col-nowrap">
        <SemanticPill label={IPD_TASK_PRIORITY_LABELS[node.priority]} tone={PRIORITY_TONE[node.priority]} />
      </span>
    ),
  },
  {
    id: 'status',
    header: '状态',
    render: ({ node }) => {
      const showOverdue =
        typeof node.overdueDays === 'number' &&
        node.overdueDays > 0 &&
        node.status !== 'done' &&
        node.status !== 'cancelled';
      return (
        <span className="rd-col-nowrap" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <SemanticPill label={IPD_TASK_STATUS_LABELS[node.status]} tone={STATUS_TONE[node.status]} />
          {showOverdue ? (
            <span data-task-overdue={node.taskCode}>
              <SemanticPill label={`超期 ${node.overdueDays} 天`} tone="danger" />
            </span>
          ) : null}
        </span>
      );
    },
  },
  {
    id: 'ownerName',
    header: '责任人',
    render: ({ node }) => {
      const ext = node as IpdTaskTreeNode & { ownerName?: string | null };
      return <div className="rd-col-nowrap">{cleanOwnerDisplayName(node.assigneeName) || cleanOwnerDisplayName(ext.ownerName) || '待分配'}</div>;
    },
  },
  {
    id: 'ownerRole',
    header: '负责角色',
    render: ({ node }) => <span className="rd-col-nowrap">{node.ownerRole || '—'}</span>,
  },
  {
    id: 'hours',
    header: <span className="rd-align-right">工时进度</span>,
    render: ({ node }) => {
      const { estimatedHours, loggedHours } = node;
      if (estimatedHours == null && loggedHours == null) return <span className="cs-muted rd-align-right">—</span>;
      const est = Number(estimatedHours ?? 0);
      const logged = Number(loggedHours ?? 0);
      const pct = est > 0 ? Math.min(100, Math.round((logged / est) * 100)) : logged > 0 ? 100 : 0;
      const tone = est > 0 && logged > est ? 'danger' : pct >= 100 ? 'ok' : undefined;
      return (
        <div className="rd-mini-bar-wrap rd-align-right rd-col-nowrap" data-task-hours={node.taskCode}>
          <div className="rd-mini-bar">
            <div className="rd-mini-bar-fill" data-tone={tone} style={{ width: `${pct}%` }} />
          </div>
          <span>{logged}h / {est > 0 ? `${est}h` : '—'}</span>
        </div>
      );
    },
  },
  {
    id: 'dates',
    header: '任务时间',
    render: ({ node }) => {
      const start = node.plannedStart?.trim() || '';
      const end = node.plannedEnd?.trim() || '';
      if (!start && !end) return <span className="cs-muted">—</span>;
      const label = start && end
        ? (start === end ? end : `${start} – ${end}`)
        : end ? `截止 ${end}` : `${start} 起`;
      const isClosed = node.status === 'done' || node.status === 'cancelled';
      const overdueDays = !isClosed
        ? (typeof node.overdueDays === 'number' && node.overdueDays > 0
            ? node.overdueDays
            : computeTaskOverdueDays(node.status, end))
        : 0;
      const isOverdue = overdueDays > 0;
      return (
        <span
          className="rd-col-nowrap"
          data-task-time={node.taskCode}
          data-task-time-overdue={isOverdue ? 'true' : undefined}
          style={isOverdue ? { color: IPD_OPS_TOKENS.danger, fontWeight: 500 } : undefined}
          title={isOverdue ? `${label}（已逾期 ${overdueDays} 天）` : label}
        >
          {label}
          {isOverdue ? `（已逾期 ${overdueDays} 天）` : null}
        </span>
      );
    },
  },
  {
    id: 'actions',
    header: '操作',
    stopRowClick: true,
    render: ({ node, onAddSubtask, onEditTask }) => (
      <div className="rd-inline-actions">
        <Button size="sm" variant="ghost" data-add-subtask={node.taskCode} onClick={(e) => { e.stopPropagation(); onAddSubtask(node); }}>+ 子任务</Button>
        <Button size="sm" variant="ghost" data-edit-task={node.taskCode} onClick={(e) => { e.stopPropagation(); onEditTask(node); }}>编辑</Button>
      </div>
    ),
  },
];

function TaskSelection({ node, checked, onToggleSelect }: Pick<TaskRow, 'node' | 'checked' | 'onToggleSelect'>) {
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <Checkbox
        aria-label={`选择任务 ${node.taskCode}`}
        data-task-select={node.id}
        checked={checked}
        onCheckedChange={() => onToggleSelect(node.id)}
      />
    </span>
  );
}

const TaskWbsRow = React.memo(function TaskWbsRow({
  row,
  readOnly,
  visibleColumns,
}: {
  row: TaskRow;
  readOnly?: boolean;
  visibleColumns: readonly TaskColumnSpec[];
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <TableRow
      data-selected={row.checked}
      data-hovered={hovered || undefined}
      data-clickable="true"
      data-wbs-outline={row.outlineNo}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={() => row.onEditTask(row.node)}
    >
      {!readOnly && (
        <TableCell className="rd-col-check" onClick={(e) => e.stopPropagation()}>
          <TaskSelection node={row.node} checked={row.checked} onToggleSelect={row.onToggleSelect} />
        </TableCell>
      )}
      {visibleColumns.map((col) => (
        <TableCell
          key={col.id}
          className={col.cellClassName}
          style={col.cellStyle}
          onClick={col.stopRowClick ? (e) => e.stopPropagation() : undefined}
        >
          {col.render(row)}
        </TableCell>
      ))}
    </TableRow>
  );
});

export function TaskWbsTable({
  readOnly,
  ledger,
  loading,
  density = 'comfortable',
  groupBy = 'none',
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
  const { collapsedGroups, toggleGroup } = useCollapsedGroups(groupBy);
  const visibleColumns = useMemo(() => {
    const ordered = ledger.order(taskColumns, true);
    return readOnly ? ordered.filter((c) => c.id !== 'actions') : ordered;
  }, [ledger, readOnly]);
  const typeLabelMap = useMemo(
    () => new Map((types.items ?? []).map((item) => [item.option_code, item.label])),
    [types.items],
  );
  const projectNames = useMemo(
    () => new Map(projectOptions.map(({ projectId, projectName }) => [projectId, projectName])),
    [projectOptions],
  );
  const projectLines = useMemo(
    () => new Map(projectOptions.map(({ projectId, productLine }) => [projectId, productLine?.trim() ?? ''])),
    [projectOptions],
  );
  const allVisibleSelected =
    visibleRows.length > 0 && visibleRows.every((r) => selectedIds.has(r.id));

  const outlineNos = useMemo(
    () => computeOutlineNumbers(visibleRows.map((n) => n.depth)),
    [visibleRows],
  );

  const data: TaskRow[] = useMemo(
    () =>
      visibleRows.map((node, idx) => ({
        node,
        typeLabel: typeLabelMap.get(node.taskType) ?? IPD_TASK_TYPE_LABELS[node.taskType] ?? node.taskType,
        projectName: formatProjectDisplayName(node.projectId, projectNames.get(node.projectId)),
        checked: selectedIds.has(node.id),
        isCollapsed: collapsedIds.has(node.id),
        outlineNo: outlineNos[idx] ?? String(idx + 1),
        onToggleExpand,
        onToggleSelect,
        onAddSubtask,
        onEditTask,
      })),
    [
      visibleRows,
      typeLabelMap,
      projectNames,
      selectedIds,
      collapsedIds,
      outlineNos,
      onToggleExpand,
      onToggleSelect,
      onAddSubtask,
      onEditTask,
    ],
  );

  const colSpan = (readOnly ? 0 : 1) + visibleColumns.length;

  const groupedData = useMemo(() => {
    if (groupBy === 'none') return null;
    if (groupBy === 'productLine') {
      return groupItems(data, (row) => projectLines.get(row.node.projectId), '未分类产品线');
    }
    if (groupBy === 'project') {
      return groupItems(data, (row) => (row.node.projectId ? row.projectName : ''), '未关联项目');
    }
    return groupItemsByOwner(
      data,
      (row) => {
        const node = row.node as IpdTaskTreeNode & { ownerUserId?: string | null; ownerName?: string | null };
        return {
          userId: node.assigneeUserId,
          name: node.assigneeName,
          fallbackUserId: node.ownerUserId,
          fallbackName: node.ownerName,
        };
      },
      '待分配',
    );
  }, [data, groupBy, projectLines]);

  const renderTaskRow = (row: TaskRow) => (
    <TaskWbsRow key={row.node.id} row={row} readOnly={readOnly} visibleColumns={visibleColumns} />
  );

  return (
    <div data-ipd-ops-table="tasks" data-density={density} className="rd-ledger-table-wrap">
      <Table className="rd-ledger-table" aria-label="研发任务表" aria-busy={loading && !data.length}>
        <TableHeader>
          <TableRow>
            {!readOnly && (
              <TableHead className="rd-col-check">
                <Checkbox aria-label="全选研发任务" checked={allVisibleSelected} onCheckedChange={onToggleSelectAll} />
              </TableHead>
            )}
            {visibleColumns.map((col) => (
              <TableHead
                key={col.id}
                data-col={col.id}
                style={col.size ? { minWidth: col.size } : undefined}
              >
                {typeof col.header === 'function' ? (col.header as () => React.ReactNode)() : col.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {loading && !data.length ? (
            <TableRow>
              <TableCell colSpan={colSpan} className="rd-empty-cell">
                <div role="status" aria-label="正在加载">正在加载研发任务…</div>
              </TableCell>
            </TableRow>
          ) : data.length === 0 ? (
            <TableRow>
              <TableCell colSpan={colSpan} className="rd-empty-cell">暂无匹配的研发任务记录</TableCell>
            </TableRow>
          ) : groupedData ? (
            groupedData.map((group) => {
              const isCollapsed = collapsedGroups.has(group.key);
              return (
                <React.Fragment key={group.key}>
                  <ListGroupHeaderRow
                    colSpan={colSpan}
                    groupKey={group.key}
                    label={group.label}
                    count={group.items.length}
                    collapsed={isCollapsed}
                    onToggle={toggleGroup}
                  />
                  {!isCollapsed && group.items.map(renderTaskRow)}
                </React.Fragment>
              );
            })
          ) : (
            data.map(renderTaskRow)
          )}
        </TableBody>
      </Table>
    </div>
  );
}
