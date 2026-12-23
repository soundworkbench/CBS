import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDisplayIdentity } from '../../../plugins/workbench-shell/src/client/display-identity';
import { workbenchRegistry } from '../../../plugins/workbench-shell/src/shared/browser-registry';
import type { ShellBootstrap, WorkbenchDomain } from '../../../plugins/workbench-shell/src/shared/registration';
import { APIClient, APIClientProvider } from '../src/nocobase-compat';

const { mockPrefetchFn, mockCreatePrefetch, mockPreloadRoute, mockGetPrefetchIntent } = vi.hoisted(() => {
  const fn = vi.fn(async (_path: string, _opts?: { intent?: 'hover' | 'idle' }) => {});
  return {
    mockPrefetchFn: fn,
    mockCreatePrefetch: vi.fn(() => fn),
    mockPreloadRoute: vi.fn(async () => {}),
    mockGetPrefetchIntent: vi.fn<(_path: string) => 'hover' | 'idle'>(() => 'idle'),
  };
});

vi.mock('../../../plugins/plm/src/client/components/RdWorkbenchApp', () => ({
  RdWorkbenchApp: () => <div data-testid="rd-app">RD App</div>,
  preloadRoute: mockPreloadRoute,
}));

vi.mock('../../../plugins/plm/src/client/api/prefetch', () => ({
  createPrefetch: mockCreatePrefetch,
}));

vi.mock('../../../plugins/plm/src/client/api/injectAllApiClients', () => ({
  injectAllWorkbenchApiClients: vi.fn(),
}));

vi.mock('../src/view-prefetch', () => ({
  getPrefetchIntent: mockGetPrefetchIntent,
}));

import RdView from '../src/views/RdView';

const displayIdentity = installDisplayIdentity(workbenchRegistry);

const rdDomain: WorkbenchDomain = {
  id: 'rd',
  shortName: 'RD',
  displayTitle: 'R&D Workspace',
  group: 'core-process',
  basePath: '/rd',
  menus: [
    {
      key: 'ipd',
      label: 'IPD',
      path: '/rd/ipd',
      children: [
        { key: 'projects', label: 'Projects', path: '/rd/ipd/projects' },
        { key: 'tasks', label: 'Tasks', path: '/rd/ipd/tasks' },
      ],
    },
  ],
};

const rdBootstrap: ShellBootstrap = {
  viewerKey: 'rd-member-1',
  roles: ['member'],
  domains: [rdDomain],
  defaultLandingPath: '/rd',
  preferences: { favorites: [], defaultHome: null, theme: 'light' },
  pending: { count: 0, items: [] },
};

describe('RdView prefetch delegation & anti-drift guard', () => {
  const instance = {};
  const owner = {};

  beforeEach(() => {
    vi.clearAllMocks();
    displayIdentity.claim(instance);
    displayIdentity.publish(instance, owner, () => true, () => {}, rdBootstrap);
  });

  afterEach(() => {
    cleanup();
    displayIdentity.clear(instance);
    displayIdentity.dispose(instance);
  });

  it('delegates RdView prefetch to createPrefetch and forwards { intent: getPrefetchIntent(path) }', async () => {
    const client = new APIClient({ onUnauthorized: vi.fn() });
    render(
      <APIClientProvider client={client}>
        <RdView />
      </APIClientProvider>,
    );

    await waitFor(() => {
      expect(workbenchRegistry.getSnapshot().some((item) => item.id === 'rd')).toBe(true);
    });

    const entry = workbenchRegistry.getSnapshot().find((item) => item.id === 'rd')!;
    expect(entry.prefetch).toBeTypeOf('function');

    mockGetPrefetchIntent.mockReturnValueOnce('hover');
    await entry.prefetch!('/rd/ipd/projects');

    expect(mockCreatePrefetch).toHaveBeenCalledWith(workbenchRegistry.viewerV1, client, mockPreloadRoute);
    expect(mockGetPrefetchIntent).toHaveBeenCalledWith('/rd/ipd/projects');
    expect(mockPrefetchFn).toHaveBeenCalledWith('/rd/ipd/projects', { intent: 'hover' });

    mockGetPrefetchIntent.mockReturnValueOnce('idle');
    await entry.prefetch!('/rd/ipd/tasks');
    expect(mockPrefetchFn).toHaveBeenLastCalledWith('/rd/ipd/tasks', { intent: 'idle' });
  });

  it('guards RdView.tsx source against drifting away from createPrefetch and intent forwarding', () => {
    const __dirname = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(path.resolve(__dirname, '../src/views/RdView.tsx'), 'utf8');

    expect(source).toContain("from '../../../../plugins/plm/src/client/api/prefetch'");
    expect(source).toContain('createPrefetch(');
    expect(source).toContain("from '../view-prefetch'");
    expect(source).toContain('getPrefetchIntent(path)');
    expect(source).toContain('{ intent: getPrefetchIntent(path) }');
    expect(source).not.toContain('refreshSnapshot');
    expect(source).not.toContain('refreshPlanning');
    expect(source).not.toContain('routeData');
  });
});
