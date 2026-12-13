// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN, type RdViewer } from '../src/shared/shell-domain';
import { cachedOverview, refreshOverview } from '../src/client/api/overviewCache';
import { canceled, errorText } from '../src/client/api/feedback';
import { RdWorkbenchApp, preloadRoute } from '../src/client/components/RdWorkbenchApp';
import { TimesheetView } from '../src/client/ipd-ops/TimesheetView';
import { ViewerContext } from '../src/client/viewer';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';

const client = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('@nocobase/client', () => ({
  useAPIClient: () => client,
  useCurrentUserContext: () => ({ data: { data: { id: current?.viewerKey } } }),
}));

function login(viewerKey: string) {
  const controller = new AbortController();
  const viewer: RdViewer = {
    viewerKey, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    roles: ['rd_member'], permissions: ['/rd'],
    bootstrap: { viewerKey, domains: [RD_SHELL_DOMAIN] },
  };
  return { viewer, retire: () => controller.abort() };
}

let current: RdViewer | null;
const subscribers = new Set<() => void>();
function publish(viewer: RdViewer | null) {
  current = viewer;
  subscribers.forEach(fn => fn());
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  client.request.mockReset();
  current = null;
  subscribers.clear();
});

it('preloads the roadmap, renders cached data immediately, then clears it on retirement before another login', async () => {
  const session = login('sample-a');
  publish(session.viewer);
  vi.stubGlobal('__SW_WORKBENCH_SHELL__', { viewerV1: {
    getSnapshot: () => current,
    subscribe(fn: () => void) { subscribers.add(fn); return () => subscribers.delete(fn); },
  } });
  const roles = ['rd_member'];
  client.request.mockImplementation(async ({ url }) => ({ data: { data:
    url.endsWith('snapshot') ? { projects: [], workflows: {}, roadmap: [], today: '2026-01-01' }
    : url.endsWith('planningBundle') ? { lines: [], products: [] }
    : url.endsWith('accessProfileMe') ? { userId: current?.viewerKey, roles, ...computeWorkbenchCapabilities(roles) }
    : { summary: { openP0P1: 0 } },
  } }));
  await Promise.all([preloadRoute('/rd'), refreshOverview(session.viewer, client), refreshOverview(session.viewer, client)]);
  expect(client.request).toHaveBeenCalledTimes(2);
  expect(client.request).toHaveBeenCalledWith(expect.objectContaining({ signal: session.viewer.signal }));
  const first = render(<RdWorkbenchApp />);
  expect(first.container.querySelector('[data-ptab="roadmap"]')).toBeTruthy();
  await act(async () => {});
  first.unmount();
  client.request.mockImplementation(() => new Promise(() => {}));
  const again = render(<RdWorkbenchApp />);
  expect(again.container.querySelector('[data-ptab="roadmap"]')).toBeTruthy();
  expect(again.container.querySelector('[data-rd-panel-loading],.rd-overview-loading')).toBeNull();
  expect(client.request.mock.calls.map(([config]) => config.url)).not.toContain('auth:check');
  act(() => { session.retire(); publish(null); });
  expect(again.container.childElementCount).toBe(0);
  act(() => publish(login('sample-b').viewer));
  expect(again.container.querySelector('[data-ptab="roadmap"]')).toBeNull();
  expect(cachedOverview(session.viewer)).toBeUndefined();
});

it('rejects late reads even when the same viewer key logs back in', async () => {
  const old = login('sample');
  let release!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  client.request.mockImplementation(async () => { await wait; return { data: { data: {} } }; });
  const reading = refreshOverview(old.viewer, client);
  await Promise.resolve();
  old.retire();
  const next = login('sample');
  release();
  await expect(reading).rejects.toMatchObject({ code: 'ERR_CANCELED' });
  expect(cachedOverview(next.viewer)).toBeUndefined();
});

it('keeps unsaved time and summary on return and discards both on account change', () => {
  const first = login('sample-a');
  function open(viewer: RdViewer) {
    return render(<ViewerContext.Provider value={viewer}>
      <TimesheetView currentUserId={viewer.viewerKey}
        onFetchTimesheets={() => new Promise(() => {})} onFetchSummary={() => new Promise(() => {})} />
    </ViewerContext.Provider>);
  }
  const summary = () => screen.getByLabelText<HTMLInputElement>('工作内容摘要');
  const hours = () => screen.getByLabelText<HTMLInputElement>('实际工时');
  const form = open(first.viewer);
  fireEvent.change(summary(), { target: { value: '验证交互' } });
  fireEvent.change(hours(), { target: { value: '3' } });
  form.unmount();
  const again = open(first.viewer);
  expect(summary().value).toBe('验证交互');
  expect(hours().value).toBe('3');
  again.unmount();
  first.retire();
  open(login('sample-b').viewer);
  expect(summary().value).toBe('');
  expect(hours().value).toBe('8');
});

it('localizes transport errors and suppresses cancellations without hiding response errors', () => {
  expect(errorText(new Error('Network Error'))).toContain('网络连接失败');
  expect(errorText(new Error('Failed to fetch'))).toContain('网络连接失败');
  expect(errorText({ code: 'ERR_CANCELED' })).toBe('');
  expect(errorText(new Error('canceled'))).toBe('');
  expect(canceled({ name: 'AbortError' })).toBe(true);
  expect(errorText({ response: { status: 409 }, message: 'canceled' })).toContain('操作失败');
  expect(errorText(new Error('版本冲突'))).toBe('版本冲突');
});

it('provides five distinct shell icons only at the top level', () => {
  expect(new Set(RD_SHELL_DOMAIN.menus.map(menu => menu.icon)).size).toBe(5);
  for (const menu of RD_SHELL_DOMAIN.menus) {
    for (const item of menu.children) expect(item).not.toHaveProperty('icon');
  }
});
