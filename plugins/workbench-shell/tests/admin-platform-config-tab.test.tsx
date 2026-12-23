// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminCenterDialog, type ShellAdminApi } from '../src/client/AdminCenterDialog';
import {
  AdminPlatformConfigTab,
  type PlatformConfigApi,
  type PlatformConfigItem,
  type PlatformConfigSnapshot,
} from '../src/client/AdminPlatformConfigTab';
import type { WorkbenchDomain } from '../src/shared/registration';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

const domains: WorkbenchDomain[] = [
  { id: 'rd', shortName: '产品研发', group: 'core-process', basePath: '/rd', menus: [] },
];

function createConfigFixture() {
  const items: PlatformConfigItem[] = [
    {
      namespace: 'platform',
      module: 'product_lines',
      title: 'Product lines',
      value: {
        items: [{ code: 'line_alpha', label: 'Alpha Line', enabled: true, order: 1 }],
      },
      version: 2,
      source: 'db',
    },
    {
      namespace: 'platform',
      module: 'work_calendar',
      title: 'Work calendar',
      value: {
        utcOffsetMinutes: 480,
        holidays: ['2026-01-01'],
        workdays: ['2026-01-03'],
      },
      version: 1,
      source: 'db',
    },
    {
      namespace: 'platform',
      module: 'rbac_policies',
      title: 'Access policies',
      value: {
        rules: [
          {
            domain: 'domain_demo',
            action: 'read_action',
            allowedRoles: ['role_reader'],
            dataScope: 'dept',
            mcpTier: 'read',
          },
        ],
      },
      version: 1,
      source: 'db',
    },
    {
      namespace: 'domain_demo',
      module: 'feature_flags',
      title: 'Feature flags',
      value: { autoSync: true, batchSize: 20 },
      version: 0,
      source: 'default',
    },
  ];

  const historyMap: Record<string, PlatformConfigSnapshot[]> = {
    'platform/product_lines': [
      {
        namespace: 'platform',
        module: 'product_lines',
        version: 2,
        payload: { items: [{ code: 'line_alpha', label: 'Alpha Line', enabled: true, order: 1 }] },
        previous: { items: [{ code: 'line_alpha', label: 'Initial Line', enabled: true, order: 1 }] },
        operation: 'change',
        actor: '3',
        time: '2026-12-20T09:00:00.000Z',
      },
      {
        namespace: 'platform',
        module: 'product_lines',
        version: 1,
        payload: { items: [{ code: 'line_alpha', label: 'Initial Line', enabled: true, order: 1 }] },
        previous: { items: [] },
        operation: 'change',
        actor: '2',
        time: '2026-12-19T08:00:00.000Z',
      },
    ],
  };

  let forceConflictKey: string | null = null;

  const platformConfigList = vi.fn(async (): Promise<PlatformConfigItem[]> =>
    items.map(item => ({ ...item, value: structuredClone(item.value) })),
  );

  const platformConfigChange = vi.fn(async (data: {
    namespace: string;
    module: string;
    expectedVersion: number;
    payload: unknown;
  }) => {
    const key = `${data.namespace}/${data.module}`;
    const target = items.find(i => i.namespace === data.namespace && i.module === data.module)!;
    if (forceConflictKey === key || target.version !== data.expectedVersion) {
      throw Object.assign(new Error('Conflict'), { status: 409 });
    }
    const previous = structuredClone(target.value);
    target.version += 1;
    target.value = structuredClone(data.payload);
    target.source = 'db';
    historyMap[key] = [
      {
        namespace: data.namespace,
        module: data.module,
        version: target.version,
        payload: structuredClone(data.payload),
        previous,
        operation: 'change',
        actor: '3',
        time: '2026-12-21T10:00:00.000Z',
      },
      ...(historyMap[key] ?? []),
    ];
    return { value: structuredClone(target.value), version: target.version, source: 'db' as const };
  });

  const platformConfigHistory = vi.fn(async (params: { namespace: string; module: string }) => {
    const key = `${params.namespace}/${params.module}`;
    return (historyMap[key] ?? []).map(snap => ({ ...snap }));
  });

  const platformConfigRollback = vi.fn(async (data: {
    namespace: string;
    module: string;
    expectedVersion: number;
    targetVersion: number;
  }) => {
    const key = `${data.namespace}/${data.module}`;
    const target = items.find(i => i.namespace === data.namespace && i.module === data.module)!;
    if (target.version !== data.expectedVersion) {
      throw Object.assign(new Error('Conflict'), { status: 409 });
    }
    const snap = (historyMap[key] ?? []).find(s => s.version === data.targetVersion)!;
    const previous = structuredClone(target.value);
    target.version += 1;
    target.value = structuredClone(snap.payload);
    target.source = 'db';
    historyMap[key] = [
      {
        namespace: data.namespace,
        module: data.module,
        version: target.version,
        payload: structuredClone(snap.payload),
        previous,
        operation: 'rollback',
        actor: '3',
        time: '2026-12-22T11:00:00.000Z',
      },
      ...(historyMap[key] ?? []),
    ];
    return { value: structuredClone(target.value), version: target.version, source: 'db' as const };
  });

  const api: PlatformConfigApi = {
    platformConfigList,
    platformConfigChange,
    platformConfigHistory,
    platformConfigRollback,
  };

  return {
    api,
    items,
    setForceConflict(key: string | null) {
      forceConflictKey = key;
    },
    bumpServerProductLines(label: string) {
      const target = items.find(i => i.module === 'product_lines')!;
      target.version += 1;
      target.value = { items: [{ code: 'line_alpha', label, enabled: true, order: 1 }] };
    },
    platformConfigList,
    platformConfigChange,
    platformConfigHistory,
    platformConfigRollback,
  };
}

