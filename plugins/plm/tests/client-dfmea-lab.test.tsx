// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DfmeaLabPanel,
  type DfmeaLabApiClient,
} from '../src/client/dfmea-lab/index';
import {
  getLabTestTemplatePreset,
  type DfmeaItemRecord,
  type DfmeaListResponse,
  type DfmeaProjectOption,
  type LabMetricsCompareResponse,
  type LabTestMetricListResponse,
  type LabTestMetricRecord,
} from '../src/shared/dfmea-lab/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  act(() => {
    const proto =
      element instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    descriptor?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM inline style must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

const PROJECT_OPTIONS: DfmeaProjectOption[] = [
  { id: 501, work_item_id: 'PROJ-2026-LAB1500', name: 'LAB1500 测量仪项目' },
];

function makeFixtures(): {
  dfmeaList: DfmeaListResponse;
  labList: LabTestMetricListResponse;
  compareResult: LabMetricsCompareResponse;
} {
  const highRiskItem: DfmeaItemRecord = {
    id: 101,
    dfmea_code: 'DFMEA-2026-001',
    project_id: 501,
    product_sap_code: '7019999919',
    subsystem: 'ex_safety',
    function_desc: '本安电源限流保护',
    failure_mode: '瞬态浪涌击穿限流回路',
    failure_effect: '超出本安火花安全系数',
    failure_cause: 'TVS 钳位电压余量不足',
    severity_s: 9,
    occurrence_o: 4,
    detection_d: 5,
    rpn_initial: 180,
    recommended_action: '增加双冗余限流电阻与低钳位 TVS',
    owner_name: '硬件工程师',
    post_s: null,
    post_o: null,
    post_d: null,
    rpn_residual: null,
    status: 'open',
    linked_task_id: null,
    lock_version: 1,
    created_by_user_id: 10,
    created_by_name: '硬件工程师',
    updated_by_user_id: 10,
    updated_by_name: '硬件工程师',
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:00:00.000Z',
    is_high_risk: true,
  };

  const unboundItem: DfmeaItemRecord = {
    ...highRiskItem,
    id: 102,
    dfmea_code: 'DFMEA-2026-002',
    project_id: null,
    severity_s: 5,
    occurrence_o: 3,
    detection_d: 3,
    rpn_initial: 45,
    is_high_risk: false,
  };

  const emcReport: LabTestMetricRecord = {
    id: 201,
    report_code: 'LAB-EMC-2026-001',
    product_sap_code: '7019999919',
    project_id: 501,
    test_domain: 'emc',
    test_standard: 'EN 55032 Class B',
    hw_rev: 'V1.2',
    fw_version: 'v1.2.0',
    metrics_json: [
      {
        key: 'conducted_emission',
        label: '传导骚扰余量 (CE)',
        targetSpec: '>= +3.0',
        measuredValue: '+6.2',
        unit: 'dB',
        margin: '+3.2 dB',
        passed: true,
      },
      {
        key: 'radiated_emission',
        label: '辐射骚扰余量 (RE)',
        targetSpec: '>= +3.0',
        measuredValue: '+1.5',
        unit: 'dB',
        margin: '-1.5 dB',
        passed: false,
      },
    ],
    overall_result: 'conditional',
    vault_file_id: 700,
    tested_at: '2026-12-05T08:00:00.000Z',
    lab_name: 'CNAS EMC 实验室',
    lock_version: 1,
    created_by_user_id: 20,
    created_by_name: '测试负责人',
    updated_by_user_id: 20,
    updated_by_name: '测试负责人',
    created_at: '2026-12-05T08:00:00.000Z',
    updated_at: '2026-12-05T08:00:00.000Z',
  };

  return {
    dfmeaList: {
      rows: [highRiskItem, unboundItem],
      total: 2,
      page: 1,
      pageSize: 50,
      summary: {
        total: 2,
        highRiskCount: 1,
        openCount: 2,
        actionAssignedCount: 0,
        mitigatedCount: 0,
        acceptedCount: 0,
        maxRpnInitial: 180,
      },
    },
    labList: {
      rows: [emcReport],
      total: 1,
      page: 1,
      pageSize: 50,
      countsByDomain: { acoustic: 0, emc: 1, ex_proof: 0, ip_ingress: 0, reliability_env: 0 },
      countsByResult: { pass: 0, conditional: 1, fail: 0 },
    },
    compareResult: {
      product_sap_code: '7019999919',
      test_domain: 'reliability_env',
      hw_revs: ['V1.0', 'V1.1'],
      reports: [emcReport],
      series: [
        {
          group_key: 'reliability_env::gb/t 2423.1::boot_latency',
          test_domain: 'reliability_env',
          test_standard: 'GB/T 2423.1',
          key: 'boot_latency',
          label: '冷启动延迟',
          unit: 'ms',
          targetSpec: '<= 2000',
          points: [
            {
              report_id: 200,
              report_code: 'LAB-ENV-2026-002',
              hw_rev: 'V1.0',
              fw_version: 'v1.0.0',
              tested_at: '2026-10-15T00:00:00.000Z',
              measuredValue: '500',
              unit: 'ms',
              numericValue: 500,
              normalizedValue: 500,
              normalizedUnit: 'ms',
              targetSpec: '<= 2000',
              margin: '+1500 ms',
              numericMargin: 1500,
              passed: true,
            },
            {
              report_id: 201,
              report_code: 'LAB-ENV-2026-003',
              hw_rev: 'V1.1',
              fw_version: 'v1.1.0',
              tested_at: '2026-11-01T00:00:00.000Z',
              measuredValue: '1',
              unit: 's',
              numericValue: 1,
              normalizedValue: 1000,
              normalizedUnit: 'ms',
              targetSpec: '<= 2',
              margin: '+1 s',
              numericMargin: 1,
              passed: true,
            },
          ],
          comparable: true,
          comparable_rev_count: 2,
          limit_changed: false,
          delta: 500,
          deltaSummary: '+500 ms',
          improved: false,
        },
      ],
    },
  };
}

