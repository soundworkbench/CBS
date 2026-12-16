// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { clearSwrCache } from '../src/client/api/routeCache';
import {
  BizOverviewView,
  DataGapBanner,
  DataGapDrawer,
  DataGapTable,
  setProductCockpitApiClient,
  type BizOverviewSummaryResponse,
  type DataGapRegistryListResponse,
  type ProductCatalogListResponse,
} from '../src/client/product-cockpit/productCockpitBundle';
import type { RdDataGapRegistryItem, RdProductRecord } from '../src/shared/product-workbench/index';

const SAMPLE_GAPS: RdDataGapRegistryItem[] = [
  {
    id: null,
    metric_key: 'sku_net_revenue',
    metric_label: '单品净营收（SKU 级）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'ERP / 财务核算系统',
    sourceField: 'rd_post_launch_reviews.actual_net_revenue_k',
    definition: '上市后实际扣除退换货与折让后的净营收（千元）',
    ownerRole: '财务经营分析',
    status: 'not_connected',
    gapDescription: '需对接财务实绩按 SKU 口径归集，未接入时保持 NULL',
    integrationPlanStatus: 'in_design',
    probeTable: 'rd_post_launch_reviews',
    probedRowCount: 0,
    lock_version: 1,
    updated_at: null,
  },
  {
    id: null,
    metric_key: 'pro_device_lead_attribution',
    metric_label: '专业设备导流归因（非叠加）',
    domain: 'commercial',
    is_financial: true,
    sourceSystem: 'CRM 商机线索系统',
    sourceField: 'rd_product_lead_attributions.attributed_booked_rev_k',
    definition: '消费级产品向专业设备导流的辅助归因金额，不计入总营收',
    ownerRole: '营销与销售运营',
    status: 'pending_verify',
    gapDescription: '需核验跨品线归因规则，严格与直接净营收分列',
    integrationPlanStatus: 'in_progress',
    probeTable: 'rd_product_lead_attributions',
    probedRowCount: 0,
    lock_version: 1,
    updated_at: null,
  },
  {
    id: null,
    metric_key: 'product_project_explicit_links',
    metric_label: '产品-研发项目显式绑定覆盖率',
    domain: 'planning',
    is_financial: false,
    sourceSystem: '研发工作台 (rd_product_project_links)',
    sourceField: 'rd_product_project_links.project_work_item_id',
    definition: '已通过显式 N:M 桥表绑定产品的在研项目占比',
    ownerRole: 'PMO / 产品经理',
    status: 'connected',
    gapDescription: '历史项目需由 PMO 完成显式归属维护',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_product_project_links',
    probedRowCount: 4,
    lock_version: 1,
    updated_at: null,
  },
  {
    id: null,
    metric_key: 'rma_quality_feedbacks',
    metric_label: '售后 RMA 质量反馈闭环',
    domain: 'quality',
    is_financial: false,
    sourceSystem: '质量与售后系统 (rd_rma_feedbacks)',
    sourceField: 'rd_rma_feedbacks.severity',
    definition: '上市产品售后退返修与客诉质量闭环数据',
    ownerRole: '质量工程经理',
    status: 'not_connected',
    gapDescription: '需持续录入或同步售后 RMA 缺陷记录',
    integrationPlanStatus: 'ready',
    probeTable: 'rd_rma_feedbacks',
    probedRowCount: 0,
    lock_version: 1,
    updated_at: null,
  },
];

const SAMPLE_PRODUCTS: RdProductRecord[] = [
  {
    id: 42,
    product_code: 'PRD-AUDIO-X1',
    lifecycle_kind: 'formal',
    lifecycle_stage: 'on_sale',
    planning_line_code: 'LINE-PRO',
    planning_product_id: 'PL-42',
    ontology_entity_id: 'ONT-42',
    primary_sap_code: 'SAP-42001',
    display_name: '旗舰声学监测主机 X1',
    eol_date: null,
    eol_replacement_product_id: null,
    quality_health_override: null,
    owner_role: '产品经理',
    lock_version: 1,
    identity_source: 'merged',
    parent_line_name: '专业检测产品线',
    linked_project_count: 3,
    version_count: 2,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-06-01T00:00:00.000Z',
  },
  {
    id: 43,
    product_code: 'PRD-SENS-C2',
    lifecycle_kind: 'candidate',
    lifecycle_stage: 'developing',
    planning_line_code: 'LINE-CONS',
    planning_product_id: null,
    ontology_entity_id: null,
    primary_sap_code: null,
    display_name: '便携采集终端 C2',
    eol_date: null,
    eol_replacement_product_id: null,
    quality_health_override: '重点关注',
    owner_role: '产品经理',
    lock_version: 1,
    identity_source: 'rd_products',
    parent_line_name: '便携设备产品线',
    linked_project_count: 1,
    version_count: 1,
    created_at: '2026-02-01T00:00:00.000Z',
    updated_at: '2026-06-01T00:00:00.000Z',
  },
];

