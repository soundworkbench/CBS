// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import {
  PlanBusinessCaseView,
  PlanPortfolioView,
  PlanRoadmapView,
  PRODUCT_DETAIL_TAB_GROUPS,
  PRODUCT_DETAIL_TABS,
  ProductDetailPage,
  ProductsDirectoryView,
  setProductHubApiClient,
  type ProductCatalogListResponse,
  type ProductDetailResponse,
} from '../src/client/product-hub/productHubBundle';

const mockHost = vi.hoisted(() => ({
  client: null as null | { request: ReturnType<typeof vi.fn> },
}));

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => mockHost.client,
}));

function renderWithRole(role: string, ui: React.ReactElement) {
  const computed = computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true });
  return render(
    <AccessControlProvider
      initialProfile={{
        userId: '42',
        roles: [role],
        ...computed,
      }}
    >
      {ui}
    </AccessControlProvider>,
  );
}

const SAMPLE_CATALOG: ProductCatalogListResponse = {
  items: [
    {
      id: 10,
      product_code: 'PRD-FORMAL-01',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'on_sale',
      planning_line_code: 'LINE-ACOUSTIC',
      planning_product_id: 'PLAN-100',
      ontology_entity_id: 'ont_pm_100',
      primary_sap_code: '10010010',
      display_name: '工业声学监测仪 Pro',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: 'healthy',
      owner_role: '产品经理',
      lock_version: 2,
      identity_source: 'merged',
      parent_line_name: '工业声学监测线',
      linked_project_count: 1,
      version_count: 2,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 11,
      product_code: 'PRD-CAND-02',
      lifecycle_kind: 'candidate',
      lifecycle_stage: 'planning',
      planning_line_code: 'LINE-ACOUSTIC',
      planning_product_id: null,
      ontology_entity_id: null,
      primary_sap_code: null,
      display_name: '便携声学巡检仪二代',
      eol_date: null,
      eol_replacement_product_id: null,
      quality_health_override: null,
      owner_role: '产品经理',
      lock_version: 1,
      identity_source: 'rd_products',
      parent_line_name: '工业声学监测线',
      linked_project_count: 0,
      version_count: 0,
      created_at: '2026-03-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 12,
      product_code: 'PRD-EOL-03',
      lifecycle_kind: 'formal',
      lifecycle_stage: 'retired',
      planning_line_code: 'LINE-LEGACY',
      planning_product_id: 'PLAN-003',
      ontology_entity_id: 'ont_pm_003',
      primary_sap_code: '10010003',
      display_name: '经典一代传感器',
      eol_date: '2026-12-31',
      eol_replacement_product_id: 10,
      quality_health_override: 'warning',
      owner_role: '产品经理',
      lock_version: 3,
      identity_source: 'merged',
      parent_line_name: '传统传感产线',
      linked_project_count: 0,
      version_count: 1,
      created_at: '2024-01-01T00:00:00.000Z',
      updated_at: '2026-05-01T00:00:00.000Z',
    },
  ],
  total: 3,
  productLines: [
    {
      lineCode: 'LINE-ACOUSTIC',
      displayName: '工业声学监测线',
      source: 'merged',
      ontologyEntityId: 'ont_pl_1',
      status: 'active',
    },
    {
      lineCode: 'LINE-LEGACY',
      displayName: '传统传感产线',
      source: 'ontology',
      ontologyEntityId: 'ont_pl_2',
      status: 'active',
    },
  ],
  ontologyAvailable: true,
  planningAvailable: true,
  unlinkedProjects: [
    {
      work_item_id: 'PROJ-UNLINKED-99',
      name: '通用声学算法平台升级',
      stage: '计划阶段',
      status: '进行中',
      unlinked: true,
    },
  ],
  financialsRestricted: true,
};

const SAMPLE_VERSIONS = [
  {
    id: 201,
    product_id: 10,
    version_code: 'V1.0',
    version_track: 'on_sale' as const,
    status: 'released' as const,
    bom_key: 'BOM-10010010-V1',
    bom_plant: '1000',
    frozen_baseline_no: 'BL-2026-V1',
    launch_date: '2026-02-15',
    target_ga_date: '2026-02-15',
    lock_version: 1,
    created_at: '2026-01-10T00:00:00.000Z',
    updated_at: '2026-02-15T00:00:00.000Z',
  },
  {
    id: 202,
    product_id: 10,
    version_code: 'V2.0',
    version_track: 'in_dev' as const,
    status: 'active' as const,
    bom_key: 'BOM-10010010-V2',
    bom_plant: '1000',
    frozen_baseline_no: null,
    launch_date: null,
    target_ga_date: '2026-10-30',
    lock_version: 1,
    created_at: '2026-04-01T00:00:00.000Z',
    updated_at: '2026-06-01T00:00:00.000Z',
  },
];

const SAMPLE_DETAIL: ProductDetailResponse = {
  product: SAMPLE_CATALOG.items[0]!,
  versions: SAMPLE_VERSIONS,
  projectLinks: [
    {
      id: 301,
      product_id: 10,
      project_work_item_id: 'PROJ-2026-01',
      target_version_id: 202,
      link_role: 'version_iteration',
      is_primary: true,
      linked_by_user_id: '42',
      linked_by_role: 'rd_pmo',
      note: 'V2.0 硬件与固件迭代研发',
      lock_version: 1,
      created_at: '2026-04-02T00:00:00.000Z',
      updated_at: '2026-04-02T00:00:00.000Z',
    },
  ],
  linkedProjects: [
    {
      work_item_id: 'PROJ-2026-01',
      name: '监测仪 Pro V2.0 研发项目',
      stage: '开发阶段',
      status: '进行中',
      unlinked: false,
    },
  ],
  financialsRestricted: true,
};

