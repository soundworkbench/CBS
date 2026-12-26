// @vitest-environment jsdom
import React from 'react';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  CONTROL_LEVELS,
  DEAL_COLUMNS,
  DEAL_STAGES,
  DEAL_TRANSITIONS,
  DEFAULT_DEAL_SETTINGS,
  PRIORITY_GRADES,
} from '../src/shared/deal-domain';
import type { CrmAccess, DealBoardResponse, DealListResponse, DealMetadata, DealRecord } from '../src/client/api';
import { DealsPage } from '../src/client/DealsPage';
import {
  formatCentsMoney,
  parseDecimalCents,
  type DealForecastResponse,
  type DealSampleRecord,
  type DealSamplesListResponse,
} from '../src/client/modules/deal-samples-forecast/api';
import {
  DealForecastDrawer,
  formatConversionRate,
} from '../src/client/modules/deal-samples-forecast/DealForecastDrawer';
import { DealSamplesSection } from '../src/client/modules/deal-samples-forecast/DealSamplesSection';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// WorkbenchChart loads ag-charts-community via loadProvider('ag-charts-community');
// stub the AMD provider in jsdom where Canvas 2D and resolved CSS theme tokens are absent.
const globalWithRequireJs = globalThis as { requirejs?: unknown };
const hadOriginalRequireJs = 'requirejs' in globalWithRequireJs;
const originalRequireJs = globalWithRequireJs.requirejs;
const agChartsProviderStub = {
  ModuleRegistry: { registerModules() {} },
  AllCommunityModule: [],
  AgCharts: {
    create() {
      return {
        update: async () => {},
        destroy() {},
      };
    },
  },
};

if (typeof globalWithRequireJs.requirejs === 'undefined') {
  globalWithRequireJs.requirejs = (
    ids: string[],
    ready: (provider: unknown) => void,
  ) => {
    ready(ids[0] === 'ag-charts-community' ? agChartsProviderStub : {});
  };
}

afterAll(() => {
  if (hadOriginalRequireJs) {
    globalWithRequireJs.requirejs = originalRequireJs;
  } else {
    delete globalWithRequireJs.requirejs;
  }
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeSample(overrides: Partial<DealSampleRecord> = {}): DealSampleRecord {
  return {
    id: '901',
    dealId: '501',
    kind: 'loan',
    model: 'AC-900Pro',
    quantity: 2,
    status: 'loaned',
    loanDate: '2026-12-10',
    expectedReturnDate: '2026-12-28',
    demoDate: null,
    returnedAt: null,
    demonstratedAt: null,
    version: 1,
    assigneeId: '10',
    reportId: null,
    ...overrides,
  };
}

function makeSamplesResponse(
  dealId: string,
  items: DealSampleRecord[],
): DealSamplesListResponse {
  return {
    dealId,
    items,
    kinds: { loan: '借测', demo: '客户演示' },
    statuses: {
      loaned: '借出中',
      demonstrated: '演示完成',
      overdue: '超期未还',
      returned: '已归还',
    },
    configVersion: '1.1.1',
  };
}

function makeForecastResponse(
  overrides: Partial<DealForecastResponse> = {},
): DealForecastResponse {
  return {
    view: 'personal',
    filterVersion: 'fv-1',
    configVersion: '1.1.1',
    invalidStages: [],
    warning: null,
    unit: 'month',
    funnel: [
      { key: 'discovery', label: '需求确认', count: 4, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'discovery' } },
      { key: 'solution', label: '方案技术', count: 3, converted: 3, denominator: 4, conversionRate: 0.75, filter: { reachedStage: 'solution' } },
      { key: 'quote', label: '报价', count: 2, converted: 2, denominator: 3, conversionRate: 2 / 3, filter: { reachedStage: 'quote' } },
      { key: 'negotiation', label: '商务谈判', count: 0, converted: 0, denominator: 2, conversionRate: 0, filter: { reachedStage: 'negotiation' } },
      { key: 'won', label: '赢单', count: 0, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'won' } },
      { key: 'lost', label: '输单', count: 1, converted: 0, denominator: 0, conversionRate: null, filter: { reachedStage: 'lost' } },
    ],
    periods: [
      { period: '2026-12', count: 2, amount: '500000.00', weightedAmount: '150000.00', filter: { period: '2026-12' } },
      { period: 'undated', count: 1, amount: '120000.00', weightedAmount: '36000.00', filter: { period: 'undated' } },
    ],
    ...overrides,
  };
}

