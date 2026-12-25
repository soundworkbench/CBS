// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RdDashboardPolicy } from '../src/shared/adminConfig';
import { setWorkbenchApiClient } from '../src/client/api/workbenchApi';
import { RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { readInitialRoute } from '../src/client/components/workbenchRoutes';
import { RdDashboardPage, type RdDashboardPageProps } from '../src/client/components/RdDashboardPage';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { ReviewsView } from '../src/client/ipd-ops/ReviewsView';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { ScheduleView } from '../src/client/ipd-ops/ScheduleView';
import { TimesheetView } from '../src/client/ipd-ops/TimesheetView';
import { TestMgmtView } from '../src/client/test-mgmt/TestMgmtView';

const DEFAULT_THRESHOLDS: RdDashboardPolicy = {
  planRateOnlyInProgress: true,
  criticalIssueStayDays: 3,
  majorIssueStayDays: 7,
  reviewSignoffOverdueHours: 48,
  riskStaleDays: 14,
  testExitPassRatePct: 95,
  capacityIdlePct: 20,
};

function makeOverviewResponse(productLine?: string, projectScope: 'all' | 'company' = 'all'):
  NonNullable<RdDashboardPageProps['initialData']> {
  const isLineB = productLine === 'LINE_B';
  const allCount = isLineB ? 2 : 78;
  const companyCount = isLineB ? 1 : 11;
  const summary = (total: number) => ({
    total, inProgress: total - 1, maintenance: 1, paused: 0, closed: 0,
    stages: [
      { key: 'charter', label: '立项', count: 1, projects: [] },
      { key: 'concept', label: '概念', count: 0, projects: [] },
      { key: 'plan', label: '计划', count: 0, projects: [] },
      { key: 'develop', label: '开发', count: total - 1, projects: [] },
      { key: 'verify', label: '验证', count: 0, projects: [] },
      { key: 'release', label: '发布', count: 0, projects: [] },
    ],
  });
  return {
    asOf: '2026-12-24',
    thresholds: DEFAULT_THRESHOLDS,
    productLines: [
      { code: 'LINE_A', label: '声学检测线', projectCount: 75 },
      { code: 'LINE_B', label: '振动分析线', projectCount: 2 },
    ],
    projectCount: allCount,
    visibleProjectCount: 78,
    overview: {
      keyProjects: summary(companyCount),
      projects: {
        ...summary(projectScope === 'company' ? companyCount : allCount),
        projectScope, allCount, companyCount, departmentCount: allCount - companyCount,
      },
      planCompletion: {
        overallAvgRate: isLineB ? 76.5 : 82.4,
        companyGradeAvgRate: isLineB ? 72.0 : 80.1,
        departmentGradeAvgRate: isLineB ? 81.0 : 85.2,
        lowestProjects: [
          {
            projectId: isLineB ? 'PRJ-B1' : 'PRJ-A1',
            projectName: isLineB ? '振动仪 V3' : '声学成像仪 V2',
            productLine: isLineB ? '振动分析线' : '声学检测线',
            category: '进行中',
            stage: 'develop',
            projectGradeLabel: '公司级',
            projectManager: '成员1',
            rate: isLineB ? 64.0 : 62.5,
            warningLevel: 'level1',
            currentReview: 'TR4 评审',
            overdueDays: 9,
            mainDelayedReview: { nodeKey: 'TR3', label: 'TR3 评审', overdueDays: 12 },
          },
        ],
      },
      warnings: {
        level1: 1,
        level2: isLineB ? 0 : 1,
        level3: 0,
        projects: [
          {
            projectId: isLineB ? 'PRJ-B1' : 'PRJ-A1',
            projectName: isLineB ? '振动仪 V3' : '声学成像仪 V2',
            productLine: isLineB ? '振动分析线' : '声学检测线',
            category: '进行中',
            stage: 'develop',
            projectGradeLabel: '公司级',
            projectManager: '成员1',
            rate: 62.5,
            warningLevel: 'level1',
            currentReview: 'TR4 评审',
            overdueDays: 9,
            mainDelayedReview: { nodeKey: 'TR3', label: 'TR3 评审', overdueDays: 12 },
          },
          ...(isLineB
            ? []
            : [
                {
                  projectId: 'PRJ-A2',
                  projectName: '声学模组 V1',
                  productLine: '声学检测线',
                  category: '进行中',
                  stage: 'verify',
                  projectGradeLabel: '部门级',
                  projectManager: '成员2',
                  rate: 75.0,
                  warningLevel: 'level2' as const,
                  currentReview: 'TR5 评审',
                  overdueDays: 4,
                  mainDelayedReview: null,
                },
              ]),
        ],
      },
      issues: {
        total: 20,
        closed: 15,
        open: 5,
        inProgress: 5,
        closureRate: 75.0,
        criticalMajor: { total: 8, closed: 5, open: 3, closureRate: 62.5 },
        critical: { total: 3, closed: 2, open: 1, closureRate: 66.7 },
        major: { total: 5, closed: 3, open: 2, closureRate: 60.0 },
        topStays: [
          {
            projectId: 'PRJ-A1',
            issueCode: 'ISS-001',
            severity: 'S0',
            status: 'in_progress',
            stayDays: 5,
            exceededEscalationThreshold: true,
          },
          {
            projectId: 'PRJ-A2',
            issueCode: 'ISS-002',
            severity: 'S1',
            status: 'open',
            stayDays: 9,
            exceededEscalationThreshold: true,
          },
        ],
      },
    },
  };
}

afterEach(() => {
  cleanup();
  setWorkbenchApiClient(null);
  vi.restoreAllMocks();
});

describe('研发看板菜单、路由与主看板交互', () => {
  it('在研发项目分组置顶研发看板，且不改变项目清单既有入口', () => {
    const devGroup = RD_SHELL_DOMAIN.menus.find((m) => m.key === 'dev')!;
    expect(devGroup.children[0]).toEqual({
      key: 'rd-dashboard',
      label: '研发看板',
      path: '/plm/ipd/rd-dashboard',
    });
    expect(devGroup.children[1]).toEqual({
      key: 'projects',
      label: '项目清单',
      path: '/plm/ipd/projects',
    });

    const localDev = NAV_GROUPS.find((g) => g.key === 'dev')!;
    expect(localDev.items[0]).toEqual({
      id: 'rd-dashboard',
      navKey: 'rd-dashboard',
      label: '研发看板',
    });

    expect(readInitialRoute(undefined, { pathname: '/plm/ipd/rd-dashboard', hash: '' }).nav).toBe('rd-dashboard');
    expect(readInitialRoute(undefined, { pathname: '/plm/ipd/dashboard', hash: '' }).nav).toBe('rd-dashboard');
    expect(readInitialRoute(undefined, { pathname: '/plm', hash: '#rd-dashboard' }).nav).toBe('rd-dashboard');
    expect(readInitialRoute(undefined, { pathname: '/plm/ipd/projects', hash: '' }).nav).toBe('projects');
  });

  it('支持动态产品线切换、统计口径提示、预警等级筛选与点击项目跳转', async () => {
    const onOpenProject = vi.fn();
    const onFetchDashboard = vi.fn(async (params: { module?: string; productLine?: string }) =>
      makeOverviewResponse(params.productLine),
    );

    render(<RdDashboardPage onOpenProject={onOpenProject} onFetchDashboard={onFetchDashboard} />);

    await waitFor(() => {
      expect(screen.getByTestId('rd-dashboard-key-projects')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'overview', projectScope: 'all' });
    const planHeader = screen.getByRole('heading', { name: '计划完成率' }).parentElement!;
    expect(within(planHeader).getByTestId('rd-dashboard-rule-hint').textContent).toContain('仅统计进行中项目');
    expect(screen.getAllByText(/仅统计进行中项目/)).toHaveLength(1);
    expect(screen.getByText('截至 2026-12-24').parentElement?.textContent).not.toContain('统计口径');

    // 动态渲染产品线切换标签
    const switcher = screen.getByTestId('rd-dashboard-line-switcher');
    expect(switcher.textContent).toContain('总览');
    expect(switcher.textContent).toContain('声学检测线');
    expect(switcher.textContent).toContain('振动分析线');

    // 4 大板块与阈值徽章
    expect(screen.getByTestId('rd-dashboard-plan-completion').textContent).toContain('82.4%');
    await waitFor(() => {
      expect(screen.getByTestId('rd-dashboard-issues').textContent).toContain('超阈值 ≥3天');
      expect(screen.getByTestId('rd-dashboard-issues').textContent).toContain('超阈值 ≥7天');
    });

    // 预警等级切换筛选
    const warningsBox = screen.getByTestId('rd-dashboard-warnings');
    await waitFor(() => {
      expect(warningsBox.querySelectorAll('[data-warning-project]').length).toBe(2);
    });
    fireEvent.click(within(warningsBox).getByRole('tab', { name: /二级/ }));
    await waitFor(() => {
      expect(warningsBox.querySelectorAll('[data-warning-project]').length).toBe(1);
    });
    expect(warningsBox.textContent).toContain('声学模组 V1');

    // 点击项目名称进入详情
    fireEvent.click(within(screen.getByTestId('rd-dashboard-plan-completion')).getByRole('button', { name: '声学成像仪 V2' }));
    expect(onOpenProject).toHaveBeenCalledWith('PRJ-A1');

    // 切换动态产品线后重新请求并刷新指标
    fireEvent.click(within(switcher).getByRole('tab', { name: /振动分析线/ }));
    await waitFor(() => {
      expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'overview', productLine: 'LINE_B', projectScope: 'all' });
      expect(screen.getByTestId('rd-dashboard-plan-completion').textContent).toContain('76.5%');
    });
  });

  it('总览计入公研及其子线，切换公研标签只缩小项目概况范围', async () => {
    const onFetchDashboard = vi.fn(async ({ productLine }: { productLine?: string }) => {
      const data = makeOverviewResponse();
      const count = productLine === '公研' ? 4 : 82;
      data.totalProjectCount = 82;
      data.productLines[0].projectCount = 76;
      data.productLines.push({ code: '公研', label: '公研', projectCount: 4 });
      data.projectCount = count;
      data.overview.projects = {
        ...data.overview.projects, allCount: count, total: count, companyCount: 1, departmentCount: count - 1,
      };
      return data;
    });
    render(<RdDashboardPage onFetchDashboard={onFetchDashboard} />);
    const total = async () => (await screen.findByText('项目总数')).nextElementSibling?.textContent;
    expect(await total()).toBe('82');
    const globalTab = screen.getByRole('tab', { name: /总览/ });
    expect(globalTab.textContent).toBe('总览82');
    fireEvent.click(screen.getByRole('tab', { name: /公研\s*4/ }));
    expect(onFetchDashboard).toHaveBeenLastCalledWith({ module: 'overview', productLine: '公研', projectScope: 'all' });
    expect(await total()).toBe('4');
    expect(globalTab.textContent).toBe('总览82');
    fireEvent.click(globalTab);
    expect(await total()).toBe('82');
  });

  it('缺少全量字段时，总览使用全部项目数，选中产线后使用各桶之和', async () => {
    const initialData = makeOverviewResponse();
    delete initialData.visibleProjectCount;
    const filtered = makeOverviewResponse('LINE_B');
    delete filtered.visibleProjectCount;
    filtered.productLines.push({ code: '未归类', label: '未归类', projectCount: 1 });
    render(<RdDashboardPage initialData={initialData} onFetchDashboard={async () => filtered} />);
    const globalTab = screen.getByRole('tab', { name: /总览/ });
    expect(globalTab.textContent).toBe('总览78');
    fireEvent.click(screen.getByRole('tab', { name: /振动分析线/ }));
    await screen.findByRole('tab', { name: /未归类/ });
    expect(globalTab.textContent).toBe('总览78');
  });

  it('总览与项目总数一致，切换项目范围和产品线时请求携带两项筛选', async () => {
    const request = vi.fn(async ({ params }) => ({
      data: { data: makeOverviewResponse(params.productLine, params.projectScope) },
    }));
    setWorkbenchApiClient({ request } as any);
    render(<RdDashboardPage />);
    await screen.findByRole('heading', { name: '项目概况' });
    const total = () => screen.getByText('项目总数').nextElementSibling?.textContent;
    const globalTab = screen.getByRole('tab', { name: /总览/ });
    expect(total()).toBe('78');
    expect(within(globalTab).getByText(total()!)).toBeTruthy();
    expect(screen.getByText('公司级 11 · 部门级 67')).toBeTruthy();
    expect(screen.getByRole('button', { name: '全部', pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '仅公司级' }));
    await waitFor(() => expect(total()).toBe('11'));
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      url: 'plmWorkbench:ipdRdDashboard', method: 'get', params: { module: 'overview', projectScope: 'company' },
    }));
    expect(screen.getByRole('button', { name: '仅公司级', pressed: true })).toBeTruthy();
    expect(screen.getByText('开发').nextElementSibling?.textContent).toBe('10');
    expect(globalTab.textContent).toContain('78');
    fireEvent.click(screen.getByRole('tab', { name: /振动分析线/ }));
    await waitFor(() => expect(total()).toBe('1'));
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
      params: { module: 'overview', productLine: 'LINE_B', projectScope: 'company' },
    }));
    expect(screen.getByText('公司级 1 · 部门级 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    await waitFor(() => expect(total()).toBe('2'));
    expect(globalTab.textContent).toContain('78');
  });
});

