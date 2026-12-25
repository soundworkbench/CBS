// @vitest-environment jsdom
import React from 'react';
import { resolveCascadedProperty } from './roadmap-cascade';
import type { ProjectTab } from '../src/client/components/projectModel';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPED_WORKBENCH_CSS } from '../src/client/styles/base.theme';
import { SCOPED_PLUGIN_OVERRIDES_CSS } from '../src/client/styles/overrides.theme';
import { SOFTWARE_FLOW_TEMPLATE_KEY, summarizeStages } from '../src/shared/projectStages';
import { DEFAULT_PROJECTS_LIST_FILTERS, ProjectsView } from '../src/client/components/ProjectsView';
import { createRoadmapTimeline, LINES, placeRoadmapCards } from '../src/client/lib/ipd';
import type { RdProject, RoadmapItem, WorkflowNode } from '../src/shared/types';

import { readInitialRoute, legacyRdTarget } from '../src/client/components/useWorkbenchRouter';
import { ProjectSheet } from '../src/client/components/FlowDomainContainer';

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({ data: { items: [] } }));
});

const project: RdProject = {
  id: 'QA-PROJECT-1', n: '发布核验项目', tpl: '产品开发流程',
  st: '开发', fin: 0, ln: LINES[0]!, lv: '公司级', rt: 15,
  up: '2031-02-10', tst: 0, hasWf: 0, ws: null, rel: '2031-03-01', od: 0, source: 'native',
};
const card: RoadmapItem = {
  id: project.id, n: project.n, sn: project.n, ln: project.ln, lv: project.lv, st: project.st,
  rel: project.rel, rt: 15, doing: [], pvt: null, dvt: null, dlv: null, od: 0, left: 15, hasWf: 0,
};

