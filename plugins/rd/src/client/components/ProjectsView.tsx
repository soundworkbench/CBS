import { useDictionary } from '../admin-config/runtime';
import { WeeklyBoard } from './WeeklyBoard';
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
import {
  Button, StatusPill, Switch, Tabs, TabsContent, TabsList, TabsTrigger, WorkbenchDataCard, WorkbenchDataTableToolbar, WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import type { RdProject, RoadmapItem, WorkflowData } from '../../shared/types';
import { useListPage, type ListPage } from '../ui/useListPage';
import { StandaloneHeading } from './WorkbenchPage';
import { ProjectsListPanel, useProjectColumns, useProjectLedger } from './ProjectsListPanel';
import {
  flowStages, listStages, phase, projectFlow, projectFlows, projectRows,
  type OpenProject, type ProjectFlow, type ProjectRow, type ProjectTab,
} from './projectModel';
import { deferPanel } from '../deferPanel';

const ProjectGantt = deferPanel(() => import('./ProjectGantt').then(m => m.ProjectGantt));
const views = { list: '列表', gantt: '甘特图', board: '看板', weekly: '周会看板' };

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

interface ProjectsViewProps {
  today?: string;
  canWrite?: boolean;
  onWeeklySaved?: () => void;
  roadmap: RoadmapItem[];
  projects: RdProject[];
  workflows?: Record<string, WorkflowData>;
  projTab: ProjectTab;
  rmLevel: 'ALL' | '公司级';
  ovTpl: 'PDP' | 'ALL';
  ovShowTest: boolean;
  listFilters?: ProjectsListFilterState;
  onListFiltersChange?: (next: ProjectsListFilterState) => void;
  onChangeProjTab: (tab: ProjectTab) => void;
  onChangeRmLevel: (level: 'ALL' | '公司级') => void;
  onChangeOvTpl: (tpl: 'PDP' | 'ALL') => void;
  onChangeOvShowTest: (show: boolean) => void;
  onClickProjectRow: OpenProject;
  onOpenCreateProject?: () => void;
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

const PROJECT_CATEGORIES = ['进行中', '维护中', '已结项', '已暂停'] as const;

const states = [
  { value: 'open', label: '在研中' }, { value: 'done', label: '已完结' },
  ...['延期阻塞', '待核验', '正常'].map(value => ({ value, label: value })),
];

const SORTABLE_COLUMN_KEYS = ['project', 'productLine', 'owner', 'date'] as const;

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

export function ProjectsView({
  canWrite, onWeeklySaved, projects, roadmap, workflows, projTab, rmLevel, ovTpl, ovShowTest, listFilters, onListFiltersChange,
  onChangeProjTab, onChangeRmLevel, onChangeOvTpl, onChangeOvShowTest, onClickProjectRow: open, onOpenCreateProject, today,
  loading = false, loadingMessage, error, onRetry, totalCount, pageSize,
  activeProjectId, onActiveProjectIdChange, renderProjectDetail, getProjectDetailProps,
}: ProjectsViewProps) {
  const [localFilters, setLocalFilters] = useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);
  const [localActiveId, setLocalActiveId] = useState<string | null>(null);
  const currentFilters = listFilters ?? localFilters;
  const latestFiltersRef = useRef(currentFilters);
  latestFiltersRef.current = currentFilters;
  const patchFilters = (patch: Partial<ProjectsListFilterState>) => {
    const next = { ...latestFiltersRef.current, ...patch };
    latestFiltersRef.current = next;
    if (onListFiltersChange) onListFiltersChange(next);
    else setLocalFilters(next);
  };
  const hasError = error != null && error !== false && error !== '';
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

  const list = projTab === 'list';
  const flow = list ? currentFilters.flow ?? '全部' : '全部';
  const { query, lines, status } = currentFilters;
  const categories = currentFilters.categories ?? [];
  const sort = currentFilters.sort ?? null;
  const setQuery = (v: string) => patchFilters({ query: v, selected: new Set() });
  const setLines = (v: string[]) => patchFilters({ lines: v, selected: new Set() });
  const setCategories = (v: string[]) => patchFilters({ categories: v, selected: new Set() });
  const setStatus = (v: string[]) => patchFilters({ status: v, selected: new Set() });
  const setStage = (v: string) => patchFilters({ stage: v, selected: new Set() });
  const setSort = (v: CollectionSort | null) => patchFilters({ sort: v, selected: new Set() });
  const extFilterSig = JSON.stringify({ rmLevel, ovTpl, ovShowTest });
  const prevExtFilterSig = useRef(extFilterSig);
  useEffect(() => {
    if (prevExtFilterSig.current !== extFilterSig) {
      prevExtFilterSig.current = extFilterSig;
      if (currentFilters.selected?.size) patchFilters({ selected: new Set() });
    }
  }, [extFilterSig]);
  const { visibility, level = 1, quarter = false, expansion = {} } = currentFilters;
  const locate = useRef<() => void>();
  const all = useMemo(() => projectRows(projects, roadmap, workflows ?? {}), [projects, roadmap, workflows]);
  const stages = list ? flowStages(flow) : listStages(all);
  const stageOrder = useMemo(() => new Map(stages.map((s, index) => [s.key, index])), [stages]);
  const selectedStage = currentFilters.stage
    ? stages.find(s => phase(s.label) === phase(currentFilters.stage)) : undefined;
  const stage = selectedStage?.label ?? '';
  const switchFlow = (next: ProjectFlow) => ({
    flow: next, page: undefined, selected: new Set<string>(),
    stage: flowStages(next).find(s => s.key === selectedStage?.key)?.label ?? '',
  });
  const ledger = useProjectLedger(flow, visibility ?? (currentFilters.savedId ? {} : undefined),
    () => patchFilters({ visibility: undefined, savedId: null }));
  const categoriesConfig = useDictionary('project_category');
  const flowRows = useMemo(() => flow === '全部' ? all : all.filter(row => projectFlow(row.project) === flow), [all, flow]);
  const { columns, toggle } = useProjectColumns(flowRows, safeOpen, ledger.visibility, ledger.change, flow);
  const baseRows = useMemo(
    () => flowRows.filter(({ project: p }) => (ovShowTest || !p.tst) && (ovTpl === 'ALL' || projectFlow(p) === '产品开发')),
    [flowRows, ovShowTest, ovTpl],
  );
  const lineOptions = [...new Set(projects.map(p => p.ln || '未分线'))].map(value => ({
    value,
    label: value,
    count: baseRows.filter(({ project: p }) => (p.ln || '未分线') === value).length,
  }));
  const categoryOptions = categoriesConfig.choices(PROJECT_CATEGORIES.map(value => ({ value, label: value })))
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
    { value: 'PDP', label: '仅产品开发', count: all.filter(({ project: p }) => projectFlow(p) === '产品开发').length },
    { value: 'test', label: '含测试项目', count: all.filter(({ project: p }) => Boolean(p.tst)).length },
  ];
  const levelOptions = [
    { value: '公司级', label: '公司级重点', count: baseRows.filter(({ project: p }) => p.lv === '公司级').length },
  ];
  const resetAll = () => {
    patchFilters({ flow: '全部', savedId: null, query: '', lines: [], categories: [], status: [], stage: '', sort: null, selected: new Set() });
    onChangeRmLevel('ALL');
    onChangeOvShowTest(false);
    onChangeOvTpl('ALL');
  };
  const hasActiveFilters = Boolean(
    flow !== '全部' || query.trim() || lines.length || categories.length || status.length || stage || sort || rmLevel === '公司级' || ovTpl === 'PDP' || ovShowTest,
  );
  const term = query.trim().toLowerCase();
  const filtered = baseRows.filter(({ project: p, risk, owner, category }) =>
    (!lines.length || lines.includes(p.ln || '未分线')) && (rmLevel === 'ALL' || p.lv === rmLevel)
    && (!categories.length || categories.includes(category))
    && (!status.length || status.includes(p.fin || category === '已结项' ? 'done' : 'open') || status.includes(risk))
    && [p.id, p.n, p.ln, owner, category].some(v => v?.toLowerCase().includes(term)));
  const visible = filtered.filter(row => !selectedStage || row.stageKey === selectedStage.key);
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
        count: baseRows.filter(({ project: p }) => p.lv === '公司级').length,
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

  const collectionFilters = useMemo<CollectionFilterDef<ProjectRow>[]>(() => (
    ledger.filters ? [
      { key: 'lines', label: '产研线', pinned: true, options: lineOptions },
      { key: 'categories', label: '项目类别', pinned: true, options: categoryOptions },
      { key: 'stage', label: '阶段', pinned: true, options: stageOptions },
      { key: 'status', label: '状态/风险', pinned: true, options: stateOptions },
      { key: 'scope', label: '范围', pinned: true, options: scopeOptions },
      { key: 'level', label: '项目级别', pinned: false, options: levelOptions },
    ] : []
  ), [ledger.filters, lineOptions, categoryOptions, stageOptions, stateOptions, scopeOptions, levelOptions]);

  const sortOptions = useMemo<CollectionSortOption<ProjectRow>[]>(() => [
    { key: 'project', label: '项目' },
    { key: 'productLine', label: '产品线' },
    { key: 'category', label: '项目类别' },
    { key: 'stage', label: '阶段' },
    { key: 'owner', label: '负责人' },
    { key: 'date', label: '计划发布与延期' },
  ], []);

  const scopeValues = [
    ...(ovTpl === 'PDP' ? ['PDP'] : []),
    ...(ovShowTest ? ['test'] : []),
  ];
  const collectionFilterValues: CollectionFilterValues = {
    ...(lines.length ? { lines } : {}),
    ...(categories.length ? { categories } : {}),
    ...(stage ? { stage: [stage] } : {}),
    ...(status.length ? { status } : {}),
    ...(scopeValues.length ? { scope: scopeValues } : {}),
    ...(rmLevel === '公司级' ? { level: ['公司级'] } : {}),
  };

  const handleCollectionFiltersChange = (next: CollectionFilterValues) => {
    const nextLines = [...(next.lines ?? [])];
    const nextCategories = [...(next.categories ?? [])];
    const nextStageList = next.stage ?? [];
    const nextStage = nextStageList.length <= 1
      ? (nextStageList[0] ?? '')
      : (nextStageList.find(item => item !== stage) ?? nextStageList[nextStageList.length - 1] ?? '');
    const nextStatus = [...(next.status ?? [])];
    const nextScope = next.scope ?? [];
    const nextOvTpl: 'PDP' | 'ALL' = nextScope.includes('PDP') ? 'PDP' : 'ALL';
    const nextOvShowTest = nextScope.includes('test');
    const nextLevel: 'ALL' | '公司级' = next.level?.includes('公司级') ? '公司级' : 'ALL';

    const basePatch: Partial<ProjectsListFilterState> = {
      lines: nextLines,
      categories: nextCategories,
      stage: nextStage,
      status: nextStatus,
      selected: new Set(),
    };
    if (nextOvTpl === 'PDP' && ovTpl !== 'PDP') {
      patchFilters({ ...basePatch, ...switchFlow('产品开发') });
    } else {
      patchFilters(basePatch);
    }
    if (nextOvTpl !== ovTpl) onChangeOvTpl(nextOvTpl);
    if (nextOvShowTest !== ovShowTest) onChangeOvShowTest(nextOvShowTest);
    if (nextLevel !== rmLevel) onChangeRmLevel(nextLevel);
  };

  const orderedColumns = ledger.order(columns);
  const displayTotal = totalCount ?? sortedVisible.length;

  return <>
    <StandaloneHeading title="项目清单" actions={onOpenCreateProject &&
      <Button className="cs-btn--primary" data-ipd-create-project="true" onClick={onOpenCreateProject}>+ 新建项目</Button>} />
    <Tabs className="rd-project-tabs" value={projTab} onValueChange={value => onChangeProjTab(value as ProjectTab)}>
      <TabsList aria-label="项目视图" data-variant="pill">
        {Object.entries(views).map(([value, label]) =>
          <TabsTrigger key={value} value={value} data-ptab={value}>{label}</TabsTrigger>)}
      </TabsList>
      {list && <div className="sw-tabs rd-project-flows" data-variant="pill" role="group" aria-label="项目流程">
        {projectFlows.map(value => <button key={value} type="button" aria-pressed={flow === value}
          onClick={() => {
            if (value !== '产品开发' && ovTpl === 'PDP') onChangeOvTpl('ALL');
            patchFilters(switchFlow(value));
          }}>{value}</button>)}
      </div>}
      <WorkbenchDataCard
        className="border-border"
        toolbar={list ? undefined : (
          <WorkbenchDataTableToolbar search={{ 'aria-label': '搜索项目', placeholder: '项目名称、编号或负责人',
            value: query, onChange: e => setQuery(e.target.value) }}
            filters={<>
              <WorkbenchFacetedFilter title="产研线" options={lineOptions} value={lines} onChange={setLines} />
              <WorkbenchFacetedFilter title="项目类别" options={categoryOptions} value={categories} onChange={setCategories} />
              <WorkbenchFacetedFilter title="阶段" options={stageOptions} value={stage ? [stage] : []}
                onChange={next => setStage(next[next.length - 1] ?? '')} />
              <WorkbenchFacetedFilter title="状态/风险" options={stateOptions} value={status} onChange={setStatus} />
              <WorkbenchFacetedFilter title="范围" options={scopeOptions}
                value={scopeValues}
                onChange={next => {
                  patchFilters({ selected: new Set() });
                  onChangeOvTpl(next.includes('PDP') ? 'PDP' : 'ALL');
                  onChangeOvShowTest(next.includes('test'));
                }} />
              <label className="cs-switch-wrap"><Switch checked={rmLevel === '公司级'}
                onCheckedChange={checked => {
                  patchFilters({ selected: new Set() });
                  onChangeRmLevel(checked ? '公司级' : 'ALL');
                }} />仅看公司级重点</label>
            </>}
            hasActiveFilters={hasActiveFilters}
            onReset={resetAll}
            actions={projTab === 'gantt' && <>
              <div role="group" aria-label="展开层级">{['L1 项目', 'L2 阶段', 'L3 明细'].map((label, i) =>
                <Button variant="ghost" key={label} size="sm" aria-pressed={level === i+1 && !Object.keys(expansion).length}
                  onClick={() => patchFilters({ level: i + 1, expansion: {} })}>{label}</Button>)}</div>
              <div role="group" aria-label="时间轴缩放">{['月', '季'].map((label, i) =>
                <Button variant="ghost" key={label} size="sm" aria-pressed={quarter === !!i}
                  onClick={() => patchFilters({ quarter: !!i })}>{label}</Button>)}</div>
              <Button size="sm" variant="outline" onClick={() => locate.current?.()}>今天</Button>
            </>} />
        )}
      >
        <TabsContent value="list">
          <CollectionView<ProjectRow>
            label="项目"
            manual
            items={rows}
            totalCount={displayTotal}
            getItemId={row => row.project.id}
            views={collectionViews}
            searchPlaceholder="项目名称、编号或负责人"
            search={query}
            onSearchChange={setQuery}
            filters={collectionFilters}
            filterValues={collectionFilterValues}
            onFilterValuesChange={handleCollectionFiltersChange}
            sortOptions={sortOptions}
            sort={sort}
            onSortChange={setSort}
            loading={loading}
            loadingMessage={loadingMessage}
            error={error}
            onRetry={onRetry}
            emptyTitle="当前筛选条件下暂无项目"
            activeId={hasDetailDrawer ? activeId : undefined}
            onActiveIdChange={hasDetailDrawer ? setActiveId : undefined}
            renderDetail={renderProjectDetail
              ? ((row, helpers) => <React.Fragment key={row.project.id}>{renderProjectDetail(row, helpers)}</React.Fragment>)
              : undefined}
            getDetailProps={getProjectDetailProps}
            actions={<>
              <label className="cs-switch-wrap"><Switch checked={rmLevel === '公司级'}
                onCheckedChange={checked => {
                  patchFilters({ selected: new Set() });
                  onChangeRmLevel(checked ? '公司级' : 'ALL');
                }} />仅看公司级重点</label>
              {toggle}
              {ledger.controls}
            </>}
            renderers={{
              list: pageRows => (
                <ProjectsListPanel
                  rows={[...pageRows]}
                  filtered={sortedVisible}
                  columns={orderedColumns}
                  selected={currentFilters.selected ?? new Set()}
                  setSelected={selected => patchFilters({ selected })}
                  sort={sort}
                  sortKeys={SORTABLE_COLUMN_KEYS}
                  onSortChange={setSort}
                />
              ),
            }}
            footer={!hasError && !(loading && !rows.length) ? (
              <div className="sw-table-toolbar-footer" data-ledger-footer="true"
                style={{ padding: '10px 14px', borderTop: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 12.5, color: 'var(--muted-foreground)' }}>共 {displayTotal} 个项目</span>
                {pagination}
              </div>
            ) : undefined}
          />
        </TabsContent>
        <TabsContent value="gantt">
          <ProjectGantt rows={sortedVisible} today={today} level={level} quarter={quarter} open={safeOpen}
            expansion={expansion} setExpansion={next => patchFilters({ expansion: next })} locate={locate} />
        </TabsContent>
        <TabsContent value="weekly">
          {projTab === 'weekly' && <WeeklyBoard rows={sortedVisible} filterKey={filterKey} open={safeOpen}
            canWrite={canWrite} refresh={onWeeklySaved} />}
        </TabsContent>
        <TabsContent value="board">
          <div className="rm-board" role="region" aria-label="阶段看板" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(11rem, 1fr))` }}>
            {stages.map(s => {
              const cards = sortedVisible.filter(row => row.stageKey === s.key);
              return <section key={s.key} aria-label={s.label}><h3>{s.label} · {cards.length}</h3>
                {cards.map(({ project: p, owner, delay, end }) => <Button variant="outline" key={p.id}
                  className="rm-card bg-card" onClick={() => safeOpen(p)}>
                  <strong>{p.n}</strong><span>{p.ln} · {p.rt}%</span><span>负责人 {owner}</span>
                  <span>{end || '待排期'}</span>{delay > 0 && <StatusPill tone="danger">延期 {delay} 天</StatusPill>}
                </Button>)}
              </section>;
            })}
          </div>
        </TabsContent>
      </WorkbenchDataCard>
    </Tabs>
  </>;
}
