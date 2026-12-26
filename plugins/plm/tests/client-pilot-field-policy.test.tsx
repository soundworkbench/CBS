// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { APIClientLike } from '@nocobase/client';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { PilotFieldPolicyConfigSection } from '../src/client/admin-config/PilotFieldPolicyConfigSection';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { DEFAULT_PILOT_FIELD_POLICY, type PilotFieldPolicy } from '../src/shared/doc-rma-pilot/field-policy';
import { defaults } from '../src/server/admin-config/runtime';

afterEach(() => {
  cleanup();
  injectAllWorkbenchApiClients(null);
  setAccessControlApiClient(null);
  window.history.replaceState(null, '', '/');
});

const key = { namespace: 'plm', module: 'pilot_field_policy' };
const runtime = 'workbenchShell:platformConfigRuntime';
const change = 'workbenchShell:platformConfigChange';
const checkbox = 'PMC · 新建与基础字段';

it('从配置中心打开矩阵，按加载的版本保存勾选，再按新版本恢复默认', async () => {
  const request = vi.fn(async ({ url, data }: { url: string; data?: { expectedVersion: number; payload: PilotFieldPolicy } }) => {
    if (url === 'plmWorkbench:adminConfigList') {
      return { data: { settings: defaults(), versions: {}, counts: {}, history: [] } };
    }
    if (url === runtime) return { data: { data: { value: DEFAULT_PILOT_FIELD_POLICY, version: 7 } } };
    if (url === change && data) return { data: { data: { value: data.payload, version: data.expectedVersion + 1 } } };
    throw new Error('意外的配置请求');
  });
  const client = { request } as unknown as APIClientLike;
  injectAllWorkbenchApiClients(client);
  setAccessControlApiClient(client);
  render(<ConfigCenter />);
  fireEvent.click(screen.getByRole('tab', { name: '试制权限' }));
  await screen.findByRole('grid');
  expect(request).toHaveBeenCalledWith(expect.objectContaining({ url: runtime, method: 'get', params: key }));
  const cell = await screen.findByLabelText(checkbox);
  expect(cell.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(cell);
  await waitFor(() => expect(screen.getByLabelText(checkbox).getAttribute('aria-checked')).toBe('true'));
  fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
  expect(await screen.findByText('v8')).toBeTruthy();
  expect(request).toHaveBeenCalledWith(expect.objectContaining({
    url: change, method: 'post', data: {
      ...key, expectedVersion: 7, payload: { ...DEFAULT_PILOT_FIELD_POLICY, create_and_base: ['pm', 'pmc', 'admin'] },
    },
  }));
  fireEvent.click(screen.getByRole('button', { name: '恢复默认' }));
  expect(await screen.findByText('v9')).toBeTruthy();
  expect(request).toHaveBeenLastCalledWith(expect.objectContaining({
    url: change, method: 'post', data: { ...key, expectedVersion: 8, payload: DEFAULT_PILOT_FIELD_POLICY },
  }));
  await waitFor(() => expect(screen.getByLabelText(checkbox).getAttribute('aria-checked')).toBe('false'));
});

it('加载失败禁止写入，冲突后保留旧版本并允许重新加载', async () => {
  const snapshot = (version: number) => ({ data: { value: DEFAULT_PILOT_FIELD_POLICY, version } });
  const request = vi.fn()
    .mockRejectedValueOnce(new Error('读取失败'))
    .mockResolvedValueOnce(snapshot(0))
    .mockRejectedValueOnce({ response: { status: 409 } })
    .mockResolvedValueOnce(snapshot(3));
  injectAllWorkbenchApiClients({ request } as unknown as APIClientLike);
  render(<PilotFieldPolicyConfigSection />);
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: '保存权限' }).hasAttribute('disabled')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  await screen.findByText('v0');
  fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
  expect((await screen.findByRole('alert')).textContent).toContain('已被其他人更新');
  expect(screen.getByText('v0')).toBeTruthy();
  expect(request).toHaveBeenCalledTimes(3);
  fireEvent.click(screen.getByRole('button', { name: '重新加载' }));
  expect(await screen.findByText('v3')).toBeTruthy();
});