describe('AdminPlatformConfigTab', () => {
  it('mounts inside AdminCenterDialog config tab on demand without native select elements', async () => {
    const fixture = createConfigFixture();
    const api: ShellAdminApi = {
      adminListRoles: vi.fn(async () => ({ items: [], groups: {} })),
      adminListMembers: vi.fn(async () => ({ items: [], total: 0 })),
      ...fixture.api,
    };
    const triggerRef = React.createRef<HTMLButtonElement>();
    const user = userEvent.setup();

    render(
      <AdminCenterDialog
        api={api}
        domains={domains}
        roles={['admin']}
        chinese
        close={vi.fn()}
        trigger={triggerRef}
      />,
    );

    const dialog = await screen.findByRole('dialog', { name: '系统管理' });
    expect(fixture.platformConfigList).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('tab', { name: '平台配置' }));
    await waitFor(() => expect(fixture.platformConfigList).toHaveBeenCalledTimes(1));
    expect(dialog.querySelector('select')).toBeNull();
    expect(within(dialog).getByText('产品线目录')).toBeTruthy();
    expect(within(dialog).getByText('工作日历')).toBeTruthy();
    expect(within(dialog).getByText('权限策略矩阵')).toBeTruthy();
    expect(within(dialog).getByText('Feature flags')).toBeTruthy();
  });

  it('edits and saves product_lines, work_calendar, rbac_policies and custom JSON module', async () => {
    const fixture = createConfigFixture();
    const user = userEvent.setup();
    render(<AdminPlatformConfigTab api={fixture.api} roles={['admin']} chinese />);

    const linesCard = await waitFor(() => {
      const node = document.querySelector('[data-config-key="platform/product_lines"]') as HTMLElement | null;
      expect(node).not.toBeNull();
      return node!;
    });

    // 1. Product lines: add line_beta and save
    await user.click(within(linesCard).getByRole('button', { name: '新增产线' }));
    await user.type(within(linesCard).getByLabelText('产线编码 2'), 'line_beta');
    await user.type(within(linesCard).getByLabelText('产线名称 2'), 'Beta Line');
    await user.click(within(linesCard).getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(fixture.platformConfigChange).toHaveBeenCalledWith({
      namespace: 'platform',
      module: 'product_lines',
      expectedVersion: 2,
      payload: {
        items: [
          { code: 'line_alpha', label: 'Alpha Line', enabled: true, order: 1 },
          { code: 'line_beta', label: 'Beta Line', enabled: true, order: 2 },
        ],
      },
    }, undefined));
    expect(within(linesCard).getByText('v3')).toBeTruthy();

    // 2. Work calendar: add holiday & remove existing workday
    const calCard = document.querySelector('[data-config-key="platform/work_calendar"]') as HTMLElement;
    fireEvent.change(within(calCard).getByLabelText('新增节假日日期'), { target: { value: '2026-05-01' } });
    await user.click(within(calCard).getByRole('button', { name: '添加节假日' }));
    await user.click(within(calCard).getByRole('button', { name: '移除调休日 2026-01-03' }));
    await user.click(within(calCard).getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(fixture.platformConfigChange).toHaveBeenCalledWith({
      namespace: 'platform',
      module: 'work_calendar',
      expectedVersion: 1,
      payload: {
        utcOffsetMinutes: 480,
        holidays: ['2026-01-01', '2026-05-01'],
        workdays: [],
      },
    }, undefined));

    // 3. RBAC policies: add rule using custom FilterMenu (no native <select>)
    const rbacCard = document.querySelector('[data-config-key="platform/rbac_policies"]') as HTMLElement;
    expect(rbacCard.querySelector('select')).toBeNull();
    await user.click(within(rbacCard).getByRole('button', { name: '新增规则' }));
    await user.type(within(rbacCard).getAllByLabelText('域')[1]!, 'domain_demo');
    await user.type(within(rbacCard).getAllByLabelText('动作')[1]!, 'submit_action');
    await user.type(within(rbacCard).getAllByLabelText('允许角色（逗号分隔）')[1]!, 'role_editor, role_reviewer');
    await user.type(within(rbacCard).getAllByLabelText('数据范围')[1]!, 'all');
    await user.click(within(rbacCard).getByRole('button', { name: '规则 2 MCP 档位' }));
    const listbox = within(rbacCard).getByRole('listbox', { name: '规则 2 MCP 档位' });
    await user.click(within(listbox).getByRole('option', { name: '受控写' }));
    await user.click(within(rbacCard).getByRole('button', { name: '保存配置' }));

    await waitFor(() => expect(fixture.platformConfigChange).toHaveBeenCalledWith({
      namespace: 'platform',
      module: 'rbac_policies',
      expectedVersion: 1,
      payload: {
        rules: [
          { domain: 'domain_demo', action: 'read_action', allowedRoles: ['role_reader'], dataScope: 'dept', mcpTier: 'read' },
          { domain: 'domain_demo', action: 'submit_action', allowedRoles: ['role_editor', 'role_reviewer'], dataScope: 'all', mcpTier: 'controlled_write' },
        ],
      },
    }, undefined));

    // 4. Generic JSON editor: validates syntax and saves valid JSON
    const jsonCard = document.querySelector('[data-config-key="domain_demo/feature_flags"]') as HTMLElement;
    const textarea = within(jsonCard).getByLabelText('配置 JSON') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: '{ invalid json' } });
    expect(within(jsonCard).getByRole('alert').textContent).toContain('JSON 语法有误');
    expect((within(jsonCard).getByRole('button', { name: '保存配置' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.change(textarea, { target: { value: '{"autoSync":false,"batchSize":50}' } });
    await user.click(within(jsonCard).getByRole('button', { name: '保存配置' }));
    await waitFor(() => expect(fixture.platformConfigChange).toHaveBeenCalledWith({
      namespace: 'domain_demo',
      module: 'feature_flags',
      expectedVersion: 0,
      payload: { autoSync: false, batchSize: 50 },
    }, undefined));
  });

  it('shows friendly conflict message and refreshes latest config on version conflict', async () => {
    const fixture = createConfigFixture();
    const user = userEvent.setup();
    render(<AdminPlatformConfigTab api={fixture.api} roles={['admin']} chinese />);

    const linesCard = await waitFor(() => {
      const node = document.querySelector('[data-config-key="platform/product_lines"]') as HTMLElement | null;
      expect(node).not.toBeNull();
      return node!;
    });

    fixture.bumpServerProductLines('Updated Elsewhere');
    await user.click(within(linesCard).getByRole('button', { name: '保存配置' }));

    const alert = await within(linesCard).findByRole('alert');
    expect(alert.getAttribute('data-conflict')).toBe('true');
    expect(alert.textContent).toContain('配置已被他人更新');
    expect(alert.textContent).not.toMatch(/HTTP|409|Conflict/i);

    await user.click(within(linesCard).getByRole('button', { name: '刷新最新配置' }));
    await waitFor(() => expect(within(linesCard).getAllByText('v3').length).toBeGreaterThan(0));
    expect((within(linesCard).getByLabelText('产线名称 1') as HTMLInputElement).value).toBe('Updated Elsewhere');
  });

  it('expands version history and performs rollback via ConfirmDangerDialog without window.confirm', async () => {
    const fixture = createConfigFixture();
    const confirmSpy = vi.spyOn(window, 'confirm');
    const user = userEvent.setup();
    render(<AdminPlatformConfigTab api={fixture.api} roles={['admin']} chinese />);

    const linesCard = await waitFor(() => {
      const node = document.querySelector('[data-config-key="platform/product_lines"]') as HTMLElement | null;
      expect(node).not.toBeNull();
      return node!;
    });

    await user.click(within(linesCard).getByRole('button', { name: '版本历史' }));
    await waitFor(() => expect(fixture.platformConfigHistory).toHaveBeenCalledWith(
      { namespace: 'platform', module: 'product_lines' },
      expect.any(AbortSignal),
    ));

    const historyPanel = linesCard.querySelector('[data-slot="config-history-panel"]') as HTMLElement;
    const rollbackButtons = within(historyPanel).getAllByRole('button', { name: '回滚到此版本' });
    // v2 is current version -> disabled; v1 is older -> enabled
    expect((rollbackButtons[0] as HTMLButtonElement).disabled).toBe(true);
    expect((rollbackButtons[1] as HTMLButtonElement).disabled).toBe(false);

    await user.click(rollbackButtons[1]!);
    expect(confirmSpy).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog.textContent).toContain('确认回滚配置版本');
    await user.click(within(confirmDialog).getByRole('button', { name: '确认回滚' }));

    await waitFor(() => expect(fixture.platformConfigRollback).toHaveBeenCalledWith({
      namespace: 'platform',
      module: 'product_lines',
      expectedVersion: 2,
      targetVersion: 1,
    }, undefined));
    await waitFor(() => expect(within(linesCard).getAllByText('v3').length).toBeGreaterThan(0));
    expect((within(linesCard).getByLabelText('产线名称 1') as HTMLInputElement).value).toBe('Initial Line');
  });

  it('disables save and rollback when user lacks write permission or is in perspective mode', async () => {
    const fixture = createConfigFixture();
    const user = userEvent.setup();

    const { rerender } = render(
      <AdminPlatformConfigTab api={fixture.api} roles={['member']} chinese />,
    );

    const linesCard = await waitFor(() => {
      const node = document.querySelector('[data-config-key="platform/product_lines"]') as HTMLElement | null;
      expect(node).not.toBeNull();
      return node!;
    });

    expect((within(linesCard).getByRole('button', { name: '保存配置' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(within(linesCard).getByRole('button', { name: '版本历史' }));
    await waitFor(() => expect(fixture.platformConfigHistory).toHaveBeenCalled());
    const historyPanel = linesCard.querySelector('[data-slot="config-history-panel"]') as HTMLElement;
    for (const btn of within(historyPanel).getAllByRole('button', { name: '回滚到此版本' })) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }

    rerender(<AdminPlatformConfigTab api={fixture.api} roles={['admin']} chinese perspective />);
    expect(document.querySelector('[data-slot="config-readonly-banner"]')).not.toBeNull();
    expect((within(linesCard).getByRole('button', { name: '保存配置' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
