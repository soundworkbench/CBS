import { useDictionary } from '../admin-config/runtime';
import { useWeeklyBoardController } from './WeeklyBoard';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CollectionView,
  type CollectionFilterDef,
  type CollectionFilterValues,
  type CollectionSort,
  type CollectionSortOption,
  type CollectionViewPreset,
  type CollectionViewProps,
} from '@soundworkbench/workbench-kit';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { Trash2 } from 'lucide-react';
import type { RdProject, RoadmapItem, WorkflowData } from '../../shared/types';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { fetchIpdProjectRecycleBin } from '../ipd/ipdEngineApi';
import { useListPage, type ListPage } from '../ui/useListPage';
import { ProjectMeetingsShell, type ProjectMeetingTab } from './standup/ProjectMeetingsShell';
import { StandaloneHeading } from './WorkbenchPage';
import { useProjectColumns, useProjectLedger } from './ProjectsListPanel';
import {
  BatchDeleteProjectsDialog,
  DeleteProjectConfirmDialog,
  type DeleteProjectTarget,
} from './BatchDeleteProjectsDialog';
import { ProjectRecycleBinDrawer } from './ProjectRecycleBinDrawer';
import { useProjectEdits } from './ProjectInlineEdit';
import { resolveProjectGradeLabel, PLAN_STAGE_OPTIONS } from '../../shared/projectStages';

const LazyPlanCompletionAuditDrawer = React.lazy(async () => ({
  default: (await import('./PlanCompletionAuditDrawer')).PlanCompletionAuditDrawer,
}));
import type { StageKey } from '../../shared/ipd/planCompletionRate';
import { RdSelect } from '../ui/RdSelect';
import {
  flowStages, listStages, phase, projectFlow, projectFlows, projectRows,
  type OpenProject, type ProjectFlow, type ProjectRow, type ProjectTab,
} from './projectModel';

export interface ProjectsListFilterState {
  flow?: ProjectFlow;
  query: string;
  lines: string[];
  categories?: string[];
  status: string[];
  stage: string;
  sort?: CollectionSort | null;
  savedId: number | null;
  visibility?: Record<string, boolean>;
  level?: number;
  quarter?: boolean;
  expansion?: Record<string, boolean>;
  page?: ListPage;
  selected?: Set<string>;
}

export const DEFAULT_PROJECTS_LIST_FILTERS: ProjectsListFilterState = {
  flow: '全部',
  query: '',
  lines: [],
  categories: [],
  status: [],
  stage: '',
  sort: null,
  savedId: null,
};

interface ProjectsBaseProps {
  today?: string;
  canWrite?: boolean;
  canDeleteProject?: boolean;
  onWeeklySaved?: () => void;
  roadmap: RoadmapItem[];
  projects: RdProject[];
  workflows?: Record<string, WorkflowData>;
  rmLevel: 'ALL' | '公司级' | '部门级';
  ovTpl: 'PDP' | 'ALL';
  ovShowTest: boolean;
  listFilters?: ProjectsListFilterState;
  onListFiltersChange?: (next: ProjectsListFilterState) => void;
  onChangeRmLevel: (level: 'ALL' | '公司级' | '部门级') => void;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: OpenProject;
  loading?: boolean;
  loadingMessage?: string;
  error?: React.ReactNode;
  onRetry?: () => void;
  totalCount?: number;
  pageSize?: number;
  activeProjectId?: string | null;
  onActiveProjectIdChange?: (id: string | null) => void;
  renderProjectDetail?: CollectionViewProps<ProjectRow>['renderDetail'];
  getProjectDetailProps?: CollectionViewProps<ProjectRow>['getDetailProps'];
}

export interface ProjectsViewProps extends ProjectsBaseProps {
  projTab: ProjectTab;
  onChangeProjTab: (tab: ProjectTab) => void;
  onOpenCreateProject?: () => void;
}

export type ProjectsWeeklyViewProps = ProjectsBaseProps;

const PROJECT_CATEGORIES = ['进行中', '维护中', '已结项', '已暂停'] as const;

const states = [
  { value: 'open', label: '在研中' }, { value: 'done', label: '已完结' },
  ...['延期阻塞', '待核验', '正常'].map(value => ({ value, label: value })),
];

const BATCH_DELETE_LIMIT = 20;

function compareText(a: string, b: string) {
  return a.localeCompare(b, 'zh-CN', { numeric: true });
}