const EXEC_CONNECTED_SUMMARY: BizOverviewSummaryResponse = {
  financialsRestricted: false,
  dataMode: 'actual',
  productPortfolio: {
    governedProductsTotal: 6,
    formalCount: 4,
    candidateCount: 2,
    authoritativeLinesCount: 3,
    authoritativeModelsCount: 11,
  },
  lineSummaries: [
    { lineCode: 'L1', abbreviation: 'EL', lineName: '电声', productCount: 2, formalCount: 1, candidateCount: 1, activeProjectCount: 2 },
    { lineCode: 'L2', abbreviation: 'IM', lineName: '声像', productCount: 1, formalCount: 1, candidateCount: 0, activeProjectCount: 2 },
    { lineCode: 'L3', abbreviation: 'NO', lineName: '噪声', productCount: 1, formalCount: 0, candidateCount: 1, activeProjectCount: 1 },
    { lineCode: 'L4', abbreviation: 'DA', lineName: '数采', productCount: 1, formalCount: 1, candidateCount: 0, activeProjectCount: 0 },
    { lineCode: 'L5', abbreviation: 'SE', lineName: '传感', productCount: 1, formalCount: 1, candidateCount: 0, activeProjectCount: 1 },
  ],
  deliveryHealth: {
    stageDistribution: [{ stage: '开发', count: 5 }, { stage: '验证', count: 3 }],
    milestones: { total: 13, completed: 8, overdue: 2 },
    overdueProjects: 1,
    activeProjectsTotal: 8,
    explicitlyLinkedProjects: 6,
    unlinkedProjects: 2,
  },
  qualityHealth: {
    openIpdIssues: 3,
    rmaFeedbacksCount: 5,
  },
  portfolioNetRevenueK: 8842.5,
  directProductRevenueK: 8842.5,
  proLeadAssistRevenueK: 195.2,
  avgActualGrossMarginPct: 54.2,
  plr90dSummary: {
    totalActualReviews: 4,
    verifiedCount: 3,
    partialCount: 1,
    unconnectedCount: 0,
  },
  lineFinancials: [
    {
      tableId: 'tbl_1',
      recordId: 'rec_1',
      lineName: '电声产品线', lineCode: 'L1',
      fiscalYear: '2026',
      metrics: { 净营收千元: 6200, 实绩毛利率: null },
    },
  ],
};

