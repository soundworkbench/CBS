// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { clearSwrCache } from '../src/client/api/routeCache';
import { CbbShelfView } from '../src/client/components/CbbShelfView';
import { BizOverviewView } from '../src/client/product-cockpit/BizOverviewView';
import { PlanPortfolioView, PlanRoadmapView } from '../src/client/product-hub/PlanRoadmapPortfolioViews';
import { FinancialSandbox } from '../src/client/product-hub/PlanningCases';
import { ScheduleView } from '../src/client/ipd-ops/ScheduleView';
import { PlmBaselineDiffDrawer } from '../src/client/plm/PlmBaselineDiffDrawer';
import * as plmApi from '../src/client/plm/plmApi';

const origFetch = globalThis.fetch;

afterEach(() => {
  cleanup();
  clearSwrCache();
  globalThis.fetch = origFetch;
  vi.restoreAllMocks();
});

function mountWithRole(role: string, child: React.ReactNode) {
  const initialProfile = {
    userId: '7',
    roles: [role],
    ...computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true }),
  };
  return render(
    <AccessControlProvider initialProfile={initialProfile} skipInitialFetch>
      {child}
    </AccessControlProvider>,
  );
}

function mockApiClient(actions: Record<string, unknown>) {
  return {
    request: vi.fn(async ({ url }: { url: string }) => ({
      data: { data: actions[url.split(':')[1]] ?? { items: [] } },
    })),
  };
}

function expectRightTabular(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  expect(el!.style.textAlign).toBe('right');
  expect(el!.style.fontVariantNumeric).toBe('tabular-nums');
}

async function waitForGrid(name: string) {
  const region = await screen.findByRole('region', { name });
  await waitFor(() => {
    expect(region.querySelector('[role="grid"], [role="treegrid"]')).toBeTruthy();
    expect(region.querySelectorAll('[role="columnheader"]').length).toBeGreaterThan(0);
    expect(region.querySelectorAll('[role="row"][row-id]').length).toBeGreaterThan(0);
  });
  return region;
}

function expectGridHeaderRight(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  expect(el!.className).toMatch(/sw-cv-grid-header-right|ag-right-aligned-header/);
}

function expectGridCellRight(el: HTMLElement | null | undefined) {
  expect(el).toBeTruthy();
  expect(el!.className).toMatch(/sw-cv-grid-cell-right|ag-right-aligned-cell/);
}

