// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { fireEvent, within } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BusinessCaseListResponse,
  PostLaunchReviewListResponse,
  RoadmapDepsListResponse,
  ScenarioComparisonResult,
} from '../src/shared/commercial-loop/index';
import {
  CommercialLoopApiError,
  CommercialLoopPanel,
  createCommercialLoopApi,
  type CommercialLoopApiClient,
} from '../src/client/commercial-loop/index';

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

function assertNoColoredBorderLeft(el: HTMLElement) {
  const nodes = el.querySelectorAll<HTMLElement>('*');
  for (const node of nodes) {
    const inline = node.getAttribute('style') ?? '';
    expect(inline, 'DOM must not contain colored border-left stripe').not.toMatch(/border-left\s*:/i);
  }
}

function makeFixtures(): {
  businessCases: BusinessCaseListResponse;
  comparison: ScenarioComparisonResult;
  roadmapDeps: RoadmapDepsListResponse;
  plrs: PostLaunchReviewListResponse;
} {
  const baseCase = {
    id: 1,
    project_id: 101,
    project_code: 'DEMO-G3-01',
    product_line: '便携式测试设备',
    title: 'DEMO5103 基准商业论证',
    scenario: 'base' as const,
    discount_rate_pct: 10,
    rd_capex_k: 600,
    rd_opex_k: 400,
    yearly_plan_json: [
      { year: 1, units: 500, asp: 2000, unitCost: 800, revenueK: 1000, grossProfitK: 600, opexK: 200, netCashflowK: 400 },
      { year: 2, units: 1000, asp: 2000, unitCost: 800, revenueK: 2000, grossProfitK: 1200, opexK: 300, netCashflowK: 900 },
      { year: 3, units: 1500, asp: 1800, unitCost: 700, revenueK: 5110, grossProfitK: 1650, opexK: 350, netCashflowK: 1300 },
    ],
    npv_k: 1084.15,
    irr_pct: 57.62,
    payback_months: 20,
    gross_margin_pct: 60.53,
    status: 'draft' as const,
    lock_version: 1,
    created_by_name: 'PDT经理',
    created_at: '2026-12-10T06:00:00.000Z',
    updated_at: '2026-12-10T06:00:00.000Z',
  };

  const bullCase = {
    ...baseCase,
    id: 2,
    scenario: 'bull' as const,
    title: 'DEMO5103 乐观商业论证',
    npv_k: 1680.5,
    irr_pct: 78.4,
    payback_months: 15.2,
    status: 'baseline_frozen' as const,
  };

  return {
    businessCases: { items: [baseCase, bullCase], total: 2 },
    comparison: {
      project_code: 'DEMO-G3-01',
      base: baseCase,
      bull: bullCase,
      bear: null,
      deltas: {
        bullVsBase: {
          revenueDeltaK: 1500,
          npvDeltaK: 596.35,
          grossMarginDeltaPct: 0,
          irrDeltaPct: 20.78,
          paybackDeltaMonths: -4.8,
        },
        bearVsBase: null,
      },
    },
    roadmapDeps: {
      items: [
        {
          id: 11,
          upstream_project_id: 101,
          upstream_milestone: 'TR4 硬件冻结',
          downstream_project_id: 102,
          downstream_milestone: 'TR3 整机方案评审',
          dependency_type: 'cbb_ready',
          lag_days: 0,
          risk_level: 'critical',
          status: 'active',
          notes: '共用测量阵列核心板',
          lock_version: 1,
          created_by_name: 'PDT经理',
          created_at: '2026-12-10T06:00:00.000Z',
          updated_at: '2026-12-10T06:00:00.000Z',
        },
      ],
      alerts: [
        {
          dependency_id: 11,
          upstream_project_id: 101,
          upstream_project_name: '测量阵列平台 Gen1',
          upstream_milestone: 'TR4 硬件冻结',
          upstream_delay_days: 14,
          downstream_project_id: 102,
          downstream_project_name: '便携成像仪 Gen2',
          downstream_milestone: 'TR3 整机方案评审',
          dependency_type: 'cbb_ready',
          lag_days: 0,
          propagated_delay_days: 14,
          redline_alert: true,
          severity: 'redline',
          risk_level: 'critical',
          status: 'active',
          impact_summary: '上游「测量阵列平台 Gen1 · TR4 硬件冻结」延期 14 天，已传导至下游「便携成像仪 Gen2 · TR3 整机方案评审」',
        },
      ],
      summary: { total: 1, activeCount: 1, redlineCount: 1, maxPropagatedDelayDays: 14 },
    },
    plrs: {
      items: [
        {
          id: 21,
          project_id: 101,
          business_case_id: 1,
          review_window: 'day_90',
          planned_revenue_k: 250,
          actual_revenue_k: 300,
          planned_margin_pct: 60.53,
          actual_margin_pct: 62.1,
          variance_pct: 20,
          verdict: 'exceeded',
          lessons_learned_md: '电力行业重点客户交付超预期',
          action_items_json: [
            { id: 'act-1', title: '扩展探头产能良率监控', ownerRole: '测试负责人', status: 'open' },
          ],
          lock_version: 1,
          created_by_name: 'PDT经理',
          created_at: '2026-12-10T06:00:00.000Z',
          updated_at: '2026-12-10T06:00:00.000Z',
        },
      ],
      total: 1,
    },
  };
}