beforeEach(() => {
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
  setProductCockpitApiClient(null);
  injectAllWorkbenchApiClients(null);
  document.getElementById('swb-rd-product-cockpit-styles')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Track 2B: product-cockpit (BizOverviewView & DataGapPanel)', () => {
  it('renders authorized executive overview via injected host transport with separate non-additive attribution and product drill-down', async () => {
    const requestMock = vi.fn(async (cfg: { url?: string }) => {
      if (cfg.url === 'rdWorkbench:bizOverviewSummary') {
        return { data: { data: EXEC_CONNECTED_SUMMARY } };
      }
      if (cfg.url === 'rdWorkbench:dataGapRegistryList') {
        const res: DataGapRegistryListResponse = {
          items: SAMPLE_GAPS,
          total: SAMPLE_GAPS.length,
          summary: { connected: 1, pending_verify: 1, not_connected: 2 },
          financialsRestricted: false,
        };
        return { data: { data: res } };
      }
      if (cfg.url === 'rdWorkbench:productCatalogList') {
        const res: ProductCatalogListResponse = {
          items: SAMPLE_PRODUCTS,
          total: SAMPLE_PRODUCTS.length,
          productLines: [],
          ontologyAvailable: true,
          planningAvailable: true,
          unlinkedProjects: [],
          financialsRestricted: false,
        };
        return { data: { data: res } };
      }
      throw new Error(`Unexpected request: ${cfg.url}`);
    });

    // Verifies self-registration via registerTransport in cockpitApi.ts
    injectAllWorkbenchApiClients({ request: requestMock } as any);

    const onNavigateProduct = vi.fn();
    const onNavigateGrowth = vi.fn();
    const onNavigatePath = vi.fn();

    render(
      <BizOverviewView
        canViewBusinessFinancials={true}
        onNavigateProduct={onNavigateProduct}
        onNavigateGrowth={onNavigateGrowth}
        onNavigatePath={onNavigatePath}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('kpi-portfolio-revenue')).toBeTruthy();
    });

    // Pure Chinese page title + single primary CTA (数据缺口清单) + 全部产品 drill-down link
    expect(screen.getByRole('heading', { level: 1, name: '总览' })).toBeTruthy();
    expect(screen.getByTestId('rd-cockpit-open-gaps-btn').textContent).toContain('数据缺口清单');
    fireEvent.click(screen.getByRole('button', { name: '全部产品' }));
    expect(onNavigatePath).toHaveBeenLastCalledWith('/rd/biz/products');

    // Real DB figures + non-additive pro-device lead attribution kept strictly separate
    expect(within(screen.getByTestId('kpi-portfolio-revenue')).getByText('¥8,842.5 千元')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-portfolio-revenue')).getByText('54.2%')).toBeTruthy();
    const attrBar = screen.getByTestId('rd-cockpit-lead-attribution');
    expect(within(attrBar).getByText('¥195.2 千元')).toBeTruthy();
    expect(attrBar.textContent).toContain('不叠加计入总营收');

    // Line financials table shows real number and 未接入 pill for null metric
    expect(screen.getByText('6,200')).toBeTruthy();
    expect(screen.getAllByText('未接入').length).toBeGreaterThan(0);

    // Product drill-down navigates cleanly via onNavigateProduct(productId)
    fireEvent.click(screen.getByText(/产品组合下钻/));
    fireEvent.click(await screen.findByRole('button', { name: /旗舰声学监测主机 X1/ }));
    expect(onNavigateProduct).toHaveBeenCalledWith(42);

    // Clicking embedded DataGapBanner opens DataGapDrawer with full DataGapTable
    fireEvent.click(screen.getByTestId('rd-datagap-banner'));
    const drawer = await screen.findByTestId('rd-datagap-drawer');
    expect(within(drawer).getByText('ERP / 财务核算系统')).toBeTruthy();
    expect(within(drawer).getByText('rd_post_launch_reviews.actual_net_revenue_k')).toBeTruthy();
    expect(within(drawer).getByText('财务经营分析')).toBeTruthy();
    expect(within(drawer).getByText('方案设计中')).toBeTruthy();

    // Idempotent CSS injection check
    const styleEl = document.getElementById('swb-rd-product-cockpit-styles');
    expect(styleEl).toBeTruthy();
    expect(styleEl?.textContent).not.toContain('--cs-');
    expect(styleEl?.textContent).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });

  it('renders explicit 未接入 / 待核实 StatusPill badges when financial actuals are null (NEVER 0)', () => {
    const nullFinancialsSummary: BizOverviewSummaryResponse = {
      financialsRestricted: false,
      dataMode: 'actual',
      productPortfolio: {
        governedProductsTotal: 2,
        formalCount: 1,
        candidateCount: 1,
        authoritativeLinesCount: 1,
        authoritativeModelsCount: 2,
      },
      deliveryHealth: {
        activeProjectsTotal: 3,
        explicitlyLinkedProjects: 2,
        unlinkedProjects: 1,
      },
      qualityHealth: {
        openIpdIssues: 0,
        rmaFeedbacksCount: 0,
      },
      portfolioNetRevenueK: null,
      directProductRevenueK: null,
      proLeadAssistRevenueK: null,
      avgActualGrossMarginPct: null,
      plr90dSummary: {
        totalActualReviews: 0,
        verifiedCount: 0,
        partialCount: 0,
        unconnectedCount: 0,
      },
      lineFinancials: [],
    };

    render(
      <BizOverviewView
        canViewBusinessFinancials={true}
        initialSummary={nullFinancialsSummary}
        initialGaps={SAMPLE_GAPS}
        initialProducts={SAMPLE_PRODUCTS}
      />,
    );

    const revCard = screen.getByTestId('kpi-portfolio-revenue');
    expect(within(revCard).getAllByText('未接入').length).toBe(2);
    expect(revCard.textContent).not.toContain('¥0');
    expect(revCard.textContent).not.toContain('0.0%');

    const plrCard = screen.getByTestId('kpi-plr-90d');
    expect(within(plrCard).getByText('未接入')).toBeTruthy();

    const attrBar = screen.getByTestId('rd-cockpit-lead-attribution');
    expect(within(attrBar).getByText('待核实')).toBeTruthy();
    expect(attrBar.textContent).not.toContain('¥0');
  });

  it('renders engineer-safe non-financial view with exact scope banner, ZERO 403 crash, and ZERO financial leaks in DOM', async () => {
    const calledUrls: string[] = [];
    const requestMock = vi.fn(async (cfg: { url?: string }) => {
      calledUrls.push(String(cfg.url ?? ''));
      if (cfg.url === 'rdWorkbench:bizOverviewSummary') {
        // Even if payload accidentally carried financial keys, UI must strip them when !canViewBusinessFinancials
        return { data: { data: { ...EXEC_CONNECTED_SUMMARY, financialsRestricted: true } } };
      }
      if (cfg.url === 'rdWorkbench:dataGapRegistryList') {
        return {
          data: {
            data: {
              items: SAMPLE_GAPS,
              total: SAMPLE_GAPS.length,
              summary: { connected: 1, pending_verify: 1, not_connected: 2 },
              financialsRestricted: true,
            },
          },
        };
      }
      if (cfg.url === 'rdWorkbench:productCatalogList') {
        return {
          data: {
            data: {
              items: SAMPLE_PRODUCTS,
              total: SAMPLE_PRODUCTS.length,
              productLines: [],
              ontologyAvailable: true,
              planningAvailable: true,
              unlinkedProjects: [],
              financialsRestricted: true,
            },
          },
        };
      }
      throw new Error(`Forbidden financial endpoint called: ${cfg.url}`);
    });

    setProductCockpitApiClient({ request: requestMock } as any);

    const { container } = render(<BizOverviewView canViewBusinessFinancials={false} />);

    await waitFor(() => {
      expect(screen.getByTestId('kpi-eng-products')).toBeTruthy();
    });

    // Exact required Chinese scope banner
    expect(screen.getByTestId('rd-cockpit-engineer-scope-banner').textContent).toContain(
      '当前为研发/工程视角，受限经营与财务指标已按权限隔离，仅展示产品交付与质量态',
    );

    // Non-financial KPIs present
    expect(within(screen.getByTestId('kpi-eng-products')).getByText('6')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-eng-delivery')).getByText('8')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-eng-readiness')).getByText('75%')).toBeTruthy();
    expect(within(screen.getByTestId('kpi-eng-quality')).getByText('3')).toBeTruthy();

    // Open DataGapDrawer to verify even the drawer leaks ZERO financial metrics
    fireEvent.click(screen.getByTestId('rd-datagap-banner'));
    const drawer = await screen.findByTestId('rd-datagap-drawer');
    expect(within(drawer).getByText('产品-研发项目显式绑定覆盖率')).toBeTruthy();
    expect(within(drawer).getByText('售后 RMA 质量反馈闭环')).toBeTruthy();

    // STRICT ZERO-FINANCIAL-LEAK ASSERTIONS across entire DOM
    const fullText = container.textContent ?? '';
    expect(fullText).not.toContain('8,842');
    expect(fullText).not.toContain('54.2%');
    expect(fullText).not.toContain('195.2');
    expect(fullText).not.toContain('净营收');
    expect(fullText).not.toContain('毛利率');
    expect(fullText).not.toContain('ARR');
    expect(fullText).not.toContain('NPV');
    expect(fullText).not.toContain('导流归因');
    expect(fullText).not.toContain('投资矩阵');
    expect(fullText).not.toContain('研发投入');

    // Verify ZERO financial-only endpoints were fired
    for (const url of calledUrls) {
      expect(url).not.toContain('leadAttributions');
      expect(url).not.toContain('commercialSimulations');
      expect(url).not.toContain('plrGapActions');
      expect(url).not.toContain('growthSummary');
    }
  });

  it('supports standalone reusable DataGapBanner, DataGapTable filtering, and DataGapDrawer states', () => {
    const onOpen = vi.fn();
    render(
      <div>
        <DataGapBanner items={SAMPLE_GAPS} canViewBusinessFinancials={true} onOpenDetail={onOpen} />
        <DataGapTable items={SAMPLE_GAPS} canViewBusinessFinancials={true} />
        <DataGapDrawer open={false} onOpenChange={() => {}} items={SAMPLE_GAPS} />
      </div>,
    );

    const banner = screen.getByTestId('rd-datagap-banner');
    expect(banner.textContent).toContain('未接入 2');
    expect(banner.textContent).toContain('待核实 1');
    expect(banner.textContent).toContain('已接入 1');
    fireEvent.click(banner);
    expect(onOpen).toHaveBeenCalledTimes(1);

    // Search filter narrows DataGapTable cleanly
    const searchInput = screen.getByLabelText('搜索指标、来源系统或字段');
    fireEvent.change(searchInput, { target: { value: 'RMA' } });
    const tableWrap = screen.getByTestId('rd-datagap-table');
    expect(within(tableWrap).getByText('售后 RMA 质量反馈闭环')).toBeTruthy();
    expect(within(tableWrap).queryByText('单品净营收（SKU 级）')).toBeNull();
    expect(within(tableWrap).getByText('共 1 / 4 项指标')).toBeTruthy();

    // Search with zero matches renders clean empty state
    fireEvent.change(searchInput, { target: { value: 'NO_SUCH_METRIC_XYZ' } });
    expect(within(tableWrap).getByText('暂无匹配的数据接入项')).toBeTruthy();
  });

  it('immediately strips financial state and DOM when role switches from authorized to engineer', () => {
    const { container, rerender } = render(
      <BizOverviewView
        canViewBusinessFinancials={true}
        initialSummary={EXEC_CONNECTED_SUMMARY}
        initialGaps={SAMPLE_GAPS}
        initialProducts={SAMPLE_PRODUCTS}
      />,
    );

    expect(container.textContent).toContain('¥8,842.5 千元');
    expect(container.textContent).toContain('54.2%');

    rerender(
      <BizOverviewView
        canViewBusinessFinancials={false}
        initialSummary={EXEC_CONNECTED_SUMMARY}
        initialGaps={SAMPLE_GAPS}
        initialProducts={SAMPLE_PRODUCTS}
      />,
    );

    expect(screen.getByTestId('rd-cockpit-engineer-scope-banner')).toBeTruthy();
    const textAfter = container.textContent ?? '';
    expect(textAfter).not.toContain('8,842');
    expect(textAfter).not.toContain('54.2%');
    expect(textAfter).not.toContain('195.2');
    expect(textAfter).not.toContain('净营收');
    expect(textAfter).not.toContain('毛利率');
  });

  it('recovers from API failure via retry button and supports fallback fetch transport', async () => {
    let attempt = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('rdWorkbench:bizOverviewSummary')) {
        attempt += 1;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({ error: { code: 'TEMP_UNAVAILABLE', message: '服务暂不可用' } }),
            { status: 503, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ data: EXEC_CONNECTED_SUMMARY }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('rdWorkbench:dataGapRegistryList')) {
        return new Response(
          JSON.stringify({
            data: {
              items: SAMPLE_GAPS,
              total: SAMPLE_GAPS.length,
              summary: { connected: 1, pending_verify: 1, not_connected: 2 },
              financialsRestricted: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            items: SAMPLE_PRODUCTS,
            total: SAMPLE_PRODUCTS.length,
            productLines: [],
            ontologyAvailable: true,
            planningAvailable: true,
            unlinkedProjects: [],
            financialsRestricted: false,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<BizOverviewView canViewBusinessFinancials={true} />);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(screen.getByText('服务暂不可用')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => {
      expect(screen.getByTestId('kpi-portfolio-revenue')).toBeTruthy();
    });
    expect(within(screen.getByTestId('kpi-portfolio-revenue')).getByText('¥8,842.5 千元')).toBeTruthy();
  });

  it('renders four ordered layers, filters the inline registry and keeps actual zero distinct from missing', () => {
    const { container } = render(
      <BizOverviewView canViewBusinessFinancials initialGaps={SAMPLE_GAPS} initialProducts={[]}
        initialSummary={{ ...EXEC_CONNECTED_SUMMARY, portfolioNetRevenueK: 0, avgActualGrossMarginPct: 0 }} />,
    );
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      '经营战略总览', '5 线产线经营透视', '研发交付与上市健康', '数据缺口与实数接入全景',
    ]);
    expect(container.querySelectorAll('.ck-g article')).toHaveLength(4);
    expect(container.querySelectorAll('.ck-lines article')).toHaveLength(5);
    expect(Array.from(container.querySelectorAll('.ck-lines h3'), (e) => e.textContent)).toEqual([
      'L1/EL 电声', 'L2/IM 声像', 'L3/NO 噪声', 'L4/DA 数采', 'L5/SE 传感',
    ]);
    expect(screen.getByTestId('kpi-portfolio-revenue').textContent).toContain('¥0 千元');
    expect(screen.getByTestId('ck-line-L1').textContent).toContain('6,200');
    expect(screen.getByTestId('ck-line-L2').textContent).toContain('未接入');
    expect(screen.getByRole('region', { name: '研发交付与上市健康' }).textContent).toContain('逾期里程碑2');
    expect(screen.getByRole('region', { name: '研发交付与上市健康' }).textContent).toContain('开发5');
    const table = within(screen.getByTestId('rd-datagap-table'));
    fireEvent.change(table.getByLabelText('搜索指标、来源系统或字段'), { target: { value: '方案设计中' } });
    expect(table.getByText('共 1 / 4 项指标')).toBeTruthy();
    expect(table.getByText('财务经营分析')).toBeTruthy();
    expect(table.queryByText('营销与销售运营')).toBeNull();
  });

  it.each(['summary', 'registry', 'catalog'])('honors %s restriction even with a stale authorized viewer and payload', async (source) => {
    render(<BizOverviewView canViewBusinessFinancials
      initialSummary={{ ...EXEC_CONNECTED_SUMMARY, financialsRestricted: source === 'summary' }}
      initialProducts={{ items: SAMPLE_PRODUCTS, total: 2, productLines: [], ontologyAvailable: true,
        planningAvailable: true, unlinkedProjects: [], financialsRestricted: source === 'catalog' }}
      initialGaps={{ items: SAMPLE_GAPS, total: 4, summary: { connected: 1, not_connected: 2, pending_verify: 1 },
        financialsRestricted: source === 'registry' }} />);
    expect(screen.getByTestId('kpi-eng-quality')).toBeTruthy();
    expect(screen.getByTestId('ck-line-L1').textContent).toContain('在研项目');
    fireEvent.click(screen.getByTestId('rd-cockpit-open-gaps-btn'));
    await screen.findByTestId('rd-datagap-drawer');
    expect(document.body.textContent).not.toMatch(/营收|毛利|导流|费用|6,200|8,842|195\.2|54\.2|base_sync_records/);
  });

  it('formats epoch-millisecond date cells in 产品线级实绩 as CST YYYY-MM-DD and counts only the five mapped lines', () => {
    const ontologyHeavySummary: BizOverviewSummaryResponse = {
      ...EXEC_CONNECTED_SUMMARY,
      productPortfolio: {
        governedProductsTotal: 592,
        formalCount: 475,
        candidateCount: 117,
        governedCardsCount: 0,
        authoritativeLinesCount: 8,
        authoritativeModelsCount: 592,
      },
      lineFinancials: [
        {
          tableId: 'tbl_sync',
          recordId: 'rec_sync_1',
          lineName: '电声产品线', lineCode: 'L1',
          fiscalYear: '2025',
          metrics: {
            费用期间起始日: 1738252800000,
            费用期间截止日: 1740758400000,
            净营收千元: 6200,
          },
        },
      ],
    };

    const { container } = render(
      <BizOverviewView
        canViewBusinessFinancials={true}
        initialSummary={ontologyHeavySummary}
        initialGaps={SAMPLE_GAPS}
        initialProducts={SAMPLE_PRODUCTS}
      />,
    );

    const kpiProd = screen.getByTestId('kpi-product-portfolio');
    expect(within(kpiProd).getByText('6')).toBeTruthy();
    expect(within(kpiProd).getByText('正式 4')).toBeTruthy();
    expect(within(kpiProd).getByText('候选 2')).toBeTruthy();
    expect(kpiProd.textContent).toContain('五线外 586 款');

    // Epoch-ms timestamps formatted in UTC+8 (CST) YYYY-MM-DD, never raw comma-grouped ms
    expect(screen.getByText('2025-01-31')).toBeTruthy();
    expect(screen.getByText('2025-03-01')).toBeTruthy();
    expect(screen.getByText('6,200')).toBeTruthy();
    expect(container.textContent).not.toContain('1,738,252,800,000');
  });
});