function viewProps() {
  return {
    roadmap: [card],
    projects: [project],
    projTab: 'list' as ProjectTab,
    rmLevel: 'ALL' as 'ALL' | '公司级',
    ovLine: 'ALL',
    ovTpl: 'PDP' as const,
    ovStatus: 'open' as const,
    ovShowTest: false,
    isMobileCompact: false,
    selectedRmId: null,
    onChangeProjTab: vi.fn(),
    onChangeRmLevel: vi.fn(),
    onSelectRoadmapItem: vi.fn(),
    onChangeOvTpl: vi.fn(),
    onChangeOvStatus: vi.fn(),
    onChangeOvLine: vi.fn(),
    onChangeOvShowTest: vi.fn(),
    onClickProjectRow: vi.fn(),
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function gridHeaders(container: HTMLElement) {
  return Array.from(container.querySelectorAll('[role="columnheader"]'))
    .filter(el => el.getAttribute('col-id') !== 'ag-Grid-SelectionColumn')
    .map(el => el.textContent?.trim() ?? '');
}

function visibleProjectIds(container: HTMLElement) {
  return Array.from(container.querySelectorAll('[data-open-proj]'))
    .sort((a, b) =>
      Number(a.closest('[role="row"]')?.getAttribute('row-index') ?? 0)
      - Number(b.closest('[role="row"]')?.getAttribute('row-index') ?? 0))
    .map(el => el.getAttribute('data-open-proj'));
}

async function selectGridRow(container: HTMLElement, rowId: string) {
  const cb = await waitFor(() => {
    const el = container.querySelector<HTMLInputElement>(
      `[role="row"][row-id="${rowId}"] .ag-selection-checkbox input[type="checkbox"], [role="row"][row-id="${rowId}"] input[type="checkbox"]`,
    );
    expect(el).toBeTruthy();
    return el!;
  }, { timeout: 5000 });
  fireEvent.click(cb);
  return cb;
}

describe('project roadmap and list', () => {
  it('shows the resolved date and overdue pill in the default list only for scheduled open projects', async () => {
    const { container } = render(<ProjectsView {...viewProps()} roadmap={[]} projects={[
      { ...project, releaseSource: 'review', od: 4 },
      { ...project, id: 'closed', category: '已结项', od: 9 },
      { ...project, id: 'pending', rel: null, od: 9 },
    ]} />);
    await waitFor(() => {
      expect(container.querySelector('[role="columnheader"][col-id="date"]')).toBeTruthy();
      expect(container.querySelectorAll('[role="gridcell"][col-id="date"]')).toHaveLength(3);
    }, { timeout: 5000 });
    const dates = Array.from(container.querySelectorAll('[role="gridcell"][col-id="date"]'))
      .sort((a, b) =>
        Number(a.closest('[role="row"]')?.getAttribute('row-index') ?? 0)
        - Number(b.closest('[role="row"]')?.getAttribute('row-index') ?? 0));
    expect(dates.map(cell => cell.textContent)).toEqual(['2031-03-01延期 4 天', '2031-03-01', '待排期']);
    expect(dates[0]!.querySelector('[data-tone="danger"]')?.textContent).toBe('延期 4 天');
  });

  it('keeps product lines and adjacent short columns on one line within the table frame', async () => {
    const ln = '示例分组';
    const { container } = render(<div className="cry-rd-root">
      <style>{SCOPED_PLUGIN_OVERRIDES_CSS}</style>
      <ProjectsView {...viewProps()} projects={[{ ...project, ln }]} />
    </div>);
    await waitFor(() => {
      expect(container.querySelector('[data-slot="collection-grid-list"] [role="gridcell"][col-id="productLine"]')).toBeTruthy();
    }, { timeout: 5000 });
    for (const [colId, label] of [
      ['productLine', '产品线'],
      ['category', '项目状态'],
      ['stage', '阶段'],
      ['owner', '负责人'],
      ['date', '计划发布与延期'],
    ] as const) {
      const header = container.querySelector<HTMLElement>(`[role="columnheader"][col-id="${colId}"]`)!;
      const cell = container.querySelector<HTMLElement>(`[role="row"][row-id="${project.id}"] [role="gridcell"][col-id="${colId}"]`)!;
      expect(header.textContent?.trim()).toBe(label);
      expect(cell).toBeTruthy();
      if (colId === 'productLine') {
        expect(cell.textContent).toBe(ln);
        expect(cell.querySelector('.rd-col-nowrap')).toBeTruthy();
        expect(parseInt(header.style.width || '0', 10)).toBeGreaterThanOrEqual(112);
      }
    }
  });

  it('uses standard CollectionView ModeSwitch (list/board) and SavedViewsBar without private pill tabs', () => {
    const props = viewProps();
    const { container } = render(<ProjectsView {...props} />);
    expect(container.querySelector('.rd-project-tabs')).toBeNull();
    expect(container.querySelector('[data-ptab]')).toBeNull();
    expect(container.querySelector('.cs-tab-line-ink, .cs-tab-line, .cs-tabs-line')).toBeNull();
    expect(SCOPED_WORKBENCH_CSS + SCOPED_PLUGIN_OVERRIDES_CSS).not.toMatch(/cs-tabs?-line/);
    const modeGroup = screen.getByRole('radiogroup', { name: '视图切换' });
    const modes = Array.from(modeGroup.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(modes.map(btn => btn.textContent)).toEqual(['列表', '看板']);
    expect(modes[0]!.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-slot="collection-grid-list"]')).toBeTruthy();
    const viewsBar = screen.getByRole('group', { name: '项目视图' });
    expect(Array.from(viewsBar.querySelectorAll('button > span[title]'), el => el.textContent?.trim())).toEqual([
      '全部项目', '公司级重点', '延期与风险', '已完结',
    ]);
    fireEvent.click(modes[1]!);
    expect(props.onChangeProjTab).toHaveBeenCalledExactlyOnceWith('board');
  });

  it('filters only list rows, preserves search, line and status, and resets pagination and selection', async () => {
    const software = Array.from({ length: 21 }, (_, i) => ({
      ...project, id: 'sw-' + i, n: '样例 ' + i, tpl: '旧名称', templateKey: SOFTWARE_FLOW_TEMPLATE_KEY,
    }));
    const projects = [
      ...software,
      { ...project, id: 'code', n: '样例 C', tpl: 'CBB项目流程' },
      { ...project, id: 'custom', n: '样例 D', tpl: '客户定制流程' },
      { ...project, id: 'product', n: '样例 P' },
      { ...project, id: 'wrong-line', n: '样例 F', tpl: 'CBB项目流程', ln: '其他线' },
      { ...project, id: 'closed', n: '样例 G', tpl: 'CBB项目流程', fin: 1 as const },
      { ...project, id: 'different', n: '不匹配', tpl: 'CBB项目流程' },
    ];
    function List({ tab }: { tab: ProjectTab }) {
      const [filters, setFilters] = React.useState<import('../src/client/components/ProjectsView').ProjectsListFilterState>({
        ...DEFAULT_PROJECTS_LIST_FILTERS, query: '样例', status: ['open'], lines: [project.ln],
      });
      return <ProjectsView {...viewProps()} ovTpl="ALL" projects={projects} projTab={tab}
        listFilters={filters} onListFiltersChange={setFilters} />;
    }
    const { container, rerender } = render(<List tab="list" />);
    expect(screen.queryByRole('group', { name: '项目流程' })).toBeNull();
    const ids = () => visibleProjectIds(container);
    await waitFor(() => expect(ids()).toContain('sw-0'), { timeout: 5000 });
    expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('共 24 个项目');
    const selectFlow = (label: string) => {
      fireEvent.click(container.querySelector<HTMLButtonElement>('[data-filter="flow"]')!);
      const opt = screen.getByRole('option', { name: new RegExp(`^${label}`) });
      fireEvent.click(opt);
      fireEvent.keyDown(opt, { key: 'Escape' });
    };
    const clearFlow = () => {
      fireEvent.click(container.querySelector<HTMLButtonElement>('[data-filter="flow"]')!);
      fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
      fireEvent.keyDown(screen.getAllByRole('option')[0]!, { key: 'Escape' });
    };
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    await waitFor(() => expect(ids()).toEqual(['sw-20', 'code', 'custom', 'product']), { timeout: 5000 });
    await selectGridRow(container, 'sw-20');
    await waitFor(() => expect(container.querySelector('[data-slot="batch-action-bar"][data-state="open"]')).toBeTruthy(), { timeout: 5000 });
    selectFlow('软研');
    await waitFor(() => {
      expect(ids()).toContain('sw-0');
      expect(ids()).not.toContain('sw-20');
      expect(ids().every(id => id?.startsWith('sw-'))).toBe(true);
      expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('共 21 个项目');
    }, { timeout: 5000 });
    await waitFor(() => expect(container.querySelector('[data-slot="batch-action-bar"][data-state="open"]')).toBeNull(), { timeout: 5000 });
    for (const [label, id] of [['CBB', 'code'], ['应用开发', 'custom'], ['产品开发', 'product']] as const) {
      selectFlow(label);
      await waitFor(() => expect(ids()).toEqual([id]), { timeout: 5000 });
    }
    clearFlow();
    rerender(<List tab="board" />);
    expect(screen.queryByRole('group', { name: '项目流程' })).toBeNull();
    expect(container.querySelectorAll('[data-slot="record-card"]')).toHaveLength(24);
  });

  it('aligns unequal months and distant cards to the same date scale and packs by the rendered width', () => {
    const timeline = createRoadmapTimeline('2032-02-29', ['2030-12-30', '2033-01-01']);
    expect(timeline.months.find((month) => month.current)).toMatchObject({ label: '2032/02', width: 116 });
    expect(timeline.months.find((month) => month.label === '2033/01')?.left).toBe(timeline.position('2033-01-01'));
    expect(timeline.todayLeft).toBe(timeline.position('2032-02-29'));
    expect(timeline.position('2030-12-30')).toBeGreaterThan(0);
    const dates = ['2032-02-01', '2032-02-02', '2032-04-01'];
    expect(placeRoadmapCards(dates, timeline.position, 216, 10).placed.map(({ row }) => row)).toEqual([0, 1, 0]);
  });

  it('searches across project pages and keeps one toolbar and the create action in the header', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { items: [] } })));
    const projects = Array.from({ length: 21 }, (_, index) => ({
      ...project, id: `QA-${index}`, n: `项目 ${index}`,
    }));
    const create = vi.fn();
    const { container } = render(
      <ProjectsView {...viewProps()} projects={projects} projTab="list" onOpenCreateProject={create} />,
    );
    const search = await screen.findByRole('searchbox', { name: '搜索项目' });
    const toolbar = search.closest('.sw-cv-toolbar, [data-slot="table-toolbar"]')!;
    expect(container.querySelectorAll('.sw-cv-toolbar, [data-slot="table-toolbar"]')).toHaveLength(1);
    expect(toolbar.querySelector('[data-slot="table-toolbar-footer"]')).toBeNull();
    expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('21 个项目');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(await screen.findByRole('button', { name: '项目 20' }, { timeout: 5000 })).toBeTruthy();
    fireEvent.change(search, { target: { value: 'qa-0' } });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '项目 0' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: '项目 20' })).toBeNull();
    }, { timeout: 5000 });
    fireEvent.click(container.querySelector('.sw-page-header [data-ipd-create-project]')!);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('opens projects via the focusable project name and the existing row target exactly once per activation', async () => {
    vi.spyOn(window, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { items: [] } })));
    const props = viewProps();
    render(<ProjectsView {...props} projTab="list" />);
    const name = await screen.findByRole('button', { name: project.n }, { timeout: 5000 });
    name.focus();
    expect(document.activeElement).toBe(name);
    fireEvent.click(name);
    expect(props.onClickProjectRow.mock.calls).toEqual([[project]]);
    fireEvent.click(name);
    expect(props.onClickProjectRow.mock.calls).toEqual([[project], [project]]);
  });
});