function makeMetadata(): DealMetadata {
  return {
    stages: DEAL_STAGES,
    transitions: DEAL_TRANSITIONS,
    controlLevels: CONTROL_LEVELS,
    priorityGrades: PRIORITY_GRADES,
    columns: DEAL_COLUMNS,
    settings: DEFAULT_DEAL_SETTINGS,
    productLines: ['line_alpha'],
    views: ['personal', 'management'],
    actions: ['deal.read', 'deal.write', 'deal.stage', 'deal.mark'],
  };
}

function makeAccess(overrides: Partial<CrmAccess> = {}): CrmAccess {
  return {
    roles: ['crm_sales'],
    productLines: ['line_alpha'],
    readOnly: false,
    ...overrides,
  };
}

function makeDeal(overrides: Partial<DealRecord> = {}): DealRecord {
  return {
    id: '501',
    dealCode: 'OP-20261201A',
    name: '华科声学二期检测线项目',
    accountId: '201',
    account: { id: '201', name: '华科声学研究院', masked: false },
    sourceLeadId: null,
    ownerId: '10',
    ownerName: '陈明',
    department: '华东大区',
    team: '工业一组',
    region: 'cn-east',
    productLine: 'line_alpha',
    amount: 500_000,
    weightedAmount: 150_000,
    stage: 'solution',
    probability: 30,
    expectedEndDate: '2026-12-28T00:00:00.000Z',
    stageEnteredAt: '2026-12-10T00:00:00.000Z',
    nextAction: '安排客户现场演示',
    nextActionDueAt: '2026-12-25T00:00:00.000Z',
    controlLevel: 'department',
    priorityGrade: 'A',
    isKeyDeal: true,
    strategicTags: [],
    milestones: [],
    attachments: [],
    aiScore: 76,
    aiScoreFactors: [],
    requirementSummary: null,
    winLossReason: null,
    reviewSummary: null,
    contractAmount: null,
    orderNo: null,
    closedAt: null,
    version: 1,
    createdBy: '10',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    starred: false,
    health: { stageWorkdays: 4, stagnant: false, closing: true },
    openBlockerCount: 0,
    ...overrides,
  };
}

describe('deal-samples-forecast helpers', () => {
  it('renders 暂无 when denominator is zero or conversionRate is null', () => {
    expect(formatConversionRate(null, 0)).toBe('暂无');
    expect(formatConversionRate(0.5, 0)).toBe('暂无');
    expect(formatConversionRate(0.75, 4)).toBe('75%');
    expect(formatConversionRate(2 / 3, 3)).toBe('66.7%');
  });

  it('parses fixed-point decimal strings accurately without float drift', () => {
    expect(parseDecimalCents('500000.00')).toBe(50000000);
    expect(parseDecimalCents('1234.56')).toBe(123456);
    expect(formatCentsMoney(50000000)).toBe('¥50万');
    expect(formatCentsMoney(123456)).toBe('¥1,234.56');
  });
});

