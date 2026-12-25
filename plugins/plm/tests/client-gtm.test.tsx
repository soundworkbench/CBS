// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSwrCache } from '../src/client/api/routeCache';
import {
  createDefaultAppealsScores,
  createDefaultReadinessChecklist,
  SHELF_PROMOTION_NOTICE,
  type GtmFirstOrderListResponse,
  type GtmLaunchPlanListResponse,
  type GtmSalesKitListResponse,
  type GtmSummaryResponse,
  type GtmValuePropListResponse,
} from '../src/shared/gtm/index';
import { fireEvent, within } from '@testing-library/react';
import { GtmHubView, type GtmApiClient } from '../src/client/gtm/index';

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

function assertNoColoredBorderLeft(el: HTMLElement) {
  const nodes = el.querySelectorAll<HTMLElement>('*');
  for (const node of nodes) {
    const inline = node.getAttribute('style') ?? '';
    expect(inline, 'DOM must not contain inline border-left stripe').not.toMatch(/border-left\s*:/i);
    const cls = node.getAttribute('class') ?? '';
    expect(cls, 'DOM must not contain Tailwind border-l-* stripe').not.toMatch(/\bborder-l-\d/);
  }
}

function makeMockApi(): {
  api: GtmApiClient;
  upsertLaunchPlan: ReturnType<typeof vi.fn>;
  publishSalesKit: ReturnType<typeof vi.fn>;
} {
  const launchData: GtmLaunchPlanListResponse = {
    items: [
      {
        id: 1,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        plan_code: 'GTM-LP-2027-01',
        title: 'GRID14 旗舰上市计划',
        product_line: '示例光学设备',
        launch_tier: 'tier1_flagship',
        target_ga_date: '2027-06-30',
        ipd_gate_anchor: 'TR5',
        readiness_items_json: createDefaultReadinessChecklist(),
        readiness_score: 50,
        blocking_count: 2,
        status: 'active',
        lock_version: 3,
        created_by_user_id: 'u-pmo',
        updated_by_user_id: 'u-pmo',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
    ],
    total: 1,
    avg_readiness_score: 50,
    total_blocking_count: 2,
  };

  const valuePropData: GtmValuePropListResponse = {
    items: [
      {
        id: 11,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        item_type: 'appeals_profile',
        title: 'GRID14 示例巡检 $APPEALS',
        target_segment: '电力电网高压巡检',
        appeals_scores_json: createDefaultAppealsScores(),
        ffab_json: null,
        battlecard_json: null,
        status: 'verified',
        lock_version: 1,
        created_by_user_id: 'u-pmo',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 12,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        item_type: 'ffab_card',
        title: '128 通道光学阵列核心卖点',
        target_segment: '石化炼化气密检测',
        appeals_scores_json: null,
        ffab_json: {
          feature: '128 通道高精度 MEMS 阵列',
          function: '支持 2–100 kHz 光谱波段实时定位',
          advantage: '复杂强噪环境下信噪比领先',
          benefit: '缩短停机检修窗口，降低泄漏安全风险',
        },
        battlecard_json: null,
        status: 'draft',
        lock_version: 1,
        created_by_user_id: 'u-pmo',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 13,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        item_type: 'battlecard',
        title: '国际竞品 A 攻防卡',
        target_segment: '石化炼化',
        appeals_scores_json: null,
        ffab_json: null,
        battlecard_json: {
          competitor_brand: '海外竞品品牌 A',
          competitor_claim: '主打通用工业长历史品牌',
          reference_counter: '基准产品具备防护认证全谱系与本土 24h FAE 响应',
          evidence_refs: ['LAB-EX-2026-08'],
        },
        status: 'verified',
        lock_version: 1,
        created_by_user_id: 'u-pmo',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
    ],
    total: 3,
  };

  const salesKitData: GtmSalesKitListResponse = {
    items: [
      {
        id: 21,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        kit_code: 'KIT-2624-OP-01',
        kit_type: 'one_pager',
        target_roles_json: ['sales', 'presales_fae'],
        title: 'GRID14 销售一纸禅',
        summary_content: '聚焦电网与石化高频巡检痛点的核心价值浓缩说明。',
        word_count: 380,
        one_pager_guidance: {
          word_count: 380,
          target_min: 300,
          target_max: 500,
          status: 'optimal',
          message: '当前 380 字，符合销售一纸禅 300–500 字黄金精炼标准',
        },
        audience_scope: 'customer',
        external_share_allowed: true,
        version_label: 'v1.0',
        approval_status: 'in_review',
        created_by_user_id: 'u-author',
        reviewer_user_id: null,
        published_at: null,
        lock_version: 2,
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 22,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        kit_code: 'KIT-2624-FAQ-01',
        kit_type: 'internal_faq',
        target_roles_json: ['sales', 'presales_fae'],
        title: 'GRID14 内部异议应答 FAQ',
        summary_content: '仅限内部销售团队查阅的交付边界与异议应答指引。',
        word_count: 120,
        one_pager_guidance: null,
        audience_scope: 'internal_only',
        external_share_allowed: false,
        version_label: 'v1.0',
        approval_status: 'published',
        created_by_user_id: 'u-author',
        reviewer_user_id: 'u-pmo',
        published_at: '2026-12-10T09:00:00.000Z',
        lock_version: 3,
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T09:00:00.000Z',
      },
    ],
    total: 2,
    internal_faq_locked_count: 1,
  };

  const firstOrdersData: GtmFirstOrderListResponse = {
    items: [
      {
        id: 31,
        project_id: 101,
        product_tree_node_id: 'PT-GRID14',
        record_type: 'lighthouse_order',
        order_slot: '3',
        customer_segment_label: '华东大型石化炼化防护巡检标杆集群',
        funnel_stage: 'first_three_lighthouse',
        is_existing_customer: true,
        outcome: 'won',
        win_loss_reasons_json: [
          { tag: 'ex_proof_cert', impact: 'positive', detail: '防护认证完备' },
        ],
        product_line: '示例光学设备',
        shelf_promotion_recommended: true,
        shelf_promotion_notice: SHELF_PROMOTION_NOTICE,
        lighthouse_won_count: 3,
        lock_version: 1,
        created_by_user_id: 'u-pmo',
        created_at: '2026-12-10T08:00:00.000Z',
        updated_at: '2026-12-10T08:00:00.000Z',
      },
    ],
    total: 1,
    funnel_counts: {
      target_customer: 6,
      validation_proto: 4,
      first_three_lighthouse: 3,
      scale_replication: 1,
    },
    existing_customer_ratio_pct: 100,
    shelf_promotion_groups: [
      {
        group_key: 'node:PT-GRID14',
        product_line: '示例光学设备',
        product_tree_node_id: 'PT-GRID14',
        won_lighthouse_count: 3,
        recommended: true,
        notice: `示例光学设备 (PT-GRID14) 已达成 3 单样板点：${SHELF_PROMOTION_NOTICE}`,
      },
    ],
  };

  const summaryData: GtmSummaryResponse = {
    launch_plans: {
      total: 1,
      active: 1,
      ready_for_ga: 0,
      launched: 0,
      avg_readiness_score: 50,
      total_blocking_items: 2,
    },
    value_propositions: {
      total: 3,
      verified: 2,
      appeals_count: 1,
      ffab_count: 1,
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
      lighthouse_won: 3,
      win_loss_reviews: 0,
      existing_customer_ratio_pct: 100,
      shelf_promotion_ready_groups: firstOrdersData.shelf_promotion_groups,
    },
  };

  const upsertLaunchPlan = vi.fn().mockResolvedValue(launchData.items[0]);
  const publishSalesKit = vi.fn().mockResolvedValue({
    ...salesKitData.items[0],
    approval_status: 'published',
    lock_version: 3,
  });

  const api: GtmApiClient = {
    getSummary: vi.fn().mockResolvedValue(summaryData),
    listLaunchPlans: vi.fn().mockResolvedValue(launchData),
    upsertLaunchPlan,
    updateLaunchPlanStatus: vi.fn().mockResolvedValue(launchData.items[0]),
    listValuePropositions: vi.fn().mockResolvedValue(valuePropData),
    upsertValueProposition: vi.fn().mockResolvedValue(valuePropData.items[0]),
    updateValuePropositionStatus: vi.fn().mockResolvedValue(valuePropData.items[0]),
    listSalesKits: vi.fn().mockResolvedValue(salesKitData),
    upsertSalesKit: vi.fn().mockResolvedValue(salesKitData.items[0]),
    publishSalesKit,
    checkSalesKitExport: vi.fn().mockResolvedValue({
      allowed: true,
      kit_id: 21,
      kit_code: 'KIT-2624-OP-01',
      kit_type: 'one_pager',
      audience_scope: 'customer',
      version_label: 'v1.0',
      watermark_notice: '受控外发核验通过',
    }),
    listFirstOrders: vi.fn().mockResolvedValue(firstOrdersData),
    upsertFirstOrder: vi.fn().mockResolvedValue(firstOrdersData.items[0]),
  };

  return { api, upsertLaunchPlan, publishSalesKit };
}

describe('GTM Hub Client — GtmHubView & 4 Sub-Panels (JSDOM)', () => {
  it('supports controlled activeSubTab switching across all 4 GTM panels and renders key workflows', async () => {
    const { api, publishSalesKit } = makeMockApi();

    // 1. Launch Plan panel
    await act(async () => {
      root.render(<GtmHubView api={api} activeSubTab="gtm-launch" />);
    });
    expect(container.querySelector('.sw-page-header h1')?.textContent).toBe('上市增长');
    expect(container.querySelectorAll('.sw-page-header h1')).toHaveLength(1);
    expect(container.querySelector('.sw-table-toolbar')).toBeNull();
    const cvToolbar = container.querySelector<HTMLElement>('.sw-cv-toolbar');
    expect(cvToolbar).toBeTruthy();
    expect(cvToolbar?.querySelector('input[type="search"]')).toBeTruthy();
    expect(cvToolbar?.textContent).toContain('IPD 评审里程碑');
    expect(cvToolbar?.textContent).toContain('计划状态');
    const tabs = Array.from(container.querySelectorAll<HTMLElement>('[role="tab"]'));
    const labels = tabs.map((tab) => tab.textContent!.trim());
    expect(labels).toEqual(['产品表现', '盈利分析', '上市计划', '样板与复盘']);
    for (const label of labels) expect(Array.from(label).length, label).toBeLessThanOrEqual(5);
    expect(tabs[2].getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector<HTMLElement>('[data-gtm-hub-root]')?.style.display).toBe('flex');

    expect(container.textContent).toContain('GTM-LP-2027-01');
    expect(container.textContent).toContain('合规与防护认证');
    expect(container.textContent).toContain('TR5');
    assertNoColoredBorderLeft(container);

    // 2. Value Prop panel ($APPEALS + FFAB + Battlecard)
    await act(async () => {
      root.render(<GtmHubView api={api} activeSubTab="gtm-value-prop" />);
    });
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(container.querySelectorAll('[role="tab"]')[2]?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[data-gtm-panel="gtm-value-prop"]')).toBeTruthy();
    expect(container.textContent).toContain('$APPEALS 8 维评分对比');
    expect(container.textContent).toContain('128 通道高精度 MEMS 阵列');
    expect(container.textContent).toContain('海外竞品品牌 A');
    expect(container.textContent).toContain('LAB-EX-2026-08');
    assertNoColoredBorderLeft(container);

    // 3. Sales Kit panel (656 matrix, 300-500 word meter, prominent red internal_faq badge, SoD publish)
    await act(async () => {
      root.render(<GtmHubView api={api} activeSubTab="gtm-sales-kit" />);
    });
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(4);
    expect(container.querySelectorAll('[role="tab"]')[2]?.getAttribute('aria-selected')).toBe('true');
    expect(container.querySelector('[data-gtm-panel="gtm-sales-kit"]')).toBeTruthy();
    expect(container.querySelector('[data-gtm-internal-faq-badge="true"]')?.textContent).toContain(
      '严禁外发客户',
    );
    expect(container.textContent).toContain('符合销售一纸禅 300–500 字黄金精炼标准');
    const pubBtn = container.querySelector<HTMLButtonElement>(
      '[data-gtm-kit-publish-btn="KIT-2624-OP-01"]',
    );
    expect(pubBtn).toBeTruthy();
    await act(async () => {
      pubBtn!.click();
    });
    expect(publishSalesKit).toHaveBeenCalledWith({
      id: 21,
      expected_lock_version: 2,
      target_status: 'published',
    });
    assertNoColoredBorderLeft(container);

    // 4. First Orders panel (PLMM 4-stage funnel + 满三单建议收归公共货架 banner)
    await act(async () => {
      root.render(<GtmHubView api={api} activeSubTab="gtm-first-orders" />);
    });
    expect(container.querySelector('[data-gtm-panel="gtm-first-orders"]')).toBeTruthy();
    expect(container.querySelector('[data-gtm-shelf-promotion-banner="true"]')?.textContent).toContain(
      SHELF_PROMOTION_NOTICE,
    );
    expect(container.textContent).toContain('老客户新产品占比 100%');
    expect(container.textContent).toContain('华东大型石化炼化防护巡检标杆集群');
    assertNoColoredBorderLeft(container);
  });

  it('uses only the sidebar in the workbench and focuses sales kit field errors in order', async () => {
    const { api } = makeMockApi();
    const ui = within(container);
    await act(async () => {
      root.render(<GtmHubView api={api} activeSubTab="gtm-sales-kit" navigationInSidebar />);
    });
    expect(ui.queryByRole('tablist')).toBeNull();
    expect(api.getSummary).not.toHaveBeenCalled();
    fireEvent.click(ui.getByRole('button', { name: '新建工具包' }));
    const submit = ui.getByRole('button', { name: '保存工具包草稿' });
    const code = ui.getByRole('textbox', { name: '编码' });
    const title = ui.getByRole('textbox', { name: '标题' });
    const body = ui.getByRole('textbox', { name: '正文' });
    fireEvent.click(submit);
    expect(document.activeElement).toBe(code);
    expect(code.getAttribute('aria-invalid')).toBe('true');
    expect(ui.getByText('请输入正文')).toBeTruthy();
    fireEvent.change(code, { target: { value: 'QA-KIT-01' } });
    fireEvent.click(submit);
    expect(document.activeElement).toBe(title);
    fireEvent.change(title, { target: { value: '核验工具包' } });
    fireEvent.click(submit);
    expect(document.activeElement).toBe(body);
    fireEvent.change(body, { target: { value: '核验内容' } });
    const audience = within(ui.getByRole('group', { name: '受众角色' }));
    for (const checkbox of audience.getAllByRole('checkbox')) {
      if (checkbox.getAttribute('aria-checked') === 'true') fireEvent.click(checkbox);
    }
    fireEvent.click(submit);
    expect(document.activeElement).toBe(audience.getAllByRole('checkbox')[0]);
    expect(audience.getByRole('alert').textContent).toBe('请选择至少一个受众角色');
    expect(api.upsertSalesKit).not.toHaveBeenCalled();

    fireEvent.click(audience.getAllByRole('checkbox')[0]!);
    await chooseOption(ui.getByRole('combobox', { name: '选择工具包类型' }), 'internal_faq');
    const scope = ui.getByRole<HTMLButtonElement>('combobox', { name: '选择受众范围' });
    expect(scope.disabled).toBe(true);
    expect(document.getElementById(scope.getAttribute('aria-describedby')!)?.textContent).toContain('严禁外发');
    await act(async () => fireEvent.click(submit));
    expect(api.upsertSalesKit).toHaveBeenCalledWith(expect.objectContaining({
      kit_code: 'QA-KIT-01', audience_scope: 'internal_only', external_share_allowed: false,
    }));
  });

  it('enforces zero antd imports, zero forbidden IPD terms, and strict file line-count caps', () => {
    const pluginRoot = path.resolve(__dirname, '..');
    const forbiddenTerm = '\u95e8\u7981';

    const checkDir = (relDir: string, maxLines: number, forbidAntd = false) => {
      const absDir = path.join(pluginRoot, relDir);
      for (const name of fs.readdirSync(absDir)) {
        const full = path.join(absDir, name);
        if (!fs.statSync(full).isFile()) continue;
        const src = fs.readFileSync(full, 'utf8');
        const lines = src.split(/\r?\n/).length;
        expect(lines, `${relDir}/${name} exceeds ${maxLines} lines (${lines})`).toBeLessThanOrEqual(
          maxLines,
        );
        expect(src, `${relDir}/${name} contains forbidden term`).not.toContain(forbiddenTerm);
        if (forbidAntd) {
          expect(src, `${relDir}/${name} must not import antd`).not.toMatch(/from\s+['"]antd/);
          expect(src, `${relDir}/${name} must not use colored border-left stripe`).not.toMatch(
            /border-left-color|borderLeftColor|\bborder-l-\d/,
          );
        }
      }
    };

    checkDir('src/shared/gtm', 600, false);
    checkDir('src/server/gtm', 600, false);
    checkDir('src/client/gtm', 550, true);
  });
});