it.each(['/rd/ipd/flow', '/plm/ipd/flow', '/rd-workbench/flow'])('redirects %s to the default list', pathname => {
  expect(legacyRdTarget(pathname)).toBe('/plm/ipd/projects');
  expect(readInitialRoute(undefined, { pathname, hash: '' })).toMatchObject({ nav: 'projects', projTab: 'list' });
});

const gate: WorkflowNode = {
  k: 'gate', st: '验证', g: 1, bd: 'gate', t: 'TR4', n: '验证评审', pk: '', rl: '评审组', ow: [],
  es: '2031-02-22', ef: '2031-02-23', as: null, af: null, du: 1, dl: 0, rc: 0, rf: 0, sp: 0,
  pr: [], nx: [], dv: [], s: 'not_started',
};
const task: WorkflowNode = { ...gate, k: 'task', n: '样件验证', bd: 'eng', g: 0, t: '', es: '2031-02-17' };
const workflows = { [project.id]: { stages:['验证'], hidden_dummy:0, nodes:[task,gate] } };

const flowCases = [
  ['应用开发', ['需求确认', '开发阶段', '验证阶段', '商务', '发货', '验收', '已结项']],
  ['软研', ['立项', '设计', '开发', '验证', '发布']],
  ['CBB', ['立项', '详设', '成果1', '成果2', '成果3', '成果4', '交付', '发布']],
] as const;

