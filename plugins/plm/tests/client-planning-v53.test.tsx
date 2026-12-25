// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { clearSwrCache } from '../src/client/api/routeCache';
import { IdeaPool, riceScore } from '../src/client/insight-actions/IdeaPool';
import { PlanBusinessCaseView, PlanPortfolioView, PlanRoadmapView } from '../src/client/product-hub/productHubBundle';
import { quarterlyLoad, releaseQuarter } from '../src/client/product-hub/PlanningSchedules';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';

afterEach(() => { cleanup(); clearSwrCache(); });

function mount(role: string, child: React.ReactNode) {
  const initialProfile = { userId: '7', roles: [role], ...computeWorkbenchCapabilities([role], { rolesVerifiedFromDb: true }) };
  return render(<AccessControlProvider initialProfile={initialProfile}>{child}</AccessControlProvider>);
}

function client(actions: Record<string, unknown>) {
  return { request: vi.fn(async ({ url }: { url: string; data?: unknown }) =>
    ({ data: { data: actions[url.split(':')[1]] ?? { items: [] } } })) };
}

function tab(name: string) {
  const trigger = screen.getByRole('tab', { name });
  expect(trigger.querySelector('svg')).toBeNull();
  fireEvent.click(trigger);
}

describe('v5.3 planning', () => {
  it('keeps old reconciliation bookmarks in the product catalog and preserves the idea deep link', () => {
    for (const loc of [
      { pathname: '/rd/insights/issues' }, { pathname: '/rd/insights', search: '?tab=issues' },
      { pathname: '/rd/plan/insights/issues' }, { pathname: '/rd/plan/insights', search: '?tab=issues' },
      { pathname: '/rd/biz/products', search: '?tab=issues' }, { pathname: '/rd-workbench', hash: '#insights?tab=issues' },
    ]) {
      expect(readInitialRoute(undefined, { hash: '', ...loc })).toMatchObject({ nav: 'biz-products', queryParams: { tab: 'issues' } });
    }
    for (const tab of ['ideas', 'requirements']) {
      for (const base of ['/rd/insights', '/rd/plan/insights']) {
        for (const loc of [{ pathname: base, search: '?tab=' + tab }, { pathname: base + '/' + tab }]) {
          expect(readInitialRoute(undefined, { hash: '', ...loc })).toMatchObject({ nav: 'insights', queryParams: { tab } });
        }
      }
    }
  });

  it('validates RICE, flags normalized duplicates and creates a base draft from a requirement', async () => {
    const values = { reach: '80', impact: '2', confidence: '50', effort: '4' };
    expect(riceScore(values)).toBe(20);
    for (const patch of [{ effort: '0' }, { reach: '' }, { confidence: '110' }]) expect(riceScore({ ...values, ...patch })).toBeNull();
    const api = client({ ipdRequirementsList: { items: [
      { id: 1, reqCode: 'R1', title: 'Edge A' }, { id: 2, reqCode: 'R2', title: 'edge-a' },
    ] } });
    mount('planning_editor', <IdeaPool apiClient={api as any} />);
    expect(await screen.findByText(/请核对 R2/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole('button', { name: '转商业论证' })[0]);
    await screen.findByText(/已建待测算草稿/);
    expect(api.request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:businessCaseCreate',
      data: expect.objectContaining({ project_code: 'REQ-1', status: 'draft', scenario: 'base' }),
    }));
  });

  it('isolates engineer SPAN and capacity from all commercial endpoints, including explicit true props', async () => {
    const api = client({ productCatalogList: { items: [], productLines: [], financialsRestricted: true } });
    const { unmount } = mount('rd_member', <PlanPortfolioView apiClient={api as any} canViewBusinessFinancials />);
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['组合矩阵', 'SPAN分析', '资源平衡']);
    tab('SPAN分析');
    await screen.findByText('增长投资');
    expect(document.querySelector('[data-financials-restricted="true"]')).toBeTruthy();
    expect(document.querySelector('[data-span-bubble]')).toBeNull();
    tab('资源平衡');
    await waitFor(() => {
      const grid = document.querySelector('[data-slot="collection-grid-list"]');
      expect(grid).toBeTruthy();
      expect(grid!.querySelectorAll('[role="row"][row-id]')).toHaveLength(7);
      expect(grid!.querySelectorAll('[role="gridcell"]')).toHaveLength(35);
      expect(grid!.querySelectorAll('[data-dept-rowheader]')).toHaveLength(7);
    });
    unmount();
    mount('rd_member', <PlanBusinessCaseView apiClient={api as any} canViewBusinessFinancials />);
    tab('财务测算');
    tab('立项评审');
    expect(screen.getByText('仅经营/规划/管理角色可见')).toBeTruthy();
    expect(api.request.mock.calls.map(([cfg]) => cfg.url)).toEqual(['plmWorkbench:productCatalogList', 'plmWorkbench:capacityHeatmap']);
  });

  it('uses hour-weighted utilization, retains monthly overloads and never fills missing budget', () => {
    const cells = [1, 2, 3].map(m => ({ yearMonth: '2027-0' + m, totalDemandHours: 168,
      availableHours: m === 1 ? 100 : 202, budgetConfigured: true, isOverloaded: m === 1 }));
    expect(quarterlyLoad(cells as any, 2027, 1)).toMatchObject({ demand: 1, capacity: 1, pct: 100, peaks: ['2027-01'] });
    cells[0].budgetConfigured = false;
    expect(quarterlyLoad(cells as any, 2027, 1).pct).toBeUndefined();
    expect(quarterlyLoad(cells as any, 2027, 2).demand).toBeUndefined();
  });

  it('renders live generation delays, TRL gaps and baseline slip with exact large ids', async () => {
    expect(releaseQuarter(null)).toBe('待排期');
    const id = '9007199254740993';
    const api = client({
      productCatalogList: { items: [{ id: 1, product_code: 'EL', display_name: '可测产品', planning_line_code: 'EL',
        lifecycle_kind: 'formal', lifecycle_stage: 'on_sale' }] },
      productVersionsList: { items: [{ id: 8, product_id: 1, version_code: 'V2.1', version_track: 'on_sale',
        launch_date: '2026-04-03', target_ga_date: '2026-03-30' }] },
      planningBundle: { sourceStatus: 'live', techDomains: [{ id: 'TD-CHIP', techs: [{ id: 'ADC', name: '转换器', hist: ['TRL 3'] }] }] },
      techTrlList: { items: [{ id: 1, techCode: 'ADC', currentTrl: 5, targetTrlForNpi: 7 }] },
      scheduleBaselinesList: { items: [{ id, projectId: id, baselineTag: 'V1' }] },
      scheduleBaselineCompare: { baseline: { id }, nodes: [{ nodeKey: 'ga', nodeName: '发布', slipDays: 9 }] },
    });
    mount('rd_member', <PlanRoadmapView apiClient={api as any} />);
    await screen.findByText(/延期 · 原定 2026 Q1/);
    expect(screen.getByText(/Gen2 V2.1/)).toBeTruthy();
    tab('技术路标');
    await screen.findByText('缺口 2 级');
    tab('基线对比');
    await screen.findByText('延期 9 天');
    expect(api.request).toHaveBeenCalledWith(expect.objectContaining({ params: { projectId: id, baselineId: id } }));
  });

  it('keeps referral revenue separate in all scenarios and opens the linked CDCP gate', async () => {
    const api = client({
      businessCasesList: { items: [{ id: 3, project_code: 'CASE-3', project_work_item_id: 'NAT-ABC',
        scenario: 'base', rd_capex_k: 2, rd_opex_k: 1, discount_rate_pct: 10, title: '方案',
        yearly_plan_json: [1, 2, 3].map(year => ({ year, units: 100, asp: 1000, unitCost: 500, opexK: 10 })),
        status: 'draft', irr_pct: null, gross_margin_pct: 50, npv_k: 100, payback_months: null }] },
      bizOverviewSummary: { financialsRestricted: false, proLeadAssistRevenueK: 9876 },
      ipdReviewFlowsList: { items: [{ projectId: 'NAT-ABC', nodeKey: 'gate_cdcp', status: 'done' }] },
    });
    const open = vi.fn();
    mount('admin', <PlanBusinessCaseView apiClient={api as any} onOpenProjectReview={open} />);
    tab('财务测算');
    await screen.findByText(/三年核心收入 300 .*净现金流 117/);
    await waitFor(() => expect(screen.getByText(/专业设备导流辅助收入/).textContent).not.toContain('未接入'));
    fireEvent.click(screen.getByRole('button', { name: '保守 0.7×' }));
    expect(screen.getByText(/三年核心收入 210 .*净现金流 72/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '乐观 1.3×' }));
    expect(screen.getByText(/三年核心收入 390 .*净现金流 162/)).toBeTruthy();
    tab('立项评审');
    fireEvent.click(await screen.findByRole('button', { name: '打开 CDCP 评审' }));
    expect(open).toHaveBeenCalledWith('NAT-ABC', 'gate_cdcp');
  });
});