describe('4 个研发子模块标准「看板」视图页签', () => {
  it('问题缺陷子模块切换到看板后展示关闭率与 ≥3天/≥7天 升级阈值徽章', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 3,
      issues: {
        summary: {
          total: 10,
          closed: 7,
          open: 3,
          inProgress: 3,
          closureRate: 70.0,
          criticalMajor: { total: 4, closed: 2, open: 2, closureRate: 50.0 },
          critical: { total: 2, closed: 1, open: 1, closureRate: 50.0 },
          major: { total: 2, closed: 1, open: 1, closureRate: 50.0 },
        },
        stayRanking: [
          { projectId: 'PRJ-1', issueCode: 'ISS-S0', severity: 'S0', status: 'open', stayDays: 4, exceededEscalationThreshold: true },
          { projectId: 'PRJ-2', issueCode: 'ISS-S1', severity: 'S1', status: 'in_progress', stayDays: 8, exceededEscalationThreshold: true },
        ],
        openByProject: [{ group: 'PRJ-1', count: 2 }],
        openByOwner: [{ group: '成员1', count: 2 }],
      },
    }));

    render(
      <UnifiedIssuesView
        readOnly
        initialData={{
          total: 0,
          openCount: 0,
          criticalOpenCount: 0,
          countsBySource: {},
          countsBySeverity: { S0: 0, S1: 0, S2: 0, S3: 0 },
          items: [],
        }}
        onFetchDashboard={onFetchDashboard}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-issues')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'issues' });
    const board = screen.getByTestId('rd-submodule-board-issues');
    expect(board.textContent).toContain('70.0%');
    expect(board.textContent).toContain('50.0%');
    expect(board.textContent).toContain('超阈值 ≥3天');
    expect(board.textContent).toContain('超阈值 ≥7天');
    expect(board.textContent).toContain('成员1');
  });

  it('阶段评审子模块切换到看板后展示会签超期 >48小时 徽章与近 14 天排期', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 2,
      reviews: {
        summary: { pending: 3, signing: 1, passed: 6, firstPassRate: 83.3 },
        signoffs: [
          {
            projectId: 'PRJ-R1',
            nodeKey: 'TR4',
            plannedEnd: '2026-12-28',
            roundNo: 1,
            reviewers: [{ reviewer: '成员3', stayHours: 56.5, overdue: true }],
            overdue: true,
          },
        ],
        overdueReviews: [
          {
            projectId: 'PRJ-R1',
            nodeKey: 'TR4',
            plannedEnd: '2026-12-28',
            roundNo: 1,
            reviewers: [{ reviewer: '成员3', stayHours: 56.5, overdue: true }],
            overdue: true,
          },
        ],
        upcomingGates: [{ projectId: 'PRJ-R2', nodeKey: 'TR5', plannedEnd: '2026-12-30' }],
      },
    }));

    render(
      <ReviewsView
        initialFlows={{
          total: 0,
          items: [],
          facets: {
            byStage: { 概念: 0, 计划: 0, 开发: 0, 验证: 0, 发布: 0, 试产: 0 },
            byStatus: { not_started: 0, in_progress: 0, pre_review: 0, done: 0, blocked: 0 },
            byApprovalStatus: { none: 0, pending: 0, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
            byVetoStatus: { pass: 0, veto_blocked: 0, pending: 0 },
          },
        }}
        initialCriteria={{
          stages: [],
          totalDeliverables: 0,
          totalCriteria: 0,
          vetoCriteriaCount: 0,
          byStage: [],
          criteria: [],
          deliverables: [],
        }}
        onFetchDashboard={onFetchDashboard}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-reviews')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'reviews' });
    const board = screen.getByTestId('rd-submodule-board-reviews');
    expect(board.textContent).toContain('83.3%');
    expect(board.textContent).toContain('成员3');
    expect(board.textContent).toContain('超期 >48小时');
    expect(board.textContent).toContain('TR5');
  });

  it('项目风险子模块切换到看板后展示高风险超期 >14天 徽章与阶段分布', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 2,
      risks: {
        summary: { total: 6, exposed: 4, mitigated: 2, openHigh: 1 },
        highRisks: [
          { projectId: 'PRJ-K1', riskCode: 'RSK-009', exposureDays: 22, staleDays: 18, overdue: true },
        ],
        byLevelAndStage: [
          { level: 'high', stages: [{ group: 'develop', count: 1 }] },
          { level: 'medium', stages: [{ group: 'verify', count: 3 }] },
          { level: 'low', stages: [] },
        ],
      },
    }));

    render(
      <RisksView
        readOnly
        initialData={{
          total: 0,
          openCount: 0,
          highRiskCount: 0,
          facets: {
            byLevel: { high: 0, medium: 0, low: 0 },
            byStatus: { monitoring: 0, mitigating: 0, triggered: 0, closed: 0 },
            bySourceSystem: { native: 0, meegle: 0 },
          },
          items: [],
        }}
        onFetchDashboard={onFetchDashboard}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-risks')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'risks' });
    const board = screen.getByTestId('rd-submodule-board-risks');
    expect(board.textContent).toContain('RSK-009');
    expect(board.textContent).toContain('超期 >14天');
    expect(board.textContent).toContain('高风险');
  });

  it('研发任务子模块切换到看板后展示逾期与 3 天内到期关键任务及堆积排行', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 2,
      tasks: {
        summary: { total: 12, inProgress: 5, completed: 4, blocked: 1, overdueCount: 2, dueSoonCount: 1 },
        overdue: [
          {
            projectId: 'PRJ-T1',
            taskCode: 'TSK-101',
            priority: 'P0',
            phase: '开发',
            plannedEnd: '2026-12-20',
            remainingDays: -4,
            responsible: '成员4',
          },
        ],
        dueSoon: [
          {
            projectId: 'PRJ-T2',
            taskCode: 'TSK-102',
            priority: 'P1',
            phase: '验证',
            plannedEnd: '2026-12-26',
            remainingDays: 2,
            responsible: '成员5',
          },
        ],
        topByResponsible: [{ group: '成员4', count: 3 }],
        topByStage: [{ group: '开发', count: 4 }],
      },
    }));

    render(
      <TasksWbsView
        readOnly
        initialData={{ total: 0, flat: [], tree: [], summary: { total: 0, todo: 0, inProgress: 0, blocked: 0, done: 0, cancelled: 0 } }}
        onFetchDashboard={onFetchDashboard}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-tasks')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'tasks' });
    const board = screen.getByTestId('rd-submodule-board-tasks');
    expect(board.textContent).toContain('TSK-101');
    expect(board.textContent).toContain('逾期 4 天');
    expect(board.textContent).toContain('TSK-102');
    expect(board.textContent).toContain('剩余 2 天');
    expect(board.textContent).toContain('成员4');
  });

  it('测试验证子模块切换到看板后展示未达准出清单与分阶段通过率', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 2,
      testing: {
        summary: {
          total: 8,
          running: 3,
          passed: 4,
          detectedDefects: 12,
          defectClosureRate: 75.0,
        },
        notReady: [
          {
            projectId: 'PRJ-QA1',
            planCode: 'TP-EVT-01',
            stage: 'EVT',
            reviewDate: '2026-12-28',
            passedCases: 18,
            cases: 20,
            passRate: 90.0,
            openCriticalMajor: 0,
            meetsExit: false,
            nearReview: true,
            status: 'running',
          },
          {
            projectId: 'PRJ-QA2',
            planCode: 'TP-DVT-02',
            stage: 'DVT',
            reviewDate: '2026-12-29',
            passedCases: 19,
            cases: 20,
            passRate: 95.0,
            openCriticalMajor: 2,
            meetsExit: false,
            nearReview: true,
            status: 'running',
          },
        ],
        stages: [
          { stage: 'EVT', passRate: 92.5 },
          { stage: 'DVT', passRate: 96.0 },
          { stage: 'PVT', passRate: 100.0 },
        ],
      },
    }));

    const mockApi = {
      request: vi.fn(async () => ({ data: { data: { items: [], total: 0 } } })),
    };

    render(<TestMgmtView apiClient={mockApi as any} onFetchDashboard={onFetchDashboard} />);

    expect(onFetchDashboard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-testing')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'testing' });

    const board = screen.getByTestId('rd-submodule-board-testing');
    expect(board.textContent).toContain('75.0%');
    expect(board.textContent).toContain('TP-EVT-01');
    expect(board.textContent).toContain('通过率 <95%');
    expect(board.textContent).toContain('TP-DVT-02');
    expect(board.textContent).toContain('存在未闭环高优缺陷');
    expect(board.textContent).toContain('EVT');
    expect(board.textContent).toContain('92.5%');
    expect(board.textContent).toContain('DVT');
    expect(board.textContent).toContain('PVT');
    for (const th of board.querySelectorAll('th')) {
      expect(th.textContent).not.toContain('/');
    }
  });

  it('人员排期子模块切换到看板后展示超载冲突清单与专业组未来 4 周负载矩阵', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 3,
      capacity: {
        summary: {
          participants: 14,
          averageLoadPct: 86.5,
          overloaded: 2,
          idle: 3,
        },
        overloaded: [
          {
            member: '成员A',
            group: 'embedded',
            loadPct: 125.0,
            projects: ['PRJ-1', 'PRJ-2'],
            overloaded: true,
            idle: false,
          },
        ],
        conflicts: [
          {
            member: '成员A',
            group: 'embedded',
            loadPct: 125.0,
            projects: ['PRJ-1', 'PRJ-2'],
            overloaded: true,
            idle: false,
          },
          {
            member: '成员B',
            group: 'software',
            loadPct: 85.0,
            projects: ['PRJ-1', 'PRJ-3'],
            overloaded: false,
            idle: false,
          },
        ],
        matrix: [
          {
            group: 'embedded',
            loads: [
              { week: '2026-12-21', loadPct: 118.0 },
              { week: '2026-12-28', loadPct: 92.0 },
              { week: '2027-01-04', loadPct: 45.0 },
              { week: '2027-01-11', loadPct: 70.0 },
            ],
          },
        ],
      },
    }));

    render(
      <ScheduleView
        initialData={{
          startDate: '2026-12-21',
          groupBy: 'member',
          weeks: [],
          rows: [],
          summary: { totalRows: 0, normalCells: 0, fullCells: 0, overloadCells: 0, peakUtilizationPct: 0 },
        }}
        onFetchDashboard={onFetchDashboard}
      />,
    );

    expect(onFetchDashboard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-capacity')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'capacity' });

    const board = screen.getByTestId('rd-submodule-board-capacity');
    expect(board.textContent).toContain('86.5%');
    expect(board.textContent).toContain('成员A');
    expect(board.textContent).toContain('超载且多项目冲突');
    expect(board.textContent).toContain('成员B');
    expect(board.textContent).toContain('多项目冲突');
    expect(board.textContent).toContain('嵌入式组');
    expect(board.querySelector('[data-capacity-cell="embedded:2026-12-21"]')?.getAttribute('data-load-band')).toBe('overload');
    expect(board.querySelector('[data-capacity-cell="embedded:2027-01-04"]')?.getAttribute('data-load-band')).toBe('idle');
    for (const th of board.querySelectorAll('th')) {
      expect(th.textContent).not.toContain('/');
    }
  });

  it('研发工时子模块切换到看板后展示覆盖率、项目与产线工时占比及连续未填报提醒', async () => {
    const onFetchDashboard = vi.fn(async () => ({
      asOf: '2026-12-24',
      thresholds: DEFAULT_THRESHOLDS,
      productLines: [],
      projectCount: 2,
      timesheets: {
        scope: 'projects' as const,
        weekStart: '2026-12-21',
        summary: {
          expected: 20,
          submitted: 17,
          coverageRate: 85.0,
          totalHours: 612.5,
          missingCount: 3,
          dueDate: '2026-12-23',
        },
        byProject: [
          { group: 'PRJ-A1', hours: 360, sharePct: 58.8 },
          { group: 'PRJ-B1', hours: 252.5, sharePct: 41.2 },
        ],
        byProductLine: [
          { group: '声学检测线', hours: 360, sharePct: 58.8 },
          { group: '振动分析线', hours: 252.5, sharePct: 41.2 },
        ],
        reminders: [
          { member: '成员X', department: '嵌入式组', missingDays: 3 },
          { member: '成员Y' },
        ],
      },
    }));

    render(
      <TimesheetView
        readOnly
        initialList={{ total: 0, workHours: 0, transitHours: 0, totalHours: 0, onsiteEligibleCount: 0, items: [] }}
        initialSummary={{
          period: 'week',
          startDate: '2026-12-21',
          endDate: '2026-12-27',
          totalHours: 0,
          workHours: 0,
          transitHours: 0,
          onsiteEligibleCount: 0,
          onsiteEligibleDays: 0,
          byProject: [],
          byDepartment: [],
        }}
        onFetchDashboard={onFetchDashboard}
      />,
    );

    expect(onFetchDashboard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('rd-submodule-board-timesheets')).toBeTruthy();
    });
    expect(onFetchDashboard).toHaveBeenCalledWith({ module: 'timesheets' });

    const board = screen.getByTestId('rd-submodule-board-timesheets');
    expect(board.textContent).toContain('85.0%');
    expect(board.textContent).toContain('612.5 h');
    expect(board.textContent).toContain('PRJ-A1');
    expect(board.textContent).toContain('58.8%');
    expect(board.textContent).toContain('声学检测线');
    expect(board.textContent).toContain('成员X');
    expect(board.textContent).toContain('连续 3 天未填');
    expect(board.textContent).toContain('成员Y');
    expect(board.textContent).toContain('连续未填报');
    for (const th of board.querySelectorAll('th')) {
      expect(th.textContent).not.toContain('/');
    }
  });
});
