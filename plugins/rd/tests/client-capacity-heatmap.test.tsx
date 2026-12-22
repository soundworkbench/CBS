// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CAPACITY_DEPT_CODES,
  CAPACITY_DEPT_META,
  formatYearMonth,
  type CapacityHeatmapResponse,
} from '../src/shared/capacity-baseline/index';
import { CapacityHeatmapView } from '../src/client/capacity-baseline/CapacityHeatmapView';
import { KIT_RECORDS_STYLE_ID } from '../src/client/capacity-baseline/capacityBaselineStyles';

afterEach(() => {
  cleanup();
  document.getElementById(KIT_RECORDS_STYLE_ID)?.remove();
});

function buildFixtureHeatmap(): CapacityHeatmapResponse {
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
            budgetId: 11,
            budgetLockVersion: 3,
            budgetConfigured: true,
            headcountFte: 3,
            availableHours: 504,
            loggedHours: 410,
            plannedHours: 170,
            totalDemandHours: 580,
            utilizationPct: 115.1,
            band: 'overloaded_gt105' as const,
            isOverloaded: true,
            configHint: null,
            topProjects: [
              {
                projectId: 'P-100',
                projectName: '声学成像主机 X1',
                loggedHours: 300,
                plannedHours: 120,
                totalHours: 420,
                sharePct: 72.4,
              },
            ],
          };
        }
        if (deptCode === 'hardware' && idx === 1) {
          return {
            deptCode,
            deptName: meta.name,
            yearMonth: ym,
            budgetId: 12,
            budgetLockVersion: 2,
            budgetConfigured: true,
            headcountFte: 2.5,
            availableHours: 420,
            loggedHours: 200,
            plannedHours: 215,
            totalDemandHours: 415,
            utilizationPct: 98.8,
            band: 'tight_95_105' as const,
            isOverloaded: false,
            configHint: null,
            topProjects: [
              {
                projectId: 'P-200',
                projectName: '高速采样板卡 V2',
                loggedHours: 180,
                plannedHours: 160,
                totalHours: 340,
                sharePct: 81.9,
              },
            ],
          };
        }
        if (deptCode === 'measurement' && idx === 2) {
          return {
            deptCode,
            deptName: meta.name,
            yearMonth: ym,
            budgetId: 13,
            budgetLockVersion: 1,
            budgetConfigured: true,
            headcountFte: 2,
            availableHours: 336,
            loggedHours: 100,
            plannedHours: 80,
            totalDemandHours: 180,
            utilizationPct: 53.6,
            band: 'under_70' as const,
            isOverloaded: false,
            configHint: null,
            topProjects: [],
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
            loggedHours: 32,
            plannedHours: 16,
            totalDemandHours: 48,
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
          loggedHours: 220,
          plannedHours: 50,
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

describe('CapacityHeatmapView (HeatmapMatrix integration)', () => {
  it('renders 7x6 HeatmapMatrix cells with semantic tones and idempotently injects kit records.css', () => {
    const heatmap = buildFixtureHeatmap();
    const { rerender } = render(
      <CapacityHeatmapView
        heatmap={heatmap}
        loading={false}
        startMonth="2026-06"
        onChangeStartMonth={vi.fn()}
        onOpenBudgetModal={vi.fn()}
      />,
    );

    // Idempotent records.css injection
    expect(document.querySelectorAll(`#${KIT_RECORDS_STYLE_ID}`)).toHaveLength(1);
    rerender(
      <CapacityHeatmapView
        heatmap={heatmap}
        loading={false}
        startMonth="2026-06"
        onChangeStartMonth={vi.fn()}
        onOpenBudgetModal={vi.fn()}
      />,
    );
    expect(document.querySelectorAll(`#${KIT_RECORDS_STYLE_ID}`)).toHaveLength(1);

    // Matrix renders 7 departments x 6 months = 42 cell buttons
    const matrix = within(screen.getByRole('table', { name: '部门 FTE 产能热力矩阵' }));
    expect(matrix.getAllByRole('button')).toHaveLength(42);

    const overloadBtn = matrix.getByRole('button', { name: '软件与算法组，2026-06，115.1%' });
    expect(overloadBtn.getAttribute('data-tone')).toBe('danger');
    expect(overloadBtn.getAttribute('data-level')).toBe('4');
    expect(overloadBtn.getAttribute('aria-pressed')).toBe('true');

    const tightBtn = matrix.getByRole('button', { name: '硬件组，2026-07，98.8%' });
    expect(tightBtn.getAttribute('data-tone')).toBe('warning');
    expect(tightBtn.getAttribute('data-level')).toBe('3');

    const healthyBtn = matrix.getByRole('button', { name: '硬件组，2026-06，80.4%' });
    expect(healthyBtn.getAttribute('data-tone')).toBe('success');
    expect(healthyBtn.getAttribute('data-level')).toBe('2');

    const surplusBtn = matrix.getByRole('button', { name: '测量组，2026-08，53.6%' });
    expect(surplusBtn.getAttribute('data-tone')).toBe('info');
    expect(surplusBtn.getAttribute('data-level')).toBe('1');

    const unconfiguredBtn = matrix.getByRole('button', { name: '项目管理(PMO)，2026-06，待配置' });
    expect(unconfiguredBtn.getAttribute('data-tone')).toBe('neutral');
    expect(unconfiguredBtn.getAttribute('data-level')).toBe('0');
  });

  it('switches selected cell drilldown on click and passes selected cell to onOpenBudgetModal', () => {
    const onOpenBudgetModal = vi.fn();
    render(
      <CapacityHeatmapView
        heatmap={buildFixtureHeatmap()}
        loading={false}
        startMonth="2026-06"
        onChangeStartMonth={vi.fn()}
        onOpenBudgetModal={onOpenBudgetModal}
      />,
    );

    const detail = screen.getByTestId('heatmap-cell-detail');
    expect(detail.textContent).toContain('软件与算法组 · 2026-06');
    expect(detail.textContent).toContain('声学成像主机 X1');

    // Click hardware 2026-07 cell
    fireEvent.click(screen.getByRole('button', { name: '硬件组，2026-07，98.8%' }));
    expect(detail.textContent).toContain('硬件组 · 2026-07');
    expect(detail.textContent).toContain('2.5 FTE');
    expect(detail.textContent).toContain('高速采样板卡 V2');

    fireEvent.click(screen.getByTestId('edit-selected-cell-budget-btn'));
    expect(onOpenBudgetModal).toHaveBeenCalledWith({
      deptCode: 'hardware',
      yearMonth: '2026-07',
      headcountFte: 2.5,
      availableHours: 420,
      lockVersion: 2,
    });

    // Click unconfigured PMO cell and verify Alert hint & modal trigger
    fireEvent.click(screen.getByRole('button', { name: '项目管理(PMO)，2026-06，待配置' }));
    expect(detail.textContent).toContain('未配置月度产能预算，请点击配置 FTE 产能池');
    expect(screen.getByTestId('edit-selected-cell-budget-btn').textContent).toContain('立即配置当月 FTE');

    fireEvent.click(screen.getByTestId('open-budget-config-btn'));
    expect(onOpenBudgetModal).toHaveBeenLastCalledWith({
      deptCode: 'pm_pmo',
      yearMonth: '2026-06',
      headcountFte: undefined,
      availableHours: undefined,
      lockVersion: null,
    });
  });

  it('triggers onChangeStartMonth for previous month, next month, and current month buttons', () => {
    const onChangeStartMonth = vi.fn();
    render(
      <CapacityHeatmapView
        heatmap={buildFixtureHeatmap()}
        loading={false}
        startMonth="2026-06"
        onChangeStartMonth={onChangeStartMonth}
        onOpenBudgetModal={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('heatmap-prev-month-btn'));
    expect(onChangeStartMonth).toHaveBeenNthCalledWith(1, '2026-05');

    fireEvent.click(screen.getByTestId('heatmap-next-month-btn'));
    expect(onChangeStartMonth).toHaveBeenNthCalledWith(2, '2026-07');

    fireEvent.click(screen.getByTestId('heatmap-current-month-btn'));
    expect(onChangeStartMonth).toHaveBeenNthCalledWith(3, formatYearMonth(new Date()));
  });

  it('renders loading state and empty state cleanly', () => {
    const { rerender } = render(
      <CapacityHeatmapView
        heatmap={null}
        loading={true}
        startMonth="2026-06"
        onChangeStartMonth={vi.fn()}
        onOpenBudgetModal={vi.fn()}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain('正在加载部门 FTE 产能热力图');
    expect((screen.getByTestId('heatmap-prev-month-btn') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('open-budget-config-btn') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('heatmap-cell-detail')).toBeNull();

    rerender(
      <CapacityHeatmapView
        heatmap={{
          startMonth: '2026-06',
          months: [],
          departments: [],
          summary: {
            totalDepartments: 0,
            totalCells: 0,
            configuredCells: 0,
            unconfiguredCells: 0,
            overloadedCells: 0,
            severeOverloadedCells: 0,
            peakUtilizationPct: null,
            peakCell: null,
            degradedSources: [],
          },
        }}
        loading={false}
        startMonth="2026-06"
        onChangeStartMonth={vi.fn()}
        onOpenBudgetModal={vi.fn()}
      />,
    );

    expect(screen.getByRole('status').textContent).toContain('暂无矩阵数据');
    expect(screen.queryByTestId('heatmap-cell-detail')).toBeNull();
  });
});