function createMockRequest(overrides?: Record<string, (req: any) => any>) {
  return vi.fn(async (req: { url: string; method?: string; params?: any; data?: any }) => {
    const action = req.url.replace(/^plmWorkbench:/, '');
    if (overrides?.[action]) {
      return { data: overrides[action](req) };
    }
    switch (action) {
      case 'productCatalogList':
        return { data: SAMPLE_CATALOG };
      case 'productVersionsList':
        return { data: { items: SAMPLE_VERSIONS, total: SAMPLE_VERSIONS.length } };
      case 'productDetailGet':
        return { data: SAMPLE_DETAIL };
      case 'productCreate':
        return {
          data: {
            ...SAMPLE_CATALOG.items[1],
            id: 99,
            product_code: req.data.product_code,
            display_name: req.data.display_name,
          },
        };
      case 'productPromoteFormal':
        return {
          data: {
            ...SAMPLE_CATALOG.items[1],
            lifecycle_kind: 'formal',
            planning_product_id: req.data.planning_product_id ?? null,
            ontology_entity_id: req.data.ontology_entity_id ?? null,
            lock_version: 2,
          },
        };
      case 'productVersionUpsert':
        return {
          data: {
            id: 203,
            product_id: req.data.product_id,
            version_code: req.data.version_code,
            version_track: req.data.version_track ?? 'in_dev',
            status: req.data.status ?? 'draft',
            bom_key: req.data.bom_key ?? null,
            bom_plant: req.data.bom_plant ?? null,
            frozen_baseline_no: req.data.frozen_baseline_no ?? null,
            launch_date: req.data.launch_date ?? null,
            target_ga_date: req.data.target_ga_date ?? null,
            lock_version: 1,
            created_at: '2026-06-10T00:00:00.000Z',
            updated_at: '2026-06-10T00:00:00.000Z',
          },
        };
      case 'productProjectLinkCreate':
        return {
          data: {
            id: 302,
            product_id: req.data.product_id,
            project_work_item_id: req.data.project_work_item_id,
            target_version_id: req.data.target_version_id ?? null,
            link_role: req.data.link_role ?? 'primary_delivery',
            is_primary: Boolean(req.data.is_primary),
            linked_by_user_id: '42',
            linked_by_role: 'rd_pmo',
            note: req.data.note ?? '',
            lock_version: 1,
            created_at: '2026-06-10T00:00:00.000Z',
            updated_at: '2026-06-10T00:00:00.000Z',
          },
        };
      case 'productProjectLinkDelete':
        return { data: { deleted: true, id: req.data.id } };
      case 'dataGapRegistryList':
        return {
          data: {
            items: [
              {
                id: 1,
                metric_key: 'sku_net_revenue',
                metric_label: '单品净营收（SKU 级）',
                domain: 'commercial',
                is_financial: true,
                sourceSystem: 'ERP',
                sourceField: 'actual_net_revenue_k',
                definition: '净营收',
                ownerRole: '财务经营分析',
                status: 'not_connected',
                gapDescription: '待对接财务实绩',
                integrationPlanStatus: 'in_design',
                probeTable: 'rd_post_launch_reviews',
                probedRowCount: null,
                lock_version: 1,
                updated_at: null,
              },
              {
                id: 2,
                metric_key: 'product_project_explicit_links',
                metric_label: '产品-研发项目显式绑定覆盖率',
                domain: 'planning',
                is_financial: false,
                sourceSystem: '研发工作台',
                sourceField: 'rd_product_project_links',
                definition: '显式绑定占比',
                ownerRole: 'PMO',
                status: 'connected',
                gapDescription: '已接入',
                integrationPlanStatus: 'ready',
                probeTable: 'rd_product_project_links',
                probedRowCount: 5,
                lock_version: 1,
                updated_at: null,
              },
            ],
            total: 2,
            summary: { connected: 1, pending_verify: 0, not_connected: 1 },
            financialsRestricted: false,
          },
        };
      case 'ipdRequirementsList':
        return {
          data: {
            items: [
              {
                id: 501,
                reqCode: 'REQ-501',
                title: '支持高低温防爆外壳 IP67 密封',
                projectId: 'PROJ-2026-01',
                projectName: '监测仪 Pro V2.0 研发项目',
                priority: 'P0',
                status: 'in_progress',
                ownerName: '结构工程师',
              },
            ],
            total: 1,
          },
        };
      case 'plmBom':
        return {
          data: {
            bom: {
              id: '10010010',
              productName: '工业声学监测仪 Pro',
              baseRev: 'A.1',
              draftRev: 'A.2',
              feishuProjId: 'PROJ-2026-01',
              sapStatus: 'synced',
              bomKey: 'BOM-10010010-V1',
              material: '10010010',
              plant: '1000',
              rows: [],
              updatedAt: '2026-06-01T00:00:00.000Z',
            },
            rows: [
              {
                lvl: 1,
                sap: '20010088',
                qty: 1,
                unit: 'PCS',
                diff: 'same',
                part: { name: '防爆隔爆声学传感模组' },
                hasChildren: false,
                parentSap: '10010010',
              },
            ],
            diffSummary: {
              productId: '10010010',
              productName: '工业声学监测仪 Pro',
              baseRev: 'A.1',
              draftRev: 'A.2',
              feishuProjId: 'PROJ-2026-01',
              sapStatus: 'synced',
              counts: { total: 1, same: 1, added: 0, modified: 0, removed: 0 },
              rows: [],
            },
          },
        };
      case 'plmBomLinkedDocs':
        return {
          data: {
            requestedCount: 2,
            items: [],
            bySapCode: {
              '20010088': {
                sapCode: '20010088',
                files: [
                  {
                    fileId: 'F-01',
                    sapCode: '20010088',
                    fileName: 'EX-SENSOR-DRAWING.pdf',
                    fileCategory: 'pdf_2d',
                    version: 'B.1',
                    lifecycle: '已发布',
                    drawingPackageId: 'PKG-01',
                    drawingNo: 'DWG-20010088',
                    signoffLocked: true,
                  },
                ],
                drawingPackages: [
                  {
                    packageCode: 'PKG-01',
                    packageName: '防爆传感模组结构包',
                    productCode: '20010088',
                    version: 'V1.0',
                    stageStamp: 'mp',
                    status: 'released',
                    signoffRound: 1,
                    signBeforeDownload: true,
                  },
                ],
                exGuardLocks: [
                  {
                    id: 88,
                    partSapCode: '20010088',
                    parentSapCode: '10010010',
                    guardType: 'ex_proof',
                    status: 'active',
                    certNo: 'CNEX-2026-8801',
                    reason: '防爆关键件禁止替代',
                  },
                ],
                hasActiveExLock: true,
                signoffSummary: {
                  totalPackages: 1,
                  releasedCount: 1,
                  inSignoffCount: 0,
                  draftCount: 0,
                },
              },
            },
          },
        };
      case 'plmEcrs':
        return {
          data: {
            items: [
              {
                id: 1,
                ecrNo: 'ECR-2026-010',
                title: 'PRD-FORMAL-01 壳体工艺优化',
                reasonType: '工艺优化',
                targetMaterials: ['10010010'],
                affectedProducts: [],
                safetyImpactFlag: true,
                moldCostEst: 0,
                obsoleteStockEst: 0,
                cycleDaysEst: 14,
                status: 'evaluating',
                convertedEcnNo: null,
                applicant: '结构工程师',
                applicantUserId: '42',
                evaluator: null,
                evaluatorUserId: null,
                evalNote: null,
                createdAt: '2026-05-01T00:00:00.000Z',
                updatedAt: '2026-05-10T00:00:00.000Z',
              },
            ],
            total: 1,
          },
        };
      case 'plmEcns':
        return {
          data: {
            items: [
              {
                id: 'ECN-2026-021',
                title: '10010010 固件基线切换',
                status: '评审中',
                tool: 'PLM',
                owner: '研发工程师',
                date: '2026-05-15',
                switchMode: '自然切换',
                feishuProjId: 'PROJ-2026-01',
                feishuLink: '',
                sapSync: 'pending',
                impact: ['10010010'],
                changes: [{ op: '升版', sap: '10010010', desc: '升版至 V1.2' }],
                steps: [],
                updatedAt: '2026-05-15T00:00:00.000Z',
              },
            ],
            total: 1,
          },
        };
      case 'plmQualityIssues':
        return {
          data: {
            total: 1,
            openCount: 1,
            criticalOpenCount: 0,
            items: [
              {
                id: 701,
                issueNo: 'Q-2026-001',
                title: '低温冷启动偶发噪声偏高',
                projectWorkItemId: 'PROJ-2026-01',
                material: '10010010',
                stage: 'DVT',
                severity: 'S1严重',
                status: 'analyzing',
                rootCause: '温漂',
                capaAction: '校准补偿',
                linkedEcrNo: null,
                linkedEcnNo: null,
                resolvedRev: null,
                ownerName: '质量工程师',
                reportedByUserId: '42',
                closedAt: null,
                createdAt: '2026-05-01T00:00:00.000Z',
                updatedAt: '2026-05-05T00:00:00.000Z',
              },
            ],
          },
        };
      case 'plmCerts':
        return {
          data: {
            total: 1,
            validCount: 1,
            expiringSoonCount: 0,
            expiredCount: 0,
            items: [
              {
                id: 801,
                certNo: 'CNEX-2026-8801',
                certType: '防爆Ex',
                material: '10010010',
                productName: '工业声学监测仪 Pro',
                authority: '国家防爆检验中心',
                issuedAt: '2025-06-01',
                expiresAt: '2030-06-01',
                safetyCritical: true,
                status: 'valid',
                daysRemaining: 1400,
                fileId: null,
                note: '',
              },
            ],
          },
        };
      case 'ipdIssuesList':
        return {
          data: {
            items: [
              {
                id: 901,
                issueCode: 'ISS-901',
                title: '外壳按键回弹手感偏差',
                severity: 'S2',
                status: 'open',
              },
            ],
            total: 1,
          },
        };
      case 'growthSummary':
        return {
          data: {
            financialsRestricted: req.params?.includeFinancials !== 'true',
            launchReadiness: {
              total: 2,
              active: 1,
              ready_for_ga: 1,
              launched: 1,
              avg_readiness_score: 85,
              total_blocking_items: 0,
            },
            valuePropositions: {
              total: 4,
              verified: 3,
              appeals_count: 1,
              ffab_count: 2,
              battlecard_count: 1,
            },
            ...(req.params?.includeFinancials === 'true'
              ? {
                  commercialPerformance: {
                    dataMode: 'actual',
                    portfolioNetRevenueK: null,
                    directProductRevenueK: null,
                    proLeadAssistRevenueK: null,
                    totalActualArrK: null,
                    actualReviewsCount: 0,
                  },
                }
              : {}),
          },
        };
      case 'roadmapDepsList':
        return {
          data: {
            items: [
              {
                id: 401,
                upstream_project_id: 101,
                upstream_milestone: 'TR4 硬件冻结',
                downstream_project_id: 202,
                downstream_milestone: 'TR3 整机方案评审',
                dependency_type: 'cbb_ready',
                lag_days: 0,
                risk_level: 'high',
                status: 'active',
                notes: '共用声学阵列模块',
                lock_version: 1,
                created_by_name: 'PMO',
                created_at: '2026-05-01T00:00:00.000Z',
                updated_at: '2026-05-01T00:00:00.000Z',
              },
            ],
            alerts: [],
            summary: { total: 1, activeCount: 1, redlineCount: 0, maxPropagatedDelayDays: 0 },
          },
        };
      case 'bizOverviewSummary':
        return {
          data: {
            financialsRestricted: false,
            productPortfolio: {
              governedProductsTotal: 3,
              formalCount: 2,
              candidateCount: 1,
              authoritativeLinesCount: 2,
              authoritativeModelsCount: 3,
            },
            deliveryHealth: {
              activeProjectsTotal: 2,
              explicitlyLinkedProjects: 1,
              unlinkedProjects: 1,
            },
            qualityHealth: { openIpdIssues: 1, rmaFeedbacksCount: 0 },
            dataMode: 'actual',
            portfolioNetRevenueK: null,
            directProductRevenueK: null,
            proLeadAssistRevenueK: null,
            avgActualGrossMarginPct: null,
            plr90dSummary: {
              totalActualReviews: 1,
              verifiedCount: 0,
              partialCount: 0,
              unconnectedCount: 1,
            },
            lineFinancials: [],
          },
        };
      case 'businessCasesList':
        return {
          data: {
            items: [
              {
                id: 601,
                project_id: 101,
                product_id: 10,
                product_version_id: 202,
                project_code: 'PROJ-2026-01',
                product_line: 'LINE-ACOUSTIC',
                title: '工业声学监测仪 Pro V2.0 商业论证',
                scenario: 'base',
                discount_rate_pct: 10,
                rd_capex_k: 500,
                rd_opex_k: 300,
                yearly_plan_json: [],
                npv_k: 1250,
                irr_pct: 38.5,
                payback_months: 16,
                gross_margin_pct: 52.4,
                status: 'baseline_frozen',
                lock_version: 1,
                created_by_name: '规划经理',
                created_at: '2026-03-01T00:00:00.000Z',
                updated_at: '2026-03-01T00:00:00.000Z',
              },
            ],
            total: 1,
          },
        };
      case 'businessCaseCompare':
        return {
          data: {
            project_code: 'PROJ-2026-01',
            base: null,
            bull: null,
            bear: null,
            deltas: { bullVsBase: null, bearVsBase: null },
          },
        };
      case 'plrList':
        return {
          data: {
            items: [
              {
                id: 701,
                record_mode: 'actual',
                project_id: 101,
                product_id: 10,
                product_version_id: 201,
                business_case_id: 601,
                review_window: 'day_90',
                planned_revenue_k: 1200,
                actual_revenue_k: 0,
                planned_margin_pct: 50,
                actual_margin_pct: 0,
                variance_pct: 0,
                actual_net_revenue_k: null,
                actual_gross_margin_pct: null,
                actual_units: null,
                data_completeness_status: 'unconnected',
                verdict: 'on_track',
                lessons_learned_md: '',
                action_items_json: [],
                lock_version: 1,
                created_by_name: '规划经理',
                created_at: '2026-05-01T00:00:00.000Z',
                updated_at: '2026-05-01T00:00:00.000Z',
              },
            ],
            total: 1,
          },
        };
      default:
        return { data: {} };
    }
  });
}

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
  setProductHubApiClient(null);
  mockHost.client = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Track 2C Product Hub: ProductsDirectoryView', () => {
  it('renders tree, list, and lifecycle views, distinguishes formal/candidate, unlinked projects, and injects CSS idempotently', async () => {
    const request = createMockRequest();
    mockHost.client = { request };
    const onOpenProduct = vi.fn();

    renderWithRole(
      'rd_pmo',
      <ProductsDirectoryView apiClient={mockHost.client as any} onOpenProduct={onOpenProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByText('工业声学监测仪 Pro')).toBeTruthy();
    });

    // CSS & kit records.css injected idempotently via useLayoutEffect
    expect(document.getElementById('swb-rd-product-hub-styles')).toBeTruthy();
    expect(document.getElementById('swb-rd-kit-records-styles')).toBeTruthy();

    // Tree view shows formal vs candidate, version counts, unlinked badge, and unlinked projects callout
    expect(screen.getByText('便携声学巡检仪二代')).toBeTruthy();
    expect(screen.getAllByText('未绑定项目').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/在售 1/)).toBeTruthy();
    expect(screen.getByText(/在研 1/)).toBeTruthy();
    expect(screen.getByText(/通用声学算法平台升级/)).toBeTruthy();

    // Clicking product row opens preview drawer; clicking detail button opens fullscreen detail
    fireEvent.click(screen.getByText('工业声学监测仪 Pro'));
    expect(document.querySelector('[data-product-preview-drawer="true"]')).toBeTruthy();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-open-product="10"]')!);
    expect(onOpenProduct).toHaveBeenCalledWith('10');

    // Switch to List view (Radix Tabs activates on mouseDown button 0)
    const listTab = screen.getByRole('tab', { name: '列表' });
    fireEvent.mouseDown(listTab, { button: 0 });
    fireEvent.click(listTab);
    await waitFor(() => {
      expect(document.querySelector('[data-products-view="list"]')).toBeTruthy();
    });
    const hierarchyTree = document.querySelector('[data-slot="collection-grid-tree"]');
    expect(hierarchyTree).toBeTruthy();
    expect(hierarchyTree!.getAttribute('data-density')).toBe('compact');
    expect(hierarchyTree!.getAttribute('data-sticky-first-column')).toBe('true');
    const treeGrid = hierarchyTree!.querySelector('[role="grid"], [role="treegrid"]');
    expect(treeGrid).toBeTruthy();
    const headers = Array.from(hierarchyTree!.querySelectorAll('[role="columnheader"]')).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(['产品目录', '分类层级', '状态与成熟度', '版本与项目', '质量与操作']);
    expect(hierarchyTree!.querySelector('[data-slot="grid-tree-cell"]')).toBeTruthy();

    // Switch to flat mode via CollectionView grid tree built-in toggle
    fireEvent.click(screen.getByRole('button', { name: '平铺' }));
    expect(hierarchyTree!.getAttribute('data-view-mode')).toBe('flat');
    fireEvent.click(screen.getByRole('button', { name: '层级' }));
    expect(hierarchyTree!.getAttribute('data-view-mode')).toBe('tree');

    // Switch to Lifecycle view (includes retired/EOL product)
    const lifecycleTab = screen.getByRole('tab', { name: '生命周期' });
    fireEvent.mouseDown(lifecycleTab, { button: 0 });
    fireEvent.click(lifecycleTab);
    await waitFor(() => {
      expect(document.querySelector('[data-products-view="lifecycle"]')).toBeTruthy();
      expect(screen.getByText('经典一代传感器')).toBeTruthy();
      expect(screen.getByText(/退市 2026-12-31/)).toBeTruthy();
    });
  });

  it('enforces explicit authority anchor in candidate -> formal promotion modal and creates candidate products', async () => {
    const request = createMockRequest();
    mockHost.client = { request };

    renderWithRole(
      'rd_pmo',
      <ProductsDirectoryView apiClient={mockHost.client as any} onOpenProduct={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByText('便携声学巡检仪二代')).toBeTruthy();
    });

    // Open candidate -> formal promote modal
    const promoteBtn = document.querySelector<HTMLButtonElement>(
      '[data-promote-product="PRD-CAND-02"]',
    );
    expect(promoteBtn).toBeTruthy();
    fireEvent.click(promoteBtn!);

    // Attempt submit without planning_product_id or ontology_entity_id -> blocked client-side
    const submitPromote = document.querySelector<HTMLButtonElement>(
      '[data-submit-promote-formal="true"]',
    );
    fireEvent.click(submitPromote!);
    expect(
      screen.getByText(/必须显式填写 planning_product_id 或 ontology_entity_id/),
    ).toBeTruthy();
    expect(
      request.mock.calls.some(([c]) => c.url === 'plmWorkbench:productPromoteFormal'),
    ).toBe(false);

    // Fill explicit planning_product_id and submit
    fireEvent.change(screen.getByLabelText('规划产品 ID'), {
      target: { value: 'PLAN-NEW-02' },
    });
    fireEvent.click(submitPromote!);

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:productPromoteFormal',
          method: 'post',
          data: expect.objectContaining({
            id: 11,
            expected_lock_version: 1,
            planning_product_id: 'PLAN-NEW-02',
          }),
        }),
      );
    });

    // Open + 新建候选产品 modal and create candidate
    fireEvent.click(
      document.querySelector<HTMLButtonElement>('[data-create-candidate-product="true"]')!,
    );
    fireEvent.change(screen.getByLabelText('产品编码'), { target: { value: 'PRD-CAND-99' } });
    fireEvent.change(screen.getByLabelText('产品名称'), { target: { value: '新型检测终端' } });
    fireEvent.click(
      document.querySelector<HTMLButtonElement>('[data-submit-create-product="true"]')!,
    );

    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:productCreate',
          method: 'post',
          data: expect.objectContaining({
            product_code: 'PRD-CAND-99',
            display_name: '新型检测终端',
            lifecycle_kind: 'candidate',
          }),
        }),
      );
    });
  });
});

