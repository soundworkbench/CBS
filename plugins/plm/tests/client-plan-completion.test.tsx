// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import { DEFAULT_PROJECTS_LIST_FILTERS, ProjectsView } from '../src/client/components/ProjectsView';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import {
  calculatePlanCompletionRate,
  DECISION_REVIEW_NODE_KEYS,
  LEVEL1_PLAN_MILESTONE_KEYS,
} from '../src/shared/ipd/planCompletionRate';
import type { RdProject, RdSnapshotResponse, WorkflowNode } from '../src/shared/types';
import { makeMockApiClient } from './fixtures/projectDetail';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { chooseOption } from './rd-select';

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  vi.spyOn(window, 'fetch').mockImplementation(async () =>
    Response.json({ data: { items: [], comments: [] } }),
  );
});

afterEach(() => {
  cleanup();
  clearSwrCache();
  injectAllWorkbenchApiClients(null);
  setIpdApiClient(null);
  setIpdOpsApiClient(null);
  vi.restoreAllMocks();
});

function buildSampleSummary(overrides?: Parameters<typeof calculatePlanCompletionRate>[0]) {
  return calculatePlanCompletionRate({
    asOf: '2026-06-20',
    scheduledStart: '2026-01-01',
    stage: 'develop',
    nodes: [
      { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-01-20' },
      { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-02-20' },
      { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
      { nodeKey: 'node_4_17', status: 'in_progress', plannedEnd: '2026-07-01', actualEnd: null },
      { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
      { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
    ],
    ...overrides,
  });
}

function makePlanProject(
  id: string,
  name: string,
  opts: {
    gradeLabel?: '公司级' | '部门级';
    rate?: number | null;
    warningLevel?: 'none' | 'level3' | 'level2' | 'level1';
    summary?: ReturnType<typeof calculatePlanCompletionRate>;
    stage?: string;
  } = {},
): RdProject {
  const summary = opts.summary ?? buildSampleSummary();
  return {
    id,
    n: name,
    tpl: '产品开发流程',
    st: opts.stage ?? '开发',
    fin: 0,
    ln: '声学平台线',
    lv: opts.gradeLabel === '部门级' ? '部门级' : '公司级',
    projectGradeLabel: opts.gradeLabel ?? '公司级',
    planCompletionRate: opts.rate !== undefined ? opts.rate : summary.rate,
    warningLevel: opts.warningLevel ?? summary.warningLevel,
    planCompletionSummary: summary,
    stageBaselines: summary.stageBaselines,
    rt: 60,
    up: '2026-06-20',
    tst: 0,
    hasWf: 1,
    ws: null,
    rel: '2026-09-30',
    od: 0,
    source: 'native',
    lockVersion: 3,
  };
}

describe('Item #1304 Batch 2B: Projects list plan columns, warning levels & shared audit drawer', () => {
  it('renders projectGrade, clean planCompletionRate without suffixes, adjacent warningLevel, and switchable stage dates', async () => {
    const p1 = makePlanProject('PRJ-90', '项目九十', { gradeLabel: '公司级', rate: 90.7, warningLevel: 'none' });
    const p2 = makePlanProject('PRJ-85', '项目八五', { gradeLabel: '部门级', rate: 85.0, warningLevel: 'level3' });
    const p3 = makePlanProject('PRJ-75', '项目七五', { gradeLabel: '公司级', rate: 75.5, warningLevel: 'level2' });
    const p4 = makePlanProject('PRJ-60', '项目六十', { gradeLabel: '部门级', rate: 60.0, warningLevel: 'level1' });
    const p5 = makePlanProject('PRJ-NULL', '未计分项目', { gradeLabel: '部门级', rate: null, warningLevel: 'none' });

    const baselineApi = {
      request: vi.fn(async (cfg: { url: string; params?: Record<string, unknown> }) => {
        if (cfg.url.includes('ipdStageBaselineGet')) {
          return {
            data: {
              data: {
                projectId: 'PRJ-90',
                lockVersion: 3,
                projectGradeLabel: '公司级',
                planCompletionRate: p1.planCompletionRate,
                warningLevel: p1.warningLevel,
                planCompletionSummary: p1.planCompletionSummary,
                stageBaselines: p1.stageBaselines,
                changes: [
                  {
                    id: 701,
                    stageKey: 'develop',
                    actorUserId: 'pm-01',
                    actorRole: 'pmo',
                    createdAt: '2026-06-18T10:30:00.000Z',
                    reason: '客户需求变更顺延',
                    approved: false,
                    unapprovedChangeAnomaly: true,
                    before: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-06-25', actualEnd: null, lockVersion: 2, planCompletionRate: 92.0, score: 100 },
                    after: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-07-01', actualEnd: null, lockVersion: 3, planCompletionRate: 90.7, score: 100 },
                  },
                ],
              },
            },
          };
        }
        return { data: { data: { items: [] } } };
      }),
    };
    injectAllWorkbenchApiClients(baselineApi as any);
    setIpdApiClient(baselineApi as any);

    const onClickRow = vi.fn();
    const { container } = render(
      <ProjectsView
        projects={[p1, p2, p3, p4, p5]}
        roadmap={[]}
        workflows={{}}
        projTab="list"
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        listFilters={DEFAULT_PROJECTS_LIST_FILTERS}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeOvShowTest={vi.fn()}
        onClickProjectRow={onClickRow}
      />,
    );

    // Column order: 预警等级 immediately follows 计划完成率
    await waitFor(() => {
      expect(container.querySelector('[data-plan-rate-trigger="PRJ-90"]')).toBeTruthy();
      expect(container.querySelectorAll('[role="columnheader"]').length).toBeGreaterThan(5);
    }, { timeout: 5000 });
    const headers = Array.from(container.querySelectorAll('[role="columnheader"]'))
      .filter((th) => th.getAttribute('col-id') !== 'ag-Grid-SelectionColumn')
      .map((th) => th.textContent?.trim() ?? '');
    const rateIdx = headers.findIndex((h) => h.includes('计划完成率'));
    const warnIdx = headers.findIndex((h) => h.includes('预警等级'));
    expect(rateIdx).toBeGreaterThan(-1);
    expect(warnIdx).toBe(rateIdx + 1);
    expect(headers.some((h) => h.includes('项目等级'))).toBe(true);
    expect(headers.some((h) => h.includes('阶段计划完成日'))).toBe(true);
    expect(headers.some((h) => h.includes('阶段实际完成日'))).toBe(true);

    // Clean percentage only (no "· 3/5", no "含占位", no "排期异常")
    const rateBtn90 = container.querySelector<HTMLButtonElement>('[data-plan-rate-trigger="PRJ-90"]')!;
    expect(rateBtn90.textContent).toBe('90.7%');
    expect(rateBtn90.textContent).not.toMatch(/占位|异常|\//);
    expect(container.querySelector('[data-plan-rate-trigger="PRJ-NULL"]')?.textContent).toBe('—');

    // Warning levels
    expect(container.querySelector('[data-warning-level="level3"]')?.textContent).toBe('三级预警');
    expect(container.querySelector('[data-warning-level="level2"]')?.textContent).toBe('二级预警');
    expect(container.querySelector('[data-warning-level="level1"]')?.textContent).toBe('一级预警');

    // Default current stage (develop -> 2026-07-01) and switch to concept (2026-02-20)
    const stageDateSelector = container.querySelector<HTMLElement>('[data-stage-date-selector="true"]')!;
    expect(stageDateSelector.style.flexShrink).toBe('0');
    expect(stageDateSelector.style.whiteSpace).toBe('nowrap');
    const stageDateLabel = stageDateSelector.querySelector<HTMLElement>('span')!;
    expect(stageDateLabel.style.flexShrink).toBe('0');
    expect(stageDateLabel.style.whiteSpace).toBe('nowrap');
    const stageDateTrigger = screen.getByLabelText('选择阶段日期口径') as HTMLElement;
    expect(stageDateTrigger.style.width).toBe('auto');
    expect(stageDateTrigger.style.flexShrink).toBe('0');

    expect(container.querySelector('[data-stage-planned-end="PRJ-90"]')?.textContent).toBe('2026-07-01');
    await chooseOption(stageDateTrigger, 'concept');
    await waitFor(() => {
      expect(container.querySelector('[data-stage-planned-end="PRJ-90"]')?.textContent).toBe('2026-02-20');
      expect(container.querySelector('[data-stage-actual-end="PRJ-90"]')?.textContent).toBe('2026-02-20');
    }, { timeout: 5000 });

    // Clicking percentage opens shared audit drawer without triggering row open
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-plan-rate-trigger="PRJ-90"]')!);
    expect(onClickRow).not.toHaveBeenCalled();

    const drawer = await screen.findByText('计划完成率核算明细');
    expect(drawer).toBeTruthy();
    const detailDrawer = document.querySelector<HTMLElement>('[data-slot="detail-drawer"]')!;
    expect(detailDrawer).toBeTruthy();
    expect(detailDrawer.getAttribute('data-size')).toBe('xl');
    const chrome = detailDrawer.querySelector<HTMLElement>('[data-slot="detail-drawer-chrome"]')!;
    expect(chrome.querySelector('[data-plan-audit-status="true"]')).toBeTruthy();
    expect(chrome.querySelector('[data-slot="detail-drawer-close"]')).toBeTruthy();
    expect(detailDrawer.querySelector('[data-slot="detail-drawer-title"]')?.textContent).toBe('计划完成率核算明细');
    expect(screen.getByText('仅作起点，不计分')).toBeTruthy();
    expect(screen.getByText('暂占位，不代表通过')).toBeTruthy();

    // Switch to 变更记录 tab and check unapproved company-grade anomaly badge
    fireEvent.click(screen.getByRole('tab', { name: '变更记录' }));
    await screen.findByText('公司级未经审批异常');
    expect(screen.getByText(/客户需求变更顺延/)).toBeTruthy();
  });
});

describe('Item #1304 Batch 2B: ProjectDetail -> 执行 -> 计划 (Scheme A), 11-node filter & baseline editing', () => {
  it('places 计划 as default first subview under 执行, filters 11 decision reviews vs eng/mkt plans, expands level-3 subtasks and saves stage baseline with company-grade approval guard', async () => {
    const initialSummary = buildSampleSummary();
    const updatedSummary = calculatePlanCompletionRate({
      asOf: '2026-06-20',
      scheduledStart: '2026-01-01',
      stage: 'develop',
      unapprovedChangeAnomaly: true,
      nodes: [
        { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-01-20' },
        { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-02-20' },
        { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
        { nodeKey: 'node_4_17', status: 'in_progress', plannedEnd: '2026-06-10', actualEnd: null },
        { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
        { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
      ],
    });

    const project = makePlanProject('PRJ-PLAN-1', '计划接线项目', {
      gradeLabel: '公司级',
      summary: initialSummary,
    });

    const planNodes: WorkflowNode[] = [
      // 11 decision review nodes (sample across stages)
      ...DECISION_REVIEW_NODE_KEYS.map((nodeKey, idx) => ({
        k: nodeKey,
        n: `决策评审节点 ${nodeKey}`,
        pk: '',
        st: ['立项', '概念', '计划', '计划', '开发', '开发', '验证', '验证', '验证', '发布', '发布'][idx]!,
        bd: 'gate' as const,
        s: idx < 3 ? ('finished' as const) : ('not_started' as const),
        g: 1,
        t: nodeKey.replace(/^node_/, '').replaceAll('_', '.'),
        rl: 'PDT经理',
        ow: ['评审人A'],
        es: '2026-02-01',
        ef: '2026-02-20',
        as: null,
        af: idx < 3 ? '2026-02-20' : null,
        du: 19,
        dl: 0,
        sp: 0,
        rc: 0,
        rf: 0,
        dv: [],
        pr: [],
        nx: [],
      })),
      // Non-decision review nodes that must go into 研发二级计划 (3.18 / 3.20 / 5.9 / 6.1)
      {
        k: 'node_3_18',
        n: '3.18 样机试制准备',
        pk: '',
        st: '计划',
        bd: 'eng',
        s: 'doing',
        g: 0,
        t: '3.18',
        rl: '研发经理',
        ow: ['研发甲'],
        es: '2026-03-01',
        ef: '2026-03-20',
        as: null,
        af: null,
        du: 19,
        dl: 0,
        sp: 0,
        rc: 0,
        rf: 0,
        dv: [],
        pr: [],
        nx: [],
      },
      {
        k: 'node_3_18_1',
        n: '3.18.1 模具开模子任务',
        pk: '',
        parentKey: 'node_3_18',
        st: '计划',
        bd: 'eng',
        s: 'doing',
        g: 0,
        t: '3.18.1',
        rl: '结构工程师',
        ow: ['结构乙'],
        es: '2026-03-02',
        ef: '2026-03-10',
        as: null,
        af: null,
        du: 8,
        dl: 0,
        sp: 0,
        rc: 0,
        rf: 0,
        dv: [],
        pr: [],
        nx: [],
      },
      // Marketing secondary plan node
      {
        k: 'node_2_1',
        n: '市场需求调研',
        pk: '',
        st: '概念',
        bd: 'biz',
        s: 'finished',
        g: 0,
        t: '2.1',
        rl: '市场经理',
        ow: ['营销丙'],
        planLevel: '营销二级计划',
        es: '2026-01-21',
        ef: '2026-02-05',
        as: null,
        af: '2026-02-04',
        du: 15,
        dl: 0,
        sp: 0,
        rc: 0,
        rf: 0,
        dv: [],
        pr: [],
        nx: [],
      },
    ];

    const planSnapshot: RdSnapshotResponse = {
      today: '2026-06-20',
      fetchedAt: '2026-06-20T08:00:00.000Z',
      sourceStatus: 'live',
      projects: [project],
      roadmap: [],
      workflows: {
        [project.id]: { stages: ['立项', '概念', '计划', '开发', '验证', '发布'], hidden_dummy: 0, nodes: planNodes },
      },
    };

    const baseApi = makeMockApiClient(vi.fn());
    const updatePayloads: any[] = [];
    const api = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
        if (cfg.url.includes('ipdStageBaselineGet')) {
          return {
            data: {
              data: {
                projectId: project.id,
                lockVersion: 3,
                projectGradeLabel: '公司级',
                planCompletionRate: initialSummary.rate,
                warningLevel: initialSummary.warningLevel,
                planCompletionSummary: initialSummary,
                stageBaselines: initialSummary.stageBaselines,
                changes: [],
              },
            },
          };
        }
        if (cfg.url.includes('ipdStageBaselineUpdate')) {
          updatePayloads.push(cfg.data);
          return {
            data: {
              data: {
                projectId: project.id,
                lockVersion: 4,
                projectGradeLabel: '公司级',
                planCompletionRate: updatedSummary.rate,
                warningLevel: updatedSummary.warningLevel,
                planCompletionSummary: updatedSummary,
                stageBaselines: updatedSummary.stageBaselines,
                change: {
                  id: 901,
                  stageKey: cfg.data.stageKey,
                  actorUserId: '101',
                  actorRole: 'pmo',
                  createdAt: '2026-06-20T09:00:00.000Z',
                  reason: cfg.data.reason,
                  approved: cfg.data.approved,
                  unapprovedChangeAnomaly: !cfg.data.approved,
                  before: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-07-01', actualEnd: null, lockVersion: 3, planCompletionRate: initialSummary.rate, score: 100 },
                  after: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: cfg.data.plannedEnd, actualEnd: cfg.data.actualEnd, lockVersion: 4, planCompletionRate: updatedSummary.rate, score: 85.4 },
                },
              },
            },
          };
        }
        return baseApi.request(cfg);
      }),
    };

    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={project.id}
          snapshot={planSnapshot}
          apiClient={api as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    // 7 top-level tabs in exact order: 概览 / 计划 / 执行 / 文档 / 团队 / 质量 / 工程
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '概览', '计划', '执行', '文档', '团队0', '质量', '工程',
    ]);

    // Click 执行 -> defaults to 研发任务, subnav order: 研发任务 | 需求 | 工时 (no 计划)
    fireEvent.click(container.querySelector('[data-project-tab-group="execution"]')!);
    expect(container.querySelector('[data-project-subview="tasks"]')).toBeTruthy();
    const subtabs = Array.from(container.querySelectorAll('[data-project-subtab]')).map((el) => el.textContent?.trim());
    expect(subtabs).toEqual(['研发任务', '需求', '工时']);

    // Click top-level 计划 -> directly renders ProjectDetailPlanPanel without subnav
    fireEvent.click(container.querySelector('[data-project-tab-group="plan"]')!);
    expect(container.querySelector('[data-project-subview="plan"]')).toBeTruthy();
    expect(container.querySelector('[data-project-subnav]')).toBeNull();

    // Summary bar rendered
    expect(container.querySelector('[data-plan-summary-bar="true"]')).toBeTruthy();
    expect(container.querySelector('[data-plan-metric="scored"]')?.textContent).toContain('3/5');
    expect(container.querySelector('[data-plan-metric="placeholder"]')?.textContent).toContain('1');

    // Filter: 决策评审 -> precisely 11 nodes, excluding 3.18
    fireEvent.click(container.querySelector('[data-plan-filter="decision_review"]')!);
    expect(container.querySelectorAll('[data-plan-node-row]')).toHaveLength(11);
    expect(container.querySelector('[data-plan-node-row="node_3_18"]')).toBeNull();

    // Filter: 营销二级计划 -> shows node_2_1
    fireEvent.click(container.querySelector('[data-plan-filter="mkt_plan"]')!);
    expect(container.querySelector('[data-plan-node-row="node_2_1"]')).toBeTruthy();

    // Filter: 研发二级计划 -> shows node_3_18 and expands level-3 child node_3_18_1
    fireEvent.click(container.querySelector('[data-plan-filter="eng_plan"]')!);
    const parentRow = container.querySelector('[data-plan-node-row="node_3_18"]')!;
    expect(parentRow).toBeTruthy();
    expect(parentRow.querySelector<HTMLElement>('.rd-row-link')!.style.minWidth).toBe('0');
    expect(parentRow.querySelectorAll('[data-slot="status-pill"].rd-pill-noshrink')).toHaveLength(2);
    expect(container.querySelector('[data-plan-child-row="node_3_18_1"]')).toBeNull();
    fireEvent.click(container.querySelector('[data-toggle-plan-parent="node_3_18"]')!);
    const childRow = container.querySelector('[data-plan-child-row="node_3_18_1"]')!;
    expect(childRow).toBeTruthy();
    expect(childRow.querySelector<HTMLElement>('.rd-row-link')!.style.minWidth).toBe('0');
    expect(childRow.querySelectorAll('[data-slot="status-pill"].rd-pill-noshrink')).toHaveLength(2);

    // Edit stage baseline for develop stage
    fireEvent.click(container.querySelector('[data-edit-stage-baseline="develop"]')!);
    const dialog = await screen.findByText('维护「开发」阶段基线');
    expect(dialog).toBeTruthy();
    expect(screen.getByText('公司级项目改期须经评审审批，未经审批将标异常')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('阶段计划完成时间'), { target: { value: '2026-06-10' } });
    fireEvent.change(screen.getByLabelText('阶段基线变更原因'), { target: { value: '研发样机提前锁定基线' } });
    fireEvent.change(screen.getByLabelText('审批说明'), { target: { value: '待下周评审补签' } });
    fireEvent.click(screen.getByRole('button', { name: '保存基线' }));

    await waitFor(() => expect(updatePayloads).toHaveLength(1));
    expect(updatePayloads[0]).toMatchObject({
      projectId: project.id,
      stageKey: 'develop',
      expectedLockVersion: 3,
      plannedEnd: '2026-06-10',
      approved: false,
      reason: '研发样机提前锁定基线（审批说明：待下周评审补签）',
    });

    // Real-time refresh of completion rate & warning level
    await waitFor(() => {
      expect(container.querySelector('[data-plan-summary-rate="true"]')?.textContent).toBe(
        `${updatedSummary.rate!.toFixed(1)}%`,
      );
    });

    // Open 变更记录 drawer and verify the newly created change record is visible immediately
    fireEvent.click(container.querySelector('[data-plan-open-changes="true"]')!);
    const changeItem = await screen.findByText(/研发样机提前锁定基线/);
    expect(changeItem).toBeTruthy();
    const drawerEl = changeItem.closest('[data-plan-audit-drawer="true"]') as HTMLElement;
    expect(within(drawerEl).getByText('公司级未经审批异常')).toBeTruthy();
  });

  it('syncs form dates from server on 409 conflict refresh and omits untouched fields so concurrent actualEnd updates are preserved', async () => {
    const initialSummary = buildSampleSummary();
    const concurrentSummary = calculatePlanCompletionRate({
      asOf: '2026-06-20',
      scheduledStart: '2026-01-01',
      stage: 'develop',
      nodes: [
        { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-01-20' },
        { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-02-20' },
        { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
        { nodeKey: 'node_4_17', status: 'passed', plannedEnd: '2026-07-01', actualEnd: '2026-06-18' },
        { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
        { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
      ],
    });
    const finalSummary = calculatePlanCompletionRate({
      asOf: '2026-06-20',
      scheduledStart: '2026-01-01',
      stage: 'develop',
      nodes: [
        { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-01-20' },
        { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-02-20' },
        { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
        { nodeKey: 'node_4_17', status: 'passed', plannedEnd: '2026-06-28', actualEnd: '2026-06-18' },
        { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
        { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
      ],
    });

    const project = makePlanProject('PRJ-CONFLICT-1', '并发冲突保护项目', {
      gradeLabel: '部门级',
      summary: initialSummary,
    });

    const planSnapshot: RdSnapshotResponse = {
      today: '2026-06-20',
      fetchedAt: '2026-06-20T08:00:00.000Z',
      sourceStatus: 'live',
      projects: [project],
      roadmap: [],
      workflows: {
        [project.id]: { stages: ['立项', '概念', '计划', '开发', '验证', '发布'], hidden_dummy: 0, nodes: [] },
      },
    };

    let getCalls = 0;
    const updatePayloads: any[] = [];
    const baseApi = makeMockApiClient(vi.fn());
    const api = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
        if (cfg.url.includes('ipdStageBaselineGet')) {
          getCalls += 1;
          const activeSummary = getCalls === 1 ? initialSummary : concurrentSummary;
          const activeVersion = getCalls === 1 ? 3 : 4;
          return {
            data: {
              data: {
                projectId: project.id,
                lockVersion: activeVersion,
                projectGradeLabel: '部门级',
                planCompletionRate: activeSummary.rate,
                warningLevel: activeSummary.warningLevel,
                planCompletionSummary: activeSummary,
                stageBaselines: activeSummary.stageBaselines,
                changes: [],
              },
            },
          };
        }
        if (cfg.url.includes('ipdStageBaselineUpdate')) {
          updatePayloads.push(cfg.data);
          if (updatePayloads.length === 1) {
            const err: any = new Error('项目已更新，请刷新后重试');
            err.response = { status: 409, data: { code: 'VERSION_CONFLICT', message: '项目已更新，请刷新后重试' } };
            throw err;
          }
          return {
            data: {
              data: {
                projectId: project.id,
                lockVersion: 5,
                projectGradeLabel: '部门级',
                planCompletionRate: finalSummary.rate,
                warningLevel: finalSummary.warningLevel,
                planCompletionSummary: finalSummary,
                stageBaselines: finalSummary.stageBaselines,
                change: {
                  id: 902,
                  stageKey: cfg.data.stageKey,
                  actorUserId: '101',
                  actorRole: 'pmo',
                  createdAt: '2026-06-20T09:05:00.000Z',
                  reason: cfg.data.reason,
                  approved: false,
                  unapprovedChangeAnomaly: false,
                  before: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-07-01', actualEnd: '2026-06-18', lockVersion: 4, planCompletionRate: concurrentSummary.rate, score: 100 },
                  after: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-06-28', actualEnd: '2026-06-18', lockVersion: 5, planCompletionRate: finalSummary.rate, score: 100 },
                },
              },
            },
          };
        }
        return baseApi.request(cfg);
      }),
    };

    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={project.id}
          snapshot={planSnapshot}
          apiClient={api as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    fireEvent.click(container.querySelector('[data-project-tab-group="plan"]')!);
    fireEvent.click(container.querySelector('[data-edit-stage-baseline="develop"]')!);
    await screen.findByText('维护「开发」阶段基线');

    const plannedInput = screen.getByLabelText('阶段计划完成时间') as HTMLInputElement;
    const actualInput = screen.getByLabelText('阶段实际完成时间') as HTMLInputElement;
    expect(plannedInput.value).toBe('2026-07-01');
    expect(actualInput.value).toBe('');

    // User A edits only plannedEnd and submits -> hits 409 because User B updated actualEnd to 2026-06-18
    fireEvent.change(plannedInput, { target: { value: '2026-06-28' } });
    fireEvent.change(screen.getByLabelText('阶段基线变更原因'), { target: { value: '开发阶段计划提前' } });
    fireEvent.click(screen.getByRole('button', { name: '保存基线' }));

    await screen.findByRole('button', { name: '刷新最新' });
    expect((screen.getByRole('button', { name: '保存基线' }) as HTMLButtonElement).disabled).toBe(true);

    // Click 刷新最新 -> untouched actualEnd syncs to latest server value (2026-06-18),
    // while User A's dirty plannedEnd (2026-06-28) is preserved
    fireEvent.click(screen.getByRole('button', { name: '刷新最新' }));
    await waitFor(() => {
      expect(actualInput.value).toBe('2026-06-18');
      expect(plannedInput.value).toBe('2026-06-28');
    });

    // User A saves directly -> uses lockVersion 4 and sends partial patch (only plannedEnd),
    // never overwriting or clearing User B's actualEnd
    fireEvent.click(screen.getByRole('button', { name: '保存基线' }));

    await waitFor(() => expect(updatePayloads).toHaveLength(2));
    expect(updatePayloads[1]).toEqual({
      projectId: project.id,
      stageKey: 'develop',
      expectedLockVersion: 4,
      plannedEnd: '2026-06-28',
      reason: '开发阶段计划提前',
      approved: false,
    });
    expect('actualEnd' in updatePayloads[1]).toBe(false);
  });

  it('pins expectedLockVersion to the version loaded when opening the edit dialog even if background baseline fetch resolves with a newer version', async () => {
    const v3Summary = buildSampleSummary();
    const v4Summary = calculatePlanCompletionRate({
      asOf: '2026-06-20',
      scheduledStart: '2026-01-01',
      stage: 'develop',
      nodes: [
        { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-01-20' },
        { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-02-20' },
        { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
        { nodeKey: 'node_4_17', status: 'in_progress', plannedEnd: '2026-07-10', actualEnd: null },
        { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
        { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
      ],
    });
    const v5Summary = calculatePlanCompletionRate({
      asOf: '2026-06-20',
      scheduledStart: '2026-01-01',
      stage: 'develop',
      nodes: [
        { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-01-20' },
        { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-02-20' },
        { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
        { nodeKey: 'node_4_17', status: 'in_progress', plannedEnd: '2026-06-25', actualEnd: null },
        { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
        { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
      ],
    });

    const project = makePlanProject('PRJ-RACE-1', '首屏竞态锁版本保护项目', {
      gradeLabel: '部门级',
      summary: v3Summary,
    });

    const planSnapshot: RdSnapshotResponse = {
      today: '2026-06-20',
      fetchedAt: '2026-06-20T08:00:00.000Z',
      sourceStatus: 'live',
      projects: [project],
      roadmap: [],
      workflows: {
        [project.id]: { stages: ['立项', '概念', '计划', '开发', '验证', '发布'], hidden_dummy: 0, nodes: [] },
      },
    };

    let resolveInitialGet: ((value: any) => void) | null = null;
    let getCalls = 0;
    const updatePayloads: any[] = [];
    const baseApi = makeMockApiClient(vi.fn());
    const v4Payload = {
      data: {
        data: {
          projectId: project.id,
          lockVersion: 4,
          projectGradeLabel: '部门级',
          planCompletionRate: v4Summary.rate,
          warningLevel: v4Summary.warningLevel,
          planCompletionSummary: v4Summary,
          stageBaselines: v4Summary.stageBaselines,
          changes: [],
        },
      },
    };
    const api = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
        if (cfg.url.includes('ipdStageBaselineGet')) {
          getCalls += 1;
          if (getCalls === 1) {
            return await new Promise((resolve) => {
              resolveInitialGet = resolve;
            });
          }
          return v4Payload;
        }
        if (cfg.url.includes('ipdStageBaselineUpdate')) {
          updatePayloads.push(cfg.data);
          if (cfg.data.expectedLockVersion !== 4) {
            const err: any = new Error('项目已更新，请刷新后重试');
            err.response = { status: 409, data: { code: 'VERSION_CONFLICT', message: '项目已更新，请刷新后重试' } };
            throw err;
          }
          return {
            data: {
              data: {
                projectId: project.id,
                lockVersion: 5,
                projectGradeLabel: '部门级',
                planCompletionRate: v5Summary.rate,
                warningLevel: v5Summary.warningLevel,
                planCompletionSummary: v5Summary,
                stageBaselines: v5Summary.stageBaselines,
                change: {
                  id: 903,
                  stageKey: cfg.data.stageKey,
                  actorUserId: '101',
                  actorRole: 'pmo',
                  createdAt: '2026-06-20T09:10:00.000Z',
                  reason: cfg.data.reason,
                  approved: false,
                  unapprovedChangeAnomaly: false,
                  before: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-07-10', actualEnd: null, lockVersion: 4, planCompletionRate: v4Summary.rate, score: 100 },
                  after: { stageKey: 'develop', nodeKey: 'node_4_17', plannedEnd: '2026-06-25', actualEnd: null, lockVersion: 5, planCompletionRate: v5Summary.rate, score: 100 },
                },
              },
            },
          };
        }
        return baseApi.request(cfg);
      }),
    };

    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={project.id}
          snapshot={planSnapshot}
          apiClient={api as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    fireEvent.click(container.querySelector('[data-project-tab-group="plan"]')!);
    await waitFor(() => expect(getCalls).toBe(1));

    // Open edit dialog BEFORE initial ipdStageBaselineGet resolves -> form is bound to snapshot v3
    fireEvent.click(container.querySelector('[data-edit-stage-baseline="develop"]')!);
    await screen.findByText('维护「开发」阶段基线');
    const plannedInput = screen.getByLabelText('阶段计划完成时间') as HTMLInputElement;
    expect(plannedInput.value).toBe('2026-07-01');

    // Background initial baseline fetch now returns v4 (another user updated plannedEnd to 2026-07-10)
    resolveInitialGet!(v4Payload);
    await waitFor(() => {
      expect(container.querySelector('[data-plan-stage-row="develop"]')?.textContent).toContain('2026-07-10');
    });

    // User saves from stale v3 form -> must send expectedLockVersion: 3 and hit 409 conflict instead of silently overwriting v4
    fireEvent.change(plannedInput, { target: { value: '2026-06-25' } });
    fireEvent.change(screen.getByLabelText('阶段基线变更原因'), { target: { value: '提前锁定开发完成日' } });
    fireEvent.click(screen.getByRole('button', { name: '保存基线' }));

    await waitFor(() => expect(updatePayloads).toHaveLength(1));
    expect(updatePayloads[0].expectedLockVersion).toBe(3);
    await screen.findByRole('button', { name: '刷新最新' });

    // After explicit refresh, form lockVersion advances to 4 and saving succeeds
    fireEvent.click(screen.getByRole('button', { name: '刷新最新' }));
    await waitFor(() => {
      expect((screen.getByRole('button', { name: '保存基线' }) as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: '保存基线' }));

    await waitFor(() => expect(updatePayloads).toHaveLength(2));
    expect(updatePayloads[1].expectedLockVersion).toBe(4);
    expect(updatePayloads[1].plannedEnd).toBe('2026-06-25');
  });

  it('waits for initial baseline load before allowing edit when project snapshot has no reliable lockVersion', async () => {
    const v4Summary = buildSampleSummary();
    const project = makePlanProject('PRJ-NO-LOCK', '无快照锁版本项目', {
      gradeLabel: '部门级',
      summary: v4Summary,
    });
    delete project.lockVersion;

    const planSnapshot: RdSnapshotResponse = {
      today: '2026-06-20',
      fetchedAt: '2026-06-20T08:00:00.000Z',
      sourceStatus: 'live',
      projects: [project],
      roadmap: [],
      workflows: {
        [project.id]: { stages: ['立项', '概念', '计划', '开发', '验证', '发布'], hidden_dummy: 0, nodes: [] },
      },
    };

    let resolveInitialGet: ((value: any) => void) | null = null;
    const baseApi = makeMockApiClient(vi.fn());
    const api = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
        if (cfg.url.includes('ipdStageBaselineGet')) {
          return await new Promise((resolve) => {
            resolveInitialGet = resolve;
          });
        }
        return baseApi.request(cfg);
      }),
    };

    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={project.id}
          snapshot={planSnapshot}
          apiClient={api as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    fireEvent.click(container.querySelector('[data-project-tab-group="plan"]')!);
    const editBtn = container.querySelector<HTMLButtonElement>('[data-edit-stage-baseline="develop"]')!;
    expect(editBtn.disabled).toBe(true);

    resolveInitialGet!({
      data: {
        data: {
          projectId: project.id,
          lockVersion: 4,
          projectGradeLabel: '部门级',
          planCompletionRate: v4Summary.rate,
          warningLevel: v4Summary.warningLevel,
          planCompletionSummary: v4Summary,
          stageBaselines: v4Summary.stageBaselines,
          changes: [],
        },
      },
    });

    await waitFor(() => expect(editBtn.disabled).toBe(false));
  });

  it('Item #1323 Batch B: renders 一级计划 badges for 5 milestones, 已完成 stage status including charter, baseline actualEnd override on formal review rows, hides baseline edit for non-PMO members, and saves node schedule in drawer', async () => {
    const initialSummary = calculatePlanCompletionRate({
      asOf: '2026-06-20',
      scheduledStart: '2026-01-01',
      stage: 'develop',
      baselines: {
        concept: { actualEnd: '2026-02-18' },
      },
      nodes: [
        { nodeKey: 'node_1_13', status: 'passed', plannedEnd: '2026-01-20', actualEnd: '2026-12-18' },
        { nodeKey: 'node_2_17', status: 'passed', plannedEnd: '2026-02-20', actualEnd: '2026-12-18' },
        { nodeKey: 'node_3_22', status: 'passed', plannedEnd: '2026-04-01', actualEnd: '2026-04-15' },
        { nodeKey: 'node_4_17', status: 'in_progress', plannedEnd: '2026-07-01', actualEnd: null },
        { nodeKey: 'node_5_24', status: 'not_started', plannedEnd: '2026-08-15', actualEnd: null },
        { nodeKey: 'node_6_15', status: 'not_started', plannedEnd: '2026-09-30', actualEnd: null },
      ],
    });

    const project = makePlanProject('PRJ-1323-B', '重匹配计划排期项目', {
      gradeLabel: '部门级',
      summary: initialSummary,
    });
    project.source = 'meegle';
    project.templateKey = 'ipd_product_dev_flow_20260923';

    const nodes: WorkflowNode[] = [
      ...DECISION_REVIEW_NODE_KEYS.map((nodeKey, idx) => ({
        k: nodeKey,
        n: `里程碑 ${nodeKey}`,
        pk: '',
        st: ['立项', '概念', '计划', '计划', '开发', '开发', '验证', '验证', '验证', '发布', '发布'][idx]!,
        bd: 'gate' as const,
        s: idx < 4 ? ('finished' as const) : ('not_started' as const),
        g: 1,
        t: nodeKey.replace(/^node_/, '').replaceAll('_', '.'),
        rl: 'PDT经理',
        ow: ['评审人A'],
        es: '2026-02-01',
        ef: '2026-02-20',
        as: null,
        af: idx < 2 ? '2026-12-18' : idx < 4 ? '2026-04-15' : null,
        du: 19,
        dl: 0,
        sp: 0,
        rc: 0,
        rf: 0,
        dv: [],
        pr: [],
        nx: [],
      })),
      {
        k: 'node_4_2',
        n: '硬件原理图设计',
        pk: '',
        st: '开发',
        bd: 'eng',
        s: 'doing',
        g: 0,
        t: '4.2',
        rl: '硬件工程师',
        ow: ['硬件甲'],
        es: '2026-05-01',
        ef: '2026-05-15',
        as: null,
        af: null,
        du: 14,
        dl: 0,
        sp: 0,
        rc: 0,
        rf: 0,
        dv: [],
        pr: [],
        nx: [],
      },
    ];

    const planSnapshot: RdSnapshotResponse = {
      today: '2026-06-20',
      fetchedAt: '2026-06-20T08:00:00.000Z',
      sourceStatus: 'live',
      projects: [project],
      roadmap: [],
      workflows: {
        [project.id]: { stages: ['立项', '概念', '计划', '开发', '验证', '发布'], hidden_dummy: 0, nodes },
      },
    };

    let currentNodeState = {
      plannedStart: '2026-05-01',
      plannedEnd: '2026-05-15',
      actualEnd: null as string | null,
      ownerRole: '硬件工程师',
      ownerName: '硬件甲',
      lockVersion: 2,
    };
    const nodeUpdatePayloads: any[] = [];
    const baseApi = makeMockApiClient(vi.fn());
    const api = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: any }) => {
        if (cfg.url.includes('ipdStageBaselineGet')) {
          return {
            data: {
              data: {
                projectId: project.id,
                lockVersion: 3,
                projectGradeLabel: '部门级',
                planCompletionRate: initialSummary.rate,
                warningLevel: initialSummary.warningLevel,
                planCompletionSummary: initialSummary,
                stageBaselines: initialSummary.stageBaselines,
                changes: [],
              },
            },
          };
        }
        if (cfg.url.includes('ipdProjectDetail')) {
          return {
            data: {
              data: {
                project: {
                  workItemId: project.id,
                  name: project.n,
                  source: 'meegle',
                  templateKey: 'ipd_product_dev_flow_20260923',
                  stage: 'develop',
                  status: 'open',
                  lockVersion: 3,
                },
                nodes: [
                  {
                    projectWorkItemId: project.id,
                    nodeKey: 'node_4_2',
                    code: '4.2',
                    name: '硬件原理图设计',
                    stageKey: 'develop',
                    stageLabel: '开发',
                    laneKey: 'eng',
                    nodeType: 'activity',
                    status: 'in_progress',
                    source: 'native',
                    ownerRole: currentNodeState.ownerRole,
                    ownerName: currentNodeState.ownerName,
                    isTailoredOut: false,
                    plannedStart: currentNodeState.plannedStart,
                    plannedEnd: currentNodeState.plannedEnd,
                    actualStart: null,
                    actualEnd: currentNodeState.actualEnd,
                    progressDone: 0,
                    progressTotal: 0,
                    lockVersion: currentNodeState.lockVersion,
                    deliverables: [],
                    criteria: [],
                  },
                ],
                availableArtifacts: [],
              },
            },
          };
        }
        if (cfg.url.includes('ipdNodeUpdate')) {
          nodeUpdatePayloads.push(cfg.data);
          currentNodeState = {
            plannedStart: cfg.data.plannedStart ?? currentNodeState.plannedStart,
            plannedEnd: cfg.data.plannedEnd ?? currentNodeState.plannedEnd,
            actualEnd: cfg.data.actualEnd !== undefined ? cfg.data.actualEnd : currentNodeState.actualEnd,
            ownerRole: cfg.data.ownerRole ?? currentNodeState.ownerRole,
            ownerName: cfg.data.ownerName !== undefined ? cfg.data.ownerName : currentNodeState.ownerName,
            lockVersion: currentNodeState.lockVersion + 1,
          };
          return {
            data: {
              data: {
                node: {
                  projectWorkItemId: project.id,
                  nodeKey: cfg.data.nodeKey,
                  ...currentNodeState,
                },
              },
            },
          };
        }
        return baseApi.request(cfg);
      }),
    };

    injectAllWorkbenchApiClients(api as any);
    setIpdApiClient(api as any);
    setIpdOpsApiClient(api as any);

    // Render as non-PMO normal member (canWriteWorkbench=true, canFreezeBaseline=false)
    const { container } = render(
      <WithWorkbenchRole role="rd_member">
        <div className="sw-workbench-root sw-rd-root cry-rd-root">
          <ProjectDetailPage
            projectId={project.id}
            snapshot={planSnapshot}
            apiClient={api as any}
            currentUser={{ id: '201', isAdmin: false }}
            canWrite
            onBack={vi.fn()}
            onSwitchProject={vi.fn()}
            onNavigateToPlm={vi.fn()}
          />
        </div>
      </WithWorkbenchRole>,
    );

    fireEvent.click(container.querySelector('[data-project-tab-group="plan"]')!);
    await waitFor(() => expect(container.querySelector('[data-project-subview="plan"]')).toBeTruthy());

    // 1. Non-PMO member sees read-only baseline hint and NO 维护基线 buttons (no 403 misclick)
    expect(container.querySelector('[data-baseline-readonly-hint="true"]')?.textContent).toBe(
      '阶段基线由 PMO 或管理员维护',
    );
    expect(container.querySelectorAll('[data-edit-stage-baseline]')).toHaveLength(0);

    // 2. Charter stage & completed stages uniformly show 已完成
    expect(container.querySelector('[data-plan-stage-status="charter"]')?.textContent).toBe('已完成');
    expect(container.querySelector('[data-plan-stage-status="concept"]')?.textContent).toBe('已完成');
    expect(container.querySelector('[data-plan-stage-status="plan"]')?.textContent).toBe('已完成');

    // 3. Formal review node_2_17 shows stageBaseline.actualEnd override (2026-02-18) instead of import date 2026-12-18
    expect(container.querySelector('[data-plan-node-actual-end="node_2_17"]')?.textContent).toBe('2026-02-18');

    // 4. 5 level-1 milestones show 一级计划 badge while 6 formal reviews keep 决策评审 badge, all 11 stay in decision_review filter
    fireEvent.click(container.querySelector('[data-plan-filter="decision_review"]')!);
    expect(container.querySelectorAll('[data-plan-node-row]')).toHaveLength(11);
    for (const key of LEVEL1_PLAN_MILESTONE_KEYS) {
      const row = container.querySelector(`[data-plan-node-row="${key}"]`)!;
      expect(row.querySelector('[data-plan-node-badge="level1_plan"]')?.textContent).toBe('一级计划');
    }
    expect(
      container.querySelector('[data-plan-node-row="node_2_17"] [data-plan-node-badge="decision_review"]')?.textContent,
    ).toBe('决策评审');

    // 5. Click schedule trigger on task node 4.2 -> opens drawer with 节点排期与负责人 form and saves via ipdNodeUpdate
    fireEvent.click(container.querySelector('[data-plan-filter="all"]')!);
    fireEvent.click(container.querySelector('[data-plan-schedule-trigger="node_4_2"]')!);

    await screen.findByText('节点排期与负责人');
    expect(screen.getByText('工期：14 天')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('计划完成日期'), { target: { value: '2026-05-25' } });
    expect(screen.getByText('工期：24 天')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('实际完成日期'), { target: { value: '2026-05-22' } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: '硬件乙' } });
    fireEvent.click(screen.getByRole('button', { name: '保存排期' }));

    await waitFor(() => expect(nodeUpdatePayloads).toHaveLength(1));
    expect(nodeUpdatePayloads[0]).toEqual({
      projectId: project.id,
      nodeKey: 'node_4_2',
      expectedLockVersion: 2,
      plannedEnd: '2026-05-25',
      actualEnd: '2026-05-22',
      ownerName: '硬件乙',
    });

    // Plan table refreshes immediately with updated plannedEnd & ownerName
    await waitFor(() => {
      expect(container.querySelector('[data-plan-schedule-trigger="node_4_2"]')?.textContent).toBe('2026-05-25');
      expect(container.querySelector('[data-plan-node-row="node_4_2"]')?.textContent).toContain('硬件乙');
    });
  });
});