it.each(flowCases)('keeps %s headers, filter and column options in sync even without rows', async (flow, labels) => {
  const { container } = render(<ProjectsView {...viewProps()} ovTpl="ALL" />);
  const headers = () => gridHeaders(container);
  await waitFor(() => expect(headers().length).toBeGreaterThan(11), { timeout: 5000 });
  const standard = headers();
  const core = standard.slice(0, 11);
  const selectFlow = (label: string) => {
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-filter="flow"]')!);
    const opt = screen.getByRole('option', { name: new RegExp(`^${label}`) });
    fireEvent.click(opt);
    fireEvent.keyDown(opt, { key: 'Escape' });
  };
  selectFlow(flow);
  expect(container.querySelector('[data-slot="record-collection-empty"]')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '阶段' }));
  const options = await screen.findAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual(labels.map(label => label + '0'));
  fireEvent.keyDown(options[0], { key: 'Escape' });
  fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
  const checks = (await screen.findAllByRole('menuitemcheckbox')).filter(item => item.textContent !== '显示列筛选行');
  expect(checks.map(item => item.textContent)).toEqual([...core, ...labels]);
  fireEvent.click(checks[core.length]);
  expect(checks[core.length].getAttribute('aria-checked')).toBe('false');
  fireEvent.keyDown(checks[0], { key: 'Escape' });
  selectFlow('产品开发');
  await waitFor(() => expect(headers()).toEqual(standard), { timeout: 5000 });
  selectFlow(flow);
  fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
  const checksAgain = (await screen.findAllByRole('menuitemcheckbox')).filter(item => item.textContent !== '显示列筛选行');
  expect(checksAgain[core.length].getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('menuitem', { name: '恢复默认列' }));
  fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
  const checksReset = (await screen.findAllByRole('menuitemcheckbox')).filter(item => item.textContent !== '显示列筛选行');
  expect(checksReset.every(item => item.getAttribute('aria-checked') === 'true')).toBe(true);
});

