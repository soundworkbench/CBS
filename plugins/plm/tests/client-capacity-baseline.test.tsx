// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CAPACITY_DEPT_CODES,
  CAPACITY_DEPT_META,
  type CapacityHeatmapResponse,
  type ScheduleBaselineComparisonResponse,
  type ScheduleBaselinesListResponse,
} from '../src/shared/capacity-baseline/index';
import {
  CapacityBaselineApiError,
  CapacityBaselinePanel,
  compareScheduleBaselineApi,
  fetchScheduleBaselinesApi,
  setCapacityBaselineApiClient,
} from '../src/client/capacity-baseline/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setCapacityBaselineApiClient(null);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setCapacityBaselineApiClient(null);
  vi.restoreAllMocks();
});

function setInputValue(el: HTMLInputElement, value: string) {
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  desc?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function makeMockHeatmap(): CapacityHeatmapResponse {
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  return {
    startMonth: '2026-06',
    months,
    departments: CAPACITY_DEPT_CODES.map((deptCode) => {
      const meta = CAPACITY_DEPT_META[deptCode];
      const cells = months.map((ym, idx) => {
        if (deptCode === 'software' && idx === 0) {
          return {
            deptCode,
            deptName: meta.name,
            yearMonth: ym,
            budgetId: 10,
            budgetLockVersion: 1,
            budgetConfigured: true,
            headcountFte: 3,
            availableHours: 504,
            loggedHours: 420,
            plannedHours: 160,
            totalDemandHours: 580,
            utilizationPct: 115.1,
            band: 'overloaded_gt105' as const,
            isOverloaded: true,
            configHint: null,
            topProjects: [
              {
                projectId: 'P-DEMO5106',
                projectName: 'DEMO5106 测试设备',
                loggedHours: 320,
                plannedHours: 100,
                totalHours: 420,
                sharePct: 72.4,
              },
            ],
          };
        }
        if (deptCode === 'pm_pmo' && idx === 0) {
          return {
            deptCode,
            deptName: meta.name,
            yearMonth: ym,
            budgetId: null,
            budgetLockVersion: null,
            budgetConfigured: false,
            headcountFte: 0,
            availableHours: 0,
            loggedHours: 40,
            plannedHours: 0,
            totalDemandHours: 40,
            utilizationPct: null,
            band: 'under_70' as const,
            isOverloaded: false,
            configHint: '未配置月度产能预算，请点击配置 FTE 产能池',
            topProjects: [],
          };
        }
        return {
          deptCode,
          deptName: meta.name,
          yearMonth: ym,
          budgetId: 100 + idx,
          budgetLockVersion: 1,
          budgetConfigured: true,
          headcountFte: 2,
          availableHours: 336,
          loggedHours: 240,
          plannedHours: 30,
          totalDemandHours: 270,
          utilizationPct: 80.4,
          band: 'optimal_70_95' as const,
          isOverloaded: false,
          configHint: null,
          topProjects: [],
        };
      });
      return {
        deptCode,
        deptName: meta.name,
        cells,
        avgUtilizationPct: deptCode === 'software' ? 86.2 : 80.4,
        overloadedMonthCount: deptCode === 'software' ? 1 : 0,
        unconfiguredMonthCount: deptCode === 'pm_pmo' ? 1 : 0,
      };
    }),
    summary: {
      totalDepartments: 7,
      totalCells: 42,
      configuredCells: 41,
      unconfiguredCells: 1,
      overloadedCells: 1,
      severeOverloadedCells: 1,
      peakUtilizationPct: 115.1,
      peakCell: {
        deptCode: 'software',
        deptName: '软件与算法组',
        yearMonth: '2026-06',
        utilizationPct: 115.1,
      },
      degradedSources: [],
    },
  };
}

function makeMockBaselinesList(): ScheduleBaselinesListResponse {
  return {
    items: [
      {
        id: 1,
        projectId: 42,
        projectCode: 'DEMO-X1',
        projectName: '新一代测量成像平台',
        baselineTag: 'PDCP-BL1',
        gateCode: 'PDCP',
        milestoneCount: 3,
        frozenAt: '2026-05-20T08:00:00.000Z',
        frozenByName: 'PDT经理',
        isActive: true,
        notes: 'PDCP 决策锁定',
      },
    ],
    projects: [
      {
        projectId: 42,
        projectCode: 'DEMO-X1',
        projectName: '新一代测量成像平台',
        stage: '开发',
        activeBaselineTag: 'PDCP-BL1',
      },
    ],
    total: 1,
  };
}

function makeMockComparison(): ScheduleBaselineComparisonResponse {
  return {
    project: {
      projectId: 42,
      projectCode: 'DEMO-X1',
      projectName: '新一代测量成像平台',
      stage: '开发',
    },
    baseline: {
      id: 1,
      projectId: 42,
      projectCode: 'DEMO-X1',
      projectName: '新一代测量成像平台',
      baselineTag: 'PDCP-BL1',
      gateCode: 'PDCP',
      milestones: [],
      frozenAt: '2026-05-20T08:00:00.000Z',
      frozenByUserId: '2001',
      frozenByName: 'PDT经理',
      isActive: true,
      notes: 'PDCP 决策锁定',
      createdAt: '2026-05-20T08:00:00.000Z',
    },
    availableBaselines: makeMockBaselinesList().items,
    nodes: [
      {
        nodeCode: 'TR3',
        nodeKey: 'tr3',
        nodeName: 'TR3 概要设计评审',
        stageLabel: '计划',
        status: 'done',
        baselinePlannedEnd: '2026-06-10',
        currentPlannedEnd: '2026-06-10',
        actualEnd: '2026-06-07',
        effectiveCurrentDate: '2026-06-07',
        slipDays: -3,
        varianceStatus: 'ahead',
        isHiddenSlip: false,
      },
      {
        nodeCode: 'TR4',
        nodeKey: 'tr4',
        nodeName: 'TR4 原型机评审',
        stageLabel: '开发',
        status: 'doing',
        baselinePlannedEnd: '2026-07-01',
        currentPlannedEnd: '2026-07-15',
        actualEnd: null,
        effectiveCurrentDate: '2026-07-15',
        slipDays: 14,
        varianceStatus: 'hidden_slip',
        isHiddenSlip: true,
      },
      {
        nodeCode: 'TR5',
        nodeKey: 'tr5',
        nodeName: 'TR5 DVT 样机验证',
        stageLabel: '验证',
        status: 'not_started',
        baselinePlannedEnd: '2026-08-15',
        currentPlannedEnd: '2026-08-15',
        actualEnd: null,
        effectiveCurrentDate: '2026-08-15',
        slipDays: 0,
        varianceStatus: 'on_time',
        isHiddenSlip: false,
      },
    ],
    summary: {
      totalMilestones: 3,
      comparableMilestones: 3,
      onTimeOrAheadCount: 2,
      delayedCount: 1,
      commitmentAchievementRatePct: 66.7,
      maxSlipDays: 14,
      maxSlipNode: {
        nodeCode: 'TR4',
        nodeName: 'TR4 原型机评审',
        slipDays: 14,
        baselinePlannedEnd: '2026-07-01',
        effectiveCurrentDate: '2026-07-15',
      },
      hiddenSlipCount: 1,
      hasHiddenSlipAlert: true,
      hiddenSlipAlerts: [
        {
          nodeCode: 'TR4',
          nodeName: 'TR4 原型机评审',
          slipDays: 14,
          baselinePlannedEnd: '2026-07-01',
          currentPlannedEnd: '2026-07-15',
          reason: '计划完成日较基线承诺推迟 14 天，但节点当前延期天数为 0',
        },
      ],
    },
  };
}

describe('CapacityBaselinePanel JSDOM behavior', () => {
  it('renders 7x6 FTE heatmap, overload indicator, unconfigured hint, and budget modal submit', async () => {
    const onFetchHeatmap = vi.fn(async () => makeMockHeatmap());
    const onUpsertBudget = vi.fn(async (input) => ({
      id: 99,
      deptCode: input.deptCode,
      deptName: input.deptName || '软件与算法组',
      yearMonth: input.yearMonth,
      headcountFte: input.headcountFte,
      availableHours: input.availableHours || 672,
      lockVersion: 2,
      updatedByName: 'PMO管理员',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
    }));

    await act(async () => {
      root.render(
        <CapacityBaselinePanel
          initialStartMonth="2026-06"
          onFetchHeatmap={onFetchHeatmap}
          onUpsertBudget={onUpsertBudget}
        />,
      );
    });

    expect(onFetchHeatmap).toHaveBeenCalledWith({ startMonth: '2026-06', months: 6 });
    expect(container.querySelector('[data-testid="capacity-heatmap-table"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="heatmap-matrix"]')).not.toBeNull();
    // Overload cell (>105%, tone=danger level=4) & Top project visible
    const overloadCell = container.querySelector<HTMLButtonElement>(
      'button.sw-rc-heatmap-value[data-tone="danger"][aria-label*="软件与算法组"][aria-label*="2026-06"]',
    );
    expect(overloadCell).not.toBeNull();
    expect(overloadCell?.getAttribute('data-level')).toBe('4');
    expect(overloadCell?.textContent).toContain('115.1%');
    expect(container.textContent).toContain('超载单元格 (>105%)');
    expect(container.textContent).toContain('DEMO5106 测试设备');
    // Unconfigured cell shows graceful prompt without NaN/Infinity
    const pmoCell = container.querySelector<HTMLButtonElement>(
      'button.sw-rc-heatmap-value[aria-label*="项目管理(PMO)"][aria-label*="2026-06"]',
    );
    expect(pmoCell?.textContent).toContain('待配置');
    expect(container.textContent).not.toContain('NaN');
    expect(container.textContent).not.toContain('Infinity');

    // Open budget config modal & save
    const configBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="open-budget-config-btn"]',
    )!;
    await act(async () => {
      configBtn.click();
    });
    expect(container.querySelector('[data-testid="capacity-budget-modal"]')).not.toBeNull();

    const fteInput = container.querySelector<HTMLInputElement>('[data-testid="budget-fte-input"]')!;
    await act(async () => {
      setInputValue(fteInput, '4');
    });

    const saveBtn = container.querySelector<HTMLButtonElement>('[data-testid="budget-save-btn"]')!;
    await act(async () => {
      saveBtn.click();
    });

    expect(onUpsertBudget).toHaveBeenCalledTimes(1);
    expect(onUpsertBudget.mock.calls[0]?.[0]).toMatchObject({
      headcountFte: 4,
      availableHours: 672,
    });
    expect(container.querySelector('[data-testid="capacity-baseline-notice"]')?.textContent).toContain(
      '4 FTE',
    );
  });

  it('switches to PDCP baseline segment, renders +14d/-3d variance, hidden slip banner, and freeze action', async () => {
    const onFetchHeatmap = vi.fn(async () => makeMockHeatmap());
    const onFetchBaselines = vi.fn(async () => makeMockBaselinesList());
    const onCompareBaseline = vi.fn(async () => makeMockComparison());
    const onFreezeBaseline = vi.fn(async (input) => ({
      id: 2,
      projectId: input.projectId ?? 42,
      projectCode: 'DEMO-X1',
      projectName: '新一代测量成像平台',
      baselineTag: input.baselineTag || 'PDCP-BL2',
      gateCode: input.gateCode,
      milestones: [
        {
          nodeCode: 'TR4',
          nodeKey: 'tr4',
          nodeName: 'TR4 原型机评审',
          stageLabel: '开发',
          baselinePlannedEnd: '2026-07-15',
        },
      ],
      frozenAt: '2026-06-20T10:00:00.000Z',
      frozenByUserId: '2001',
      frozenByName: 'PDT经理',
      isActive: true,
      notes: input.notes || '',
      createdAt: '2026-06-20T10:00:00.000Z',
    }));

    await act(async () => {
      root.render(
        <CapacityBaselinePanel
          initialStartMonth="2026-06"
          onFetchHeatmap={onFetchHeatmap}
          onFetchBaselines={onFetchBaselines}
          onCompareBaseline={onCompareBaseline}
          onFreezeBaseline={onFreezeBaseline}
        />,
      );
    });

    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((tab) => [tab.textContent, tab.title])).toEqual([
      ['产能热图', '部门 FTE 产能负荷热力图'],
      ['基线偏差', 'PDCP 计划基线与偏差对比'],
    ]);

    const baselineTab = container.querySelector<HTMLButtonElement>(
      '[data-testid="segment-baseline-btn"]',
    )!;
    await act(async () => {
      baselineTab.click();
    });

    expect(onFetchBaselines).toHaveBeenCalledTimes(1);
    expect(onCompareBaseline).toHaveBeenCalledWith({ projectId: 42, baselineId: undefined });
    await waitFor(() => {
      expect(container.querySelector('[data-testid="slip-days-TR3"]')?.textContent).toBe('-3d');
      expect(container.querySelector('[data-testid="slip-days-TR4"]')?.textContent).toBe('+14d');
      expect(container.querySelector('[data-testid="slip-days-TR5"]')?.textContent).toBe('0d');
    });
    expect(container.querySelector('[data-testid="hidden-slip-alert-banner"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="baseline-achievement-rate"]')?.textContent).toBe(
      '66.7%',
    );

    // Open freeze form and submit new baseline
    const toggleFreezeBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="toggle-freeze-baseline-btn"]',
    )!;
    await act(async () => {
      toggleFreezeBtn.click();
    });

    const tagInput = container.querySelector<HTMLInputElement>('[data-testid="freeze-tag-input"]')!;
    await act(async () => {
      setInputValue(tagInput, 'PDCP-BL2');
    });

    const confirmBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="confirm-freeze-baseline-btn"]',
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(onFreezeBaseline).toHaveBeenCalledWith({
      projectId: 42,
      gateCode: 'PDCP',
      baselineTag: 'PDCP-BL2',
      notes: '',
    });
    expect(container.querySelector('[data-testid="capacity-baseline-notice"]')?.textContent).toContain(
      'PDCP-BL2',
    );
  });
});

