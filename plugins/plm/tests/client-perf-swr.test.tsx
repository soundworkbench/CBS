// @vitest-environment jsdom
import React from 'react';
import { act } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { APIClientLike } from '@nocobase/client';
import { RD_SHELL_DOMAIN, type RdViewer } from '../src/shared/shell-domain';
import { ViewerContext } from '../src/client/viewer';
import {
  AccessControlProvider,
  useWorkbenchCapabilities,
} from '../src/client/access-control/AccessControlContext';
import {
  bumpRoleRevision,
  clearSwrCache,
  getCached,
  pages,
  prefetchPage,
  prefetchSwrRoute,
  setCached,
  swrFetch,
  WARM_MAP,
} from '../src/client/api/routeCache';
import {
  createPrefetch,
  IDLE_WARM_API_ROUTES,
  PREFETCH_ROUTE_MANIFEST,
  prefetchPage as triggerPrefetchPage,
} from '../src/client/api/prefetch';
import { InsightRecommendationsPanel } from '../src/client/insight-actions/InsightRecommendationsPanel';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeViewer(viewerKey: string, roles: string[]): RdViewer {
  const controller = new AbortController();
  return {
    viewerKey,
    roles,
    permissions: [
      '/plm/plan/insights',
      '/plm/ipd/projects',
      '/plm/ipd/tasks',
      '/plm/ipd/reviews',
      '/plm/plm/parts',
      '/plm/plm/bom',
      '/plm/eng/prototypes',
      '/plm/settings/mcp',
    ],
    bootstrap: { viewerKey, domains: [{ id: 'rd' }] },
    signal: controller.signal,
    isCurrent: () => !controller.signal.aborted,
  };
}