function makeMockApi(): CommercialLoopApiClient {
  const fx = makeFixtures();
  return {
    listBusinessCases: vi.fn().mockResolvedValue(fx.businessCases),
    getBusinessCase: vi.fn().mockResolvedValue(fx.businessCases.items[0]),
    createBusinessCase: vi.fn().mockResolvedValue(fx.businessCases.items[0]),
    updateBusinessCase: vi.fn().mockResolvedValue(fx.businessCases.items[0]),
    freezeBusinessCase: vi.fn().mockResolvedValue({ ...fx.businessCases.items[0], status: 'baseline_frozen', lock_version: 2 }),
    compareBusinessCases: vi.fn().mockResolvedValue(fx.comparison),
    listRoadmapDeps: vi.fn().mockResolvedValue(fx.roadmapDeps),
    createRoadmapDep: vi.fn().mockResolvedValue(fx.roadmapDeps.items[0]),
    updateRoadmapDep: vi.fn().mockResolvedValue(fx.roadmapDeps.items[0]),
    deleteRoadmapDep: vi.fn().mockResolvedValue({ deleted: true, id: 11 }),
    listPostLaunchReviews: vi.fn().mockResolvedValue(fx.plrs),
    createPostLaunchReview: vi.fn().mockResolvedValue(fx.plrs.items[0]),
    updatePostLaunchReview: vi.fn().mockResolvedValue(fx.plrs.items[0]),
  };
}

describe('Client Static Guardrails (Zero antd, < 550 lines, Zero border-left stripe)', () => {
  it('enforces < 550 lines per .tsx and zero antd / borderLeft imports in client/commercial-loop', () => {
    const dir = path.resolve(__dirname, '../src/client/commercial-loop');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use colored borderLeft stripe`).not.toMatch(/borderLeft\s*:/);
      if (file.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${file} exceeds 550 lines (${lines})`).toBeLessThan(550);
      }
    }
  });
});