function compareProjectRows(
  a: ProjectRow,
  b: ProjectRow,
  sort: CollectionSort,
  stageOrder: Map<string, number>,
): number {
  const sign = sort.direction === 'asc' ? 1 : -1;
  switch (sort.key) {
    case 'project':
      return sign * compareText(a.project.n, b.project.n);
    case 'productLine':
      return sign * compareText(a.project.ln || '未分线', b.project.ln || '未分线');
    case 'category':
      return sign * compareText(a.category, b.category);
    case 'stage': {
      const left = stageOrder.get(a.stageKey) ?? Number.MAX_SAFE_INTEGER;
      const right = stageOrder.get(b.stageKey) ?? Number.MAX_SAFE_INTEGER;
      return sign * (left - right || compareText(a.stage, b.stage));
    }
    case 'owner':
      return sign * compareText(a.owner, b.owner);
    case 'planCompletionRate': {
      const aEmpty = a.project.planCompletionRate == null;
      const bEmpty = b.project.planCompletionRate == null;
      if (aEmpty || bEmpty) return Number(aEmpty) - Number(bEmpty);
      return sign * ((a.project.planCompletionRate ?? 0) - (b.project.planCompletionRate ?? 0));
    }
    case 'date': {
      const aEmpty = !a.end;
      const bEmpty = !b.end;
      // Keep unscheduled rows at the bottom in both asc and desc order.
      if (aEmpty || bEmpty) return Number(aEmpty) - Number(bEmpty);
      return sign * (compareText(a.end!, b.end!) || (a.delay - b.delay));
    }
    default:
      return 0;
  }
}

