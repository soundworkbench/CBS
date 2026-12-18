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
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: 'rdWorkbench:snapshot', method: 'get' }));
  await expect(fetchRdSnapshot()).rejects.toMatchObject({ status: 401 });
  expect(fallback).not.toHaveBeenCalled();
});

it('keeps PLM and 3D viewer CSS out of initial overrides and injects them on demand', async () => {
  const { SCOPED_PLUGIN_OVERRIDES_CSS } = await import('../src/client/styles/overrides.theme');
  expect(SCOPED_PLUGIN_OVERRIDES_CSS).not.toContain('.plm-bom-picker-trigger');
  expect(SCOPED_PLUGIN_OVERRIDES_CSS).not.toContain('.plm-tr-card');
  expect(SCOPED_PLUGIN_OVERRIDES_CSS).not.toContain('.plm-3d-backdrop');
  expect(SCOPED_PLUGIN_OVERRIDES_CSS).not.toContain('.plm-drawer-3d-card');

  const { ensurePlmStyles, PLM_WORKSPACE_STYLE_ID } = await import('../src/client/styles/plm-workspace.theme');
  document.getElementById(PLM_WORKSPACE_STYLE_ID)?.remove();
  ensurePlmStyles();
  const plmStyle = document.getElementById(PLM_WORKSPACE_STYLE_ID);
  expect(plmStyle?.textContent).toContain('.plm-bom-picker');
  expect(plmStyle?.textContent).toContain('.plm-tr-card');
  plmStyle?.remove();

  const { PlmPart3dCard } = await import('../src/client/plm/PlmPart3dCard');
  document.getElementById('swb-rd-plm-part-3d-card-styles')?.remove();
  render(
    <PlmPart3dCard
      part={{
        sap: 'P-001',
        name: 'Demo Part',
        rev: 'A',
        tool: 'SolidWorks',
        category: '结构件',
        reuse: '专用件',
        lifecycle: 'WIP',
        lockLabel: '受控',
        sapSyncStatus: 'synced',
        shape: 'enclosure',
        owner: 'R&D',
        spec: '100x50mm',
        unit: 'PCS',
        files: [],
        avl: [],
        usedIn: [],
        history: [],
        updatedAt: '2026-01-01T00:00:00Z',
      }}
      attached3dFiles={[]}
    />,
  );
  const cardStyle = document.getElementById('swb-rd-plm-part-3d-card-styles');
  expect(cardStyle).not.toBeNull();
  cardStyle?.remove();

  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  expect(readFileSync(resolve(process.cwd(), 'src/client/styles/plm-part-3d-card.css'), 'utf8')).toContain('.plm-drawer-3d-card');
  expect(readFileSync(resolve(process.cwd(), 'src/client/styles/plm-3d-viewer-core.css'), 'utf8')).toContain('.plm-3d-backdrop');
});