describe('CommercialLoopPanel 3-Segment Interactive UI', () => {
  it('renders KPI strip, business cases, scenario comparison, live calculator, and freeze action', async () => {
    const api = makeMockApi();
    await act(async () => {
      root.render(<CommercialLoopPanel apiClient={api} />);
    });

    expect(container.textContent).toContain('规划 × 研发商业闭环中心');
    await vi.waitFor(() => {
      expect(container.textContent).toContain('DEMO5103 基准商业论证');
    }, { timeout: 5000 });
    expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-01）');
    expect(container.textContent).toContain('不可篡改');
    assertNoColoredBorderLeft(container);

    // Click "冻结基线" on draft business case
    const freezeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('冻结基线'),
    );
    expect(freezeBtn).toBeDefined();
    await act(async () => {
      freezeBtn!.click();
    });
    expect(api.freezeBusinessCase).toHaveBeenCalledWith(1, { lock_version: 1 });

    // Open real-time calculator and verify live preview + form submit
    const newBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新建商业论证'),
    );
    expect(newBtn).toBeDefined();
    await act(async () => {
      newBtn!.click();
    });
    expect(container.textContent).toContain('实时 NPV');

    const form = within(container);
    fireEvent.change(form.getByLabelText('项目代号'), { target: { value: 'PRJ-01' } });
    fireEvent.change(form.getByLabelText('产品线'), { target: { value: '测量仪器' } });
    fireEvent.change(form.getByLabelText('商业论证标题'), { target: { value: '年度商业论证' } });
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存商业论证'),
    );
    expect(saveBtn).toBeDefined();
    await act(async () => {
      saveBtn!.click();
    });
    expect(api.createBusinessCase).toHaveBeenCalledTimes(1);
    expect(api.createBusinessCase).toHaveBeenCalledWith(expect.objectContaining({
      project_code: 'PRJ-01', product_line: '测量仪器', title: '年度商业论证',
    }));
  });

  it('switches to Roadmap Dependencies tab, renders SVG redline graph, and surfaces 409 cycle errors', async () => {
    const api = makeMockApi();
    (api.createRoadmapDep as any).mockRejectedValueOnce(
      new CommercialLoopApiError(409, 'DEPENDENCY_CYCLE', '检测到跨项目依赖环路（103 → 101 → 102 → 103）'),
    );

    await act(async () => {
      root.render(<CommercialLoopPanel apiClient={api} />);
    });

    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((tab) => [tab.textContent, tab.title])).toEqual([
      ['商业论证', '① 商业论证与 P&L/NPV'],
      ['路标依赖', '② 多代路标依赖红线'],
      ['上市复盘', '③ 上市后商业复盘'],
    ]);

    await act(async () => {
      tabs[1].click();
    });

    expect(container.querySelector('svg[aria-label="多代路标跨项目依赖拓扑图"]')).not.toBeNull();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('红线延期 +14 天');
    }, { timeout: 5000 });
    expect(container.textContent).toContain('测量阵列平台 Gen1');
    assertNoColoredBorderLeft(container);

    // Trigger cycle error through create form
    const openBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增跨项目依赖'),
    );
    await act(async () => {
      openBtn!.click();
    });
    const submitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存依赖红线'),
    );
    await act(async () => {
      submitBtn!.click();
    });

    const alertBanner = container.querySelector('[role="alert"]');
    expect(alertBanner?.textContent).toContain('检测到跨项目依赖环路');
  });

  it('switches to Post-Launch Review tab, displays 90/180/365d variance & verdict, and submits new PLR', async () => {
    const api = makeMockApi();
    await act(async () => {
      root.render(<CommercialLoopPanel apiClient={api} initialTab="post_launch_reviews" />);
    });

    expect(container.textContent).toContain('上市后商业复盘台账（90 / 180 / 365 天）');
    expect(container.textContent).toContain('超额达成');
    expect(container.textContent).toContain('+20.0%');
    expect(container.textContent).toContain('电力行业重点客户交付超预期');
    assertNoColoredBorderLeft(container);

    const openBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('录入上市后复盘'),
    );
    await act(async () => {
      openBtn!.click();
    });
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('保存复盘'),
    );
    await act(async () => {
      saveBtn!.click();
    });
    expect(api.createPostLaunchReview).toHaveBeenCalledTimes(1);
  });

  it('parses NocoBase wire responses and structured API errors in createCommercialLoopApi', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ data: { items: [], total: 0 } }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const api = createCommercialLoopApi(null);
    const list = await api.listBusinessCases({ project_code: 'DEMO-1' });
    expect(list.total).toBe(0);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/plmWorkbench:businessCasesList?project_code=DEMO-1',
      expect.objectContaining({ method: 'GET' }),
    );

    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 409,
      json: async () => ({
        error: { code: 'BUSINESS_CASE_FROZEN', message: '商业论证基线已冻结' },
      }),
    });
    await expect(api.updateBusinessCase(1, { lock_version: 2, title: 'x' })).rejects.toMatchObject({
      name: 'CommercialLoopApiError',
      status: 409,
      code: 'BUSINESS_CASE_FROZEN',
    });
  });

  it('ignores stale late success and failure from CommercialLoopPanel.loadComparison across project switch, clear, and overlapping requests while preserving valid refresh and error semantics', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });

    type Deferred<T> = {
      promise: Promise<T>;
      resolve: (value: T) => void;
      reject: (reason?: unknown) => void;
    };
    const deferred = <T,>(): Deferred<T> => {
      let resolve!: (value: T) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    try {
      const fx = makeFixtures();
      const baseA = fx.businessCases.items[0]!;
      const baseB = {
        ...baseA,
        id: 3,
        project_id: 202,
        project_code: 'DEMO-G3-02',
        title: 'DEMO5200 基准商业论证',
        npv_k: 2450.0,
      };
      const emptyCodeItem = {
        ...baseA,
        id: 4,
        project_id: 203,
        project_code: '',
        title: '未绑定项目草稿',
      };
      const compA1: ScenarioComparisonResult = {
        ...fx.comparison,
        project_code: 'DEMO-G3-01',
        base: { ...baseA, npv_k: 1084.15 },
      };
      const compA2: ScenarioComparisonResult = {
        ...fx.comparison,
        project_code: 'DEMO-G3-01',
        base: { ...baseA, npv_k: 2999.99 },
      };
      const compB: ScenarioComparisonResult = {
        ...fx.comparison,
        project_code: 'DEMO-G3-02',
        base: baseB,
        bull: null,
        deltas: { bullVsBase: null, bearVsBase: null },
      };

      const pending: Array<{ code: string; d: Deferred<ScenarioComparisonResult> }> = [];
      const api = makeMockApi();
      (api.listBusinessCases as any).mockResolvedValue({
        items: [baseA, baseB, emptyCodeItem],
        total: 3,
      });
      (api.compareBusinessCases as any).mockImplementation((code: string) => {
        const d = deferred<ScenarioComparisonResult>();
        pending.push({ code, d });
        return d.promise;
      });

      const selectProject = async (code: string) => {
        const trigger = container.querySelector<HTMLButtonElement>('button[aria-label="选择对比项目代号"]');
        expect(trigger).not.toBeNull();
        await act(async () => {
          trigger!.focus();
          trigger!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        });
        const option = document.querySelector<HTMLElement>(`[role="option"][data-value="${code}"]`);
        expect(option, `option ${JSON.stringify(code)}`).not.toBeNull();
        await act(async () => {
          option!.click();
        });
      };

      // 1. Initial load auto-selects DEMO-G3-01 and starts compareBusinessCases('DEMO-G3-01')
      await act(async () => {
        root.render(<CommercialLoopPanel apiClient={api} />);
      });
      const initialA = pending.filter((p) => p.code === 'DEMO-G3-01');
      expect(initialA.length).toBeGreaterThanOrEqual(1);

      // 2. Switch to DEMO-G3-02 while DEMO-G3-01 is still in flight; resolve DEMO-G3-02 first, then resolve stale DEMO-G3-01 late
      await selectProject('DEMO-G3-02');
      const bRequests = pending.filter((p) => p.code === 'DEMO-G3-02');
      expect(bRequests.length).toBeGreaterThanOrEqual(1);
      await act(async () => {
        for (const req of bRequests) req.d.resolve(compB);
      });
      expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-02）');

      await act(async () => {
        for (const req of initialA) req.d.resolve(compA1);
      });
      expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-02）');
      expect(container.textContent).not.toContain('多情景敏感性对比（DEMO-G3-01）');

      // 3. Switch to DEMO-G3-01 (will fail late), then switch back to DEMO-G3-02 (succeeds first)
      const countBeforeA2 = pending.length;
      await selectProject('DEMO-G3-01');
      const lateFailA = pending.slice(countBeforeA2).filter((p) => p.code === 'DEMO-G3-01');
      expect(lateFailA.length).toBeGreaterThanOrEqual(1);

      const countBeforeB2 = pending.length;
      await selectProject('DEMO-G3-02');
      const latestB = pending.slice(countBeforeB2).filter((p) => p.code === 'DEMO-G3-02');
      expect(latestB.length).toBeGreaterThanOrEqual(1);
      await act(async () => {
        for (const req of latestB) req.d.resolve(compB);
      });
      expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-02）');

      await act(async () => {
        for (const req of lateFailA) req.d.reject(new Error('stale network failure'));
      });
      expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-02）');

      // 4. Overlapping requests on DEMO-G3-01: switch A -> B -> A so two A requests overlap; newer A resolves first, stale A resolves late
      const countBeforeOverlapA1 = pending.length;
      await selectProject('DEMO-G3-01');
      const staleOverlapA = pending.slice(countBeforeOverlapA1).filter((p) => p.code === 'DEMO-G3-01');
      await selectProject('DEMO-G3-02');
      const countBeforeOverlapA2 = pending.length;
      await selectProject('DEMO-G3-01');
      const freshOverlapA = pending.slice(countBeforeOverlapA2).filter((p) => p.code === 'DEMO-G3-01');
      expect(freshOverlapA.length).toBeGreaterThanOrEqual(1);

      await act(async () => {
        for (const req of freshOverlapA) req.d.resolve(compA2);
      });
      expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-01）');
      expect(container.textContent).toContain('NPV：¥3,000.0k');

      await act(async () => {
        for (const req of staleOverlapA) req.d.resolve(compA1);
      });
      expect(container.textContent).toContain('NPV：¥3,000.0k');
      expect(container.textContent).not.toContain('NPV：¥1,084.2k');

      // 5. Clear selection ('') while a request is in flight: late response must NOT repopulate comparison
      const countBeforeClear = pending.length;
      await selectProject('DEMO-G3-02');
      const inFlightBeforeClear = pending.slice(countBeforeClear).filter((p) => p.code === 'DEMO-G3-02');
      expect(inFlightBeforeClear.length).toBeGreaterThanOrEqual(1);

      await selectProject('');
      expect(container.textContent).not.toContain('多情景敏感性对比（');

      await act(async () => {
        for (const req of inFlightBeforeClear) req.d.resolve(compB);
      });
      expect(container.textContent).not.toContain('多情景敏感性对比（');

      // 6. Preserve legitimate refresh (updates active comparison) and 403 permission error banner semantics
      const countBeforeValidRefresh = pending.length;
      const validRefreshBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('刷新数据'),
      );
      expect(validRefreshBtn).toBeDefined();
      await act(async () => {
        validRefreshBtn!.click();
      });
      const refreshedReqs = pending.slice(countBeforeValidRefresh);
      expect(refreshedReqs.length).toBe(1);
      await act(async () => {
        refreshedReqs[0]!.d.resolve(compA2);
      });
      expect(container.textContent).toContain('多情景敏感性对比（DEMO-G3-01）');
      expect(container.textContent).toContain('NPV：¥3,000.0k');

      (api.listBusinessCases as any).mockRejectedValueOnce(
        new CommercialLoopApiError(403, 'FORBIDDEN', '无权访问商业论证台账'),
      );
      const refreshBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('刷新数据'),
      );
      expect(refreshBtn).toBeDefined();
      await act(async () => {
        refreshBtn!.click();
      });
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('无权访问商业论证台账');
    } finally {
      vi.unstubAllGlobals();
      if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    }
  });

  it('FE-P1-1: keeps form open, preserves draft values and focus on 409/422 failure across all 3 sections, and distinguishes refresh failure', async () => {
    const api = makeMockApi();
    (api.createBusinessCase as any).mockRejectedValueOnce(
      new CommercialLoopApiError(422, 'VALIDATION_ERROR', '商业论证参数校验失败'),
    );
    (api.createRoadmapDep as any).mockRejectedValueOnce(
      new CommercialLoopApiError(409, 'DEPENDENCY_CYCLE', '检测到环路依赖'),
    );
    (api.createPostLaunchReview as any).mockRejectedValueOnce(new Error('网络连接中断'));

    await act(async () => {
      root.render(<CommercialLoopPanel apiClient={api} />);
    });

    // 1. BusinessCaseSection: 422 keeps form open, draft intact, focus preserved
    const openBcBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新建商业论证'),
    )!;
    await act(async () => {
      openBcBtn.click();
    });
    const form = within(container);
    const codeInput = form.getByLabelText('项目代号') as HTMLInputElement;
    const lineInput = form.getByLabelText('产品线') as HTMLInputElement;
    const titleInput = form.getByLabelText('商业论证标题') as HTMLInputElement;
    fireEvent.change(codeInput, { target: { value: 'PRJ-KEEP' } });
    fireEvent.change(lineInput, { target: { value: '便携测试线' } });
    fireEvent.change(titleInput, { target: { value: '保草稿论证标题' } });
    titleInput.focus();
    await act(async () => {
      fireEvent.submit(titleInput.closest('form')!);
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('商业论证参数校验失败');
    expect((form.getByLabelText('商业论证标题') as HTMLInputElement).value).toBe('保草稿论证标题');
    expect(document.activeElement).toBe(titleInput);

    // BusinessCaseSection: write succeeds but refresh fails -> closes form & warns refresh failed
    (api.createBusinessCase as any).mockResolvedValueOnce(makeFixtures().businessCases.items[0]);
    (api.listBusinessCases as any).mockRejectedValueOnce(new Error('刷新列表超时'));
    await act(async () => {
      fireEvent.submit(titleInput.closest('form')!);
      await Promise.resolve();
    });
    expect(container.querySelector('input[aria-label="商业论证标题"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('商业论证已写入，但刷新列表失败');

    // 2. RoadmapDepsSection: 409 keeps form open, notes intact, focus preserved
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    await act(async () => {
      tabs[1]!.click();
    });
    const openDepBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新增跨项目依赖'),
    )!;
    await act(async () => {
      openDepBtn.click();
    });
    const notesInput = container.querySelector<HTMLInputElement>('input[aria-label="依赖备注"]')!;
    fireEvent.change(notesInput, { target: { value: '必须保留的依赖备注' } });
    notesInput.focus();
    await act(async () => {
      fireEvent.submit(notesInput.closest('form')!);
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('检测到环路依赖');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="依赖备注"]')?.value).toBe(
      '必须保留的依赖备注',
    );
    expect(document.activeElement).toBe(notesInput);

    // 3. PostLaunchReviewSection: network error keeps form open, lessons intact, focus preserved
    await act(async () => {
      tabs[2]!.click();
    });
    const openPlrBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('录入上市后复盘'),
    )!;
    await act(async () => {
      openPlrBtn.click();
    });
    const lessonsInput = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="商业与研发经验复盘"]')!;
    fireEvent.change(lessonsInput, { target: { value: '必须保留的复盘总结' } });
    lessonsInput.focus();
    await act(async () => {
      fireEvent.submit(lessonsInput.closest('form')!);
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('网络连接中断');
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea[aria-label="商业与研发经验复盘"]')?.value,
    ).toBe('必须保留的复盘总结');
    expect(document.activeElement).toBe(lessonsInput);
  });

  it('FE-P1-3: requires ConfirmDangerDialog before deleting a roadmap dependency (cancel = 0 writes, confirm = 1 write)', async () => {
    const api = makeMockApi();
    await act(async () => {
      root.render(<CommercialLoopPanel apiClient={api} initialTab="roadmap_deps" />);
    });

    const delBtn = container.querySelector<HTMLButtonElement>('button[aria-label="移除依赖 11"]')!;
    expect(delBtn).toBeTruthy();

    // Open confirm dialog -> 0 writes yet
    await act(async () => {
      delBtn.click();
    });
    expect(api.deleteRoadmapDep).not.toHaveBeenCalled();
    const dialog = document.querySelector<HTMLElement>('[data-slot="confirm-danger-dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('测量阵列平台 Gen1');
    expect(dialog?.textContent).toContain('1 项');

    // Cancel -> closes dialog, 0 writes
    const cancelBtn = Array.from(dialog!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('取消'),
    )!;
    await act(async () => {
      cancelBtn.click();
    });
    expect(api.deleteRoadmapDep).not.toHaveBeenCalled();
    expect(document.querySelector('[data-slot="confirm-danger-dialog"]')).toBeNull();

    // Re-open & confirm -> exactly 1 delete call
    const delBtnAgain = container.querySelector<HTMLButtonElement>('button[aria-label="移除依赖 11"]')!;
    expect(delBtnAgain).toBeTruthy();
    await act(async () => {
      delBtnAgain.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-slot="confirm-danger-action"]')!.click();
    });
    expect(api.deleteRoadmapDep).toHaveBeenCalledTimes(1);
    expect(api.deleteRoadmapDep).toHaveBeenCalledWith(11);
  });
});
