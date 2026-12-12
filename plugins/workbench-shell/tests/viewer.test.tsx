// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useHostViewer, type HostProfile } from '../src/client/viewer';
import type { ClientHost } from '../src/client';
import type { ShellBootstrap } from '../src/shared/registration';
import { hostProfile } from './host-client';

afterEach(cleanup);

it.each(['late', 'empty', 'sync', 'rejected'])('guards profile service side effects before ahooks settles (%s)', async mode => {
  const pending: Array<(id: number | null) => void> = [];
  const request: ClientHost['apiClient']['request'] = () => new Promise((resolve, reject) => {
    pending.push(id => id === -1 ? reject(new Error('unavailable')) :
      resolve({ data: { data: id ? { id, roles: [{ name: 'viewer' }] } : null }, status: 200 }));
  });
  const flowEngine = { context: { user: { id: 1 } } };
  let identity = 2;
  const snapshot = () => identity;
  const host: ClientHost = {
    apiClient: { request, auth: { getRole: () => null, getToken: () => String(identity) } },
    flowEngine, router: { add: vi.fn() }, addComponents: vi.fn(), addProvider: vi.fn(),
  };
  const navigations = vi.fn();
  const writes: number[] = [];
  let resume!: () => void;
  const sync = new Promise<void>(resolve => { resume = resolve; });
  const profile: HostProfile = {
    data: { data: flowEngine.context.user },
    async refreshAsync() {
      const response = await host.apiClient.request({ url: '/auth:check', method: 'get' });
      if (!response.data.data) navigations();
      if (mode === 'sync') await sync;
      const user = response.data.data as { id: number };
      writes.push(user.id);
      flowEngine.context.user = user;
      this.data = { data: user };
    },
  };
  function Boundary({ session }: { session: ShellBootstrap }) {
    return <div>{useHostViewer(host, snapshot, identity, session)}</div>;
  }
  function tree() {
    const session: ShellBootstrap = {
      viewerKey: String(identity), domains: [], defaultLandingPath: '/my', pending: { count: 0, items: [] },
      preferences: { defaultHome: null, favorites: [], theme: 'light' },
    };
    return <hostProfile.Provider value={profile}><Boundary session={session} /></hostProfile.Provider>;
  }
  const view = render(tree());
  await waitFor(() => expect(pending).toHaveLength(1));
  expect(host.apiClient.request).toBe(request);
  if (mode === 'sync') await act(async () => pending[0]!(2));
  identity = 3;
  view.rerender(tree());
  expect(pending).toHaveLength(1);
  await act(async () => {
    if (mode === 'sync') resume();
    else pending[0]!(mode === 'empty' ? null : mode === 'rejected' ? -1 : 2);
  });
  expect(host.apiClient.request).toBe(request);
  expect(pending).toHaveLength(2);
  expect(view.container.textContent).toBe('loading');
  expect(writes).toEqual([]);
  await act(async () => pending[1]!(3));
  expect(view.container.textContent).toBe('ready');
  expect(writes).toEqual([3]);
  expect(profile.data?.data?.id).toBe(3);
  expect(flowEngine.context.user.id).toBe(3);
  expect(navigations).not.toHaveBeenCalled();
});

it.each(['once', 'repeated', 'deadline'])('hands a void refresh across keyed parent remounts (%s)', async mode => {
  vi.useFakeTimers();
  try {
    let generation = 2;
    const snapshot = () => generation;
    const flowEngine = { context: { user: { id: 1 } } };
    const host: ClientHost = {
      apiClient: { request: vi.fn(), auth: { getRole: () => null, getToken: () => String(generation) } },
      flowEngine, router: { add: vi.fn() }, addComponents: vi.fn(), addProvider: vi.fn(),
    };
    const profile: HostProfile = { data: { data: { id: 1 } } };
    const refresh = vi.fn(() => {
      if (mode === 'deadline' && refresh.mock.calls.length === 1) return;
      flowEngine.context.user = { id: generation };
      profile.data = { data: { ...flowEngine.context.user, roles: [{ name: 'viewer' }] } };
    });
    profile.refresh = refresh;
    const session: ShellBootstrap = {
      viewerKey: '2', domains: [], defaultLandingPath: '/my', pending: { count: 0, items: [] },
      preferences: { defaultHome: null, favorites: [], theme: 'light' },
    };
    function Boundary({ value }: { value: ShellBootstrap }) {
      return <div>{useHostViewer(host, snapshot, generation, value)}</div>;
    }
    const tree = (key: number) => <hostProfile.Provider key={key} value={profile}>
      <Boundary value={{ ...session, viewerKey: String(generation) }} /></hostProfile.Provider>;
    const view = render(tree(0));
    const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    await advance(1000);
    expect(refresh).toHaveBeenCalledOnce();
    view.rerender(tree(1));
    await advance(1000);
    if (mode === 'repeated' || mode === 'deadline') {
      view.rerender(tree(2));
      await advance(2999);
    }
    if (mode === 'deadline') {
      expect(view.container.textContent).toBe('loading');
      await advance(1);
      expect(view.container.textContent).toBe('failed');
      view.rerender(tree(3));
      await advance(1);
    }
    expect(refresh.mock.calls.length).toBe(mode === 'deadline' ? 2 : 1);
    expect(view.container.textContent).toBe('ready');
    generation = 3;
    view.rerender(tree(4));
    expect(view.container.textContent).toBe('loading');
    await advance(1);
    expect(flowEngine.context.user.id).toBe(3);
    expect(view.container.textContent).toBe('ready');
    expect(refresh.mock.calls.length).toBe(mode === 'deadline' ? 3 : 2);
  } finally { vi.useRealTimers(); }
});
