// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  CONTROL_LEVELS,
  DEAL_COLUMNS,
  DEAL_STAGES,
  DEAL_TRANSITIONS,
  DEFAULT_DEAL_SETTINGS,
  PRIORITY_GRADES,
} from '../src/shared/deal-domain';
import { DealsPage } from '../src/client/DealsPage';
import { DealFullDetailPanel } from '../src/client/components/DealFullDetailPanel';
import { DealDetailDrawer } from '../src/client/components/DealDetailDrawer';
import {
  DealForecastDrawer,
  DealSamplesSection,
  formatConversionRate,
  type DealForecastResponse,
  type DealSampleListResponse,
} from '../src/client/modules/deal-samples-forecast';
import type {
  CrmAccess,
  DealBoardResponse,
  DealDetailResponse,
  DealMetadata,
  DealRecord,
} from '../src/client/api';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeMetadata(overrides: Partial<DealMetadata> = {}): DealMetadata {
  return {
    stages: DEAL_STAGES,
    transitions: DEAL_TRANSITIONS,
    controlLevels: CONTROL_LEVELS,
    priorityGrades: PRIORITY_GRADES,
    columns: DEAL_COLUMNS,
    settings: DEFAULT_DEAL_SETTINGS,
    productLines: ['line_alpha', 'line_beta'],
    views: ['personal', 'management'],
    actions: [
      'deal.read',
      'deal.write',
      'deal.stage',
      'deal.mark',
      'deal.reopen',
      'deal.blocker',
      'deal.blocker_resolve',
      'deal.nudge',
    ],
    ...overrides,
  };
}

function makeAccess(overrides: Partial<CrmAccess> = {}): CrmAccess {
  return {
    roles: ['crm_sales'],
    productLines: ['line_alpha', 'line_beta'],
    readOnly: false,
    ...overrides,
  };
}

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: '601',
    dealCode: 'OP-20261216S',
    name: '声学检测样机借测项目',
    accountId: '201',
    account: { id: '201', name: '华科声学研究院', masked: false },
    sourceLeadId: null,
    ownerId: '10',
    ownerName: '陈明',
    department: '华东大区',
    team: '工业一组',
    region: 'cn-east',
    productLine: 'line_alpha',
    amount: 400_000,
    weightedAmount: 120_000,
    stage: 'solution',
    probability: 30,
    expectedEndDate: '2027-01-20T00:00:00.000Z',
    stageEnteredAt: '2026-12-10T00:00:00.000Z',
    nextAction: '跟进客户样机测试结论',
    nextActionDueAt: '2026-12-28T00:00:00.000Z',
    controlLevel: 'department',
    priorityGrade: 'A',
    isKeyDeal: false,
    strategicTags: [],
    milestones: [],
    attachments: [],
    aiScore: 72,
    aiScoreFactors: [],
    requirementSummary: '多通道在线声学检测',
    winLossReason: null,
    reviewSummary: null,
    contractAmount: null,
    orderNo: null,
    closedAt: null,
    version: 2,
    createdBy: '10',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
    starred: false,
    health: { stageWorkdays: 4, stagnant: false, closing: false },
    openBlockerCount: 0,
    ...overrides,
  };
}

function makeDetail(deal: DealRecord): DealDetailResponse {
  return {
    deal,
    transitions: DEAL_TRANSITIONS[deal.stage],
    items: [],
    itemsTotal: 0,
    contacts: [],
    blockers: [],
  };
}

function makeBoard(deals: DealRecord[]): DealBoardResponse {
  return {
    view: 'personal',
    stages: DEAL_STAGES.map(({ key, label }) => {
      const colDeals = deals.filter(d => d.stage === key);
      return {
        key,
        label,
        probability: DEFAULT_DEAL_SETTINGS.stageProbabilities[key],
        transitions: DEAL_TRANSITIONS[key],
        count: colDeals.length,
        amount: colDeals.reduce((s, d) => s + d.amount, 0),
        weightedAmount: colDeals.reduce((s, d) => s + d.weightedAmount, 0),
        items: colDeals,
      };
    }),
  };
}

