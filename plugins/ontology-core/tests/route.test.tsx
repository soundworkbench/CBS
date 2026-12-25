// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { workbenchRegistry } from '../../workbench-shell/src/shared/browser-registry';
import { OntologyRoute } from '../src/client/OntologyRoute';
import { browserRegistration } from '../src/client/adapters';
import { usingHost, type WorkbenchApi } from '../src/client/host-api';

afterEach(cleanup);

const designRole = 'design_system_viewer';

it('waits for shell identity before mounting any business hooks on a cold deep link', async () => {
  const call = vi.fn();
  const scope = { viewerKey: 'fixture-design', signal: new AbortController().signal, isCurrent: () => true,
    permissions: ['/platform/design-system'] };
  let viewer: typeof scope | null = null;
  const listeners = new Set<() => void>();
  Object.defineProperty(workbenchRegistry, 'viewerV1', { configurable: true, value: {
    getSnapshot: () => viewer,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } });
  try {
    render(<MemoryRouter initialEntries={['/platform/entities']}><OntologyRoute api={{ call }} locale="en" /></MemoryRouter>);
    const entry = workbenchRegistry.getSnapshot().find(item => item.id === 'platform')!;
    expect(await entry.pendingCountAdapter!()).toEqual({ count: 0, items: [] });
    act(() => {
      viewer = scope;
      for (const listener of listeners) listener();
    });
    expect(screen.getByRole('button', { name: 'Try button' })).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  } finally {
    cleanup();
    Reflect.deleteProperty(workbenchRegistry, 'viewerV1');
  }
});

it.each(['/design', '/platform/design-system', '/platform/components/?view=all'])(
  'renders interactive local examples without any ontology requests at %s', async path => {
    const viewer = {
      viewerKey: 'fixture-design', roles: [designRole], signal: new AbortController().signal, isCurrent: () => true,
      permissions: ['/platform', '/platform/conflicts', '/platform/design-system'],
      bootstrap: { domains: [], pending: { items: [] } },
    };
    const call = vi.fn();
    const peek = vi.fn();
    Object.defineProperty(workbenchRegistry, 'viewerV1', { configurable: true, value: {
      getSnapshot: () => viewer, subscribe: () => () => {},
    } });
    try {
      render(<MemoryRouter initialEntries={[path]}><OntologyRoute api={{ call, peek }} locale="zh-CN" /></MemoryRouter>);
      expect(screen.getByRole('heading', { name: '设计系统' })).toBeTruthy();
      expect(screen.getByRole('table', { name: '组件目录' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: '点击示例' }));
      expect(screen.getByText('已点击 1 次')).toBeTruthy();
      fireEvent.click(screen.getByRole('tab', { name: '空数据' }));
      expect(screen.getByText('没有匹配的组件')).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.queryByText('实体目录')).toBeNull();
      const entry = workbenchRegistry.getSnapshot().find(item => item.id === 'platform')!;
      expect(await entry.pendingCountAdapter!()).toEqual({ count: 0, items: [] });
      expect(await entry.searchAdapter!('sample')).toEqual([]);
      for (const granted of viewer.permissions) await entry.prefetch!(granted);
      expect(call).not.toHaveBeenCalled();
      expect(peek).not.toHaveBeenCalled();
    } finally {
      cleanup();
      Reflect.deleteProperty(workbenchRegistry, 'viewerV1');
    }
  },
);

it('hides platform registration and suppresses shell callbacks with a design-only actor', async () => {
  const call = vi.fn();
  const registration = browserRegistration({ call }, 'en');
  const actor = { roles: [designRole] };
  expect(registration.requiredRoles).not.toContain(designRole);
  const entries = [...registration.menus, ...(registration.settings ?? [])];
  expect(entries.filter(item => !item.requiredRoles?.length || item.requiredRoles.includes(designRole))
    .map(item => item.path)).toEqual([]);
  expect(await registration.searchAdapter!('sample', undefined, actor)).toEqual([]);
  expect(await registration.pendingCountAdapter!(actor)).toEqual({ count: 0, items: [] });
  expect(call).not.toHaveBeenCalled();
});

it.each(['/platform', '/platform/entities', '/platform/entities/550e8400-e29b-41d4-a716-446655440101',
  '/platform/conflicts', '/platform/crosswalk', '/platform/drafts', '/platform/knowledge', '/platform/metrics',
  '/platform/audit', '/platform/design-system', '/platform/components', '/ontology-workbench/conflicts'])('redirects a design viewer before mounting %s', path => {
  const viewer = { viewerKey: 'fixture-design', signal: new AbortController().signal, isCurrent: () => true,
    bootstrap: { roles: [designRole] } };
  const call = vi.fn();
  function Page() {
    const location = useLocation();
    return <>
      <span data-testid="path">{location.pathname + location.search}</span>
      <OntologyRoute api={{ call, viewer: () => viewer }} locale="en" />
    </>;
  }
  render(<MemoryRouter initialEntries={[path + '?urn=urn:test:one']}><Page /></MemoryRouter>);
  expect(screen.getByTestId('path').textContent).toBe('/design');
  expect(screen.getByRole('button', { name: 'Try button' })).toBeTruthy();
  expect(call).not.toHaveBeenCalled();
});

