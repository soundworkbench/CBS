// @vitest-environment jsdom
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react-dom/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { errorMessage, getRuntime, InsightsRuntime, prefetchInsights, request as workbenchRequest, useRead, type ApiClient } from '../src/client/api';
import { News } from '../src/client/news';
import { createWorkbenchRegistry } from '../src/shared/workbench-registry';

afterEach(() => vi.unstubAllGlobals());

it('retries an interrupted GET once and accepts the complete response envelope', async () => {
  const request = vi.fn<ApiClient['request']>()
    .mockRejectedValueOnce(Object.assign(new Error('interrupted response'), { code: 'ERR_NETWORK' }))
    .mockResolvedValueOnce({ data: { data: { items: [{ id: 'exhibit' }] } } });
  await expect(workbenchRequest({ request }, 'list', 'get', { report: 'exhibition_calendar' }))
    .resolves.toEqual({ items: [{ id: 'exhibit' }] });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[0][0]).toEqual(request.mock.calls[1][0]);
  await expect(workbenchRequest({
    request: async () => ({ data: null }),
  }, 'listNews', 'get')).rejects.toMatchObject({ code: 'invalid_insights_response' });
});

it('starts one news and one digest request when React remounts the reader effects', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const request = vi.fn<ApiClient['request']>(async ({ url }) => ({
    data: { data: url.endsWith(':listNews') ? { items: [], total: 0, page: 1, pageSize: 15 } : { issues: [], edition: null } },
  }));
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<React.StrictMode>
      <InsightsRuntime.Provider value={getRuntime({ request }, undefined)}>
        <News params={new URLSearchParams()} />
      </InsightsRuntime.Provider>
    </React.StrictMode>));
    expect(request.mock.calls.map(([{ url, params }]) => [url, params])).toEqual([
      ['insightsWorkbench:listDigests', { preview: '1' }],
      ['insightsWorkbench:listNews', { tab: 'all', page: 1 }],
    ]);
    expect(request.mock.calls.every(([options]) => options.signal?.aborted === false)).toBe(true);
    expect(element.querySelector('[role=alert]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});

it('reuses completed reader requests across the inset mount and reads again on a subsequent visit', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const registry = createWorkbenchRegistry();
  registry.register({ id: 'my', shortName: 'Home', group: 'personal', basePath: '/my', menus: [] });
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', registry);
  const request = vi.fn<ApiClient['request']>(async ({ url }) => ({
    data: { data: url.endsWith(':listNews') ? { items: [], total: 0, page: 1, pageSize: 15 } : { issues: [], edition: null } },
  }));
  const runtime = getRuntime({ request }, undefined);
  const root = createRoot(document.createElement('div'));
  const slot = document.createElement('div');
  slot.className = 'sw-shell-root';
  const reader = (key: string) => <InsightsRuntime.Provider value={runtime}>
    <News key={key} params={new URLSearchParams()} />
  </InsightsRuntime.Provider>;

  try {
    await act(async () => root.render(reader('fallback')));
    expect(request).toHaveBeenCalledTimes(2);
    document.body.append(slot);
    await act(async () => root.render(reader('inset')));
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => root.render(reader('return')));
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
    slot.remove();
  }
});

it('keeps successful reads visible when an older response fails', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const pending: { resolve(value: { data: unknown }): void; reject(error: Error): void }[] = [];
  const request = vi.fn<ApiClient['request']>(() => new Promise((resolve, reject) => pending.push({ resolve, reject })));
  const runtime = getRuntime({ request }, undefined);
  function Probe({ report }: { report: string }) {
    const result = useRead<{ title: string }>('list', { report });
    return <div>{result.error ?? result.value?.title ?? ''}</div>;
  }
  const element = document.createElement('div');
  const root = createRoot(element);
  const render = (report: string) => act(async () => root.render(<InsightsRuntime.Provider value={runtime}>
    <Probe report={report} />
  </InsightsRuntime.Provider>));
  try {
    await render('market_catalog');
    await render('exhibition_calendar');
    const title = '行业展会';
    await act(async () => pending[1].resolve({ data: { data: { title, description: '展会明细'.repeat(28_000) } } }));
    await act(async () => pending[0].reject(new Error('stale network failure')));
    expect(element.textContent).toBe(title);
    expect(request.mock.calls[0][0].signal?.aborted).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([true, false])('retries active adapter cancellation once (adapter recovers: %s)', async (recovers) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const cancellation = Object.assign(new Error('adapter cancelled'), { code: 'ERR_CANCELED' });
  const request = vi.fn<ApiClient['request']>().mockRejectedValueOnce(cancellation);
  if (recovers) request.mockResolvedValueOnce({ data: { data: { title: '资讯已恢复' } } });
  else request.mockRejectedValueOnce(new DOMException('cancelled', 'AbortError'));
  function Probe() {
    const result = useRead<{ title: string }>('listNews');
    return <>{result.error ?? result.value?.title ?? '读取中'}</>;
  }
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={getRuntime({ request }, undefined)}>
      <Probe />
    </InsightsRuntime.Provider>));
    expect(request).toHaveBeenCalledTimes(2);
    expect(element.textContent).toBe(recovers ? '资讯已恢复' : '读取已中断，请重试');
  } finally {
    await act(async () => root.unmount());
  }
});

