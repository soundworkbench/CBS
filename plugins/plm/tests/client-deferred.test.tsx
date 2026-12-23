// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { deferPanel } from '../src/client/deferPanel';
import { injectAllWorkbenchApiClients, registerTransport } from '../src/client/api/injectAllApiClients';

afterEach(() => { cleanup(); vi.restoreAllMocks(); injectAllWorkbenchApiClients(null); });

it('loads only the requested panel, retries failed loads locally and keeps the owning draft', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const load = vi.fn(async () => ({ label }: {label:string}) => <p>{label}</p>);
  load.mockRejectedValueOnce(new Error('unavailable'));
  const Panel = deferPanel(load);
  function Editor() {
    const [open, show] = useState(false);
    return <><input aria-label="draft" /><button onClick={() => show(true)}>open</button>
      {open && <Panel label="ready" />}</>;
  }
  render(<Editor />);
  expect(load).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'kept' } });
  fireEvent.click(screen.getByText('open'));
  fireEvent.click(await screen.findByText('重试'));
  expect(await screen.findByText('ready')).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
  expect((screen.getByLabelText('draft') as HTMLInputElement).value).toBe('kept');
  expect(error).toHaveBeenCalled();
});

it('binds deferred panels to the latest transport and clears it on sign-out', () => {
  const receive = vi.fn();
  const active = { request: vi.fn() };
  injectAllWorkbenchApiClients({ request: vi.fn() });
  injectAllWorkbenchApiClients(active);
  registerTransport(receive);
  expect(receive.mock.calls).toEqual([[active]]);
  injectAllWorkbenchApiClients(null);
  expect(receive).toHaveBeenLastCalledWith(null);
});

it('uses the injected host client for an authenticated read without falling back on denial', async () => {
  const { fetchRdSnapshot } = await import('../src/client/api/workbenchApi');
  const request = vi.fn().mockResolvedValueOnce({ data: { data: { projects: [] } } })
    .mockRejectedValueOnce({ response: { status: 401, data: { code: 'UNAUTHENTICATED' } } });
  const fallback = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fallback'));
  injectAllWorkbenchApiClients({ request });
  await expect(fetchRdSnapshot()).resolves.toEqual({ projects: [] });
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'plmWorkbench:snapshot', method: 'get' }));
  await expect(fetchRdSnapshot()).rejects.toMatchObject({ status: 401 });
  expect(fallback).not.toHaveBeenCalled();
});
