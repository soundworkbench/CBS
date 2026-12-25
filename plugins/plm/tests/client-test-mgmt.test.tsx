// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption, inspectOptions } from './rd-select';
import { RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { prefetchSidebarItem, resolveNavItemPath } from '../src/client/api/prefetch';
import { clearSwrCache, getCached, prefetchSwrRoute } from '../src/client/api/routeCache';
import {
  buildCoverageReportCsv,
  createTestMgmtApi,
  setTestMgmtApiClient,
  TestMgmtView,
} from '../src/client/test-mgmt/testMgmtBundle';
import {
  TestCaseCreateSchema,
  TestCasesBatchDeleteSchema,
  TestCasesBatchMoveSchema,
  TestCaseUpdateSchema,
  TestPlanAddCasesSchema,
  TestPlanArchiveSchema,
  TestPlanCreateSchema,
  TestPlanRoundCreateSchema,
  TestPlanRunCreateIssueSchema,
  TestPlanRunRecordSchema,
  TestPlanUpdateSchema,
  TestSuiteCreateSchema,
  TestSuiteUpdateSchema,
} from '../src/server/test-mgmt/types';

const TEST_MGMT_DIR = resolve(__dirname, '../src/client/test-mgmt');

const REVIEW_NODES = [
  { projectId: 'PRJ-01', nodeKey: 'gate_tr4a', nodeCode: 'TR4A', nodeName: 'DVT 准出评审' },
  { projectId: 'PRJ-01', nodeKey: 'gate_tr5', nodeCode: 'TR5', nodeName: 'TR5 样机评审' },
  { projectId: 'PRJ-02', nodeKey: 'gate_tr6', nodeCode: 'TR6', nodeName: 'TR6 量产评审' },
];

function createMockApiClient(overrides?: {
  plans?: any[];
  suites?: any[];
  cases?: any[];
  runs?: any[];
  history?: any[];
  coverage?: any;
}) {
  const plans = overrides?.plans ?? [
    {
      id: 101,
      planCode: 'TP-2026-001',
      name: '样机 DVT 综合验证',
      projectId: 'PRJ-01',
      projectName: '声学成像仪二代',
      stage: 'DVT',
      testType: '硬件型式试验',
      ownerName: '测试工程师A',
      status: 'in_progress',
      targetReviewNode: 'TR4A / DVT 准出评审',
      reviewBound: false,
      stats: { total: 3, executed: 2, pass: 1, fail: 1, block: 0, untested: 1, retest: 0, passRate: 33 },
      updatedAt: '2026-12-16',
      lockVersion: 1,
    },
    {
      id: 102,
      planCode: 'TP-2026-002',
      name: '便携数采 PVT 准出测试',
      projectId: 'PRJ-02',
      projectName: '便携数采仪',
      stage: 'PVT',
      testType: '量产准出',
      ownerName: '测试工程师B',
      status: 'completed',
      targetReviewNode: 'TR6 / PVT 量产准出',
      reviewBound: true,
      stats: { total: 2, executed: 2, pass: 2, fail: 0, block: 0, untested: 0, retest: 0, passRate: 100 },
      updatedAt: '2026-12-15',
      lockVersion: 2,
    },
  ];

  const suites = overrides?.suites ?? [
    { id: 1, name: '声学性能通用库', productLine: '成像仪', description: '频响与定位标准', caseCount: 2, sortOrder: 1 },
    { id: 2, name: '防爆与安规标准', productLine: '通用', description: '温升与防护测试', caseCount: 1, sortOrder: 2 },
  ];

  const cases = overrides?.cases ?? [
    {
      id: 201,
      caseCode: 'TC-001',
      suiteId: 1,
      suiteName: '声学性能通用库',
      title: '阵列 2kHz-65kHz 频响平坦度校验',
      priority: 'P0',
      caseType: '声学性能',
      precondition: '半消声室本底噪声 <= 18 dBA',
      steps: [{ no: 1, action: '发射扫频标准声源', expected: '灵敏度离散度 <= ±1.5 dB' }],
      linkedReqCodes: ['REQ-001'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-15',
      lockVersion: 1,
    },
    {
      id: 202,
      caseCode: 'TC-002',
      suiteId: 2,
      suiteName: '防爆与安规标准',
      title: '外壳满载表面温升与电池保护验证',
      priority: 'P0',
      caseType: '防爆与安规',
      precondition: '环境温度 50℃ 恒温箱稳定 2 小时',
      steps: [
        { no: 1, action: '模拟电芯短路监测限流保护', expected: '5ms 内切断' },
        { no: 2, action: '满载运行 120 分钟测温', expected: '外壳最高温度 <= 62℃' },
      ],
      linkedReqCodes: ['REQ-002'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-16',
      lockVersion: 1,
    },
  ];

  const runs = overrides?.runs ?? [
    {
      id: 301,
      planId: 101,
      caseId: 201,
      caseCode: 'TC-001',
      title: '阵列 2kHz-65kHz 频响平坦度校验',
      suiteName: '声学性能通用库',
      priority: 'P0',
      caseType: '声学性能',
      linkedReqCodes: ['REQ-001'],
      precondition: '半消声室本底噪声 <= 18 dBA',
      steps: [{ no: 1, action: '发射扫频标准声源', expected: '灵敏度离散度 <= ±1.5 dB' }],
      result: 'pass',
      retestRequired: false,
      actualNote: '实测 ±1.1 dB，达标',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    },
    {
      id: 302,
      planId: 101,
      caseId: 202,
      caseCode: 'TC-002',
      title: '外壳满载表面温升与电池保护验证',
      suiteName: '防爆与安规标准',
      priority: 'P0',
      caseType: '防爆与安规',
      linkedReqCodes: ['REQ-002'],
      precondition: '环境温度 50℃ 恒温箱稳定 2 小时',
      steps: [
        { no: 1, action: '模拟电芯短路监测限流保护', expected: '5ms 内切断' },
        { no: 2, action: '满载运行 120 分钟测温', expected: '外壳最高温度 <= 62℃' },
      ],
      result: 'fail',
      retestRequired: false,
      actualNote: '运行 94 分钟外壳测得 66.8℃，触发过温告警',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    },
    {
      id: 303,
      planId: 101,
      caseId: 203,
      caseCode: 'TC-003',
      title: '弱网 15% 丢包断点续传压测',
      suiteName: '固件与通信',
      priority: 'P1',
      caseType: '软件回归',
      linkedReqCodes: ['REQ-003'],
      precondition: '弱网模拟 15% 丢包',
      steps: [{ no: 1, action: '上传 20 份巡检报告', expected: '30 秒内自动续传成功' }],
      result: 'fail',
      retestRequired: true,
      actualNote: '缺陷已修复，等待复测',
      linkedIssueCode: 'ISS-409',
      linkedIssueStatus: 'closed',
      lockVersion: 2,
    },
  ];

  const history = overrides?.history ?? [
    {
      id: 401,
      planId: 101,
      planName: '样机 DVT 综合验证',
      result: 'fail',
      executedBy: '测试工程师A',
      executedAt: '2026-12-16',
      actualNote: '测得 66.8℃',
    },
  ];

  const coverage = overrides?.coverage ?? {
    kpis: {
      activePlans: 1,
      totalPlans: 2,
      completedPlans: 1,
      overallPassRate: 60.0,
      passedRuns: 3,
      totalRuns: 5,
      reqCoverageRate: 66.7,
      coveredRequirements: 2,
      totalRequirements: 3,
      openIssuesFromTests: 1,
    },
    rtm: [
      {
        reqId: 'REQ-001',
        reqCode: 'REQ-001',
        title: '阵列 2-65kHz 平坦度与波束定位',
        projectId: 'PRJ-01',
        projectName: '声学成像仪二代',
        linkedCaseCount: 2,
        latestResult: 'pass',
        linkedIssues: [],
        coverageStatus: 'passed',
        latestPlanId: 101,
      },
      {
        reqId: 'REQ-002',
        reqCode: 'REQ-002',
        title: '本安防爆外壳温升与短路保护',
        projectId: 'PRJ-01',
        projectName: '声学成像仪二代',
        linkedCaseCount: 1,
        latestResult: 'fail',
        linkedIssues: ['ISS-409'],
        coverageStatus: 'open_loop',
        latestPlanId: 101,
      },
      {
        reqId: 'REQ-004',
        reqCode: 'REQ-004',
        title: '气体泄漏量估算与损耗核算',
        projectId: 'PRJ-01',
        projectName: '声学成像仪二代',
        linkedCaseCount: 0,
        latestResult: 'uncovered',
        linkedIssues: [],
        coverageStatus: 'uncovered',
        latestPlanId: null,
      },
    ],
    total: 3,
  };

  const request = vi.fn(async (cfg: { url: string; method?: string; params?: any; data?: any }) => {
    const action = cfg.url.replace(/^plmWorkbench:/, '');
    if (action === 'testPlansList') return { data: { data: { items: plans, total: plans.length, page: 1, pageSize: 20 } } };
    if (action === 'testPlanCreate') {
      const created = {
        id: 199,
        planCode: 'TP-2026-199',
        name: cfg.data.name,
        projectId: cfg.data.projectId ?? '',
        projectName: cfg.data.projectName ?? '声学成像仪二代',
        stage: cfg.data.stage ?? 'DVT',
        testType: cfg.data.testType ?? '硬件型式试验',
        ownerName: cfg.data.ownerName ?? '—',
        status: 'in_progress',
        targetReviewNode: cfg.data.targetReviewNode ?? '',
        reviewBound: false,
        stats: { total: 0, executed: 0, pass: 0, fail: 0, block: 0, untested: 0, retest: 0, passRate: 0 },
        updatedAt: '2026-12-16',
        lockVersion: 1,
      };
      plans.unshift(created);
      return { data: { data: { plan: created } } };
    }
    if (action === 'testPlanUpdate') {
      const target = plans.find((p) => String(p.id) === String(cfg.data.id));
      const key = cfg.data.reviewGateKey;
      const node = REVIEW_NODES.find((n) => n.nodeKey === key && n.projectId === target?.projectId);
      // Same contract as the server: an unmatched node is a 400 with a precise reason.
      if (key && !node) {
        throw Object.assign(new Error('Request failed with status code 400'), {
          response: { status: 400, data: { code: 'REVIEW_GATE_NOT_MATCHED', message: `目标评审节点「${key}」未匹配到本项目的有效评审节点` } },
        });
      }
      if (target) {
        Object.assign(target, cfg.data, {
          lockVersion: (target.lockVersion ?? 1) + 1,
          ...(node && { reviewBound: true, reviewNodeName: node.nodeName }),
        });
      }
      return { data: { data: { plan: target ?? cfg.data } } };
    }
    if (action === 'ipdReviewFlowsList') {
      const items = REVIEW_NODES.filter((n) => n.projectId === cfg.params?.projectId);
      return { data: { data: { items, total: items.length } } };
    }
    if (action === 'testPlanAddCases') {
      return { data: { data: { addedCount: cfg.data.caseIds?.length ?? 0 } } };
    }
    if (action === 'testSuitesList') return { data: { data: { items: suites, total: suites.length } } };
    if (action === 'testSuiteCreate') {
      const created = { id: 99, name: cfg.data.name, productLine: cfg.data.productLine ?? '', description: cfg.data.description ?? '', caseCount: 0, sortOrder: 99 };
      suites.push(created);
      return { data: { data: { suite: created } } };
    }
    if (action === 'testCasesList') return { data: { data: { items: cases, total: cases.length, page: 1, pageSize: 50 } } };
    if (action === 'testCaseCreate') {
      const created = {
        id: 299,
        caseCode: 'TC-299',
        suiteId: cfg.data.suiteId ?? null,
        suiteName: cfg.data.suiteName ?? '声学性能通用库',
        title: cfg.data.title,
        priority: cfg.data.priority ?? 'P0',
        caseType: cfg.data.caseType ?? '声学性能',
        precondition: cfg.data.precondition ?? '',
        steps: cfg.data.steps ?? [],
        linkedReqCodes: cfg.data.linkedReqCodes ?? [],
        updatedAt: '2026-12-16',
        lockVersion: 1,
      };
      cases.unshift(created);
      return { data: { data: { testCase: created } } };
    }
    if (action === 'testCaseHistory') return { data: { data: { items: history, total: history.length } } };
    if (action === 'testPlanRunsList') {
      const plan = plans.find((p) => String(p.id) === String(cfg.params?.planId));
      return { data: { data: { plan, items: runs, total: runs.length } } };
    }
    if (action === 'testPlanRunRecord') {
      const target = runs.find((r) => String(r.id) === String(cfg.data.runId));
      const updated = {
        ...(target ?? { id: cfg.data.runId }),
        result: cfg.data.result,
        actualNote: cfg.data.actualNote ?? target?.actualNote ?? '',
        retestRequired: cfg.data.result === 'pass' ? false : Boolean(target?.retestRequired),
        lockVersion: ((target?.lockVersion ?? 1) + 1),
      };
      if (target) Object.assign(target, updated);
      return { data: { data: { run: updated } } };
    }
    if (action === 'testPlanRunCreateIssue') {
      const target = runs.find((r) => String(r.id) === String(cfg.data.runId));
      const issueCode = 'ISS-912';
      if (target) {
        target.linkedIssueCode = issueCode;
        target.linkedIssueStatus = 'open';
      }
      return { data: { data: { run: target, issueCode, issueId: 912 } } };
    }
    if (action === 'testCoverageReport') return { data: { data: coverage } };
    if (action === 'ipdEmployeeDirectory') {
      return {
        data: {
          data: {
            items: [
              { userId: 'u-alice', name: '张测试', departmentName: '质量工程部' },
              { userId: 'u-bob', name: '李固件', departmentName: '嵌入式研发部' },
            ],
            total: 2,
            source: 'directory',
          },
        },
      };
    }
    if (action === 'testPlanRoundsList') {
      return {
        data: {
          data: {
            planId: Number(cfg.params?.planId ?? 101),
            currentRound: 2,
            total: 2,
            items: [
              {
                id: 1,
                planId: 101,
                roundNo: 1,
                name: '第 1 轮',
                scope: 'all',
                changeNote: '首轮摸底',
                hwVersion: 'HW-V1.0',
                fwVersion: 'FW-1.0.0',
                swVersion: 'SW-2.0.0',
                startedAt: '2026-12-10T00:00:00Z',
                createdBy: 'u-alice',
                summary: { totalCases: 3, passCount: 1, failCount: 2, blockedCount: 0, retestCount: 0, untestedCount: 0, passRate: 33.3, openDefectCount: 1 },
                diff: [],
              },
              {
                id: 2,
                planId: 101,
                roundNo: 2,
                name: '第 2 轮',
                scope: 'failed_blocked',
                changeNote: '修复温升与弱网缺陷',
                hwVersion: 'HW-V1.1',
                fwVersion: 'FW-1.1.0',
                swVersion: 'SW-2.0.1',
                startedAt: '2026-12-16T00:00:00Z',
                createdBy: 'u-alice',
                summary: { totalCases: 2, passCount: 2, failCount: 0, blockedCount: 0, retestCount: 0, untestedCount: 0, passRate: 100, openDefectCount: 0 },
                diff: [
                  { caseId: 202, caseCode: 'TC-002', from: 'fail', to: 'pass' },
                  { caseId: 203, caseCode: 'TC-003', from: 'fail', to: 'pass' },
                ],
              },
            ],
          },
        },
      };
    }
    if (action === 'testPlanRoundCreate') {
      const target = plans.find((p) => String(p.id) === String(cfg.data.planId));
      const nextRound = (target?.currentRound ?? 1) + 1;
      if (target) {
        target.currentRound = nextRound;
        target.hwVersion = cfg.data.hwVersion ?? target.hwVersion;
        target.fwVersion = cfg.data.fwVersion ?? target.fwVersion;
        target.swVersion = cfg.data.swVersion ?? target.swVersion;
        target.lockVersion = (target.lockVersion ?? 1) + 1;
      }
      return {
        data: {
          data: {
            ok: true,
            planId: cfg.data.planId,
            currentRound: nextRound,
            copiedCount: cfg.data.scope === 'all' ? 3 : 1,
            lockVersion: target?.lockVersion ?? 2,
            round: {
              id: nextRound,
              planId: cfg.data.planId,
              roundNo: nextRound,
              name: cfg.data.name || `第 ${nextRound} 轮`,
              scope: cfg.data.scope,
              changeNote: cfg.data.changeNote ?? '',
              hwVersion: cfg.data.hwVersion ?? '',
              fwVersion: cfg.data.fwVersion ?? '',
              swVersion: cfg.data.swVersion ?? '',
              startedAt: '2026-12-20T00:00:00Z',
              createdBy: 'u-alice',
              summary: { totalCases: 1, passCount: 0, failCount: 0, blockedCount: 0, retestCount: 0, untestedCount: 1, passRate: 0, openDefectCount: 0 },
              diff: [],
            },
          },
        },
      };
    }
    if (action === 'testPlanArchive') {
      const target = plans.find((p) => String(p.id) === String(cfg.data.planId));
      if (target) {
        target.status = cfg.data.restore ? 'in_progress' : 'archived';
        target.archivedAt = cfg.data.restore ? null : '2026-12-20T00:00:00Z';
        target.lockVersion = (target.lockVersion ?? 1) + 1;
      }
      return { data: { data: { plan: target } } };
    }
    if (action === 'testCasesBatchMove') {
      return { data: { data: { ok: true, movedCount: cfg.data.caseIds?.length ?? 0 } } };
    }
    if (action === 'testCasesBatchDelete') {
      return { data: { data: { ok: true, deletedCount: cfg.data.caseIds?.length ?? 0 } } };
    }
    if (action === 'testCasesExport') {
      return { data: new Blob(['PK\x03\x04mock-xlsx'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) };
    }
    return { data: { data: { items: [], total: 0 } } };
  });

  return { request };
}

beforeEach(() => {
  clearSwrCache();
  setTestMgmtApiClient(null);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
  clearSwrCache();
  setTestMgmtApiClient(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Track 2: Native Test Management (开发 → 测试)', () => {
  it('places 2-char 测试 strictly between 问题 and 评审 under 开发, routes /rd/ipd/tests, and warms viewer-scoped SWR cache on prefetch', async () => {
    const devMenu = RD_SHELL_DOMAIN.menus.find((m) => m.key === 'dev')!;
    expect(devMenu.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['rd-dashboard', '研发看板', '/plm/ipd/rd-dashboard'],
      ['projects', '项目清单', '/plm/ipd/projects'],
      ['weekly', '项目周会', '/plm/ipd/weekly'],
      ['tasks', '研发任务', '/plm/ipd/tasks'],
      ['risks', '项目风险', '/plm/ipd/risks'],
      ['issues', '问题缺陷', '/plm/ipd/issues'],
      ['tests', '测试验证', '/plm/ipd/tests'],
      ['reviews', '阶段评审', '/plm/ipd/reviews'],
      ['plan-changes', '计划变更', '/plm/ipd/plan-changes'],
      ['schedule', '人员排期', '/plm/ipd/schedule'],
      ['timesheet', '研发工时', '/plm/ipd/timesheet'],
    ]);

    const localDev = NAV_GROUPS.find((g) => g.key === 'dev')!;
    const testsNavItem = localDev.items.find((i) => i.id === 'tests')!;
    expect(testsNavItem).toEqual({ id: 'tests', navKey: 'tests', label: '测试验证' });
    expect(resolveNavItemPath(testsNavItem)).toBe('/plm/ipd/tests');

    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/tests', hash: '' }).nav).toBe('tests');
    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/tests', hash: '', search: '?tab=cases' })).toMatchObject({
      nav: 'tests',
      queryParams: { tab: 'cases' },
    });
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#tests' }).nav).toBe('tests');
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#ipd-tests' }).nav).toBe('tests');

    const mockApi = createMockApiClient();
    const preload = vi.fn(async () => undefined);
    await prefetchSidebarItem(testsNavItem, {
      userId: 'u-1',
      roles: ['rd_member'],
      client: mockApi as any,
      preload,
    });
    expect(preload).toHaveBeenCalledWith('/plm/ipd/tests');
    expect(getCached('u-1::rd_member', 'test-mgmt:plans:all')).toBeTruthy();
    expect(getCached('u-1::rd_member', 'test-mgmt:suites')).toBeTruthy();

    // Direct prefetchSwrRoute works cleanly too
    clearSwrCache();
    await prefetchSwrRoute('/rd/ipd/tests', { userId: 'u-2', roles: ['rd_viewer'] }, mockApi as any);
    expect(getCached('u-2::rd_viewer', 'test-mgmt:plans:all')).toBeTruthy();
  });

  it('enforces standard padded container (20px 24px 28px), semantic tokens only (zero hex/dashed/--cs-*), text-only segmented tabs, and zero native <select>', async () => {
    const css = readFileSync(resolve(TEST_MGMT_DIR, 'test-mgmt.css'), 'utf8');
    expect(css).toMatch(/\.rd-tm\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(css).not.toMatch(/dashed/i);
    expect(css).not.toMatch(/--cs-/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b/i);

    const mockApi = createMockApiClient();
    const { container } = render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '测试验证' })).toBeTruthy();
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });

    // Style tag injected idempotently via useLayoutEffect
    expect(document.getElementById('swb-rd-test-mgmt-styles')).toBeTruthy();
    expect(container.querySelector('.rd-tm[data-test-mgmt-view="true"]')).toBeTruthy();
    expect(container.querySelector('select')).toBeNull();

    // Text-only segmented tabs (zero SVG icons inside tabs)
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['测试计划', '用例库', '覆盖与报告', '看板']);
    for (const tab of tabs) {
      expect(tab.querySelector('svg')).toBeNull();
    }
  });

  it('supports Tab 1 Plans list, create plan drawer, Execution Runner inline 1-click status toggle with live pass rate, 待复测 badge, and Closed Loop 1 (转问题)', async () => {
    const mockApi = createMockApiClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          projectOptions={[{ projectId: 'PRJ-01', projectName: '声学成像仪二代' }]}
          onToast={onToast}
        />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });

    // 1. Create a new test plan
    fireEvent.click(screen.getByRole('button', { name: '+ 新建计划' }));
    const nameInput = screen.getByLabelText('测试计划名称');
    fireEvent.change(nameInput, { target: { value: '新增 EVT 硬件冒烟计划' } });
    fireEvent.click(screen.getByRole('button', { name: '创建计划' }));

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testPlanCreate' && cfg.data.name === '新增 EVT 硬件冒烟计划',
        ),
      ).toBe(true);
    });

    // 2. Click plan row -> open Full-Screen Plan Execution Runner
    fireEvent.click(screen.getByText('样机 DVT 综合验证'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '样机 DVT 综合验证' })).toBeTruthy();
      expect(screen.getByText('TC-001')).toBeTruthy();
      expect(screen.getByText('TC-002')).toBeTruthy();
      expect(screen.getByText('TC-003')).toBeTruthy();
    });

    // Initial live pass rate: 1 pass / 3 total = 33%, plus 待复测 badge on TC-003 (closed issue)
    expect(document.querySelector('[data-exec-pass-rate="true"]')?.textContent).toBe('33%');
    expect(document.querySelector('[data-retest-badge="true"]')?.textContent).toBe('待复测');

    // 3. Inline 1-click toggle TC-003 -> 通过 -> live pass rate jumps to 67%
    const passBtnFor303 = document.querySelector<HTMLButtonElement>('[data-set-run-result="303:pass"]')!;
    fireEvent.click(passBtnFor303);

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testPlanRunRecord' && cfg.data.runId === 303 && cfg.data.result === 'pass',
        ),
      ).toBe(true);
      expect(document.querySelector('[data-exec-pass-rate="true"]')?.textContent).toBe('67%');
    });

    // 4. Closed Loop 1 (转问题) on failed row TC-002
    const toIssueBtn = document.querySelector<HTMLButtonElement>('[data-create-issue-from-run="302"]')!;
    fireEvent.click(toIssueBtn);

    await waitFor(() => {
      expect(document.querySelector('.rd-tm-drawer-title')?.textContent).toBe('一键提单至「开发 → 问题」');
      expect((screen.getByLabelText('问题标题') as HTMLInputElement).value).toContain('外壳满载表面温升与电池保护验证');
      expect((screen.getByLabelText('实测现象') as HTMLTextAreaElement).value).toContain('66.8℃');
    });

    fireEvent.click(screen.getByRole('button', { name: '确认提单' }));

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testPlanRunCreateIssue' && cfg.data.runId === 302,
        ),
      ).toBe(true);
      expect(screen.getByText('ISS-912')).toBeTruthy();
    });

    // 5. Bind review exit gate. The unmatched legacy text is shown, rejected by the server and never reported as linked.
    const bindBtn = () => document.querySelector<HTMLButtonElement>('[data-bind-review-btn="true"]')!;
    const nodeSelect = screen.getByRole('combobox', { name: '目标评审节点' });
    expect(await inspectOptions(nodeSelect)).toMatchObject([
      { value: '' },
      { value: 'TR4A / DVT 准出评审', label: 'TR4A / DVT 准出评审（历史填写，未匹配）' },
      { value: 'gate_tr4a', label: 'TR4A · DVT 准出评审' },
      { value: 'gate_tr5', label: 'TR5 样机评审' },
    ]);
    fireEvent.click(bindBtn());
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('目标评审节点「TR4A / DVT 准出评审」未匹配到本项目的有效评审节点');
    });
    expect(bindBtn().textContent).toBe('关联评审准出');
    expect(onToast.mock.calls.some(([msg]) => msg.includes('已关联至'))).toBe(false);

    await chooseOption(nodeSelect, 'gate_tr4a');
    fireEvent.click(bindBtn());
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('已关联至「DVT 准出评审」，通过率将实时回传评审台');
    });
    expect(bindBtn().textContent).toBe('已关联评审准出');
    const lastUpdate = mockApi.request.mock.calls.filter(([cfg]) => cfg.url === 'plmWorkbench:testPlanUpdate').at(-1)![0];
    expect(lastUpdate.data).toMatchObject({ id: 101, reviewGateKey: 'gate_tr4a' });

    // 6. Return to Plans list
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-back-to-plans="true"]')!);
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '测试验证' })).toBeTruthy();
    });
  });

  it('offers only the chosen project review nodes on create and reports batch link failures without a false success', async () => {
    const mockApi = createMockApiClient();
    const onToast = vi.fn();
    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          projectOptions={[
            { projectId: 'PRJ-01', projectName: '声学成像仪二代' },
            { projectId: 'PRJ-02', projectName: '便携数采仪' },
          ]}
          onToast={onToast}
        />
      </div>,
    );
    await screen.findByText('样机 DVT 综合验证');

    // Batch: plan 102 holds unmatched legacy text too, so neither may be reported as linked.
    fireEvent.click(screen.getByRole('checkbox', { name: /全选|Column with Header Selection/i }));
    fireEvent.click(await screen.findByRole('button', { name: '批量关联评审' }));
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.stringMatching(/^已关联 0 条，2 条关联失败。.*未匹配到本项目的有效评审节点$/));
    });
    expect(onToast.mock.calls.some(([msg]) => msg.startsWith('已将'))).toBe(false);

    const createCalls = () => mockApi.request.mock.calls.filter(([cfg]) => cfg.url === 'plmWorkbench:testPlanCreate');
    const reviewSelect = () => screen.getByRole<HTMLButtonElement>('combobox', { name: '目标评审准出节点' });
    fireEvent.click(screen.getByRole('button', { name: '+ 新建计划' }));
    await waitFor(() => expect(reviewSelect().disabled).toBe(false));
    await chooseOption(reviewSelect(), 'gate_tr5');

    // Switching project drops the previous choice and loads that project's nodes.
    await chooseOption(screen.getByRole('combobox', { name: '关联项目' }), 'PRJ-02');
    await waitFor(() => expect(reviewSelect().disabled).toBe(false));
    expect(reviewSelect().dataset.value).toBe('');
    expect((await inspectOptions(reviewSelect())).map((o) => o.value)).toEqual(['', 'gate_tr6']);
    await chooseOption(reviewSelect(), 'gate_tr6');
    fireEvent.change(screen.getByLabelText('测试计划名称'), { target: { value: '量产验证计划' } });
    fireEvent.click(screen.getByRole('button', { name: '创建计划' }));
    await waitFor(() => expect(createCalls()).toHaveLength(1));
    expect(createCalls()[0]![0].data).toMatchObject({ projectId: 'PRJ-02', reviewGateKey: 'gate_tr6' });
  });

  it('supports Tab 2 Case Library tree filter, Case Detail drawer with history, and bulk 加入测试计划', async () => {
    const mockApi = createMockApiClient();
    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialTab="cases" />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('TC-001')).toBeTruthy();
      expect(screen.getByText('TC-002')).toBeTruthy();
    });

    // Filter by suite tree
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-suite-node="2"]')!);
    expect(screen.queryByText('TC-001')).toBeNull();
    expect(screen.getByText('TC-002')).toBeTruthy();

    // Open Case Detail Drawer and verify history loaded
    fireEvent.click(screen.getByText('外壳满载表面温升与电池保护验证'));
    await waitFor(() => {
      expect(screen.getByText('结构化步骤与预期结果')).toBeTruthy();
      expect(screen.getByText('历史执行记录')).toBeTruthy();
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    // Select all and bulk add to test plan
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-suite-node="ALL"]')!);
    const rowCheckbox = screen.getByLabelText('选择 阵列 2kHz-65kHz 频响平坦度校验');
    fireEvent.click(rowCheckbox);

    await waitFor(() => {
      expect(document.querySelector('[data-bulk-add-to-plan="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-bulk-add-to-plan="true"]')!);

    await waitFor(() => {
      expect(document.querySelector('[data-confirm-add-to-plan="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-confirm-add-to-plan="true"]')!);

    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) =>
            cfg.url === 'plmWorkbench:testPlanAddCases' &&
            cfg.data.planId === 101 &&
            Array.isArray(cfg.data.caseIds) &&
            cfg.data.caseIds.includes(201),
        ),
      ).toBe(true);
    });
  });

  it('shows the case requirement codes from the run response inside the execution drawer', async () => {
    const mockApi = createMockApiClient({
      runs: [{
        id: 301, planId: 101, caseId: 201, caseCode: 'TC-A', caseTitle: '样机启动检查',
        linkedReqIds: ['REQ-QA93', 'REQ-QA94'], result: 'fail',
      }],
    });
    render(<TestMgmtView apiClient={mockApi as any} initialPlanId="101" />);
    fireEvent.click(await screen.findByRole('button', { name: '样机启动检查' }));
    const drawer = document.querySelector<HTMLElement>('.rd-tm-drawer-body')!;
    expect(within(drawer).getByText('关联需求')).toBeTruthy();
    expect(within(drawer).getByText('REQ-QA93, REQ-QA94')).toBeTruthy();
  });

  it('shows the failure denominator, separate link rate and RTM project name', async () => {
    const mockApi = createMockApiClient({
      coverage: {
        kpis: { passedRuns: 0, totalRuns: 1, overallPassRate: 0, linkedRequirementsCount: 1, reqCoverageRate: 0.1 },
        totalRequirements: 827, coveredCount: 0, failingCount: 1, uncoveredCount: 826,
        rows: [{
          reqId: 93, reqCode: 'REQ-QA93', reqTitle: '样机启动', projectId: '8102', projectName: '验证样机',
          linkedCasesCount: 2, latestResult: 'fail', coverageStatus: 'failing',
        }],
      },
    });
    render(<TestMgmtView apiClient={mockApi as any} initialTab="report" />);
    expect(await screen.findByText('已通过 0 / 总计 1 条执行实例')).toBeTruthy();
    expect(screen.getByText('1 / 827 项需求已关联用例')).toBeTruthy();
    expect(screen.getByText('0.1%')).toBeTruthy();
    expect(document.querySelector('[data-kpi-card="req-coverage"] .rd-tm-kpi-value')?.textContent).toBe('0.0%');
    expect(screen.getByText('已通过覆盖 0 / 827 项需求')).toBeTruthy();
    const row = screen.getByText('REQ-QA93').closest<HTMLElement>('[role="row"], tr')!;
    expect(within(row).getByText('验证样机')).toBeTruthy();
    expect(within(row).queryByText('8102')).toBeNull();
  });

  it('recomputes full RTM coverage and CSV even when legacy rows incorrectly claim coverage', async () => {
    const rows = ['fail', 'fail', null].map((latestResult, i) => ({
      reqCode: 'R' + i, latestResult, linkedCasesCount: latestResult ? 1 : 0, coverageStatus: 'covered',
    }));
    const read = () => createTestMgmtApi(createMockApiClient({
      coverage: { rows, totalRequirements: 3, coveredCount: 2, kpis: { reqCoverageRate: 66.7 } },
    }) as any).getCoverageReport({});
    const report = await read();
    expect(report.kpis).toMatchObject({ linkedRequirementsCount: 2, coveredRequirements: 0, reqCoverageRate: 0 });
    expect(report.rtm.map(row => row.coverageStatus)).toEqual(['failed', 'failed', 'uncovered']);
    expect(buildCoverageReportCsv(report)).toContain('失败,无,未通过');
    expect(buildCoverageReportCsv(report)).not.toContain('已通过');
    rows[2].linkedCasesCount = 1;
    for (const [result, status, label] of [
      ['untested', 'untested', '未测试'], ['retest_needed', 'pending_retest', '待复测'], ['blocked', 'failed', '未通过'],
    ]) {
      rows[2].latestResult = result;
      const updated = await read();
      expect(updated.kpis).toMatchObject({ linkedRequirementsCount: 3, coveredRequirements: 0, reqCoverageRate: 0 });
      expect(updated.rtm[2].coverageStatus).toBe(status);
      expect(buildCoverageReportCsv(updated).split('\r\n').at(-1)).toMatch(new RegExp(',' + label + '$'));
    }
  });

  it('keeps linked and covered counts separate when only summary counts are supplied', async () => {
    const mockApi = createMockApiClient({
      coverage: {
        kpis: { passedRuns: 1, executedRuns: 3, linkedRequirementsCount: 2 },
        totalRequirements: 4, coveredCount: 1, rows: [],
      },
    });
    const report = await createTestMgmtApi(mockApi as any).getCoverageReport({});
    expect(report.kpis).toMatchObject({
      passedRuns: 1, totalRuns: 3, overallPassRate: 33.3,
      linkedRequirementsCount: 2, coveredRequirements: 1, reqCoverageRate: 25,
    });
  });

  it('supports Tab 3 Coverage & Report KPI cards, RTM 补用例 jump, and formula-injection-safe CSV export', async () => {
    const mockApi = createMockApiClient();
    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialTab="report" />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('活跃测试计划')).toBeTruthy();
      expect(screen.getByText('整体通过率')).toBeTruthy();
      expect(screen.getByText('需求测试覆盖率')).toBeTruthy();
      expect(screen.getByText('测试转出待闭环问题')).toBeTruthy();
      expect(screen.getByText('60.0%')).toBeTruthy();
      expect(screen.getByText('66.7%')).toBeTruthy();
      expect(screen.getByText('33.3%')).toBeTruthy();
    });

    // 4 equal-width KPI cards
    expect(document.querySelectorAll('[data-kpi-card]').length).toBe(4);

    // Formula-injection neutralization check on CSV builder
    const dangerousCsv = buildCoverageReportCsv({
      kpis: {
        activePlans: 1, totalPlans: 1, completedPlans: 0, overallPassRate: 0,
        passedRuns: 0, totalRuns: 0, reqCoverageRate: 0, coveredRequirements: 0,
        linkedRequirementsCount: 0, totalRequirements: 1, openIssuesFromTests: 0,
      },
      rtm: [
        {
          reqId: 'REQ-X',
          reqCode: '=CMD|calc',
          title: '+HYPERLINK("http://example.com","click")',
          projectId: 'P1',
          projectName: '@SUM(A1:A2)',
          linkedCaseCount: 0,
          latestResult: 'uncovered',
          linkedIssues: ['-1+1'],
          coverageStatus: 'uncovered',
          latestPlanId: null,
        },
      ],
      total: 1,
    });
    expect(dangerousCsv).toContain("'=CMD|calc");
    expect(dangerousCsv).toContain('"\'+HYPERLINK(""http://example.com"",""click"")"');
    expect(dangerousCsv).toContain("'@SUM(A1:A2)");
    expect(dangerousCsv).toContain("'-1+1");

    // 1-click 补用例 jumps to Case Library with pre-filled REQ-004
    const fillBtn = document.querySelector<HTMLButtonElement>('[data-fill-req-case="REQ-004"]')!;
    fireEvent.click(fillBtn);

    await waitFor(() => {
      expect(document.querySelector('.rd-tm-drawer-title')?.textContent).toBe('为 REQ-004 补充测试用例');
      expect((screen.getByLabelText('关联需求编号') as HTMLInputElement).value).toBe('REQ-004');
    });
  });

  it('renders honest empty states with zero fake numbers and enforces read-only viewer guard (canWrite=false)', async () => {
    const emptyApi = createMockApiClient({
      plans: [],
      suites: [],
      cases: [],
      runs: [],
      coverage: {
        kpis: {
          activePlans: 0, totalPlans: 0, completedPlans: 0, overallPassRate: 0,
          passedRuns: 0, totalRuns: 0, reqCoverageRate: 0, coveredRequirements: 0,
          totalRequirements: 0, openIssuesFromTests: 0,
        },
        rtm: [],
        total: 0,
      },
    });

    const { rerender } = render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={emptyApi as any} canWrite={false} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('暂无测试计划')).toBeTruthy();
    });
    // Read-only hides + 新建计划
    expect(screen.queryByRole('button', { name: '+ 新建计划' })).toBeNull();

    // Check report tab in read-only mode: honest 0/0.0% KPIs AND CSV export still allowed!
    const reportTab = screen.getByRole('tab', { name: '覆盖与报告' });
    fireEvent.click(reportTab);
    await waitFor(() => {
      expect(screen.getByText('暂无需求测试覆盖数据')).toBeTruthy();
      expect(screen.getByRole('button', { name: '导出测试报告' })).toBeTruthy();
    });
    const kpiValues = Array.from(document.querySelectorAll('.rd-tm-kpi-value')).map((el) => el.textContent);
    expect(kpiValues).toEqual(['0', '0.0%', '0.0%', '0']);

    // Read-only viewer in Execution Runner cannot see inline result toggle, 转问题, or 关联评审准出
    cleanup();
    clearSwrCache();
    const roDataApi = createMockApiClient();
    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={roDataApi as any} canWrite={false} initialTab="plans" />
      </div>,
    );
    await waitFor(() => {
      expect(screen.getByText('样机 DVT 综合验证')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('样机 DVT 综合验证'));
    await waitFor(() => {
      expect(screen.getByText('TC-002')).toBeTruthy();
    });
    expect(document.querySelector('[data-set-run-result]')).toBeNull();
    expect(document.querySelector('[data-create-issue-from-run]')).toBeNull();
    expect(document.querySelector('[data-bind-review-btn="true"]')).toBeNull();
    const row302 = document.querySelector('[data-exec-run-row="302"]')!;
    expect(within(row302 as HTMLElement).getByText('失败')).toBeTruthy();
  });

  it('validates all client write payloads against Track 1 strict server Zod schemas and normalizes server DTOs', async () => {
    const captured: Array<{ action: string; data: unknown }> = [];
    const client = {
      request: vi.fn(async (cfg: { url: string; data?: unknown }) => {
        const action = cfg.url.replace(/^plmWorkbench:/, '');
        captured.push({ action, data: cfg.data });
        if (action === 'testCoverageReport') {
          return {
            data: {
              data: {
                projectId: 'PRJ-01',
                kpis: { activePlans: 2, overallPassRate: 85.5, reqCoverageRate: 75, openTestDefects: 1 },
                totalRequirements: 4,
                coveredCount: 3,
                uncoveredCount: 1,
                failingCount: 1,
                rows: [
                  {
                    reqId: 11,
                    reqCode: 'REQ-11',
                    reqTitle: '噪声测试需求',
                    projectId: 'PRJ-01',
                    priority: 'P0',
                    reqStatus: 'open',
                    linkedCasesCount: 2,
                    linkedCaseCodes: ['TC-1', 'TC-2'],
                    latestResult: 'retest_needed',
                    linkedIssues: [{ issueId: 5, issueCode: 'ISS-005', status: 'closed', severity: 'S1' }],
                    coverageStatus: 'failing',
                  },
                ],
              },
            },
          };
        }
        return { data: { data: { id: 1, issueCode: 'ISS-1', items: [] } } };
      }),
    };
    const api = createTestMgmtApi(client as any);

    await api.createSuite({ name: '声学库', productLine: '成像仪', description: 'IEC-61672' });
    await api.updateSuite({ id: 1, name: '声学库V2', standardTag: 'IEC-61672' });
    await api.createCase({
      suiteId: '1',
      title: '频响校验',
      priority: 'P0',
      caseType: '声学性能',
      precondition: '半消声室',
      steps: [{ no: 1, action: '扫频', expected: '±1dB' }],
      linkedReqCodes: ['REQ-11'],
    });
    await api.updateCase({
      id: 1,
      title: '频响校验V2',
      caseType: 'hardware',
      expectedLockVersion: 1,
    });
    await api.createPlan({
      name: 'DVT 综合验证',
      projectId: 'PRJ-01',
      stage: 'DVT',
      testType: '硬件型式试验',
      ownerName: '测试负责人',
      targetReviewNode: 'TR4A',
    });
    await api.updatePlan({ id: 1, reviewBound: true, reviewGateKey: 'TR4A', expectedLockVersion: 1 });
    await api.addCasesToPlan({ planId: '1', caseIds: ['10', 11] });
    await api.recordPlanRun({ runId: '9', result: 'block', actualNote: '设备占用', expectedLockVersion: 1 });
    await api.createIssueFromRun({ runId: '9', title: '温升超标', severity: 'S1', reproSteps: '1. 满载' });
    const cov = await api.getCoverageReport({ projectId: 'PRJ-01' });

    const byAction = (name: string) => captured.find((c) => c.action === name)!.data;
    expect(() => TestSuiteCreateSchema.parse(byAction('testSuiteCreate'))).not.toThrow();
    expect(() => TestSuiteUpdateSchema.parse(byAction('testSuiteUpdate'))).not.toThrow();
    expect(() => TestCaseCreateSchema.parse(byAction('testCaseCreate'))).not.toThrow();
    expect(() => TestCaseUpdateSchema.parse(byAction('testCaseUpdate'))).not.toThrow();
    expect(() => TestPlanCreateSchema.parse(byAction('testPlanCreate'))).not.toThrow();
    expect(() => TestPlanUpdateSchema.parse(byAction('testPlanUpdate'))).not.toThrow();
    expect(() => TestPlanAddCasesSchema.parse(byAction('testPlanAddCases'))).not.toThrow();
    expect(() => TestPlanRunRecordSchema.parse(byAction('testPlanRunRecord'))).not.toThrow();
    expect((byAction('testPlanRunRecord') as any).result).toBe('blocked');
    expect(() => TestPlanRunCreateIssueSchema.parse(byAction('testPlanRunCreateIssue'))).not.toThrow();

    expect(cov.kpis.openIssuesFromTests).toBe(1);
    expect(cov.kpis.coveredRequirements).toBe(3);
    expect(cov.rtm[0]).toMatchObject({
      reqCode: 'REQ-11',
      title: '噪声测试需求',
      linkedCaseCount: 2,
      linkedIssues: ['ISS-005'],
      latestResult: 'retest_needed', coverageStatus: 'pending_retest',
    });
  });

  it('maps English test plan type enums to Chinese labels in TestPlanExecutionView badge', async () => {
    const { formatTestPlanTypeLabel } = await import('../src/client/test-mgmt/testMgmtApi');
    const { TestPlanExecutionView } = await import('../src/client/test-mgmt/TestPlanExecutionView');
    expect(formatTestPlanTypeLabel('hardware')).toBe('硬件功能');
    expect(formatTestPlanTypeLabel('firmware')).toBe('固件软件');
    expect(formatTestPlanTypeLabel('reliability')).toBe('环境可靠性');
    expect(formatTestPlanTypeLabel('certification')).toBe('型式认证');
    expect(formatTestPlanTypeLabel('HARDWARE')).toBe('硬件功能');
    expect(formatTestPlanTypeLabel('硬件型式试验')).toBe('硬件型式试验');

    const stubApi = {
      listPlanRuns: vi.fn(async () => ({ items: [], total: 0 })),
      updatePlan: vi.fn(),
      recordPlanRun: vi.fn(),
      createIssueFromRun: vi.fn(),
    } as any;
    const { container } = render(
      <TestPlanExecutionView
        api={stubApi}
        canWrite={false}
        onBack={vi.fn()}
        plan={{
          id: 99,
          planCode: 'TP-99',
          name: '声学固件与型式认证计划',
          projectId: 'PRJ-01',
          projectName: '声像仪',
          stage: 'DVT',
          testType: 'certification',
          status: 'in_progress',
          ownerName: '测试负责人',
          targetReviewNode: 'TR4A',
          reviewBound: false,
          stats: { total: 0, executed: 0, pass: 0, fail: 0, block: 0, untested: 0, retest: 0, passRate: 0 },
          updatedAt: '2026-12-16T00:00:00Z',
          lockVersion: 1,
        }}
      />,
    );
    await waitFor(() => {
      const titleRow = container.querySelector('.rd-tm-exec-title-row');
      expect(titleRow?.textContent).toContain('型式认证');
    });
  });

  it('supports firmware_regression dictionary, plan lifecycle/archive/versions/rounds comparison, and new round creation', async () => {
    const { normalizePlanStatus, formatTestPlanTypeLabel } = await import('../src/client/test-mgmt/testMgmtApi');
    expect(normalizePlanStatus('archived')).toBe('archived');
    expect(normalizePlanStatus('cancelled')).toBe('cancelled');
    expect(formatTestPlanTypeLabel('firmware_regression')).toBe('固件回归');

    const mockApi = createMockApiClient({
      plans: [
        {
          id: 101,
          planCode: 'TP-2026-001',
          name: '声学固件回归计划',
          projectId: 'PRJ-01',
          projectName: '声学成像仪二代',
          stage: 'DVT',
          testType: 'firmware_regression',
          ownerUserId: 'u-alice',
          ownerName: '张测试',
          plannedStart: '2026-12-01',
          plannedEnd: '2026-12-31',
          hwVersion: 'HW-V1.0',
          fwVersion: 'FW-1.0.0',
          swVersion: 'SW-2.0.0',
          currentRound: 2,
          status: 'in_progress',
          targetReviewNode: '',
          reviewBound: false,
          stats: { total: 3, executed: 2, pass: 1, fail: 1, block: 0, untested: 1, retest: 0, passRate: 33 },
          updatedAt: '2026-12-16',
          lockVersion: 1,
        },
      ],
    });
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          projectOptions={[{ projectId: 'PRJ-01', projectName: '声学成像仪二代' }]}
          onToast={onToast}
        />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('声学固件回归计划')).toBeTruthy();
      expect(screen.getByText('固件回归')).toBeTruthy();
      expect(screen.getByText('HW HW-V1.0')).toBeTruthy();
      expect(screen.getByText('FW FW-1.0.0')).toBeTruthy();
      expect(screen.getByText('R2')).toBeTruthy();
    });

    // Toggle "显示已归档" -> calls testPlansList with includeArchived=true
    fireEvent.click(screen.getByRole('checkbox', { name: '显示已归档' }));
    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testPlansList' && cfg.params?.includeArchived === true,
        ),
      ).toBe(true);
    });

    // Open Plan Detail Drawer -> verify multi-round comparison & diff table
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-plan-detail="101"]')!);
    await waitFor(() => {
      expect(screen.getByText('多轮回归通过率对比')).toBeTruthy();
      expect(screen.getByText('跨轮失败与修复变化')).toBeTruthy();
      expect(screen.getByText('第 1 轮')).toBeTruthy();
      expect(screen.getByText('第 2 轮')).toBeTruthy();
      expect(screen.getAllByText('已修复').length).toBeGreaterThanOrEqual(1);
    });

    // Launch new regression round modal
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-new-round-modal="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-test-plan-round-modal="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-round-scope="all"]')!);
    fireEvent.change(screen.getByLabelText('本轮变更说明'), { target: { value: '全量回归固件 v1.2' } });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-submit-new-round="true"]')!);

    await waitFor(() => {
      const roundCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testPlanRoundCreate');
      expect(roundCall).toBeTruthy();
      expect(() => TestPlanRoundCreateSchema.parse(roundCall![0].data)).not.toThrow();
      expect(roundCall![0].data).toMatchObject({ planId: 101, scope: 'all', changeNote: '全量回归固件 v1.2' });
    });

    // Archive plan from detail drawer
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-detail-plan-archive="true"]')!);
    await waitFor(() => {
      const archiveCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testPlanArchive');
      expect(archiveCall).toBeTruthy();
      expect(() => TestPlanArchiveSchema.parse(archiveCall![0].data)).not.toThrow();
      expect(archiveCall![0].data).toMatchObject({ planId: 101, restore: false });
    });
  });

  it('supports execution view round switcher and batch add cases drawer filtering existing cases', async () => {
    const mockApi = createMockApiClient({
      cases: [
        {
          id: 201,
          caseCode: 'TC-001',
          suiteId: 1,
          suiteName: '声学性能通用库',
          title: '已有用例',
          priority: 'P0',
          caseType: 'functional',
          precondition: '',
          steps: [],
          linkedReqCodes: [],
          projectId: 'PRJ-01',
          updatedAt: '2026-12-16',
          lockVersion: 1,
        },
        {
          id: 205,
          caseCode: 'TC-005',
          suiteId: 2,
          suiteName: '防爆与安规标准',
          title: '新增固件回归校验',
          priority: 'P1',
          caseType: 'firmware_regression',
          precondition: '',
          steps: [],
          linkedReqCodes: [],
          projectId: 'PRJ-01',
          updatedAt: '2026-12-16',
          lockVersion: 1,
        },
      ],
    });
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialPlanId="101" onToast={onToast} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('TC-001')).toBeTruthy();
    });

    // Switch round in top bar
    const roundSelect = screen.getByRole('combobox', { name: '切换执行轮次' });
    await chooseOption(roundSelect, '2');
    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testPlanRunsList' && cfg.params?.roundNo === 2,
        ),
      ).toBe(true);
    });

    // Open Batch Add Cases Drawer: TC-001 (already in runs) is auto-filtered out; TC-005 is available
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-add-cases-drawer="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-addable-case-row="205"]')).toBeTruthy();
      expect(document.querySelector('[data-addable-case-row="201"]')).toBeNull();
    });

    fireEvent.click(screen.getByRole('checkbox', { name: '勾选新增 TC-005' }));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-confirm-plan-add-cases="true"]')!);

    await waitFor(() => {
      const addCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testPlanAddCases');
      expect(addCall).toBeTruthy();
      expect(() => TestPlanAddCasesSchema.parse(addCall![0].data)).not.toThrow();
      expect(addCall![0].data).toMatchObject({ planId: 101, caseIds: [205], roundNo: 2 });
    });
  });

  it('supports Case Library batch move, batch soft delete, selected Excel export, and suite Excel export', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const createObjectUrl = vi.fn(() => 'blob:test-cases');
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl }));

    const mockApi = createMockApiClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialTab="cases" onToast={onToast} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('TC-001')).toBeTruthy();
      expect(screen.getByText('TC-002')).toBeTruthy();
    });

    // Select a suite and export current suite Excel
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-suite-node="1"]')!);
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-export-suite-excel="true"]')!);
    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testCasesExport' && cfg.params?.suiteId === '1',
        ),
      ).toBe(true);
      expect(clickSpy).toHaveBeenCalled();
    });

    // Switch back to ALL and select TC-001
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-suite-node="ALL"]')!);
    fireEvent.click(screen.getByLabelText('选择 阵列 2kHz-65kHz 频响平坦度校验'));

    // Export selected Excel
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-bulk-export-cases="true"]')!);
    await waitFor(() => {
      expect(
        mockApi.request.mock.calls.some(
          ([cfg]) => cfg.url === 'plmWorkbench:testCasesExport' && cfg.params?.caseIds === '201',
        ),
      ).toBe(true);
    });

    // Batch Move to Suite 2
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-bulk-move-cases="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-batch-move-dialog="true"]')).toBeTruthy();
    });
    await chooseOption(screen.getByRole('combobox', { name: '选择目标目录' }), '2');
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-confirm-batch-move="true"]')!);
    await waitFor(() => {
      const moveCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testCasesBatchMove');
      expect(moveCall).toBeTruthy();
      expect(() => TestCasesBatchMoveSchema.parse(moveCall![0].data)).not.toThrow();
      expect(moveCall![0].data).toEqual({ caseIds: [201], targetSuiteId: 2 });
    });

    // Select TC-002 and Batch Delete with confirmation
    fireEvent.click(screen.getByLabelText('选择 外壳满载表面温升与电池保护验证'));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-bulk-delete-cases="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-batch-delete-dialog="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-confirm-batch-delete="true"]')!);
    await waitFor(() => {
      const delCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testCasesBatchDelete');
      expect(delCall).toBeTruthy();
      expect(() => TestCasesBatchDeleteSchema.parse(delCall![0].data)).not.toThrow();
      expect(delCall![0].data).toEqual({ caseIds: [202] });
    });
  });
});
