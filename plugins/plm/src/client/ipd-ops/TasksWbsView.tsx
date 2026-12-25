import { useLedger, useDictionary, useEnabledDefault } from '../admin-config/runtime';
import { assigneeFields, ResponsiblePersonPicker, type Person } from './ResponsiblePersonPicker';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { GroupBySelect, LIST_GROUP_OPTIONS, useCollapsedGroups, type ListGroupBy } from '../ui/listGrouping';
import { RdSelect } from '../ui/RdSelect';
import { useTaskList, computeSummary, buildClientTree } from './useTaskList';
import { CollectionView, SavedViewsBar, type CollectionFilterValues, type CollectionSavedView, type CollectionViewPreset, type SavedView } from '@soundworkbench/workbench-kit';
import { deferPanel } from '../deferPanel';
import { Button, WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { headings } from '../../shared/adminConfig';
import { errorText } from '../api/feedback';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Plus } from 'lucide-react';
import {
  IPD_TASK_PRIORITIES, IPD_TASK_PRIORITY_LABELS, IPD_TASK_SORT_OPTIONS,
  IPD_TASK_STATUSES, IPD_TASK_STATUS_LABELS,
  type IpdDeriveResult, type IpdTaskCreateInput, type IpdTaskListFilter, type IpdTaskListResponse,
  type IpdTaskPriority, type IpdTaskRecord, type IpdTaskType, type IpdTaskUpdateInput,
  type IpdWorkItemLink, type IpdWorkItemLinksResponse, type RdDashboardModule, type RdDashboardResponse,
} from '../../shared/ipd-ops/index';
import { MAX_BULK_EDIT_IDS, type BulkEditPatch } from '../../shared/power-ux/index';
import { bulkEditWorkItemsApi } from '../power-ux/powerUxApi';
import { createIpdTaskApi, deleteIpdTaskApi, fetchIpdTasks, fetchWorkItemCloseCheck, updateIpdTaskApi } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import { CONTAINER_STYLE } from './sharedStyles';
import { readTaskText } from './TaskTextFields';
import { TaskEditDrawerBody } from './TaskEditDrawer';
import { TaskInlineCreateForm } from './TaskInlineCreateForm';
import { buildProjectScheduleModel, TasksScheduleSection, type ProjectScheduleModel, type ProjectSchedulePhaseGroup, type ProjectScheduleTaskBar } from './TasksScheduleSection';
import { buildTaskCollectionColumns, buildTaskCollectionFilters, buildTaskHierarchyNodes, buildTaskTreeColumns, collectTaskTreeExpandableIds, groupTasksForList, TasksGroupedList } from './taskGridColumns';
import { UnclosedLinksConfirmDialog } from './UnclosedLinksConfirmDialog';
import { extractUnclosedLinksError, isWorkItemClosed } from './workItemLinkHelpers';

export { buildProjectScheduleModel, type ProjectScheduleModel, type ProjectSchedulePhaseGroup, type ProjectScheduleTaskBar };

export type TasksWbsDisplayMode = 'list' | 'gantt' | 'schedule';

const RdSubmoduleOverviewBoard = deferPanel(() =>
  import('../components/ProjectsView').then((m) => m.RdSubmoduleOverviewBoard),
);

export interface TaskProjectOption {
  projectId: string;
  projectName?: string;
  productLine?: string;
}

export { TASKS_SCOPE_STORAGE_KEY, resolveDefaultTasksScope } from './tasksScopePreference';

export interface TasksWbsViewProps {
  readOnly?: boolean;
  createRequest?: number;
  projectId?: string;
  currentUserId?: string;
  userRoles?: readonly string[];
  projectOptions?: TaskProjectOption[];
  initialData?: IpdTaskListResponse;
  initialTaskCode?: string;
  initialViewMode?: TasksWbsDisplayMode;
  onFetchTasks?: (filter: IpdTaskListFilter) => Promise<IpdTaskListResponse>;
  onCreateTask?: (input: IpdTaskCreateInput) => Promise<IpdTaskRecord>;
  onUpdateTask?: (id: number, input: IpdTaskUpdateInput) => Promise<IpdTaskRecord>;
  onFetchDashboard?: (params: { module: RdDashboardModule; productLine?: string }) => Promise<RdDashboardResponse>;
  onNavigatePath?: (path: string) => void;
}

