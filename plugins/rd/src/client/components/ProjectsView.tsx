import React, { useMemo, useRef, useState } from 'react';
import {
  Button, Switch, Tabs, TabsContent, TabsList, TabsTrigger, WorkbenchDataTableToolbar, WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import type { RdProject, RoadmapItem, WorkflowData } from '../../shared/types';
import type { SavedViewFilters, SavedViewRecord } from '../../shared/power-ux';
import { SavedViewsBar } from '../power-ux/SavedViewsBar';
import { useListPage, type ListPage } from '../ui/useListPage';
import { StandaloneHeading } from './WorkbenchPage';
import { ProjectsListPanel, useProjectColumns } from './ProjectsListPanel';
import { projectRows, stages, type OpenProject, type ProjectTab } from './projectModel';
import { deferPanel } from '../deferPanel';

const ProjectGantt = deferPanel(() => import('./ProjectGantt').then(m => m.ProjectGantt));
const views = { list: '列表', gantt: '甘特图', board: '看板' };

export interface ProjectsListFilterState {
  query: string;
  lines: string[];
  status: string[];
  stage: string;
  savedId: number | null;
  visibility?: Record<string, boolean>;
  level?: number;
  quarter?: boolean;
  expansion?: Record<string, boolean>;
  page?: ListPage;
  selected?: Set<string>;
}

export const DEFAULT_PROJECTS_LIST_FILTERS: ProjectsListFilterState = {
  query: '',
  lines: [],
  status: [],
  stage: '',
  savedId: null,
};

interface ProjectsViewProps {
  today?: string;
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
}

function choices(value: unknown) {
  return (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && v !== 'ALL');
}

const states = [
  { value: 'open', label: '在研中' }, { value: 'done', label: '已完结' },
  ...['延期阻塞', '待核验', '正常'].map(value => ({ value, label: value })),
];

export function ProjectsView({
  projects, roadmap, workflows, projTab, rmLevel, ovTpl, ovShowTest, listFilters, onListFiltersChange,
  onChangeProjTab, onChangeRmLevel, onChangeOvTpl, onChangeOvShowTest, onClickProjectRow: open, onOpenCreateProject, today,
}: ProjectsViewProps) {
  const [localFilters, setLocalFilters] = useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);
  const currentFilters = listFilters ?? localFilters;
  const patchFilters = (patch: Partial<ProjectsListFilterState>) => {
    const next = { ...currentFilters, ...patch };
    if (onListFiltersChange) onListFiltersChange(next);
    else setLocalFilters(next);
  };
  const { query, lines, status, stage, savedId } = currentFilters;
  const setQuery = (v: string) => patchFilters({ query: v });
  const setLines = (v: string[]) => patchFilters({ lines: v });
  const setStatus = (v: string[]) => patchFilters({ status: v });
  const setStage = (v: string) => patchFilters({ stage: v });
  const { visibility = {}, level = 1, quarter = false, expansion = {} } = currentFilters;
  const locate = useRef<() => void>();
  const all = useMemo(() => projectRows(projects, roadmap, workflows ?? {}), [projects, roadmap, workflows]);
  const { columns, toggle } = useProjectColumns(all, open, visibility, next => patchFilters({ visibility: next }));
  const lineOptions = [...new Set(projects.map(p => p.ln || '未分线'))].map(value => ({ value, label: value }));
  const filters: SavedViewFilters = { q: query, lineName: lines, status, stage, isKeyProject: rmLevel === '公司级',
    isTest: ovShowTest, templateName: ovTpl };
  function apply(view: SavedViewRecord | null) {
    const f = view?.filters ?? {};
    patchFilters({
      savedId: view?.id ?? null,
      query: typeof f.q === 'string' ? f.q : '',
      lines: choices(f.lineName),
      status: choices(f.status),
      stage: typeof f.stage === 'string' ? f.stage : '',
    });
    onChangeRmLevel(f.isKeyProject ? '公司级' : 'ALL');
    onChangeOvShowTest(f.isTest === true);
    onChangeOvTpl(f.templateName === 'PDP' ? 'PDP' : 'ALL');
  }
  const term = query.trim().toLowerCase();
  const filtered = all.filter(({ project: p, risk, owner }) =>
    (ovShowTest || !p.tst) && (ovTpl === 'ALL' || /产品开发|PDP/i.test(p.tpl))
    && (!lines.length || lines.includes(p.ln || '未分线')) && (rmLevel === 'ALL' || p.lv === rmLevel)
    && (!status.length || status.includes(p.fin ? 'done' : 'open') || status.includes(risk))
    && [p.id, p.n, p.ln, owner].some(v => v?.toLowerCase().includes(term)));
  const visible = filtered.filter(row => !stage || row.stage === stage);
  const { rows, pagination } = useListPage(visible, '项目清单分页', JSON.stringify(filters), 20, {
    page: currentFilters.page, onChange: page => patchFilters({ page }),
  });
  const list = projTab === 'list';
  return <>
    <StandaloneHeading title="研发项目" actions={onOpenCreateProject &&
      <Button className="cs-btn--primary" data-ipd-create-project="true" onClick={onOpenCreateProject}>+ 新建项目</Button>} />
    <Tabs className="rd-project-tabs" value={projTab} onValueChange={value => onChangeProjTab(value as ProjectTab)}>
      <TabsList aria-label="研发项目视图" data-variant="pill">
        {Object.entries(views).map(([value, label]) =>
          <TabsTrigger key={value} value={value} data-ptab={value}>{label}</TabsTrigger>)}
      </TabsList>
      <section className="cs-sheet-panel border-border">
        <WorkbenchDataTableToolbar search={{ 'aria-label': '搜索研发项目', placeholder: '项目名称、编号或负责人',
          value: query, onChange: e => setQuery(e.target.value) }}
          filters={<>
            <WorkbenchFacetedFilter title="产研线" options={lineOptions} value={lines} onChange={setLines} />
            <WorkbenchFacetedFilter title="状态/风险" options={states} value={status} onChange={setStatus} />
            <WorkbenchFacetedFilter title="范围" options={[{value:'PDP',label:'仅产品开发'}, {value:'test',label:'含测试项目'}]}
              value={[...(ovTpl === 'PDP' ? ['PDP'] : []), ...(ovShowTest ? ['test'] : [])]}
              onChange={next => { onChangeOvTpl(next.includes('PDP') ? 'PDP' : 'ALL'); onChangeOvShowTest(next.includes('test')); }} />
            <label className="cs-switch-wrap"><Switch checked={rmLevel === '公司级'}
              onCheckedChange={checked => onChangeRmLevel(checked ? '公司级' : 'ALL')} />仅看公司级重点</label>
            {!list && stage && <Button size="sm" variant="outline" onClick={() => setStage('')}>{stage} ×</Button>}
            <Button variant="ghost" size="sm" onClick={() => apply(null)}>重置</Button>
          </>}
          actions={list ? <>
            <SavedViewsBar scope="projects" currentFilters={filters} activeViewId={savedId} onApplyView={apply} />
            {toggle}
          </> : projTab === 'gantt' && <>
            <div role="group" aria-label="展开层级">{['L1 项目', 'L2 阶段', 'L3 明细'].map((label, i) =>
              <Button variant="ghost" key={label} size="sm" aria-pressed={level === i+1 && !Object.keys(expansion).length}
                onClick={() => patchFilters({ level: i + 1, expansion: {} })}>{label}</Button>)}</div>
            <div role="group" aria-label="时间轴缩放">{['月', '季'].map((label, i) =>
              <Button variant="ghost" key={label} size="sm" aria-pressed={quarter === !!i}
                onClick={() => patchFilters({ quarter: !!i })}>{label}</Button>)}</div>
            <Button size="sm" variant="outline" onClick={() => locate.current?.()}>今天</Button>
          </>} summary={`共 ${visible.length} 个项目`} pagination={list && pagination} />
        <TabsContent value="list">
          <div className="rd-flow-stages" role="group" aria-label="IPD 阶段分布">
            {stages.map(s => <Button size="sm" variant="ghost" key={s} data-stage={s}
              aria-pressed={stage === s} onClick={() => setStage(s === stage ? '' : s)}>
              {s} <strong>{filtered.filter(row => row.stage === s).length}</strong>
            </Button>)}
          </div>
          <ProjectsListPanel rows={rows} filtered={visible} columns={columns}
            selected={currentFilters.selected ?? new Set()} setSelected={selected => patchFilters({ selected })} />
        </TabsContent>
        <TabsContent value="gantt">
          <ProjectGantt rows={visible} today={today} level={level} quarter={quarter} open={open}
            expansion={expansion} setExpansion={next => patchFilters({ expansion: next })} locate={locate} />
        </TabsContent>
        <TabsContent value="board">
          <div className="rm-board" role="region" aria-label="阶段看板">
            {stages.map(s => {
              const cards = visible.filter(row => row.stage === s);
              return <section key={s} aria-label={s}><h3>{s} · {cards.length}</h3>
                {cards.map(({project:p, owner, delay, end}) => <Button variant="outline" key={p.id}
                  className="rm-card bg-card" onClick={() => open(p)}>
                  <strong>{p.n}</strong><span>{p.ln} · {p.rt}%</span><span>负责人 {owner}</span>
                  <span>{end || '待排期'}</span>{delay > 0 && <span className="rd-ai-alert">延期 {delay} 天</span>}
                </Button>)}
              </section>;
            })}
          </div>
        </TabsContent>
      </section>
    </Tabs>
  </>;
}
