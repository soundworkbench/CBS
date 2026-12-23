import { useLedger, useDictionary, useEnabledDefault } from '../admin-config/runtime';
import { assigneeFields, type Person } from './ResponsiblePersonPicker';
import { useViewer } from '../viewer';
import { pages } from '../api/routeCache';
import { formatProjectDisplayName } from '../ui/formatFileSize';
import { GroupBySelect, LIST_GROUP_OPTIONS, type ListGroupBy } from '../ui/listGrouping';
import { useTaskList, computeSummary, buildClientTree } from './useTaskList';
import {
  Button,
  WorkbenchDataCard,
  WorkbenchFacetedFilter,
  WorkbenchPageHeader,
  WorkbenchTabs,
} from '@soundworkbench/workbench-kit/patterns';
import { FilterBar, SavedViewsBar as KitSavedViewsBar } from '@soundworkbench/workbench-kit';
import { errorText } from '../api/feedback';
import { ensureKitRecordsStyles } from '../ui/WorkbenchDensity';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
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
  type IpdTaskType,
  type IpdTaskUpdateInput,
} from '../../shared/ipd-ops/index';
import { BulkActionBar } from '../power-ux/index';
import { createIpdTaskApi, deleteIpdTaskApi, fetchIpdTasks, updateIpdTaskApi } from './ipdOpsApi';
import { LedgerFooter, useIpdWave2bStyles } from './ipdWave2bStyles';
import {
  CONTAINER_STYLE,
  IPD_OPS_TOKENS,
  NEUTRAL_BORDER,
} from './sharedStyles';
import { readTaskText } from './TaskTextFields';
import { TaskEditDrawer } from './TaskEditDrawer';
import { TaskInlineCreateForm } from './TaskInlineCreateForm';
import {
  buildProjectScheduleModel,
  TasksScheduleSection,
  type ProjectScheduleModel,
  type ProjectSchedulePhaseGroup,
  type ProjectScheduleTaskBar,
} from './TasksScheduleSection';
import { TaskWbsTable } from './TaskWbsTable';

export {
  buildProjectScheduleModel,
  type ProjectScheduleModel,
  type ProjectSchedulePhaseGroup,
  type ProjectScheduleTaskBar,
};

