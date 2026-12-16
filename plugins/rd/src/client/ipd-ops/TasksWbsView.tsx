import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { useListPage } from '../ui/useListPage';
import {
  Button,
  StatusPill,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { useVisibleColumns } from '../ui/tableFilters';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import {
  IPD_TASK_PRIORITIES,
  IPD_TASK_PRIORITY_LABELS,
  IPD_TASK_STATUSES,
  IPD_TASK_STATUS_LABELS,
  type IpdTaskCreateInput,
  type IpdTaskListFilter,
  type IpdTaskListResponse,
  type IpdTaskPriority,
  type IpdTaskRecord,
  type IpdTaskStatus,
  type IpdTaskSummary,
  type IpdTaskTreeNode,
  type IpdTaskType,
  type IpdTaskUpdateInput,
} from '../../shared/ipd-ops/index';
import { BulkActionBar } from '../power-ux/index';
import { createIpdTaskApi, fetchIpdTasks, updateIpdTaskApi } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import {
  CONTAINER_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
} from './sharedStyles';
import { TaskEditDrawer } from './TaskEditDrawer';
import { TaskInlineCreateForm } from './TaskInlineCreateForm';
import { TaskWbsTable } from './TaskWbsTable';

export type TasksWbsDisplayMode = 'list' | 'schedule';

export interface TaskProjectOption {
  projectId: string;
  projectName?: string;
}

export interface TasksWbsViewProps {
  readOnly?: boolean;
  createRequest?: number;
  projectId?: string;
  currentUserId?: string;
  projectOptions?: TaskProjectOption[];
  initialData?: IpdTaskListResponse;
  initialTaskCode?: string;
  initialViewMode?: TasksWbsDisplayMode;
  onFetchTasks?: (filter: IpdTaskListFilter) => Promise<IpdTaskListResponse>;
  onCreateTask?: (input: IpdTaskCreateInput) => Promise<IpdTaskRecord>;
  onUpdateTask?: (id: number, input: IpdTaskUpdateInput) => Promise<IpdTaskRecord>;
}

const CANONICAL_PHASE_ORDER = ['概念', '计划', '开发', '验证', '试产', '发布'] as const;
const ONE_DAY_MS = 86_400_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDateMs(value: string | null | undefined): number | null {
  if (!value || !ISO_DATE_RE.test(value.trim())) return null;
  const [yStr, mStr, dStr] = value.trim().split('-');
  const y = Number.parseInt(yStr ?? '', 10);
  const m = Number.parseInt(mStr ?? '', 10);
  const d = Number.parseInt(dStr ?? '', 10);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

function formatUtcIsoDate(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface ProjectScheduleTaskBar {
  task: IpdTaskRecord;
  scheduled: boolean;
  startMs: number | null;
  endMs: number | null;
  leftPct: number | null;
  widthPct: number | null;
  progressPct: number | null;
  dateLabel: string;
}

export interface ProjectSchedulePhaseGroup {
  phase: string;
  tasks: ProjectScheduleTaskBar[];
  scheduledCount: number;
  doneCount: number;
}

export interface ProjectScheduleModel {
  groups: ProjectSchedulePhaseGroup[];
  minDateMs: number | null;
  maxDateMs: number | null;
  ticks: Array<{ label: string; pct: number }>;
  scheduledCount: number;
  unscheduledCount: number;
  doneCount: number;
  totalCount: number;
}

export function buildProjectScheduleModel(tasks: readonly IpdTaskRecord[]): ProjectScheduleModel {
  const parsed = tasks.map((task) => {
    const s = parseIsoDateMs(task.plannedStart);
    const e = parseIsoDateMs(task.plannedEnd);
    let startMs: number | null = null;
    let endMs: number | null = null;
    let dateLabel = '待排期';
    if (s !== null && e !== null) {
      startMs = Math.min(s, e);
      endMs = Math.max(s, e);
      dateLabel = `${task.plannedStart} ~ ${task.plannedEnd}`;
    } else if (s !== null) {
      startMs = s;
      endMs = s;
      dateLabel = `${task.plannedStart} ~ 待定`;
    } else if (e !== null) {
      startMs = e;
      endMs = e;
      dateLabel = `待定 ~ ${task.plannedEnd}`;
    }
    let progressPct: number | null = null;
    if (task.status === 'done') {
      progressPct = 100;
    } else if (task.status === 'cancelled') {
      progressPct = 0;
    } else if (
      typeof task.estimatedHours === 'number' &&
      task.estimatedHours > 0 &&
      typeof task.loggedHours === 'number' &&
      task.loggedHours >= 0
    ) {
      progressPct = Math.min(100, Math.round((task.loggedHours / task.estimatedHours) * 100));
    }
    return {
      task,
      scheduled: startMs !== null && endMs !== null,
      startMs,
      endMs,
      progressPct,
      dateLabel,
    };
  });

  const scheduledEntries = parsed.filter((entry) => entry.scheduled);
  const minDateMs =
    scheduledEntries.length > 0
      ? Math.min(...scheduledEntries.map((entry) => entry.startMs!))
      : null;
  const maxDateMs =
    scheduledEntries.length > 0
      ? Math.max(...scheduledEntries.map((entry) => entry.endMs!))
      : null;

  const spanMs =
    minDateMs !== null && maxDateMs !== null
      ? Math.max(ONE_DAY_MS, maxDateMs - minDateMs + ONE_DAY_MS)
      : 0;

  const ticks: Array<{ label: string; pct: number }> = [];
  if (minDateMs !== null && maxDateMs !== null) {
    const tickCount = 5;
    for (let i = 0; i < tickCount; i += 1) {
      const ratio = i / (tickCount - 1);
      const tickMs = minDateMs + Math.round((maxDateMs - minDateMs) * ratio);
      ticks.push({ label: formatUtcIsoDate(tickMs), pct: ratio * 100 });
    }
  }

  const buckets = new Map<string, ProjectScheduleTaskBar[]>();
  for (const entry of parsed) {
    const phaseName = entry.task.phase?.trim() || '未分阶段';
    let leftPct: number | null = null;
    let widthPct: number | null = null;
    if (entry.scheduled && minDateMs !== null && spanMs > 0) {
      const rawLeft = ((entry.startMs! - minDateMs) / spanMs) * 100;
      const rawWidth = ((entry.endMs! - entry.startMs! + ONE_DAY_MS) / spanMs) * 100;
      leftPct = Math.max(0, Math.min(97, Math.round(rawLeft * 10) / 10));
      widthPct = Math.max(3, Math.min(100 - leftPct, Math.round(rawWidth * 10) / 10));
    }
    const bar: ProjectScheduleTaskBar = {
      task: entry.task,
      scheduled: entry.scheduled,
      startMs: entry.startMs,
      endMs: entry.endMs,
      leftPct,
      widthPct,
      progressPct: entry.progressPct,
      dateLabel: entry.dateLabel,
    };
    const list = buckets.get(phaseName) ?? [];
    list.push(bar);
    buckets.set(phaseName, list);
  }

  const phaseOrder: string[] = [];
  for (const canonical of CANONICAL_PHASE_ORDER) {
    if (buckets.has(canonical)) phaseOrder.push(canonical);
  }
  for (const key of buckets.keys()) {
    if (!phaseOrder.includes(key)) phaseOrder.push(key);
  }

  const groups: ProjectSchedulePhaseGroup[] = phaseOrder.map((phase) => {
    const phaseBars = buckets.get(phase) ?? [];
    phaseBars.sort((a, b) => {
      if (a.scheduled !== b.scheduled) return a.scheduled ? -1 : 1;
      if (a.startMs !== null && b.startMs !== null && a.startMs !== b.startMs) {
        return a.startMs - b.startMs;
      }
      return a.task.id - b.task.id;
    });
    return {
      phase,
      tasks: phaseBars,
      scheduledCount: phaseBars.filter((b) => b.scheduled).length,
      doneCount: phaseBars.filter((b) => b.task.status === 'done').length,
    };
  });

  const doneCount = parsed.filter((p) => p.task.status === 'done').length;
  return {
    groups,
    minDateMs,
    maxDateMs,
    ticks,
    scheduledCount: scheduledEntries.length,
    unscheduledCount: parsed.length - scheduledEntries.length,
    doneCount,
    totalCount: parsed.length,
  };
}

const SCHEDULE_STATUS_TONE: Record<IpdTaskStatus, 'ok' | 'info' | 'warn' | 'danger' | 'quiet'> = {
  done: 'ok',
  in_progress: 'info',
  blocked: 'danger',
  todo: 'quiet',
  cancelled: 'quiet',
};

function scheduleBarColor(status: IpdTaskStatus): string {
  if (status === 'done') return 'var(--sw-success, var(--chart-2))';
  if (status === 'blocked') return 'var(--destructive)';
  if (status === 'in_progress') return 'var(--primary)';
  if (status === 'cancelled') return 'var(--border)';
  return 'var(--muted-foreground)';
}

function flattenVisibleTree(
  nodes: IpdTaskTreeNode[],
  collapsedIds: Set<number>,
): IpdTaskTreeNode[] {
  const out: IpdTaskTreeNode[] = [];
  const walk = (list: IpdTaskTreeNode[]) => {
    for (const node of list) {
      out.push(node);
      if (node.children.length > 0 && !collapsedIds.has(node.id)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

function buildClientTree(tasks: IpdTaskRecord[]): IpdTaskTreeNode[] {
  const byId = new Map<number, IpdTaskRecord>(tasks.map((t) => [t.id, t]));
  const childrenMap = new Map<number, IpdTaskRecord[]>();
  const roots: IpdTaskRecord[] = [];
  for (const t of tasks) {
    if (t.parentTaskId !== null && byId.has(t.parentTaskId) && t.parentTaskId !== t.id) {
      const list = childrenMap.get(t.parentTaskId) ?? [];
      list.push(t);
      childrenMap.set(t.parentTaskId, list);
    } else {
      roots.push(t);
    }
  }
  const makeNode = (task: IpdTaskRecord, depth: number, seen: Set<number>): IpdTaskTreeNode => {
    const nextSeen = new Set(seen);
    nextSeen.add(task.id);
    const children = (childrenMap.get(task.id) ?? [])
      .filter((c) => !nextSeen.has(c.id))
      .map((c) => makeNode(c, depth + 1, nextSeen));
    return { ...task, depth, children, rollupHint: null };
  };
  return roots.map((r) => makeNode(r, 0, new Set()));
}

function computeSummary(flat: IpdTaskRecord[]): IpdTaskSummary {
  return {
    total: flat.length,
    todo: flat.filter((t) => t.status === 'todo').length,
    inProgress: flat.filter((t) => t.status === 'in_progress').length,
    blocked: flat.filter((t) => t.status === 'blocked').length,
    done: flat.filter((t) => t.status === 'done').length,
    cancelled: flat.filter((t) => t.status === 'cancelled').length,
  };
}

export function TasksWbsView({
  readOnly = false,
  createRequest,
  projectId,
  currentUserId,
  projectOptions,
  initialData,
  initialTaskCode,
  initialViewMode = 'list',
  onFetchTasks = fetchIpdTasks,
  onCreateTask = createIpdTaskApi,
  onUpdateTask = updateIpdTaskApi,
}: TasksWbsViewProps) {
  useIpdWave2bStyles();
  const viewer = useViewer();
  const effectiveUserId = currentUserId ?? viewer?.viewerKey;
  const [scopeTab, setScopeTab] = useState<'all' | 'mine'>('all');
  const [viewMode, setViewMode] = useState<TasksWbsDisplayMode>(initialViewMode);
  const [collapsedPhases, setCollapsedPhases] = useState<Record<string, boolean>>({});
  const [data, setData] = useState<IpdTaskListResponse | null>(() => initialData ?? (!projectId && pages.tasks.get(viewer) || null));
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const [query, setQuery] = useState(initialTaskCode ?? '');
  const columns = useVisibleColumns({ type: '类型 / 阶段', priority: '优先级', status: '状态', owner: '负责角色', hours: '预计/已录工时', dates: '计划起止' });
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [priorityFilter, setPriorityFilter] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const [showInlineCreate, setShowInlineCreate] = useState(false);
  const [inlineParentTask, setInlineParentTask] = useState<IpdTaskRecord | null>(null);
  const [inlineProjectId, setInlineProjectId] = useState(projectId ?? '');
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineType, setInlineType] = useState<IpdTaskType>('dev');
  const [inlinePriority, setInlinePriority] = useState<IpdTaskPriority>('P1');
  const [inlinePhase, setInlinePhase] = useState('开发');
  const [inlineOwnerRole, setInlineOwnerRole] = useState('研发工程师');
  const [submitting, setSubmitting] = useState(false);
  const [editingTask, setEditingTask] = useState<IpdTaskRecord | null>(null);
  const requestIdRef = useRef(0);

  const availableProjects = useMemo<TaskProjectOption[]>(() => {
    const map = new Map<string, TaskProjectOption>();
    if (projectId) map.set(projectId, { projectId, projectName: projectId });
    for (const opt of projectOptions ?? []) {
      if (opt.projectId.trim()) map.set(opt.projectId.trim(), opt);
    }
    for (const t of data?.flat ?? []) {
      if (t.projectId && !map.has(t.projectId)) {
        map.set(t.projectId, { projectId: t.projectId, projectName: t.projectId });
      }
    }
    return Array.from(map.values());
  }, [data, projectId, projectOptions]);

  useEffect(() => {
    if (projectId) {
      setInlineProjectId(projectId);
    } else if (!inlineProjectId && availableProjects.length === 1) {
      setInlineProjectId(availableProjects[0]!.projectId);
    }
  }, [availableProjects, inlineProjectId, projectId]);

  const loadTasks = useCallback(async () => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const mine = scopeTab === 'mine';
      const res = await pages.tasks.refresh(projectId || mine ? undefined : viewer, () =>
        onFetchTasks({ projectId, ...(mine ? { mine: true } : {}) }),
      );
      if (reqId !== requestIdRef.current) return;
      setData(res);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载任务失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [onFetchTasks, projectId, scopeTab, viewer]);

  useEffect(() => {
    if (!initialData) void loadTasks();
  }, [initialData, loadTasks]);

  useEffect(() => {
    if (!readOnly && createRequest) {
      setInlineParentTask(null);
      setShowInlineCreate(true);
    }
  }, [readOnly, createRequest]);

  const openedTaskCode = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!initialTaskCode) {
      openedTaskCode.current = undefined;
      return;
    }
    if (!data || openedTaskCode.current === initialTaskCode) return;
    const task = data.flat.find(({ taskCode }) => taskCode === initialTaskCode);
    if (!task) return;
    openedTaskCode.current = initialTaskCode;
    setQuery(task.taskCode);
    setEditingTask(task);
  }, [data, initialTaskCode]);

  const scopeFlat = useMemo(() => {
    const flat = data?.flat ?? [];
    if (scopeTab !== 'mine') return flat;
    if (!initialData) return flat;
    if (!effectiveUserId) return flat.filter((t) => Boolean(t.assigneeUserId || t.assigneeName));
    return flat.filter(
      (t) =>
        (t.assigneeUserId && t.assigneeUserId === effectiveUserId) ||
        t.assigneeName === effectiveUserId ||
        t.ownerRole === effectiveUserId,
    );
  }, [data, effectiveUserId, initialData, scopeTab]);

  const { filteredTree, filteredFlat, matchedCount } = useMemo(() => {
    if (!data) {
      return {
        filteredTree: [] as IpdTaskTreeNode[],
        filteredFlat: [] as IpdTaskRecord[],
        matchedCount: 0,
      };
    }
    const q = query.trim().toLowerCase();
    const isUnfiltered = !q && !statusFilter.length && !priorityFilter.length && !projectFilter.length && (scopeTab === 'all' || !initialData);
    if (isUnfiltered) {
      return { filteredTree: data.tree, filteredFlat: data.flat, matchedCount: data.flat.length };
    }

    const matched = scopeFlat.filter((task) => {
      if (statusFilter.length && !statusFilter.includes(task.status)) return false;
      if (priorityFilter.length && !priorityFilter.includes(task.priority)) return false;
      if (projectFilter.length && !projectFilter.includes(task.projectId)) return false;
      if (q) {
        const hit =
          task.taskCode.toLowerCase().includes(q) ||
          task.title.toLowerCase().includes(q) ||
          task.ownerRole.toLowerCase().includes(q) ||
          task.assigneeName.toLowerCase().includes(q) ||
          task.phase.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
    return { filteredTree: buildClientTree(matched), filteredFlat: matched, matchedCount: matched.length };
  }, [data, initialData, priorityFilter, projectFilter, query, scopeFlat, scopeTab, statusFilter]);

  const scheduleModel = useMemo(
    () => buildProjectScheduleModel(filteredFlat),
    [filteredFlat],
  );

  const filterKey = JSON.stringify({ scopeTab, statusFilter, priorityFilter, projectFilter, query, projectId });
  const hasActiveFilters = Boolean(query.trim() || statusFilter.length || priorityFilter.length || projectFilter.length);
  const resetFilters = () => {
    setQuery('');
    setStatusFilter([]);
    setPriorityFilter([]);
    setProjectFilter([]);
  };

  // Page by root so that expanding a task never separates children from their parent.
  const { rows: roots, offset, pagination } = useListPage(filteredTree, '任务分页', filterKey);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterKey, offset]);
  const visibleRows = flattenVisibleTree(roots, collapsedIds);

  const toggleExpand = (taskId: number) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelect = (taskId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedIds(previous => {
      const next = new Set(previous);
      const clear = visibleRows.every(row => previous.has(row.id));
      for (const row of visibleRows) {
        if (clear) next.delete(row.id);
        else next.add(row.id);
      }
      return next;
    });
  };

  const handleInlineCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inlineTitle.trim()) return;
    const targetProjectId = inlineParentTask
      ? inlineParentTask.projectId
      : (projectId || inlineProjectId).trim();
    if (!targetProjectId) {
      setErrorMsg('请先选择或填写所属研发项目 ID');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const created = await onCreateTask({
        projectId: targetProjectId,
        parentTaskId: inlineParentTask ? inlineParentTask.id : null,
        title: inlineTitle.trim(),
        taskType: inlineType,
        priority: inlinePriority,
        phase: inlinePhase.trim() || '开发',
        ownerRole: inlineOwnerRole.trim() || '研发工程师',
      });
      setInlineTitle('');
      setInlineParentTask(null);
      setShowInlineCreate(false);
      if (initialData) {
        setData((prev) => {
          const nextFlat = [...(prev?.flat ?? []), created];
          return {
            total: nextFlat.length,
            summary: computeSummary(nextFlat),
            flat: nextFlat,
            tree: buildClientTree(nextFlat),
          };
        });
      } else {
        await loadTasks();
      }
    } catch (err: any) {
      setErrorMsg(errorText(err, '创建研发任务失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (taskId: number, input: IpdTaskUpdateInput) => {
    setSubmitting(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      const updated = await onUpdateTask(taskId, input);
      setEditingTask(null);
      if (initialData) {
        setData((prev) => {
          if (!prev) return prev;
          const nextFlat = prev.flat.map((item) => (item.id === updated.id ? updated : item));
          return {
            total: nextFlat.length,
            summary: computeSummary(nextFlat),
            flat: nextFlat,
            tree: buildClientTree(nextFlat),
          };
        });
      } else {
        await loadTasks();
      }
    } catch (err: any) {
      setDrawerError(errorText(err, '更新研发任务失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReloadEditingTask = async () => {
    setDrawerError(null);
    setDrawerConflict(false);
    await loadTasks();
    setEditingTask(null);
  };

  return (
    <section style={CONTAINER_STYLE} data-ipd-ops-view="tasks-wbs">
      {createRequest === undefined && (
        <WorkbenchPageHeader
          title="任务"
          actions={!readOnly && (
            <Button
              className="cs-btn--primary"
              data-action="open-inline-task-create"
              onClick={() => {
                setInlineParentTask(null);
                setShowInlineCreate((v) => !v);
              }}
            >
              <Plus size={14} aria-hidden />
              新建任务
            </Button>
          )}
        />
      )}

      <div className="rd-seg-row">
        <WorkbenchTabs<'all' | 'mine'>
          label="任务范围"
          value={scopeTab}
          onChange={setScopeTab}
          items={[
            { key: 'all', label: '全部任务' },
            { key: 'mine', label: '我的任务' },
          ]}
        />
        <div data-tasks-view-toggle="true">
          <WorkbenchTabs<TasksWbsDisplayMode>
            label="任务视图切换"
            value={viewMode}
            onChange={setViewMode}
            items={[
              { key: 'list', label: '列表' },
              { key: 'schedule', label: '项目排期' },
            ]}
          />
        </div>
      </div>

      <div className="rd-ledger-card cs-sheet-panel rd-list-card border-border">
        <WorkbenchDataTableToolbar
          search={{
            'aria-label': '搜索任务', placeholder: '搜索任务编号、标题、阶段或负责角色…',
            value: query, onChange: event => setQuery(event.target.value),
          }}
          filters={<>
            <WorkbenchFacetedFilter title="状态" value={statusFilter} onChange={setStatusFilter}
              options={IPD_TASK_STATUSES.map(value => ({
                value,
                label: IPD_TASK_STATUS_LABELS[value],
                count: scopeFlat.filter(t => t.status === value).length,
              }))} />
            <WorkbenchFacetedFilter title="优先级" value={priorityFilter} onChange={setPriorityFilter}
              options={IPD_TASK_PRIORITIES.map(value => ({
                value,
                label: IPD_TASK_PRIORITY_LABELS[value],
                count: scopeFlat.filter(t => t.priority === value).length,
              }))} />
            {!projectId && availableProjects.length > 0 && (
              <WorkbenchFacetedFilter title="项目" value={projectFilter} onChange={setProjectFilter}
                options={availableProjects.map(p => ({
                  value: p.projectId,
                  label: p.projectName || p.projectId,
                  count: scopeFlat.filter(t => t.projectId === p.projectId).length,
                }))} />
            )}
          </>}
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
          actions={viewMode === 'list' ? columns.toggle : undefined}
        />

        {!readOnly && <BulkActionBar
          entityType="tasks"
          selectedIds={Array.from(selectedIds)}
          onClearSelection={() => setSelectedIds(new Set())}
          onCompleted={() => {
            setSelectedIds(new Set());
            if (!initialData) void loadTasks();
          }}
        />}

        {errorMsg ? (
          <div
            role="alert"
            style={{
              padding: '10px 12px',
              border: NEUTRAL_BORDER,
              borderRadius: 'var(--radius)',
              background: 'color-mix(in srgb, var(--destructive) 10%, var(--card))',
              color: IPD_OPS_TOKENS.danger,
              fontSize: 12.5,
            }}
          >
            {errorMsg}
          </div>
        ) : null}

        {!readOnly && showInlineCreate ? (
          <TaskInlineCreateForm
            projectId={projectId}
            availableProjects={availableProjects}
            inlineParentTask={inlineParentTask}
            inlineProjectId={inlineProjectId}
            inlineTitle={inlineTitle}
            inlineType={inlineType}
            inlinePriority={inlinePriority}
            inlinePhase={inlinePhase}
            inlineOwnerRole={inlineOwnerRole}
            submitting={submitting}
            onProjectIdChange={setInlineProjectId}
            onTitleChange={setInlineTitle}
            onTypeChange={setInlineType}
            onPriorityChange={setInlinePriority}
            onPhaseChange={setInlinePhase}
            onOwnerRoleChange={setInlineOwnerRole}
            onCancel={() => {
              setInlineParentTask(null);
              setShowInlineCreate(false);
            }}
            onSubmit={handleInlineCreate}
          />
        ) : null}

        {viewMode === 'list' ? (
          <>
            <TaskWbsTable
              readOnly={readOnly}
              visible={columns.visible}
              loading={loading}
              visibleRows={visibleRows}
              collapsedIds={collapsedIds}
              selectedIds={selectedIds}
              projectOptions={availableProjects}
              onToggleExpand={toggleExpand}
              onToggleSelect={toggleSelect}
              onToggleSelectAll={toggleSelectAll}
              onAddSubtask={(node) => {
                setInlineParentTask(node);
                setInlineProjectId(node.projectId);
                setShowInlineCreate(true);
              }}
              onEditTask={(node) => {
                setEditingTask(node);
                setDrawerError(null);
                setDrawerConflict(false);
              }}
            />

            <LedgerFooter
              summary={`共 ${matchedCount} 项任务（${filteredTree.length} 项顶层）`}
              pagination={pagination}
            />
          </>
        ) : (
          <div
            data-tasks-schedule-view="true"
            role="region"
            aria-label="项目阶段排期时间轴"
            style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}
          >
            {/* Schedule Summary & Axis Header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                padding: '10px 14px',
                borderBottom: NEUTRAL_BORDER,
                background: 'var(--muted)',
                fontSize: 12.5,
                color: 'var(--muted-foreground)',
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Calendar size={14} aria-hidden="true" />
                <span>
                  共 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.totalCount}</strong> 项任务
                  {' · '}已排期 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.scheduledCount}</strong> 项
                  {' · '}待排期 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.unscheduledCount}</strong> 项
                  {' · '}已完成 <strong style={{ color: 'var(--foreground)' }}>{scheduleModel.doneCount}</strong> 项
                </span>
              </span>
              {scheduleModel.minDateMs !== null && scheduleModel.maxDateMs !== null ? (
                <span data-schedule-range="true" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  计划窗口：{formatUtcIsoDate(scheduleModel.minDateMs)} ~ {formatUtcIsoDate(scheduleModel.maxDateMs)}
                </span>
              ) : (
                <span data-schedule-range="unscheduled">
                  当前筛选任务均未设定计划起止日期（待排期）
                </span>
              )}
            </div>

            {loading ? (
              <div className="rd-empty-cell" role="status">正在加载项目排期数据…</div>
            ) : scheduleModel.groups.length === 0 ? (
              <div className="rd-empty-cell">当前筛选条件下暂无任务排期记录</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <div style={{ minWidth: 720 }}>
                  {/* Timeline Axis Ruler */}
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'minmax(240px, 320px) 1fr',
                      borderBottom: NEUTRAL_BORDER,
                      background: 'var(--card)',
                      fontSize: 12,
                      color: 'var(--muted-foreground)',
                    }}
                  >
                    <div style={{ padding: '8px 14px', fontWeight: 600, borderRight: NEUTRAL_BORDER }}>
                      IPD 阶段 / 任务
                    </div>
                    <div style={{ position: 'relative', padding: '8px 14px', minHeight: 34 }}>
                      {scheduleModel.ticks.length > 0 ? (
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontVariantNumeric: 'tabular-nums' }}>
                          {scheduleModel.ticks.map((tick, idx) => (
                            <span key={`${tick.label}-${idx}`} data-schedule-tick={tick.label}>
                              {tick.label}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span>时间轴（待补充计划起止日期）</span>
                      )}
                    </div>
                  </div>

                  {/* Phase Groups */}
                  {scheduleModel.groups.map((group) => {
                    const isCollapsed = Boolean(collapsedPhases[group.phase]);
                    return (
                      <div key={group.phase} data-schedule-phase={group.phase}>
                        <button
                          type="button"
                          aria-expanded={!isCollapsed}
                          data-schedule-phase-toggle={group.phase}
                          onClick={() =>
                            setCollapsedPhases((prev) => ({
                              ...prev,
                              [group.phase]: !prev[group.phase],
                            }))
                          }
                          style={{
                            width: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '8px 14px',
                            border: 0,
                            borderBottom: NEUTRAL_BORDER,
                            background: 'color-mix(in srgb, var(--muted) 55%, var(--card))',
                            color: 'var(--foreground)',
                            fontSize: 12.5,
                            fontWeight: 600,
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            {isCollapsed ? (
                              <ChevronRight size={14} aria-hidden="true" />
                            ) : (
                              <ChevronDown size={14} aria-hidden="true" />
                            )}
                            <span>{group.phase}</span>
                            <StatusPill tone="quiet">{group.tasks.length} 项</StatusPill>
                          </span>
                          <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--muted-foreground)' }}>
                            已排期 {group.scheduledCount}/{group.tasks.length} · 已完成 {group.doneCount}
                          </span>
                        </button>

                        {!isCollapsed &&
                          group.tasks.map((bar) => {
                            const { task } = bar;
                            const barColor = scheduleBarColor(task.status);
                            return (
                              <div
                                key={task.id}
                                data-schedule-task-row={task.taskCode}
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'minmax(240px, 320px) 1fr',
                                  borderBottom: NEUTRAL_BORDER,
                                  background: 'var(--card)',
                                  alignItems: 'center',
                                }}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!readOnly) {
                                      setEditingTask(task);
                                      setDrawerError(null);
                                      setDrawerConflict(false);
                                    }
                                  }}
                                  style={{
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: 4,
                                    padding: '10px 14px',
                                    border: 0,
                                    borderRight: NEUTRAL_BORDER,
                                    background: 'transparent',
                                    textAlign: 'left',
                                    cursor: readOnly ? 'default' : 'pointer',
                                    minWidth: 0,
                                  }}
                                >
                                  <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                    <span
                                      style={{
                                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                                        fontSize: 12,
                                        color: 'var(--muted-foreground)',
                                        flexShrink: 0,
                                      }}
                                    >
                                      {task.taskCode}
                                    </span>
                                    <span
                                      style={{
                                        fontSize: 13,
                                        fontWeight: 500,
                                        color: 'var(--foreground)',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                      }}
                                      title={task.title}
                                    >
                                      {task.title}
                                    </span>
                                  </span>
                                  <span
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: 8,
                                      flexWrap: 'wrap',
                                      fontSize: 12,
                                      color: 'var(--muted-foreground)',
                                    }}
                                  >
                                    <StatusPill tone={SCHEDULE_STATUS_TONE[task.status]}>
                                      {IPD_TASK_STATUS_LABELS[task.status]}
                                    </StatusPill>
                                    <span>{task.assigneeName || task.ownerRole || '待分配'}</span>
                                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{bar.dateLabel}</span>
                                  </span>
                                </button>

                                <div
                                  style={{
                                    position: 'relative',
                                    padding: '10px 14px',
                                    minHeight: 46,
                                    display: 'flex',
                                    alignItems: 'center',
                                  }}
                                >
                                  {bar.scheduled && bar.leftPct !== null && bar.widthPct !== null ? (
                                    <div style={{ position: 'relative', width: '100%', height: 26 }}>
                                      <button
                                        type="button"
                                        data-schedule-bar={task.taskCode}
                                        data-schedule-status={task.status}
                                        aria-label={`${task.title} ${bar.dateLabel} ${IPD_TASK_STATUS_LABELS[task.status]}`}
                                        title={`${task.taskCode} ${task.title}｜${bar.dateLabel}｜${IPD_TASK_STATUS_LABELS[task.status]}${bar.progressPct !== null ? ` (${bar.progressPct}%)` : ''}`}
                                        onClick={() => {
                                          if (!readOnly) {
                                            setEditingTask(task);
                                            setDrawerError(null);
                                            setDrawerConflict(false);
                                          }
                                        }}
                                        style={{
                                          position: 'absolute',
                                          left: `${bar.leftPct}%`,
                                          width: `${bar.widthPct}%`,
                                          minWidth: 16,
                                          height: 24,
                                          top: 1,
                                          borderRadius: 'var(--radius-sm, 6px)',
                                          border: `1px solid ${barColor}`,
                                          background: `color-mix(in srgb, ${barColor} 20%, var(--card))`,
                                          overflow: 'hidden',
                                          padding: '0 6px',
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          cursor: readOnly ? 'default' : 'pointer',
                                          color: 'var(--foreground)',
                                          fontSize: 12,
                                        }}
                                      >
                                        {bar.progressPct !== null && bar.progressPct > 0 && (
                                          <span
                                            aria-hidden="true"
                                            data-schedule-progress={bar.progressPct}
                                            style={{
                                              position: 'absolute',
                                              inset: 0,
                                              width: `${bar.progressPct}%`,
                                              background: `color-mix(in srgb, ${barColor} 42%, transparent)`,
                                              pointerEvents: 'none',
                                            }}
                                          />
                                        )}
                                        <span
                                          style={{
                                            position: 'relative',
                                            zIndex: 1,
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap',
                                          }}
                                        >
                                          {task.title}
                                        </span>
                                        {bar.progressPct !== null && (
                                          <span
                                            style={{
                                              position: 'relative',
                                              zIndex: 1,
                                              marginLeft: 6,
                                              flexShrink: 0,
                                              fontVariantNumeric: 'tabular-nums',
                                              fontWeight: 600,
                                            }}
                                          >
                                            {bar.progressPct}%
                                          </span>
                                        )}
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      data-schedule-unscheduled={task.taskCode}
                                      onClick={() => {
                                        if (!readOnly) {
                                          setEditingTask(task);
                                          setDrawerError(null);
                                          setDrawerConflict(false);
                                        }
                                      }}
                                      style={{
                                        border: 0,
                                        background: 'transparent',
                                        padding: 0,
                                        cursor: readOnly ? 'default' : 'pointer',
                                      }}
                                    >
                                      <StatusPill tone="warn">待排期</StatusPill>
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <LedgerFooter
              summary={`项目排期视图 · 共 ${scheduleModel.totalCount} 项（已排期 ${scheduleModel.scheduledCount} / 待排期 ${scheduleModel.unscheduledCount}）`}
            />
          </div>
        )}
      </div>

      <TaskEditDrawer
        task={readOnly ? null : editingTask}
        allTasks={data?.flat ?? []}
        submitting={submitting}
        errorMsg={drawerError}
        isVersionConflict={drawerConflict}
        onReload={() => void handleReloadEditingTask()}
        onClose={() => {
          setEditingTask(null);
          setDrawerError(null);
          setDrawerConflict(false);
        }}
        onSave={handleSaveEdit}
      />
    </section>
  );
}