function useProjectsCollection(
  props: ProjectsBaseProps,
  isListMode: boolean,
  listOptions?: {
    canDeleteProject?: boolean;
    onRequestDeleteProject?: (project: RdProject) => void;
  },
) {
  const {
    roadmap, workflows, rmLevel, ovTpl, ovShowTest, listFilters, onListFiltersChange,
    onChangeRmLevel, onChangeOvTpl, onChangeOvShowTest, onClickProjectRow: open,
    loading = false, error, totalCount, pageSize,
    activeProjectId, onActiveProjectIdChange, renderProjectDetail, getProjectDetailProps,
  } = props;
  const [localFilters, setLocalFilters] = useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);
  const [localActiveId, setLocalActiveId] = useState<string | null>(null);
  const [activeViewId, setActiveViewId] = useState<string>('all');
  const [dateStage, setDateStage] = useState<'current' | StageKey>('current');
  const [auditProject, setAuditProject] = useState<RdProject | null>(null);

  const currentFilters = listFilters ?? localFilters;
  const latestFiltersRef = useRef(currentFilters);
  latestFiltersRef.current = currentFilters;
  const patchFilters = React.useCallback((patch: Partial<ProjectsListFilterState>) => {
    const next = { ...latestFiltersRef.current, ...patch };
    latestFiltersRef.current = next;
    if (onListFiltersChange) onListFiltersChange(next);
    else setLocalFilters(next);
  }, [onListFiltersChange]);
  const hasError = error != null && error !== false && error !== '';
  const { projects, editor, error: editError } = useProjectEdits(
    props.projects, isListMode && props.canWrite === true && !loading && !hasError, props.onWeeklySaved,
  );
  const hasDetailDrawer = Boolean(renderProjectDetail || getProjectDetailProps);
  const activeId = activeProjectId !== undefined ? activeProjectId : localActiveId;
  const setActiveId = (nextId: string | null) => {
    if (activeProjectId === undefined) setLocalActiveId(nextId);
    onActiveProjectIdChange?.(nextId);
  };
  const safeOpen: OpenProject = (...args) => {
    if (loading || hasError) return;
    if (hasDetailDrawer) setActiveId(args[0].id);
    open(...args);
  };

  const flow = currentFilters.flow ?? '全部';
  const { query, lines, status } = currentFilters;
  const categories = currentFilters.categories ?? [];
  const sort = currentFilters.sort ?? null;
  const setQuery = (v: string) => patchFilters({ query: v, selected: new Set() });
  const setSort = (v: CollectionSort | null) => patchFilters({ sort: v, selected: new Set() });
  const extFilterSig = JSON.stringify({ rmLevel, ovTpl, ovShowTest });
  const prevExtFilterSig = useRef(extFilterSig);
  useEffect(() => {
    if (prevExtFilterSig.current !== extFilterSig) {
      prevExtFilterSig.current = extFilterSig;
      if (currentFilters.selected?.size) patchFilters({ selected: new Set() });
    }
  }, [extFilterSig]);
  const { visibility } = currentFilters;
  const all = useMemo(() => projectRows(projects, roadmap, workflows ?? {}), [projects, roadmap, workflows]);
  const stages = flow !== '全部' ? flowStages(flow) : isListMode ? flowStages(flow) : listStages(all);
  const stageOrder = useMemo(() => new Map(stages.map((s, index) => [s.key, index])), [stages]);
  const selectedStage = currentFilters.stage
    ? stages.find(s => phase(s.label) === phase(currentFilters.stage)) : undefined;
  const stage = selectedStage?.label ?? '';
  const ledger = useProjectLedger(flow, visibility ?? (currentFilters.savedId ? {} : undefined),
    () => patchFilters({ visibility: undefined, savedId: null }));
  const categoriesConfig = useDictionary('project_category');
  const categoryItems = categoriesConfig.items;
  const flowRows = useMemo(() => flow === '全部' ? all : all.filter(row => projectFlow(row.project) === flow), [all, flow]);
  const categoryChoices = useMemo(
    () => categoriesConfig.choices(PROJECT_CATEGORIES.map(value => ({ value, label: value }))),
    [categoryItems],
  );
  const { columns, allColumns } = useProjectColumns(flowRows, safeOpen, ledger.visibility, ledger.change, flow, {
    dateStage,
    onOpenPlanAudit: setAuditProject,
    editor,
    categories: categoryChoices,
    canDeleteProject: listOptions?.canDeleteProject,
    onRequestDeleteProject: listOptions?.onRequestDeleteProject,
    usePrimaryLinkSpan: hasDetailDrawer,
  });
  const scopeBaseRows = useMemo(
    () => all.filter(({ project: p }) => ovShowTest || !p.tst),
    [all, ovShowTest],
  );
  const baseRows = useMemo(
    () => flowRows.filter(({ project: p }) => (ovShowTest || !p.tst) && (flow !== '全部' || ovTpl === 'ALL' || projectFlow(p) === '产品开发')),
    [flowRows, flow, ovShowTest, ovTpl],
  );
  const flowOptions = projectFlows
    .filter((value): value is Exclude<ProjectFlow, '全部'> => value !== '全部')
    .map(value => ({
      value,
      label: value,
      count: scopeBaseRows.filter(({ project: p }) => projectFlow(p) === value).length,
    }));
  const lineOptions = [...new Set(projects.map(p => p.ln || '未分线'))].map(value => ({
    value,
    label: value,
    count: baseRows.filter(({ project: p }) => (p.ln || '未分线') === value).length,
  }));
  const categoryOptions = categoryChoices
    .map(({ value, label }) => ({
      value, label,
      count: baseRows.filter(row => row.category === value).length,
    }));
  const stateOptions = states.map(opt => ({
    ...opt,
    count: baseRows.filter(({ project: p, risk, category }) =>
      opt.value === 'done'
        ? Boolean(p.fin) || category === '已结项'
        : opt.value === 'open'
          ? !p.fin && category !== '已结项'
          : risk === opt.value,
    ).length,
  }));
  const scopeOptions = [
    { value: 'test', label: '含测试项目', count: all.filter(({ project: p }) => Boolean(p.tst)).length },
  ];
  const levelOptions = [
    { value: 'ALL', label: '全部', count: baseRows.length },
    ...['公司级', '部门级'].map(value => ({
      value, label: value, count: baseRows.filter(({ project }) => resolveProjectGradeLabel(project) === value).length,
    })),
  ];
  const term = query.trim().toLowerCase();
  const filtered = useMemo(
    () => baseRows.filter(({ project: p, risk, owner, category }) =>
      (!lines.length || lines.includes(p.ln || '未分线')) && (rmLevel === 'ALL' || resolveProjectGradeLabel(p) === rmLevel)
      && (!categories.length || categories.includes(category))
      && (!status.length || status.includes(p.fin || category === '已结项' ? 'done' : 'open') || status.includes(risk))
      && [p.id, p.n, p.ln, owner, category].some(v => v?.toLowerCase().includes(term))),
    [baseRows, lines, rmLevel, categories, status, term],
  );
  const visible = useMemo(
    () => filtered.filter(row => !selectedStage || row.stageKey === selectedStage.key),
    [filtered, selectedStage],
  );
  const sortedVisible = useMemo(
    () => sort ? [...visible].sort((a, b) => compareProjectRows(a, b, sort, stageOrder)) : visible,
    [visible, sort, stageOrder],
  );
  const stageOptions = stages.map(s => ({
    value: s.label,
    label: s.label,
    count: filtered.filter(row => row.stageKey === s.key).length,
  }));
  const filterKey = JSON.stringify({ flow, query, lines, categories, status, stage, sort, rmLevel, ovShowTest, ovTpl });
  const { rows, pagination } = useListPage(
    sortedVisible,
    '项目清单分页',
    filterKey,
    pageSize ?? 20,
    {
      page: currentFilters.page,
      onChange: page => patchFilters({ page, selected: new Set() }),
    },
    totalCount,
  );

  const collectionViews = useMemo<CollectionViewPreset<ProjectRow>[]>(() => {
    const presets: CollectionViewPreset<ProjectRow>[] = [
      { id: 'all', label: '全部项目', count: baseRows.length },
      {
        id: 'company',
        label: '公司级重点',
        count: baseRows.filter(({ project: p }) => resolveProjectGradeLabel(p) === '公司级').length,
        state: { filters: { level: ['公司级'] } },
      },
      {
        id: 'risk',
        label: '延期与风险',
        count: baseRows.filter(({ risk }) => risk === '延期阻塞' || risk === '待核验').length,
        state: { filters: { status: ['延期阻塞', '待核验'] } },
      },
      {
        id: 'done',
        label: '已完结',
        count: baseRows.filter(({ project: p, category }) => Boolean(p.fin) || category === '已结项').length,
        state: { filters: { status: ['done'] } },
      },
    ];
    return presets;
  }, [baseRows]);

  const collectionFilters = useMemo<CollectionFilterDef<ProjectRow>[]>(() => [
    { key: 'flow', label: '项目类型', pinned: true, options: flowOptions },
    { key: 'lines', label: '产研线', pinned: true, options: lineOptions },
    { key: 'level', label: '项目等级', pinned: true, options: levelOptions },
    { key: 'categories', label: '项目状态', pinned: true, options: categoryOptions },
    { key: 'stage', label: '阶段', pinned: true, options: stageOptions },
    { key: 'status', label: '进展/风险', pinned: true, options: stateOptions },
    { key: 'scope', label: '包含范围', pinned: false, options: scopeOptions },
  ], [flowOptions, lineOptions, categoryOptions, stageOptions, stateOptions, levelOptions, scopeOptions]);

  const sortOptions = useMemo<CollectionSortOption<ProjectRow>[]>(() => [
    { key: 'project', label: '项目' },
    { key: 'productLine', label: '产品线' },
    { key: 'category', label: '项目状态' },
    { key: 'stage', label: '阶段' },
    { key: 'owner', label: '负责人' },
    { key: 'planCompletionRate', label: '计划完成率' },
    { key: 'date', label: '计划发布与延期' },
  ], []);

  const collectionFilterValues: CollectionFilterValues = {
    ...(flow !== '全部' ? { flow: [flow] } : {}),
    ...(lines.length ? { lines } : {}),
    ...(categories.length ? { categories } : {}),
    ...(stage ? { stage: [stage] } : {}),
    ...(status.length ? { status } : {}),
    ...(rmLevel !== 'ALL' ? { level: [rmLevel] } : {}),
    ...(ovShowTest ? { scope: ['test'] } : {}),
  };

  const handleCollectionFiltersChange = (next: CollectionFilterValues) => {
    const nextFlowList = next.flow ?? [];
    const nextFlowRaw = nextFlowList.length <= 1
      ? (nextFlowList[0] ?? '全部')
      : (nextFlowList.find(item => item !== flow) ?? nextFlowList[nextFlowList.length - 1] ?? '全部');
    const nextFlow = (projectFlows.includes(nextFlowRaw as ProjectFlow) ? nextFlowRaw : '全部') as ProjectFlow;
    const nextLines = [...(next.lines ?? [])];
    const nextCategories = [...(next.categories ?? [])];
    const nextStageList = next.stage ?? [];
    const nextStage = nextStageList.length <= 1
      ? (nextStageList[0] ?? '')
      : (nextStageList.find(item => item !== stage) ?? nextStageList[nextStageList.length - 1] ?? '');
    const nextStatus = [...(next.status ?? [])];
    const nextOvShowTest = (next.scope ?? []).includes('test');
    const level = next.level?.find(value => value !== rmLevel) ?? next.level?.[0];
    const nextLevel = level === '公司级' || level === '部门级' ? level : 'ALL';
    const nextStageForFlow = nextFlow !== flow
      ? (nextStage === stage
          ? (flowStages(nextFlow).find(s => s.key === selectedStage?.key)?.label ?? '')
          : nextStage)
      : nextStage;

    patchFilters({
      flow: nextFlow,
      ...(nextFlow !== flow ? { page: undefined } : {}),
      lines: nextLines,
      categories: nextCategories,
      stage: nextStageForFlow,
      status: nextStatus,
      selected: new Set(),
    });
    if (nextFlow !== flow && nextFlow !== '产品开发' && ovTpl === 'PDP') onChangeOvTpl('ALL');
    if (nextOvShowTest !== ovShowTest) onChangeOvShowTest(nextOvShowTest);
    if (nextLevel !== rmLevel) onChangeRmLevel(nextLevel);
  };

  const orderedColumns = ledger.order(columns);
  const visibleColumnKeys = useMemo(
    () => allColumns.filter(c => c.locked || ledger.visibility[c.key] !== false).map(c => c.key),
    [allColumns, ledger.visibility],
  );
  const handleVisibleColumnsChange = (keys: readonly string[]) => {
    const keySet = new Set(keys);
    const nextVisibility: Record<string, boolean> = {};
    for (const col of allColumns) {
      nextVisibility[col.key] = Boolean(col.locked) || keySet.has(col.key);
    }
    ledger.change(nextVisibility);
  };
  const displayTotal = totalCount ?? sortedVisible.length;

  return {
    all,
    stages,
    query,
    setQuery,
    sort,
    setSort,
    currentFilters,
    patchFilters,
    safeOpen,
    hasError, editError,
    hasDetailDrawer,
    activeId,
    setActiveId,
    activeViewId,
    setActiveViewId,
    sortedVisible,
    rows,
    pagination,
    filterKey,
    collectionViews,
    collectionFilters,
    collectionFilterValues,
    handleCollectionFiltersChange,
    sortOptions,
    allColumns,
    orderedColumns,
    visibleColumnKeys,
    handleVisibleColumnsChange,
    displayTotal,
    dateStage,
    setDateStage,
    auditProject,
    setAuditProject,
  };
}

