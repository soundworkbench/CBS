import { errorText } from '../api/feedback';
import { RdSelect } from '../ui/RdSelect';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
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
import type { SavedViewFilters, SavedViewRecord } from '../../shared/power-ux/index';
import { BulkActionBar, SavedViewsBar } from '../power-ux/index';
import { createIpdTaskApi, fetchIpdTasks, updateIpdTaskApi } from './ipdOpsApi';
import {
  CONTAINER_STYLE,
  INPUT_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
  PRIMARY_BTN_STYLE,
  StatMetric,
} from './sharedStyles';
import { TaskEditDrawer } from './TaskEditDrawer';
import { TaskInlineCreateForm } from './TaskInlineCreateForm';
import { TaskWbsTable } from './TaskWbsTable';

export interface TaskProjectOption {
  projectId: string;
  projectName?: string;
}

export interface TasksWbsViewProps {
  projectId?: string;
  projectOptions?: TaskProjectOption[];
  initialData?: IpdTaskListResponse;
  initialTaskCode?: string;
  onFetchTasks?: (filter: IpdTaskListFilter) => Promise<IpdTaskListResponse>;
  onCreateTask?: (input: IpdTaskCreateInput) => Promise<IpdTaskRecord>;
  onUpdateTask?: (id: number, input: IpdTaskUpdateInput) => Promise<IpdTaskRecord>;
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
  projectId,
  projectOptions,
  initialData,
  initialTaskCode,
  onFetchTasks = fetchIpdTasks,
  onCreateTask = createIpdTaskApi,
  onUpdateTask = updateIpdTaskApi,
}: TasksWbsViewProps) {
  const [data, setData] = useState<IpdTaskListResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);

  const [query, setQuery] = useState(initialTaskCode ?? '');
  const [statusFilter, setStatusFilter] = useState<'ALL' | IpdTaskStatus>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | IpdTaskPriority>('ALL');
  const [collapsedIds, setCollapsedIds] = useState<Set<number>>(() => new Set());
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [activeSavedViewId, setActiveSavedViewId] = useState<number | null>(null);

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
      const res = await onFetchTasks({ projectId });
      if (reqId !== requestIdRef.current) return;
      setData(res);
    } catch (err: any) {
      if (reqId !== requestIdRef.current) return;
      setErrorMsg(errorText(err, '加载研发任务失败'));
    } finally {
      if (reqId === requestIdRef.current) setLoading(false);
    }
  }, [onFetchTasks, projectId]);

  useEffect(() => {
    if (!initialData) void loadTasks();
  }, [initialData, loadTasks]);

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

  const filteredTree = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q && statusFilter === 'ALL' && priorityFilter === 'ALL') return data.tree;

    const matched = data.flat.filter((task) => {
      if (statusFilter !== 'ALL' && task.status !== statusFilter) return false;
      if (priorityFilter !== 'ALL' && task.priority !== priorityFilter) return false;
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
    return buildClientTree(matched);
  }, [data, query, statusFilter, priorityFilter]);

  const visibleRows = useMemo(
    () => flattenVisibleTree(filteredTree, collapsedIds),
    [filteredTree, collapsedIds],
  );

  const savedFilters = useMemo<SavedViewFilters>(() => {
    const out: SavedViewFilters = {};
    if (statusFilter !== 'ALL') out.status = statusFilter;
    if (priorityFilter !== 'ALL') out.priority = priorityFilter;
    if (query.trim()) out.q = query.trim();
    if (projectId) out.projectId = projectId;
    return out;
  }, [statusFilter, priorityFilter, query, projectId]);

  const handleApplySavedView = (view: SavedViewRecord | null) => {
    setActiveSavedViewId(view?.id ?? null);
    if (!view) {
      setStatusFilter('ALL');
      setPriorityFilter('ALL');
      setQuery('');
      return;
    }
    const f = view.filters ?? {};
    setStatusFilter(
      typeof f.status === 'string' && (IPD_TASK_STATUSES as readonly string[]).includes(f.status)
        ? (f.status as IpdTaskStatus)
        : 'ALL',
    );
    setPriorityFilter(
      typeof f.priority === 'string' && (IPD_TASK_PRIORITIES as readonly string[]).includes(f.priority)
        ? (f.priority as IpdTaskPriority)
        : 'ALL',
    );
    setQuery(typeof f.q === 'string' ? f.q : '');
  };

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
    if (visibleRows.length > 0 && visibleRows.every((r) => selectedIds.has(r.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleRows.map((r) => r.id)));
    }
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

  const summary = data?.summary ?? {
    total: 0,
    todo: 0,
    inProgress: 0,
    blocked: 0,
    done: 0,
    cancelled: 0,
  };

  return (
    <section style={CONTAINER_STYLE} data-ipd-ops-view="tasks-wbs">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>统一研发任务 WBS</h2>
          <div style={{ fontSize: 12, color: IPD_OPS_TOKENS.textSecondary, marginTop: 2 }}>
            收口主任务、阶段标准子任务与软件提测，统一父子 WBS 树、自定义视图与批量编辑
          </div>
        </div>
        <button
          type="button"
          style={PRIMARY_BTN_STYLE}
          data-action="open-inline-task-create"
          onClick={() => {
            setInlineParentTask(null);
            setShowInlineCreate((v) => !v);
          }}
        >
          <Plus size={14} />
          新建任务
        </button>
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <StatMetric label="全部任务" value={summary.total} />
        <StatMetric label="进行中" value={summary.inProgress} tone="info" />
        <StatMetric label="已阻塞" value={summary.blocked} tone="danger" />
        <StatMetric label="已完成" value={summary.done} tone="success" />
      </div>

      <SavedViewsBar
        scope="tasks"
        currentFilters={savedFilters}
        activeViewId={activeSavedViewId}
        onApplyView={handleApplySavedView}
      />

      <BulkActionBar
        entityType="tasks"
        selectedIds={Array.from(selectedIds)}
        onClearSelection={() => setSelectedIds(new Set())}
        onCompleted={() => {
          setSelectedIds(new Set());
          if (!initialData) void loadTasks();
        }}
      />

      {errorMsg ? (
        <div
          role="alert"
          style={{
            padding: '10px 12px',
            border: NEUTRAL_BORDER,
            borderRadius: 8,
            background: 'var(--cs-danger-bg)',
            color: IPD_OPS_TOKENS.danger,
            fontSize: 12.5,
          }}
        >
          {errorMsg}
        </div>
      ) : null}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 380 }}>
          <Search
            size={14}
            style={{
              position: 'absolute',
              left: 10,
              top: '50%',
              transform: 'translateY(-50%)',
              color: IPD_OPS_TOKENS.textSecondary,
              pointerEvents: 'none',
            }}
          />
          <input
            type="search"
            aria-label="搜索研发任务"
            placeholder="搜索任务编号、标题、阶段或负责角色…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ ...INPUT_STYLE, width: '100%', paddingLeft: 30 }}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <RdSelect
            aria-label="按任务状态筛选"
            value={statusFilter}
            onValueChange={(nextValue) => setStatusFilter(nextValue as 'ALL' | IpdTaskStatus)}
            style={INPUT_STYLE}
            options={[
              { value: 'ALL', label: '全部状态' },
              ...IPD_TASK_STATUSES.map((st) => ({ value: st, label: IPD_TASK_STATUS_LABELS[st] })),
            ]}
          />

          <RdSelect
            aria-label="按优先级筛选"
            value={priorityFilter}
            onValueChange={(nextValue) => setPriorityFilter(nextValue as 'ALL' | IpdTaskPriority)}
            style={INPUT_STYLE}
            options={[
              { value: 'ALL', label: '全部优先级' },
              ...IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] })),
            ]}
          />
        </div>
      </div>

      {showInlineCreate ? (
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

      <TaskWbsTable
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

      <TaskEditDrawer
        task={editingTask}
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
