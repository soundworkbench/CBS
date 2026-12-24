// @vitest-environment jsdom
import { chooseOption, inspectOptions } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { within } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  InsightRecListResponse,
  InsightRecommendationRecord,
  InsightSyncStatusResponse,
} from '../src/shared/insight-actions/index';
import {
  createInsightActionsApi,
  InsightRecommendationsPanel,
  setInsightActionsApiClient,
  type InsightActionsApiClient,
} from '../src/client/insight-actions/index';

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
  setInsightActionsApiClient(null);
  vi.restoreAllMocks();
});

function setNativeValue(element: HTMLInputElement, value: string) {
  act(() => {
    const proto = HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    desc?.set?.call(element, value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function makeFixtureRecs(): InsightRecommendationRecord[] {
  return [
    {
      id: 1,
      rec_code: 'REC-001',
      dedup_key: 'product_upgrade:grid18:abc',
      rec_type: 'product_upgrade',
      priority: 'P0',
      title: '产品竞争力升级：对标 Rival 256 通道光学成像仪',
      rationale: '竞品通道密度与防护等级均领先我司现款型号。',
      recommended_action: '下发 PLM 研发改进需求并制定 256 通道升级方案。',
      product_line: 'IM',
      target_model_or_sap: 'GRID18',
      confidence_score: 91,
      signal_count: 2,
      evidence_json: [
        {
          section: 'products',
          entityId: 'PRD-1',
          title: 'Rival UltraCam 256 规格发布',
          url: 'https://insights.example.com/products/models/PRD-1',
          publishedAt: '2026-12-08T00:00:00.000Z',
        },
        { section: 'tenders', entityId: 'ref:01234567', title: '内部摘要引用', url: null, publishedAt: null },
      ],
      comparison_json: {
        summary: '通道密度与防护等级存在差距',
        competitorHighlight: '256 通道 + IP67',
        referenceBaseline: '128 通道 + IP54',
        gapMetrics: [{ metric: '通道数', competitor: '256 路', reference: '128 路' }],
      },
      status: 'open',
      snooze_until: null,
      decision_reason: null,
      converted_target_type: null,
      converted_target_id: null,
      converted_target_code: null,
      lock_version: 2,
      decided_by_user_id: null,
      decided_by_name: null,
      created_at: '2026-12-10T01:00:00.000Z',
      updated_at: '2026-12-10T02:00:00.000Z',
    },
    {
      id: 2,
      rec_code: 'REC-002',
      dedup_key: 'tender_compliance:atex:def',
      rec_type: 'tender_compliance',
      priority: 'P0',
      title: '招标认证缺口响应：ATEX 合规攻关',
      rationale: '重点石化招标明确要求 ATEX 防护认证，本库尚无有效证书。',
      recommended_action: '在对应在研项目下创建合规攻关任务。',
      product_line: 'IM',
      target_model_or_sap: null,
      confidence_score: 88,
      signal_count: 1,
      evidence_json: [
        {
          section: 'tenders',
          entityId: 'TND-1',
          title: '石化厂区防护光学检测招标',
          url: 'https://insights.example.com/tenders/TND-1',
          publishedAt: '2026-12-07T00:00:00.000Z',
        },
      ],
      comparison_json: null,
      status: 'open',
      snooze_until: null,
      decision_reason: null,
      converted_target_type: null,
      converted_target_id: null,
      converted_target_code: null,
      lock_version: 1,
      decided_by_user_id: null,
      decided_by_name: null,
      created_at: '2026-12-10T01:00:00.000Z',
      updated_at: '2026-12-10T02:00:00.000Z',
    },
    {
      id: 3,
      rec_code: 'REC-003',
      dedup_key: 'new_charter:storage:ghi',
      rec_type: 'new_charter',
      priority: 'P1',
      title: '新产品立项建议：储能热失控光学预警整机',
      rationale: '储能行业高频招标，本库尚无 FERT 成品覆盖。',
      recommended_action: '创建单页商业论证草稿。',
      product_line: 'IM',
      target_model_or_sap: null,
      confidence_score: 84,
      signal_count: 3,
      evidence_json: [
        {
          section: 'tenders',
          entityId: 'TND-9',
          title: '储能电站光学监测采购',
          url: null,
          publishedAt: '2026-12-06T00:00:00.000Z',
        },
      ],
      comparison_json: null,
      status: 'adopted',
      snooze_until: null,
      decision_reason: '已采纳并一键转化为商业论证草稿 BC-REC-003',
      converted_target_type: 'business_case',
      converted_target_id: 77,
      converted_target_code: 'BC-REC-003',
      lock_version: 3,
      decided_by_user_id: '20',
      decided_by_name: '研发架构师',
      created_at: '2026-12-09T01:00:00.000Z',
      updated_at: '2026-12-10T03:00:00.000Z',
    },
  ];
}

function makeMockApi(overrides: Partial<InsightActionsApiClient> = {}): InsightActionsApiClient {
  const all = makeFixtureRecs();
  const listResp: InsightRecListResponse = {
    rows: all,
    total: all.length,
    page: 1,
    pageSize: 50,
    countsByType: { new_charter: 1, product_upgrade: 1, tech_preresearch: 0, tender_compliance: 1 },
    countsByStatus: { open: 2, adopted: 1, snoozed: 0, dismissed: 0 },
  };
  const syncResp: InsightSyncStatusResponse = {
    configured: true,
    mode: 'live_api',
    endpoint_host: 'insights.example.com',
    allowed_sections: ['news', 'tenders', 'products', 'companies', 'industries', 'applications', 'exhibitions', 'taxonomy'],
    watermarks: [],
    message: '已连接',
  };

  return {
    listRecs: vi.fn(async () => listResp),
    getStats: vi.fn(async () => ({
      total: 3,
      openCount: 2,
      adoptedCount: 1,
      snoozedCount: 0,
      dismissedCount: 0,
      p0OpenCount: 2,
      adoptionRatePct: 100,
      countsByType: listResp.countsByType,
      countsByStatus: listResp.countsByStatus,
      countsByPriority: { P0: 2, P1: 1, P2: 0 },
    })),
    getSyncStatus: vi.fn(async () => syncResp),
    generateRecs: vi.fn(async () => ({
      configured: true,
      mode: 'live_api' as const,
      endpoint_host: 'insights.example.com',
      created: 1,
      updated: 0,
      skipped: 2,
      reopened: 0,
      totalGenerated: 3,
      recommendations: all,
      message: '已扫描生成 3 条建议',
    })),
    adoptConvert: vi.fn(async (input) => {
      const targetType = input.id === 2 ? ('ipd_task' as const) : ('requirement' as const);
      return {
        recommendation: {
          ...all[0]!,
          id: input.id,
          status: 'adopted' as const,
          converted_target_type: targetType,
          converted_target_id: 901,
          converted_target_code: input.id === 2 ? 'TSK-001' : 'RTM-001',
        },
        target_type: targetType,
        target_id: 901,
        target_code: input.id === 2 ? 'TSK-001' : 'RTM-001',
        target_record: {},
      };
    }),
    snoozeRec: vi.fn(async () => ({ ...all[0]!, status: 'snoozed' as const })),
    dismissRec: vi.fn(async () => ({ ...all[0]!, status: 'dismissed' as const })),
    reopenRec: vi.fn(async () => ({ ...all[0]!, status: 'open' as const })),
    ...overrides,
  };
}

describe('InsightRecommendationsPanel — UI Guardrails & Interactive Flows', () => {
  it('enforces zero antd imports, zero colored border-left stripes, and at most one theme primary button', async () => {
    const clientDir = path.resolve(__dirname, '../src/client/insight-actions');
    const files = fs.readdirSync(clientDir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    for (const file of files) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content).not.toMatch(/from\s+['"]antd['"]/);
      expect(content).not.toMatch(/borderLeft|border-left/i);
    }

    const api = makeMockApi();
    await act(async () => {
      root.render(React.createElement(InsightRecommendationsPanel, { api }));
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    const primaryButtons = buttons.filter(
      (b) => b.getAttribute('data-slot') === 'button' && b.getAttribute('data-variant') === 'default',
    );
    expect(primaryButtons).toHaveLength(1);
    expect(primaryButtons[0]?.getAttribute('data-testid')).toBe('btn-generate-recs');
    expect(container.querySelector('[data-slot="collection-view"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="filter-bar"]')).toBeNull();
    const viewButtons = Array.from(container.querySelectorAll('[data-slot="saved-views-bar"] .sw-rc-view-strip button'));
    expect(viewButtons).toHaveLength(5);
    for (const btn of viewButtons) {
      const labelText = btn.querySelector('span[title]')?.getAttribute('title') ?? '';
      expect(labelText.length).toBeGreaterThan(0);
      expect(labelText.length).toBeLessThanOrEqual(5);
    }
  });

  it('renders connection status, runs scan, filters by type/status, expands evidence, and executes adopt/snooze/dismiss', async () => {
    const api = makeMockApi();
    const toasts: string[] = [];

    await act(async () => {
      root.render(
        React.createElement(InsightRecommendationsPanel, {
          api,
          projects: [{ id: 'PRJ-IM-2026', name: '防护光学成像仪' }],
          onToast: (m) => toasts.push(m),
        }),
      );
    });

    expect(container.querySelector('[data-testid="sync-connection-status"]')?.textContent).toContain(
      'insights.example.com',
    );
    expect(container.querySelector('[data-testid="adopted-tracker-3"]')?.textContent).toContain(
      'BC-REC-003',
    );

    // Click primary scan CTA
    const scanBtn = container.querySelector('[data-testid="btn-generate-recs"]') as HTMLButtonElement;
    await act(async () => {
      scanBtn.click();
    });
    expect(api.generateRecs).toHaveBeenCalledTimes(1);
    expect(toasts.some((m) => m.includes('已扫描生成'))).toBe(true);

    // Expand evidence list
    const evBtn = container.querySelector('[data-testid="btn-toggle-evidence-1"]') as HTMLButtonElement;
    await act(async () => {
      evBtn.click();
    });
    const evList = container.querySelector('[data-testid="evidence-list-1"]');
    expect(evList?.textContent).toContain('Rival UltraCam 256');
    expect(evList?.textContent).toContain('内部摘要引用 ref:01234567');
    expect(evList?.querySelectorAll('a')).toHaveLength(1);
    expect(evList?.querySelector('a')?.textContent).toContain('洞察详情');
    expect(evList?.querySelector('a')?.getAttribute('href')).toBe(
      'https://insights.example.com/products/models/PRD-1',
    );

    // Adopt product_upgrade card #1
    const adopt1 = container.querySelector('[data-testid="btn-adopt-1"]') as HTMLButtonElement;
    await act(async () => {
      adopt1.click();
    });
    expect(api.adoptConvert).toHaveBeenCalledWith({
      id: 1,
      expected_lock_version: 2,
      project_id: undefined,
    });

    const adopt2 = container.querySelector('[data-testid="btn-adopt-2"]') as HTMLButtonElement;
    const projectSelect = container.querySelector<HTMLButtonElement>('[data-testid="select-project-2"]')!;
    expect((await inspectOptions(projectSelect)).length).toBeGreaterThan(1);
    expect(projectSelect.dataset.value).toBe('');
    expect(adopt2.disabled).toBe(true);
    expect(container.textContent).toContain('请先选择关联项目');
    await act(async () => adopt2.click());
    expect(api.adoptConvert).toHaveBeenCalledTimes(1);
    await chooseOption(projectSelect, 'PRJ-IM-2026');
    expect(adopt2.disabled).toBe(false);
    expect(container.textContent).toContain('目标项目：');
    await act(async () => adopt2.click());
    expect(api.adoptConvert).toHaveBeenCalledWith({
      id: 2,
      expected_lock_version: 1,
      project_id: 'PRJ-IM-2026',
    });

    // Snooze 30 days
    const snooze1 = container.querySelector('[data-testid="btn-snooze-1"]') as HTMLButtonElement;
    await act(async () => {
      snooze1.click();
    });
    expect(api.snoozeRec).toHaveBeenCalledWith({ id: 1, expected_lock_version: 2, days: 30 });

    // Dismiss with reason
    const dismissOpen = container.querySelector('[data-testid="btn-dismiss-open-1"]') as HTMLButtonElement;
    await act(async () => {
      dismissOpen.click();
    });
    const reasonInput = container.querySelector('[data-testid="input-dismiss-reason-1"]') as HTMLInputElement;
    setNativeValue(reasonInput, '当前季度不纳入排期');
    const confirmDismiss = container.querySelector('[data-testid="btn-dismiss-confirm-1"]') as HTMLButtonElement;
    await act(async () => {
      confirmDismiss.click();
    });
    expect(api.dismissRec).toHaveBeenCalledWith({
      id: 1,
      expected_lock_version: 2,
      decision_reason: '当前季度不纳入排期',
    });

    // Filter by type via solid-1px WorkbenchFacetedFilter ("建议类型")
    const typeFilterTrigger = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('建议类型'),
    )!;
    expect(typeFilterTrigger).toBeTruthy();
    await act(async () => {
      typeFilterTrigger.click();
    });
    const charterOption = Array.from(document.querySelectorAll<HTMLElement>('[role="option"], [cmdk-item], button')).find(
      (el) => el.textContent?.includes('新产品立项'),
    )!;
    expect(charterOption).toBeTruthy();
    await act(async () => {
      charterOption.click();
    });
    expect(api.listRecs).toHaveBeenLastCalledWith(
      expect.objectContaining({ rec_type: 'new_charter', status: 'open' }),
    );

    // Switch SavedViewsBar preset to 已采纳闭环 and 全部建议
    const adoptedViewBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] .sw-rc-view-strip button'),
    ).find((btn) => btn.textContent?.includes('已采纳闭环'))!;
    expect(adoptedViewBtn).toBeTruthy();
    await act(async () => {
      adoptedViewBtn.click();
    });
    expect(api.listRecs).toHaveBeenLastCalledWith(
      expect.objectContaining({ rec_type: 'ALL', status: 'adopted' }),
    );

    const allViewBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[data-slot="saved-views-bar"] .sw-rc-view-strip button'),
    ).find((btn) => btn.textContent?.includes('全部建议'))!;
    expect(allViewBtn).toBeTruthy();
    await act(async () => {
      allViewBtn.click();
    });
    expect(api.listRecs).toHaveBeenLastCalledWith(
      expect.objectContaining({ rec_type: 'ALL', status: 'ALL' }),
    );
  });

  it('keeps cards while filtering, ignores inverted responses, and offers direct or copy actions for conversions', async () => {
    const initial = await makeMockApi().listRecs({});
    const pending = new Map<string, (data: InsightRecListResponse) => void>();
    const api = makeMockApi({
      listRecs: vi.fn<InsightActionsApiClient['listRecs']>((filter) => filter?.q
        ? new Promise<InsightRecListResponse>((resolve) => pending.set(filter.q!, resolve))
        : Promise.resolve(initial)),
      getSyncStatus: vi.fn(async () => { throw new Error('同步状态离线'); }),
    });
    await act(async () => root.render(<InsightRecommendationsPanel api={api} />));
    const list = container.querySelector('[aria-label="行动建议列表"]')!;
    expect(list.querySelector('[data-testid="rec-card-1"]')).toBeTruthy();
    const search = within(container).getByRole('searchbox', { name: '搜索建议' }) as HTMLInputElement;
    setNativeValue(search, '早');
    setNativeValue(search, '晚');
    expect(list.getAttribute('aria-busy')).toBe('true');
    expect(list.querySelector('[data-testid="rec-card-1"]')).toBeTruthy();
    expect(api.getSyncStatus).toHaveBeenCalledTimes(1);
    const adopted = { ...initial.rows[0]!, status: 'adopted' as const, converted_target_id: 5 };
    await act(async () => pending.get('晚')!({ ...initial, rows: [
      { ...adopted, converted_target_type: 'requirement', converted_target_code: 'RTM-QA/1' },
      { ...adopted, id: 501, converted_target_type: 'business_case', converted_target_code: 'BC-QA-1' },
    ] }));
    await act(async () => pending.get('早')!({ ...initial, rows: [] }));
    expect(list.getAttribute('aria-busy')).toBe('false');
    expect(list.querySelector('a[href="#plm/quality?subTab=rtm&reqNo=RTM-QA%2F1"]')?.textContent).toBe('打开单据');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      const copy = Array.from(list.querySelectorAll('button')).find((button) => button.textContent === '复制单号')!;
      await act(async () => copy.click());
      expect(writeText).toHaveBeenCalledWith('BC-QA-1');
      expect(list.querySelector('[role="status"]')?.textContent).toBe('已复制单号');
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('shows local_signals_only indicator and triggers reopen on snoozed recommendations', async () => {
    const snoozedRec: InsightRecommendationRecord = {
      ...makeFixtureRecs()[0]!,
      id: 9,
      status: 'snoozed',
      snooze_until: '2027-01-10T00:00:00.000Z',
      decision_reason: '暂缓 30 天复审',
      lock_version: 4,
    };
    const api = makeMockApi({
      getSyncStatus: vi.fn(async () => ({
        configured: false,
        mode: 'local_signals_only' as const,
        endpoint_host: null,
        allowed_sections: [
          'news',
          'tenders',
          'products',
          'companies',
          'industries',
          'applications',
          'exhibitions',
          'taxonomy',
        ] as const,
        watermarks: [],
        message: '仅本地情报模式',
      })),
      listRecs: vi.fn(async () => ({
        rows: [snoozedRec],
        total: 1,
        page: 1,
        pageSize: 50,
        countsByType: { new_charter: 0, product_upgrade: 1, tech_preresearch: 0, tender_compliance: 0 },
        countsByStatus: { open: 0, adopted: 0, snoozed: 1, dismissed: 0 },
      })),
    });

    await act(async () => {
      root.render(React.createElement(InsightRecommendationsPanel, { api }));
    });

    expect(container.querySelector('[data-testid="sync-connection-status"]')?.textContent).toContain(
      '仅本地情报模式',
    );
    const reopenBtn = container.querySelector('[data-testid="btn-reopen-9"]') as HTMLButtonElement;
    expect(reopenBtn).not.toBeNull();
    await act(async () => {
      reopenBtn.click();
    });
    expect(api.reopenRec).toHaveBeenCalledWith({ id: 9, expected_lock_version: 4 });
  });

  it('routes requests through injected NocoBase APIClient via setInsightActionsApiClient', async () => {
    const requestMock = vi.fn(async () => ({ data: { total: 0, openCount: 0 } }));
    setInsightActionsApiClient({ request: requestMock } as any);
    const api = createInsightActionsApi();
    await api.getStats();
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:insightRecStats', method: 'get' }),
    );
  });
});