it('uses template keys and labels, keeps shared filters and drops incompatible ones', async () => {
  const nodes: WorkflowNode[] = [
    { ...task, k: '1', st: 'charter', s: 'finished' },
    { ...task, k: '2', st: '设计', s: 'doing' },
    { ...task, k: '3', st: 'develop', s: 'skipped' },
    { ...task, k: '4', st: '验证' },
  ];
  const projects = [
    { ...project, id: 'sw', tpl: '旧名称', templateKey: SOFTWARE_FLOW_TEMPLATE_KEY,
      stageSummaries: summarizeStages(nodes) },
    { ...project, id: 'sw2', tpl: '软研流程', st: '立项', stageSummaries: summarizeStages(nodes, SOFTWARE_FLOW_TEMPLATE_KEY) },
    { ...project, id: 'cb', tpl: 'CBB项目流程', st: '成果1' },
  ];
  const { container } = render(<ProjectsView {...viewProps()} ovTpl="ALL" projects={projects}
    workflows={{ sw: { stages: [], hidden_dummy: 0, nodes } }} />);
  const selectFlow = (label: string) => {
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-filter="flow"]')!);
    const opt = screen.getByRole('option', { name: new RegExp(`^${label}`) });
    fireEvent.click(opt);
    fireEvent.keyDown(opt, { key: 'Escape' });
  };
  const clearFlow = () => {
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-filter="flow"]')!);
    fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
    fireEvent.keyDown(screen.getAllByRole('option')[0]!, { key: 'Escape' });
  };
  const button = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const ids = () => visibleProjectIds(container);
  await waitFor(() => {
    const stageHeaders = Array.from(container.querySelectorAll('[role="columnheader"]'))
      .filter(el => el.getAttribute('col-id')?.startsWith('stage:'));
    expect(stageHeaders).toHaveLength(7);
  }, { timeout: 5000 });
  selectFlow('软研');
  await waitFor(() => expect(ids()).toEqual(['sw', 'sw2']), { timeout: 5000 });
  for (const rowId of ['sw', 'sw2']) {
    const stageCols = ['stage:立项', 'stage:设计', 'stage:开发', 'stage:验证', 'stage:发布'];
    const stageTexts = stageCols.map(colId =>
      container.querySelector(`[role="row"][row-id="${rowId}"] [role="gridcell"][col-id="${colId}"]`)?.textContent);
    expect(stageTexts).toEqual(['已完成', '进行中', '不适用', '未开始', '—']);
    const firstReview = container.querySelector(`[role="row"][row-id="${rowId}"] .rd-review`);
    expect(firstReview?.getAttribute('data-tone')).toBe('ok');
    expect(firstReview?.querySelector('*')).toBeNull();
  }
  button('阶段');
  const design = screen.getByRole('option', { name: /设计/ });
  fireEvent.click(design);
  fireEvent.keyDown(design, { key: 'Escape' });
  await waitFor(() => expect(ids()).toEqual(['sw']), { timeout: 5000 });
  selectFlow('CBB');
  await waitFor(() => expect(ids()).toEqual(['cb']), { timeout: 5000 });
  selectFlow('软研');
  await waitFor(() => expect(ids()).toEqual(['sw', 'sw2']), { timeout: 5000 });
  button('阶段');
  const charter = screen.getByRole('option', { name: /立项/ });
  fireEvent.click(charter);
  fireEvent.keyDown(charter, { key: 'Escape' });
  await waitFor(() => expect(ids()).toEqual(['sw2']), { timeout: 5000 });
  selectFlow('CBB');
  await waitFor(() => expect(ids()).toEqual([]), { timeout: 5000 });
  selectFlow('应用开发');
  clearFlow();
  await waitFor(() => expect(ids()).toEqual(['sw', 'sw2', 'cb']), { timeout: 5000 });
});

