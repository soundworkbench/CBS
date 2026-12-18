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
  setCached,
  swrFetch,
  WARM_MAP,
} from '../src/client/api/routeCache';
import { PREFETCH_ROUTE_MANIFEST } from '../src/client/api/prefetch';
import { InsightRecommendationsPanel } from '../src/client/insight-actions/InsightRecommendationsPanel';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function makeViewer(viewerKey: string, roles: string[]): RdViewer {
  const controller = new AbortController();
  return {
    viewerKey,
    roles,
    permissions: [
      '/rd/plan/insights',
      '/rd/ipd/tasks',
      '/rd/plm/parts',
      '/rd/plm/bom',
      '/rd/eng/prototypes',
      '/rd/settings/mcp',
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

  it('WARM_MAP[/rd/plan/insights] warms insightRecsList (status=open) and insightSyncStatus instead of insightsList', () => {
    const specs = WARM_MAP['/rd/plan/insights'];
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
      if (url === 'rdWorkbench:ipdTasksList') {
        return { status: 200, data: { data: { items: [], total: 0 } } };
      }
      if (url === 'rdWorkbench:insightRecsList') {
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
      if (url === 'rdWorkbench:insightSyncStatus') {
        return { status: 200, data: { data: { mode: 'local_only', endpoint_host: null } } };
      }
      return { status: 200, data: { data: {} } };
    });
    const client = { request } as unknown as APIClientLike;

    // 1. Page cache (pages.tasks) should NOT force refresh on second hover
    await prefetchPage('/rd/ipd/tasks', viewer, client);
    await prefetchPage('/rd/ipd/tasks', viewer, client);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'rdWorkbench:ipdTasksList')).toHaveLength(1);
    expect(pages.tasks.get(viewer)).toBeDefined();

    // 2. Insights route warms insightRecsList + insightSyncStatus and skips insightsList
    await prefetchPage('/rd/plan/insights', viewer, client);
    await prefetchPage('/rd/plan/insights', viewer, client);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'rdWorkbench:insightRecsList')).toHaveLength(1);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'rdWorkbench:insightSyncStatus')).toHaveLength(1);
    expect(request.mock.calls.filter(([arg]) => arg.url === 'rdWorkbench:insightsList')).toHaveLength(0);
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
      if (url === 'rdWorkbench:insightRecsList') {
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
      if (url === 'rdWorkbench:insightSyncStatus') {
        return {
          status: 200,
          data: { data: { mode: 'local_only', endpoint_host: null } },
        };
      }
      return { status: 200, data: { data: {} } };
    });
    const client = { request } as unknown as APIClientLike;

    // Warm via prefetchPage first (simulating hover or previous visit)
    await prefetchPage('/rd/plan/insights', viewerA, client);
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
        if (url === 'rdWorkbench:accessProfileMe') return mePromise;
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
});