export function ProjectsView(props: ProjectsViewProps) {
  const {
    projTab, onChangeProjTab, onOpenCreateProject,
    loading = false, loadingMessage, error, onRetry,
    renderProjectDetail, getProjectDetailProps,
  } = props;
  const { capabilities } = useWorkbenchCapabilities();
  const canDeleteProject = props.canDeleteProject ?? capabilities.canDeleteProject;
  const [recycleBinOpen, setRecycleBinOpen] = useState(false);
  const [recycleBinCount, setRecycleBinCount] = useState<number | null>(null);
  const [pendingDeleteProject, setPendingDeleteProject] = useState<DeleteProjectTarget | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [bulkNotice, setBulkNotice] = useState('');
  const displayMode: 'list' | 'board' = projTab === 'board' ? 'board' : 'list';
  const isList = displayMode === 'list';

  const handleRequestDeleteProject = React.useCallback((project: RdProject) => {
    setPendingDeleteProject({
      projectId: project.id,
      name: project.n,
      lockVersion: project.lockVersion ?? 1,
      source: project.source,
    });
  }, []);

  const state = useProjectsCollection(props, isList, {
    canDeleteProject,
    onRequestDeleteProject: handleRequestDeleteProject,
  });

  const refreshRecycleBinCount = React.useCallback(async () => {
    if (!canDeleteProject) return;
    try {
      const res = await fetchIpdProjectRecycleBin({ page: 1, pageSize: 1 });
      if (typeof res?.total === 'number') {
        setRecycleBinCount(prev => (prev === null && res.total === 0 ? prev : res.total));
      }
    } catch {
      // Non-blocking badge count fetch.
    }
  }, [canDeleteProject]);

  useEffect(() => {
    if (!canDeleteProject) {
      setRecycleBinOpen(false);
      setRecycleBinCount(null);
      return;
    }
    void refreshRecycleBinCount();
  }, [canDeleteProject, refreshRecycleBinCount]);

  const handleProjectsMutated = React.useCallback(async () => {
    await props.onWeeklySaved?.();
    await refreshRecycleBinCount();
  }, [props.onWeeklySaved, refreshRecycleBinCount]);

  const handleActiveIdChange = (nextId: string | null) => {
    if (state.hasDetailDrawer) state.setActiveId(nextId);
    if (nextId) {
      const matched = state.sortedVisible.find(row => row.project.id === nextId)
        ?? state.all.find(row => row.project.id === nextId);
      if (matched) state.safeOpen(matched.project);
    }
  };

  const selectedSet = state.currentFilters.selected;
  const selectedIds = useMemo(
    () => (selectedSet ? Array.from(selectedSet) : []),
    [selectedSet],
  );
  const chosenRows = useMemo(
    () => (selectedSet?.size ? state.sortedVisible.filter(row => selectedSet.has(row.project.id)) : []),
    [state.sortedVisible, selectedSet],
  );
  const handleSelectedIdsChange = React.useCallback((ids: readonly string[]) => {
    setBulkNotice('');
    state.patchFilters({ selected: new Set(ids) });
  }, [state.patchFilters]);

  const prevListItemsRef = useRef<ProjectRow[]>([]);
  const rawListItems = isList ? state.rows : state.sortedVisible;
  const listItems = useMemo(() => {
    const prev = prevListItemsRef.current;
    if (prev.length === rawListItems.length && prev.every((row, index) => row === rawListItems[index])) {
      return prev;
    }
    prevListItemsRef.current = rawListItems;
    return rawListItems;
  }, [rawListItems]);

  return (
    <>
      <StandaloneHeading
        title="项目清单"
        actions={(canDeleteProject || onOpenCreateProject) ? (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {canDeleteProject && (
              <Button
                type="button"
                variant="outline"
                data-open-recycle-bin="true"
                onClick={() => setRecycleBinOpen(true)}
              >
                <Trash2 size={14} aria-hidden="true" />
                回收站{recycleBinCount != null && recycleBinCount > 0 ? ` (${recycleBinCount})` : ''}
              </Button>
            )}
            {onOpenCreateProject && (
              <Button className="cs-btn--primary" data-ipd-create-project="true" onClick={onOpenCreateProject}>
                + 新建项目
              </Button>
            )}
          </div>
        ) : undefined}
      />
      {state.editError && <div role="alert" className="cs-alert cs-alert--danger">{state.editError}</div>}
      <CollectionView<ProjectRow>
        label="项目"
        manual
        tableEngine="grid"
        density="compact"
        gridHeight="max(480px, calc(100vh - 280px))"
        exportable
        items={listItems}
        totalCount={isList ? state.displayTotal : state.sortedVisible.length}
        getItemId={row => row.project.id}
        views={state.collectionViews}
        defaultViewId={state.activeViewId}
        onViewChange={view => state.setActiveViewId(view.id)}
        modes={['list', 'board']}
        displayMode={displayMode}
        onDisplayModeChange={next => {
          if (next === 'list' || next === 'board') onChangeProjTab(next);
        }}
        searchPlaceholder="项目名称、编号或负责人"
        search={state.query}
        onSearchChange={state.setQuery}
        filters={state.collectionFilters}
        filterValues={state.collectionFilterValues}
        onFilterValuesChange={state.handleCollectionFiltersChange}
        sortOptions={state.sortOptions}
        sort={state.sort}
        onSortChange={state.setSort}
        columns={isList ? state.allColumns : undefined}
        visibleColumns={isList ? state.visibleColumnKeys : undefined}
        onVisibleColumnsChange={isList ? state.handleVisibleColumnsChange : undefined}
        selectedIds={isList ? selectedIds : undefined}
        onSelectedIdsChange={isList ? handleSelectedIdsChange : undefined}
        bulkActions={isList ? (selectedItems) => {
          const target = chosenRows.length >= selectedItems.length ? chosenRows : selectedItems;
          return (
            <>
              <Button variant="outline" size="sm" onClick={() => {
                setBulkNotice('');
                state.patchFilters({ selected: new Set(state.sortedVisible.map(row => row.project.id)) });
              }}>选中全部筛选结果</Button>
              <Button variant="ghost" size="sm" onClick={async () => {
                const data = target.map(({ project, owner, end, risk }) =>
                  [project.id, project.n, project.ln, owner, end, risk].map(value => String(value ?? '').replace(/[\t\r\n]/g, ' ')).join('\t'));
                try {
                  await navigator.clipboard.writeText(data.join('\n'));
                  setBulkNotice('已复制 ' + target.length + ' 个项目');
                } catch {
                  setBulkNotice('无法复制，请检查剪贴板权限');
                }
              }}>复制项目清单</Button>
              {canDeleteProject && (
                <Button
                  variant="outline"
                  size="sm"
                  data-batch-delete-projects="true"
                  style={{ color: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}
                  onClick={() => {
                    if (!target.length) return;
                    if (target.length > BATCH_DELETE_LIMIT) {
                      setBulkNotice(`单批最多删除 ${BATCH_DELETE_LIMIT} 个项目，当前已选 ${target.length} 个，请分批操作`);
                      return;
                    }
                    setBulkNotice('');
                    setBatchDeleteOpen(true);
                  }}
                >
                  <Trash2 size={14} aria-hidden="true" />
                  移入回收站
                </Button>
              )}
              {bulkNotice && <span role="status">{bulkNotice}</span>}
            </>
          );
        } : undefined}
        actions={isList ? (
          <div
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0, whiteSpace: 'nowrap' }}
            data-stage-date-selector="true"
          >
            <span style={{ fontSize: 12, color: 'var(--muted-foreground)', whiteSpace: 'nowrap', flexShrink: 0 }}>
              阶段日期
            </span>
            <RdSelect
              aria-label="选择阶段日期口径"
              style={{ width: 'auto', flexShrink: 0, whiteSpace: 'nowrap' }}
              value={state.dateStage}
              onValueChange={(next) => state.setDateStage(next as 'current' | StageKey)}
              options={[...PLAN_STAGE_OPTIONS]}
            />
          </div>
        ) : undefined}
        loading={loading}
        loadingMessage={loadingMessage}
        error={error}
        onRetry={onRetry}
        emptyTitle="当前筛选条件下暂无项目"
        activeId={state.hasDetailDrawer ? state.activeId : null}
        onActiveIdChange={isList && !state.hasDetailDrawer ? undefined : handleActiveIdChange}
        renderDetail={renderProjectDetail
          ? ((row, helpers) => <React.Fragment key={row.project.id}>{renderProjectDetail(row, helpers)}</React.Fragment>)
          : undefined}
        getDetailProps={getProjectDetailProps}
        board={{
          'aria-label': '阶段看板',
          columns: state.stages.map(s => ({ id: s.key, title: s.label })),
          getColumnId: row => row.stageKey,
        }}
        getCardProps={row => ({
          title: row.project.n,
          subtitle: `${row.project.ln || '未分线'} · ${row.project.rt}%`,
          owner: `负责人 ${row.owner}`,
          status: row.delay > 0 ? { label: `延期 ${row.delay} 天`, tone: 'danger' } : undefined,
          fields: [
            { label: '计划发布', value: row.end || '待排期' },
          ],
        })}
        footer={isList && !state.hasError && !(loading && !state.rows.length) ? (
          <div className="sw-table-toolbar-footer" data-ledger-footer="true"
            style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>共 {state.displayTotal} 个项目</span>
            {state.pagination}
          </div>
        ) : undefined}
      />
      {canDeleteProject && (
        <DeleteProjectConfirmDialog
          target={pendingDeleteProject}
          onClose={() => setPendingDeleteProject(null)}
          onDeleted={async deleted => {
            if (selectedSet?.has(deleted.projectId)) {
              const next = new Set(selectedSet);
              next.delete(deleted.projectId);
              state.patchFilters({ selected: next });
            }
            setBulkNotice(`已移入回收站：${deleted.name}`);
            await handleProjectsMutated();
          }}
        />
      )}
      {canDeleteProject && (
        <BatchDeleteProjectsDialog
          open={batchDeleteOpen}
          projects={chosenRows.map(row => row.project)}
          onOpenChange={setBatchDeleteOpen}
          onCompleted={async res => {
            if (res.deleted.length > 0) {
              const deletedIds = new Set(res.deleted.map(item => item.id));
              const next = new Set([...(selectedSet ?? [])].filter(id => !deletedIds.has(id)));
              state.patchFilters({ selected: next });
              await handleProjectsMutated();
            }
            const summary = `已移入回收站 ${res.deleted.length} 项${res.failed.length > 0 ? `；被阻断 ${res.failed.length} 项` : ''}`;
            setBulkNotice(summary);
          }}
        />
      )}
      {canDeleteProject && (
        <ProjectRecycleBinDrawer
          open={recycleBinOpen}
          onClose={() => setRecycleBinOpen(false)}
          onTotalChange={setRecycleBinCount}
          onRestored={async () => {
            await props.onWeeklySaved?.();
          }}
        />
      )}
      {state.auditProject ? (
        <React.Suspense fallback={null}>
          <LazyPlanCompletionAuditDrawer
            open
            project={state.auditProject}
            onClose={() => state.setAuditProject(null)}
          />
        </React.Suspense>
      ) : null}
    </>
  );
}