it('renders one clickable review pill, batch actions and the matching embedded node editor', async () => {
  const props = viewProps();
  const { container } = render(<ProjectsView {...props} workflows={workflows} />);
  const pill = await screen.findByRole('button', { name: '未开始' }, { timeout: 5000 });
  expect(screen.getByText('验证DVT')).toBeTruthy();
  expect(pill.title).toBe('验证DVT · 已完成 0/2 · 验证评审');
  expect(pill.dataset.slot).toBe('status-pill');
  expect(pill.dataset.tone).toBe('quiet');
  expect(pill.style.minWidth).toBe('72px');
  expect(pill.closest('[role="gridcell"]')).toBeTruthy();
  expect(pill.querySelector('button,.sw-status-dot,[data-slot="status-pill"]')).toBeNull();
  fireEvent.click(pill);
  expect(props.onClickProjectRow).toHaveBeenCalledExactlyOnceWith(project, 'review', gate.k);
  await selectGridRow(container, project.id);
  await waitFor(() => expect(container.querySelector('[data-slot="batch-action-bar"][data-state="open"]')).toBeTruthy(), { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: '清除选择' }));
  await waitFor(() => expect(container.querySelector('[data-slot="batch-action-bar"][data-state="open"]')).toBeNull(), { timeout: 5000 });
  fireEvent.click(screen.getByRole('button', { name: 'AI 预审' }));
  expect(props.onClickProjectRow).toHaveBeenLastCalledWith(project, 'ai');
  render(<ProjectSheet snapshot={{projects:[{...project, source:'meegle'}], roadmap:[card], workflows,
    today:'2031-02-17', fetchedAt:'', sourceStatus:'dev-fallback'}}
    projectId={project.id} tab="review" nodeKey="task" onClose={vi.fn()} onDataChanged={vi.fn()} />);
  // ProjectSheet loads the embedded editor through React.lazy.
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(await screen.findByTestId('drawer-readonly-banner')).toBeTruthy();
  const sheet = screen.getByRole('dialog');
  expect(sheet.dataset.slot).toBe('detail-drawer');
  expect(sheet.querySelector('h2#ipd-drawer-title')?.textContent).toBe(task.n);
  const tabLabels = Array.from(sheet.querySelectorAll('[role="tab"]'), tab => tab.textContent?.trim() ?? '');
  expect(tabLabels).toEqual(['概览与排期','评审与交付','AI 预审']);
  for (const label of tabLabels) {
    expect(label.length).toBeLessThanOrEqual(5);
  }
});

it('keeps the same project across seven stages, filters, and standard list/board modes', async () => {
  const props = viewProps();
  const release = { ...card, ln: '新产研线', start: '2030-12-09', owner: '示例负责人', od: 19 };
  const delayed = { ...project, od: 3 };
  const pending = { ...project, id: 'pending', n: '计划项目', st: '计划', rel: null };
  function Host() {
    const [tab, change] = React.useState(props.projTab);
    return <ProjectsView {...props} projTab={tab} onChangeProjTab={change} workflows={workflows}
      projects={[delayed, pending]} roadmap={[release]} today="2031-02-17" />;
  }
  const { container } = render(<Host />);
  const pill = screen.getByText('延期 3 天');
  expect(pill.dataset.tone).toBe('danger');
  expect(pill.childElementCount).toBe(0);
  expect(screen.getByText('待排期')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '阶段' }));
  fireEvent.click(screen.getByRole('option', { name: /开发/ }));
  expect(container.textContent).not.toContain(pending.n);
  fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
  expect(container.textContent).toContain(pending.n);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: project.id } });
  fireEvent.click(screen.getByRole('radio', { name: '看板视图' }));
  expect(container.querySelectorAll('[data-slot="stage-kanban-column"]')).toHaveLength(7);
  expect(screen.getByText('延期 3 天')).toBeTruthy();
  expect(screen.getByText('负责人 示例负责人')).toBeTruthy();
  expect(container.querySelector('[aria-label="计划"]')?.textContent).not.toContain(pending.n);
  fireEvent.click(screen.getByText('重置'));
  expect(container.querySelector('[aria-label="计划"]')?.textContent).toContain(pending.n);
  const delayedCard = screen.getByText(delayed.n).closest('[data-slot="record-card"]')!;
  fireEvent.click(delayedCard);
  expect(props.onClickProjectRow).toHaveBeenCalledWith(delayed);
});

