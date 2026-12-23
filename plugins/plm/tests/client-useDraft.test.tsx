// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RD_SHELL_DOMAIN, type RdViewer } from '../src/shared/shell-domain';

const defaults = { taskId: '', hours: '8', summaryText: '' };
const edits = { taskId: '42', hours: '3.5', summaryText: '验证传感器' };

async function open(viewerKey: string) {
  const { useDraft } = await import('../src/client/hooks/useDraft');
  const { ViewerContext } = await import('../src/client/viewer');
  const controller = new AbortController();
  const viewer: RdViewer = {
    viewerKey, signal: controller.signal, isCurrent: () => !controller.signal.aborted,
    roles: ['rd_member'], permissions: ['/rd'], bootstrap: { viewerKey, domains: [RD_SHELL_DOMAIN] },
  };
  const mount = () => renderHook(() => useDraft('timesheet:daily', defaults, viewerKey), {
    wrapper: ({ children }) => <ViewerContext.Provider value={viewer}>{children}</ViewerContext.Provider>,
  });
  return { mount, ...mount() };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it('recovers a daily draft after module reset only for its owner and removes the submitted version', async () => {
  const first = await open('viewer-a');
  act(() => first.result.current.update(edits));
  first.unmount();
  vi.resetModules();
  const other = await open('viewer-b');
  expect(other.result.current.value).toEqual(defaults);
  other.unmount();
  const restored = await open('viewer-a');
  expect(restored.result.current.value).toEqual(edits);
  const submitted = restored.result.current.clear;
  restored.unmount();
  const newer = restored.mount();
  act(() => newer.result.current.update({ hours: '4' }));
  act(() => submitted(defaults));
  newer.unmount();
  vi.resetModules();
  const latest = await open('viewer-a');
  expect(latest.result.current.value).toEqual({ ...edits, hours: '4' });
  act(() => latest.result.current.clear(defaults));
  expect(sessionStorage.length).toBe(0);
  latest.unmount();
  vi.resetModules();
  expect((await open('viewer-a')).result.current.value).toEqual(defaults);
});

it('keeps viewer memory usable when tab storage is unavailable', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('storage disabled'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage disabled'); });
  const form = await open('viewer-a');
  act(() => form.result.current.update(edits));
  form.unmount();
  const reopened = form.mount();
  expect(reopened.result.current.value).toEqual(edits);
  act(() => reopened.result.current.clear(defaults));
  expect(reopened.result.current.value).toEqual(defaults);
});