function makeForecast(overrides: Partial<DealForecastResponse> = {}): DealForecastResponse {
  return {
    view: 'personal',
    filterVersion: 'fv-1',
    configVersion: '1.1.1',
    invalidStages: [],
    warning: null,
    unit: 'month',
    funnel: [
      { key: 'discovery', label: '需求确认', count: 4, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'discovery' } },
      { key: 'solution', label: '方案技术', count: 2, converted: 2, denominator: 4, conversionRate: 0.5, filter: { reachedStage: 'solution' } },
      { key: 'quote', label: '报价', count: 0, converted: 0, denominator: 2, conversionRate: 0, filter: { reachedStage: 'quote' } },
      { key: 'negotiation', label: '商务谈判', count: 0, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'negotiation' } },
      { key: 'won', label: '赢单', count: 0, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'won' } },
      { key: 'lost', label: '输单', count: 0, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'lost' } },
    ],
    periods: [
      { period: '2027-01', count: 2, amount: '600000.00', weightedAmount: '180000.00', filter: { period: '2027-01' } },
      { period: 'undated', count: 1, amount: '100000.00', weightedAmount: '10000.00', filter: { period: 'undated' } },
    ],
    ...overrides,
  };
}

function makeSamples(dealId: string, overrides: Partial<DealSampleListResponse> = {}): DealSampleListResponse {
  return {
    dealId,
    items: [
      {
        id: '901',
        dealId,
        kind: 'loan',
        model: 'SW-9000',
        quantity: 2,
        status: 'loaned',
        loanDate: '2026-12-10',
        expectedReturnDate: '2026-12-30',
        demoDate: null,
        returnedAt: null,
        demonstratedAt: null,
        version: 1,
        assigneeId: '10',
        reportId: '11111111-1111-4111-8111-111111111111',
      },
    ],
    kinds: { loan: '借测', demo: '客户演示' },
    statuses: { loaned: '借出中', demonstrated: '演示完成', overdue: '超期未还', returned: '已归还' },
    configVersion: '1.1.1',
    ...overrides,
  };
}