it('filters public R&D tasks into three board columns and shows the project in its own phase', () => {
  const item = { ...project, id: 'PUB', tpl: '公共研发任务流程', templateKey: 'ipd_public_rd_task_v1', st: '执行' };
  const { container } = render(<ProjectsView {...viewProps()} projects={[project, item]} projTab="board"
    listFilters={{ ...DEFAULT_PROJECTS_LIST_FILTERS, flow: '公共研发任务流程' }} />);
  const columns = Array.from(container.querySelectorAll('[data-slot="stage-kanban-column"]'));
  expect(columns.map(el => el.getAttribute('aria-label'))).toEqual(['启动', '执行', '收尾']);
  expect(columns.map(el => el.querySelectorAll('[data-slot="record-card"]').length)).toEqual([0, 1, 0]);
});

it('keeps the board available for pending company-level projects', () => {
  const props = viewProps();
  const pending = { ...project, rel: null };
  const input = { ...props, rmLevel: '公司级' as const, projects: [pending, { ...project, id: 'other', lv: '产品线级' }], roadmap: [] };
  const { container } = render(<ProjectsView {...input} projTab="board" />);
  const cards = container.querySelectorAll('[data-slot="record-card"]');
  expect(cards).toHaveLength(1);
  fireEvent.click(cards[0]!);
  expect(props.onClickProjectRow).toHaveBeenCalledExactlyOnceWith(pending);
});

const POST_MOUNT_SHELL_CSS = `
  :where(.sw-shell-root, .sw-workbench-root, .cry-ont-root, .sw-bootstrap) [data-slot="button"] { padding-inline: 16px; }
  :where(.sw-shell-root, .sw-workbench-root, .cry-ont-root, .sw-bootstrap) [data-slot="button"][data-size="sm"] {
    height: 32px;
    padding-inline: 12px;
    font-size: 12px;
    line-height: 16px;
    gap: 6px;
  }
  .sw-shell-root .sw-overlay { position: fixed; inset: 0; z-index: 30; background: var(--sw-backdrop); }
  .sw-shell-root .sw-modal { position: fixed; inset: 0; z-index: 31; padding: 0; background: var(--sw-surface); }
  .sw-shell-root .sw-drawer { margin: 0 0 0 auto; height: 100dvh; max-height: none; width: min(440px, 100vw); }
`;

