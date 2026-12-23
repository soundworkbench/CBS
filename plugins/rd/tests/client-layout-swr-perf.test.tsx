// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN, type RdViewer } from '../src/shared/shell-domain';
import {
  buildViewerScopeKey,
  clearSwrCache,
  clearSwrOnViewerChange,
  getCached,
  getCachedEntry,
  invalidateSwr,
  setCached,
  SWR_DEFAULT_TTL_MS,
  swrFetch,
} from '../src/client/api/routeCache';
import { cachedOverview, refreshSnapshot } from '../src/client/api/overviewCache';
import { createPrefetch } from '../src/client/api/prefetch';
import {
  PlanBusinessCaseView,
  PlanPortfolioView,
  PlanRoadmapView,
} from '../src/client/product-hub/PlanRoadmapPortfolioViews';
import { ProductsDirectoryView } from '../src/client/product-hub/ProductsDirectoryView';
import { BizOverviewView } from '../src/client/product-cockpit/BizOverviewView';
import { GtmHubView } from '../src/client/gtm/GtmHubView';
import { EngPrototypesView } from '../src/client/engineering-ext/EngPrototypesView';
import { EngCertsView } from '../src/client/engineering-ext/EngCertsView';
import { EngReuseView } from '../src/client/engineering-ext/EngReuseView';
import { RequirementsView } from '../src/client/ipd-ops/RequirementsView';
import { RisksView } from '../src/client/ipd-ops/RisksView';
import { ReviewsView } from '../src/client/ipd-ops/ReviewsView';
import { ScheduleView } from '../src/client/ipd-ops/ScheduleView';
import { TasksWbsView } from '../src/client/ipd-ops/TasksWbsView';
import { UnifiedIssuesView } from '../src/client/ipd-ops/UnifiedIssuesView';
import { PLM_TAB_LABELS } from '../src/client/plm/PlmView';
import { WithWorkbenchRole } from './fixtures/workbench-access';

const SRC_CLIENT = resolve(__dirname, '../src/client');

function makeViewer(viewerKey: string, roles: string[] = ['rd_member'], permissions: string[] = ['/rd', '/rd/ipd/projects', '/rd/ipd/tasks', '/rd/ipd/requirements', '/rd/ipd/risks', '/rd/ipd/issues', '/rd/insights']) {
  const controller = new AbortController();
  const viewer: RdViewer = {
    viewerKey,
    signal: controller.signal,
    isCurrent: () => !controller.signal.aborted,
    roles,
    permissions,
    bootstrap: { viewerKey, domains: [RD_SHELL_DOMAIN] },
  };
  return { viewer, retire: () => controller.abort() };
}