describe('Track 2C Product Hub: 9-Tab ProductDetailPage & Explicit N:M Governance', () => {
  it('renders all 9 tabs, enforces engineer financial lock with ZERO financial API calls, and supports explicit N:M bind/unbind, versions, BOM ex-lock, changes, quality, and growth deep-link', async () => {
    const request = createMockRequest();
    mockHost.client = { request };
    const onBack = vi.fn();
    const onOpenProject = vi.fn();
    const onNavigateGrowth = vi.fn();

    // Render as engineering role (`rd_pmo` has write access, canViewBusinessFinancials === false!)
    renderWithRole(
      'rd_pmo',
      <ProductDetailPage
        productId="10"
        apiClient={mockHost.client as any}
        onBack={onBack}
        onOpenProject={onOpenProject}
        onNavigateGrowth={onNavigateGrowth}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('工业声学监测仪 Pro')).toBeTruthy();
    });

    // Verify 9 raw tabs preserved for deep-link compatibility & 4 top-level tab groups (all <= 5 chars)
    expect(PRODUCT_DETAIL_TABS.map((t) => t.label)).toEqual([
      '概览',
      '商业论证',
      '需求',
      '项目',
      '版本',
      'BOM',
      '变更',
      '质量',
      '增长',
    ]);
    expect(PRODUCT_DETAIL_TAB_GROUPS).toHaveLength(4);
    for (const group of PRODUCT_DETAIL_TAB_GROUPS) {
      expect(group.label.length).toBeLessThanOrEqual(5);
    }
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '概览',
      '规划',
      '工程',
      '经营',
    ]);
    // Single-tab group (overview) renders no secondary subnav
    expect(document.querySelector('[data-product-subnav]')).toBeNull();

    // Overview omits financial data gap rows for engineers
    expect(screen.getByText('产品-研发项目显式绑定覆盖率')).toBeTruthy();
    expect(screen.queryByText('单品净营收（SKU 级）')).toBeNull();

    // 2. Planning group -> defaults to Business Case, strictly locked, ZERO financial API calls fired!
    const planningTab = screen.getByRole('tab', { name: '规划' });
    fireEvent.mouseDown(planningTab, { button: 0 });
    fireEvent.click(planningTab);
    expect(document.querySelector('[data-slot="record-detail-layout"]')).toBeTruthy();
    expect(document.querySelector('[data-product-subnav="planning"]')).toBeTruthy();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
    await waitFor(() => {
      expect(screen.getByText('仅经营/规划/管理角色可见')).toBeTruthy();
    });
    expect(
      request.mock.calls.some(
        ([c]) => c.url === 'plmWorkbench:businessCasesList' || c.url === 'plmWorkbench:plrList',
      ),
    ).toBe(false);

    // 3. Requirements sub-tab inside Planning
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="requirements"]')!);
    await waitFor(() => {
      expect(screen.getByText('支持高低温防爆外壳 IP67 密封')).toBeTruthy();
    });

    // 4. Projects sub-tab inside Planning -> explicit N:M jump, bind drawer & unbind
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="projects"]')!);
    await waitFor(() => {
      expect(screen.getByText('监测仪 Pro V2.0 研发项目')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('监测仪 Pro V2.0 研发项目'));
    expect(onOpenProject).toHaveBeenCalledWith('PROJ-2026-01');

    // Open bind drawer and bind unlinked project
    fireEvent.click(
      document.querySelector<HTMLButtonElement>('[data-open-bind-project-drawer="true"]')!,
    );
    fireEvent.change(screen.getByLabelText('显式输入项目编号'), {
      target: { value: 'PROJ-UNLINKED-99' },
    });
    fireEvent.click(
      document.querySelector<HTMLButtonElement>('[data-submit-project-link="true"]')!,
    );
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:productProjectLinkCreate',
          method: 'post',
          data: expect.objectContaining({
            product_id: 10,
            project_work_item_id: 'PROJ-UNLINKED-99',
          }),
        }),
      );
    });

    // Unbind existing link
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-unbind-link-id="301"]')!);
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:productProjectLinkDelete',
          method: 'post',
          data: { id: 301 },
        }),
      );
    });

    // 5. Engineering group -> defaults to Versions sub-tab -> add version modal
    const engineeringTab = screen.getByRole('tab', { name: '工程' });
    fireEvent.mouseDown(engineeringTab, { button: 0 });
    fireEvent.click(engineeringTab);
    expect(document.querySelector('[data-product-subnav="engineering"]')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/BOM-10010010-V1/)).toBeTruthy();
      expect(screen.getByText('BL-2026-V1')).toBeTruthy();
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-add-product-version="true"]')!);
    fireEvent.change(screen.getByLabelText('版本号'), { target: { value: 'V3.0' } });
    fireEvent.click(
      document.querySelector<HTMLButtonElement>('[data-submit-product-version="true"]')!,
    );
    await waitFor(() => {
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'plmWorkbench:productVersionUpsert',
          method: 'post',
          data: expect.objectContaining({ product_id: 10, version_code: 'V3.0' }),
        }),
      );
    });

    // 6. BOM sub-tab inside Engineering -> read-only BOM + linked docs + Ex-proof badge
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="bom"]')!);
    await waitFor(() => {
      expect(screen.getByText('防爆隔爆声学传感模组')).toBeTruthy();
      expect(screen.getByText('防爆禁替锁')).toBeTruthy();
      expect(screen.getByText('CNEX-2026-8801')).toBeTruthy();
      expect(screen.getByText(/1 份图档/)).toBeTruthy();
    });

    // 7. Changes sub-tab inside Engineering -> ECR & ECN
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="changes"]')!);
    await waitFor(() => {
      expect(screen.getByText('PRD-FORMAL-01 壳体工艺优化')).toBeTruthy();
      expect(screen.getByText('10010010 固件基线切换')).toBeTruthy();
    });

    // 8. Quality sub-tab inside Engineering -> quality issues, project defects, compliance certs, EOL
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="quality"]')!);
    await waitFor(() => {
      expect(screen.getByText('低温冷启动偶发噪声偏高')).toBeTruthy();
      expect(screen.getByText('外壳按键回弹手感偏差')).toBeTruthy();
      expect(screen.getByText('CNEX-2026-8801')).toBeTruthy();
    });

    // 9. Growth group (经营) -> single-tab group, no subnav, one-click product-scoped deep link (without requesting financials)
    const growthTab = screen.getByRole('tab', { name: '经营' });
    fireEvent.mouseDown(growthTab, { button: 0 });
    fireEvent.click(growthTab);
    expect(document.querySelector('[data-product-subnav]')).toBeNull();
    await waitFor(() => {
      expect(
        document.querySelector('[data-navigate-growth-deep-link="true"]'),
      ).toBeTruthy();
    });
    expect(
      request.mock.calls.some(
        ([c]) => c.url === 'plmWorkbench:growthSummary' && c.params?.includeFinancials === 'true',
      ),
    ).toBe(false);

    fireEvent.click(
      document.querySelector<HTMLButtonElement>('[data-navigate-growth-deep-link="true"]')!,
    );
    expect(onNavigateGrowth).toHaveBeenCalledWith('10', 'performance');

    // Back button
    fireEvent.click(screen.getByRole('button', { name: '产品' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('displays linked business cases and 90-day PLR with explicit 未接入 pills for biz_exec role', async () => {
    const request = createMockRequest();
    mockHost.client = { request };

    renderWithRole(
      'biz_exec',
      <ProductDetailPage
        productId="10"
        initialTab="business-case"
        apiClient={mockHost.client as any}
        onBack={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('工业声学监测仪 Pro V2.0 商业论证')).toBeTruthy();
      expect(screen.getByText('上市 90 天实绩复盘摘要')).toBeTruthy();
      expect(screen.getAllByText('未接入').length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.getByRole('tab', { name: '规划' }).getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-product-subtab="business-case"]')?.getAttribute('data-active')).toBe('true');
  });

  it('deep-links initialTab="bom" directly into Engineering group and BOM sub-panel with strictly 4 top-level tabs', async () => {
    const request = createMockRequest();
    mockHost.client = { request };

    renderWithRole(
      'rd_pmo',
      <ProductDetailPage
        productId="10"
        initialTab="bom"
        apiClient={mockHost.client as any}
        onBack={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('防爆隔爆声学传感模组')).toBeTruthy();
    });
    expect(screen.getAllByRole('tab').map((el) => el.textContent)).toEqual([
      '概览',
      '规划',
      '工程',
      '经营',
    ]);
    expect(screen.getByRole('tab', { name: '工程' }).getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-product-subtab="bom"]')?.getAttribute('data-active')).toBe('true');
    expect(document.querySelector('[data-active-product-tab="bom"]')).toBeTruthy();
  });

  it('renders CBS v2 detail primitives: copyable code, quick actions, mini metrics, property groups, readonly lifecycle stepper, focus banner priority, and collapsible right panel with quiet empty actions', async () => {
    const onToast = vi.fn();
    const onNavigateGrowth = vi.fn();
    const requestNoLinks = createMockRequest({
      productDetailGet: () => ({
        product: {
          id: 11,
          product_code: 'PRD-V2-TEST',
          display_name: '声学巡检终端 V2',
          lifecycle_kind: 'formal',
          lifecycle_stage: 'on_sale',
          planning_line_code: 'L1',
          parent_line_name: '工业声学',
          planning_product_id: null,
          ontology_entity_id: null,
          primary_sap_code: null,
          maturity_code: 'M3',
          owner_role: 'PDT 经理',
          eol_date: null,
          eol_replacement_product_id: null,
          quality_health_override: null,
          note: null,
        },
        versions: [],
        projectLinks: [],
        linkedProjects: [],
        financialsRestricted: true,
      }),
    });
    mockHost.client = { request: requestNoLinks };

    const { unmount } = renderWithRole(
      'rd_pmo',
      <ProductDetailPage
        productId="11"
        apiClient={mockHost.client as any}
        onBack={vi.fn()}
        onNavigateGrowth={onNavigateGrowth}
        onToast={onToast}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('声学巡检终端 V2')).toBeTruthy();
    });

    // Copyable code + onCopyCode
    const copyBtn = document.querySelector<HTMLButtonElement>('[data-slot="record-code-copy"]')!;
    expect(copyBtn).toBeTruthy();
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith('已复制编号 PRD-V2-TEST');
    });

    // Quick actions (4 items when onNavigateGrowth is provided)
    const quickBtns = document.querySelectorAll('[data-slot="record-quick-action"]');
    expect(Array.from(quickBtns).map((el) => el.getAttribute('aria-label'))).toEqual([
      '关联项目',
      '产品 BOM',
      '工程变更',
      '商业增长',
    ]);
    fireEvent.click(screen.getByRole('button', { name: '商业增长' }));
    expect(onNavigateGrowth).toHaveBeenCalledWith('11', 'performance');

    // Mini metrics
    const miniMetrics = document.querySelectorAll('[data-slot="record-mini-metric"]');
    expect(miniMetrics).toHaveLength(2);
    expect(miniMetrics[0]?.textContent).toContain('在售版本');
    expect(miniMetrics[1]?.textContent).toContain('在研版本');

    // RecordPropertyGroup (no legacy PropertyGrid)
    expect(document.querySelectorAll('[data-slot="record-property-group"]').length).toBeGreaterThanOrEqual(2);

    // Readonly 5-stage lifecycle stepper mapped from on_sale
    const stepper = document.querySelector('[data-slot="record-detail-stepper"]')!;
    expect(stepper.getAttribute('data-readonly')).toBe('true');
    const stepStatuses = Array.from(
      stepper.querySelectorAll('[data-slot="record-detail-step"]'),
    ).map((el) => `${el.getAttribute('data-step-id')}:${el.getAttribute('data-status')}`);
    expect(stepStatuses).toEqual([
      'concept:completed',
      'developing:completed',
      'pilot:completed',
      'on_sale:current',
      'retired:upcoming',
    ]);

    // Focus banner priority #1: no project links (warn) -> button navigates to projects
    const banner = document.querySelector('[data-slot="record-focus-banner"]')!;
    expect(banner.getAttribute('data-tone')).toBe('warn');
    expect(banner.textContent).toContain('尚未绑定研发项目');

    // Collapsible right rail ("关联与风险") with quiet empty action rows
    expect(screen.getByRole('heading', { name: '关联与风险' })).toBeTruthy();
    const emptyActions = Array.from(
      document.querySelectorAll('[data-slot="record-related-empty-action"]'),
    ).map((el) => el.textContent?.trim());
    expect(emptyActions).toEqual(['绑定研发项目', '登记产品版本']);

    const collapseBtn = screen.getByRole('button', { name: '收起关联与风险' });
    fireEvent.click(collapseBtn);
    expect(screen.getByRole('button', { name: '展开关联与风险' })).toBeTruthy();

    // Clicking focus banner CTA navigates to projects & hides overview-only focus banner
    fireEvent.click(screen.getByRole('button', { name: '前往绑定项目' }));
    await waitFor(() => {
      expect(document.querySelector('[data-active-product-tab="projects"]')).toBeTruthy();
    });
    expect(document.querySelector('[data-slot="record-focus-banner"]')).toBeNull();
    unmount();

    // Focus banner priority #2: has project link, missing primary_sap_code -> info banner to bom
    clearSwrCache();
    const requestNoSap = createMockRequest({
      productDetailGet: () => ({
        product: {
          id: 12,
          product_code: 'PRD-NO-SAP',
          display_name: '待配料号产品',
          lifecycle_kind: 'formal',
          lifecycle_stage: 'developing',
          planning_line_code: 'L1',
          parent_line_name: '工业声学',
          planning_product_id: null,
          ontology_entity_id: null,
          primary_sap_code: null,
          maturity_code: 'M2',
          owner_role: 'PDT 经理',
          eol_date: null,
          eol_replacement_product_id: null,
          quality_health_override: null,
          note: null,
        },
        versions: [],
        projectLinks: [
          {
            id: 401,
            product_id: 12,
            project_work_item_id: 'PROJ-2026-01',
            link_role: 'primary_delivery',
            note: '',
          },
        ],
        linkedProjects: [],
        financialsRestricted: true,
      }),
    });
    mockHost.client = { request: requestNoSap };
    renderWithRole(
      'rd_pmo',
      <ProductDetailPage
        productId="12"
        apiClient={mockHost.client as any}
        onBack={vi.fn()}
      />,
    );
    await waitFor(() => {
      const infoBanner = document.querySelector('[data-slot="record-focus-banner"]');
      expect(infoBanner?.getAttribute('data-tone')).toBe('info');
      expect(infoBanner?.textContent).toContain('尚未绑定主 SAP 料号');
    });
    fireEvent.click(screen.getByRole('button', { name: '查看产品 BOM' }));
    await waitFor(() => {
      expect(document.querySelector('[data-active-product-tab="bom"]')).toBeTruthy();
    });
  });
});