it('renders ProjectSheet via CBS DetailDrawer without legacy rd-project-sheet width overrides', async () => {
  const rdStyle = document.createElement('style');
  rdStyle.textContent = SCOPED_PLUGIN_OVERRIDES_CSS;
  document.head.appendChild(rdStyle);
  try {
    const { container } = render(
      <div className="sw-shell-root sw-shell-inset">
        <style data-test-shell-css="true">{POST_MOUNT_SHELL_CSS}</style>
        <div className="sw-workbench-root sw-rd-root cry-rd-root">
          <ProjectSheet
            snapshot={{ projects: [project], roadmap: [card], workflows, today: '2031-02-17', fetchedAt: '', sourceStatus: 'dev-fallback' }}
            projectId={project.id}
            tab="overview"
            onClose={vi.fn()}
            onDataChanged={vi.fn()}
          />
        </div>
      </div>,
    );
    const overlay = container.querySelector<HTMLElement>('[data-slot="sheet-overlay"]');
    const sheet = container.querySelector<HTMLElement>('[data-slot="detail-drawer"]');
    expect(overlay).toBeTruthy();
    expect(sheet).toBeTruthy();
    expect(overlay?.classList.contains('sw-overlay')).toBe(true);
    expect(overlay?.classList.contains('sw-detail-drawer-overlay')).toBe(true);
    expect(sheet?.classList.contains('sw-modal')).toBe(true);
    expect(sheet?.classList.contains('sw-drawer')).toBe(true);
    expect(sheet?.classList.contains('sw-detail-drawer')).toBe(true);
    expect(sheet?.getAttribute('data-size')).toBe('lg');
    expect(overlay?.nextElementSibling).toBe(sheet);
    expect(sheet?.querySelector('[data-slot="detail-drawer-close"]')).toBeTruthy();
    expect(SCOPED_PLUGIN_OVERRIDES_CSS).not.toContain('rd-project-sheet');
  } finally {
    rdStyle.remove();
  }
});

it('keeps seven stage summaries across presets and folds old PVT gates into pilot', async () => {
  const gates = ['概念', '计划', '开发', '验证', '发布', '验证', '验证'].map((st, index) => ({
    ...gate, k: 'review-' + index, st, t: ['', '', '', '', '', 'PVT', 'DVT'][index]!,
  }));
  const props = viewProps();
  const { container } = render(<ProjectsView {...props}
    projects={[project, { ...project, id: 'other', ln: '', source: 'meegle' }]}
    workflows={{ [project.id]: { ...workflows[project.id], nodes: gates } }} />);
  const headers = () => gridHeaders(container);
  const core = [
    '项目',
    '产品线',
    '项目等级',
    '项目状态',
    '阶段',
    '负责人',
    '计划完成率',
    '预警等级',
    '阶段计划完成日',
    '阶段实际完成日',
    '计划发布与延期',
  ];
  await waitFor(() => {
    expect(headers()).toEqual([...core, '立项', '概念', '计划', '开发EVT', '验证DVT', '试产PVT', '发布MP', '预审']);
    expect(container.querySelector(`[data-open-proj="${project.id}"]`)).toBeTruthy();
  }, { timeout: 5000 });
  expect(container.querySelector(`[role="row"][row-id="${project.id}"] [role="gridcell"][col-id="project"]`)?.textContent).toBe(project.n);
  expect(container.querySelector(`[role="row"][row-id="${project.id}"] [role="gridcell"][col-id="productLine"]`)?.textContent).toBe(project.ln);
  expect(container.querySelector('[role="row"][row-id="other"] [role="gridcell"][col-id="productLine"]')?.textContent).toBe('未分线');
  expect(container.querySelector('[data-slot="collection-grid-list"] small, [data-slot="collection-grid-list"] [data-project-source]')).toBeNull();
  fireEvent.click(container.querySelector(`[data-open-proj="${project.id}"]`)!);
  expect(props.onClickProjectRow).toHaveBeenCalledExactlyOnceWith(project);
  const openMenu = () => fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
  openMenu();
  expect((await screen.findByRole('menuitemcheckbox', { name: '项目' })).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '产品线' }));
  await waitFor(() => {
    expect(headers()).not.toContain('产品线');
    expect(headers()[0]).toBe('项目');
  }, { timeout: 5000 });
  fireEvent.click(screen.getByRole('menuitem', { name: '恢复默认列' }));
  await waitFor(() => {
    expect(headers()).toContain('产品线');
    expect(headers()).toContain('试产PVT');
  }, { timeout: 5000 });
  expect(container.querySelector(`[role="row"][row-id="${project.id}"] [title^="试产PVT"]`)?.getAttribute('title')).toContain('已完成 0/1');
  expect(container.querySelector(`[role="row"][row-id="${project.id}"] [title^="验证DVT"]`)?.getAttribute('title')).toContain('已完成 0/2');
  expect(Array.from(container.querySelectorAll('[role="row"][row-id="other"] .rd-review'), cell => cell.textContent)).toEqual(Array(7).fill('未开始'));
});
