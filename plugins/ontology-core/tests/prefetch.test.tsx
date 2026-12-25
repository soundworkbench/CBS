// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../workbench-shell/src/shared/browser-registry';
import { OntologyRoute } from '../src/client/OntologyRoute';
import { registerPlatform, refreshEvent } from '../src/client/adapters';
import { usingHost } from '../src/client/host-api';
import { directoryQuery, latestSyncQuery } from '../src/client/queries';
import { conflict, maker } from './fixtures';

const paths = ['/platform', '/platform/conflicts', '/platform/crosswalk'];
function identity(viewerKey: string, permissions = paths, root = 'entities') {
  const controller = new AbortController();
  return { viewerKey, permissions, controller, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    bootstrap: { domains: [{ id: 'platform', menus: [{ key: root, path: '/platform' }] }], pending: { items: [] } } };
}

let unregister: (() => void) | undefined;
afterEach(() => {
  cleanup();
  unregister?.();
  Reflect.deleteProperty(workbenchRegistry, 'viewerV1');
  vi.restoreAllMocks();
});

function setup(initial = identity('first')) {
  let viewer = initial;
  const listeners = new Set<() => void>();
  const registry = {
    getSnapshot: () => viewer,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  Object.defineProperty(workbenchRegistry, 'viewerV1', { configurable: true, value: registry });
  let pending = 1;
  const request = vi.fn(async ({ url, data }: { url: string; data: object }) => {
    function response(value: unknown) { return { data: { data: value } }; }
    switch (url) {
      case 'ontologyWorkbench:session': return response({ actor: maker });
      case 'ontologyWorkbench:listEntities': return response({ total: 540, nextOffset: 30, items: [{
        display_name: viewer.viewerKey + ' model', entity_id: 'model', entity_type: 'product_model', status: 'active',
      }] });
      case 'ontologyWorkbench:listCrosswalk': return response({ total: 7, nextOffset: null,
        items: [{ id: 'mapping', urn: 'urn:test:' + viewer.viewerKey, source_system: 'rd' }] });
      case 'ontologyWorkbench:listConflicts': return response({ total: 'state' in data && data.state === 'new' ? pending : 0,
        items: [conflict], nextOffset: null });
      case 'ontologyWorkbench:listSyncRuns': return response({ items: [{
        status: 'completed', source_system: 'feed', started_at: '2026-01-02T00:00:00Z',
      }] });
      case 'ontologyWorkbench:listLockedNodes': return response({ items: [], nextOffset: null });
      case 'ontologyWorkbench:applyConflictAction': pending = 0; return response({});
      default: throw new Error(url);
    }
  });
  const api = usingHost({ request }, registry.getSnapshot);
  unregister = registerPlatform(api, 'en-US');
  const entry = () => workbenchRegistry.getSnapshot().find(item => item.id === 'platform')!;
  const switchViewer = (next: typeof initial) => {
    viewer = next;
    for (const listener of listeners) listener();
  };
  const lists = () => request.mock.calls.filter(([config]) => config.url.includes(':list'));
  return { entry, api, lists, switchViewer, request };
}

it('retires the directory when the same user switches to the design role', async () => {
  const { entry, api, switchViewer, request } = setup();
  render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="en" /></MemoryRouter>);
  await screen.findByText('first model');
  request.mockClear();
  const design = { ...identity('first'), roles: ['design_system_viewer'] };
  act(() => switchViewer(design));
  expect(screen.queryByText('first model')).toBeNull();
  expect(screen.getByRole('button', { name: 'Try button' })).toBeTruthy();
  expect(api.peek?.('listEntities', JSON.stringify(directoryQuery))).toBeUndefined();
  await entry().prefetch!('/platform');
  await expect(api.call('listEntities', directoryQuery)).rejects.toMatchObject({ name: 'AbortError' });
  expect(request).not.toHaveBeenCalled();
});