export type TasksWbsDisplayMode = 'list' | 'schedule';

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
}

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
}: TasksWbsViewProps) {
  useIpdWave2bStyles();
  useLayoutEffect(() => {
    ensureKitRecordsStyles();
  }, []);
  const viewer = useViewer();
  const effectiveUserId = currentUserId ?? viewer?.viewerKey;
  const {
    data, setData, loadTasks, loading, errorMsg, availableProjects, scopeTab, handleScopeTabChange,
    autoFallbackHint, scopeFlat, query, setQuery, statusFilter, setStatusFilter, priorityFilter,
    setPriorityFilter, lineFilter, changeLines, lineOptions, projectFilter, setProjectFilter,
    hasActiveFilters, resetFilters, selectedIds, setSelectedIds, toggleSelect, toggleSelectAll,
    collapsedIds, toggleExpand, visibleRows, filteredFlat, filteredTree, matchedCount, pagination,
  } = useTaskList({ readOnly, projectId, currentUserId, userRoles, projectOptions, initialData,
    initialTaskCode, onFetchTasks });
  const [viewMode, setViewMode] = useState<TasksWbsDisplayMode>(initialViewMode);
  const [groupBy, setGroupBy] = useState<ListGroupBy>('none');
  const [collapsedPhases, setCollapsedPhases] = useState<Record<string, boolean>>({});
  const [drawerError, setDrawerError] = useState<string | null>(null);
  const [drawerConflict, setDrawerConflict] = useState(false);
  const [scopeCounts, setScopeCounts] = useState<{ all: number | null; mine: number | null }>({
    all: null,
    mine: null,
  });
  const scopeContextKey = `${projectId ?? ''}::${lineFilter.join(',')}`;
  const prevScopeContextKeyRef = useRef(scopeContextKey);

  useEffect(() => {
    const contextChanged = prevScopeContextKeyRef.current !== scopeContextKey;
    prevScopeContextKeyRef.current = scopeContextKey;
    if (loading || !data) {
      if (contextChanged) setScopeCounts({ all: null, mine: null });
      return;
    }
    if (scopeTab === 'all') {
      const nextAll = scopeFlat.length;
      const nextMine = effectiveUserId
        ? scopeFlat.filter(
            (t) => (t.assigneeUserId || (!t.assigneeDepartmentName && t.assigneeName)) === effectiveUserId,
          ).length
        : null;
      setScopeCounts((prev) => ({
        all: nextAll,
        mine: nextMine !== null ? nextMine : (contextChanged ? null : prev.mine),
      }));
    } else {
      const nextMine = scopeFlat.length;
      setScopeCounts((prev) => ({
        all: contextChanged ? null : prev.all,
        mine: nextMine,
      }));
    }
  }, [data, effectiveUserId, loading, scopeContextKey, scopeFlat, scopeTab]);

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
        pages.tasks.invalidate(viewer);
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

  const activeCount =
    Number(Boolean(query.trim())) +
    statusFilter.length +
    priorityFilter.length +
    projectFilter.length +
    lineFilter.length;

  return (
    <section className="rd-ipd-page" style={CONTAINER_STYLE} data-ipd-ops-view="tasks-wbs">
      {createRequest === undefined && (
        <WorkbenchPageHeader
          title="研发任务"
          actions={!readOnly && (
            <Button
              className="cs-btn--primary"
              data-action="open-inline-task-create"
              onClick={() => {
                setInlineOwner({ name: '' }); setRole('研发工程师');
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

      <KitSavedViewsBar<'all' | 'mine'>
        label="任务视图"
        density="compact"
        readOnly={true}
        activeId={scopeTab}
        currentValue={scopeTab}
        onChange={(view) => handleScopeTabChange(view.value)}
        presets={[
          { id: 'all', label: '全部任务', value: 'all', ...(scopeCounts.all != null ? { count: scopeCounts.all } : {}) },
          { id: 'mine', label: '我的任务', value: 'mine', ...(scopeCounts.mine != null ? { count: scopeCounts.mine } : {}) },
        ]}
      />

      {autoFallbackHint && scopeTab === 'all' && (
        <div
          data-tasks-auto-fallback-hint="true"
          style={{
            padding: '8px 12px',
            borderRadius: 'var(--radius)',
            background: 'var(--muted)',
            color: 'var(--muted-foreground)',
            fontSize: 12.5,
          }}
        >
          您名下暂无分配的研发任务，已自动为您展示「全部任务」。
        </div>
      )}

      <WorkbenchDataCard
        className="rd-list-card"
        toolbar={
          <div className="rd-filterbar-row">
            <FilterBar
              search={query}
              searchLabel="搜索任务"
              placeholder="搜索任务编号、标题、阶段或责任人…"
              onSearchChange={setQuery}
              filters={columns.filters ? <>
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
                {createRequest === undefined && (
                  <WorkbenchFacetedFilter title="产品线" value={lineFilter} onChange={changeLines}
                    options={lineOptions} />
                )}
                {!projectId && availableProjects.length > 0 && (
                  <WorkbenchFacetedFilter title="项目" value={projectFilter} onChange={setProjectFilter}
                    options={availableProjects.map(p => ({
                      value: p.projectId,
                      label: formatProjectDisplayName(p.projectId, p.projectName),
                      count: scopeFlat.filter(t => t.projectId === p.projectId).length,
                    }))} />
                )}
                {viewMode === 'list' && (
                  <GroupBySelect value={groupBy} onChange={setGroupBy} options={LIST_GROUP_OPTIONS} />
                )}
              </> : undefined}
              activeCount={activeCount}
              onReset={resetFilters}
            />
            {viewMode === 'list' ? columns.toggle : null}
          </div>
        }
      >

        {!readOnly && <BulkActionBar
          entityType="tasks"
          selectedIds={Array.from(selectedIds)}
          drawerOpen={Boolean(editingTask)}
          onClearSelection={() => setSelectedIds(new Set())}
          onCompleted={() => {
            setSelectedIds(new Set());
            if (!initialData) {
              pages.tasks.invalidate(viewer);
              void loadTasks();
            }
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
            errorMsg={createError}
            inlineType={inlineType}
            inlinePriority={inlinePriority}
            inlinePhase={inlinePhase}
            inlineOwner={inlineOwner} role={role} onRoleChange={setRole}
            submitting={submitting}
            onProjectIdChange={setInlineProjectId}
            onTitleChange={setInlineTitle}
            onTypeChange={setInlineType}
            onPriorityChange={setInlinePriority}
            onPhaseChange={setInlinePhase}
            onOwnerChange={setInlineOwner}
            onCancel={() => {
              setCreateError(null);
              setInlineTitle('');
              setInlineOwner({ name: '' }); setRole('研发工程师');
              setInlineParentTask(null);
              setShowInlineCreate(false);
            }}
            onSubmit={handleInlineCreate}
          />
        ) : null}

        {viewMode === 'list' ? (
          <>
            {!loading && scopeTab === 'mine' && visibleRows.length === 0 && !hasActiveFilters ? (
              <div
                data-tasks-mine-empty="true"
                style={{
                  padding: '36px 20px',
                  textAlign: 'center',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 10,
                  color: 'var(--muted-foreground)',
                  fontSize: 13,
                }}
              >
                <div>当前名下暂无分配给您的研发任务</div>
                <Button
                  size="sm"
                  variant="outline"
                  data-action="view-all-tasks"
                  onClick={() => handleScopeTabChange('all')}
                >
                  查看全部任务
                </Button>
              </div>
            ) : (
              <TaskWbsTable
                readOnly={readOnly}
                ledger={columns}
                loading={loading}
                groupBy={groupBy}
                visibleRows={visibleRows}
                collapsedIds={collapsedIds}
                selectedIds={selectedIds}
                projectOptions={availableProjects}
                onToggleExpand={toggleExpand}
                onToggleSelect={toggleSelect}
                onToggleSelectAll={toggleSelectAll}
                onAddSubtask={(node) => {
                  setInlineOwner({ name: '' }); setRole('研发工程师');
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
            )}

            <LedgerFooter
              summary={`共 ${matchedCount} 项任务（${filteredTree.length} 项顶层）`}
              pagination={pagination}
            />
          </>
        ) : (
          <TasksScheduleSection
            scheduleModel={scheduleModel}
            loading={loading}
            readOnly={readOnly}
            collapsedPhases={collapsedPhases}
            onTogglePhase={(phase) =>
              setCollapsedPhases((prev) => ({
                ...prev,
                [phase]: !prev[phase],
              }))
            }
            onSelectTask={(task) => {
              setEditingTask(task);
              setDrawerError(null);
              setDrawerConflict(false);
            }}
          />
        )}
      </WorkbenchDataCard>

      <TaskEditDrawer
        task={editingTask}
        projectOptions={availableProjects}
        readOnly={readOnly}
        projectName={editingTask ? availableProjects.find((p) => p.projectId === editingTask.projectId)?.projectName : undefined}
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
        onDelete={async () => {
          if (!editingTask || submitting) return;
          setSubmitting(true);
          setDrawerConflict(false);
          try {
            await deleteIpdTaskApi(editingTask.id, false, editingTask.lockVersion);
            pages.tasks.invalidate(viewer);
            setEditingTask(null);
            setSelectedIds(prev => new Set([...prev].filter(id => id !== editingTask.id)));
            setData(prev => {
              if (!prev) return prev;
              const flat = prev.flat.filter(t => t.id !== editingTask.id);
              return { flat, total: flat.length, summary: computeSummary(flat), tree: buildClientTree(flat) };
            });
            if (!initialData) await loadTasks();
          } catch (err) {
            setDrawerError(errorText(err, '删除任务失败'));
          } finally {
            setSubmitting(false);
          }
        }}
        onSave={handleSaveEdit}
      />
    </section>
  );
}