describe('DealSamplesSection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders summary, validates inverted dates, preserves input on failure, and confirms return', async () => {
    const mutated = vi.fn();
    const dirtySpy = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('crmWorkbench:listDealSamples')) {
        return jsonResponse(makeSamplesResponse('501', [makeSample()]));
      }
      if (url.includes('workbenchShell:attachmentsList')) {
        return jsonResponse({ data: { items: [], hasMore: false } });
      }
      if (url.includes('crmWorkbench:createDealSample')) {
        return jsonResponse({ error: { code: 'INVALID_SAMPLE' } }, 400);
      }
      if (url.includes('crmWorkbench:returnDealSample')) {
        return jsonResponse({
          sample: makeSample({ status: 'returned', returnedAt: '2026-12-21T08:00:00.000Z', version: 2 }),
          eventKey: 'crm:sample:901:return',
          replayed: false,
        });
      }
      return jsonResponse({});
    });

    render(
      <DealSamplesSection
        dealId="501"
        defaultAssigneeId="10"
        readOnly={false}
        canWrite={true}
        onDirtyChange={dirtySpy}
        onSampleMutated={mutated}
      />,
    );

    await screen.findByText('AC-900Pro');
    expect(screen.getByText('最近归还日：2026-12-28')).toBeTruthy();

    // Expand and confirm return
    fireEvent.click(screen.getByRole('button', { name: '展开' }));
    fireEvent.click(screen.getByRole('button', { name: '确认归还' }));
    await waitFor(() => expect(mutated).toHaveBeenCalledTimes(1));
    expect(screen.getByText('已归还')).toBeTruthy();

    // Open registration form, enter inverted dates -> blocked, input preserved, dirty true
    fireEvent.click(screen.getByRole('button', { name: '登记借测/演示' }));
    const modelInput = screen.getByLabelText('样机型号') as HTMLInputElement;
    fireEvent.change(modelInput, { target: { value: 'AC-950' } });
    fireEvent.change(screen.getByLabelText('借出日期'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('预计归还日'), { target: { value: '2026-12-15' } });
    expect(dirtySpy).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: '提交登记' }));
    expect(await screen.findByText('预计归还日期不得早于借出日期')).toBeTruthy();
    expect(modelInput.value).toBe('AC-950');

    // Fix date -> backend rejects -> input still preserved
    fireEvent.change(screen.getByLabelText('预计归还日'), { target: { value: '2026-12-29' } });
    fireEvent.click(screen.getByRole('button', { name: '提交登记' }));
    expect(await screen.findByText(/登记字段不合法/)).toBeTruthy();
    expect(modelInput.value).toBe('AC-950');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('clears stale samples immediately when switching dealId', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('dealId=501')) {
        return jsonResponse(makeSamplesResponse('501', [makeSample({ id: '901', dealId: '501', model: 'MODEL-A' })]));
      }
      if (url.includes('dealId=502')) {
        return jsonResponse(makeSamplesResponse('502', [makeSample({ id: '902', dealId: '502', model: 'MODEL-B' })]));
      }
      return jsonResponse({ data: { items: [], hasMore: false } });
    });

    const { rerender } = render(
      <DealSamplesSection dealId="501" readOnly={false} canWrite={true} />,
    );
    await screen.findByText('MODEL-A');

    rerender(<DealSamplesSection dealId="502" readOnly={false} canWrite={true} />);
    expect(screen.queryByText('MODEL-A')).toBeNull();
    await screen.findByText('MODEL-B');
  });

  it('enforces strict read-only mode for crm_global_viewer without write buttons or attachment fetch', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      if (url.includes('crmWorkbench:listDealSamples')) {
        return jsonResponse(
          makeSamplesResponse('501', [
            makeSample({ model: '***', assigneeId: undefined, reportId: undefined }),
          ]),
        );
      }
      return jsonResponse({});
    });

    const { container } = render(
      <DealSamplesSection dealId="501" readOnly={true} canWrite={false} />,
    );

    await screen.findByText('***');
    fireEvent.click(screen.getByRole('button', { name: '展开' }));
    expect(screen.queryByRole('button', { name: '登记借测/演示' })).toBeNull();
    expect(screen.queryByRole('button', { name: '确认归还' })).toBeNull();
    expect(screen.queryByRole('button', { name: '查看评估报告' })).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('attachmentsList'))).toBe(false);
  });
});

