// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PROJECTS_LIST_FILTERS,
  ProjectsView,
  type ProjectsListFilterState,
} from '../src/client/components/ProjectsView';
import type { ProjectRow } from '../src/client/components/projectModel';
import type { RdProject } from '../src/shared/types';

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  vi.spyOn(window, 'fetch').mockImplementation(async () => Response.json({ data: { items: [] } }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeProject(overrides: Partial<RdProject> & { id: string; n: string }): RdProject {
  return {
    tpl: '产品开发流程',
    st: '开发',
    fin: 0,
    ln: '声学产品线',
    lv: '产品线级',
    rt: 40,
    up: '2031-02-10',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: '2031-06-01',
    od: 0,
    source: 'native',
    ...overrides,
  };
}

function renderHarness(props: {
  projects: RdProject[];
  initialFilters?: Partial<ProjectsListFilterState>;
  initialRmLevel?: 'ALL' | '公司级' | '部门级';
  initialOvTpl?: 'PDP' | 'ALL';
  initialOvShowTest?: boolean;
  totalCount?: number;
  pageSize?: number;
  loading?: boolean;
  loadingMessage?: string;
  error?: React.ReactNode;
  onRetry?: () => void;
  onClickProjectRow?: ReturnType<typeof vi.fn>;
  renderProjectDetail?: (row: ProjectRow) => React.ReactNode;
  getProjectDetailProps?: (row: ProjectRow) => { title: string; dirty?: boolean };
}) {
  const onClickProjectRow = props.onClickProjectRow ?? vi.fn();
  function Harness() {
    const [filters, setFilters] = useState<ProjectsListFilterState>({
      ...DEFAULT_PROJECTS_LIST_FILTERS,
      ...props.initialFilters,
    });
    const [rmLevel, setRmLevel] = useState<'ALL' | '公司级' | '部门级'>(props.initialRmLevel ?? 'ALL');
    const [ovTpl, setOvTpl] = useState<'PDP' | 'ALL'>(props.initialOvTpl ?? 'ALL');
    const [ovShowTest, setOvShowTest] = useState<boolean>(props.initialOvShowTest ?? false);
    return (
      <ProjectsView
        projects={props.projects}
        roadmap={[]}
        workflows={{}}
        projTab="list"
        rmLevel={rmLevel}
        ovTpl={ovTpl}
        ovShowTest={ovShowTest}
        listFilters={filters}
        onListFiltersChange={setFilters}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={setRmLevel}
        onChangeOvTpl={setOvTpl}
        onChangeOvShowTest={setOvShowTest}
        onClickProjectRow={onClickProjectRow}
        totalCount={props.totalCount}
        pageSize={props.pageSize}
        loading={props.loading}
        loadingMessage={props.loadingMessage}
        error={props.error}
        onRetry={props.onRetry}
        renderProjectDetail={props.renderProjectDetail}
        getProjectDetailProps={props.getProjectDetailProps}
      />
    );
  }
  const result = render(<Harness />);
  return { ...result, onClickProjectRow };
}

function visibleProjectIds(container: HTMLElement) {
  return Array.from(container.querySelectorAll('[data-open-proj]'))
    .sort((a, b) =>
      Number(a.closest('[role="row"]')?.getAttribute('row-index') ?? 0)
      - Number(b.closest('[role="row"]')?.getAttribute('row-index') ?? 0))
    .map(el => el.getAttribute('data-open-proj'));
}

describe('ProjectsView CollectionView pilot', () => {
  it('supports server-controlled manual pagination without double-slicing current page items', async () => {
    const pageTwoRows = Array.from({ length: 5 }, (_, i) =>
      makeProject({ id: `SRV-${21 + i}`, n: `服务端分页项目 ${21 + i}` }),
    );
    const filterKey = JSON.stringify({
      flow: '全部',
      query: '',
      lines: [],
      categories: [],
      status: [],
      stage: '',
      sort: null,
      rmLevel: 'ALL',
      ovShowTest: false,
      ovTpl: 'ALL',
    });

    const { container } = renderHarness({
      projects: pageTwoRows,
      totalCount: 45,
      pageSize: 20,
      initialFilters: { page: { filterKey, offset: 20 } },
    });

    await waitFor(() => {
      expect(container.querySelectorAll('[data-open-proj]').length).toBe(5);
    });
    const renderedIds = Array.from(container.querySelectorAll('[data-open-proj]'), el => el.getAttribute('data-open-proj'));
    expect(renderedIds).toEqual(['SRV-21', 'SRV-22', 'SRV-23', 'SRV-24', 'SRV-25']);
    expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('共 45 个项目');
    expect(screen.getByRole('button', { name: '上一页' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '下一页' })).toBeTruthy();
  });

  it('enforces single-select stage switching and clears back to all projects', async () => {
    const projects = [
      makeProject({ id: 'ST-1', n: '立项项目', st: '立项' }),
      makeProject({ id: 'ST-2', n: '开发项目', st: '开发' }),
      makeProject({ id: 'ST-3', n: '验证项目', st: '验证' }),
    ];
    const { container } = renderHarness({ projects });
    const ids = () => visibleProjectIds(container);
    await waitFor(() => expect(ids()).toEqual(['ST-1', 'ST-2', 'ST-3']));

    fireEvent.click(screen.getByRole('button', { name: '阶段' }));
    fireEvent.click(screen.getByRole('option', { name: /立项/ }));
    await waitFor(() => expect(ids()).toEqual(['ST-1']));

    // Selecting a second stage replaces the first (single-select, not union).
    fireEvent.click(screen.getByRole('option', { name: /开发EVT/ }));
    await waitFor(() => expect(ids()).toEqual(['ST-2']));

    fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
    await waitFor(() => expect(ids()).toEqual(['ST-1', 'ST-2', 'ST-3']));
  });

  it('supports 3-state header sorting (asc -> desc -> none) and keeps unscheduled dates last', async () => {
    const projects = [
      makeProject({ id: 'S-2', n: '项目 B', rel: '2031-08-01' }),
      makeProject({ id: 'S-3', n: '项目 C', rel: null }),
      makeProject({ id: 'S-1', n: '项目 A', rel: '2031-03-01' }),
    ];
    const { container } = renderHarness({ projects });
    const ids = () => visibleProjectIds(container);
    await waitFor(() => expect(ids()).toEqual(['S-2', 'S-3', 'S-1']));

    const headerFor = (colId: string) => container.querySelector<HTMLElement>(`[role="columnheader"][col-id="${colId}"]`)!;
    const sortLabelFor = (colId: string) => headerFor(colId).querySelector<HTMLElement>('.ag-header-cell-label')!;

    expect(headerFor('project').getAttribute('aria-sort')).toBe('none');

    fireEvent.click(sortLabelFor('project'));
    await waitFor(() => {
      expect(headerFor('project').getAttribute('aria-sort')).toBe('ascending');
      expect(ids()).toEqual(['S-1', 'S-2', 'S-3']);
    });

    fireEvent.click(sortLabelFor('project'));
    await waitFor(() => {
      expect(headerFor('project').getAttribute('aria-sort')).toBe('descending');
      expect(ids()).toEqual(['S-3', 'S-2', 'S-1']);
    });

    fireEvent.click(sortLabelFor('project'));
    await waitFor(() => {
      expect(headerFor('project').getAttribute('aria-sort')).toBe('none');
      expect(ids()).toEqual(['S-2', 'S-3', 'S-1']);
    });

    // Date sort keeps unscheduled (S-3) last in both ascending and descending order.
    fireEvent.click(sortLabelFor('date'));
    await waitFor(() => expect(ids()).toEqual(['S-1', 'S-2', 'S-3']));
    fireEvent.click(sortLabelFor('date'));
    await waitFor(() => expect(ids()).toEqual(['S-2', 'S-1', 'S-3']));
  });

  it('shows view modified state when query/sort diverges and discards back to preset baseline', async () => {
    const projects = [
      makeProject({ id: 'V-1', n: '正常项目', od: 0 }),
      makeProject({ id: 'V-2', n: '延期项目', od: 6 }),
      makeProject({ id: 'V-3', n: '待核验项目', ws: { total: 4, done: 1, doing: 2, delay: 0, suspect: 1, req_t: 0, req_f: 0 } }),
    ];
    const { container } = renderHarness({ projects });
    const ids = () => visibleProjectIds(container);
    await waitFor(() => expect(ids()).toEqual(['V-1', 'V-2', 'V-3']));

    expect(screen.queryByRole('img', { name: '已修改' })).toBeNull();

    // Diverge via search -> shows 已修改 + 放弃更改
    const search = screen.getByRole('searchbox', { name: '搜索项目' });
    fireEvent.change(search, { target: { value: '延期' } });
    expect(screen.getByRole('img', { name: '已修改' })).toBeTruthy();
    await waitFor(() => expect(ids()).toEqual(['V-2']));

    fireEvent.click(screen.getByRole('button', { name: '放弃更改' }));
    expect(screen.queryByRole('img', { name: '已修改' })).toBeNull();
    await waitFor(() => expect(ids()).toEqual(['V-1', 'V-2', 'V-3']));

    // Switch to 延期与风险 preset view -> matches 延期阻塞 & 待核验
    fireEvent.click(screen.getByRole('button', { name: /延期与风险/ }));
    expect(screen.queryByRole('img', { name: '已修改' })).toBeNull();
    await waitFor(() => expect(ids()).toEqual(['V-2', 'V-3']));

    // Sort on top of preset -> marks modified; discard restores preset baseline
    fireEvent.click(container.querySelector<HTMLElement>('[role="columnheader"][col-id="project"] .ag-header-cell-label')!);
    await waitFor(() => expect(screen.getByRole('img', { name: '已修改' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '放弃更改' }));
    expect(screen.queryByRole('img', { name: '已修改' })).toBeNull();
    await waitFor(() => expect(ids()).toEqual(['V-2', 'V-3']));
  });

  it('preserves default test-project exclusion and status/risk matching semantics', async () => {
    const projects = [
      makeProject({ id: 'R-OPEN', n: '在研正常', od: 0 }),
      makeProject({ id: 'R-DELAY', n: '在研延期', od: 8 }),
      makeProject({ id: 'R-WARN', n: '在研待核验', ws: { total: 4, done: 1, doing: 2, delay: 0, suspect: 1, req_t: 0, req_f: 0 } }),
      makeProject({ id: 'R-DONE', n: '已结项项目', fin: 1, category: '已结项', od: 20 }),
      makeProject({ id: 'R-TEST', n: '测试验证项目', tst: 1 }),
    ];
    const { container } = renderHarness({ projects });
    const ids = () => visibleProjectIds(container);

    // Test project excluded by default
    await waitFor(() => expect(ids()).toEqual(['R-OPEN', 'R-DELAY', 'R-WARN', 'R-DONE']));

    // Include test projects via + 筛选 -> 包含范围
    fireEvent.click(screen.getByRole('button', { name: '添加筛选' }));
    fireEvent.click(screen.getByRole('option', { name: /包含范围/ }));
    fireEvent.click(screen.getByRole('option', { name: /含测试项目/ }));
    await waitFor(() => expect(ids()).toContain('R-TEST'));
    fireEvent.keyDown(screen.getByRole('option', { name: /含测试项目/ }), { key: 'Escape' });

    // Filter by 延期阻塞 risk via 进展/风险
    fireEvent.click(screen.getByRole('button', { name: '进展/风险' }));
    fireEvent.click(screen.getByRole('option', { name: /延期阻塞/ }));
    await waitFor(() => expect(ids()).toEqual(['R-DELAY']));

    // Switch to 已完结
    if (!screen.queryByRole('button', { name: '清空已选' })) {
      fireEvent.click(screen.getByRole('button', { name: /进展\/风险/ }));
    }
    fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
    fireEvent.click(screen.getByRole('option', { name: /已完结/ }));
    await waitFor(() => expect(ids()).toEqual(['R-DONE']));
  });

  it('enforces the 6 CollectionView standardization rules across list and board modes', async () => {
    const projects = [
      makeProject({ id: 'N-PDP', n: '产品开发重点项目', lv: '公司级', tpl: '产品开发流程' }),
      makeProject({ id: 'N-SW', n: '软研项目', lv: '产品线级', tpl: '软研流程', st: '设计' }),
      makeProject({ id: 'N-TEST', n: '测试项目', tst: 1 }),
    ];

    function TabHarness() {
      const [tab, setTab] = useState<'list' | 'board'>('list');
      const [filters, setFilters] = useState<ProjectsListFilterState>(DEFAULT_PROJECTS_LIST_FILTERS);
      const [rmLevel, setRmLevel] = useState<'ALL' | '公司级' | '部门级'>('ALL');
      const [ovTpl, setOvTpl] = useState<'PDP' | 'ALL'>('ALL');
      const [ovShowTest, setOvShowTest] = useState(false);
      return (
        <ProjectsView
          projects={projects}
          roadmap={[]}
          workflows={{}}
          projTab={tab}
          rmLevel={rmLevel}
          ovTpl={ovTpl}
          ovShowTest={ovShowTest}
          listFilters={filters}
          onListFiltersChange={setFilters}
          onChangeProjTab={setTab}
          onChangeRmLevel={setRmLevel}
          onChangeOvTpl={setOvTpl}
          onChangeOvShowTest={setOvShowTest}
          onClickProjectRow={vi.fn()}
        />
      );
    }

    const { container } = render(<TabHarness />);
    await waitFor(() => expect(container.querySelector('[data-slot="collection-grid-list"] [data-open-proj]')).toBeTruthy());

    // 1. No standalone flow pill bar; 项目类型 is the 1st pinned facet filter; 包含范围 is unpinned with only 含测试项目.
    expect(container.querySelector('.rd-project-flows')).toBeNull();
    expect(screen.queryByRole('group', { name: '项目流程' })).toBeNull();
    const pinnedTriggers = Array.from(container.querySelectorAll<HTMLButtonElement>('.sw-cv-toolbar .sw-facet-trigger'));
    expect(pinnedTriggers.map(el => el.dataset.filter)).toEqual(['flow', 'lines', 'level', 'categories', 'stage', 'status']);
    expect(pinnedTriggers.map(el => el.textContent?.trim())).toEqual(['项目类型', '产研线', '项目等级', '项目状态', '阶段', '进展/风险']);

    fireEvent.click(screen.getByRole('button', { name: '项目类型' }));
    const flowOpts = screen.getAllByRole('option').map(o => o.textContent);
    expect(flowOpts).toEqual(['产品开发1', '趋势开发0', '产品改进0', '预研开发0', '应用开发0', '软研1', 'CBB0', '公共研发任务流程0']);
    fireEvent.click(screen.getByRole('option', { name: /软研/ }));
    await waitFor(() => expect(Array.from(container.querySelectorAll('[data-open-proj]'), el => el.getAttribute('data-open-proj'))).toEqual(['N-SW']));
    fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
    fireEvent.keyDown(screen.getAllByRole('option')[0]!, { key: 'Escape' });

    expect(screen.getByRole('button', { name: '项目等级' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '添加筛选' }));
    fireEvent.click(screen.getByRole('option', { name: /包含范围/ }));
    const scopeOpts = screen.getAllByRole('option').map(o => o.textContent);
    expect(scopeOpts).toEqual(['含测试项目1']);
    expect(scopeOpts.join('')).not.toContain('仅产品开发');
    fireEvent.keyDown(screen.getAllByRole('option')[0]!, { key: 'Escape' });

    // 2. Field naming alignment: 项目状态 in header and DisplayMenu sort options (no 项目类别 / 状态/风险).
    const headerTexts = () => Array.from(container.querySelectorAll('[role="columnheader"]'), th => th.textContent?.trim());
    expect(headerTexts()).toContain('项目状态');
    expect(headerTexts()).not.toContain('项目类别');

    // 3. No 仅看公司级重点 switch anywhere.
    expect(screen.queryByRole('switch')).toBeNull();
    expect(container.textContent).not.toContain('仅看公司级重点');

    // 4. No legacy buttons; native DisplayMenu handles sort + columns with locked 项目 column.
    expect(screen.queryByRole('button', { name: '显示列' })).toBeNull();
    expect(screen.queryByRole('button', { name: '收起筛选' })).toBeNull();
    expect(screen.queryByRole('button', { name: '展开筛选' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重置视图' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: '显示' }), { key: 'Enter' });
    expect(await screen.findByRole('menuitemradio', { name: '项目状态' })).toBeTruthy();
    expect(screen.queryByRole('menuitemradio', { name: '项目类别' })).toBeNull();
    const projectCol = screen.getByRole('menuitemcheckbox', { name: '项目' });
    expect(projectCol.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: '产品线' }));
    await waitFor(() => expect(headerTexts()).not.toContain('产品线'));
    fireEvent.click(screen.getByRole('menuitem', { name: '恢复默认列' }));
    await waitFor(() => expect(headerTexts()).toContain('产品线'));

    // 5. No outer WorkbenchDataCard wrapper.
    expect(container.querySelector('[data-slot="data-card"]')).toBeNull();

    // 6. Unified CollectionView toolbar across list and board modes (zero legacy WorkbenchDataTableToolbar).
    expect(container.querySelector('[data-slot="table-toolbar"]')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: '看板视图' }));
    expect(container.querySelector('[data-slot="collection-view"][data-mode="board"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="table-toolbar"]')).toBeNull();
    expect(container.querySelector('[data-slot="data-card"]')).toBeNull();
    expect(container.querySelector('[data-ledger-footer="true"]')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('button', { name: '今天' })).toBeNull();
  });

  it('isolates detail drawer draft state across project switches and guards loading/error states', async () => {
    const projects = [
      makeProject({ id: 'D-1', n: '详情项目甲' }),
      makeProject({ id: 'D-2', n: '详情项目乙' }),
    ];

    function DraftForm({ row }: { row: ProjectRow }) {
      const [note, setNote] = useState(`初始备注:${row.project.id}`);
      return (
        <div>
          <span data-testid="detail-project-id">{row.project.id}</span>
          <input aria-label="项目备注" value={note} onChange={e => setNote(e.target.value)} />
        </div>
      );
    }

    renderHarness({
      projects,
      renderProjectDetail: row => <DraftForm row={row} />,
      getProjectDetailProps: row => ({ title: row.project.n }),
    });

    fireEvent.click(await screen.findByRole('button', { name: '详情项目甲' }));
    expect(screen.getByTestId('detail-project-id').textContent).toBe('D-1');
    const inputA = screen.getByRole('textbox', { name: '项目备注' }) as HTMLInputElement;
    fireEvent.change(inputA, { target: { value: '甲项目未保存草稿' } });
    expect(inputA.value).toBe('甲项目未保存草稿');

    // Switch to next project in drawer -> draft state does NOT bleed into project B
    inputA.blur();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByTestId('detail-project-id').textContent).toBe('D-2');
    const inputB = screen.getByRole('textbox', { name: '项目备注' }) as HTMLInputElement;
    expect(inputB.value).toBe('初始备注:D-2');

    cleanup();

    // Loading state protection
    const { container: loadingContainer } = renderHarness({ projects, loading: true, loadingMessage: '加载项目中…' });
    expect(loadingContainer.querySelector('[data-slot="record-collection-loading"]')).toBeTruthy();
    expect(loadingContainer.querySelector('[data-open-proj]')).toBeNull();

    cleanup();

    // Error state protection + retry
    const onRetry = vi.fn();
    const { container: errorContainer } = renderHarness({ projects, error: '服务暂时不可用', onRetry });
    expect(errorContainer.querySelector('[data-slot="record-collection-error"]')?.textContent).toContain('服务暂时不可用');
    expect(errorContainer.querySelector('[data-ledger-footer="true"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