describe('deal-samples-forecast frontend', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Element.prototype.scrollIntoView ??= vi.fn();
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => {};
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal(
      'requirejs',
      vi.fn((ids: string[], ready: (provider: unknown) => void) => {
        if (ids[0] === 'ag-charts-community') {
          ready({
            ModuleRegistry: { registerModules: vi.fn() },
            AllCommunityModule: {},
            AgCharts: {
              create: vi.fn(() => ({
                update: vi.fn(async () => {}),
                destroy: vi.fn(),
              })),
            },
          });
          return;
        }
        ready({});
      }),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('formats zero denominator conversion rate strictly as 暂无', () => {
    expect(formatConversionRate(null, 0)).toBe('暂无');
    expect(formatConversionRate(0, 0)).toBe('暂无');
    expect(formatConversionRate(0.5, 4)).toBe('50%');
    expect(formatConversionRate(0.3333, 3)).toBe('33.3%');
  });

  it('lazy-loads forecast drawer on click, renders 暂无 for zero denominator, and drills down from board to list with removable filter chips', async () => {
    const deal = makeDeal();
    const listQueries: string[] = [];
    let forecastCalls = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:dealMetadata')) return jsonResponse(makeMetadata());
      if (url.includes('crmWorkbench:access')) return jsonResponse(makeAccess());
      if (url.includes('crmWorkbench:listDeals')) {
        listQueries.push(url);
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [deal] });
      }
      if (url.includes('crmWorkbench:dealBoard')) {
        return jsonResponse(makeBoard([deal]));
      }
      if (url.includes('crmWorkbench:dealForecast')) {
        forecastCalls += 1;
        return jsonResponse(makeForecast());
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('声学检测样机借测项目')).toBeTruthy();
    });
    // Must not fetch forecast before user clicks the trigger button.
    expect(forecastCalls).toBe(0);

    // Activate an existing filter (starred) and switch to board mode.
    fireEvent.click(screen.getByRole('button', { name: '我的收藏' }));
    fireEvent.click(screen.getByRole('tab', { name: '分阶段看板' }));
    await waitFor(() => {
      expect(screen.getByTestId('deal-board-view')).toBeTruthy();
    });
    expect(forecastCalls).toBe(0);

    // Click forecast drilldown button in board top bar.
    fireEvent.click(screen.getByRole('button', { name: '预测下钻' }));
    const drawer = await screen.findByTestId('deal-forecast-drawer');
    expect(forecastCalls).toBe(1);

    // Zero denominator stages strictly render 暂无.
    const negotiationStage = await within(drawer).findByTestId('forecast-stage-negotiation');
    expect(negotiationStage.textContent).toContain('暂无');
    const solutionStage = within(drawer).getByTestId('forecast-stage-solution');
    expect(solutionStage.textContent).toContain('50%');

    // Drill down by clicking a stage: switches from board to table, preserves starred=true, appends reachedStage.
    fireEvent.click(solutionStage);
    await waitFor(() => {
      const last = listQueries[listQueries.length - 1] ?? '';
      expect(last).toContain('reachedStage=solution');
      expect(last).toContain('starred=true');
    });

    // Removable drilldown chip appears in FilterBar and restores original filters when clicked.
    const chip = screen.getByRole('button', { name: /已到达：方案技术/ });
    fireEvent.click(chip);
    await waitFor(() => {
      const last = listQueries[listQueries.length - 1] ?? '';
      expect(last).not.toContain('reachedStage=');
      expect(last).toContain('starred=true');
    });
  });

  it('cancels stale forecast requests on rapid month/quarter switch and separates empty, error, forbidden and config warning states', async () => {
    let resolveMonth!: (value: Response) => void;
    let monthSignal: AbortSignal | undefined;

    fetchMock.mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('unit=month')) {
        monthSignal = init?.signal ?? undefined;
        return new Promise<Response>(resolve => {
          resolveMonth = resolve;
        });
      }
      if (url.includes('unit=quarter')) {
        return Promise.resolve(
          jsonResponse(
            makeForecast({
              unit: 'quarter',
              warning: '阶段赢率配置异常',
              invalidStages: ['quote'],
              periods: [
                { period: '2027-Q1', count: 3, amount: '900000.00', weightedAmount: null, filter: { period: '2027-Q1' } },
              ],
            }),
          ),
        );
      }
      return Promise.resolve(jsonResponse({}));
    });

    const onDrilldown = vi.fn();
    const { rerender } = render(
      <DealForecastDrawer open query={{ view: 'personal' }} onClose={vi.fn()} onDrilldown={onDrilldown} />,
    );

    await waitFor(() => {
      expect(monthSignal).toBeDefined();
    });

    // Rapid filter change aborts the previous in-flight forecast request.
    const firstSignal = monthSignal;
    rerender(
      <DealForecastDrawer open query={{ view: 'personal', keyword: 'v2' }} onClose={vi.fn()} onDrilldown={onDrilldown} />,
    );
    expect(firstSignal?.aborted).toBe(true);

    resolveMonth(jsonResponse(makeForecast({ unit: 'month' })));
    const drawer = await screen.findByTestId('deal-forecast-drawer');
    const quarterTab = await within(drawer).findByRole('tab', { name: '按季' });
    fireEvent.click(quarterTab);

    await waitFor(() => {
      const q1Button = within(drawer).getByTestId('forecast-period-2027-Q1');
      expect(q1Button.textContent).toContain('配置异常');
      expect(within(drawer).getByText(/阶段赢率配置异常/)).toBeTruthy();
    });

    fireEvent.click(within(drawer).getByTestId('forecast-period-2027-Q1'));
    expect(onDrilldown).toHaveBeenCalledWith({ period: '2027-Q1' });

    // Forbidden state (403)
    fetchMock.mockResolvedValueOnce(jsonResponse({ errors: [{ code: 'CRM_ACCESS_DENIED' }] }, 403));
    rerender(
      <DealForecastDrawer open query={{ view: 'management' }} onClose={vi.fn()} onDrilldown={onDrilldown} />,
    );
    await waitFor(() => {
      expect(screen.getByText(/当前账号暂无访问该商机数据的权限/)).toBeTruthy();
    });

    // Load error state (500)
    fetchMock.mockResolvedValueOnce(jsonResponse({ errors: [{ code: 'INTERNAL' }] }, 500));
    rerender(
      <DealForecastDrawer open query={{ view: 'personal', keyword: 'err' }} onClose={vi.fn()} onDrilldown={onDrilldown} />,
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
    });

    // Empty state
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        makeForecast({
          funnel: DEAL_STAGES.map(({ key, label }) => ({
            key,
            label,
            count: 0,
            converted: 0,
            denominator: 0,
            conversionRate: null,
            filter: { reachedStage: key },
          })),
          periods: [],
        }),
      ),
    );
    rerender(
      <DealForecastDrawer open query={{ view: 'personal', keyword: 'empty' }} onClose={vi.fn()} onDrilldown={onDrilldown} />,
    );
    await waitFor(() => {
      expect(screen.getByText(/当前筛选条件下暂无可统计的商机数据/)).toBeTruthy();
    });
  });

  it('reuses DealSamplesSection in both DealDetailDrawer and DealFullDetailPanel, clears stale state on deal switch, keeps draft on submit failure, and guards dirty close', async () => {
    const dealA = makeDeal({ id: '601', name: '商机甲' });
    const dealB = makeDeal({ id: '602', name: '商机乙' });
    let createCalls = 0;

    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('crmWorkbench:listDealSamples') && url.includes('dealId=601')) {
        return jsonResponse(makeSamples('601'));
      }
      if (url.includes('crmWorkbench:listDealSamples') && url.includes('dealId=602')) {
        return jsonResponse(makeSamples('602', { items: [] }));
      }
      if (url.includes('crmWorkbench:createDealSample')) {
        createCalls += 1;
        return jsonResponse({ errors: [{ code: 'INVALID_SAMPLE' }] }, 400);
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse(makeDetail(dealA));
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '601', items: [] });
      }
      if (url.includes('crmWorkbench:listContacts')) {
        return jsonResponse({ accountId: '201', total: 0, items: [] });
      }
      return jsonResponse({});
    });

    const onDirtyChange = vi.fn();
    const { rerender } = render(
      <DealSamplesSection
        dealId="601"
        defaultAssigneeId="10"
        readOnly={false}
        canWrite
        onDirtyChange={onDirtyChange}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('SW-9000')).toBeTruthy();
      expect(screen.getByText('最近归还 2026-12-30')).toBeTruthy();
    });

    // Open registration form, fill fields, and verify dirty guard + preserved draft on failure.
    fireEvent.click(screen.getByRole('button', { name: '登记借测/演示' }));
    const modelInput = screen.getByLabelText('样机型号') as HTMLInputElement;
    fireEvent.change(modelInput, { target: { value: 'SW-9100' } });
    fireEvent.change(screen.getByLabelText('借出日期'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('预计归还日'), { target: { value: '2026-12-25' } });
    expect(onDirtyChange).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: '提交登记' }));
    await waitFor(() => {
      expect(createCalls).toBe(1);
      expect(screen.getByText(/样机或演示信息格式有误/)).toBeTruthy();
    });
    // Input must remain preserved after submission failure.
    expect(modelInput.value).toBe('SW-9100');

    // Switching deals immediately clears previous deal's samples and resets dirty state.
    rerender(
      <DealSamplesSection
        dealId="602"
        defaultAssigneeId="10"
        readOnly={false}
        canWrite
        onDirtyChange={onDirtyChange}
      />,
    );
    await waitFor(() => {
      expect(screen.queryByText('SW-9000')).toBeNull();
      expect(screen.getByText('暂无样机借测或客户演示记录')).toBeTruthy();
    });
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);

    // Verify reuse inside DealFullDetailPanel (RecordDetailLayout v2 right sidebar) with null-safe fields.
    cleanup();
    render(
      <DealFullDetailPanel
        dealId={dealA.id}
        metadata={makeMetadata()}
        readOnly={false}
        onBack={vi.fn()}
        onRequestStageChange={vi.fn()}
        onRequestReopen={vi.fn()}
        onDealMutated={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('deal-samples-section')).toBeTruthy();
      expect(screen.getByText('SW-9000')).toBeTruthy();
    });

    // Verify reuse inside DealDetailDrawer.
    cleanup();
    render(
      <DealDetailDrawer
        open
        dealId={dealA.id}
        summaryDeal={dealA}
        metadata={makeMetadata()}
        readOnly={false}
        onOpenFullDetail={vi.fn()}
        onRequestStageChange={vi.fn()}
        onRequestReopen={vi.fn()}
        onClose={vi.fn()}
        onDealMutated={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByTestId('deal-samples-section')).toBeTruthy();
      expect(screen.getByText('SW-9000')).toBeTruthy();
    });
    void dealB;
  });

  it('enforces crm_global_viewer pure read-only on samples and forecast drilldown with zero write controls and zero POST requests', async () => {
    const deal = makeDeal({
      id: '609',
      name: '***',
      ownerName: null,
      account: { id: '201', name: null, masked: true },
    });
    const postUrls: string[] = [];

    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') postUrls.push(url);
      if (url.includes('crmWorkbench:dealMetadata')) {
        return jsonResponse(makeMetadata({ actions: ['deal.read'] }));
      }
      if (url.includes('crmWorkbench:access')) {
        return jsonResponse(makeAccess({ roles: ['crm_global_viewer'], readOnly: true }));
      }
      if (url.includes('crmWorkbench:listDeals')) {
        return jsonResponse({ view: 'management', page: 1, pageSize: 50, total: 1, items: [deal] });
      }
      if (url.includes('crmWorkbench:getDeal')) {
        return jsonResponse(makeDetail(deal));
      }
      if (url.includes('crmWorkbench:timeline')) {
        return jsonResponse({ accountId: '201', dealId: '609', items: [] });
      }
      if (url.includes('crmWorkbench:listDealSamples')) {
        return jsonResponse(
          makeSamples('609', {
            items: [
              {
                id: '909',
                dealId: '609',
                kind: 'loan',
                model: '***',
                quantity: 1,
                status: 'loaned',
                loanDate: '2026-12-10',
                expectedReturnDate: '2026-12-30',
                demoDate: null,
                returnedAt: null,
                demonstratedAt: null,
                version: 1,
              },
            ],
          }),
        );
      }
      if (url.includes('crmWorkbench:dealForecast')) {
        return jsonResponse(makeForecast({ view: 'management' }));
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '预测下钻' })).toBeTruthy();
    });

    // Global viewer can open forecast drilldown.
    fireEvent.click(screen.getByRole('button', { name: '预测下钻' }));
    await waitFor(() => {
      expect(screen.getByTestId('deal-forecast-drawer')).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    // Global viewer sees masked sample summary with zero write or attachment controls.
    fireEvent.click(screen.getByRole('button', { name: '***' }));
    const samplesBox = await screen.findByTestId('deal-samples-section');
    await waitFor(() => {
      expect(within(samplesBox).getByText('***')).toBeTruthy();
    });
    fireEvent.click(within(samplesBox).getByRole('button', { name: '展开' }));
    expect(within(samplesBox).queryByRole('button', { name: /登记/ })).toBeNull();
    expect(within(samplesBox).queryByRole('button', { name: /归还/ })).toBeNull();
    expect(within(samplesBox).queryByRole('button', { name: /上传/ })).toBeNull();
    expect(within(samplesBox).queryByRole('button', { name: /查看评估报告/ })).toBeNull();
    expect(postUrls).toHaveLength(0);
  });
});
