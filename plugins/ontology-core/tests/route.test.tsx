// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { OntologyRoute } from '../src/client/OntologyRoute';
import { usingHost, type WorkbenchApi } from '../src/client/host-api';

afterEach(cleanup);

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
  await api.call('listCrosswalk', { offset: 0 });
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
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('主实体目录');
  expect(screen.getByPlaceholderText('搜索标准码或名称')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看原冲突审批队列' }));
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
  fireEvent.click(screen.getByRole('tab', { name: '主实体目录' }));
  expect(screen.getByTestId('path').textContent).toBe('/platform/entities');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('主实体目录');
  await act(async () => { await Promise.resolve(); });
  expect(view.container.querySelector('.cry-ont-root')).not.toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '冲突审批队列' }));
  expect(screen.getByTestId('path').textContent).toBe('/platform');
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('冲突审批队列');
});
