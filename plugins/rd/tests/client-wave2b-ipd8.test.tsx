// @vitest-environment jsdom
import { inspectOptions } from './rd-select';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RD_GOVERNANCE_ROLES, RD_SHELL_DOMAIN } from '../src/shared/shell-domain';
import { resolveNavItemPath } from '../src/client/api/prefetch';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { legacyRdTarget, readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';
import { ProductsDirectoryView } from '../src/client/product-hub/ProductsDirectoryView';
import { InsightsView } from '../src/client/components/InsightsView';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { ProjectsView } from '../src/client/components/ProjectsView';
import {
  buildStageSteps,
  PROJECT_DETAIL_STAGES,
  PROJECT_DETAIL_TABS,
} from '../src/client/components/projectDetailModel';
import {
  RequirementsView,
  RisksView,
  ScheduleView,
  ReviewsView,
} from '../src/client/ipd-ops/ipdWave2bBundle';
import {
  TasksWbsView,
  TimesheetView,
  UnifiedIssuesView,
} from '../src/client/ipd-ops/index';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { clearSwrCache } from '../src/client/api/routeCache';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import type { WorkflowBand, WorkflowNode } from '../src/shared/types';
import type {
  IpdRequirementListResponse,
  IpdReviewCriteriaListResponse,
  IpdReviewFlowsListResponse,
  IpdRiskListResponse,
  IpdScheduleWeeklyLoadResponse,
} from '../src/shared/ipd-ops/wave2a';

const mockHost = vi.hoisted(() => ({
  client: null as null | { request: ReturnType<typeof vi.fn> },
  userId: '101',
}));

vi.mock('@nocobase/client', () => ({
  useAPIClient: () => mockHost.client,
  useCurrentUserContext: () => ({ data: { data: { id: mockHost.userId } } }),
}));

beforeEach(() => {
  clearSwrCache();
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
  injectAllWorkbenchApiClients(null);
  clearSwrCache();
  mockHost.client = null;
  window.localStorage.removeItem('NOCOBASE_TOKEN');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Product Workbench navigation, governance and IPD modules', () => {
  it('resolves all 22 sidebar prefetch paths to their shell destinations', () => {
    const items = NAV_GROUPS.flatMap(group => group.items);
    expect(items).toHaveLength(22);
    expect(items.map(resolveNavItemPath)).toEqual(
      RD_SHELL_DOMAIN.menus.flatMap(group => group.children.map(child => child.path)),
    );
    for (const item of items) {
      const pathname = resolveNavItemPath(item)!;
      const route = readInitialRoute(undefined, { pathname, hash: '' });
      expect(route.nav, pathname).toBe(item.navKey);
      expect(route.plmTab, pathname).toBe(item.plmTab);
    }
  });

  it('preserves bookmarked planning, product and part destinations', () => {
    const route = (pathname: string) => readInitialRoute(undefined, { pathname, hash: '' });
    expect(route('/rd/plan').nav).toBe('plan-roadmap');
    expect(route('/rd/products/EL-Mic%2B1')).toEqual(route('/rd/biz/products/EL-Mic%2B1'));
    expect(route('/rd/biz/products/EL-Mic%2B1').productDetailId).toBe('EL-Mic+1');
    expect(route('/rd/plm/parts/Sap-001%2B').partSapCode).toBe('Sap-001+');
  });

  it('enforces 4-group Product Workbench navigation (all groups expanded) and governance settings', () => {
    expect(RD_SHELL_DOMAIN.menus).toHaveLength(4);
    expect(RD_SHELL_DOMAIN.menus.map((m) => [m.key, m.label])).toEqual([
      ['biz', '经营增长'],
      ['plan', '产品规划'],
      ['dev', '研发项目'],
      ['eng', '工程数据'],
    ]);
    const [bizMenu, planMenu, devMenu, engMenu] = RD_SHELL_DOMAIN.menus;
    expect('defaultCollapsed' in bizMenu!).toBe(false);
    expect('defaultCollapsed' in planMenu!).toBe(false);
    expect('defaultCollapsed' in devMenu!).toBe(false);
    expect('defaultCollapsed' in engMenu!).toBe(false);

    expect(bizMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['biz-overview', '经营总览', '/rd/biz/overview'],
      ['biz-products', '产品目录', '/rd/biz/products'],
      ['biz-growth', '上市增长', '/rd/biz/growth'],
    ]);
    expect(planMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['insights', '机会洞察', '/rd/plan/insights'],
      ['plan-portfolio', '投资组合', '/rd/plan/portfolio'],
      ['plan-roadmap', '产品路标', '/rd/plan/roadmap'],
      ['plan-business-case', '商业论证', '/rd/plan/business-case'],
    ]);
    expect(devMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['projects', '项目清单', '/rd/ipd/projects'],
      ['tasks', '研发任务', '/rd/ipd/tasks'],
      ['risks', '项目风险', '/rd/ipd/risks'],
      ['issues', '问题缺陷', '/rd/ipd/issues'],
      ['tests', '测试验证', '/rd/ipd/tests'],
      ['reviews', '阶段评审', '/rd/ipd/reviews'],
      ['schedule', '人员排期', '/rd/ipd/schedule'],
      ['timesheet', '研发工时', '/rd/ipd/timesheet'],
    ]);
    expect(engMenu!.children.map((c) => [c.key, c.label, c.path])).toEqual([
      ['plm-parts', '物料器件', '/rd/plm/parts'],
      ['plm-bom', '工程BOM', '/rd/plm/bom'],
      ['plm-cad', '受控图档', '/rd/plm/docs'],
      ['plm-ecn', '工程变更', '/rd/plm/changes'],
      ['eng-prototypes', '样机试制', '/rd/eng/prototypes'],
      ['eng-certs', '合规认证', '/rd/eng/certs'],
      ['eng-reuse', '平台复用', '/rd/eng/reuse'],
    ]);

    expect(RD_SHELL_DOMAIN.settings.map((s) => [s.key, s.label, s.path, s.section, s.icon])).toEqual([
      ['mcp', 'MCP 接入', '/rd/settings/mcp', 'tools', 'key'],
      ['overview', '系统蓝图', '/rd/overview', 'tools', 'map'],
      ['admin', '工作台管理', '/rd/admin', 'admin', 'shield'],
    ]);
    expect(RD_SHELL_DOMAIN.settings[2]).toMatchObject({
      meta: '4 项', consolidatesSystemKeys: ['audit'], requiredRoles: [...RD_GOVERNANCE_ROLES],
    });
    expect(RD_SHELL_DOMAIN.settings.map(s => resolveNavItemPath({ ...s, id: s.key, navKey: s.key })))
      .toEqual(RD_SHELL_DOMAIN.settings.map(s => s.path));

    // Legacy zero-404 redirects & canonical v5.3 routes
    expect(legacyRdTarget('/rd/insights/sunset')).toBe('/rd/admin?tab=sunset');
    expect(legacyRdTarget('/rd/insights/escalation')).toBe('/rd/admin?tab=escalation');
    expect(legacyRdTarget('/rd/insights/issues')).toBe('/rd/plan/insights?tab=issues');
    expect(legacyRdTarget('/rd/insights/requirements')).toBe('/rd/plan/insights?tab=requirements');
    expect(legacyRdTarget('/rd/insights/recommendations')).toBe('/rd/plan/insights');
    expect(legacyRdTarget('/rd/insights/intel')).toBe('/rd/plan/insights');
    expect(legacyRdTarget('/rd/gtm')).toBe('/rd/biz/growth');
    expect(legacyRdTarget('/rd/gtm/gtm-launch')).toBe('/rd/biz/growth?tab=launch');
    expect(readInitialRoute(undefined, { pathname: '/rd/insights/intel', hash: '' }).nav).toBe('insights');
    expect(readInitialRoute(undefined, { pathname: '/rd/plan/insights', hash: '' }).nav).toBe('insights');
    expect(readInitialRoute(undefined, { pathname: '/rd/plan/insights', hash: '', search: '?tab=requirements' })).toMatchObject({
      nav: 'insights',
      queryParams: { tab: 'requirements' },
    });
    expect(readInitialRoute(undefined, { pathname: '/rd/ipd/requirements', hash: '' }).nav).toBe('requirements');
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/docs', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'cad' });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/cad', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'cad' });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/changes', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'ecn' });
    expect(readInitialRoute(undefined, { pathname: '/rd/plm/ecn', hash: '' })).toMatchObject({ nav: 'plm', plmTab: 'ecn' });
  });

  it('routes legacy /rd/plm/documents directly to 受控图档 (/rd/plm/docs)', () => {
    const legacy = readInitialRoute(undefined, { pathname: '/rd/plm/documents', hash: '' });
    expect(legacy).toMatchObject({ nav: 'plm', plmTab: 'cad' });
    expect(legacy).toEqual(readInitialRoute(undefined, { pathname: '/rd/plm/docs', hash: '' }));
  });

  it('opens 机会洞察 with 行动建议, adopts a requirement, manages ideas and reconciles in 产品目录', async () => {
    const reqCreateSpy = vi.fn(async (_data?: any) => ({
      data: {
        data: {
          id: 901,
          reqCode: 'REQ-901',
          title: '提升抗噪性能',
          projectId: 'PRJ-01',
          reqLayer: 'product',
          source: '洞察转化',
          priority: 'P1',
          status: '待评审',
          ownerName: '',
          linkedTaskCount: 0,
          sourceSystem: 'native',
          lockVersion: 1,
        },
      },
    }));
    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: any }) => {
        if (cfg.url.includes('ipdRequirementsCreate')) return reqCreateSpy(cfg.data);
        if (cfg.url.includes('insightRecsList')) {
          return {
            data: {
              data: {
                rows: [
                  {
                    id: 501,
                    rec_code: 'REC-501',
                    rec_type: 'product_improvement',
                    title: '提升抗噪性能',
                    rationale: '客户反馈高噪环境信噪比需增强',
                    priority: 'P1',
                    status: 'open',
                    evidence_json: [],
                    linked_project_id: 'PRJ-01',
                    lock_version: 1,
                  },
                ],
                total: 1,
                countsByType: { new_charter: 0, product_improvement: 1, tech_prestudy: 0, bidding_compliance: 0 },
                countsByStatus: { open: 1, snoozed: 0, adopted: 0, dismissed: 0 },
              },
            },
          };
        }
        if (cfg.url.includes('insightSyncStatus')) {
          return { data: { data: { watermarks: [], pendingRecsCount: 1 } } };
        }
        if (cfg.url.includes('productCatalogList')) {
          return { data: { data: {
            items: [], total: 0, productLines: [], unlinkedProjects: [],
            ontologyAvailable: false, planningAvailable: false, financialsRestricted: true,
          } } };
        }
        if (cfg.url.includes('insightsReconcileStatus')) {
          return { data: { data: { inFlight: false, cooldownRemainingSec: 0, lastRun: null } } };
        }
        if (cfg.url.includes('insightsList')) {
          return {
            data: {
              data: {
                summary: { total: 0, openTotal: 0, openP0: 0, openP1: 0, openP0P1: 0, inProgress: 0, verifying: 0, closed: 0, ignored: 0 },
                items: [],
                liveAlerts: [],
              },
            },
          };
        }
        return { data: { data: { items: [], rows: [] } } };
      }),
    };
    mockHost.client = apiClient;
    injectAllWorkbenchApiClients(apiClient as any);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const res = await apiClient.request({ url: String(url) });
      return Response.json(res.data);
    }));

    const { container, rerender } = render(
      <WithWorkbenchRole role="rd_pmo">
        <InsightsView apiClient={apiClient as any} onOpenDrawer={vi.fn()} />
      </WithWorkbenchRole>,
    );

    expect(container.querySelector('.ops-topbar-title')?.textContent).toBe('机会洞察');
    expect(screen.getByRole('tab', { name: '行动建议' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: '创意需求' })).toBeTruthy();
    const adoptBtn = await screen.findByTestId('btn-adopt-req-501');
    expect(adoptBtn.textContent).toContain('采纳转需求');
    await act(async () => {
      fireEvent.click(adoptBtn);
    });
    expect(reqCreateSpy).toHaveBeenCalledWith(expect.objectContaining({
      title: '提升抗噪性能',
      source: '洞察转化',
    }));

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '创意需求' }));
    });
    expect(await screen.findByLabelText('创意需求池')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: '数据对账' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '管理需求' }));
    await waitFor(() => {
      expect(container.querySelector('[data-ipd-view="requirements"]')).toBeTruthy();
    });
    expect(container.querySelectorAll('h1').length).toBeLessThanOrEqual(1);
    expect(container.querySelector('[data-action="new-requirement"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '返回需求池' }));
    expect(await screen.findByLabelText('创意需求池')).toBeTruthy();
    rerender(<WithWorkbenchRole role="rd_pmo">
      <ProductsDirectoryView apiClient={apiClient as any} onOpenProduct={vi.fn()} />
    </WithWorkbenchRole>);
    await act(async () => {
      fireEvent.mouseDown(screen.getByRole('tab', { name: '数据对账' }), { button: 0 });
      fireEvent.click(screen.getByRole('tab', { name: '数据对账' }));
    });
    await waitFor(() => {
      expect(container.querySelector('[data-insights-reconcile-mount="true"]')).toBeTruthy();
    });
    expect(apiClient.request).toHaveBeenCalledWith(expect.objectContaining({ url: 'rdWorkbench:productCatalogList' }));
  });

  function mockGovernanceUser(role: string) {
    window.localStorage.setItem('NOCOBASE_TOKEN', 'test-token');
    mockHost.client = {
      auth: { token: 'test-token', getToken: () => 'test-token' },
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url.includes('auth:check')) {
          return { data: { data: { id: '101', roles: [role] } } };
        }
        if (cfg.url.includes('accessProfileMe')) {
          return { data: { data: { userId: '101', roles: [role], ...computeWorkbenchCapabilities([role]) } } };
        }
        if (cfg.url.includes('snapshot')) {
          return { data: { data: { projects: [], workflows: {}, roadmap: [], today: '2031-04-12' } } };
        }
        if (cfg.url.includes('bizOverviewSummary')) {
          return { data: { data: {
            financialsRestricted: true,
            productPortfolio: { governedProductsTotal: 1, formalCount: 1, candidateCount: 0, authoritativeLinesCount: 1, authoritativeModelsCount: 1 },
            deliveryHealth: { activeProjectsTotal: 1, explicitlyLinkedProjects: 1, unlinkedProjects: 0 },
            qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
          } } };
        }
        if (cfg.url.includes('dataGapRegistryList')) {
          return { data: { data: { items: [], total: 0, summary: { connected: 0, pending_verify: 0, not_connected: 0 }, financialsRestricted: true } } };
        }
        if (cfg.url.includes('feishuSunsetReadiness')) {
          return { data: { checks: [], blockingReasons: [], overallScore: 64, computedAt: '2031-04-12' } };
        }
        return { data: { data: { items: [], total: 0, roleCounts: {}, policySnapshot: { safeDefaultActive: true } } } };
      }),
    } as any;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const res = await mockHost.client!.request({ url: String(url) });
      return Response.json(res.data);
    }));

    return mockHost.client!.request;
  }

  const adminTabs = [
    ['access', '权限成员'], ['audit', '安全审计'], ['sunset', '同步退场'], ['escalation', '催办规则'],
  ] as const;

  it.each(adminTabs)('redirects /rd/%s to its selected admin tab', async (tab, label) => {
    mockGovernanceUser('admin');
    window.history.replaceState(null, '', `/rd/${tab}`);
    render(<RdWorkbenchApp />);
    expect(await screen.findByRole('tab', { name: label, selected: true })).toBeTruthy();
    expect(window.location.pathname + window.location.search).toBe(`/rd/admin?tab=${tab}`);
    expect(readInitialRoute(undefined, { pathname: '/rd-workbench', hash: '#' + tab }))
      .toMatchObject({ nav: 'admin', queryParams: { tab } });
  });

  it('switches all four panels and keeps the active tab in the URL', async () => {
    const request = mockGovernanceUser('rd_builder');
    window.history.replaceState(null, '', '/rd/admin');
    render(<RdWorkbenchApp />);
    const tabs = within(await screen.findByRole('tablist', { name: '工作台管理' }));
    expect(tabs.getAllByRole('tab').map(t => t.textContent)).toEqual(adminTabs.map(([, label]) => label));
    expect(await screen.findByTestId('access-control-panel')).toBeTruthy();
    expect(screen.queryByTestId('access-tab-audit')).toBeNull();
    for (const [key, label] of [...adminTabs.slice(1), adminTabs[0]]) {
      fireEvent.mouseDown(tabs.getByRole('tab', { name: label }), { button: 0 });
      expect(tabs.getByRole('tab', { name: label, selected: true })).toBeTruthy();
      expect(window.location.pathname + window.location.search).toBe(`/rd/admin?tab=${key}`);
      if (key === 'audit') expect(await screen.findByPlaceholderText(/搜索目标标识/)).toBeTruthy();
      if (key === 'sunset') expect(await screen.findByTestId('feishu-sunset-score')).toBeTruthy();
      if (key === 'escalation') expect(await screen.findByTestId('escalation-center-panel')).toBeTruthy();
      if (key === 'access') expect(await screen.findByTestId('access-control-panel')).toBeTruthy();
    }
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'rdWorkbench:accessAuditLogsList' }));
  });

  it('allows PMO governance without granting member or audit data', async () => {
    const request = mockGovernanceUser('rd_pmo');
    window.history.replaceState(null, '', '/rd/admin');
    render(<RdWorkbenchApp />);
    expect(await screen.findByTestId('feishu-sunset-score')).toBeTruthy();
    for (const name of ['权限成员', '安全审计']) {
      fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });
      expect(screen.getByText('仅权限管理员可访问。')).toBeTruthy();
    }
    expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringMatching(/accessMembersList|accessAuditLogsList/) }));
  });

  it('blocks rd_member on the unified page and all four legacy paths with a safe return button', async () => {
    const request = mockGovernanceUser('rd_member');
    for (const target of ['admin', 'access', 'audit', 'sunset', 'escalation']) {
      window.history.replaceState(null, '', `/rd/${target}`);
      const { container, unmount } = render(<RdWorkbenchApp />);
      const blocked = await screen.findByRole('alert');
      expect(blocked.textContent).toContain('无权限访问（403）');
      expect(container.querySelector('[data-governance-forbidden="admin"]')).toBeTruthy();
      expect(container.querySelector('[data-nav-id="admin"], [role="tablist"]')).toBeNull();
      expect(request).not.toHaveBeenCalledWith(expect.objectContaining({
        url: expect.stringMatching(/accessMembersList|accessAuditLogsList|feishuSunset|escalation/i),
      }));
      const returnBtn = container.querySelector<HTMLButtonElement>('[data-governance-return="true"]')!;
      expect(returnBtn).toBeTruthy();
      await act(async () => {
        fireEvent.click(returnBtn);
      });
      expect(window.location.pathname).toBe('/rd/biz/overview');
      expect(await screen.findByTestId('ck-layer-1')).toBeTruthy();
      unmount();
    }
  });

  it('renders RequirementsView (需求) with L1/L2 hierarchy, leading checkbox stopPropagation, faceted counts, and meegle read-only lock', async () => {
    const reqList: IpdRequirementListResponse = {
      total: 2,
      facets: {
        byLayer: { customer: 0, product: 1, system: 1 },
        bySource: { 客户需求: 1, 市场规划: 0, 合规标准: 0, 内部优化: 1, 洞察转化: 0, 复盘纠偏: 0 },
        byPriority: { P0: 1, P1: 1, P2: 0 },
        byStatus: { 待评审: 0, 已规划: 1, 开发中: 1, 已验证: 0, 已发布: 0 },
        bySourceSystem: { native: 1, meegle: 1 },
      },
      items: [
        {
          id: 1,
          reqCode: 'REQ-001',
          parentReqId: null,
          projectId: 'PRJ-A',
          reqLayer: 'product',
          source: '客户需求',
          title: '整机低功耗待机架构',
          description: '支持深度休眠唤醒',
          priority: 'P0',
          status: '已规划',
          ownerName: '系统架构师',
          linkedTaskCount: 2,
          sourceSystem: 'native',
          externalWorkItemId: null,
          externalItemType: null,
          lockVersion: 1,
          syncedAt: null,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
        {
          id: 2,
          reqCode: 'REQ-002',
          parentReqId: 1,
          projectId: 'PRJ-A',
          reqLayer: 'system',
          source: '内部优化',
          title: 'MCU 睡眠唤醒电路规格',
          description: '',
          priority: 'P1',
          status: '开发中',
          ownerName: '硬件工程师',
          linkedTaskCount: 1,
          sourceSystem: 'meegle',
          externalWorkItemId: 'EXT-REQ-2',
          externalItemType: '02',
          lockVersion: 1,
          syncedAt: '2031-04-02T00:00:00Z',
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    };

    const { container, rerender } = render(
      <RequirementsView
        initialData={reqList}
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
      />,
    );

    expect(container.querySelector('h1')?.textContent).toBe('创意需求');
    expect(container.textContent).not.toContain('保存当前筛选');
    expect(container.querySelector('.sw-status-dot, .rd-status-dot')).toBeNull();
    expect(container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('共 2 条需求');

    // Leading checkbox click MUST NOT open edit drawer
    const cb = screen.getByRole('checkbox', { name: '选择需求 REQ-001' });
    fireEvent.click(cb);
    expect(cb.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-ipd-ops-drawer="requirement-drawer"]')).toBeNull();

    // Clicking meegle row opens read-only drawer without save button
    const meegleRow = container.querySelector<HTMLTableRowElement>('[data-req-row="REQ-002"]')!;
    fireEvent.click(meegleRow);
    const drawer = container.querySelector('[data-ipd-ops-drawer="requirement-drawer"]')!;
    expect(drawer.textContent).toContain('只读');
    expect(drawer.querySelector('button[type="submit"]')).toBeNull();

    const synced = { ...reqList.items[1], writebackEnabled: true,
      writebackFields: ['priority'], writebackOptions: { priority: ['P0','P1'] } };
    rerender(<RequirementsView key="editable" initialData={{ ...reqList, items: [reqList.items[0], synced] }} />);
    fireEvent.click(container.querySelector('[data-req-row="REQ-002"]')!);
    for (const label of ['需求标题','需求描述']) {
      expect(container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!.disabled).toBe(true);
    }
    const select = container.querySelector<HTMLButtonElement>('[aria-label="需求优先级"][role="combobox"]')!;
    expect((await inspectOptions(select)).map(option => option.value)).toEqual(['P0','P1']);
  });

  it('renders RisksView (风险) with severity/status facets, leading checkboxes, mitigation display, and meegle guard', async () => {
    const riskList: IpdRiskListResponse = {
      total: 2,
      openCount: 2,
      highRiskCount: 1,
      facets: {
        byLevel: { high: 1, medium: 1, low: 0 },
        byStatus: { monitoring: 1, mitigating: 1, triggered: 0, closed: 0 },
        bySourceSystem: { native: 1, meegle: 1 },
      },
      items: [
        {
          id: 11,
          riskCode: 'RSK-001',
          projectId: 'PRJ-A',
          title: '核心 MEMS 芯片交期波动',
          description: '',
          riskLevel: 'high',
          status: 'mitigating',
          ownerName: '采购研发经理',
          mitigationPlan: '导入二供替代料并预留安全库存',
          dueDate: '2031-05-15',
          sourceSystem: 'native',
          externalWorkItemId: null,
          externalItemType: null,
          lockVersion: 1,
          syncedAt: null,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
        {
          id: 12,
          riskCode: 'RSK-002',
          projectId: 'PRJ-A',
          title: '存量同步防爆认证周期风险',
          description: '',
          riskLevel: 'medium',
          status: 'monitoring',
          ownerName: '质量工程师',
          mitigationPlan: '提前预检测试样机',
          dueDate: '2031-06-01',
          sourceSystem: 'meegle',
          externalWorkItemId: 'EXT-RSK-2',
          externalItemType: '07',
          lockVersion: 1,
          syncedAt: '2031-04-02T00:00:00Z',
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    };

    const { container, rerender } = render(
      <RisksView
        initialData={riskList}
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
      />,
    );

    expect(container.querySelector('h1')?.textContent).toBe('项目风险');
    expect(container.textContent).toContain('导入二供替代料并预留安全库存');
    expect(container.textContent).toContain('2031-05-15');
    expect(container.querySelector('.sw-status-dot, .rd-status-dot')).toBeNull();

    // Checkbox does not open drawer
    const cb = screen.getByRole('checkbox', { name: '选择风险 RSK-001' });
    fireEvent.click(cb);
    expect(cb.getAttribute('aria-checked')).toBe('true');
    expect(container.querySelector('[data-ipd-ops-drawer="risk-drawer"]')).toBeNull();

    // Clicking meegle risk opens read-only drawer
    fireEvent.click(container.querySelector<HTMLTableRowElement>('[data-risk-row="RSK-002"]')!);
    const drawer = container.querySelector('[data-ipd-ops-drawer="risk-drawer"]')!;
    expect(drawer.textContent).toContain('只读');
    expect(drawer.querySelector('button[type="submit"]')).toBeNull();

    const synced = { ...riskList.items[1], writebackEnabled: true,
      writebackFields: ['risk_level'], writebackOptions: { risk_level: ['medium','low'] } };
    rerender(<RisksView key="editable" initialData={{ ...riskList, items: [riskList.items[0], synced] }} />);
    fireEvent.click(container.querySelector('[data-risk-row="RSK-002"]')!);
    for (const label of ['风险标题','缓解措施']) {
      expect(container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!.disabled).toBe(true);
    }
    const select = container.querySelector<HTMLButtonElement>('[aria-label="风险等级"][role="combobox"]')!;
    expect((await inspectOptions(select)).map(option => option.value)).toEqual(['medium','low']);
  });

  it('renders UnifiedIssuesView (问题) with strict 3-in-1 tabs, excludeRisk=true, checkboxes, and meegle read-only lock', async () => {
    const fetchSpy = vi.fn(async () => ({
      total: 2,
      openCount: 2,
      criticalOpenCount: 1,
      countsBySource: { software_bug: 1, hardware_dvt: 0, customer_complaint: 0, risk: 1 },
      countsBySeverity: { S0: 1, S1: 1, S2: 0, S3: 0 },
      items: [
        {
          id: 21,
          issueCode: 'ISS-021',
          sourceType: 'software_bug' as const,
          severity: 'S0' as const,
          projectId: 'PRJ-A',
          productCode: 'PRD-1',
          title: '固件升级中断恢复失败',
          reproSteps: '',
          rootCause: '',
          status: 'open' as const,
          ownerName: '软件工程师',
          linkedEcrNo: null,
          sourceSystem: 'meegle' as const,
          lockVersion: 1,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
        {
          id: 22,
          issueCode: 'ISS-022',
          sourceType: 'risk' as const,
          severity: 'S1' as const,
          projectId: 'PRJ-A',
          productCode: 'PRD-1',
          title: '历史风险条目（不应出现在问题表）',
          reproSteps: '',
          rootCause: '',
          status: 'open' as const,
          ownerName: 'PMO',
          linkedEcrNo: null,
          lockVersion: 1,
          createdAt: '2031-04-01T00:00:00Z',
          updatedAt: '2031-04-02T00:00:00Z',
        },
      ],
    }));

    const { container } = render(<UnifiedIssuesView onFetchIssues={fetchSpy} />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledWith(expect.objectContaining({ excludeRisk: true })));
    expect(container.querySelector('h1')?.textContent).toBe('问题缺陷');
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual([
      '全部', '软研缺陷', '研发问题', '客户投诉',
    ]);
    // Risk row is excluded
    expect(container.textContent).toContain('固件升级中断恢复失败');
    expect(container.textContent).not.toContain('历史风险条目');

    // Checkbox click stops propagation
    await act(async () => { await Promise.resolve(); });
    const cb = screen.getByRole('checkbox', { name: '选择问题 ISS-021' });
    fireEvent.click(cb);
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: '选择问题 ISS-021' }).getAttribute('aria-checked')).toBe('true');
    });
    expect(container.querySelector('[data-ipd-ops-drawer="issue-detail"]')).toBeNull();

    // Clicking meegle issue hides edit & disables ECR escalate control
    fireEvent.click(container.querySelector<HTMLTableRowElement>('[data-issue-row="ISS-021"]')!);
    const drawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(drawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(drawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
  });

  it('renders TasksWbsView (任务) with 全部任务/我的任务 switch, hours progress, and meegle read-only badge', () => {
    const task1 = {
      id: 1, taskCode: 'TSK-1', parentTaskId: null, projectId: 'PRJ-A', phase: '开发',
      title: '原生自研任务', taskType: 'dev' as const, priority: 'P0' as const, status: 'in_progress' as const,
      ownerRole: '软件工程师', assigneeName: '软件工程师', assigneeUserId: 'u-me',
      estimatedHours: 16, loggedHours: 8, sourceSystem: 'native' as const,
      plannedStart: '2031-04-01', plannedEnd: '2031-04-20', actualEnd: null,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    };
    const task2 = {
      id: 2, taskCode: 'TSK-2', parentTaskId: null, projectId: 'PRJ-A', phase: '开发',
      title: '飞书只读同步任务', taskType: 'dev' as const, priority: 'P1' as const, status: 'todo' as const,
      ownerRole: '硬件工程师', assigneeName: '硬件工程师', assigneeUserId: 'u-other',
      sourceSystem: 'meegle' as const,
      plannedStart: '2031-04-01', plannedEnd: '2031-04-20', actualEnd: null,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    };

    const { container } = render(
      <TasksWbsView
        currentUserId="u-me"
        initialData={{
          total: 2,
          summary: { total: 2, todo: 1, inProgress: 1, blocked: 0, done: 0, cancelled: 0 },
          flat: [task1, task2],
          tree: [
            { ...task1, depth: 0, children: [], rollupHint: null },
            { ...task2, depth: 0, children: [], rollupHint: null },
          ],
        }}
      />,
    );

    expect(container.querySelector('h1')?.textContent).toBe('研发任务');
    expect(container.textContent).toContain('8h / 16h');
    expect(container.querySelector('[data-task-sync-badge="TSK-2"]')?.textContent).toBe('飞书同步');
    expect(container.querySelector('[data-edit-task="TSK-2"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '我的任务' }));
    expect(container.textContent).toContain('原生自研任务');
    expect(container.textContent).not.toContain('飞书只读同步任务');
  });

  it('renders ScheduleView (排期) 6-week heatmap, opens member/week detail drawer, and switches to 基线与产能预算', async () => {
    const weeklyLoad: IpdScheduleWeeklyLoadResponse = {
      startDate: '2031-04-07',
      groupBy: 'member',
      weeks: [
        { weekKey: '2031-W15', label: 'W15', startDate: '2031-04-07', endDate: '2031-04-13', workdays: 5 },
        { weekKey: '2031-W16', label: 'W16', startDate: '2031-04-14', endDate: '2031-04-20', workdays: 5 },
        { weekKey: '2031-W17', label: 'W17', startDate: '2031-04-21', endDate: '2031-04-27', workdays: 5 },
        { weekKey: '2031-W18', label: 'W18', startDate: '2031-04-28', endDate: '2031-05-04', workdays: 5 },
        { weekKey: '2031-W19', label: 'W19', startDate: '2031-05-05', endDate: '2031-05-11', workdays: 5 },
        { weekKey: '2031-W20', label: 'W20', startDate: '2031-05-12', endDate: '2031-05-18', workdays: 5 },
      ],
      summary: { totalRows: 1, normalCells: 4, fullCells: 1, overloadCells: 1, peakUtilizationPct: 120 },
      rows: [
        {
          rowKey: 'm-1',
          rowType: 'member',
          label: '声学系统工程师',
          deptCode: 'ACOUSTIC',
          deptName: '声学平台组',
          budgetConfigured: true,
          weeklyCapacityHours: 40,
          totalAllocatedHours: 160,
          peakUtilizationPct: 120,
          overloadWeekCount: 1,
          cells: [
            {
              weekKey: '2031-W15',
              allocatedHours: 48,
              capacityHours: 40,
              utilizationPct: 120,
              loadLevel: 'overload',
              taskCount: 1,
              tasks: [
                {
                  id: 101,
                  taskCode: 'TSK-101',
                  title: '阵列降噪算法联调',
                  projectId: 'PRJ-A',
                  projectName: '示例项目 A',
                  status: 'in_progress',
                  priority: 'P0',
                  allocatedHours: 48,
                  plannedStart: '2031-04-07',
                  plannedEnd: '2031-04-13',
                },
              ],
            },
            { weekKey: '2031-W16', allocatedHours: 36, capacityHours: 40, utilizationPct: 90, loadLevel: 'full', taskCount: 0, tasks: [] },
            { weekKey: '2031-W17', allocatedHours: 24, capacityHours: 40, utilizationPct: 60, loadLevel: 'normal', taskCount: 0, tasks: [] },
            { weekKey: '2031-W18', allocatedHours: 20, capacityHours: 40, utilizationPct: 50, loadLevel: 'normal', taskCount: 0, tasks: [] },
            { weekKey: '2031-W19', allocatedHours: 16, capacityHours: 40, utilizationPct: 40, loadLevel: 'normal', taskCount: 0, tasks: [] },
            { weekKey: '2031-W20', allocatedHours: 16, capacityHours: 40, utilizationPct: 40, loadLevel: 'normal', taskCount: 0, tasks: [] },
          ],
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn(async () =>
      Response.json({ data: { departments: [], months: [], summary: { overloadedCells: 0, configuredCells: 0, totalCells: 0 } } }),
    ));

    const { container } = render(<ScheduleView initialData={weeklyLoad} />);
    expect(container.querySelector('h1')?.textContent).toBe('人员排期');
    expect(container.textContent).toContain('声学系统工程师');
    expect(container.textContent).toContain('超载');

    const cell = container.querySelector<HTMLButtonElement>('[data-schedule-cell="m-1:2031-W15"]')!;
    fireEvent.click(cell);
    const drawer = container.querySelector('[data-ipd-ops-drawer="schedule-cell-drawer"]')!;
    expect(drawer.textContent).toContain('TSK-101');
    expect(drawer.textContent).toContain('阵列降噪算法联调');

    fireEvent.click(screen.getByRole('tab', { name: '基线与产能预算' }));
    expect(await screen.findByTestId('capacity-baseline-panel')).toBeTruthy();
  });

  it('renders ReviewsView (评审) with 评审流程 direct jump & 评审要素 6 Chinese stages', () => {
    const flows: IpdReviewFlowsListResponse = {
      total: 1,
      facets: {
        byStage: { 概念: 0, 计划: 0, 开发: 1, 验证: 0, 试产: 0, 发布: 0 },
        byStatus: { not_started: 0, in_progress: 1, pre_review: 0, done: 0, blocked: 0 },
        byApprovalStatus: { none: 0, pending: 1, approved: 0, rejected: 0, expired: 0, cancelled: 0 },
        byVetoStatus: { pass: 0, veto_blocked: 1, pending: 0 },
      },
      items: [
        {
          projectId: 'PRJ-A',
          projectName: '示例项目 A',
          projectLine: '声学平台线',
          projectSource: 'native',
          nodeKey: 'gate_dev',
          nodeCode: 'G-DEV',
          nodeName: '开发阶段评审',
          stage: '开发',
          rawStage: '开发',
          status: 'in_progress',
          ownerRole: 'PDT经理',
          ownerName: '研发负责人',
          plannedEnd: '2031-05-01',
          actualEnd: null,
          delayDays: 0,
          deliverables: { total: 5, requiredTotal: 5, passed: 4, blocked: 0, pending: 1, completenessPct: 80 },
          prereview: { total: 3, passCount: 2, failCount: 1, pendingCount: 0, vetoTotal: 1, vetoFailedCount: 1, vetoStatus: 'veto_blocked' },
          approval: { cardId: 77, status: 'pending', decidedAt: null, decidedByName: null },
        },
      ],
    };
    const criteria: IpdReviewCriteriaListResponse = {
      stages: ['概念', '计划', '开发', '验证', '试产', '发布'],
      totalDeliverables: 1,
      totalCriteria: 1,
      vetoCriteriaCount: 1,
      byStage: [],
      deliverables: [
        {
          key: 'C-01',
          stage: '概念',
          rawStage: '概念',
          sortOrder: 1,
          name: '市场需求包',
          isRequired: true,
          suggestedArtifactKind: 'doc',
          autoRule: null,
          templateKey: 'pdp_v1',
        },
      ],
      criteria: [
        {
          itemKey: 'D-01',
          stage: '开发',
          rawStage: '开发',
          sortOrder: 1,
          title: '原理图与 EBOM 基线冻结',
          isVeto: true,
          checkMode: 'manual',
          autoRule: null,
          crossStageRef: null,
          criteriaPrompt: '关键缺陷清零',
          templateKey: 'pdp_v1',
        },
      ],
    };
    const onOpenProjectReview = vi.fn();

    const { container } = render(
      <ReviewsView
        initialFlows={flows}
        initialCriteria={criteria}
        onOpenProjectReview={onOpenProjectReview}
      />,
    );
    expect(container.querySelector('h1')?.textContent).toBe('阶段评审');
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual(['评审流程', '评审要素']);

    const jumpBtn = container.querySelector<HTMLButtonElement>('[data-open-review-detail="PRJ-A:gate_dev"]')!;
    fireEvent.click(jumpBtn);
    expect(onOpenProjectReview).toHaveBeenCalledWith('PRJ-A', 'gate_dev');

    fireEvent.click(screen.getByRole('tab', { name: '评审要素' }));
    expect(container.textContent).toContain('市场需求包');
    expect(container.textContent).toContain('原理图与 EBOM 基线冻结');
  });

  it('enforces pure Chinese 6 stages, 8 tabs, and semantic step merging in projectDetailModel', () => {
    expect(PROJECT_DETAIL_STAGES.map((s) => s.label)).toEqual(['概念', '计划', '开发', '验证', '试产', '发布']);
    expect(PROJECT_DETAIL_STAGES.every((s) => !/[A-Z0-9]/.test(s.label))).toBe(true);
    expect(PROJECT_DETAIL_TABS.map((t) => t.label)).toEqual(['概览', '需求', '任务', '风险', '问题', '评审', '工时', 'BOM']);

    const makeNode = (k: string, bd: WorkflowBand, g = 0): WorkflowNode => ({
      k, n: `节点-${k}`, pk: '', st: '开发', bd, s: 'doing', g, t: '', rl: '工程师', ow: [],
      es: null, ef: null, as: null, af: null, du: null, dl: 0, rc: 0, rf: 0, sp: 0, dv: [], pr: [], nx: [],
    });
    const steps = buildStageSteps('develop', [
      makeNode('e1', 'eng'),
      makeNode('m1', 'mfg'),
      makeNode('e2', 'eng'),
      makeNode('g1', 'gate', 1),
    ]);
    // Same semantic category ('eng') merged directly in canonical order without '步骤 N · ' prefix
    expect(steps.map((s) => s.title)).toEqual(['研发设计与实现', '工艺与试产准备', '阶段评审与准出']);
    expect(steps[0]!.nodes.map((n) => n.k)).toEqual(['e1', 'e2']);
    expect(steps.every((s) => !s.title.includes('步骤'))).toBe(true);
  });

  it('prevents ProjectsView checkbox click from triggering row navigation and removes all status dots', () => {
    const onClickRow = vi.fn();
    const { container } = render(
      <ProjectsView
        projects={[
          {
            id: 'PRJ-CHK-1', n: '复选框验证项目', tpl: '产品开发流程', st: '开发', fin: 0,
            ln: '声学平台线', lv: '公司级', rt: 40, up: '2031-04-01', tst: 0, hasWf: 0, ws: null,
            rel: '2031-06-01', od: 0, source: 'native',
          },
        ]}
        roadmap={[]}
        projTab="list"
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeOvShowTest={vi.fn()}
        onClickProjectRow={onClickRow}
      />,
    );
    expect(container.querySelector('.sw-status-dot, .rd-status-dot')).toBeNull();
    expect(container.textContent).not.toContain('保存当前筛选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 复选框验证项目' }));
    expect(onClickRow).not.toHaveBeenCalled();
  });

  it('supports optional task selection in TimesheetView quick entry form', () => {
    const { container } = render(
      <TimesheetView
        currentUserId="u-1"
        projectOptions={[{ projectId: 'PRJ-A', projectName: '示例项目 A' }]}
        initialList={{ total: 0, totalHours: 0, workHours: 0, transitHours: 0, onsiteEligibleCount: 0, items: [] }}
      />,
    );
    expect(container.querySelector('[role="combobox"][aria-label="关联任务"]')).toBeTruthy();
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.trim())).toEqual(['日常填报', '月度汇总']);
  });

  it('[P1-1a] resets bulk-selection state on filter, tab, and pagination changes in ProjectsView and TasksWbsView', () => {
    // 1. ProjectsView: pagination + search reset selected
    const manyProjects = Array.from({ length: 22 }, (_, i) => ({
      id: `PRJ-SEL-${i}`, n: `选中测试项目 ${i}`, tpl: '产品开发流程', st: '开发', fin: 0,
      ln: '声学平台线', lv: '公司级', rt: 50, up: '2031-04-01', tst: 0, hasWf: 0, ws: null,
      rel: '2031-06-01', od: 0, source: 'native' as const,
    }));
    const projView = render(
      <ProjectsView
        projects={manyProjects}
        roadmap={[]}
        projTab="list"
        rmLevel="ALL"
        ovTpl="ALL"
        ovShowTest={false}
        onChangeProjTab={vi.fn()}
        onChangeRmLevel={vi.fn()}
        onChangeOvTpl={vi.fn()}
        onChangeOvShowTest={vi.fn()}
        onClickProjectRow={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 选中测试项目 0' }));
    expect(screen.getByRole('toolbar', { name: '批量操作' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(projView.container.querySelector('[aria-label="批量操作"]')).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: '选择 选中测试项目 20' }));
    expect(screen.getByRole('toolbar', { name: '批量操作' })).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: '选中测试项目 20' } });
    expect(projView.container.querySelector('[aria-label="批量操作"]')).toBeNull();
    projView.unmount();

    // 2. TasksWbsView: tab switch + pagination + search reset selected
    const manyTasks = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, taskCode: `TSK-S-${i}`, parentTaskId: null, projectId: 'PRJ-A', phase: '开发',
      title: `批量任务 ${i}`, taskType: 'dev' as const, priority: 'P1' as const, status: 'todo' as const,
      ownerRole: '软件工程师', assigneeName: '软件工程师', assigneeUserId: i === 0 ? 'u-me' : 'u-other',
      sourceSystem: 'native' as const, plannedStart: '2031-04-01', plannedEnd: '2031-04-20', actualEnd: null,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const taskView = render(
      <TasksWbsView
        currentUserId="u-me"
        initialData={{
          total: manyTasks.length,
          summary: { total: manyTasks.length, todo: manyTasks.length, inProgress: 0, blocked: 0, done: 0, cancelled: 0 },
          flat: manyTasks,
          tree: manyTasks.map((t) => ({ ...t, depth: 0, children: [], rollupHint: null })),
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }));
    expect(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    expect(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }).getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }));
    fireEvent.click(screen.getByRole('tab', { name: '我的任务' }));
    expect(screen.getByRole('checkbox', { name: '选择任务 TSK-S-0' }).getAttribute('aria-checked')).toBe('false');
    taskView.unmount();
  }, 15000);

  it('[P1-1b] resets bulk-selection state on filter, tab, pagination, and delete changes in Requirements, Risks, and Issues', async () => {

    // 3. RequirementsView: pagination + filter + delete clear/prune selected
    const manyReqs = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, reqCode: `REQ-S-${i}`, parentReqId: null, projectId: 'PRJ-A',
      reqLayer: 'product' as const, source: '客户需求' as const, title: `批量需求 ${i}`, description: '',
      priority: 'P1' as const, status: '待评审' as const, ownerName: '架构师', linkedTaskCount: 0,
      sourceSystem: 'native' as const, externalWorkItemId: null, externalItemType: null,
      lockVersion: 1, syncedAt: null, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const onDeleteReq = vi.fn(async (id: number) => ({ deletedId: id }));
    const reqView = render(
      <RequirementsView
        onDeleteRequirement={onDeleteReq}
        initialData={{
          total: manyReqs.length,
          facets: {
            byLayer: { customer: 0, product: manyReqs.length, system: 0 },
            bySource: { 客户需求: manyReqs.length, 市场规划: 0, 合规标准: 0, 内部优化: 0, 洞察转化: 0, 复盘纠偏: 0 },
            byPriority: { P0: 0, P1: manyReqs.length, P2: 0 },
            byStatus: { 待评审: manyReqs.length, 已规划: 0, 开发中: 0, 已验证: 0, 已发布: 0 },
            bySourceSystem: { native: manyReqs.length, meegle: 0 },
          },
          items: manyReqs,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择需求 REQ-S-0' }));
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择需求 REQ-S-0' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索需求' }), { target: { value: 'REQ-S-0' } });
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择需求 REQ-S-0' }));
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(reqView.container.querySelector('[data-req-row="REQ-S-0"]')!);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
    });
    expect(onDeleteReq).toHaveBeenCalledWith(1, 1);
    expect(reqView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    reqView.unmount();

    // 4. RisksView: pagination + filter + delete clear/prune selected
    const manyRisks = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, riskCode: `RSK-S-${i}`, projectId: 'PRJ-A', title: `批量风险 ${i}`, description: '',
      riskLevel: 'high' as const, status: 'monitoring' as const, ownerName: '研发经理',
      mitigationPlan: '缓解计划', dueDate: '2031-05-01', sourceSystem: 'native' as const,
      externalWorkItemId: null, externalItemType: null, lockVersion: 1, syncedAt: null,
      createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const onDeleteRisk = vi.fn(async (id: number) => ({ deletedId: id }));
    const riskView = render(
      <RisksView
        onDeleteRisk={onDeleteRisk}
        initialData={{
          total: manyRisks.length,
          openCount: manyRisks.length,
          highRiskCount: manyRisks.length,
          facets: {
            byLevel: { high: manyRisks.length, medium: 0, low: 0 },
            byStatus: { monitoring: manyRisks.length, mitigating: 0, triggered: 0, closed: 0 },
            bySourceSystem: { native: manyRisks.length, meegle: 0 },
          },
          items: manyRisks,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 RSK-S-0' }));
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 RSK-S-0' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索风险' }), { target: { value: 'RSK-S-0' } });
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择风险 RSK-S-0' }));
    fireEvent.click(riskView.container.querySelector('[data-risk-row="RSK-S-0"]')!);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '删除' }));
    });
    expect(onDeleteRisk).toHaveBeenCalledWith(1, 1);
    expect(riskView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    riskView.unmount();

    // 5. UnifiedIssuesView: tab switch + pagination + filter clear selected
    const manyIssues = Array.from({ length: 22 }, (_, i) => ({
      id: i + 1, issueCode: `ISS-S-${i}`, sourceType: 'software_bug' as const, severity: 'S1' as const,
      projectId: 'PRJ-A', productCode: 'PRD-1', title: `批量问题 ${i}`, reproSteps: '', rootCause: '',
      status: 'open' as const, ownerName: '软件工程师', linkedEcrNo: null, sourceSystem: 'native' as const,
      lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
    }));
    const issueView = render(
      <UnifiedIssuesView
        initialData={{
          total: manyIssues.length,
          openCount: manyIssues.length,
          criticalOpenCount: manyIssues.length,
          countsBySource: { software_bug: manyIssues.length, hardware_dvt: 0, customer_complaint: 0, risk: 0 },
          countsBySeverity: { S0: 0, S1: manyIssues.length, S2: 0, S3: 0 },
          items: manyIssues,
        }}
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题 ISS-S-0' }));
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).toContain('已选 1 条');
    fireEvent.click(screen.getByRole('button', { name: '下一页' }));
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('button', { name: '上一页' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题 ISS-S-0' }));
    fireEvent.click(screen.getByRole('tab', { name: '软研缺陷' }));
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    fireEvent.click(screen.getByRole('checkbox', { name: '选择问题 ISS-S-0' }));
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索问题' }), { target: { value: 'ISS-S-0' } });
    expect(issueView.container.querySelector('[data-ledger-footer="true"]')?.textContent).not.toContain('已选');
    issueView.unmount();
  }, 15000);

  it('[P2-1] aligns ProjectDetailPage initial selectedStageKey to initialNodeKey stage for 直达评审', () => {
    const devNode: WorkflowNode = {
      k: 'n_dev', n: '开发活动', pk: '', st: '开发', bd: 'eng', s: 'doing', g: 0, t: '', rl: '工程师', ow: [],
      es: null, ef: null, as: null, af: null, du: null, dl: 0, rc: 0, rf: 0, sp: 0, dv: [], pr: [], nx: [],
    };
    const verifyGate: WorkflowNode = {
      k: 'n_verify_gate', n: '验证评审关口', pk: '', st: '验证', bd: 'gate', s: 'not_started', g: 1, t: 'TR5', rl: 'PDT经理', ow: [],
      es: null, ef: null, as: null, af: null, du: null, dl: 0, rc: 0, rf: 0, sp: 0, dv: [], pr: [], nx: [],
    };
    const { container } = render(
      <ProjectDetailPage
        projectId="PRJ-JUMP"
        initialNodeKey="n_verify_gate"
        snapshot={{
          today: '2031-04-12',
          fetchedAt: '2031-04-12T08:00:00Z',
          sourceStatus: 'live',
          projects: [{
            id: 'PRJ-JUMP', n: '直达评审测试项目', tpl: '产品开发流程', st: '开发', fin: 0,
            ln: '声学平台线', lv: '公司级', rt: 50, up: '2031-04-12', tst: 0, hasWf: 1, ws: null,
            rel: '2031-06-30', od: 0, source: 'native',
          }],
          roadmap: [],
          workflows: { 'PRJ-JUMP': { stages: ['开发', '验证'], hidden_dummy: 0, nodes: [devNode, verifyGate] } },
        }}
        apiClient={null}
        currentUser={null}
        canWrite
        onBack={vi.fn()}
        onSwitchProject={vi.fn()}
        onNavigateToPlm={vi.fn()}
      />,
    );
    expect(container.querySelector('[data-checklist-heading="true"]')?.textContent).toBe('验证 评审清单');
    expect(container.querySelector('[data-stage-key="verify"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('[P2-2] deduplicates 采纳转需求 and gates it on canWriteWorkbench (rd_member allowed, rd_viewer hidden)', async () => {
    const reqCreateSpy = vi.fn(async () => ({
      data: {
        data: {
          id: 902, reqCode: 'REQ-902', title: '防重复转化需求', projectId: null,
          reqLayer: 'product', source: '洞察转化', priority: 'P1', status: '待评审',
          ownerName: '', linkedTaskCount: 0, sourceSystem: 'native', lockVersion: 1,
        },
      },
    }));
    const apiClient = {
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url.includes('ipdRequirementsCreate')) return reqCreateSpy();
        if (cfg.url.includes('insightRecsList')) {
          return {
            data: {
              data: {
                rows: [{
                  id: 601, rec_code: 'REC-601', rec_type: 'product_improvement', title: '防重复转化需求',
                  rationale: '验证防重', recommended_action: '转需求', priority: 'P1', status: 'open',
                  evidence_json: [], lock_version: 1,
                }],
                total: 1,
                countsByType: { new_charter: 0, product_improvement: 1, tech_prestudy: 0, bidding_compliance: 0 },
                countsByStatus: { open: 1, snoozed: 0, adopted: 0, dismissed: 0 },
              },
            },
          };
        }
        return { data: { data: { watermarks: [], pendingRecsCount: 1, items: [], rows: [] } } };
      }),
    };
    mockHost.client = apiClient;
    injectAllWorkbenchApiClients(apiClient as any);

    // rd_member has canWriteWorkbench=true -> sees 采纳转需求, cannot click twice after conversion
    const memberView = render(
      <WithWorkbenchRole role="rd_member">
        <InsightsView apiClient={apiClient as any} onOpenDrawer={vi.fn()} />
      </WithWorkbenchRole>,
    );
    const adoptBtn = await screen.findByTestId('btn-adopt-req-601') as HTMLButtonElement;
    expect(adoptBtn.disabled).toBe(false);
    await act(async () => { fireEvent.click(adoptBtn); });
    expect(reqCreateSpy).toHaveBeenCalledTimes(1);
    expect(adoptBtn.disabled).toBe(true);
    expect(adoptBtn.textContent).toContain('已转需求');
    await act(async () => { fireEvent.click(adoptBtn); });
    expect(reqCreateSpy).toHaveBeenCalledTimes(1);
    memberView.unmount();

    // rd_viewer has canWriteWorkbench=false -> button is hidden
    const viewerView = render(
      <WithWorkbenchRole role="rd_viewer">
        <InsightsView apiClient={apiClient as any} onOpenDrawer={vi.fn()} />
      </WithWorkbenchRole>,
    );
    await screen.findByText('防重复转化需求');
    expect(screen.queryByTestId('btn-adopt-req-601')).toBeNull();
    viewerView.unmount();
  });

  it('[P2-3] applies single-project client-side filter in ScheduleView when initialData is supplied', () => {
    const weeklyLoad: IpdScheduleWeeklyLoadResponse = {
      startDate: '2031-04-07',
      groupBy: 'member',
      weeks: [{ weekKey: '2031-W15', label: 'W15', startDate: '2031-04-07', endDate: '2031-04-13', workdays: 5 }],
      summary: { totalRows: 2, normalCells: 2, fullCells: 0, overloadCells: 0, peakUtilizationPct: 50 },
      rows: [
        {
          rowKey: 'm-a', rowType: 'member', label: '工程师 A', deptCode: 'D1', deptName: '一部',
          budgetConfigured: true, weeklyCapacityHours: 40, totalAllocatedHours: 20, peakUtilizationPct: 50, overloadWeekCount: 0,
          cells: [{
            weekKey: '2031-W15', allocatedHours: 20, capacityHours: 40, utilizationPct: 50, loadLevel: 'normal', taskCount: 1,
            tasks: [{ id: 1, taskCode: 'T-A', title: 'A 任务', projectId: 'PRJ-A', projectName: '项目 A', status: 'todo', priority: 'P1', allocatedHours: 20, plannedStart: null, plannedEnd: null }],
          }],
        },
        {
          rowKey: 'm-b', rowType: 'member', label: '工程师 B', deptCode: 'D2', deptName: '二部',
          budgetConfigured: true, weeklyCapacityHours: 40, totalAllocatedHours: 20, peakUtilizationPct: 50, overloadWeekCount: 0,
          cells: [{
            weekKey: '2031-W15', allocatedHours: 20, capacityHours: 40, utilizationPct: 50, loadLevel: 'normal', taskCount: 1,
            tasks: [{ id: 2, taskCode: 'T-B', title: 'B 任务', projectId: 'PRJ-B', projectName: '项目 B', status: 'todo', priority: 'P1', allocatedHours: 20, plannedStart: null, plannedEnd: null }],
          }],
        },
      ],
    };
    const { container } = render(
      <ScheduleView
        initialData={weeklyLoad}
        projectOptions={[
          { projectId: 'PRJ-A', projectName: '项目 A' },
          { projectId: 'PRJ-B', projectName: '项目 B' },
        ]}
      />,
    );
    expect(container.textContent).toContain('工程师 A');
    expect(container.textContent).toContain('工程师 B');
    fireEvent.click(screen.getByRole('button', { name: '项目' }));
    fireEvent.click(screen.getByRole('option', { name: /项目 A/ }));
    expect(container.textContent).toContain('工程师 A');
    expect(container.textContent).not.toContain('工程师 B');
  });

  it('[P2-4] allows rd_viewer readOnly mode in UnifiedIssuesView to inspect IssueDetailDrawer with write actions locked', () => {
    const { container } = render(
      <UnifiedIssuesView
        readOnly
        initialData={{
          total: 1, openCount: 1, criticalOpenCount: 1,
          countsBySource: { software_bug: 1, hardware_dvt: 0, customer_complaint: 0, risk: 0 },
          countsBySeverity: { S0: 1, S1: 0, S2: 0, S3: 0 },
          items: [{
            id: 31, issueCode: 'ISS-RO-1', sourceType: 'software_bug', severity: 'S0',
            projectId: 'PRJ-A', productCode: 'PRD-1', title: '只读可查看详情问题', reproSteps: '步骤 A', rootCause: '原因 B',
            status: 'open', ownerName: '软件工程师', linkedEcrNo: null, sourceSystem: 'native',
            lockVersion: 1, createdAt: '2031-04-01T00:00:00Z', updatedAt: '2031-04-02T00:00:00Z',
          }],
        }}
      />,
    );
    expect(container.querySelector('[data-issue-select]')).toBeNull();
    fireEvent.click(container.querySelector<HTMLButtonElement>('[data-issue-row="ISS-RO-1"]')!);
    const drawer = container.querySelector('[data-ipd-ops-drawer="issue-detail"]')!;
    expect(drawer).toBeTruthy();
    expect(drawer.textContent).toContain('只读可查看详情问题');
    expect(drawer.querySelector('[data-action="save-issue-detail"]')).toBeNull();
    expect(drawer.querySelector<HTMLButtonElement>('[data-action="escalate-ecr"]')?.disabled).toBe(true);
  });

  it('[P2-5] removes unused .rd-pd-flow-head and .rd-pd-avatar CSS rules from project-detail.css', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/client/styles/project-detail.css'), 'utf8');
    expect(css).not.toContain('.rd-pd-flow-head');
    expect(css).not.toContain('.rd-pd-avatar');
  });
});