export function ProjectsWeeklyView(props: ProjectsWeeklyViewProps) {
  const {
    canWrite, onWeeklySaved,
    loading = false, loadingMessage, error, onRetry,
    renderProjectDetail, getProjectDetailProps,
  } = props;
  const state = useProjectsCollection(props, false);
  const weekly = useWeeklyBoardController({
    rows: state.sortedVisible,
    filterKey: state.filterKey,
    open: state.safeOpen,
    canWrite,
    refresh: onWeeklySaved,
  });

  return (
    <>
      <StandaloneHeading title="项目周会" />
      <div
        data-weekly-table="true"
        data-weekly-row-height={weekly.rowHeight}
        data-weekly-group-by={weekly.groupBy}
      >
        <CollectionView<ProjectRow>
          label="项目"
          manual
          tableEngine="grid"
          density="compact"
          gridHeight="max(480px, calc(100vh - 280px))"
          exportable
          items={weekly.rows}
          totalCount={weekly.totalCount}
          getItemId={row => row.project.id}
          views={state.collectionViews}
          defaultViewId={state.activeViewId}
          onViewChange={view => state.setActiveViewId(view.id)}
          searchPlaceholder="项目名称、编号或负责人"
          search={state.query}
          onSearchChange={state.setQuery}
          filters={state.collectionFilters}
          filterValues={state.collectionFilterValues}
          onFilterValuesChange={state.handleCollectionFiltersChange}
          sortOptions={state.sortOptions}
          sort={state.sort}
          onSortChange={state.setSort}
          columns={weekly.columns}
          visibleColumns={weekly.visibleColumns}
          onVisibleColumnsChange={weekly.onVisibleColumnsChange}
          onColumnResized={weekly.onColumnResized}
          actions={weekly.toolbarActions}
          loading={loading || weekly.loading}
          loadingMessage={weekly.loading ? '正在加载周快照…' : loadingMessage}
          error={weekly.error || error}
          onRetry={onRetry}
          emptyTitle={weekly.emptyTitle}
          activeId={state.hasDetailDrawer ? state.activeId : undefined}
          onActiveIdChange={state.hasDetailDrawer ? state.setActiveId : undefined}
          renderDetail={renderProjectDetail
            ? ((row, helpers) => <React.Fragment key={row.project.id}>{renderProjectDetail(row, helpers)}</React.Fragment>)
            : undefined}
          getDetailProps={getProjectDetailProps}
          renderers={weekly.groupedTable ? { list: () => weekly.groupedTable } : undefined}
          footer={weekly.footer}
        />
      </div>
      {weekly.drawer}
    </>
  );
}

export interface ProjectMeetingsViewProps extends ProjectsWeeklyViewProps {
  defaultMeetingTab?: ProjectMeetingTab;
  onOpenProject?: (projectId: string) => void;
}

export function ProjectMeetingsView({
  defaultMeetingTab = 'standup',
  onOpenProject,
  ...weeklyProps
}: ProjectMeetingsViewProps) {
  return (
    <ProjectMeetingsShell
      defaultTab={defaultMeetingTab}
      projects={weeklyProps.projects}
      onOpenProject={onOpenProject ?? ((projectId) => {
        const found = weeklyProps.projects.find(p => p.id === projectId);
        if (found) weeklyProps.onClickProjectRow(found);
      })}
      renderWeekly={() => <ProjectsWeeklyView {...weeklyProps} />}
    />
  );
}

export { RdDashboardPage, type RdDashboardPageProps } from './RdDashboardPage';
export {
  RdSubmoduleOverviewBoard,
  type RdSubmoduleBoardKind,
  type RdSubmoduleOverviewBoardProps,
} from './RdSubmoduleOverviewBoard';
