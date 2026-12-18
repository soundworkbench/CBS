import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installDisplayIdentity } from '../../../plugins/workbench-shell/src/client/display-identity';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import type { ShellBootstrap } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient } from '../src/nocobase-compat';

const { preloadRouteMock, prefetchPageMock, refreshSnapshotMock, refreshPlanningMock } = vi.hoisted(() => ({
  preloadRouteMock: vi.fn(async (_path: string) => {}),
  prefetchPageMock: vi.fn(async () => {}),
  refreshSnapshotMock: vi.fn(async () => {}),
  refreshPlanningMock: vi.fn(async () => {}),
}));

vi.mock('../../../plugins/rd/src/client/components/RdWorkbenchApp', () => ({
  RdWorkbenchApp: () => null,
  preloadRoute: preloadRouteMock,
}));

vi.mock('../../../plugins/rd/src/client/api/routeCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../plugins/rd/src/client/api/routeCache')>();
  return {
    ...actual,
    prefetchPage: prefetchPageMock,
  };
});

vi.mock('../../../plugins/rd/src/client/api/overviewCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../plugins/rd/src/client/api/overviewCache')>();
  return {
    ...actual,
    refreshSnapshot: refreshSnapshotMock,
    refreshPlanning: refreshPlanningMock,
  };
});

import { prefetch } from '../src/views/RdView';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rdViewPath = path.resolve(__dirname, '../src/views/RdView.tsx');

const identity = installDisplayIdentity(workbenchRegistry);
const instance = {};
const owner = {};

const rdBootstrap: ShellBootstrap = {
  viewerKey: 'rd-member-1',
  roles: ['rd_member'],
  domains: [
    {
      id: 'rd',
      shortName: 'RD',
      group: 'core-process',
      basePath: '/rd',
      menus: [
        {
          key: 'dev',
          label: 'Dev',
          path: '/rd/dev',
          children: [
            { key: 'projects', label: 'Projects', path: '/rd/ipd/projects' },
            { key: 'tasks', label: 'Tasks', path: '/rd/ipd/tasks' },
          ],
        },
      ],
    },
  ],
  defaultLandingPath: '/rd',
  preferences: { favorites: [], theme: 'light', defaultHome: null },
  pending: { count: 0, items: [] },
};

afterEach(() => {
  identity.dispose(instance);
  vi.clearAllMocks();
});

describe('RdView prefetch integration', () => {
  it('statically delegates to plugins/rd createPrefetch or prefetchPage instead of a preloadRoute-only stub', () => {
    const source = readFileSync(rdViewPath, 'utf8');
    const usesRdPrefetch =
      /from\s+['"][^'"]*plugins\/rd\/src\/client\/api\/prefetch['"]/.test(source) &&
      /\bcreatePrefetch\s*\(/.test(source);
    const usesPrefetchPage = /\bprefetchPage\s*\(/.test(source);
    expect(usesRdPrefetch || usesPrefetchPage).toBe(true);
  });

  it('triggers both route chunk preload and page-level API prefetch for authorized RD paths', async () => {
    identity.claim(instance);
    identity.publish(instance, owner, () => true, () => {}, rdBootstrap);
    const client = new APIClient();

    await prefetch('/rd/ipd/projects?tab=list#top', client);

    expect(preloadRouteMock).toHaveBeenCalledExactlyOnceWith('/rd/ipd/projects');
    expect(prefetchPageMock).toHaveBeenCalledTimes(1);
    expect(prefetchPageMock.mock.calls[0]?.[0]).toBe('/rd/ipd/projects');
    expect(prefetchPageMock.mock.calls[0]?.[2]).toBe(client);
  });

  it('skips prefetch when viewer is unconfirmed or lacks permission for the target path', async () => {
    const client = new APIClient();

    // Unconfirmed / cleared viewer
    await prefetch('/rd/ipd/projects', client);
    expect(preloadRouteMock).not.toHaveBeenCalled();
    expect(prefetchPageMock).not.toHaveBeenCalled();

    // Confirmed viewer without permission to /rd/admin
    identity.claim(instance);
    identity.publish(instance, owner, () => true, () => {}, rdBootstrap);
    await prefetch('/rd/admin', client);
    expect(preloadRouteMock).not.toHaveBeenCalled();
    expect(prefetchPageMock).not.toHaveBeenCalled();
  });
});