const BULK_CONTROL_STYLE: React.CSSProperties = {
  height: 30, padding: '0 8px', border: '1px solid var(--border)', borderRadius: 6,
  background: 'var(--card)', color: 'var(--foreground)', fontSize: 12, outline: 'none',
};
const BULK_BADGE_BASE: React.CSSProperties = { fontSize: 11, padding: '2px 8px', borderRadius: 6, whiteSpace: 'nowrap' };
const BULK_DANGER_BADGE: React.CSSProperties = {
  ...BULK_BADGE_BASE, background: 'color-mix(in srgb, var(--destructive) 12%, var(--card))', color: 'var(--destructive)',
};
const BULK_INFO_BADGE: React.CSSProperties = { ...BULK_BADGE_BASE, background: 'var(--card)', color: 'var(--foreground)' };
const BULK_SUBMIT_BASE: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, height: 30, padding: '0 12px',
  border: '1px solid var(--primary)', borderRadius: 6, background: 'var(--primary)',
  color: 'var(--primary-foreground)', fontSize: 12, fontWeight: 500, whiteSpace: 'nowrap',
};

export function TasksWbsView({
  readOnly = false,
  createRequest,
  projectId,
  currentUserId,
  userRoles,
  projectOptions,
  initialData,
  initialTaskCode,
  initialViewMode = 'list',
  onFetchTasks = fetchIpdTasks,
  onCreateTask = createIpdTaskApi,
  onUpdateTask = updateIpdTaskApi,
  onFetchDashboard,
  onNavigatePath,
}: TasksWbsViewProps) {
  useIpdWave2bStyles();
  const viewer = useViewer();
  const {
    data, setData, loadTasks, loading, errorMsg, availableProjects, scopeTab, handleScopeTabChange,
    autoFallbackHint, scopeFlat, query, setQuery, statusFilter, setStatusFilter, priorityFilter,
    setPriorityFilter, phaseFilter, setPhaseFilter, phaseOptions, lineFilter, changeLines, lineOptions,
    projectFilter, setProjectFilter, sortBy, setSortBy, hasActiveFilters, resetFilters, selectedIds,
    setSelectedIds, collapsedIds, setCollapsedIds, roots, visibleRows,
    filteredFlat, filteredTree, matchedCount, pagination,
  } = useTaskList({
    readOnly, projectId, currentUserId, userRoles, projectOptions, initialData,
    initialTaskCode, onFetchTasks,
  });

  const [viewMode, setViewMode] = useState<'tree' | 'gantt'>(() => (initialViewMode === 'list' ? 'tree' : 'gantt'));
  const [boardActive, setBoardActive] = useState(false);
  const [density, setDensity] = useState<'comfortable' | 'compact'>('compact');
  const [groupBy, setGroupBy] = useState<ListGroupBy>('none');
  const { collapsedGroups, toggleGroup } = useCollapsedGroups(groupBy);
  const [savedViews, setSavedViews] = useState<CollectionSavedView[]>([]);
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);
  const [drawerDirty, setDrawerDirty] = useState(false);

  // Bulk edit controls state (kept in-place inside TasksWbsView)
  const [bulkStatus, setBulkStatus] = useState('');
  const [bulkPriority, setBulkPriority] = useState('');
  const [bulkAssignee, setBulkAssignee] = useState<Person>({ name: '' });
  const [bulkDueDate, setBulkDueDate] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkFeedback, setBulkFeedback] = useState<{ tone: 'info' | 'danger'; text: string } | null>(null);

  // Keep CollectionView's SavedViewsBar active preset in sync when scopeTab changes
  // programmatically (role default resolution, auto-fallback, or empty-state CTA).
  const fromViewBarRef = useRef(false);
  const prevScopeTabRef = useRef(scopeTab);
  const [viewSyncKey, setViewSyncKey] = useState(0);
  useEffect(() => {
    if (prevScopeTabRef.current !== scopeTab) {
      prevScopeTabRef.current = scopeTab;
      if (fromViewBarRef.current) {
        fromViewBarRef.current = false;
      } else {
        setViewSyncKey((k) => k + 1);
      }
    }
  }, [scopeTab]);

  const columns = useLedger('tasks');
  const types = useDictionary('task_type');

  const [createError, setCreateError] = useState<string | null>(null);
  const [showInlineCreate, setShowInlineCreate] = useState(false);
  const [inlineParentTask, setInlineParentTask] = useState<IpdTaskRecord | null>(null);
  const [inlineProjectId, setInlineProjectId] = useState(projectId ?? '');
  const [inlineTitle, setInlineTitle] = useState('');
  const [inlineType, setInlineType] = useState<IpdTaskType>('dev');
  useEnabledDefault(types.items, inlineType, setInlineType);
  const [inlinePriority, setInlinePriority] = useState<IpdTaskPriority>('P1');
  const [inlinePhase, setInlinePhase] = useState('开发');
  const [role, setRole] = useState('研发工程师');
  const [inlineOwner, setInlineOwner] = useState<Person>({ name: '' });
  const [submitting, setSubmitting] = useState(false);
  const [editingTask, setEditingTask] = useState<IpdTaskRecord | null>(null);
  const [linkRelations, setLinkRelations] = useState<Map<number, '衍生自' | '已派生'>>(new Map());
  const [pendingClose, setPendingClose] = useState<{
    taskId: number;
    input: IpdTaskUpdateInput;
    unclosedLinks: IpdWorkItemLink[];
  } | null>(null);

  useEffect(() => {
    if (projectId) {
      setInlineProjectId(projectId);
    } else if (!inlineProjectId && availableProjects.length === 1) {
      setInlineProjectId(availableProjects[0]!.projectId);
    }
  }, [availableProjects, inlineProjectId, projectId]);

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

  const scheduleModel = useMemo(
    () => buildProjectScheduleModel(filteredFlat),
    [filteredFlat],
  );

  const handleInlineCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!inlineTitle.trim()) return;
    const targetProjectId = inlineParentTask
      ? inlineParentTask.projectId
      : (projectId || inlineProjectId).trim();
    if (!targetProjectId) {
      setCreateError('请先选择或填写所属研发项目 ID');
      return;
    }

    setSubmitting(true);
    setCreateError(null);
    try {
      const created = await onCreateTask({
        projectId: targetProjectId,
        parentTaskId: inlineParentTask ? inlineParentTask.id : null,
        title: inlineTitle.trim(),
        ...readTaskText(e.currentTarget),
        taskType: inlineType,
        priority: inlinePriority,
        phase: inlinePhase.trim() || '开发',
        ownerRole: role,
        ...assigneeFields(inlineOwner),
      });
      setInlineTitle('');
      setInlineOwner({ name: '' }); setRole('研发工程师');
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
        pages.tasks.invalidate(viewer);
        await loadTasks();
      }
    } catch (err: any) {
      setCreateError(errorText(err, '创建研发任务失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEdit = async (taskId: number, input: IpdTaskUpdateInput) => {
    const isClosing =
      Boolean(input.status) &&
      isWorkItemClosed('task', input.status) &&
      Boolean(editingTask && !isWorkItemClosed('task', editingTask.status)) &&
      !input.forceClose;

    setSubmitting(true);
    setDrawerError(null);
    setDrawerConflict(false);
    try {
      if (isClosing) {
        try {
          const check = await fetchWorkItemCloseCheck('task', taskId);
          if (check.hasUnclosedLinks && check.unclosedLinks.length > 0) {
            setPendingClose({ taskId, input, unclosedLinks: check.unclosedLinks });
            return;
          }
        } catch {
          // Fall through so server-side close check enforces 409 UNCLOSED_LINKS.
        }
      }
      const updated = await onUpdateTask(taskId, input);
      setPendingClose(null);
      setDrawerDirty(false);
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
        pages.tasks.invalidate(viewer);
        await loadTasks();
      }
    } catch (err: any) {
      const unclosed = extractUnclosedLinksError(err);
      if (unclosed && !input.forceClose) {
        setPendingClose({ taskId, input, unclosedLinks: unclosed });
        return;
      }
      setDrawerError(errorText(err, '更新研发任务失败'));
      setDrawerConflict(err?.code === 'VERSION_CONFLICT' || err?.status === 409);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTaskDerived = (result: IpdDeriveResult) => {
    const updatedSource = result.source as IpdTaskRecord;
    setEditingTask((prev) => (prev?.id === updatedSource.id ? updatedSource : prev));
    setData((prev) => {
      if (!prev) return prev;
      const nextFlat = prev.flat.map((item) => (item.id === updatedSource.id ? updatedSource : item));
      return {
        total: nextFlat.length,
        summary: computeSummary(nextFlat),
        flat: nextFlat,
        tree: buildClientTree(nextFlat),
      };
    });
    pages.tasks.invalidate(viewer);
    pages.issues.invalidate(viewer);
  };

  const handleLinksLoaded = (res: IpdWorkItemLinksResponse) => {
    const map = new Map<number, '衍生自' | '已派生'>();
    for (const item of res.inboundLinks) map.set(item.linkId, '衍生自');
    for (const item of res.outboundLinks) map.set(item.linkId, '已派生');
    setLinkRelations(map);
  };

  const handleDeleteTask = async () => {
    if (!editingTask || submitting) return;
    setSubmitting(true);
    setDrawerConflict(false);
    try {
      await deleteIpdTaskApi(editingTask.id, false, editingTask.lockVersion);
      pages.tasks.invalidate(viewer);
      const deletedId = editingTask.id;
      setDrawerDirty(false);
      setEditingTask(null);
      setSelectedIds((prev) => new Set([...prev].filter((id) => id !== deletedId)));
      setData((prev) => {
        if (!prev) return prev;
        const flat = prev.flat.filter((t) => t.id !== deletedId);
        return { flat, total: flat.length, summary: computeSummary(flat), tree: buildClientTree(flat) };
      });
      if (!initialData) await loadTasks();
    } catch (err) {
      setDrawerError(errorText(err, '删除任务失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReloadEditingTask = async () => {
    setDrawerError(null);
    setDrawerConflict(false);
    setDrawerDirty(false);
    await loadTasks();
    setEditingTask(null);
  };

  const handleApplyBulkEdit = useCallback(async (items: IpdTaskRecord[], clear: () => void) => {
    const ids = Array.from(new Set(items.map((t) => t.id)));
    const hasPatch = Boolean(bulkStatus || bulkPriority || bulkAssignee.name || bulkDueDate);
    if (!hasPatch || ids.length === 0 || ids.length > MAX_BULK_EDIT_IDS || bulkSubmitting) return;

    const patch: BulkEditPatch = {};
    if (bulkAssignee.userId) patch.assigneeUserId = bulkAssignee.userId;
    if (bulkAssignee.departmentName) patch.departmentName = bulkAssignee.departmentName;
    if (bulkStatus) patch.status = bulkStatus as any;
    if (bulkPriority) patch.priority = bulkPriority as any;
    if (bulkAssignee.name) patch.assigneeName = bulkAssignee.name;
    if (bulkDueDate) patch.dueDate = bulkDueDate;

    setBulkSubmitting(true);
    setBulkFeedback(null);
    try {
      const result = await bulkEditWorkItemsApi({ entityType: 'tasks', ids, patch });
      const summaryText = `已更新 ${result.updatedIds.length} 项${
        result.skipped.length > 0 ? `，跳过 ${result.skipped.length} 项` : ''
      }${result.failed.length > 0 ? `，失败 ${result.failed.length} 项` : ''}`;
      setBulkFeedback({ tone: result.failed.length > 0 ? 'danger' : 'info', text: summaryText });
      setBulkStatus('');
      setBulkPriority('');
      setBulkAssignee({ name: '' });
      setBulkDueDate('');
      clear();
      if (!initialData) {
        pages.tasks.invalidate(viewer);
        void loadTasks();
      }
    } catch (err: any) {
      setBulkFeedback({ tone: 'danger', text: errorText(err, '批量修改失败，请重试') });
    } finally {
      setBulkSubmitting(false);
    }
  }, [bulkAssignee, bulkDueDate, bulkPriority, bulkStatus, bulkSubmitting, initialData, loadTasks, viewer]);

  const collectionViews = useMemo<CollectionViewPreset<IpdTaskRecord>[]>(() => [
    { id: 'all', label: '全部任务' },
    { id: 'mine', label: '我的任务' },
    { id: 'board', label: '看板' },
  ], []);
  const boardPresets = useMemo<readonly [SavedView<Record<string, never>>, ...SavedView<Record<string, never>>[]]>(
    () => collectionViews.map((v) => ({ id: v.id, label: v.label, value: {} })) as [
      SavedView<Record<string, never>>,
      ...SavedView<Record<string, never>>[],
    ],
    [collectionViews],
  );

  const collectionFilters = useMemo(
    () => buildTaskCollectionFilters({ scopeFlat, phaseOptions, lineOptions, availableProjects, createRequest, projectId }),
    [availableProjects, createRequest, lineOptions, phaseOptions, projectId, scopeFlat],
  );

  const collectionFilterValues: CollectionFilterValues = {
    ...(statusFilter.length ? { status: statusFilter } : {}),
    ...(priorityFilter.length ? { priority: priorityFilter } : {}),
    ...(phaseFilter.length ? { phase: phaseFilter } : {}),
    ...(lineFilter.length ? { line: lineFilter } : {}),
    ...(projectFilter.length ? { project: projectFilter } : {}),
  };

  const handleCollectionFiltersChange = (next: CollectionFilterValues) => {
    setStatusFilter([...(next.status ?? [])]);
    setPriorityFilter([...(next.priority ?? [])]);
    setPhaseFilter([...(next.phase ?? [])]);
    const nextLines = [...(next.line ?? [])];
    if (JSON.stringify(nextLines) !== JSON.stringify(lineFilter)) {
      changeLines(nextLines);
    }
    setProjectFilter([...(next.project ?? [])]);
  };

  const projectNames = useMemo(
    () => new Map(availableProjects.map(({ projectId: pid, projectName }) => [pid, projectName])),
    [availableProjects],
  );
  const projectLines = useMemo(
    () => new Map(availableProjects.map(({ projectId: pid, productLine }) => [pid, productLine?.trim() ?? ''])),
    [availableProjects],
  );
  const typeLabelMap = useMemo(
    () => new Map((types.items ?? []).map((item) => [item.option_code, item.label])),
    [types.items],
  );

  const openTaskDrawer = useCallback((task: IpdTaskRecord) => {
    setEditingTask(task);
    setDrawerError(null);
    setDrawerConflict(false);
    setDrawerDirty(false);
  }, []);

  const handleAddSubtask = useCallback((task: IpdTaskRecord) => {
    setInlineOwner({ name: '' });
    setRole('研发工程师');
    setInlineParentTask(task);
    setInlineProjectId(task.projectId);
    setShowInlineCreate(true);
  }, []);

  const collectionColumns = useMemo(
    () => buildTaskCollectionColumns(columns.columns, readOnly),
    [columns.columns, readOnly],
  );

  const visibleColumnKeys = useMemo(
    () => collectionColumns.filter((c) => c.locked || columns.visibility[c.key] !== false).map((c) => c.key),
    [collectionColumns, columns.visibility],
  );

  const handleVisibleColumnsChange = (keys: readonly string[]) => {
    const keySet = new Set(keys);
    const nextVisibility: Record<string, boolean> = {};
    for (const col of collectionColumns) {
      nextVisibility[col.key] = Boolean(col.locked) || keySet.has(col.key);
    }
    columns.change(nextVisibility);
  };

  const treeNodes = useMemo(() => buildTaskHierarchyNodes(roots), [roots]);
  const allExpandableIds = useMemo(() => collectTaskTreeExpandableIds(roots), [roots]);
  const expandedIds = useMemo(
    () => allExpandableIds.filter((id) => !collapsedIds.has(Number(id))),
    [allExpandableIds, collapsedIds],
  );
  const handleExpandedIdsChange = useCallback(
    (nextIds: readonly string[]) => {
      const nextSet = new Set(nextIds);
      const nextCollapsed = new Set<number>();
      for (const id of allExpandableIds) {
        if (!nextSet.has(id)) nextCollapsed.add(Number(id));
      }
      setCollapsedIds(nextCollapsed);
    },
    [allExpandableIds, setCollapsedIds],
  );

  const treeColumns = useMemo(
    () => buildTaskTreeColumns({ ledgerColumns: columns.columns, readOnly, projectNames, typeLabelMap, onAddSubtask: handleAddSubtask, onEditTask: openTaskDrawer }),
    [columns.columns, readOnly, projectNames, typeLabelMap, handleAddSubtask, openTaskDrawer],
  );
  const visibleTreeColumns = useMemo(() => {
    const visibleSet = new Set(visibleColumnKeys);
    return treeColumns.filter((c) => visibleSet.has(c.key));
  }, [treeColumns, visibleColumnKeys]);
  const groupedTasks = useMemo(
    () => (viewMode === 'tree' ? groupTasksForList(visibleRows, groupBy, projectLines, projectNames) : null),
    [groupBy, viewMode, visibleRows, projectLines, projectNames],
  );
  const selectedIdStrings = useMemo(() => Array.from(selectedIds, (id) => String(id)), [selectedIds]);
  const handleSelectedIdsChange = useCallback((ids: readonly string[]) => {
    const next = new Set<number>();
    for (const raw of ids) {
      const n = Number(raw);
      if (Number.isFinite(n)) next.add(n);
    }
    setSelectedIds(next);
  }, [setSelectedIds]);

  return (
    <section className="rd-ipd-page" style={CONTAINER_STYLE} data-ipd-ops-view="tasks-wbs">
      {createRequest === undefined && (
        <WorkbenchPageHeader
          title="研发任务"
          actions={!readOnly && (
            <Button className="cs-btn--primary" data-action="open-inline-task-create" onClick={() => {
              setInlineOwner({ name: '' }); setRole('研发工程师');
              setInlineParentTask(null); setShowInlineCreate((v) => !v);
            }}>
              <Plus size={14} aria-hidden />
              新建任务
            </Button>
          )}
        />
      )}

      {autoFallbackHint && scopeTab === 'all' && (
        <div data-tasks-auto-fallback-hint="true" style={{ padding: '8px 12px', borderRadius: 'var(--radius)', background: 'var(--muted)', color: 'var(--muted-foreground)', fontSize: 12.5 }}>
          您名下暂无分配的研发任务，已自动为您展示「全部任务」。
        </div>
      )}

      {!readOnly && showInlineCreate ? (
        <TaskInlineCreateForm
          projectId={projectId} availableProjects={availableProjects} inlineParentTask={inlineParentTask}
          inlineProjectId={inlineProjectId} inlineTitle={inlineTitle} errorMsg={createError}
          inlineType={inlineType} inlinePriority={inlinePriority} inlinePhase={inlinePhase}
          inlineOwner={inlineOwner} role={role} onRoleChange={setRole} submitting={submitting}
          onProjectIdChange={setInlineProjectId} onTitleChange={setInlineTitle} onTypeChange={setInlineType}
          onPriorityChange={setInlinePriority} onPhaseChange={setInlinePhase} onOwnerChange={setInlineOwner}
          onCancel={() => {
            setCreateError(null); setInlineTitle(''); setInlineOwner({ name: '' });
            setRole('研发工程师'); setInlineParentTask(null); setShowInlineCreate(false);
          }}
          onSubmit={handleInlineCreate}
        />
      ) : null}

      {boardActive ? (
        <div className="sw-cv">
          <div className="sw-cv-main">
            <SavedViewsBar<Record<string, never>>
              label="任务视图"
              density={density}
              presets={boardPresets}
              activeId="board"
              currentValue={{}}
              readOnly
              onChange={(view) => {
                if (view.id === 'board') return;
                setBoardActive(false);
                const nextScope = view.id === 'mine' ? 'mine' : 'all';
                if (nextScope !== scopeTab) {
                  fromViewBarRef.current = true;
                  handleScopeTabChange(nextScope);
                }
                setViewSyncKey((k) => k + 1);
              }}
            />
            <RdSubmoduleOverviewBoard module="tasks" onFetchDashboard={onFetchDashboard} />
          </div>
        </div>
      ) : (
      <CollectionView<IpdTaskRecord>
        key={viewSyncKey}
        label="任务"
        manual
        tableEngine="grid"
        density={density}
        gridHeight="max(460px, calc(100vh - 290px))"
        items={filteredFlat}
        totalCount={matchedCount}
        getItemId={(task) => String(task.id)}
        views={collectionViews}
        defaultViewId={scopeTab}
        savedViews={savedViews}
        onSavedViewsChange={setSavedViews}
        onViewChange={(view) => {
          if (view.id === 'board') {
            setBoardActive(true);
            return;
          }
          setBoardActive(false);
          const nextScope = view.value.scope === 'mine' ? 'mine' : 'all';
          if (nextScope !== scopeTab) {
            fromViewBarRef.current = true;
            handleScopeTabChange(nextScope);
          }
        }}
        searchable
        searchPlaceholder="搜索任务编号、标题、阶段或责任人…"
        search={query}
        onSearchChange={setQuery}
        filters={columns.filters ? collectionFilters : []}
        filterValues={collectionFilterValues}
        onFilterValuesChange={handleCollectionFiltersChange}
        onClearAllFilters={resetFilters}
        columns={viewMode === 'tree' ? collectionColumns : undefined}
        visibleColumns={viewMode === 'tree' ? visibleColumnKeys : undefined}
        onVisibleColumnsChange={viewMode === 'tree' ? handleVisibleColumnsChange : undefined}
        modes={['tree', 'gantt']}
        displayMode={viewMode}
        onDisplayModeChange={(nextMode) => setViewMode(nextMode === 'gantt' ? 'gantt' : 'tree')}
        loading={loading}
        loadingMessage={viewMode === 'tree' ? '正在加载研发任务…' : '正在加载项目排期数据…'}
        error={errorMsg || undefined}
        onRetry={() => void loadTasks()}
        emptyTitle={
          scopeTab === 'mine' && !hasActiveFilters
            ? '当前名下暂无分配给您的研发任务'
            : viewMode === 'tree'
              ? '暂无匹配的研发任务记录'
              : '当前筛选条件下暂无任务排期记录'
        }
        emptyAction={
          scopeTab === 'mine' && !hasActiveFilters ? (
            <div data-tasks-mine-empty="true">
              <Button
                size="sm"
                variant="outline"
                data-action="view-all-tasks"
                onClick={() => handleScopeTabChange('all')}
              >
                查看全部任务
              </Button>
            </div>
          ) : undefined
        }
        selectedIds={readOnly ? undefined : selectedIdStrings}
        onSelectedIdsChange={readOnly ? undefined : handleSelectedIdsChange}
        bulkActions={
          !readOnly
            ? (selectedTasks, clear) => {
                const uniqueCount = new Set(selectedTasks.map((t) => t.id)).size;
                const exceedsLimit = uniqueCount > MAX_BULK_EDIT_IDS;
                const hasPatch = Boolean(bulkStatus || bulkPriority || bulkAssignee.name || bulkDueDate);
                const disabled = !hasPatch || exceedsLimit || bulkSubmitting;
                return (
                  <>
                    <RdSelect
                      aria-label="批量修改状态"
                      data-testid="bulk-select-status"
                      value={bulkStatus}
                      onValueChange={setBulkStatus}
                      style={BULK_CONTROL_STYLE}
                      options={[{ value: '', label: '改状态…' }, ...IPD_TASK_STATUSES.map((s) => ({ value: s, label: IPD_TASK_STATUS_LABELS[s] }))]}
                    />
                    <RdSelect
                      aria-label="批量修改优先级"
                      data-testid="bulk-select-level"
                      value={bulkPriority}
                      onValueChange={setBulkPriority}
                      style={BULK_CONTROL_STYLE}
                      options={[{ value: '', label: '改优先级…' }, ...IPD_TASK_PRIORITIES.map((p) => ({ value: p, label: IPD_TASK_PRIORITY_LABELS[p] }))]}
                    />
                    <div style={{ width: 156 }}>
                      <ResponsiblePersonPicker above label="批量修改责任人" testId="bulk-input-assignee" placeholder="改责任人…" value={bulkAssignee} onChange={setBulkAssignee} disabled={bulkSubmitting} />
                    </div>
                    <input type="date" aria-label="批量修改计划截止日" data-testid="bulk-input-due-date" value={bulkDueDate} onChange={(e) => setBulkDueDate(e.target.value)} style={BULK_CONTROL_STYLE} />
                    <button
                      type="button"
                      data-testid="bulk-submit-btn"
                      disabled={disabled}
                      onClick={() => void handleApplyBulkEdit(selectedTasks, clear)}
                      style={{ ...BULK_SUBMIT_BASE, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1 }}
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
                      <span data-testid="bulk-feedback" style={bulkFeedback.tone === 'danger' ? BULK_DANGER_BADGE : BULK_INFO_BADGE}>
                        {bulkFeedback.text}
                      </span>
                    ) : null}
                  </>
                );
              }
            : undefined
        }
        actions={
          viewMode === 'tree' ? (
            <>
              <GroupBySelect label="排序" value={sortBy} onChange={setSortBy} options={IPD_TASK_SORT_OPTIONS} />
              <GroupBySelect value={groupBy} onChange={setGroupBy} options={LIST_GROUP_OPTIONS} />
              <Button
                size="sm"
                variant="ghost"
                data-action="toggle-task-density"
                aria-pressed={density === 'compact'}
                onClick={() => setDensity((d) => (d === 'compact' ? 'comfortable' : 'compact'))}
              >
                {density === 'compact' ? '紧凑行高' : '标准行高'}
              </Button>
            </>
          ) : undefined
        }
        tree={{
          'aria-label': '研发任务表',
          firstColumnLabel: headings.tasks.title,
          nodes: treeNodes,
          columns: treeColumns,
          stickyFirstColumn: true,
          showOutline: false,
          showCounts: true,
          expandedIds,
          onExpandedIdsChange: handleExpandedIdsChange,
        }}
        activeId={editingTask ? String(editingTask.id) : null}
        onActiveIdChange={(id) => {
          if (!id) {
            setEditingTask(null);
            setDrawerError(null);
            setDrawerConflict(false);
            setDrawerDirty(false);
            return;
          }
          const found = (data?.flat ?? []).find((t) => String(t.id) === id) ?? null;
          if (found) openTaskDrawer(found);
        }}
        getDetailProps={(task) => {
          const projectName = availableProjects.find((p) => p.projectId === task.projectId)?.projectName;
          return {
            title: readOnly ? `任务详情 ${task.taskCode}` : `编辑任务 ${task.taskCode}`,
            description: `项目 ${formatProjectDisplayName(task.projectId, projectName)} · 乐观锁版本 v${task.lockVersion}`,
            code: task.taskCode,
            closeLabel: '关闭抽屉',
            dirty: drawerDirty,
            busy: submitting,
          };
        }}
        renderDetail={(task, { close }) => (
          <TaskEditDrawerBody
            key={task.id}
            task={task}
            projectOptions={availableProjects}
            readOnly={readOnly}
            projectName={availableProjects.find((p) => p.projectId === task.projectId)?.projectName}
            allTasks={data?.flat ?? []}
            submitting={submitting}
            errorMsg={drawerError}
            isVersionConflict={drawerConflict}
            bridgeDrawerKey="task"
            onDirtyChange={setDrawerDirty}
            onReload={() => void handleReloadEditingTask()}
            onClose={close}
            onDelete={handleDeleteTask}
            onSave={handleSaveEdit}
            onDerived={handleTaskDerived}
            onLinksLoaded={handleLinksLoaded}
            onNavigatePath={onNavigatePath}
          />
        )}
        renderers={{
          ...(groupedTasks
            ? {
                tree: () => (
                  <TasksGroupedList
                    groups={groupedTasks}
                    columns={visibleTreeColumns}
                    collapsedGroups={collapsedGroups}
                    selectedIds={selectedIds}
                    onToggleGroup={toggleGroup}
                    onOpenDetail={openTaskDrawer}
                  />
                ),
              }
            : {}),
          gantt: () => (
            <TasksScheduleSection
              scheduleModel={scheduleModel}
              loading={loading}
              readOnly={readOnly}
              selectedTaskId={editingTask ? String(editingTask.id) : null}
              onSelectTask={openTaskDrawer}
            />
          ),
        }}
        footer={
          viewMode === 'tree' ? (
            <LedgerFooter
              summary={`共 ${matchedCount} 项任务（${filteredTree.length} 项顶层）`}
              pagination={pagination}
            />
          ) : undefined
        }
      />
      )}

      {pendingClose ? (
        <UnclosedLinksConfirmDialog
          open
          entityType="task"
          unclosedLinks={pendingClose.unclosedLinks}
          relationByLinkId={linkRelations}
          busy={submitting}
          onCancel={() => setPendingClose(null)}
          onForceClose={() => {
            const { taskId, input } = pendingClose;
            void handleSaveEdit(taskId, { ...input, forceClose: true });
          }}
          onNavigatePath={onNavigatePath}
        />
      ) : null}
    </section>
  );
}
