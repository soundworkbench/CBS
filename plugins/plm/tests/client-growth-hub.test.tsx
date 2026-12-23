// @vitest-environment jsdom
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { fireEvent } from '@testing-library/react';
import {
  createDefaultReadinessChecklist,
  type GtmFirstOrderListResponse,
  type GtmLaunchPlanListResponse,
  type GtmSalesKitListResponse,
  type GtmSummaryResponse,
  type GtmValuePropListResponse,
} from '../src/shared/gtm/index';
import type { PostLaunchReviewListResponse } from '../src/shared/commercial-loop/index';
import {
  GtmHubView,
  type CommercialSimulationListResponse,
  type DataGapRegistryListResponse,
  type GrowthSummaryResponse,
  type GtmGrowthApiClient,
  type LeadAttributionListResponse,
  type PlrGapActionListResponse,
} from '../src/client/gtm/index';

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
  clearSwrCache();
  vi.restoreAllMocks();
});

function makeMockGrowthApi() {
  const summary: GtmSummaryResponse = {
    launch_plans: {
      total: 2,
      active: 1,
      ready_for_ga: 1,
      launched: 0,
      avg_readiness_score: 75,
      total_blocking_items: 1,
    },
    value_propositions: {
      total: 4,
      verified: 3,
      appeals_count: 1,
      ffab_count: 2,
      battlecard_count: 1,
    },
    sales_kits: {
      total: 2,
      published: 1,
      in_review: 1,
      internal_faq_locked_count: 1,
    },
    first_orders: {
      total: 1,
      lighthouse_won: 2,
      win_loss_reviews: 0,
      existing_customer_ratio_pct: 100,
      shelf_promotion_ready_groups: [],
    },
  };

  const growthSummary: GrowthSummaryResponse = {
    financialsRestricted: false,
    launchReadiness: summary.launch_plans,
    valuePropositions: summary.value_propositions,
    commercialPerformance: {
      dataMode: 'actual',
      portfolioNetRevenueK: 680,
      directProductRevenueK: 680,
      proLeadAssistRevenueK: 120,
      totalActualArrK: null,
      actualReviewsCount: 1,
    },
    simulationsIsolated: { dataMode: 'simulation', count: 1 },
  };

  const launchData: GtmLaunchPlanListResponse = {
    items: [
      {
        id: 1,
        project_id: 101,
        product_tree_node_id: '42',
        plan_code: 'GTM-LP-42',
        title: '声学仪 Pro 上市计划',
        product_line: '便携检测仪器',
        launch_tier: 'tier1_flagship',
        target_ga_date: '2027-06-30',
        ipd_gate_anchor: 'TR5',
        readiness_items_json: createDefaultReadinessChecklist(),
        readiness_score: 75,
        blocking_count: 1,
        status: 'active',
        lock_version: 1,
        created_by_user_id: 'u-pmo',
        updated_by_user_id: 'u-pmo',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
    ],
    total: 1,
    avg_readiness_score: 75,
    total_blocking_count: 1,
  };

  const valuePropData: GtmValuePropListResponse = { items: [], total: 0 };
  const salesKitData: GtmSalesKitListResponse = { items: [], total: 0, internal_faq_locked_count: 0 };
  const firstOrdersData: GtmFirstOrderListResponse = {
    items: [],
    total: 0,
    funnel_counts: {
      target_customer: 2,
      validation_proto: 1,
      first_three_lighthouse: 1,
      scale_replication: 0,
    },
    existing_customer_ratio_pct: 100,
    shelf_promotion_groups: [],
  };

  const plrs: PostLaunchReviewListResponse = {
    items: [
      {
        id: 901,
        record_mode: 'actual',
        project_id: 101,
        product_id: 42,
        product_version_id: 7,
        business_case_id: 5,
        review_window: 'day_90',
        planned_revenue_k: 800,
        actual_revenue_k: 680,
        planned_margin_pct: 58,
        actual_margin_pct: 54.5,
        variance_pct: -15,
        planned_units: 400,
        actual_units: 340,
        actual_activated_units: 310,
        actual_net_revenue_k: 680,
        actual_gross_margin_pct: 54.5,
        actual_rd_investment_k: 220,
        actual_gtm_investment_k: null,
        planned_sub_conversion_pct: 18,
        actual_paid_subscribers: null,
        actual_sub_conversion_pct: null,
        actual_recognized_sub_rev_k: null,
        actual_arr_k: null,
        data_completeness_status: 'partial',
        verdict: 'below_plan',
        lessons_learned_md: '90天出货略低于目标，订阅系统尚未接入',
        action_items_json: [],
        lock_version: 1,
        created_by_name: '产品经理',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
    ],
    total: 1,
  };

  const leadAttr: LeadAttributionListResponse = {
    items: [
      {
        id: 501,
        source_product_id: 42,
        source_version_id: 7,
        review_window: 'day_90',
        target_pro_product_id: 99,
        qualified_leads_count: 18,
        converted_orders_count: 3,
        attributed_pipeline_k: 360,
        attributed_booked_rev_k: 120,
        attribution_rule: 'assist_non_additive',
        verification_status: 'pending_verify',
        lock_version: 1,
        updated_at: '2026-12-10T08:00:00.000Z',
      },
    ],
    total: 1,
    nonAdditiveNotice: '导流归因营收属于非叠加辅助口径（assist_non_additive），严禁计入产品组合净营收总额',
    proLeadAssistRevenueK: 120,
  };

  const simulations: CommercialSimulationListResponse = {
    dataMode: 'simulation',
    items: [
      {
        id: 701,
        dataMode: 'simulation',
        product_id: 42,
        product_version_id: 7,
        base_plr_id: 901,
        scenario_name: 'BOM 降本 6% 沙盘方案',
        assumptions_json: { bom_cost_delta_pct: -6, volume_delta_pct: 10 },
        simulated_metrics_json: { simulated_net_revenue_k: 748, simulated_gross_margin_pct: 57.5 },
        created_by_user_id: 'u-biz',
        created_at: '2026-12-11T08:00:00.000Z',
        updated_at: '2026-12-11T08:00:00.000Z',
      },
    ],
    total: 1,
  };

  const gapActions: PlrGapActionListResponse = { items: [], total: 0 };

  const dataGaps: DataGapRegistryListResponse = {
    items: [
      {
        id: 1,
        metric_key: 'subscription_conversion_arr',
        metric_label: '订阅转化率与 ARR',
        domain: 'commercial',
        is_financial: true,
        sourceSystem: '订阅计费平台',
        sourceField: 'rd_post_launch_reviews.actual_arr_k',
        definition: '订阅转化与 ARR',
        ownerRole: '商业增长运营',
        status: 'not_connected',
        gapDescription: '订阅平台尚未回流，保持 NULL',
        integrationPlanStatus: 'planned',
        probeTable: 'rd_post_launch_reviews',
        probedRowCount: 0,
        lock_version: 1,
        updated_at: null,
      },
    ],
    total: 1,
    summary: { connected: 0, pending_verify: 0, not_connected: 1 },
    financialsRestricted: false,
  };

  let convertCalls = 0;
  const api: GtmGrowthApiClient = {
    getSummary: vi.fn().mockResolvedValue(summary),
    listLaunchPlans: vi.fn().mockResolvedValue(launchData),
    upsertLaunchPlan: vi.fn().mockResolvedValue(launchData.items[0]),
    updateLaunchPlanStatus: vi.fn().mockResolvedValue(launchData.items[0]),
    listValuePropositions: vi.fn().mockResolvedValue(valuePropData),
    upsertValueProposition: vi.fn().mockResolvedValue(null as never),
    updateValuePropositionStatus: vi.fn().mockResolvedValue(null as never),
    listSalesKits: vi.fn().mockResolvedValue(salesKitData),
    upsertSalesKit: vi.fn().mockResolvedValue(null as never),
    publishSalesKit: vi.fn().mockResolvedValue(null as never),
    checkSalesKitExport: vi.fn().mockResolvedValue(null as never),
    listFirstOrders: vi.fn().mockResolvedValue(firstOrdersData),
    upsertFirstOrder: vi.fn().mockResolvedValue(null as never),
    getGrowthSummary: vi.fn().mockResolvedValue(growthSummary),
    listPostLaunchReviews: vi.fn().mockResolvedValue(plrs),
    createPostLaunchReview: vi.fn().mockResolvedValue(plrs.items[0]),
    listLeadAttributions: vi.fn().mockResolvedValue(leadAttr),
    upsertLeadAttribution: vi.fn().mockResolvedValue(leadAttr.items[0]),
    listCommercialSimulations: vi.fn().mockResolvedValue(simulations),
    createCommercialSimulation: vi.fn().mockImplementation(async (input) => ({
      id: 702,
      dataMode: 'simulation' as const,
      product_id: input.product_id,
      product_version_id: input.product_version_id ?? null,
      base_plr_id: input.base_plr_id ?? null,
      scenario_name: input.scenario_name,
      assumptions_json: input.assumptions_json,
      simulated_metrics_json: input.simulated_metrics_json,
      created_by_user_id: 'u-biz',
      created_at: '2026-12-12T08:00:00.000Z',
      updated_at: '2026-12-12T08:00:00.000Z',
    })),
    deleteCommercialSimulation: vi.fn().mockResolvedValue({ deleted: true, id: 701, dataMode: 'simulation' }),
    listPlrGapActions: vi.fn().mockResolvedValue(gapActions),
    convertPlrGapToAction: vi.fn().mockImplementation(async (input) => {
      convertCalls += 1;
      return {
        gapAction: {
          id: 801,
          idempotency_key: input.idempotency_key,
          plr_id: input.plr_id,
          product_id: input.product_id ?? 42,
          product_version_id: input.product_version_id ?? 7,
          metric_key: input.metric_key,
          target_value: input.target_value ?? 800,
          actual_value: input.actual_value ?? 680,
          gap_summary: input.gap_summary ?? '90天净营收偏差纠偏',
          requirement_id: 3001,
          verification_task_id: 4001,
          assignee_user_id: input.assignee_user_id,
          status: 'in_verification' as const,
          verification_round: 1,
          lock_version: 1,
          created_by_user_id: 'u-biz',
          created_at: '2026-12-12T08:00:00.000Z',
          updated_at: '2026-12-12T08:00:00.000Z',
        },
        requirement: { id: 3001, req_code: 'REQ-PLR-901-ABCD1234' },
        task: { id: 4001, task_code: 'TSK-PLR-901-R1-ABCD1234' },
        idempotentHit: convertCalls > 1,
      };
    }),
    reopenPlrGapVerification: vi.fn().mockResolvedValue({
      gapAction: {
        id: 801,
        idempotency_key: 'plr-901-actual_net_revenue_k',
        plr_id: 901,
        product_id: 42,
        product_version_id: 7,
        metric_key: 'actual_net_revenue_k',
        target_value: 800,
        actual_value: 680,
        gap_summary: '90天净营收偏差纠偏',
        requirement_id: 3001,
        verification_task_id: 4002,
        assignee_user_id: 'u-pm-owner',
        status: 'in_verification' as const,
        verification_round: 2,
        lock_version: 2,
        created_by_user_id: 'u-biz',
        created_at: '2026-12-12T08:00:00.000Z',
        updated_at: '2026-12-12T08:00:00.000Z',
      },
      task: { id: 4002, task_code: 'TSK-PLR-901-R2-EF567890' },
      verificationRound: 2,
    }),
    listDataGapRegistry: vi.fn().mockResolvedValue(dataGaps),
  };

  return api;
}

describe('Track 3A Growth Hub (4 Primary Tabs + Launch Sub-Switcher + Scope + Non-Additive Lead + Sandbox + Idempotent Closed Loop + RBAC)', () => {
  it('renders 4 primary tabs in exact order, product scope chip, return button, clear-to-portfolio action, and launch sub-switcher', async () => {
    const api = makeMockGrowthApi();
    const onBack = vi.fn();
    const onNavigatePath = vi.fn();

    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          productId={42}
          productName="声学测试仪 Pro"
          returnPath="/rd/products/42"
          initialTab="performance"
          canViewBusinessFinancials
          canWrite
          onBack={onBack}
          onNavigatePath={onNavigatePath}
        />,
      );
    });

    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      '产品表现',
      '盈利分析',
      '上市计划',
      '样板与复盘',
    ]);
    for (const tab of tabs) {
      expect(Array.from(tab.textContent!.trim()).length).toBeLessThanOrEqual(5);
    }

    expect(container.querySelector('[data-growth-scope-chip="true"]')?.textContent).toContain(
      '当前产品范围：声学测试仪 Pro',
    );
    expect(api.listPostLaunchReviews).toHaveBeenCalledWith({ product_id: 42 });
    expect(api.listLeadAttributions).toHaveBeenCalledWith({ source_product_id: 42 });

    const returnBtn = container.querySelector<HTMLButtonElement>('[data-growth-return-btn="true"]');
    expect(returnBtn?.textContent).toContain('← 返回产品详情');
    fireEvent.click(returnBtn!);
    expect(onBack).toHaveBeenCalledTimes(1);

    const clearBtn = container.querySelector<HTMLButtonElement>('[data-growth-clear-scope-btn="true"]');
    expect(clearBtn?.textContent).toContain('切换至全组合');
    await act(async () => {
      fireEvent.click(clearBtn!);
    });
    expect(container.querySelector('[data-growth-scope-chip="true"]')).toBeNull();
    expect(api.listPostLaunchReviews).toHaveBeenLastCalledWith({});

    // Switch through launch tab and its lightweight segmented sub-switcher
    await act(async () => {
      fireEvent.click(tabs[2]!);
    });
    expect(container.querySelector('[data-gtm-panel="gtm-launch"]')).toBeTruthy();
    const subBtns = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-growth-launch-subtabs="true"] button'),
    );
    expect(subBtns.map((b) => b.textContent?.trim())).toEqual([
      '上市排期',
      '卖点与竞争',
      '销售工具包',
    ]);
    for (const btn of subBtns) {
      expect(Array.from(btn.textContent!.trim()).length).toBeLessThanOrEqual(5);
    }
    await act(async () => {
      fireEvent.click(subBtns[1]!);
    });
    expect(container.querySelector('[data-gtm-panel="gtm-value-prop"]')).toBeTruthy();
    await act(async () => {
      fireEvent.click(subBtns[2]!);
    });
    expect(container.querySelector('[data-gtm-panel="gtm-sales-kit"]')).toBeTruthy();
    await act(async () => {
      fireEvent.click(tabs[3]!);
    });
    expect(container.querySelector('[data-gtm-panel="gtm-first-orders"]')).toBeTruthy();
    expect(container.querySelector('[data-plr-section="true"]')).toBeTruthy();
  });

  it('activates 上市计划 top tab and lands directly on target sub-panel for gtm-value-prop / gtm-sales-kit deep links', async () => {
    const api = makeMockGrowthApi();

    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          activeSubTab="gtm-value-prop"
          canViewBusinessFinancials
          canWrite
        />,
      );
    });
    let topTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(topTabs).toHaveLength(4);
    expect(topTabs[2]!.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[data-gtm-panel="gtm-value-prop"]')).toBeTruthy();
    expect(
      container.querySelector('[data-growth-sub-btn="value-prop"]')?.getAttribute('aria-pressed'),
    ).toBe('true');

    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          activeSubTab="gtm-sales-kit"
          canViewBusinessFinancials
          canWrite
        />,
      );
    });
    topTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(topTabs).toHaveLength(4);
    expect(topTabs[2]!.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[data-gtm-panel="gtm-sales-kit"]')).toBeTruthy();
    expect(
      container.querySelector('[data-growth-sub-btn="sales-kit"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('renders NULL 90d actuals as 未接入 (never 0), separate non-additive lead attribution, and idempotent gap->req->task->reopen loop', async () => {
    const api = makeMockGrowthApi();
    const onNavigatePath = vi.fn();

    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          productId={42}
          productName="声学测试仪 Pro"
          initialTab="performance"
          canViewBusinessFinancials
          canWrite
          onNavigatePath={onNavigatePath}
        />,
      );
    });

    // NULL ARR & subscription conversion MUST render 未接入 with source context, NEVER ¥0.0k or 0.0%
    const arrKpi = container.querySelector('[data-growth-kpi="actual_arr_k"]');
    expect(arrKpi?.textContent).toContain('未接入');
    expect(arrKpi?.textContent).toContain('订阅计费平台');
    expect(arrKpi?.textContent).not.toContain('¥0.0k');

    const revKpi = container.querySelector('[data-growth-kpi="actual_net_revenue_k"]');
    expect(revKpi?.textContent).toContain('¥680.0k');

    // Separate Non-Additive Pro-Device Lead-Gen Attribution
    const leadSection = container.querySelector('[data-growth-lead-attribution="true"]');
    expect(leadSection?.textContent).toContain('非叠加辅助口径');
    expect(leadSection?.textContent).toContain('引流协同单独列示，不重复计入产品净收入');
    expect(leadSection?.textContent).toContain('¥120.0k');

    // Trigger Idempotent Closed-Loop Action (1st submit creates req + task)
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-growth-convert-gap-toggle="true"]');
    expect(toggleBtn).toBeTruthy();
    fireEvent.click(toggleBtn!);

    const submitBtn = container.querySelector<HTMLButtonElement>('[data-growth-convert-gap-submit="true"]');
    await act(async () => {
      fireEvent.click(submitBtn!);
    });
    expect(api.convertPlrGapToAction).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('REQ-PLR-901-ABCD1234');
    expect(container.textContent).toContain('TSK-PLR-901-R1-ABCD1234');

    // Click inbox jump link -> navigates to /plm/ipd/tasks?taskCode=...
    const taskLink = container.querySelector<HTMLAnchorElement>('[data-growth-task-link="TSK-PLR-901-R1-ABCD1234"]');
    expect(taskLink?.getAttribute('href')).toBe('/plm/ipd/tasks?taskCode=TSK-PLR-901-R1-ABCD1234');
    fireEvent.click(taskLink!);
    expect(onNavigatePath).toHaveBeenCalledWith('/plm/ipd/tasks?taskCode=TSK-PLR-901-R1-ABCD1234');

    // 2nd submit with same idempotency_key surfaces idempotentHit badge without duplicating rows
    await act(async () => {
      fireEvent.click(submitBtn!);
    });
    expect(api.convertPlrGapToAction).toHaveBeenCalledTimes(2);
    expect(container.querySelectorAll('[data-growth-gap-row]')).toHaveLength(1);
    expect(container.textContent).toContain('幂等复用');

    // Reopen independent verification -> increments round to 第 2 轮验证
    const reopenBtn = container.querySelector<HTMLButtonElement>('[data-growth-reopen-btn="801"]');
    expect(reopenBtn?.textContent).toContain('发起独立复验');
    await act(async () => {
      fireEvent.click(reopenBtn!);
    });
    expect(api.reopenPlrGapVerification).toHaveBeenCalledWith(
      expect.objectContaining({ gap_action_id: 801, expected_lock_version: 1 }),
    );
    expect(container.textContent).toContain('第 2 轮验证');
    expect(container.textContent).toContain('TSK-PLR-901-R2-EF567890');
  });

  it('strictly separates immutable 90d actual baseline from isolated simulation sandbox in 盈利分析', async () => {
    const api = makeMockGrowthApi();

    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          productId={42}
          productName="声学测试仪 Pro"
          initialTab="profitability"
          canViewBusinessFinancials
          canWrite
        />,
      );
    });

    const baseline = container.querySelector('[data-growth-actual-baseline="true"]');
    expect(baseline?.textContent).toContain('实绩基线 · 只读');
    expect(baseline?.textContent).toContain('¥680.0k');
    expect(baseline?.textContent).toContain('未接入');

    const sandbox = container.querySelector('[data-growth-simulation-sandbox="true"]');
    expect(sandbox?.textContent).toContain('测算模拟 · 隔离于实绩，不写入实绩库');
    const existingSimCard = container.querySelector('[data-growth-simulation-card="701"]');
    expect(existingSimCard?.textContent).toContain('模拟测算');
    expect(existingSimCard?.textContent).toContain('BOM 降本 6% 沙盘方案');

    // Create new simulation scenario
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-growth-new-sim-btn="true"]')!);
    const nameInput = container.querySelector<HTMLInputElement>('input[aria-label="测算情景名称"]')!;
    fireEvent.change(nameInput, { target: { value: '提价 5% 乐观沙盘' } });
    await act(async () => {
      fireEvent.click(container.querySelector<HTMLButtonElement>('[data-growth-sim-submit="true"]')!);
    });
    expect(api.createCommercialSimulation).toHaveBeenCalledWith(
      expect.objectContaining({ product_id: 42, scenario_name: '提价 5% 乐观沙盘' }),
    );
    expect(container.querySelector('[data-growth-simulation-card="702"]')?.textContent).toContain('模拟测算');

    // Delete simulation scenario
    await act(async () => {
      fireEvent.click(container.querySelector<HTMLButtonElement>('[data-growth-sim-delete-btn="701"]')!);
    });
    expect(api.deleteCommercialSimulation).toHaveBeenCalledWith(701);
    expect(container.querySelector('[data-growth-simulation-card="701"]')).toBeNull();
  });

  it('enforces fail-closed RBAC for engineering roles (!canViewBusinessFinancials): ZERO financial API calls & locked 盈利分析', async () => {
    const api = makeMockGrowthApi();

    // 1. Tab 1 (产品表现) for engineer
    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          productId={42}
          productName="声学测试仪 Pro"
          initialTab="performance"
          canViewBusinessFinancials={false}
          canWrite={false}
        />,
      );
    });

    expect(container.querySelector('[data-growth-nonfinancial-milestones="true"]')).toBeTruthy();
    expect(container.querySelector('[data-growth-financials-locked="true"]')).toBeTruthy();
    expect(api.getGrowthSummary).toHaveBeenCalledWith({ includeFinancials: false });
    expect(api.listPostLaunchReviews).not.toHaveBeenCalled();
    expect(api.listLeadAttributions).not.toHaveBeenCalled();
    expect(api.listPlrGapActions).not.toHaveBeenCalled();

    // 2. Switch to Tab 2 (盈利分析) for engineer
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    await act(async () => {
      fireEvent.click(tabs[1]!);
    });
    const lockedBox = container.querySelector('[data-growth-profitability-locked="true"]');
    expect(lockedBox?.textContent).toContain('盈利分析与商业测算仅限经营/规划/管理角色可见');
    expect(api.listCommercialSimulations).not.toHaveBeenCalled();
    expect(api.listPostLaunchReviews).not.toHaveBeenCalled();

    // 3. Switch to Tab 4 (样板与复盘) for engineer — First Orders loads, PLR stays locked with ZERO financial API calls
    await act(async () => {
      fireEvent.click(tabs[3]!);
    });
    expect(container.querySelector('[data-gtm-panel="gtm-first-orders"]')).toBeTruthy();
    expect(container.querySelector('[data-plr-financials-locked="true"]')).toBeTruthy();
    expect(api.listPostLaunchReviews).not.toHaveBeenCalled();
    expect(api.listPlrGapActions).not.toHaveBeenCalled();
  });

  it('navigates via returnPath fallback and supports PLR closed-loop convert + reopen inside Tab 6 (样板与复盘)', async () => {
    const api = makeMockGrowthApi();
    const onNavigatePath = vi.fn();

    await act(async () => {
      root.render(
        <GtmHubView
          api={api}
          productId={42}
          productName="声学测试仪 Pro"
          returnPath="/rd/products/42"
          initialTab="first-orders"
          canViewBusinessFinancials
          canWrite
          onNavigatePath={onNavigatePath}
        />,
      );
    });

    // Return button falls back to onNavigatePath(returnPath) when onBack is omitted
    const returnBtn = container.querySelector<HTMLButtonElement>('[data-growth-return-btn="true"]');
    expect(returnBtn).toBeTruthy();
    fireEvent.click(returnBtn!);
    expect(onNavigatePath).toHaveBeenCalledWith('/rd/products/42');

    // Tab 6 integrates PostLaunchReviewSection with closed-loop convert + reopen
    const plrConvertBtn = container.querySelector<HTMLButtonElement>('[data-plr-convert-gap-btn="901"]');
    expect(plrConvertBtn).toBeTruthy();
    fireEvent.click(plrConvertBtn!);

    const plrConvertSubmit = container.querySelector<HTMLButtonElement>('[data-plr-convert-gap-submit="901"]');
    expect(plrConvertSubmit).toBeTruthy();
    await act(async () => {
      fireEvent.click(plrConvertSubmit!);
    });
    expect(api.convertPlrGapToAction).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('REQ-PLR-901-ABCD1234');
    expect(container.textContent).toContain('TSK-PLR-901-R1-ABCD1234');

    const plrReopenBtn = container.querySelector<HTMLButtonElement>('[data-plr-reopen-gap-btn="801"]');
    expect(plrReopenBtn).toBeTruthy();
    await act(async () => {
      fireEvent.click(plrReopenBtn!);
    });
    expect(api.reopenPlrGapVerification).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('第 2 轮验证');
  });
});
