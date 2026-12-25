// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from './rd-select';
import { clearSwrCache } from '../src/client/api/routeCache';
import {
  buildFullReportHtml,
  evaluateStepReading,
  setTestMgmtApiClient,
  TestMgmtView,
} from '../src/client/test-mgmt/testMgmtBundle';
import {
  TestCaseCreateSchema,
  TestPlanRunCreateIssueSchema,
  TestPlanRunRecordSchema,
} from '../src/server/test-mgmt/types';

const EVID_ID_1 = 'a1111111-1111-4111-8111-a11111111111';
const EVID_ID_2 = 'b2222222-2222-4222-8222-b22222222222';

function createBatch2MockClient(overrides?: { dryRunWithErrors?: boolean }) {
  let dryRunCalls = 0;
  const suites = [
    { id: 1, name: '声学性能通用库', productLine: '成像仪', description: '频响标准', caseCount: 3, sortOrder: 1 },
    { id: 2, name: '防爆与安规标准', productLine: '通用', description: '温升测试', caseCount: 1, sortOrder: 2 },
  ];

  const cases = [
    {
      id: 201,
      caseCode: 'TC-001',
      source: 'manual',
      suiteId: 1,
      suiteName: '声学性能通用库',
      title: '手工编写频响用例',
      priority: 'P0',
      caseType: 'functional',
      precondition: '消声室就绪',
      steps: [{ no: 1, action: '扫频测声压', expected: '离散度达标', minValue: 50, maxValue: 62, unit: 'dB' }],
      linkedReqCodes: ['REQ-101'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-20',
      lockVersion: 1,
    },
    {
      id: 202,
      caseCode: 'TC-002',
      source: 'excel_import',
      suiteId: 1,
      suiteName: '声学性能通用库',
      title: '表格导入温升用例',
      priority: 'P1',
      caseType: 'hardware',
      precondition: '恒温箱稳定',
      steps: [{ no: 1, action: '满载运行', expected: '温度达标' }],
      linkedReqCodes: ['REQ-102'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-20',
      lockVersion: 1,
    },
    {
      id: 203,
      caseCode: 'TC-003',
      source: 'ai_adopted',
      suiteId: 2,
      suiteName: '防爆与安规标准',
      title: '智能采纳固件回归用例',
      priority: 'P0',
      caseType: 'firmware_regression',
      precondition: '已记录固件版本',
      steps: [{ no: 1, action: '升级固件并重启', expected: '版本一致' }],
      linkedReqCodes: ['REQ-103'],
      projectId: 'PRJ-01',
      updatedAt: '2026-12-20',
      lockVersion: 1,
    },
  ];

  const plans = [
    {
      id: 101,
      planCode: 'TP-2026-101',
      name: '声学成像仪 DVT 综合回归',
      projectId: 'PRJ-01',
      projectName: '声学成像仪二代',
      stage: 'DVT',
      testType: 'firmware_regression',
      ownerName: '测试负责人A',
      hwVersion: 'HW-V2.1',
      fwVersion: 'FW-1.4.0',
      swVersion: 'SW-3.2.0',
      currentRound: 2,
      status: 'in_progress',
      targetReviewNode: '',
      reviewBound: false,
      stats: { total: 1, executed: 1, pass: 0, fail: 1, block: 0, untested: 0, retest: 0, passRate: 0 },
      updatedAt: '2026-12-20',
      lockVersion: 2,
    },
    {
      id: 102,
      planCode: 'TP-2026-102',
      name: '便携仪 PVT 量产准出',
      projectId: 'PRJ-02',
      projectName: '便携数采仪',
      stage: 'PVT',
      testType: 'hardware',
      ownerName: '测试负责人B',
      hwVersion: 'HW-V3.0',
      fwVersion: 'FW-2.0.0',
      swVersion: 'SW-4.0.0',
      currentRound: 1,
      status: 'completed',
      targetReviewNode: '',
      reviewBound: true,
      stats: { total: 10, executed: 10, pass: 10, fail: 0, block: 0, untested: 0, retest: 0, passRate: 100 },
      updatedAt: '2026-12-21',
      lockVersion: 3,
    },
  ];

  const runs = [
    {
      id: 301,
      planId: 101,
      roundNo: 2,
      caseId: 201,
      caseCode: 'TC-001',
      title: '外壳满载表面温升校验',
      suiteName: '防爆与安规标准',
      priority: 'P0',
      caseType: 'hardware',
      linkedReqCodes: ['REQ-101'],
      precondition: '环境温度 50℃ 恒温箱稳定',
      steps: [
        { no: 1, action: '空载待机测温', expected: '30~45 ℃', minValue: 30, maxValue: 45, unit: '℃' },
        { no: 2, action: '满载运行 120 分钟测温', expected: '不超过 62 ℃', minValue: 20, maxValue: 62, unit: '℃' },
      ],
      stepResultsJson: [],
      evidenceAttachmentIds: [],
      result: 'fail',
      retestRequired: false,
      actualNote: '满载后触发过温告警',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    },
  ];

  const evidenceStore: Array<{ id: string; filename: string; mimeType: string; sizeBytes: number; url: string }> = [
    { id: EVID_ID_1, filename: 'thermal-initial.png', mimeType: 'image/png', sizeBytes: 2048, url: '/files/thermal-initial.png' },
  ];

  const request = vi.fn(async (cfg: { url: string; method?: string; params?: any; data?: any }) => {
    const action = cfg.url.replace(/^plmWorkbench:/, '');
    if (action === 'testPlansList') return { data: { data: { items: plans, total: plans.length, page: 1, pageSize: 20 } } };
    if (action === 'testSuitesList') return { data: { data: { items: suites, total: suites.length } } };
    if (action === 'testCasesList') return { data: { data: { items: cases, total: cases.length, page: 1, pageSize: 200 } } };
    if (action === 'ipdRequirementsList') {
      const items = [
        { id: 11, reqCode: 'REQ-101', title: '阵列频响平坦度指标', projectId: 'PRJ-01', priority: 'P0' },
        { id: 12, reqCode: 'REQ-102', title: '本安防爆外壳温升上限', projectId: 'PRJ-01', priority: 'P0' },
      ].filter((r) => {
        if (cfg.params?.projectId && r.projectId !== cfg.params.projectId) return false;
        if (cfg.params?.search) {
          const q = String(cfg.params.search).toLowerCase();
          return r.reqCode.toLowerCase().includes(q) || r.title.toLowerCase().includes(q);
        }
        return true;
      });
      return { data: { data: { items, total: items.length } } };
    }
    if (action === 'testCaseCreate') {
      const created = {
        id: 299,
        caseCode: 'TC-299',
        source: 'manual',
        suiteId: cfg.data.suiteId ?? 1,
        suiteName: '声学性能通用库',
        title: cfg.data.title,
        priority: cfg.data.priority,
        caseType: cfg.data.caseType,
        preconditions: cfg.data.preconditions ?? '',
        steps: cfg.data.steps ?? [],
        linkedReqIds: cfg.data.linkedReqIds ?? [],
        projectId: cfg.data.projectId ?? null,
        updatedAt: '2026-12-22',
        lockVersion: 1,
      };
      cases.push(created as any);
      return { data: { data: { testCase: created } } };
    }
    if (action === 'testCasesImportTemplate') {
      return { data: new Blob(['PK\x03\x04'], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }) };
    }
    if (action === 'testCasesBatchImport') {
      if (cfg.data.dryRun) {
        dryRunCalls += 1;
        if (overrides?.dryRunWithErrors && dryRunCalls === 1) {
          return {
            data: {
              data: {
                dryRun: true,
                total: 2,
                validCount: 1,
                importedCount: 0,
                errors: [{ rowNumber: 3, reason: '优先级格式或长度无效' }],
                rows: [
                  { rowNumber: 2, valid: true, title: '合法用例一', path: '声学性能通用库' },
                  { rowNumber: 3, valid: false, reason: '优先级格式或长度无效' },
                ],
              },
            },
          };
        }
        return {
          data: {
            data: {
              dryRun: true,
              total: 2,
              validCount: 2,
              importedCount: 0,
              errors: [],
              rows: [
                { rowNumber: 2, valid: true, title: '批量导入用例一', path: '声学性能通用库' },
                { rowNumber: 3, valid: true, title: '批量导入用例二', path: '防爆与安规标准' },
              ],
            },
          },
        };
      }
      return {
        data: {
          data: {
            dryRun: false,
            total: 2,
            validCount: 2,
            importedCount: 2,
            createdSuiteCount: 0,
            errors: [],
            rows: [],
          },
        },
      };
    }
    if (action === 'testCaseAiReviewRun') {
      return {
        data: {
          data: {
            score: 76,
            coverageRate: 66.7,
            summary: { requirements: 3, covered: 2, cases: 3, findings: 2 },
            findings: [
              {
                kind: 'coverage',
                severity: 'high',
                message: 'REQ-104 需求未覆盖',
                draft: {
                  title: 'REQ-104 泄漏量估算主流程校验',
                  projectId: 'PRJ-01',
                  suiteId: 1,
                  caseType: 'functional',
                  priority: 'P0',
                  ownerRole: '测试工程师',
                  preconditions: '已标定标准声源',
                  linkedReqIds: ['REQ-104'],
                  steps: [{ step: '执行主流程估算', expected: '误差不超过 5%' }],
                },
              },
              {
                kind: 'boundary',
                severity: 'medium',
                message: 'REQ-101 缺少边界条件',
                draft: {
                  title: 'REQ-101 频响边界越界校验',
                  projectId: 'PRJ-01',
                  suiteId: 1,
                  caseType: 'functional',
                  priority: 'P1',
                  ownerRole: '测试工程师',
                  preconditions: '已准备上下限输入',
                  linkedReqIds: ['REQ-101'],
                  steps: [{ step: '输入越界频点', expected: '拒绝越界并保持原值' }],
                },
              },
            ],
          },
        },
      };
    }
    if (action === 'testCaseAiReviewAdopt') {
      const count = Array.isArray(cfg.data.items) ? cfg.data.items.length : 0;
      return { data: { data: { ok: true, createdCount: count, skippedCount: 0, caseIds: [501, 502].slice(0, count) } } };
    }
    if (action === 'testPlanRoundsList') {
      return {
        data: {
          data: {
            planId: 101,
            currentRound: 2,
            total: 2,
            items: [
              { id: 1, planId: 101, roundNo: 1, name: '第 1 轮', scope: 'all', hwVersion: 'HW-V2.0', fwVersion: 'FW-1.3.0', swVersion: 'SW-3.1.0', summary: { total: 1, pass: 0, fail: 1, block: 0, untested: 0, passRate: 0 }, diff: [] },
              { id: 2, planId: 101, roundNo: 2, name: '第 2 轮', scope: 'failed_blocked', hwVersion: 'HW-V2.1', fwVersion: 'FW-1.4.0', swVersion: 'SW-3.2.0', summary: { total: 1, pass: 0, fail: 1, block: 0, untested: 0, passRate: 0 }, diff: [] },
            ],
          },
        },
      };
    }
    if (action === 'testPlanRunsList') {
      return {
        data: {
          data: {
            roundNo: cfg.params?.roundNo ?? 2,
            plan: plans[0],
            items: runs,
            total: runs.length,
          },
        },
      };
    }
    if (action === 'testPlanRunEvidenceList') {
      return { data: { data: { items: [...evidenceStore] } } };
    }
    if (action === 'testPlanRunEvidenceUpload') {
      const item = {
        id: EVID_ID_2,
        filename: cfg.data.filename,
        mimeType: cfg.data.mimeType || 'text/plain',
        sizeBytes: 128,
        url: `/files/${cfg.data.filename}`,
      };
      evidenceStore.push(item);
      return { data: { data: item } };
    }
    if (action === 'testPlanRunRecord') {
      const target = runs[0];
      target.actualNote = cfg.data.actualNote ?? target.actualNote;
      target.stepResultsJson = cfg.data.stepResults ?? [];
      target.evidenceAttachmentIds = cfg.data.evidenceAttachmentIds ?? [];
      target.lockVersion += 1;
      return { data: { data: { run: target } } };
    }
    if (action === 'testPlanRunCreateIssue') {
      return {
        data: {
          data: {
            issueId: 901,
            issueCode: 'ISS-901',
            run: { ...runs[0], linkedIssueId: 901, linkedIssueCode: 'ISS-901', linkedIssueStatus: 'open' },
          },
        },
      };
    }
    if (action === 'testCoverageReport') {
      return {
        data: {
          data: {
            kpis: { activePlans: 1, totalPlans: 2, completedPlans: 1, overallPassRate: 50, passedRuns: 5, totalRuns: 10, reqCoverageRate: 66.7, linkedRequirementsCount: 2, coveredRequirements: 2, totalRequirements: 3, openIssuesFromTests: 1 },
            rtm: [],
            total: 0,
          },
        },
      };
    }
    if (action === 'testPlanReportGet') {
      const planId = Number(cfg.params?.planId ?? 101);
      const isSecond = planId === 102;
      return {
        data: {
          data: {
            plan: isSecond ? plans[1] : plans[0],
            rounds: isSecond
              ? [
                  { id: 11, roundNo: 1, name: '第 1 轮', scope: 'all', hwVersion: 'HW-V3.0', fwVersion: 'FW-2.0.0', swVersion: 'SW-4.0.0', summary: { total: 10, pass: 10, fail: 0, block: 0, untested: 0, passRate: 100 }, passRateDelta: null },
                ]
              : [
                  { id: 1, roundNo: 1, name: '第 1 轮', scope: 'all', hwVersion: 'HW-V2.0', fwVersion: 'FW-1.3.0', swVersion: 'SW-3.1.0', summary: { total: 10, pass: 7, fail: 3, block: 0, untested: 0, passRate: 70 }, passRateDelta: null },
                  { id: 2, roundNo: 2, name: '第 2 轮', scope: 'failed_blocked', hwVersion: 'HW-V2.1', fwVersion: 'FW-1.4.0', swVersion: 'SW-3.2.0', summary: { total: 10, pass: 9, fail: 1, block: 0, untested: 0, passRate: 90 }, passRateDelta: 20 },
                ],
            openIssues: isSecond
              ? []
              : [{ id: 901, issueCode: 'ISS-901', title: '外壳满载表面温升超标', status: 'open', severity: 'S0' }],
            releaseRecommendation: isSecond
              ? { eligible: true, blockingCount: 0, unresolvedCount: 0, threshold: 95, advice: '建议发布' }
              : { eligible: false, blockingCount: 1, unresolvedCount: 0, threshold: 95, advice: '暂缓发布' },
            deviations: isSecond
              ? []
              : [{ runId: 301, caseCode: 'TC-001', roundNo: 2, stepIndex: 1, measuredValue: 66.8, minValue: 20, maxValue: 62, unit: '℃', autoVerdict: 'fail', deviation: 4.8 }],
            signOff: [
              { role: '测试负责人', signature: null, signedAt: null },
              { role: '质量负责人', signature: null, signedAt: null },
              { role: '项目负责人', signature: null, signedAt: null },
            ],
          },
        },
      };
    }
    if (action === 'ipdReviewFlowsList') return { data: { data: { items: [], total: 0 } } };
    return { data: { data: {} } };
  });

  return { request };
}

describe('PLM Test Management Batch 2B frontend interactions', () => {
  beforeEach(() => {
    clearSwrCache();
    setTestMgmtApiClient(null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows source micro-badges and links project requirements via real-time picker when creating a case', async () => {
    const mockApi = createBatch2MockClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          initialTab="cases"
          projectOptions={[{ projectId: 'PRJ-01', projectName: '声学成像仪二代' }]}
          onToast={onToast}
        />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByText('手工')).toBeTruthy();
      expect(screen.getByText('Excel导入')).toBeTruthy();
      expect(screen.getByText('AI采纳')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-create-case-cta="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-case-req-picker="true"]')).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText('用例名称'), { target: { value: '项目需求联动校验用例' } });
    await chooseOption(screen.getByRole('combobox', { name: '所属项目' }), 'PRJ-01');

    await waitFor(() => {
      expect(document.querySelector('[data-pick-req="REQ-101"]')).toBeTruthy();
      expect(document.querySelector('[data-pick-req="REQ-102"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-pick-req="REQ-102"]')!);
    fireEvent.change(screen.getByLabelText('步骤 1 操作描述'), { target: { value: '执行温升测试' } });
    fireEvent.change(screen.getByLabelText('步骤 1 预期结果'), { target: { value: '不超过 62℃' } });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-submit-case-form="true"]')!);

    await waitFor(() => {
      const createCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testCaseCreate');
      expect(createCall).toBeTruthy();
      expect(() => TestCaseCreateSchema.parse(createCall![0].data)).not.toThrow();
      expect(createCall![0].data).toMatchObject({
        projectId: 'PRJ-01',
        linkedReqIds: ['REQ-102'],
      });
    });
  });

  it('supports template download, dry-run error preview, and confirmed batch import', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:template'),
      revokeObjectURL: vi.fn(),
    }));
    const mockApi = createBatch2MockClient({ dryRunWithErrors: true });
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          initialTab="cases"
          projectOptions={[{ projectId: 'PRJ-01', projectName: '声学成像仪二代' }]}
          onToast={onToast}
        />
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-open-case-import="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-case-import="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-case-import-dialog="true"]')).toBeTruthy();
    });

    // Download template
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-download-import-template="true"]')!);
    await waitFor(() => {
      expect(mockApi.request.mock.calls.some(([cfg]) => cfg.url === 'plmWorkbench:testCasesImportTemplate')).toBe(true);
      expect(clickSpy).toHaveBeenCalled();
    });

    // First upload -> dryRun returns 1 error row, confirm button stays disabled
    const fileInput = document.querySelector<HTMLInputElement>('[data-import-file-input="true"]')!;
    const badFile = new File(['bad,csv'], 'cases-bad.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    await waitFor(() => {
      expect(document.querySelector('[data-import-errors-table="true"]')).toBeTruthy();
      expect(screen.getByText('优先级格式或长度无效')).toBeTruthy();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(true);
    });

    // Second upload -> clean dryRun, confirm commit calls dryRun: false
    const goodFile = new File(['good,csv'], 'cases-good.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [goodFile] } });

    await waitFor(() => {
      expect(document.querySelector('[data-import-valid-table="true"]')).toBeTruthy();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(false);
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!);
    await waitFor(() => {
      const commitCall = mockApi.request.mock.calls.find(
        ([cfg]) => cfg.url === 'plmWorkbench:testCasesBatchImport' && cfg.data?.dryRun === false,
      );
      expect(commitCall).toBeTruthy();
      expect(onToast).toHaveBeenCalledWith(expect.stringContaining('已成功导入 2 条测试用例'));
    });
  });

  it('runs AI review, displays 4 overview metrics and finding cards, and adopts single & all findings', async () => {
    const mockApi = createBatch2MockClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          initialTab="cases"
          projectOptions={[{ projectId: 'PRJ-01', projectName: '声学成像仪二代' }]}
          onToast={onToast}
        />
      </div>,
    );

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-case-ai-review="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-case-ai-review-panel="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-run-ai-review="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-ai-score="true"]')?.textContent).toBe('76');
      expect(document.querySelector('[data-ai-coverage-rate="true"]')?.textContent).toBe('66.7%');
      expect(document.querySelector('[data-ai-findings-count="true"]')?.textContent).toBe('2');
      expect(document.querySelector('[data-ai-high-risk-count="true"]')?.textContent).toBe('1');
      expect(screen.getByText('REQ-104 需求未覆盖')).toBeTruthy();
    });

    // Adopt single finding
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-adopt-finding="0"]')!);
    await waitFor(() => {
      const adoptCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testCaseAiReviewAdopt');
      expect(adoptCall).toBeTruthy();
      expect(adoptCall![0].data.items).toHaveLength(1);
    });

    // Adopt remaining finding via adopt-all
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-adopt-all-findings="true"]')!);
    await waitFor(() => {
      const adoptCalls = mockApi.request.mock.calls.filter(([cfg]) => cfg.url === 'plmWorkbench:testCaseAiReviewAdopt');
      expect(adoptCalls).toHaveLength(2);
    });
  });

  it('auto-judges step measurements, uploads/previews/removes evidence, and carries context & evidence into defect drawer', async () => {
    expect(evaluateStepReading({ minValue: 20, maxValue: 62, unit: '℃' }, 40)).toEqual({ autoVerdict: 'pass', deviation: 0 });
    expect(evaluateStepReading({ minValue: 20, maxValue: 62, unit: '℃' }, 66.8)).toEqual({ autoVerdict: 'fail', deviation: 4.8 });

    const mockApi = createBatch2MockClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialPlanId="101" onToast={onToast} />
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-open-run-detail="301"]')).toBeTruthy();
    });

    // Open run detail drawer
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-run-detail="301"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-run-step-table="true"]')).toBeTruthy();
      expect(document.querySelector(`[data-evidence-chip="${EVID_ID_1}"]`)).toBeTruthy();
    });

    // Enter passing measurement for step 1 and failing measurement for step 2
    fireEvent.change(document.querySelector<HTMLInputElement>('[data-step-measured-input="0"]')!, { target: { value: '38' } });
    fireEvent.change(document.querySelector<HTMLInputElement>('[data-step-measured-input="1"]')!, { target: { value: '66.8' } });

    await waitFor(() => {
      expect(document.querySelector('[data-step-verdict="0"]')?.textContent).toContain('达标');
      expect(document.querySelector('[data-step-verdict="1"]')?.textContent).toContain('超标');
      expect(document.querySelector('[data-step-verdict="1"]')?.textContent).toContain('+4.8 ℃');
    });

    // Upload new evidence file & preview
    const evInput = document.querySelector<HTMLInputElement>('[data-upload-evidence-input="true"]')!;
    const logFile = new File(['temp=66.8C'], 'thermal.log', { type: 'text/plain' });
    fireEvent.change(evInput, { target: { files: [logFile] } });

    await waitFor(() => {
      expect(document.querySelector(`[data-evidence-chip="${EVID_ID_2}"]`)).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>(`[data-preview-evidence="${EVID_ID_2}"]`)!);
    expect(document.querySelector('[data-evidence-preview-box="true"]')).toBeTruthy();

    // Save execution record with stepResults & evidenceAttachmentIds
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-save-run-detail="true"]')!);
    await waitFor(() => {
      const recordCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testPlanRunRecord');
      expect(recordCall).toBeTruthy();
      expect(() => TestPlanRunRecordSchema.parse(recordCall![0].data)).not.toThrow();
      expect(recordCall![0].data.stepResults).toHaveLength(2);
      expect(recordCall![0].data.evidenceAttachmentIds).toEqual([EVID_ID_1, EVID_ID_2]);
    });

    // Re-open detail and click "转问题" -> auto-carries HW/FW/SW versions, round, deviations, and default-checked evidence
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-run-detail="301"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-drawer-to-issue="true"]')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-drawer-to-issue="true"]')!);

    await waitFor(() => {
      expect(document.querySelector('[data-defect-context-box="true"]')?.textContent).toContain('HW HW-V2.1');
      expect(document.querySelector('[data-defect-context-box="true"]')?.textContent).toContain('FW FW-1.4.0');
      expect(document.querySelector('[data-defect-context-box="true"]')?.textContent).toContain('R2');
      expect(document.querySelector('[data-defect-deviations-box="true"]')?.textContent).toContain('66.8');
      expect(document.querySelector('[data-defect-evidence-picker="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-submit-create-issue="true"]')!);
    await waitFor(() => {
      const issueCall = mockApi.request.mock.calls.find(([cfg]) => cfg.url === 'plmWorkbench:testPlanRunCreateIssue');
      expect(issueCall).toBeTruthy();
      expect(() => TestPlanRunCreateIssueSchema.parse(issueCall![0].data)).not.toThrow();
      expect(issueCall![0].data.evidenceAttachmentIds).toEqual([EVID_ID_1, EVID_ID_2]);
    });
  });

  it('switches to full test report by plan, prints preview, and downloads offline HTML report', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    vi.stubGlobal('URL', Object.assign(URL, {
      createObjectURL: vi.fn(() => 'blob:full-report'),
      revokeObjectURL: vi.fn(),
    }));
    const mockApi = createBatch2MockClient();
    const onToast = vi.fn();

    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={mockApi as any} canWrite initialTab="report" onToast={onToast} />
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-open-full-report="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-full-report="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-test-full-report-panel="true"]')).toBeTruthy();
      expect(document.querySelector('[data-report-release-verdict="true"]')?.textContent).toContain('暂缓发布');
      expect(screen.getByText('ISS-901')).toBeTruthy();
      expect(document.querySelector('[data-report-signoff="true"]')?.textContent).toContain('测试负责人');
    });

    // Switch to plan 102 -> eligible release recommendation
    await chooseOption(screen.getByRole('combobox', { name: '选择完整报告测试计划' }), '102');
    await waitFor(() => {
      expect(document.querySelector('[data-report-release-verdict="true"]')?.textContent).toContain('建议发布');
    });

    // Print preview & offline HTML download
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-print-full-report="true"]')!);
    expect(printSpy).toHaveBeenCalled();

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-download-full-report-html="true"]')!);
    expect(clickSpy).toHaveBeenCalled();
    expect(onToast).toHaveBeenCalledWith(expect.stringContaining('已下载离线完整测试报告'));

    // Verify HTML builder output
    const html = buildFullReportHtml({
      plan: {
        id: 102,
        planCode: 'TP-2026-102',
        name: '便携仪 PVT 量产准出',
        projectId: 'PRJ-02',
        projectName: '便携数采仪',
        stage: 'PVT',
        testType: 'hardware',
        ownerName: '测试负责人B',
        hwVersion: 'HW-V3.0',
        fwVersion: 'FW-2.0.0',
        swVersion: 'SW-4.0.0',
        status: 'completed',
        targetReviewNode: '',
        reviewBound: true,
        stats: { total: 10, executed: 10, pass: 10, fail: 0, block: 0, untested: 0, retest: 0, passRate: 100 },
        updatedAt: '2026-12-21',
      },
      rounds: [],
      openIssues: [],
      releaseRecommendation: { eligible: true, blockingCount: 0, unresolvedCount: 0, threshold: 95, advice: '建议发布' },
      deviations: [],
      signOff: [{ role: '测试负责人', signature: null, signedAt: null }],
    });
    expect(html).toContain('TP-2026-102');
    expect(html).toContain('建议发布');
    expect(html).toContain('测试负责人');
  });

  it('ignores stale evidence responses when switching runs in detail and defect drawers', async () => {
    const runA = {
      id: 401,
      planId: 101,
      roundNo: 2,
      caseId: 201,
      caseCode: 'TC-401',
      title: '带附件记录 A',
      suiteName: '声学性能通用库',
      priority: 'P0',
      caseType: 'hardware',
      linkedReqCodes: ['REQ-101'],
      precondition: '',
      steps: [{ no: 1, action: '步骤 A', expected: '预期 A' }],
      stepResultsJson: [],
      evidenceAttachmentIds: [],
      result: 'fail',
      retestRequired: false,
      actualNote: '记录 A 失败',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    };
    const runB = {
      id: 402,
      planId: 101,
      roundNo: 2,
      caseId: 202,
      caseCode: 'TC-402',
      title: '无附件记录 B',
      suiteName: '声学性能通用库',
      priority: 'P1',
      caseType: 'hardware',
      linkedReqCodes: ['REQ-102'],
      precondition: '',
      steps: [{ no: 1, action: '步骤 B', expected: '预期 B' }],
      stepResultsJson: [],
      evidenceAttachmentIds: [],
      result: 'fail',
      retestRequired: false,
      actualNote: '记录 B 失败',
      linkedIssueCode: null,
      linkedIssueStatus: null,
      lockVersion: 1,
    };

    const pendingRunAResolvers: Array<() => void> = [];
    const baseMock = createBatch2MockClient();
    const request = vi.fn(async (cfg: { url: string; method?: string; params?: any; data?: any }) => {
      const action = cfg.url.replace(/^plmWorkbench:/, '');
      if (action === 'testPlanRunsList') {
        return {
          data: {
            data: {
              roundNo: 2,
              plan: ((await baseMock.request({ url: 'plmWorkbench:testPlansList' })) as any).data.data.items[0],
              items: [runA, runB],
              total: 2,
            },
          },
        };
      }
      if (action === 'testPlanRunEvidenceList') {
        const reqRunId = String(cfg.params?.runId ?? '');
        if (reqRunId === '401') {
          return await new Promise((resolve) => {
            pendingRunAResolvers.push(() =>
              resolve({
                data: {
                  data: {
                    items: [
                      {
                        id: EVID_ID_1,
                        filename: 'run-a-evidence.png',
                        mimeType: 'image/png',
                        sizeBytes: 1024,
                        url: '/files/run-a-evidence.png',
                      },
                    ],
                  },
                },
              }),
            );
          });
        }
        return { data: { data: { items: [] } } };
      }
      if (action === 'testPlanRunRecord') {
        const target = String(cfg.data.runId) === '402' ? runB : runA;
        return { data: { data: { run: { ...target, lockVersion: target.lockVersion + 1 } } } };
      }
      if (action === 'testPlanRunCreateIssue') {
        const target = String(cfg.data.runId) === '402' ? runB : runA;
        return {
          data: {
            data: {
              issueId: 902,
              issueCode: 'ISS-902',
              run: { ...target, linkedIssueId: 902, linkedIssueCode: 'ISS-902', linkedIssueStatus: 'open' },
            },
          },
        };
      }
      return baseMock.request(cfg);
    });

    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={{ request } as any} canWrite initialPlanId="101" />
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-open-run-detail="401"]')).toBeTruthy();
      expect(document.querySelector('[data-open-run-detail="402"]')).toBeTruthy();
    });

    // 1. Detail drawer race: open A -> close -> open B -> resolve A late -> B must not display or submit A's evidence
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-run-detail="401"]')!);
    await waitFor(() => {
      expect(pendingRunAResolvers).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-run-detail="402"]')!);
    await waitFor(() => {
      expect(screen.getAllByText('TC-402').length).toBeGreaterThanOrEqual(2);
    });

    pendingRunAResolvers.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.querySelector(`[data-evidence-chip="${EVID_ID_1}"]`)).toBeNull();

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-save-run-detail="true"]')!);
    await waitFor(() => {
      const recordCall = request.mock.calls.find(
        ([cfg]) => cfg.url === 'plmWorkbench:testPlanRunRecord' && String(cfg.data.runId) === '402',
      );
      expect(recordCall).toBeTruthy();
      expect(recordCall![0].data.evidenceAttachmentIds).toBeUndefined();
    });

    // 2. Defect drawer race: open A -> close -> open B -> resolve A late -> B must not show or submit A's evidence
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-create-issue-from-run="401"]')!);
    await waitFor(() => {
      expect(pendingRunAResolvers).toHaveLength(1);
    });
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-create-issue-from-run="402"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-defect-context-box="true"]')?.textContent).toContain('TC-402');
    });

    pendingRunAResolvers.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.querySelector('[data-defect-evidence-picker="true"]')).toBeNull();

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-submit-create-issue="true"]')!);
    await waitFor(() => {
      const issueCall = request.mock.calls.find(
        ([cfg]) => cfg.url === 'plmWorkbench:testPlanRunCreateIssue' && String(cfg.data.runId) === '402',
      );
      expect(issueCall).toBeTruthy();
      expect(issueCall![0].data.evidenceAttachmentIds).toBeUndefined();
    });
  });

  it('clears previous plan report and disables download when switching to a failing plan in TestFullReportPanel', async () => {
    const baseMock = createBatch2MockClient();
    const request = vi.fn(async (cfg: { url: string; method?: string; params?: any; data?: any }) => {
      const action = cfg.url.replace(/^plmWorkbench:/, '');
      if (action === 'testPlanReportGet' && String(cfg.params?.planId) === '102') {
        throw new Error('目标计划报告加载失败');
      }
      return baseMock.request(cfg);
    });

    render(
      <div className="sw-rd-root">
        <TestMgmtView apiClient={{ request } as any} canWrite initialTab="report" />
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-open-full-report="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-full-report="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-report-release-verdict="true"]')?.textContent).toContain('暂缓发布');
      expect(screen.getByText('ISS-901')).toBeTruthy();
      expect(document.querySelector<HTMLButtonElement>('[data-download-full-report-html="true"]')!.disabled).toBe(false);
    });

    await chooseOption(screen.getByRole('combobox', { name: '选择完整报告测试计划' }), '102');

    await waitFor(() => {
      expect(screen.getByText('目标计划报告加载失败')).toBeTruthy();
      expect(document.querySelector('[data-report-release-verdict="true"]')).toBeNull();
      expect(screen.queryByText('ISS-901')).toBeNull();
      expect(document.querySelector<HTMLButtonElement>('[data-download-full-report-html="true"]')!.disabled).toBe(true);
      expect(document.querySelector<HTMLButtonElement>('[data-print-full-report="true"]')!.disabled).toBe(true);
    });
  });

  it('clears stale AI review results and adopted state immediately when switching project or suite scope', async () => {
    const mockApi = createBatch2MockClient();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          initialTab="cases"
          projectOptions={[
            { projectId: 'PRJ-01', projectName: '声学成像仪二代' },
            { projectId: 'PRJ-02', projectName: '便携数采仪' },
          ]}
        />
      </div>,
    );

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-case-ai-review="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-case-ai-review-panel="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-run-ai-review="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-ai-review-metrics="true"]')).toBeTruthy();
      expect(document.querySelector('[data-adopt-finding="0"]')).toBeTruthy();
    });

    // Adopt finding 0
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-adopt-finding="0"]')!);
    await waitFor(() => {
      expect(document.querySelector<HTMLButtonElement>('[data-adopt-finding="0"]')!.textContent).toBe('已采纳');
    });

    // Switch project scope -> review metrics, findings and adopted state are cleared immediately
    await chooseOption(screen.getByRole('combobox', { name: '评审项目' }), 'PRJ-01');
    await waitFor(() => {
      expect(document.querySelector('[data-ai-review-metrics="true"]')).toBeNull();
      expect(document.querySelector('[data-ai-findings-list="true"]')).toBeNull();
      expect(document.querySelector('[data-adopt-all-findings="true"]')).toBeNull();
    });

    // Re-run review -> finding 0 is not marked adopted from previous scope
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-run-ai-review="true"]')!);
    await waitFor(() => {
      expect(document.querySelector<HTMLButtonElement>('[data-adopt-finding="0"]')!.textContent).toBe('采纳写入');
    });

    // Switch suite scope -> review results cleared immediately again
    await chooseOption(screen.getByRole('combobox', { name: '目标目录' }), '1');
    await waitFor(() => {
      expect(document.querySelector('[data-ai-review-metrics="true"]')).toBeNull();
      expect(document.querySelector('[data-ai-findings-list="true"]')).toBeNull();
    });
  });

  it('clears stale dry-run preview and disables confirm import when changing target suite, project, or file', async () => {
    const mockApi = createBatch2MockClient();

    render(
      <div className="sw-rd-root">
        <TestMgmtView
          apiClient={mockApi as any}
          canWrite
          initialTab="cases"
          projectOptions={[
            { projectId: 'PRJ-01', projectName: '声学成像仪二代' },
            { projectId: 'PRJ-02', projectName: '便携数采仪' },
          ]}
        />
      </div>,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-open-case-import="true"]')).toBeTruthy();
    });

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-case-import="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-case-import-dialog="true"]')).toBeTruthy();
    });

    const fileInput = document.querySelector<HTMLInputElement>('[data-import-file-input="true"]')!;
    const goodFile = new File(['good,csv'], 'cases-good.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [goodFile] } });

    await waitFor(() => {
      expect(document.querySelector('[data-import-preview="true"]')).toBeTruthy();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(false);
    });

    // Switching default suite immediately clears old preview and disables confirm button
    await chooseOption(screen.getByRole('combobox', { name: '默认目录' }), '1');
    await waitFor(() => {
      expect(document.querySelector('[data-import-preview="true"]')).toBeNull();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(true);
      expect(document.querySelector('[data-revalidate-case-import="true"]')).toBeTruthy();
    });

    // Re-validate preview restores confirm button
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-revalidate-case-import="true"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-import-preview="true"]')).toBeTruthy();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(false);
    });

    // Switching project also clears old preview and disables confirm button
    await chooseOption(screen.getByRole('combobox', { name: '归属项目' }), 'PRJ-01');
    await waitFor(() => {
      expect(document.querySelector('[data-import-preview="true"]')).toBeNull();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(true);
    });

    // Clearing file input clears preview and keeps confirm disabled
    fireEvent.change(fileInput, { target: { files: [] } });
    await waitFor(() => {
      expect(document.querySelector('[data-import-preview="true"]')).toBeNull();
      expect(document.querySelector('[data-revalidate-case-import="true"]')).toBeNull();
      expect(document.querySelector<HTMLButtonElement>('[data-confirm-case-import="true"]')!.disabled).toBe(true);
    });
  });
});