function makeMockApi(): DfmeaLabApiClient {
  const fixtures = makeFixtures();
  return {
    listProjects: vi.fn().mockResolvedValue({ projects: PROJECT_OPTIONS }),
    listDfmea: vi.fn().mockResolvedValue(fixtures.dfmeaList),
    getDfmea: vi.fn().mockResolvedValue(fixtures.dfmeaList.rows[0]),
    createDfmea: vi.fn().mockResolvedValue(fixtures.dfmeaList.rows[0]),
    updateDfmea: vi.fn().mockResolvedValue({
      ...fixtures.dfmeaList.rows[0],
      post_s: 9,
      post_o: 2,
      post_d: 2,
      rpn_residual: 36,
      status: 'mitigated',
      lock_version: 2,
    }),
    deleteDfmea: vi.fn().mockResolvedValue({ deletedId: 101 }),
    convertDfmeaToTask: vi.fn().mockResolvedValue({
      dfmea: {
        ...fixtures.dfmeaList.rows[0],
        linked_task_id: 301,
        status: 'action_assigned',
        lock_version: 2,
      },
      task: {
        id: 301,
        task_code: 'TSK-2026-001',
        project_id: 'PROJ-2026-LAB1500',
        phase: '开发',
        title: '[DFMEA DFMEA-2026-001] 增加双冗余限流电阻与低钳位 TVS',
        task_type: 'review_action',
        priority: 'P0',
        status: 'todo',
        owner_role: '硬件工程师',
        assignee_name: '硬件工程师',
      },
    }),
    listLabTemplates: vi.fn().mockResolvedValue({
      templates: [getLabTestTemplatePreset('acoustic')],
    }),
    listLabMetrics: vi.fn().mockResolvedValue(fixtures.labList),
    getLabMetric: vi.fn().mockResolvedValue(fixtures.labList.rows[0]),
    createLabMetric: vi.fn().mockResolvedValue(fixtures.labList.rows[0]),
    updateLabMetric: vi.fn().mockResolvedValue(fixtures.labList.rows[0]),
    deleteLabMetric: vi.fn().mockResolvedValue({ deletedId: 201 }),
    compareLabMetrics: vi.fn().mockResolvedValue(fixtures.compareResult),
  };
}