it('clears active results and never shares in-flight reads across SDK token or role changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const pending: ((value: { data: unknown }) => void)[] = [];
  const auth = {
    token: ['fixture', 'a'].join('-'),
    role: 'member',
    setToken(value: string) { this.token = value; },
    setRole(value: string) { this.role = value; },
  };
  const request = vi.fn<ApiClient['request']>(() => new Promise((resolve) => pending.push(resolve)));
  const runtime = getRuntime({ auth, request }, undefined);
  function Probe() {
    const result = useRead<{ title: string }>('listNews', { tab: 'starred' });
    return <span>{result.value?.title ?? '读取中'}</span>;
  }
  const element = document.createElement('div');
  const root = createRoot(element);
  const view = (second = false) => <InsightsRuntime.Provider value={runtime}>
    <Probe />{second && <Probe />}
  </InsightsRuntime.Provider>;
  const resolve = (index: number, title: string) => act(async () => pending[index]({ data: { data: { title } } }));
  try {
    await act(async () => root.render(view()));
    await act(async () => { auth.setToken('fixture-b'); root.render(view(true)); });
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0][0].signal?.aborted).toBe(true);
    await resolve(0, '旧账号收藏');
    expect(element.textContent).toBe('读取中读取中');
    await resolve(1, '新账号收藏');
    expect(element.textContent).toBe('新账号收藏新账号收藏');
    await act(async () => auth.setRole('auditor'));
    expect(element.textContent).toBe('读取中读取中');
    expect(request).toHaveBeenCalledTimes(3);
    await resolve(2, '新角色收藏');
    expect(element.textContent).toBe('新角色收藏新角色收藏');
  } finally {
    await act(async () => root.unmount());
  }
});

it('shows a prefetched result on the first render and rejects stale responses after viewer changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const listeners = new Set<() => void>();
  function scope(viewerKey: string) {
    const controller = new AbortController();
    return {
      viewerKey, permissions: ['/insights/settings/follows'], signal: controller.signal,
      bootstrap: { viewerKey, domains: [{ id: 'insights' }] },
      isCurrent: () => !controller.signal.aborted, revoke: () => controller.abort(),
    };
  }
  const first = scope('first');
  let viewer: ReturnType<typeof scope> | null = first;
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', {
    ...createWorkbenchRegistry(), viewerV1: {
      getSnapshot: () => viewer,
      subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    },
  });
  const pending: ((value: { data: unknown }) => void)[] = [];
  const request = vi.fn<ApiClient['request']>(() => new Promise(resolve => pending.push(resolve)));
  const api = { request };
  const captures: string[] = [];
  function Probe() {
    const read = useRead<{ title: string }>('listFollows');
    const text = read.value?.title ?? (read.loading ? '读取中' : read.error ?? '');
    captures.push(text);
    return <>{text}</>;
  }
  const element = document.createElement('div');
  const root = createRoot(element);
  const path = '/insights/settings/follows';
  const publish = (next: typeof viewer | null) => act(async () => {
    viewer = next;
    listeners.forEach(listener => listener());
  });
  try {
    await prefetchInsights(api, '/insights/news');
    expect(request).not.toHaveBeenCalled();
    const hover = Promise.all([prefetchInsights(api, path), prefetchInsights(api, path)]);
    await Promise.resolve();
    expect(request).toHaveBeenCalledTimes(1);
    pending[0]({ data: { data: { title: '原关注' } } });
    await hover;
    await act(async () => root.render(<InsightsRuntime.Provider value={getRuntime(api, undefined)}><Probe /></InsightsRuntime.Provider>));
    expect(captures[0]).toBe('原关注');
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1][0].signal).toBe(first.signal);
    first.revoke();
    captures.length = 0;
    await publish(null);
    expect(captures).toEqual(['读取中']);
    expect(request).toHaveBeenCalledTimes(2);
    await publish(scope('second'));
    expect(request).toHaveBeenCalledTimes(3);
    await act(async () => pending[2]({ data: { data: { title: '新关注' } } }));
    await act(async () => pending[1]({ data: { data: { title: '过期响应' } } }));
    expect(element.textContent).toBe('新关注');
    expect(captures.every(text => text === '读取中' || text === '新关注')).toBe(true);
    await publish(scope('second'));
    expect(element.textContent).toBe('读取中');
    expect(request).toHaveBeenCalledTimes(4);
  } finally {
    await act(async () => root.unmount());
  }
});

it('localizes network failures and silences navigation cancellation including writes', async () => {
  expect(errorMessage(new Error('Network Error'))).toBe('网络连接中断，请重试');
  expect(errorMessage(new Error('canceled'))).toBe('');
  expect(errorMessage({ code: 'ERR_CANCELED' })).toBe('');
  const request = vi.fn<ApiClient['request']>().mockRejectedValue(new Error('canceled'));
  await expect(workbenchRequest({ request }, 'triage', 'post', {})).rejects.toThrow('canceled');
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ method: 'post', skipNotify: true }));
});