it('warms all three pages once and renders the directory, statistics, queue and mappings synchronously', async () => {
  const { entry, api, lists, switchViewer } = setup();
  await Promise.all([...paths, ...paths].map(path => entry().prefetch!(path)));
  expect(lists()).toHaveLength(9);
  const view = render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="en-US" /></MemoryRouter>);
  expect(screen.getByText('first model')).toBeTruthy();
  expect(Array.from(view.container.querySelectorAll('.sw-stat-value'), node => node.textContent))
    .toEqual(['540', '1', '7', 'Completed']);
  const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
  tab('Conflict queue');
  expect(screen.getByRole('button', { name: /sample-a/ })).toBeTruthy();
  tab('URN crosswalk');
  expect(screen.getByText('urn:test:first')).toBeTruthy();
  tab('Master entity directory');
  expect(screen.getByText('first model')).toBeTruthy();
  await act(async () => {});
  expect(lists()).toHaveLength(9);
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('first model');
  expect(lists()).toHaveLength(16);

  act(() => switchViewer(identity('second')));
  expect(screen.queryByText('first model')).toBeNull();
  expect(api.peek?.('listSyncRuns', JSON.stringify(latestSyncQuery))).toBeUndefined();
  await screen.findByText('second model');
  act(() => { window.dispatchEvent(new Event('auth:signOut')); });
  expect(screen.queryByText('second model')).toBeNull();
  expect(api.peek?.('listEntities', JSON.stringify(directoryQuery))).toBeUndefined();
  act(() => switchViewer(identity('second')));
  expect(screen.queryByText('second model')).toBeNull();
  await screen.findByText('second model');
});

it('honors granted paths, the legacy conflict root and retired handles', async () => {
  const viewer = identity('legacy', ['/platform'], 'conflicts');
  const { entry, lists } = setup(viewer);
  await entry().prefetch!('/platform/crosswalk');
  expect(lists()).toHaveLength(0);
  await entry().prefetch!('/platform');
  expect(lists()).toMatchObject([[{ url: 'ontologyWorkbench:listConflicts', data: { offset: 0 } }]]);
  viewer.controller.abort();
  await entry().prefetch!('/platform');
  expect(lists()).toHaveLength(1);
});

it('recomputes the registered shell pending adapter after a decision in the fresh window', async () => {
  const { entry, api } = setup();
  const before = entry();
  await before.prefetch!('/platform');
  await before.prefetch!('/platform/conflicts');
  expect((await before.pendingCountAdapter!()).count).toBe(1);
  await api.call('applyConflictAction');
  window.dispatchEvent(new CustomEvent(refreshEvent, { detail: { domain: 'platform' } }));
  expect(entry()).not.toBe(before);
  expect(api.peek?.('listEntities', JSON.stringify(directoryQuery))).toBeUndefined();
  expect(api.peek?.('listConflicts', '{"offset":0}')).toBeUndefined();
  expect(await entry().pendingCountAdapter!()).toEqual({ count: 0, items: [] });
});

it('shares revalidation after 20 seconds and never revives an in-flight page following logout', async () => {
  const viewer = identity('fixture');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
  const response = { data: { data: { items: ['old'] } } };
  let finish!: (value: typeof response) => void;
  const request = vi.fn(async () => response);
  const api = usingHost({ request }, () => viewer);
  const read = () => api.call('listSyncRuns', latestSyncQuery);
  await read();
  clock.mockReturnValue(29_999);
  await read();
  expect(request).toHaveBeenCalledTimes(1);
  clock.mockReturnValue(30_000);
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const refresh = Promise.allSettled([read(), read()]);
  await Promise.resolve();
  expect(request).toHaveBeenCalledTimes(2);
  expect(api.peek?.('listSyncRuns', JSON.stringify(latestSyncQuery))).toEqual(response.data.data);
  window.dispatchEvent(new Event('auth:signOut'));
  finish(response);
  expect((await refresh).map(result => result.status)).toEqual(['rejected', 'rejected']);
  expect(api.peek?.('listSyncRuns', JSON.stringify(latestSyncQuery))).toBeUndefined();
});

it('prevents a retired wrapper from reading or evicting the renewed handle on a shared client', async () => {
  const first = identity('same-key');
  const next = identity('same-key');
  const request = vi.fn()
    .mockResolvedValueOnce({ data: { data: { items: ['first'] } } })
    .mockResolvedValueOnce({ data: { data: { items: ['next'] } } });
  const client = { request };
  const oldApi = usingHost(client, () => first);
  const newApi = usingHost(client, () => next);
  await oldApi.call('listEntities', directoryQuery);
  await newApi.call('listEntities', directoryQuery);
  expect(oldApi.peek?.('listEntities', JSON.stringify(directoryQuery))).toBeUndefined();
  oldApi.invalidate?.();
  await expect(oldApi.call('listEntities', directoryQuery)).rejects.toMatchObject({ name: 'AbortError' });
  expect(newApi.peek?.('listEntities', JSON.stringify(directoryQuery))).toEqual({ items: ['next'] });
  expect(request).toHaveBeenCalledTimes(2);
  next.controller.abort();
});
