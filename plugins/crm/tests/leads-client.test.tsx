import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { LeadAnalyticsSummary, LeadRecord } from '../src/shared/leads';
import type { LeadsClientApi } from '../src/client/leads-api';
import { LeadsPage } from '../src/client/LeadsPage';

const makeLead = (overrides: Partial<LeadRecord> = {}): LeadRecord => ({
  id: '101',
  lead_code: 'LD-TEST-101',
  phone_normalized: null,
  phone_display: '139****0001',
  company_name: '星辰精密仪器有限公司',
  company_verified: false,
  terminal_company: '星辰精密仪器有限公司',
  caller_company: null,
  is_channel_proxy: false,
  brand_or_model_specified: false,
  contact_name: '张工',
  requirement: '需要高频传感器测试方案',
  product_line: 'alpha',
  model_hint: 'SW-500',
  region_code: 'east',
  department: 'sales',
  team_id: 'A',
  source: '电话询盘',
  field_sources: { company_name: 'manual' },
  registry_status: 'verified',
  registry_snapshot: null,
  score_grade: 'A',
  score_total: 75,
  score_factors: [
    { key: 'scale', label: '客户规模', score: 20, maxScore: 30, basis: '中型企业' },
    { key: 'model_match', label: '型号匹配', score: 30, maxScore: 30, basis: '型号精确匹配主营产品线' },
  ],
  status: 'pending_triage',
  stage: 'awaiting_first_call',
  owner_id: null,
  owner_locked: false,
  leader_id: null,
  routed_owner_id: '30',
  route_reason: '命中分派规则 R-EAST-ALPHA',
  route_conflict: false,
  next_action: '确认测试样机参数',
  next_action_at: null,
  external_code: null,
  converted_account_id: null,
  converted_deal_id: null,
  attachments: [],
  assigned_at: null,
  first_followup_at: null,
  created_by: '10',
  created_at: '2026-12-20T08:00:00Z',
  updated_at: '2026-12-20T08:00:00Z',
  version: 1,
  overdue_48h: false,
  overdue_working_hours: 0,
  ...overrides,
});

const emptyAnalytics: LeadAnalyticsSummary = {
  total: 0,
  pendingTriage: 0,
  pendingDispatch: 0,
  assigned: 0,
  converted: 0,
  overdueCount: 0,
  byOwner: [],
  overdueBuckets: [
    { key: 'gt_48h', label: '超 48 工作小时', count: 0 },
    { key: 'gt_72h', label: '超 72 工作小时', count: 0 },
  ],
};

function stubApi(): LeadsClientApi {
  return {
    list: vi.fn(async () => ({ items: [], analytics: emptyAnalytics, conversionReady: false })),
    getDetail: vi.fn(async () => ({ lead: makeLead(), timeline: [], conversionReady: false })),
    dedup: vi.fn(async () => ({ phoneNormalized: null, blocked: false, reviewRequired: false, recommendedOwnerId: null, matches: [] })),
    create: vi.fn(async () => ({ created: true, lead: makeLead() })),
    marketConfirm: vi.fn(async () => ({ lead: makeLead({ status: 'pending_dispatch' }) })),
    bulkMarketConfirm: vi.fn(async ({ leadIds }) => ({ processed: leadIds.length, succeeded: leadIds, failed: [] })),
    leaderReassign: vi.fn(async () => ({ lead: makeLead({ status: 'assigned', owner_id: '30' }) })),
    updateStage: vi.fn(async () => ({ lead: makeLead({ stage: 'contacting', version: 2 }), gentleHint: null })),
    convertToDeal: vi.fn(async () => ({ converted: true, lead: makeLead({ status: 'converted', stage: 'converted' }), accountId: '1', dealId: '2' })),
  };
}

describe('LeadsPage UI rendering & four states', () => {
  it('renders the exact five columns, inline create strip, and no 11px micro pills', () => {
    const lead = makeLead({ overdue_48h: true, overdue_working_hours: 52 });
    const html = renderToStaticMarkup(
      <LeadsPage
        api={stubApi()}
        initialState={{
          loading: false,
          items: [lead],
          analytics: { ...emptyAnalytics, total: 1, pendingTriage: 1, overdueCount: 1 },
          conversionReady: false,
        }}
      />,
    );

    // 5 columns exact headers (no parenthetical instructions)
    for (const header of ['线索与公司', '意向评分', '下次动作', '渠道来源', '当前状态']) {
      expect(html).toContain(header);
    }
    expect(html).toContain('LD-TEST-101');
    expect(html).toContain('星辰精密仪器有限公司');
    expect(html).toContain('75 分');
    expect(html).toContain('电话询盘');
    expect(html).toContain('待分拣');
    expect(html).toContain('新建线索');
    expect(html).toContain('阶段看板');
    expect(html).toContain('洞察抽屉');
    expect(html).not.toContain('font-size:11px');
  });

  it('renders all four fallback states: loading, empty, error, forbidden', () => {
    const loadingHtml = renderToStaticMarkup(
      <LeadsPage api={stubApi()} initialState={{ loading: true, items: [], analytics: emptyAnalytics }} />,
    );
    expect(loadingHtml).toContain('正在加载线索列表');

    const emptyHtml = renderToStaticMarkup(
      <LeadsPage api={stubApi()} initialState={{ loading: false, items: [], analytics: emptyAnalytics }} />,
    );
    expect(emptyHtml).toContain('暂无线索记录');

    const errorHtml = renderToStaticMarkup(
      <LeadsPage
        api={stubApi()}
        initialState={{ loading: false, items: [], analytics: emptyAnalytics, error: '网络连接异常，请稍后重试' }}
      />,
    );
    expect(errorHtml).toContain('网络连接异常');
    expect(errorHtml).toContain('重新加载');

    const forbiddenHtml = renderToStaticMarkup(
      <LeadsPage api={stubApi()} initialState={{ loading: false, forbidden: true }} />,
    );
    expect(forbiddenHtml).toContain('访问权限');
    expect(forbiddenHtml).not.toMatch(/HTTP\s*403|403 Forbidden/i);
  });
});