it.each([
  '/platform/design-system',
  '/platform/design-system/?view=all',
  '/platform/components',
  '/platform/components/?view=all',
])('opens the design handoff without loading the directory on %s', path => {
  const call = vi.fn();
  render(<MemoryRouter initialEntries={[path]}><OntologyRoute api={{ call }} locale="zh-CN" /></MemoryRouter>);
  expect(screen.getByRole('heading', { name: '设计系统' })).toBeTruthy();
  expect(screen.getByText(/网页版工作台/)).toBeTruthy();
  const link = screen.getByRole('link', { name: '打开设计系统' });
  expect(link.getAttribute('href')).toBe('/design');
  expect(link.getAttribute('target')).toBe('_blank');
  expect(screen.queryByText('实体目录')).toBeNull();
  expect(call).not.toHaveBeenCalled();
});

it.each(['/platform', '/ontology-workbench'])('keeps heading and breadcrumb in sync through direct entry, back and forward on %s', base => {
  const api: WorkbenchApi = { call: <T,>() => new Promise<T>(() => {}) };
  function Page() {
    const navigate = useNavigate();
    const location = useLocation();
    return <>
      <button onClick={() => navigate(-1)}>Back</button>
      <button onClick={() => navigate(1)}>Forward</button>
      <span data-testid="path">{location.pathname}</span>
      <OntologyRoute api={api} />
    </>;
  }
  render(<MemoryRouter initialEntries={[base + '/crosswalk/?urn=urn:test:one']}><Page /></MemoryRouter>);
  const check = (path: string, title: string) => {
    expect(screen.getByTestId('path').textContent).toBe(path);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(title);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe(title);
    if (path.includes('crosswalk')) {
      expect(screen.getByRole('navigation', { name: 'Breadcrumb' }).querySelector('[aria-current]')?.textContent).toBe(title);
    } else expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
  };
  check(base + '/crosswalk/', 'URN crosswalk');
  fireEvent.click(screen.getByRole('tab', { name: 'Conflict queue' }));
  check('/platform/conflicts', 'Conflict queue');
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  check(base + '/crosswalk/', 'URN crosswalk');
  fireEvent.click(screen.getByRole('button', { name: 'Forward' }));
  check('/platform/conflicts', 'Conflict queue');
  fireEvent.click(screen.getByRole('tab', { name: 'URN crosswalk' }));
  check('/platform/crosswalk', 'URN crosswalk');
});

it('renders the prefetched page on mount and refreshes it without reusing it for another login', async () => {
  const controller = new AbortController();
  let viewer = { viewerKey: 'one', signal: controller.signal, isCurrent: () => !controller.signal.aborted };
  const page = (urn: string) => ({ data: { data: { items: [{ id: 'row', urn }], nextOffset: null } } });
  let release!: (data: ReturnType<typeof page>) => void;
  let reads = 0;
  const request = vi.fn(async ({ url }: { url: string }) => {
    if (url.endsWith(':session')) return { data: { data: { actor: { roles: ['viewer'] } } } };
    if (++reads === 1) return page('urn:test:first');
    return new Promise<ReturnType<typeof page>>(done => { release = done; });
  });
  const api = usingHost({ request }, () => viewer);
  // Preload an expired page to exercise synchronous stale display and background refresh.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 31_000);
  try {
    await api.call('listCrosswalk', { offset: 0 });
  } finally {
    clock.mockRestore();
  }
  const view = render(<MemoryRouter initialEntries={['/platform/crosswalk']}><OntologyRoute api={api} /></MemoryRouter>);
  expect(screen.getByText('urn:test:first')).toBeTruthy();
  await act(async () => { await Promise.resolve(); });
  expect(reads).toBe(2);
  await act(async () => release(page('urn:test:updated')));
  expect(screen.getByText('urn:test:updated')).toBeTruthy();
  view.unmount();
  controller.abort();
  viewer = { viewerKey: 'two', signal: new AbortController().signal, isCurrent: () => true };
  expect(api.peek?.('listCrosswalk', JSON.stringify({ offset: 0 }))).toBeUndefined();
});

it('renders Chinese ontology workbench copy when runtime locale is zh-CN', async () => {
  const api: WorkbenchApi = {
    call: async <T,>(action: string) => {
      if (action === 'session') return { actor: { id: 'u-1', roles: ['root', 'ontology_steward'] }, confirmationRequired: false } as T;
      return { items: [], nextOffset: null } as T;
    },
  };
  render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('实体目录');
  expect(screen.getByPlaceholderText('搜索标准码或名称')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '查看原冲突审批队列' })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '冲突审批队列' }));
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('冲突审批队列');
  expect(screen.getByRole('tab', { name: '冲突审批队列' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '实体映射台账' })).toBeTruthy();
  expect(screen.getByPlaceholderText('在当前页查找候选项')).toBeTruthy();
  expect(await screen.findByText('没有符合筛选条件的冲突。')).toBeTruthy();
});