describe('DealForecastDrawer & DealsPage drilldown', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders both forecast labels in a wrapping legend with space between rows and items', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(jsonResponse(makeForecastResponse()));
    render(
      <DealForecastDrawer
        open
        query={{ view: 'personal' }}
        onClose={() => {}}
        onDrilldown={() => {}}
      />,
    );

    const legend = await screen.findByRole('list', { name: '加权预测图例' });
    const items = within(legend).getAllByRole('listitem');
    expect(items.map(item => item.textContent?.trim())).toEqual([
      '加权预测额',
      '预估总额减加权预测额（柱顶标预估总额）',
    ]);
    const style = window.getComputedStyle(legend);
    expect(style.display).toBe('flex');
    expect(style.flexWrap).toBe('wrap');
    expect(style.gap).toBe('8px 16px');
    for (const item of items) {
      expect(window.getComputedStyle(item).whiteSpace).toBe('normal');
      expect(item.querySelector('[aria-hidden="true"]')).toBeTruthy();
    }
  });

  it('shows warning when probability config is invalid and separates 403 forbidden state', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse(
        makeForecastResponse({
          invalidStages: ['quote'],
          warning: '阶段赢率配置异常',
          periods: [
            { period: '2026-12', count: 2, amount: '500000.00', weightedAmount: null, filter: { period: '2026-12' } },
          ],
        }),
      ),
    );

    const { rerender } = render(
      <DealForecastDrawer
        open={true}
        query={{ view: 'personal' }}
        onClose={() => {}}
        onDrilldown={() => {}}
      />,
    );

    expect(await screen.findByText(/阶段赢率配置异常/)).toBeTruthy();
    expect(screen.getByText(/加权 配置异常暂停/)).toBeTruthy();
    // Denominator 0 renders 暂无
    expect(screen.getAllByText(/相邻转化 暂无/).length).toBeGreaterThan(0);

    // 403 forbidden state
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      jsonResponse({ error: { code: 'CRM_ACCESS_DENIED' } }, 403),
    );
    rerender(
      <DealForecastDrawer
        open={true}
        query={{ view: 'management' }}
        onClose={() => {}}
        onDrilldown={() => {}}
      />,
    );
    expect(await screen.findByText('当前账号暂无访问该商机数据的权限')).toBeTruthy();
  });

  it('lazy-loads forecast on click, switches board to table on drilldown, and restores on chip removal', async () => {
    const deal = makeDeal();
    const requestedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('crmWorkbench:dealMetadata')) {
        return jsonResponse(makeMetadata());
      }
      if (url.includes('crmWorkbench:access')) {
        return jsonResponse(makeAccess());
      }
      if (url.includes('crmWorkbench:listDeals')) {
        const res: DealListResponse = {
          view: 'personal',
          page: 1,
          pageSize: 50,
          total: 1,
          items: [deal],
        };
        return jsonResponse(res);
      }
      if (url.includes('crmWorkbench:dealBoard')) {
        const res: DealBoardResponse = {
          view: 'personal',
          stages: DEAL_STAGES.map(s => ({
            key: s.key,
            label: s.label,
            probability: DEFAULT_DEAL_SETTINGS.stageProbabilities[s.key],
            transitions: DEAL_TRANSITIONS[s.key],
            count: s.key === 'solution' ? 1 : 0,
            amount: s.key === 'solution' ? deal.amount : 0,
            weightedAmount: s.key === 'solution' ? deal.weightedAmount : 0,
            items: s.key === 'solution' ? [deal] : [],
          })),
        };
        return jsonResponse(res);
      }
      if (url.includes('crmWorkbench:dealForecast')) {
        const isQuarter = url.includes('unit=quarter');
        return jsonResponse(
          makeForecastResponse(
            isQuarter
              ? {
                  unit: 'quarter',
                  periods: [
                    { period: '2026-Q4', count: 2, amount: '500000.00', weightedAmount: '150000.00', filter: { period: '2026-Q4' } },
                  ],
                }
              : {},
          ),
        );
      }
      return jsonResponse({});
    });

    render(<DealsPage onOpenBlueprint={() => {}} />);
    await screen.findByText(deal.name);

    // Table view exposes exactly 1 forecast drilldown button in PageHeader
    expect(screen.getAllByRole('button', { name: '预测下钻' })).toHaveLength(1);

    // Lazy load: forecast endpoint must NOT have been called yet
    expect(requestedUrls.some(u => u.includes('dealForecast'))).toBe(false);

    // Switch to board mode and open forecast drawer from PageHeader (single button, no duplicate in board)
    fireEvent.click(screen.getByRole('tab', { name: '分阶段看板' }));
    await screen.findByTestId('deal-board-view');
    expect(screen.getAllByRole('button', { name: '预测下钻' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '预测下钻' }));

    await screen.findByTestId('deal-forecast-drawer');
    expect(requestedUrls.some(u => u.includes('dealForecast'))).toBe(true);

    // Switch unit to quarter and click Q4 drilldown -> switches board back to table & appends removable chip
    fireEvent.click(screen.getByRole('tab', { name: '按季' }));
    const q4Btn = await screen.findByTestId('forecast-period-2026-Q4');
    fireEvent.click(q4Btn);

    await waitFor(() =>
      expect(requestedUrls.some(u => u.includes('listDeals') && u.includes('period=2026-Q4'))).toBe(
        true,
      ),
    );
    const chip = await screen.findByRole('button', { name: /结单区间：2026-Q4/ });
    expect(chip).toBeTruthy();

    // Remove drilldown chip -> restores list without period parameter
    const beforeClear = requestedUrls.length;
    fireEvent.click(chip);
    await waitFor(() =>
      expect(
        requestedUrls
          .slice(beforeClear)
          .some(u => u.includes('listDeals') && !u.includes('period=')),
      ).toBe(true),
    );
  });
});