beforeEach(() => {
  clearSwrCache();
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Track 2 Regression: Unified Outer Page Padding, Single-Row Headers & UI Standardization', () => {
  it('enforces standard 20px-24px outer padding across Product Hub, Engineering Ext, GTM, and IPD-Ops stylesheets with zero dashed borders', () => {
    const productHubCss = readFileSync(resolve(SRC_CLIENT, 'product-hub/product-hub.css'), 'utf8');
    const engExtCss = readFileSync(resolve(SRC_CLIENT, 'engineering-ext/engineering-ext.css'), 'utf8');
    const growthCss = readFileSync(resolve(SRC_CLIENT, 'gtm/growth-hub.css'), 'utf8');
    const cockpitCss = readFileSync(resolve(SRC_CLIENT, 'product-cockpit/product-cockpit.css'), 'utf8');
    const ipdStyles = readFileSync(resolve(SRC_CLIENT, 'ipd-ops/ipdWave2bStyles.tsx'), 'utf8');
    const timesheetCss = readFileSync(resolve(SRC_CLIENT, 'styles/timesheet.css'), 'utf8');

    expect(productHubCss).toMatch(/\.rd-ph\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(productHubCss).toMatch(/\.rd-ph-page-actions\s*\{[\s\S]*?flex-direction:\s*row[\s\S]*?flex-wrap:\s*nowrap/);
    expect(engExtCss).toMatch(/\.rd-eng-page\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(engExtCss).toContain('.rd-kpi-strip');
    expect(engExtCss).toContain('.rd-kpi-card');
    expect(growthCss).toMatch(/\.sw-growth-root\[data-gtm-hub-root="true"\]\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(ipdStyles).toMatch(/\.rd-ipd-page\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(timesheetCss).toMatch(/\.sw-table-toolbar\s+\[data-slot="input"\]/);

    // Zero dashed borders across all standardized view stylesheets
    for (const css of [productHubCss, engExtCss, growthCss, cockpitCss]) {
      expect(css).not.toMatch(/dashed/i);
    }
  });

  it('renders PlanRoadmapView with standard padded container, concise title, single-row horizontal faceted toolbar (zero native <select>), and refresh=1 bypass', async () => {
    const request = vi.fn(async ({ url }: { url: string; params?: Record<string, unknown> }) => {
      if (url === 'rdWorkbench:productCatalogList') {
        return {
          data: {
            data: {
              items: [{
                id: 1,
                product_code: 'P-1',
                name: '样机一号',
                product_line: '产品线A',
                lifecycle_kind: 'formal',
                lifecycle_stage: 'developing',
                identity_source: 'merged',
              }],
              total: 1,
            },
          },
        };
      }
      if (url === 'rdWorkbench:productVersionsList') {
        return {
          data: {
            data: {
              items: [{
                id: 10,
                product_id: 1,
                version_code: 'V1.0',
                version_track: 'in_dev',
                status: 'in_dev',
                target_release_date: '2026-09-01',
              }],
              total: 1,
            },
          },
        };
      }
      if (url === 'rdWorkbench:roadmapDepsList') {
        return { data: { data: { items: [], total: 0 } } };
      }
      return { data: { data: { items: [], total: 0 } } };
    });

    const { container } = render(
      <WithWorkbenchRole role="rd_pmo">
        <div className="sw-rd-root">
          <PlanRoadmapView apiClient={{ request } as any} />
        </div>
      </WithWorkbenchRole>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '产品路标' })).toBeTruthy();
    });
    expect(container.querySelector('.rd-ph[data-plan-roadmap-view="true"]')).toBeTruthy();
    const toolbar = container.querySelector('[data-plan-roadmap-toolbar="true"]');
    expect(toolbar).toBeTruthy();
    expect(toolbar?.className).toContain('rd-ph-page-actions');
    // Zero native <select> dropdowns; uses standard WorkbenchFacetedFilter buttons + Refresh button
    expect(toolbar?.querySelector('select')).toBeNull();
    expect(toolbar?.textContent).toContain('产品线');
    expect(toolbar?.textContent).toContain('版本轨道');
    expect(toolbar?.textContent).toContain('刷新');

    // Explicit Refresh click passes refresh=1
    const refreshBtn = screen.getByRole('button', { name: /刷新/ });
    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect(
        request.mock.calls.some(
          ([cfg]) => cfg.url === 'rdWorkbench:productVersionsList' && cfg.params?.refresh === '1',
        ),
      ).toBe(true);
    });
  });

  it('renders standardized padded containers & concise titles across Portfolio, BusinessCase, Products, BizOverview, GtmHub, Engineering, and IPD-Ops views', async () => {
    const emptyApi = {
      request: vi.fn(async () => ({
        data: {
          data: {
            items: [],
            total: 0,
            summary: { connected: 0, pending_verify: 0, not_connected: 0, total: 0 },
            financialsRestricted: false,
            dataMode: 'actual',
            productPortfolio: { governedProductsTotal: 0, formalCount: 0, candidateCount: 0, authoritativeLinesCount: 0, authoritativeModelsCount: 0 },
            deliveryHealth: { activeProjectsTotal: 0, explicitlyLinkedProjects: 0, unlinkedProjects: 0 },
            qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
            lines: [],
            products: [],
          },
        },
      })),
    };

    // 1. Portfolio: padded .rd-ph + concise 投资组合 + zero inline purple pill
    const pf = render(
      <WithWorkbenchRole role="rd_pmo">
        <div className="sw-rd-root"><PlanPortfolioView apiClient={emptyApi as any} /></div>
      </WithWorkbenchRole>,
    );
    expect(pf.container.querySelector('.rd-ph[data-plan-portfolio-view]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '投资组合' })).toBeTruthy();
    expect(pf.container.querySelector('h1')?.parentElement?.textContent).not.toContain('经营实际口径');
    pf.unmount();

    // 2. Business Case: padded .rd-ph + concise 商业论证
    const bc = render(
      <WithWorkbenchRole role="rd_pmo">
        <div className="sw-rd-root"><PlanBusinessCaseView apiClient={emptyApi as any} /></div>
      </WithWorkbenchRole>,
    );
    expect(bc.container.querySelector('.rd-ph[data-plan-business-case-view]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '商业论证' })).toBeTruthy();
    bc.unmount();

    // 3. Products: padded .rd-ph + concise 产品目录
    const pr = render(
      <WithWorkbenchRole role="rd_pmo">
        <div className="sw-rd-root"><ProductsDirectoryView apiClient={emptyApi as any} onOpenProduct={vi.fn()} /></div>
      </WithWorkbenchRole>,
    );
    expect(pr.container.querySelector('.rd-ph')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '产品目录' })).toBeTruthy();
    pr.unmount();

    // 4. BizOverview: padded .ck + concise 经营总览
    const ov = render(
      <div className="sw-rd-root">
        <BizOverviewView
          canViewBusinessFinancials={false}
          initialSummary={{
            financialsRestricted: true,
            dataMode: 'actual',
            productPortfolio: { governedProductsTotal: 1, formalCount: 1, candidateCount: 0, authoritativeLinesCount: 1, authoritativeModelsCount: 1 },
            deliveryHealth: { activeProjectsTotal: 1, explicitlyLinkedProjects: 1, unlinkedProjects: 0 },
            qualityHealth: { openIpdIssues: 0, rmaFeedbacksCount: 0 },
            portfolioNetRevenueK: null,
            portfolioGrossMarginPct: null,
            proLeadAssistRevenueK: null,
            proLeadAssistNotice: '不叠加计入总营收',
            lineFinancials: [],
            topProducts: [],
            dataGapsSummary: { connected: 0, pending_verify: 0, not_connected: 0 },
          } as any}
          initialGaps={[]}
        />
      </div>,
    );
    expect(ov.container.querySelector('.ck[data-testid="rd-biz-overview-view"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '经营总览' })).toBeTruthy();
    ov.unmount();

    // 5. GtmHub: concise 上市增长 + text-only Segmented Tabs directly below <h1> (zero icons inside tabs!)
    const gtmApi: any = {
      getSummary: vi.fn(async () => ({
        launch_plans: { total: 0, active: 0, on_track: 0, at_risk: 0, overdue: 0, avg_readiness_pct: 0 },
        value_props: { total: 0, approved: 0 },
        sales_kit: { total: 0, ready: 0, outdated: 0 },
        first_orders: { total: 0, won: 0, pipeline: 0 },
      })),
      getGrowthSummary: vi.fn(async () => ({
        financialsRestricted: true,
        dataMode: 'actual',
        activeLaunchPlansCount: 0,
        readinessAvgPct: 0,
        salesKitReadyCount: 0,
        salesKitTotalCount: 0,
        firstOrdersCount: 0,
        totalNetRevenueK: null,
        avgGrossMarginPct: null,
        proLeadAssistRevenueK: null,
        dataGapsCount: 0,
      })),
      listLaunchPlans: vi.fn(async () => ({ items: [], total: 0 })),
      listValueProps: vi.fn(async () => ({ items: [], total: 0 })),
      listSalesKit: vi.fn(async () => ({ items: [], total: 0 })),
      listFirstOrders: vi.fn(async () => ({ items: [], total: 0 })),
    };
    const gtm = render(<div className="sw-rd-root"><GtmHubView api={gtmApi} /></div>);
    expect(gtm.container.querySelector('[data-gtm-hub-root="true"]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: '上市增长' })).toBeTruthy();
    const gtmTabs = gtm.container.querySelectorAll('[role="tablist"] [role="tab"]');
    expect(gtmTabs.length).toBe(4);
    for (const tab of Array.from(gtmTabs)) {
      expect(tab.querySelector('svg')).toBeNull();
    }
    gtm.unmount();

    // 6. Engineering Consolidated Views + BOM title
    expect(PLM_TAB_LABELS.bom).toBe('工程BOM');
    for (const [Comp, title, attr] of [
      [EngPrototypesView, '样机试制', '[data-eng-view="prototypes"]'],
      [EngCertsView, '合规认证', '[data-eng-view="certs"]'],
      [EngReuseView, '平台复用', '[data-eng-view="reuse"]'],
    ] as const) {
      const r = render(<div className="sw-rd-root"><Comp apiClient={emptyApi as any} /></div>);
      expect(r.container.querySelector(`.rd-eng-page${attr}`)).toBeTruthy();
      expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy();
      r.unmount();
    }

    // 7. IPD-Ops views all render inside .rd-ipd-page
    for (const node of [
      <RequirementsView initialData={{ total: 0, items: [], facets: { byLayer: {}, bySource: {}, byPriority: {}, byStatus: {} } } as any} />,
      <RisksView initialData={{ total: 0, openCount: 0, highRiskCount: 0, items: [], facets: { byLevel: {}, byStatus: {} } } as any} />,
      <ReviewsView
        initialFlows={{ total: 0, items: [], facets: { byStage: {}, byStatus: {}, byVeto: {} } } as any}
        initialCriteria={{ items: [], countsByStage: {} } as any}
      />,
      <ScheduleView initialData={{ groupBy: 'member', weeks: [], rows: [], overloadedCount: 0 } as any} />,
      <TasksWbsView initialData={{ total: 0, summary: { total: 0, todo: 0, inProgress: 0, blocked: 0, done: 0, cancelled: 0 }, tree: [], flat: [] } as any} />,
      <UnifiedIssuesView initialData={{ total: 0, openCount: 0, criticalOpenCount: 0, countsBySource: { hardware_dvt: 0, software_bug: 0, customer_complaint: 0, risk: 0 }, countsBySeverity: { S0: 0, S1: 0, S2: 0, S3: 0 }, items: [] }} />,
    ]) {
      const r = render(<div className="sw-rd-root">{node}</div>);
      expect(r.container.querySelector('.rd-ipd-page')).toBeTruthy();
      r.unmount();
    }
  });
});

describe('Track 2 Regression: Role-Scoped SWR Cache, Synchronous Remount & Snapshot Storm Prevention', () => {
  it('serves cached data synchronously on remount, revalidates when stale, bypasses with forceRefresh, and clears completely on viewer/role change', async () => {
    const scopeA = buildViewerScopeKey({ userId: 'u1', roles: ['rd_pmo', 'rd_member'] });
    expect(scopeA).toBe('u1::rd_member,rd_pmo');

    const fetcher = vi.fn(async ({ forceRefresh }: { forceRefresh: boolean }) => ({
      items: [forceRefresh ? 'fresh-v2' : 'cached-v1'],
    }));

    // Initial fetch populates cache
    const r1 = await swrFetch(scopeA, 'product:catalog', fetcher);
    expect(r1.items).toEqual(['cached-v1']);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Within 45s TTL: synchronous getCached + swrFetch hits memory with ZERO extra network call
    expect(getCached<{ items: string[] }>(scopeA, 'product:catalog')?.items).toEqual(['cached-v1']);
    const r2 = await swrFetch(scopeA, 'product:catalog', fetcher);
    expect(r2.items).toEqual(['cached-v1']);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Explicit forceRefresh (refresh=1) bypasses cache and updates entry
    const r3 = await swrFetch(scopeA, 'product:catalog', fetcher, { forceRefresh: true });
    expect(r3.items).toEqual(['fresh-v2']);
    expect(fetcher).toHaveBeenCalledTimes(2);

    // Stale entry (> 45s TTL): getCached still returns stale data synchronously while swrFetch revalidates in background
    setCached(scopeA, 'product:catalog', { items: ['stale-v0'] }, SWR_DEFAULT_TTL_MS, Date.now() - SWR_DEFAULT_TTL_MS - 5000);
    const staleEntry = getCachedEntry<{ items: string[] }>(scopeA, 'product:catalog');
    expect(staleEntry?.stale).toBe(true);
    expect(staleEntry?.value.items).toEqual(['stale-v0']);
    const r4 = await swrFetch(scopeA, 'product:catalog', fetcher);
    expect(r4.items).toEqual(['cached-v1']);
    expect(fetcher).toHaveBeenCalledTimes(3);

    // Mutation invalidation drops matching prefix
    invalidateSwr('product:');
    expect(getCached(scopeA, 'product:catalog')).toBeUndefined();

    // Repopulate then switch viewer role -> auto-clears entire SWR store (zero cross-role leakage!)
    setCached(scopeA, 'plan:portfolio', { revenue: 999 });
    const scopeEngineer = clearSwrOnViewerChange({ userId: 'u1', roles: ['rd_member'] });
    expect(scopeEngineer).toBe('u1::rd_member');
    expect(getCached(scopeEngineer, 'plan:portfolio')).toBeUndefined();
    expect(getCached(scopeA, 'plan:portfolio')).toBeUndefined();
  });

  it('kills the duplicate rdWorkbench:snapshot storm across repeated sidebar hover prefetch and route switches', async () => {
    const { viewer } = makeViewer('u-perf', ['rd_pmo']);
    const client = {
      request: vi.fn(async ({ url, params }: { url: string; params?: Record<string, unknown> }) => ({
        data: { data: { url, params, projects: [{ id: 'P1', n: 'Demo', hasWf: 0 }], workflows: {}, roadmap: [], today: '2026-12-16', items: [] } },
      })),
    };
    const preload = vi.fn(async () => {});
    const prefetch = createPrefetch(
      { getSnapshot: () => viewer, subscribe: () => () => {} },
      client as any,
      preload,
    );

    // First full snapshot fetch (e.g. visiting /rd/ipd/projects)
    await refreshSnapshot(viewer, client as any, false, 'full');
    const snapshotCallsAfterFull = client.request.mock.calls.filter(([c]) => c.url === 'rdWorkbench:snapshot').length;
    expect(snapshotCallsAfterFull).toBe(1);

    // Simulate mouse sweeping across 6 sidebar items (projects, tasks, requirements, risks, issues, insights)
    await Promise.all([
      prefetch('/rd/ipd/projects'),
      prefetch('/rd/ipd/tasks'),
      prefetch('/rd/ipd/requirements'),
      prefetch('/rd/ipd/risks'),
      prefetch('/rd/ipd/issues'),
      prefetch('/rd/insights'),
    ]);
    // Second sequential pass simulating switch-backs
    await refreshSnapshot(viewer, client as any, false, 'projects');
    await refreshSnapshot(viewer, client as any, false, 'full');

    // ZERO duplicate snapshot requests within 45s TTL (full superset satisfies projects too!)
    const totalSnapshotCalls = client.request.mock.calls.filter(([c]) => c.url === 'rdWorkbench:snapshot').length;
    expect(totalSnapshotCalls).toBe(1);
    expect(cachedOverview(viewer, 'projects')?.snapshot).toBeTruthy();
  });

  it('hydrates PlanRoadmapView synchronously on remount with ZERO loading flash and ZERO duplicate network fetch within TTL', async () => {
    const request = vi.fn(async ({ url }: { url: string; params?: Record<string, unknown> }) => {
      if (url === 'rdWorkbench:productCatalogList') {
        return {
          data: {
            data: {
              items: [{
                id: 1,
                product_code: 'P-1',
                name: '样机一号',
                product_line: '声学线',
                lifecycle_kind: 'formal',
                lifecycle_stage: 'developing',
                identity_source: 'merged',
              }],
              total: 1,
            },
          },
        };
      }
      if (url === 'rdWorkbench:productVersionsList') {
        return {
          data: {
            data: {
              items: [{
                id: 10,
                product_id: 1,
                version_code: 'V2.0',
                version_track: 'in_dev',
                status: 'in_dev',
                target_release_date: '2026-10-01',
              }],
              total: 1,
            },
          },
        };
      }
      return { data: { data: { items: [], total: 0 } } };
    });

    const first = render(
      <WithWorkbenchRole role="rd_pmo">
        <PlanRoadmapView apiClient={{ request } as any} />
      </WithWorkbenchRole>,
    );
    await waitFor(() => {
      expect(screen.getByText('V2.0')).toBeTruthy();
    });
    const callsAfterFirst = request.mock.calls.length;
    expect(callsAfterFirst).toBe(3);
    first.unmount();

    // Remount: data renders synchronously on first frame with ZERO loading text and ZERO extra requests
    const second = render(
      <WithWorkbenchRole role="rd_pmo">
        <PlanRoadmapView apiClient={{ request } as any} />
      </WithWorkbenchRole>,
    );
    expect(second.container.textContent).toContain('V2.0');
    expect(second.container.textContent).not.toContain('正在加载产品路标');
    expect(request.mock.calls.length).toBe(callsAfterFirst);
  });
});