describe('Wave 1A Client Perf, Prefetch Parity & SWR Cache', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    clearSwrCache();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    clearSwrCache();
  });

  it('WARM_MAP[/plm/plan/insights] warms insightRecsList (status=open) and insightSyncStatus instead of insightsList', () => {
    const specs = WARM_MAP['/plm/plan/insights'];
    expect(specs).toBeDefined();
    expect(specs.map((s) => s[1])).toEqual(['insightRecsList', 'insightSyncStatus']);
    expect(specs[0][2]).toEqual({ status: 'open' });
    expect(specs.some((s) => s[1] === 'insightsList')).toBe(false);
  });

  it('PREFETCH_ROUTE_MANIFEST covers all 22 leaf routes in RD_SHELL_DOMAIN.menus', () => {
    const leafPaths = RD_SHELL_DOMAIN.menus.flatMap((group) => group.children.map((c) => c.path));
    expect(leafPaths.length).toBe(22);
    for (const leaf of leafPaths) {
      expect(PREFETCH_ROUTE_MANIFEST[leaf], `Missing prefetch manifest entry for ${leaf}`).toBeDefined();
      expect(PREFETCH_ROUTE_MANIFEST[leaf].preloadChunks.length).toBeGreaterThan(0);
    }
  });

  it('non-forcing prefetchPage hits fresh cache with 0 duplicate requests', async () => {
    const viewer = makeViewer('u-100', ['rd_member']);
    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url === 'plmWorkbench:ipdTasksList') {
        return { status: 200, data: { data: { items: [], total: 0 } } };
      }
      if (url === 'plmWorkbench:insightRecsList') {
        return {
          status: 200,
          data: {
            data: {
              rows: [],
              total: 0,
              countsByType: { new_charter: 0, product_upgrade: 0, tech_preresearch: 0, tender_compliance: 0 },
              countsByStatus: { open: 0, adopted: 0, snoozed: 0, dismissed: 0 },
            },
          },
        };
      }
      if (url === 'plmWorkbench:insightSyncStatus') {
        return { status: 200, data: { data: { mode: 'local_only', endpoint_host: null } } };
      }
      return { status: 200, data: { data: {} } };
    });
    const client = { request } as unknown as APIClientLike;

    // 1. Page cache (pages.tasks) should NOT force refresh on second hover
    await prefetchPage('/plm/ipd/tasks', viewer, client);
    await prefetchPage('/plm/ipd/tasks', viewer, client);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'plmWorkbench:ipdTasksList')).toHaveLength(1);
    expect(pages.tasks.get(viewer)).toBeDefined();

    // 2. Insights route warms insightRecsList + insightSyncStatus and skips insightsList
    await prefetchPage('/plm/plan/insights', viewer, client);
    await prefetchPage('/plm/plan/insights', viewer, client);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'plmWorkbench:insightRecsList')).toHaveLength(1);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'plmWorkbench:insightSyncStatus')).toHaveLength(1);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'plmWorkbench:insightsList')).toHaveLength(0);
  });

  it('second mount of InsightRecommendationsPanel renders synchronously with zero loading/sync flicker and clears on account switch', async () => {
    const viewerA = makeViewer('u-alice', ['rd_pmo']);
    const recRow = {
      id: 1,
      rec_code: 'REC-001',
      rec_type: 'product_upgrade',
      title: '声学传感器降噪升级建议',
      rationale: '现场 RMA 回流噪声告警上升',
      recommended_action: '立项优化前置滤波电路',
      priority: 'P1',
      status: 'open',
      lock_version: 1,
      evidence_json: [],
      created_at: '2026-12-18T00:00:00Z',
    };

    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url === 'plmWorkbench:insightRecsList') {
        return {
          status: 200,
          data: {
            data: {
              rows: [recRow],
              total: 1,
              countsByType: { new_charter: 0, product_upgrade: 1, tech_preresearch: 0, tender_compliance: 0 },
              countsByStatus: { open: 1, adopted: 0, snoozed: 0, dismissed: 0 },
            },
          },
        };
      }
      if (url === 'plmWorkbench:insightSyncStatus') {
        return {
          status: 200,
          data: { data: { mode: 'local_only', endpoint_host: null } },
        };
      }
      return { status: 200, data: { data: {} } };
    });
    const client = { request } as unknown as APIClientLike;

    // Warm via prefetchPage first (simulating hover or previous visit)
    await prefetchPage('/plm/plan/insights', viewerA, client);
    expect(request).toHaveBeenCalledTimes(2);

    // Mount panel: synchronous first paint must already show data and sync status with 0 flicker
    root = createRoot(container);
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewerA}>
          <InsightRecommendationsPanel apiClient={client} canWrite={false} />
        </ViewerContext.Provider>,
      );
    });

    expect(container.textContent).toContain('声学传感器降噪升级建议');
    expect(container.textContent).toContain('仅本地情报模式');
    expect(container.textContent).not.toContain('正在获取同步状态…');
    expect(container.textContent).not.toContain('正在加载研发洞察行动建议...');
    // Fresh SWR cache -> 0 additional network calls on re-entry
    expect(request).toHaveBeenCalledTimes(2);

    // Switch account -> SWR cache must be wiped
    const viewerB = makeViewer('u-bob', ['rd_viewer']);
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewerB}>
          <InsightRecommendationsPanel apiClient={client} canWrite={false} />
        </ViewerContext.Provider>,
      );
    });
    expect(request).toHaveBeenCalledTimes(4);

    // auth:signOut event -> SWR cache immediately cleared
    window.dispatchEvent(new Event('auth:signOut'));
    expect(getCached('u-bob::rd_viewer', 'insights:sync-status')).toBeUndefined();
  });

  it('swrFetch clears cache on 401/403 and bumpRoleRevision invalidates scope', async () => {
    const scope = 'u-sec::rd_member';
    setCached(scope, 'secret:key', { ok: true });
    expect(getCached(scope, 'secret:key')).toEqual({ ok: true });

    await expect(
      swrFetch(scope, 'forbidden:key', async () => {
        throw Object.assign(new Error('Forbidden'), { status: 403 });
      }),
    ).rejects.toThrow('Forbidden');
    expect(getCached(scope, 'secret:key')).toBeUndefined();

    setCached(scope, 'role:key', { ok: true });
    const nextRev = bumpRoleRevision();
    expect(nextRev).toBeGreaterThan(0);
    expect(getCached(scope, 'role:key')).toBeUndefined();
  });

  it('AccessControlProvider hydrates from viewer.roles and does not clear SWR when background accessProfileMe roles match', async () => {
    const viewer = makeViewer('u-pmo', ['rd_pmo']);
    let resolveMe!: (val: unknown) => void;
    const mePromise = new Promise((r) => { resolveMe = r; });
    const client = {
      request: vi.fn(async ({ url }: { url: string }) => {
        if (url === 'plmWorkbench:accessProfileMe') return mePromise;
        return { status: 200, data: { data: {} } };
      }),
    } as unknown as APIClientLike;

    const observedRoles: string[][] = [];
    function Probe() {
      const cap = useWorkbenchCapabilities();
      observedRoles.push([...cap.roles]);
      return <div data-testid="probe">{cap.roles.join(',')}</div>;
    }

    const scope = `u-pmo::rd_pmo`;
    setCached(scope, 'biz:overview', { kpi: 42 });

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewer}>
          <AccessControlProvider apiClient={client}>
            <Probe />
          </AccessControlProvider>
        </ViewerContext.Provider>,
      );
    });

    // Hydrated synchronously without flashing empty roles
    expect(observedRoles[0]).toEqual(['rd_pmo']);
    expect(container.textContent).toContain('rd_pmo');

    // Background accessProfileMe resolves with same roles -> SWR remains intact
    await act(async () => {
      resolveMe({
        status: 200,
        data: {
          data: {
            userId: 'u-pmo',
            displayName: 'PMO',
            roles: ['rd_pmo'],
            standardRoles: ['rd_pmo'],
            primaryRole: 'rd_pmo',
            primaryRoleLabel: '研发PMO',
            isAdmin: false,
            capabilities: { canWriteWorkbench: true },
          },
        },
      });
      await Promise.resolve();
    });

    expect(observedRoles.every((r) => r.includes('rd_pmo'))).toBe(true);
    expect(getCached(scope, 'biz:overview')).toEqual({ kpi: 42 });
  });

  it('createPrefetch respects idle vs hover intent: idle skips heavy APIs while warming lightweight routes, hover/default warms full APIs', async () => {
    expect([...IDLE_WARM_API_ROUTES]).toEqual(['/plm/plan/insights', '/plm/ipd/projects', '/plm/ipd/tasks']);

    const viewer = makeViewer('u-idle', ['rd_pmo']);
    const source = {
      getSnapshot: () => viewer,
      subscribe: () => () => undefined,
    };
    const preload = vi.fn(async () => undefined);
    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url === 'plmWorkbench:insightRecsList') {
        return {
          status: 200,
          data: {
            data: {
              rows: [],
              total: 0,
              countsByType: { new_charter: 0, product_upgrade: 0, tech_preresearch: 0, tender_compliance: 0 },
              countsByStatus: { open: 0, adopted: 0, snoozed: 0, dismissed: 0 },
            },
          },
        };
      }
      if (url === 'plmWorkbench:insightSyncStatus') {
        return { status: 200, data: { data: { mode: 'local_only', endpoint_host: null } } };
      }
      return { status: 200, data: { data: { items: [], total: 0 } } };
    });
    const client = { request } as unknown as APIClientLike;
    const prefetch = createPrefetch(source, client, preload);

    // 1. idle on heavy routes (/plm/plm/parts, /plm/ipd/reviews) -> only preload, 0 API calls
    await prefetch('/plm/plm/parts', { intent: 'idle' });
    await prefetch('/plm/ipd/reviews', { intent: 'idle' });
    expect(preload).toHaveBeenCalledWith('/plm/plm/parts');
    expect(preload).toHaveBeenCalledWith('/plm/ipd/reviews');
    expect(request).toHaveBeenCalledTimes(0);

    // 2. idle via exported prefetchPage helper on heavy route -> still 0 API calls
    await triggerPrefetchPage('/plm/plm/parts', { intent: 'idle' });
    expect(request).toHaveBeenCalledTimes(0);

    // 3. idle on whitelisted lightweight route (/plm/plan/insights) -> preload + API warm
    await prefetch('/plm/plan/insights', { intent: 'idle' });
    expect(preload).toHaveBeenCalledWith('/plm/plan/insights');
    expect(request.mock.calls.some(([arg]) => arg.url === 'plmWorkbench:insightRecsList')).toBe(true);
    expect(request.mock.calls.some(([arg]) => arg.url === 'plmWorkbench:insightSyncStatus')).toBe(true);

    // 4. hover on /plm/plm/parts -> immediately warms plmParts
    request.mockClear();
    await prefetch('/plm/plm/parts', { intent: 'hover' });
    expect(request.mock.calls.some(([arg]) => arg.url === 'plmWorkbench:plmParts')).toBe(true);

    // 5. omitted options (1-arg backward compat) on /plm/plm/parts after cache clear -> immediately warms plmParts
    clearSwrCache();
    request.mockClear();
    const freshViewer = makeViewer('u-hover-default', ['rd_pmo']);
    const defaultPrefetch = createPrefetch(
      { getSnapshot: () => freshViewer, subscribe: () => () => undefined },
      client,
      preload,
    );
    await defaultPrefetch('/plm/plm/parts');
    expect(request.mock.calls.some(([arg]) => arg.url === 'plmWorkbench:plmParts')).toBe(true);
  });

  it('InsightRecommendationsPanel never shows stale viewer A data on out-of-order responses or failed viewer B requests', async () => {
    const viewerA = makeViewer('u-alice-iso', ['rd_pmo']);
    const viewerB = makeViewer('u-bob-iso', ['rd_viewer']);

    const recA = {
      id: 101,
      rec_code: 'REC-A-101',
      rec_type: 'product_upgrade',
      title: '仅账号A可见的机密声学建议',
      rationale: 'A 侧内部数据',
      recommended_action: 'A 侧行动',
      priority: 'P0',
      status: 'open',
      lock_version: 1,
      evidence_json: [],
      created_at: '2026-12-18T00:00:00Z',
    };
    const recB = {
      id: 202,
      rec_code: 'REC-B-202',
      rec_type: 'tech_preresearch',
      title: '账号B专属预研建议',
      rationale: 'B 侧公开数据',
      recommended_action: 'B 侧行动',
      priority: 'P1',
      status: 'open',
      lock_version: 1,
      evidence_json: [],
      created_at: '2026-12-18T00:00:00Z',
    };

    // Scenario 1: Out-of-order response (A's request resolves AFTER B's request)
    let resolveAList!: (val: unknown) => void;
    let resolveASync!: (val: unknown) => void;
    let listCallCount = 0;
    let syncCallCount = 0;

    const outOfOrderClient = {
      request: vi.fn(({ url }: { url: string }) => {
        if (url === 'plmWorkbench:insightRecsList') {
          listCallCount += 1;
          if (listCallCount === 1) {
            return new Promise((r) => { resolveAList = r; });
          }
          return Promise.resolve({
            status: 200,
            data: {
              data: {
                rows: [recB],
                total: 1,
                countsByType: { new_charter: 0, product_upgrade: 0, tech_preresearch: 1, tender_compliance: 0 },
                countsByStatus: { open: 1, adopted: 0, snoozed: 0, dismissed: 0 },
              },
            },
          });
        }
        if (url === 'plmWorkbench:insightSyncStatus') {
          syncCallCount += 1;
          if (syncCallCount === 1) {
            return new Promise((r) => { resolveASync = r; });
          }
          return Promise.resolve({
            status: 200,
            data: { data: { mode: 'local_only', endpoint_host: null } },
          });
        }
        return Promise.resolve({ status: 200, data: { data: {} } });
      }),
    } as unknown as APIClientLike;

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewerA}>
          <InsightRecommendationsPanel apiClient={outOfOrderClient} canWrite={false} />
        </ViewerContext.Provider>,
      );
    });

    // Switch to viewer B while viewer A's requests are still in flight
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewerB}>
          <InsightRecommendationsPanel apiClient={outOfOrderClient} canWrite={false} />
        </ViewerContext.Provider>,
      );
    });
    expect(container.textContent).toContain('账号B专属预研建议');
    expect(container.textContent).not.toContain('仅账号A可见的机密声学建议');

    // Now viewer A's old requests resolve late -> must be completely ignored
    await act(async () => {
      resolveAList({
        status: 200,
        data: {
          data: {
            rows: [recA],
            total: 1,
            countsByType: { new_charter: 0, product_upgrade: 1, tech_preresearch: 0, tender_compliance: 0 },
            countsByStatus: { open: 1, adopted: 0, snoozed: 0, dismissed: 0 },
          },
        },
      });
      resolveASync({
        status: 200,
        data: { data: { mode: 'live_api', endpoint_host: 'secret-a.internal' } },
      });
      await Promise.resolve();
    });

    expect(container.textContent).toContain('账号B专属预研建议');
    expect(container.textContent).not.toContain('仅账号A可见的机密声学建议');
    expect(container.textContent).not.toContain('secret-a.internal');

    // Scenario 2: viewer A already rendered data, then switch to viewer B whose requests FAIL
    await act(async () => {
      root!.unmount();
    });
    clearSwrCache();

    let failPhase = false;
    const failOnBClient = {
      request: vi.fn(async ({ url }: { url: string }) => {
        if (failPhase) {
          throw Object.assign(new Error('Forbidden for viewer B'), { status: 403 });
        }
        if (url === 'plmWorkbench:insightRecsList') {
          return {
            status: 200,
            data: {
              data: {
                rows: [recA],
                total: 1,
                countsByType: { new_charter: 0, product_upgrade: 1, tech_preresearch: 0, tender_compliance: 0 },
                countsByStatus: { open: 1, adopted: 0, snoozed: 0, dismissed: 0 },
              },
            },
          };
        }
        if (url === 'plmWorkbench:insightSyncStatus') {
          return {
            status: 200,
            data: { data: { mode: 'live_api', endpoint_host: 'secret-a.internal' } },
          };
        }
        return { status: 200, data: { data: {} } };
      }),
    } as unknown as APIClientLike;

    root = createRoot(container);
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewerA}>
          <InsightRecommendationsPanel apiClient={failOnBClient} canWrite={false} />
        </ViewerContext.Provider>,
      );
    });
    expect(container.textContent).toContain('仅账号A可见的机密声学建议');
    expect(container.textContent).toContain('secret-a.internal');

    // Switch to viewer B with failing requests -> viewer A's data & sync status MUST NOT remain visible
    failPhase = true;
    await act(async () => {
      root!.render(
        <ViewerContext.Provider value={viewerB}>
          <InsightRecommendationsPanel apiClient={failOnBClient} canWrite={false} />
        </ViewerContext.Provider>,
      );
    });
    expect(container.textContent).not.toContain('仅账号A可见的机密声学建议');
    expect(container.textContent).not.toContain('secret-a.internal');
    expect(container.querySelector('[data-testid="insight-actions-error"]')?.textContent).toContain('没有权限执行此操作');
    expect(container.textContent).toContain('同步状态暂不可用');
  });

  it('skips bizOverviewSummary in WARM_MAP and prefetchSwrRoute for roles without financial permission (zero financial queries)', async () => {
    for (const route of ['/plm', '/plm/biz/overview', '/plm/plan/portfolio']) {
      const bizSpec = WARM_MAP[route].find((spec) => spec[1] === 'bizOverviewSummary');
      expect(bizSpec, `${route} should define bizOverviewSummary`).toBeDefined();
      expect(bizSpec?.[3], `${route} bizOverviewSummary must require canViewFinancials`).toBe(true);
    }

    const request = vi.fn(async (_arg: { url: string }) => ({ status: 200, data: { data: {} } }));
    const client = { request } as unknown as APIClientLike;

    // Member / Viewer without financial permission -> zero bizOverviewSummary requests
    await prefetchSwrRoute('/plm/biz/overview', { userId: 'u-member', roles: ['rd_member'] }, client, {
      canViewFinancials: false,
    });
    await prefetchSwrRoute('/plm', { userId: 'u-viewer', roles: ['rd_viewer'] }, client, {
      canViewFinancials: false,
    });
    await prefetchSwrRoute('/plm/plan/portfolio', { userId: 'u-viewer', roles: ['rd_viewer'] }, client, {
      canViewFinancials: false,
    });
    expect(request.mock.calls.filter(([arg]) => arg.url === 'plmWorkbench:bizOverviewSummary')).toHaveLength(0);

    // Financial-authorized role -> warms bizOverviewSummary normally
    await prefetchSwrRoute('/plm/biz/overview', { userId: 'u-admin', roles: ['rd_builder'] }, client, {
      canViewFinancials: true,
    });
    expect(request.mock.calls.filter(([arg]) => arg.url === 'plmWorkbench:bizOverviewSummary')).toHaveLength(1);
  });
});