describe('Wave 2 B3 numeric alignment, anti-fake-zero and tab label tightening', () => {
  it('R32 CbbShelfView: shows em-dash when summary is missing, preserves real 0, and right-aligns numeric columns', async () => {
    // 1. Failed fetch -> summary missing -> KPI cards show "—" (no fake 0)
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ message: 'err' }), { status: 500 })) as typeof fetch;
    const { container, unmount } = render(<CbbShelfView onOpenDrawer={vi.fn()} onJumpToBom={vi.fn()} />);
    await waitFor(() => {
      expect(container.querySelector('.plm-error-bar')).toBeTruthy();
    });
    const kpiVals = Array.from(container.querySelectorAll('.rd-kpi-val')).map((el) => el.textContent?.trim());
    expect(kpiVals).toEqual(['—', '—', '—']);
    unmount();
    clearSwrCache();

    // 2. Loaded with real 0 values and table rows
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            summary: {
              totalModules: 0,
              structHalbCount: 0,
              pcbaSemiCount: 0,
              crossProductReusedCount: 0,
              planningCbbCount: 0,
              topPlatforms: [],
            },
            items: [
              {
                id: 'sap:5016001234',
                sapCode: '5016001234',
                name: '声学阵列模组',
                productType: 'HALB',
                category: 'struct_HALB',
                categoryLabel: '核心结构/声学件',
                dataSource: 'SAP×规划双源',
                distinctFinishedCount: 4,
                distinctBomCount: 7,
                preferredStatus: '核心平台件',
                inPlanningCatalog: true,
                sampleParents: [],
              },
            ],
            cachedAt: '2031-12-10T00:00:00Z',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as typeof fetch;

    const loaded = render(<CbbShelfView onOpenDrawer={vi.fn()} onJumpToBom={vi.fn()} />);
    await waitFor(() => {
      expect(loaded.container.querySelector('[data-cbb-table="true"] [role="row"][row-id="sap:5016001234"]')).toBeTruthy();
    });
    const loadedKpiVals = Array.from(loaded.container.querySelectorAll('.rd-kpi-val')).map((el) =>
      el.textContent?.trim(),
    );
    expect(loadedKpiVals).toEqual(['0', '0', '0']);

    const headers = Array.from(loaded.container.querySelectorAll<HTMLElement>('[data-cbb-table="true"] [role="columnheader"]'));
    const finishedHeader = headers.find((h) => h.textContent?.includes('复用成品数'));
    const bomHeader = headers.find((h) => h.textContent?.includes('涉及 BOM 数'));
    expect(finishedHeader?.className).toContain('sw-cv-grid-header-right');
    expect(bomHeader?.className).toContain('sw-cv-grid-header-right');

    const qtyCells = Array.from(loaded.container.querySelectorAll<HTMLElement>('[data-cbb-table="true"] [role="row"][row-id="sap:5016001234"] .plm-qty'));
    expect(qtyCells).toHaveLength(2);
    qtyCells.forEach((cell) => expectRightTabular(cell));
  });

  it('R01 BizOverviewView: right-aligns numeric metric columns in LineActuals and keeps text columns left-aligned', async () => {
    const summary: any = {
      financialsRestricted: false,
      portfolioNetRevenueK: 1200,
      productPortfolio: { governedProductsTotal: 5, formalCount: 4, candidateCount: 1, authoritativeModelsCount: 3 },
      deliveryHealth: { activeProjectsTotal: 2, overdueProjects: 0, explicitlyLinkedProjects: 2, stageDistribution: [] },
      qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
      lineSummaries: [],
      lineFinancials: [
        {
          lineCode: 'L1',
          lineName: '电声',
          isCombinedGroup: false,
          coveredLineCodes: ['L1'],
          coveredLineNames: ['电声'],
          fiscalYear: 2026,
          month: 6,
          metrics: { net_revenue_k: 800, gross_margin_pct: 42.5 },
        },
      ],
    };
    render(<BizOverviewView canViewBusinessFinancials initialSummary={summary} initialGaps={[]} />);
    const grid = await waitForGrid('产品线级实绩表');
    const header = (colId: string) =>
      grid.querySelector<HTMLElement>(`[role="columnheader"][col-id="${colId}"]`);
    expect(header('line')).toBeTruthy();
    expect(header('line')?.className).not.toMatch(/sw-cv-grid-header-right|ag-right-aligned-header/);
    expect(header('period')).toBeTruthy();
    expect(header('period')?.className).not.toMatch(/sw-cv-grid-header-right|ag-right-aligned-header/);
    expectGridHeaderRight(header('net_revenue_k'));
    expectGridHeaderRight(header('gross_margin_pct'));

    const firstRow = grid.querySelector<HTMLElement>('[role="row"][row-id="L1"]');
    expect(firstRow).toBeTruthy();
    const cell = (colId: string) => firstRow!.querySelector<HTMLElement>(`[role="gridcell"][col-id="${colId}"]`);
    expect(cell('line')).toBeTruthy();
    expect(cell('line')?.className).not.toMatch(/sw-cv-grid-cell-right|ag-right-aligned-cell/);
    expect(cell('period')).toBeTruthy();
    expect(cell('period')?.className).not.toMatch(/sw-cv-grid-cell-right|ag-right-aligned-cell/);
    expectGridCellRight(cell('net_revenue_k'));
    expectGridCellRight(cell('gross_margin_pct'));
  });

  it('R06 + R07 PlanPortfolioView & PlanningSchedules: right-aligns portfolio numeric columns, resource balance quarters, and baseline 偏差（天）', async () => {
    const api = mockApiClient({
      productCatalogList: {
        items: [
          {
            id: 1,
            product_code: 'EL-1',
            display_name: '电声产品',
            planning_line_code: 'L1',
            lifecycle_kind: 'formal',
            lifecycle_stage: 'on_sale',
            linked_project_count: 2,
          },
        ],
        productLines: [{ lineCode: 'L1', displayName: '电声' }],
      },
      bizOverviewSummary: { financialsRestricted: false, lineFinancials: [] },
      businessCasesList: {
        items: [{ id: 1, product_line: 'L1', rd_capex_k: 100, rd_opex_k: 50 }],
      },
      dataGapRegistryList: { items: [], total: 0, summary: { connected: 0, pending_verify: 0, not_connected: 0 }, financialsRestricted: false },
      capacityHeatmap: { departments: [], summary: {} },
      scheduleBaselinesList: { items: [{ id: '1', projectId: '1', projectName: 'P1', gateCode: 'TR4', baselineTag: 'V1', isActive: true }] },
      scheduleBaselineCompare: {
        baseline: { id: '1' },
        nodes: [{ nodeKey: 'ga', nodeName: '发布', baselinePlannedEnd: null, currentPlannedEnd: null, actualEnd: null, slipDays: 5 }],
      },
    });

    const { unmount } = mountWithRole('admin', <PlanPortfolioView apiClient={api as any} canViewBusinessFinancials />);
    const portfolioGrid = await waitForGrid('产品线投资组合矩阵');
    const pHeader = (colId: string) =>
      portfolioGrid.querySelector<HTMLElement>(`[role="columnheader"][col-id="${colId}"]`);
    expect(pHeader('lineName')?.className).not.toMatch(/sw-cv-grid-header-right|ag-right-aligned-header/);
    expectGridHeaderRight(pHeader('productsCount'));
    expectGridHeaderRight(pHeader('linkedProjectsTotal'));
    expectGridHeaderRight(pHeader('plannedRdInvestmentK'));

    const pRow = portfolioGrid.querySelector<HTMLElement>('[role="row"][row-id]');
    expect(pRow).toBeTruthy();
    const pCell = (colId: string) => pRow!.querySelector<HTMLElement>(`[role="gridcell"][col-id="${colId}"]`);
    expect(pCell('lineName')?.className).not.toMatch(/sw-cv-grid-cell-right|ag-right-aligned-cell/);
    expectGridCellRight(pCell('productsCount'));
    expectGridCellRight(pCell('linkedProjectsTotal'));
    expectGridCellRight(pCell('plannedRdInvestmentK'));

    // Switch to 资源平衡
    fireEvent.click(screen.getByRole('tab', { name: '资源平衡' }));
    const resGrid = await waitForGrid('季度 FTE 负荷');
    const rHeader = (colId: string) =>
      resGrid.querySelector<HTMLElement>(`[role="columnheader"][col-id="${colId}"]`);
    expect(rHeader('deptName')?.className).not.toMatch(/sw-cv-grid-header-right|ag-right-aligned-header/);
    for (let i = 1; i <= 4; i++) expectGridHeaderRight(rHeader(`q${i}`));

    const rRow = resGrid.querySelector<HTMLElement>('[role="row"][row-id]');
    expect(rRow).toBeTruthy();
    const rCell = (colId: string) => rRow!.querySelector<HTMLElement>(`[role="gridcell"][col-id="${colId}"]`);
    expect(rCell('deptName')?.className).not.toMatch(/sw-cv-grid-cell-right|ag-right-aligned-cell/);
    for (let i = 1; i <= 4; i++) {
      const cell = rCell(`q${i}`);
      expectGridCellRight(cell);
      expectRightTabular(cell?.querySelector<HTMLElement>('div[style]'));
    }
    unmount();

    // Baseline comparison header 偏差（天） and 未排期 preserved
    mountWithRole('rd_member', <PlanRoadmapView apiClient={api as any} />);
    fireEvent.click(screen.getByRole('tab', { name: '基线对比' }));
    const driftGrid = await waitForGrid('冻结基线与实时排期偏差');
    const slipHeader = driftGrid.querySelector<HTMLElement>('[role="columnheader"][col-id="slipDays"]');
    expect(slipHeader?.textContent?.trim()).toBe('偏差（天）');
    expectGridHeaderRight(slipHeader);
    const dRow = driftGrid.querySelector<HTMLElement>('[role="row"][row-id]');
    expect(dRow).toBeTruthy();
    const baselineCell = dRow!.querySelector<HTMLElement>('[role="gridcell"][col-id="baselinePlannedEnd"]');
    expect(baselineCell?.textContent?.trim()).toBe('未排期');
    expectGridCellRight(dRow!.querySelector<HTMLElement>('[role="gridcell"][col-id="slipDays"]'));
  });

  it('R08 PlanningCases: right-aligns 核心收入, 毛利, 净现金流 headers and cells and preserves 千元 unit note', async () => {
    const api = {
      getBizOverviewSummary: vi.fn(async () => ({ financialsRestricted: false, proLeadAssistRevenueK: null })),
      updateBusinessCase: vi.fn(),
    } as any;
    const item: any = {
      id: 1,
      project_code: 'CASE-1',
      title: '测算方案',
      scenario: 'base',
      status: 'draft',
      lock_version: 1,
      discount_rate_pct: 10,
      rd_capex_k: 10,
      rd_opex_k: 5,
      yearly_plan_json: [1, 2, 3].map((year) => ({ year, units: 10, asp: 1000, unitCost: 400, opexK: 2 })),
    };

    mountWithRole(
      'admin',
      <FinancialSandbox api={api} items={[item]} selectedCode="CASE-1" reload={vi.fn(async () => {})} />,
    );
    expect(screen.getByText(/金额单位为千元/)).toBeTruthy();
    const forecastGrid = await waitForGrid('三年损益测算');
    const headers = Array.from(forecastGrid.querySelectorAll<HTMLElement>('[role="columnheader"]'));
    expectGridHeaderRight(headers.find((h) => h.textContent?.trim() === '核心收入'));
    expectGridHeaderRight(headers.find((h) => h.textContent?.trim() === '毛利'));
    expectGridHeaderRight(headers.find((h) => h.textContent?.trim() === '净现金流'));

    const firstRow = forecastGrid.querySelector<HTMLElement>('[role="row"][row-id]');
    expect(firstRow).toBeTruthy();
    for (const colId of ['revenueK', 'grossProfitK', 'netCashflowK']) {
      const cell = firstRow!.querySelector<HTMLElement>(`[role="gridcell"][col-id="${colId}"]`);
      expectGridCellRight(cell);
      expect(cell?.querySelector<HTMLElement>('span[style]')?.style.fontVariantNumeric).toBe('tabular-nums');
    }
  });

  it('R21 ScheduleView: right-aligns weekly load columns and 峰值负载 header and cells', async () => {
    const weeklyLoad: any = {
      groupBy: 'member',
      overloadedCount: 0,
      weeks: [
        { weekKey: '2026-W20', label: 'W20', startDate: '2026-05-11', endDate: '2026-05-17' },
        { weekKey: '2026-W21', label: 'W21', startDate: '2026-05-18', endDate: '2026-05-24' },
      ],
      rows: [
        {
          rowKey: 'u1',
          label: '张工',
          deptName: '声学组',
          peakUtilizationPct: 85,
          cells: [
            { weekKey: '2026-W20', utilizationPct: 85, allocatedHours: 34, capacityHours: 40, loadLevel: 'normal', taskCount: 2, tasks: [] },
            { weekKey: '2026-W21', utilizationPct: 60, allocatedHours: 24, capacityHours: 40, loadLevel: 'normal', taskCount: 1, tasks: [] },
          ],
        },
      ],
    };

    const { container } = render(<ScheduleView initialData={weeklyLoad} />);
    await waitFor(() => {
      const rowCells = container.querySelectorAll<HTMLElement>(
        '[role="row"][row-id="u1"] [role="gridcell"]',
      );
      expect(rowCells.length).toBeGreaterThanOrEqual(5);
    });
    const headers = Array.from(container.querySelectorAll<HTMLElement>('[role="columnheader"]'));
    const w20Header = headers.find((h) => h.textContent?.includes('W20'));
    const w21Header = headers.find((h) => h.textContent?.includes('W21'));
    const peakHeader = headers.find((h) => h.textContent?.includes('峰值负载'));
    expect(w20Header?.className).toContain('sw-cv-grid-header-right');
    expect(w21Header?.className).toContain('sw-cv-grid-header-right');
    expect(peakHeader?.className).toContain('sw-cv-grid-header-right');

    const cells = Array.from(
      container.querySelectorAll<HTMLElement>('[role="row"][row-id="u1"] [role="gridcell"]'),
    );
    expect(cells[2]?.className).toContain('sw-cv-grid-cell-right');
    expect(cells[3]?.className).toContain('sw-cv-grid-cell-right');
    expect(cells[4]?.className).toContain('sw-cv-grid-cell-right');
  });

  it('R26 PlmBaselineDiffDrawer: right-aligns 用量 header and cells and preserves filter state when toggling 仅看差异', async () => {
    vi.spyOn(plmApi, 'fetchPlmBaselines').mockResolvedValue({
      total: 1,
      items: [
        {
          baselineNo: 'BL-1',
          productId: 'P-1',
          material: 'P-1',
          plant: '1000',
          bomKey: 'B-1',
          stageTag: 'DVT',
          name: 'DVT 基线',
          rowCount: 2,
          frozenAt: '2026-05-01T00:00:00Z',
          frozenBy: 'u1',
        } as any,
      ],
    });
    vi.spyOn(plmApi, 'fetchPlmBaselineDiff').mockResolvedValue({
      fromBaseline: { baselineNo: 'BL-1', name: 'DVT 基线' },
      toBaseline: { baselineNo: 'current', name: '当前实时 BOM' },
      counts: { added: 0, removed: 0, qtyChanged: 1, revChanged: 0, same: 1, total: 2 },
      rows: [
        { sap: 'MAT-1', name: '电容', status: 'qty_changed', fromQty: 2, toQty: 4, unit: 'PCS', fromRev: 'A', toRev: 'A' },
        { sap: 'MAT-2', name: '电阻', status: 'same', fromQty: 1, toQty: 1, unit: 'PCS', fromRev: 'A', toRev: 'A' },
      ],
    } as any);

    const { container } = render(
      <PlmBaselineDiffDrawer productId="P-1" productName="产品1" plant="1000" bomKey="B-1" initialMode="diff" />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-plm-baseline-diff-table="true"]')).toBeTruthy();
    });

    const tableFrame = container.querySelector<HTMLElement>('[data-plm-baseline-diff-table] .sw-table-frame');
    expect(tableFrame).toBeTruthy();
    const ths = Array.from(container.querySelectorAll<HTMLTableCellElement>('[data-plm-baseline-diff-table] thead th'));
    const qtyTh = ths.find((h) => h.textContent?.trim() === '用量');
    expect(qtyTh).toBeTruthy();
    expect(qtyTh!.getAttribute('align')).toBe('right');
    const qtySpan = container.querySelector<HTMLElement>('[data-plm-baseline-diff-table] tbody td .plm-qty');
    expectRightTabular(qtySpan);
    const qtyTd = qtySpan?.closest('td');
    expect(qtyTd?.getAttribute('align')).toBe('right');

    // Initially onlyChanged=true -> 1 row
    expect(container.querySelectorAll('[data-plm-baseline-diff-table] tbody tr')).toHaveLength(1);

    // Toggle 仅看差异 -> 2 rows, and does not re-fetch or lose from/to baseline selection
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(container.querySelectorAll('[data-plm-baseline-diff-table] tbody tr')).toHaveLength(2);
    expect(plmApi.fetchPlmBaselineDiff).toHaveBeenCalledTimes(1);
  });
});