it('renders all seven prefetched subpages synchronously, revalidates quietly and forgets them on logout', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const paths = ['news', 'digests', 'tenders', 'products', 'companies', 'exhibitions', 'markets'].map(name => '/insights/' + name);
  const controller = new AbortController();
  const viewer = {
    viewerKey: 'reader', permissions: paths, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    bootstrap: { viewerKey: 'reader', domains: [{ id: 'insights' }] },
  };
  const listeners = new Set<() => void>();
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', {
    ...createWorkbenchRegistry(), viewerV1: {
      getSnapshot: () => controller.signal.aborted ? null : viewer,
      subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    },
  });
  const request = vi.fn<ApiClient['request']>(async ({ url }) => ({ data: { data: { title: url } } }));
  const api = { request };
  await Promise.all(paths.map(path => prefetchInsights(api, path)));
  const reads = request.mock.calls.map(([{ url, params }]) => ({
    url, action: url.split(':')[1] as import('../src/client/viewer').ReadAction,
    params: Object.fromEntries(Object.entries(params!).reverse()),
  }));
  expect(reads).toHaveLength(9);
  expect(reads.map(read => read.params.collection).filter(Boolean).sort()).toEqual([
    'ins_companies', 'ins_exhibitions', 'ins_markets', 'ins_markets', 'ins_products', 'ins_tenders',
  ]);
  request.mockRejectedValue(new Error('transient'));
  const frames: string[][] = [];
  function Probe() {
    const values = reads.map(({ action, params }) => {
      const result = useRead<{ title: string }>(action, params);
      return result.error || result.value?.title || '读取中';
    });
    frames.push(values);
    return <>{values.join(',')}</>;
  }
  const element = document.createElement('div');
  const root = createRoot(element);
  try {
    await act(async () => root.render(<InsightsRuntime.Provider value={getRuntime(api, undefined)}><Probe /></InsightsRuntime.Provider>));
    expect(request).toHaveBeenCalledTimes(18);
    expect(frames[0]).toEqual(reads.map(read => read.url));
    expect(frames.every(frame => frame.every((value, i) => value === reads[i].url))).toBe(true);
    frames.length = 0;
    await act(async () => { controller.abort(); listeners.forEach(listener => listener()); });
    expect(frames[0]).toEqual(reads.map(() => '读取中'));
    expect(element.textContent).not.toContain('insightsWorkbench');
  } finally {
    await act(async () => root.unmount());
  }
});

it.each([true, false])('retires the viewer on signOut before shell withdrawal (mounted: %s)', async mounted => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const listeners = new Set<() => void>();
  const path = '/insights/digests';
  const scope = () => ({
    viewerKey: 'same-key', permissions: [path], signal: new AbortController().signal, isCurrent: () => true,
    bootstrap: { viewerKey: 'same-key', domains: [{ id: 'insights' }] },
  });
  let viewer = scope();
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', {
    ...createWorkbenchRegistry(), viewerV1: {
      getSnapshot: () => viewer,
      subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener); },
    },
  });
  const eventBus = new EventTarget();
  let finish!: (response: { data: unknown }) => void;
  const request = vi.fn<ApiClient['request']>()
    .mockResolvedValueOnce({ data: { data: 'old' } })
    .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockResolvedValue({ data: { data: 'new' } });
  const api = { app: { eventBus }, request };
  const frames: string[] = [];
  function Probe() {
    const read = useRead<string>('listDigests', { kind: 'daily' });
    frames.push(read.value ?? 'empty');
    return <>{read.value}</>;
  }
  const element = document.createElement('div');
  const root = createRoot(element);
  const mount = () => act(async () => root.render(<InsightsRuntime.Provider value={getRuntime(api, undefined)}>
    <Probe />
  </InsightsRuntime.Provider>));
  try {
    await prefetchInsights(api, path);
    const refresh = prefetchInsights(api, path);
    await Promise.resolve();
    if (mounted) {
      await mount();
      expect(frames[0]).toBe('old');
    }
    expect(request).toHaveBeenCalledTimes(2);
    frames.length = 0;
    await act(async () => { eventBus.dispatchEvent(new Event('auth:signOut')); });
    if (!mounted) await mount();
    expect(frames[0]).toBe('empty');
    await prefetchInsights(api, path);
    expect(request).toHaveBeenCalledTimes(2);
    await act(async () => {
      viewer = scope();
      listeners.forEach(listener => listener());
    });
    expect(element.textContent).toBe('new');
    await act(async () => { finish({ data: { data: 'late' } }); await refresh; });
    expect(frames.every(value => value === 'empty' || value === 'new')).toBe(true);
    expect(request).toHaveBeenCalledTimes(3);
  } finally {
    await act(async () => root.unmount());
    eventBus.dispatchEvent(new Event('auth:signOut'));
  }
});