describe('Client API Unsafe BIGINT Rejection', () => {
  it('rejects unsafe JS numbers (> MAX_SAFE_INTEGER) before serializing GET requests without calling fetch or apiClient', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const requestSpy = vi.fn();
    setCapacityBaselineApiClient({ request: requestSpy } as any);

    await expect(
      compareScheduleBaselineApi({ projectId: '9007199254740993', baselineId: 9007199254740992 }),
    ).rejects.toMatchObject({ status: 400, code: 'INVALID_BIGINT_ID' });

    await expect(
      fetchScheduleBaselinesApi({ projectId: 1e20 }),
    ).rejects.toBeInstanceOf(CapacityBaselineApiError);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(requestSpy).not.toHaveBeenCalled();
  });
});

describe('Architectural & Line-Count Guardrails', () => {
  it('enforces zero antd imports, zero thick left color bars, and strict file line limits', () => {
    const clientDir = path.resolve(__dirname, '../src/client/capacity-baseline');
    const serverDir = path.resolve(__dirname, '../src/server/capacity-baseline');

    for (const file of fs.readdirSync(clientDir)) {
      const fullPath = path.join(clientDir, file);
      const src = fs.readFileSync(fullPath, 'utf8');
      const lines = src.split(/\r?\n/).length;

      expect(src, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(src, `${file} must not use thick left color bars`).not.toMatch(/borderLeft|border-left/i);
      if (file.endsWith('.tsx')) {
        expect(lines, `${file} exceeds 550 lines (${lines})`).toBeLessThan(550);
      }
    }

    for (const file of fs.readdirSync(serverDir)) {
      const fullPath = path.join(serverDir, file);
      const src = fs.readFileSync(fullPath, 'utf8');
      const lines = src.split(/\r?\n/).length;
      if (file.endsWith('.ts')) {
        expect(lines, `${file} exceeds 600 lines (${lines})`).toBeLessThan(600);
      }
    }
  });
});