describe('Wave 4B Lane Q — Client Guardrails (Zero antd, < 550 lines, Zero border-left)', () => {
  it('contains zero antd imports and keeps every client .tsx file strictly under 550 lines', () => {
    const clientDir = path.resolve(__dirname, '../src/client/dfmea-lab');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const f of files) {
      const content = fs.readFileSync(path.join(clientDir, f), 'utf8');
      expect(content, `${f} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${f} must not use colored borderLeft stripe`).not.toMatch(/borderLeft/);
      if (f.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${f} must stay strictly < 550 lines`).toBeLessThan(550);
      }
    }
  });
});

describe('Wave 4B Lane Q — DfmeaLabPanel Interactive UI', () => {
  it('binds real IPD project on DFMEA create & convert, and prompts for project when unbound', async () => {
    const api = makeMockApi();
    await act(async () => {
      root.render(<DfmeaLabPanel apiClient={api} projectOptions={PROJECT_OPTIONS} />);
    });

    assertNoColoredBorderLeft(container);
    const riskDot = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-testid="dfmea-risk-dot-101"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(riskDot.style.backgroundColor).toBe('var(--cs-danger-fg)');

    // Row 101 has project_id=501 -> clicking convert passes real project_id=501 directly
    const row101 = await waitFor(() => {
      const el = container.querySelector<HTMLElement>('[data-testid="dfmea-row-101"]');
      expect(el).toBeTruthy();
      return el!;
    });
    const convertBtn101 = Array.from(row101.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('转研发任务'),
    )!;
    await act(async () => {
      convertBtn101.click();
    });
    expect(api.convertDfmeaToTask).toHaveBeenCalledWith({
      id: 101,
      expected_lock_version: 1,
      project_id: 501,
    });

    // Row 102 has project_id=null -> clicking convert opens project selector instead of using SAP code
    const row102 = container.querySelector<HTMLElement>('[data-testid="dfmea-row-102"]')!;
    const convertBtn102 = Array.from(row102.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('转研发任务'),
    )!;
    await act(async () => {
      convertBtn102.click();
    });
    const projPicker = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="转任务目标项目"]')!;
    expect(projPicker).toBeTruthy();
    await chooseOption(projPicker, '501');
    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('确认派发至项目 WBS'),
    )!;
    await act(async () => {
      confirmBtn.click();
    });
    expect(api.convertDfmeaToTask).toHaveBeenCalledWith({
      id: 102,
      expected_lock_version: 1,
      project_id: 501,
    });
  });

  it('prevents submitting raw lab templates without real measurements/date/verdict and displays normalized unit comparison', async () => {
    const api = makeMockApi();
    await act(async () => {
      root.render(<DfmeaLabPanel apiClient={api} projectOptions={PROJECT_OPTIONS} />);
    });

    const labTab = container.querySelector<HTMLButtonElement>('[data-testid="segment-tab-lab"]')!;
    await act(async () => {
      labTab.click();
    });

    // Open lab create form -> template leaves measuredValue/margin empty and verdicts unset
    const openCreateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('录入试验指标'),
    )!;
    await act(async () => {
      openCreateBtn.click();
    });

    const domainSelect = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="试验域"]')!;
    await chooseOption(domainSelect, 'ex_proof');
    const exMarkingInput = container.querySelector<HTMLInputElement>('input[aria-label="实测值-ex_proof_1"]')!;
    expect(exMarkingInput.value).toBe('');
    const overallSelect = container.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="综合结论"]')!;
    expect(overallSelect.dataset.value).toBe('');

    // Trying to submit with only product SAP code -> blocked client-side, createLabMetric NOT called!
    setNativeValue(container.querySelector<HTMLInputElement>('input[aria-label="试验产品料号"]')!, '7019999919');
    const form = container.querySelector<HTMLFormElement>('[data-testid="lab-create-form"]')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(api.createLabMetric).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="lab-create-validation-error"]')).toBeTruthy();

    // Fill explicit date, overall result, and all 4 ex_proof measurements + verdicts -> submits!
    setNativeValue(container.querySelector<HTMLInputElement>('input[aria-label="试验日期"]')!, '2026-12-08');
    await chooseOption(overallSelect, 'pass');
    for (const [k, val] of [
      ['ex_proof_1', '4.1'],
      ['ex_proof_2', '78.4'],
      ['ex_proof_3', '1.82'],
      ['ex_proof_4', '5.2'],
    ]) {
      setNativeValue(container.querySelector<HTMLInputElement>(`input[aria-label="实测值-${k}"]`)!, val);
      await chooseOption(container.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="单项判定-${k}"]`)!, 'true');
    }
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(api.createLabMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        product_sap_code: '7019999919',
        test_domain: 'ex_proof',
        tested_at: '2026-12-08',
        overall_result: 'pass',
      }),
    );

    // Cross-hardware-revision comparison displays normalized unit hint (= 1000 ms) and +500 ms delta
    setNativeValue(container.querySelector<HTMLInputElement>('input[aria-label="对比产品料号"]')!, '7019999919');
    const compareBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('生成版本对比'),
    )!;
    await act(async () => {
      compareBtn.click();
    });
    await waitFor(() => {
      expect(container.textContent).toContain('+500 ms');
      expect(container.textContent).toContain('= 1000 ms');
    });
    assertNoColoredBorderLeft(container);
  });
});