describe('Track 2C Product Hub: Planning Roadmap, Portfolio & Business Case Views', () => {
  it('renders PlanRoadmapView with product-line version timeline and RoadmapDepsSection', async () => {
    const request = createMockRequest();
    mockHost.client = { request };
    const onOpenProduct = vi.fn();

    renderWithRole(
      'rd_member',
      <PlanRoadmapView apiClient={mockHost.client as any} onOpenProduct={onOpenProduct} />,
    );

    await waitFor(() => {
      expect(screen.getByText('产品线版本演进时间轴')).toBeTruthy();
      expect(screen.getByText('工业声学监测仪 Pro')).toBeTruthy();
      expect(screen.getByText('多代路标跨项目依赖红线图')).toBeTruthy();
      expect(screen.getByText('TR4 硬件冻结')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('工业声学监测仪 Pro'));
    expect(onOpenProduct).toHaveBeenCalledWith('10');
  });

  it('fails closed on PlanPortfolioView and PlanBusinessCaseView for engineering roles and fires ZERO financial API requests', async () => {
    const request = createMockRequest();
    mockHost.client = { request };

    const { unmount } = renderWithRole(
      'rd_builder',
      <PlanPortfolioView apiClient={mockHost.client as any} />,
    );

    expect(screen.getByText('仅经营/规划/管理角色可见')).toBeTruthy();
    expect(document.querySelector('[data-plan-portfolio-view="locked"]')).toBeTruthy();
    unmount();

    renderWithRole(
      'rd_member',
      <PlanBusinessCaseView apiClient={mockHost.client as any} />,
    );

    expect(screen.getByText('仅经营/规划/管理角色可见')).toBeTruthy();
    expect(document.querySelector('[data-plan-business-case-view="locked"]')).toBeTruthy();

    // Strictly ZERO financial requests fired across both views!
    expect(request).not.toHaveBeenCalled();
  });

  it('renders PlanPortfolioView and PlanBusinessCaseView for biz_exec with explicit 未接入 pills', async () => {
    const request = createMockRequest();
    mockHost.client = { request };

    const { unmount } = renderWithRole(
      'biz_exec',
      <PlanPortfolioView apiClient={mockHost.client as any} />,
    );

    await waitFor(() => {
      expect(screen.getByText('产品线投资组合矩阵')).toBeTruthy();
      expect(screen.getAllByText('未接入').length).toBeGreaterThanOrEqual(3);
    });
    unmount();

    renderWithRole(
      'biz_exec',
      <PlanBusinessCaseView apiClient={mockHost.client as any} />,
    );

    await waitFor(() => {
      expect(screen.getByText(/单页商业论证/)).toBeTruthy();
      expect(screen.getByText('PROJ-2026-01')).toBeTruthy();
    });
  });
});

describe('FE-P0-1: ProductDetailPage explicit source states (no false 无锁/无图档/0条 on errors or gaps)', () => {
  beforeEach(() => {
    clearSwrCache();
    setProductHubApiClient(null);
  });

  afterEach(() => {
    cleanup();
    setProductHubApiClient(null);
    mockHost.client = null;
  });

  it('distinguishes 403, timeout/error + retry, partial missing SAP code, and confirmed unlocked/empty for BOM linked docs', async () => {
    const bomRows = [
      {
        level: 1,
        sap: '20010088',
        qty: 1,
        unit: 'PCS',
        diff: 'same',
        part: { name: '防爆隔爆声学传感模组' },
        hasChildren: false,
        parentSap: '10010010',
      },
      {
        level: 1,
        sap: '20010099',
        qty: 2,
        unit: 'PCS',
        diff: 'same',
        part: { name: '标准金属外壳' },
        hasChildren: false,
        parentSap: '10010010',
      },
    ];

    const makeBomPayload = () => ({
      bom: {
        bomKey: 'BOM-10010010-V1',
        material: '10010010',
        plant: '1000',
        usage: '1',
      },
      rows: bomRows,
      diffSummary: {
        productId: '10010010',
        productName: '工业声学监测仪 Pro',
        baseRev: 'A.1',
        draftRev: 'A.2',
        feishuProjId: 'PROJ-2026-01',
        sapStatus: 'synced',
        counts: { total: 2, same: 2, added: 0, modified: 0, removed: 0 },
        rows: [],
      },
    });

    // 1. 403 Forbidden -> must render "无权查看" and NEVER "无锁" or "无图档"
    const req403 = createMockRequest({
      plmBom: () => makeBomPayload(),
      plmBomLinkedDocs: () => {
        throw Object.assign(new Error('Forbidden'), { response: { status: 403, data: { message: '无权访问电子仓' } } });
      },
    });
    mockHost.client = { request: req403 };
    const { unmount: unmount403 } = renderWithRole(
      'rd_member',
      <ProductDetailPage productId="10" initialTab="bom" onBack={vi.fn()} apiClient={mockHost.client as any} />,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-source-state="bom-linked-docs:forbidden"]')).toBeTruthy();
      expect(screen.getAllByText('无权查看').length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.queryByText('无锁')).toBeNull();
    expect(screen.queryByText('无图档')).toBeNull();
    unmount403();

    // 2. Timeout/error -> must render "未核实 · 加载失败" with retry button, NEVER "无锁" or "无图档"; retry recovers
    clearSwrCache();
    let shouldFailLinkedDocs = true;
    const reqErrThenPartial = createMockRequest({
      plmBom: () => makeBomPayload(),
      plmBomLinkedDocs: () => {
        if (shouldFailLinkedDocs) {
          throw new Error('Request timeout');
        }
        // 3. Partial response: only 20010099 is confirmed unlocked/empty; 20010088 is missing!
        return {
          requestedCount: 2,
          items: [],
          bySapCode: {
            '20010099': {
              sapCode: '20010099',
              files: [],
              drawingPackages: [],
              exGuardLocks: [],
              hasActiveExLock: false,
              signoffSummary: { totalPackages: 0, releasedCount: 0, inSignoffCount: 0, draftCount: 0 },
            },
          },
        };
      },
    });
    mockHost.client = { request: reqErrThenPartial };
    renderWithRole(
      'rd_member',
      <ProductDetailPage productId="10" initialTab="bom" onBack={vi.fn()} apiClient={mockHost.client as any} />,
    );

    await waitFor(() => {
      expect(document.querySelector('[data-source-state="bom-linked-docs:error"]')).toBeTruthy();
      expect(screen.getAllByText('未核实 · 加载失败').length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.queryByText('无锁')).toBeNull();
    expect(screen.queryByText('无图档')).toBeNull();

    // Retry triggers partial response: 20010088 (missing) -> "未核实", 20010099 (confirmed empty/unlocked) -> "无图档" & "无锁"
    shouldFailLinkedDocs = false;
    fireEvent.click(document.querySelector('[data-retry-source="bom-linked-docs"]')!);
    await waitFor(() => {
      const missingRowId = document
        .querySelector('[data-bom-sap="20010088"]')
        ?.closest('[role="row"]')
        ?.getAttribute('row-id');
      const confirmedRowId = document
        .querySelector('[data-bom-sap="20010099"]')
        ?.closest('[role="row"]')
        ?.getAttribute('row-id');
      expect(missingRowId).toBeTruthy();
      expect(confirmedRowId).toBeTruthy();
      const missingRowText = Array.from(
        document.querySelectorAll(`[role="row"][row-id="${missingRowId}"]`),
      )
        .map((el) => el.textContent ?? '')
        .join(' ');
      const confirmedRowText = Array.from(
        document.querySelectorAll(`[role="row"][row-id="${confirmedRowId}"]`),
      )
        .map((el) => el.textContent ?? '')
        .join(' ');
      expect(missingRowText).toContain('未核实');
      expect(missingRowText).not.toContain('无锁');
      expect(missingRowText).not.toContain('无图档');
      expect(confirmedRowText).toContain('无锁');
      expect(confirmedRowText).toContain('无图档');
    });
  });

  it('preserves succeeded sources on partial failures and never renders false 0条/0项/0张 for failed or forbidden sources', async () => {
    let qualityAttempts = 0;
    const reqPartial = createMockRequest({
      // Requirements: linked project fails with timeout, product_code query succeeds with 1 item
      ipdRequirementsList: (req) => {
        if (req.params?.projectId) {
          throw new Error('Requirements timeout');
        }
        return {
          items: [
            {
              id: 'REQ-OK-1',
              reqCode: 'REQ-001',
              title: '低噪声声学采集需求',
              projectId: null,
              priority: 'P1',
              status: 'open',
              ownerName: '产品经理',
            },
          ],
          total: 1,
        };
      },
      // Changes: ECR returns 403, ECN succeeds with 1 item
      plmEcrs: () => {
        throw Object.assign(new Error('Forbidden'), { response: { status: 403 } });
      },
      plmEcns: () => ({
        items: [
          {
            id: 'ECN-2026-099',
            title: 'PRD-FORMAL-01 固件切换',
            feishuProjId: 'PROJ-2026-01',
            impact: ['10010010'],
            changes: [{ sap: '10010010' }],
            switchMode: '自然切换',
            status: 'released',
            date: '2026-06-01',
          },
        ],
        total: 1,
      }),
      // Quality: PLM quality issues fails on 1st call then succeeds on retry; certs returns 403; project issues succeeds
      plmQualityIssues: () => {
        qualityAttempts += 1;
        if (qualityAttempts === 1) {
          throw new Error('PLM quality timeout');
        }
        return {
          items: [
            {
              issueNo: 'QI-2026-1',
              title: 'PRD-FORMAL-01 壳体公差偏大',
              material: '10010010',
              projectWorkItemId: 'PROJ-2026-01',
              stage: '试产',
              severity: 'S1严重',
              status: 'open',
            },
          ],
          total: 1,
          openCount: 1,
          criticalOpenCount: 0,
        };
      },
      plmCerts: () => {
        throw Object.assign(new Error('Forbidden'), { response: { status: 403 } });
      },
      ipdIssuesList: () => ({
        items: [
          {
            id: 'ISS-1',
            issueCode: 'BUG-001',
            title: '校准漂移问题',
            projectId: 'PROJ-2026-01',
            severity: 'S1',
            status: 'open',
          },
        ],
        total: 1,
      }),
    });
    mockHost.client = { request: reqPartial };

    // 1. Requirements partial failure: keeps succeeded item + shows retryable failure banner
    renderWithRole(
      'rd_member',
      <ProductDetailPage productId="10" initialTab="requirements" onBack={vi.fn()} apiClient={mockHost.client as any} />,
    );
    await waitFor(() => {
      expect(screen.getByText('低噪声声学采集需求')).toBeTruthy();
      expect(document.querySelector('[data-source-state="requirements:error"]')).toBeTruthy();
      expect(document.querySelector('[data-retry-source="requirements"]')).toBeTruthy();
    });
    expect(screen.queryByText('共 0 条需求')).toBeNull();

    // 2. Changes tab (under Engineering group): ECR 403 -> "无权查看" (no "0 条"), while ECN stays intact with "1 条"
    const engTab = screen.getByRole('tab', { name: '工程' });
    fireEvent.mouseDown(engTab, { button: 0 });
    fireEvent.click(engTab);
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="changes"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-source-state="plm-ecrs:forbidden"]')).toBeTruthy();
      expect(screen.getByText('PRD-FORMAL-01 固件切换')).toBeTruthy();
      expect(screen.getByText('1 条')).toBeTruthy();
    });
    expect(screen.queryByText('0 条')).toBeNull();

    // 3. Quality tab (under Engineering group): quality issues fails (retryable), certs 403 ("无权查看"), project issues succeeds ("校准漂移问题")
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-product-subtab="quality"]')!);
    await waitFor(() => {
      expect(document.querySelector('[data-source-state="plm-quality-issues:error"]')).toBeTruthy();
      expect(document.querySelector('[data-source-state="plm-certs:forbidden"]')).toBeTruthy();
      expect(screen.getByText('校准漂移问题')).toBeTruthy();
    });
    expect(screen.queryByText('0 张')).toBeNull();
    expect(screen.queryByText('0 项')).toBeNull();

    // Retry PLM quality issues -> succeeds and shows both quality issue + project issue
    fireEvent.click(document.querySelector('[data-retry-source="plm-quality-issues"]')!);
    await waitFor(() => {
      expect(screen.getByText('PRD-FORMAL-01 壳体公差偏大')).toBeTruthy();
      expect(screen.getByText('校准漂移问题')).toBeTruthy();
      expect(screen.getByText('2 项')).toBeTruthy();
    });
  });

  it('renders product BOM hierarchy with clean indentation and zero legacy tree-guide connector elements', async () => {
    const reqBom = createMockRequest({
      plmBom: () => ({
        bom: { bomKey: 'BOM-10010010-V1', material: '10010010', plant: '1000', usage: '1' },
        rows: [
          { lvl: 1, sap: '20010088', qty: 1, unit: 'PCS', part: { name: '防爆隔爆声学传感模组' } },
          { lvl: 2, sap: '20010099', qty: 2, unit: 'PCS', part: { name: '传感核心单元' } },
          { lvl: 3, sap: '20010105', qty: 4, unit: 'PCS', part: { name: '压电陶瓷晶片' } },
        ],
        diffSummary: null,
      }),
      plmBomLinkedDocs: () => ({ requestedCount: 3, items: [], bySapCode: {} }),
    });
    mockHost.client = { request: reqBom };
    const { container } = renderWithRole(
      'rd_member',
      <ProductDetailPage productId="10" initialTab="bom" onBack={vi.fn()} apiClient={mockHost.client as any} />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-bom-sap="20010088"]')).toBeTruthy();
      expect(container.querySelector('[data-bom-sap="20010099"]')).toBeTruthy();
      expect(container.querySelector('[data-bom-sap="20010105"]')).toBeTruthy();
    });

    expect(
      container.querySelectorAll('.tree-guides, .tree-guide-pass, .tree-guide-elbow, .tree-guide-stem'),
    ).toHaveLength(0);

    const lvl1Pad = parseFloat(
      container.querySelector<HTMLElement>('[data-bom-sap="20010088"] .tree-content')!.style.paddingLeft,
    );
    const lvl2Pad = parseFloat(
      container.querySelector<HTMLElement>('[data-bom-sap="20010099"] .tree-content')!.style.paddingLeft,
    );
    const lvl3Pad = parseFloat(
      container.querySelector<HTMLElement>('[data-bom-sap="20010105"] .tree-content')!.style.paddingLeft,
    );
    expect(lvl2Pad).toBeGreaterThan(lvl1Pad);
    expect(lvl3Pad).toBeGreaterThan(lvl2Pad);
  });
});