it('keeps /platform on the conflict queue when host bootstrap maps /platform to conflicts and tolerates fallback array payloads', async () => {
  const controller = new AbortController();
  const legacyViewer = {
    viewerKey: 'spa-u-admin',
    signal: controller.signal,
    isCurrent: () => !controller.signal.aborted,
    bootstrap: {
      domains: [{
        id: 'platform',
        menus: [
          { key: 'conflicts', label: 'Conflicts', path: '/platform' },
          { key: 'crosswalk', label: 'Crosswalk', path: '/platform/crosswalk' },
        ],
      }],
      pending: { count: 0, items: [] },
    },
  };
  const api: WorkbenchApi = {
    viewer: () => legacyViewer as never,
    call: async <T,>(action: string) => {
      if (action === 'session') return { actor: { id: 'spa-u-admin', roles: ['root', 'ontology_steward'] }, confirmationRequired: false } as T;
      if (action === 'listConflicts' || action === 'listCrosswalk') return { items: [], nextOffset: null } as T;
      return [] as unknown as T;
    },
  };
  function Page() {
    const location = useLocation();
    return <>
      <span data-testid="path">{location.pathname}</span>
      <OntologyRoute api={api} locale="zh-CN" />
    </>;
  }
  const view = render(<MemoryRouter initialEntries={['/platform']}><Page /></MemoryRouter>);
  expect(view.container.querySelector('.cry-ont-root')).not.toBeNull();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('冲突审批队列');
  expect(await screen.findByText('没有符合筛选条件的冲突。')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: '实体目录' }));
  expect(screen.getByTestId('path').textContent).toBe('/platform/entities');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('实体目录');
  await act(async () => { await Promise.resolve(); });
  expect(view.container.querySelector('.cry-ont-root')).not.toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '冲突审批队列' }));
  expect(screen.getByTestId('path').textContent).toBe('/platform');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('冲突审批队列');
});

it.each([true, false])('makes cancellation retryable on cold /platform entry (viewer present: %s)', async withViewer => {
  const scope = { viewerKey: 'fixture', signal: new AbortController().signal, isCurrent: () => true };
  let attempts = 0;
  const api: WorkbenchApi = {
    viewer: () => withViewer ? scope : null,
    async call<T>(action: string) {
      if (action === 'listEntities' && ++attempts === 1) throw new DOMException('Aborted', 'AbortError');
      return { items: [], nextOffset: null, total: 0 } as T;
    },
  };
  render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  expect(await screen.findByText('没有符合筛选条件的实体。')).toBeTruthy();
  expect(attempts).toBe(2);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('queries a short external number and hides the single-page navigation', async () => {
  const calls: object[] = [];
  const api: WorkbenchApi = {
    async call<T>(action: string, input?: object) {
      if (action === 'session') return { actor: { roles: [] } } as T;
      calls.push(input!);
      return { items: [], nextOffset: null } as T;
    },
  };
  render(<MemoryRouter initialEntries={['/platform/crosswalk']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
  const input = screen.getByRole('searchbox', { name: '外部系统编号' });
  expect(input.getAttribute('placeholder')).toBe('输入外部编号，如 ERP:9001000006');
  fireEvent.change(input, { target: { value: ' ERP:9001000006 ' } });
  const button = screen.getByRole('button', { name: '查询' });
  expect(input.closest('.ont-lookup')?.contains(button)).toBe(true);
  fireEvent.click(button);
  await screen.findByText('未找到身份映射。');
  expect(calls).toEqual([{ offset: 0 }, { offset: 0, urn: 'urn:erp:9001000006' }]);
  expect(screen.queryByRole('navigation', { name: '分页导航' })).toBeNull();
  expect(screen.queryByText(/逻辑 URN/)).toBeNull();
});

it('waits for the parent layout publication before loading a legacy root menu', async () => {
  const scope = {
    viewerKey: 'fixture', signal: new AbortController().signal, isCurrent: () => true,
    bootstrap: { domains: [{ id: 'platform', menus: [{ key: 'conflicts', path: '/platform' }] }] },
  };
  let viewer: typeof scope | null = null;
  const calls: string[] = [];
  const api: WorkbenchApi = {
    viewer: () => viewer,
    async call<T>(action: string) {
      calls.push(action);
      if (action === 'session') return { actor: { roles: [] } } as T;
      return { items: [], nextOffset: null } as T;
    },
  };
  function Host() {
    React.useLayoutEffect(() => { viewer = scope; }, []);
    return <OntologyRoute api={api} locale="zh-CN" />;
  }
  Object.defineProperty(workbenchRegistry, 'viewerV1', { configurable: true, value: {
    getSnapshot: api.viewer, subscribe: () => () => {},
  } });
  try {
    render(<MemoryRouter initialEntries={['/platform']}><Host /></MemoryRouter>);
    expect(await screen.findByText('没有符合筛选条件的冲突。')).toBeTruthy();
    expect(calls).toEqual(['session', 'listConflicts']);
  } finally {
    cleanup();
    Reflect.deleteProperty(workbenchRegistry, 'viewerV1');
  }
});
