// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { el } from './dom';
import { WorkbenchShell, type ShellApi } from '../src/client/WorkbenchShell';
import type {
  AdminAllowlistItem, AdminAllowlistResponse, AdminAuditOverviewResponse,
  AdminMemberItem, AdminMembersResponse, AdminRolesResponse,
  AdminSetRolesRequest, AdminToggleAllowlistRequest, AdminUpsertAllowlistRequest,
} from '../src/client/AdminCenterDialog';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';

function makeSession(roles: string[] = ['admin']): ShellBootstrap {
  return {
    viewerKey: '2',
    roles,
    domains: [
      {
        id: 'hub',
        shortName: '经营总览',
        group: 'strategy',
        basePath: '/hub',
        menus: [],
        settings: roles.some(r => r === 'root' || r === 'admin')
          ? [{ key: 'system-logs', label: '系统日志', path: '/hub/logs', scope: 'system', icon: 'file-text' }]
          : [],
      },
      { id: 'rd', shortName: '研发工作台', group: 'core-process', basePath: '/rd', menus: [] },
    ],
    defaultLandingPath: '/rd',
    preferences: { defaultHome: null, favorites: [], theme: 'system' },
    pending: { count: 0, items: [] },
  };
}

function setup(options: {
  roles?: string[];
  locale?: string;
} = {}) {
  const rolesCatalog: AdminRolesResponse = {
    items: [
      { name: 'root', title: '超级管理员', domain: 'platform', securityLevel: 'privileged' },
      { name: 'admin', title: '系统管理员', domain: 'platform', securityLevel: 'privileged' },
      { name: 'rd_member', title: '研发成员', domain: 'rd', securityLevel: 'standard' },
      { name: 'rd_viewer', title: '研发只读', domain: 'rd', securityLevel: 'standard' },
      { name: 'rd_builder', title: '研发构建者', domain: 'rd', securityLevel: 'standard' },
      { name: 'member', title: '基础成员', domain: 'system', securityLevel: 'standard' },
    ],
    groups: {
      platform: [
        { name: 'root', title: '超级管理员', domain: 'platform', securityLevel: 'privileged' },
        { name: 'admin', title: '系统管理员', domain: 'platform', securityLevel: 'privileged' },
      ],
      rd: [
        { name: 'rd_member', title: '研发成员', domain: 'rd', securityLevel: 'standard' },
        { name: 'rd_viewer', title: '研发只读', domain: 'rd', securityLevel: 'standard' },
        { name: 'rd_builder', title: '研发构建者', domain: 'rd', securityLevel: 'standard' },
      ],
      qms: [],
      planning: [],
      insights: [],
      hub: [],
      system: [
        { name: 'member', title: '基础成员', domain: 'system', securityLevel: 'standard' },
      ],
    },
  };

  let members: AdminMemberItem[] = [
    { id: '1', username: 'owner', nickname: 'Root Owner', active: true, roles: ['root'], domains: ['platform', 'hub', 'rd'] },
    { id: '2', username: 'ops_admin', nickname: 'Ops Admin', active: true, roles: ['admin', 'member'], domains: ['platform', 'hub', 'rd'] },
    { id: '3', username: 'dev_one', nickname: 'Dev One', active: true, roles: ['admin', 'rd_viewer'], domains: ['platform', 'rd'] },
  ];

  let allowlist: AdminAllowlistItem[] = [
    {
      id: '10',
      identifierType: 'email',
      identifierValue: 'existing@example.org',
      defaultRole: 'rd_member',
      status: 'active',
      lockVersion: 1,
    },
    {
      id: '11',
      identifierType: 'employee_no',
      identifierValue: 'E0042',
      defaultRole: 'rd_viewer',
      status: 'disabled',
      lockVersion: 2,
    },
  ];

  const auditOverview: AdminAuditOverviewResponse = {
    metrics: {
      activeMembers: 18,
      activeAllowlist: 6,
      allowlistAvailable: true,
      activeMcpKeys: 4,
      incidents24h: 2,
      registeredDomains: 5,
      mcpTools: 12,
    },
    items: [
      {
        category: 'governance',
        id: 201,
        actor_user_id: 2,
        action: 'adminSetMemberRoles',
        target_type: 'member',
        target_id: '3',
        status: 'ok',
        created_at: '2026-12-19T09:00:00.000Z',
      },
      {
        category: 'mcp',
        id: 202,
        actor_user_id: 3,
        action: 'shell_list_members',
        target_type: 'member',
        target_id: '',
        status: 'denied',
        created_at: '2026-12-19T08:45:00.000Z',
      },
    ],
    total: 2,
  };

  const adminListRoles = vi.fn(async () => rolesCatalog);
  const adminListMembers = vi.fn(async (params?: { keyword?: string; role?: string; domain?: string }): Promise<AdminMembersResponse> => {
    const filtered = members.filter(member => {
      if (params?.role && !member.roles.includes(params.role)) return false;
      if (params?.domain && !member.domains.includes(params.domain)) return false;
      if (params?.keyword) {
        const needle = params.keyword.toLowerCase();
        if (![member.id, member.nickname, member.username].some(v => v.toLowerCase().includes(needle))) return false;
      }
      return true;
    });
    return { items: filtered, total: filtered.length };
  });
  const adminSetMemberRoles = vi.fn(async (data: AdminSetRolesRequest) => {
    const target = members.find(member => member.id === data.userId);
    if (target && data.expectedRoles) {
      const currentSorted = [...target.roles].sort();
      const expectedSorted = [...data.expectedRoles].sort();
      if (JSON.stringify(currentSorted) !== JSON.stringify(expectedSorted)) {
        throw Object.assign(new Error('Conflict'), { status: 409 });
      }
    }
    const nextRoles = data.roles ?? [];
    members = members.map(member => member.id === data.userId ? { ...member, roles: nextRoles } : member);
    return { userId: data.userId, roles: nextRoles };
  });
  const adminListAllowlist = vi.fn(async (params?: { keyword?: string; identifierType?: string; status?: string }): Promise<AdminAllowlistResponse> => {
    const filtered = allowlist.filter(entry =>
      (!params?.identifierType || entry.identifierType === params.identifierType)
      && (!params?.status || entry.status === params.status)
      && (!params?.keyword || entry.identifierValue.toLowerCase().includes(params.keyword.toLowerCase())),
    );
    return { available: true, items: filtered, total: filtered.length };
  });
  const adminUpsertAllowlist = vi.fn(async (data: AdminUpsertAllowlistRequest): Promise<AdminAllowlistItem> => {
    const created: AdminAllowlistItem = {
      id: data.id ?? String(allowlist.length + 20),
      identifierType: data.identifierType,
      identifierValue: data.identifierValue.trim().toLowerCase(),
      defaultRole: data.defaultRole ?? 'rd_member',
      status: data.status ?? 'active',
      lockVersion: (data.lockVersion ?? 0) + 1,
    };
    allowlist = data.id
      ? allowlist.map(entry => entry.id === data.id ? created : entry)
      : [created, ...allowlist];
    return created;
  });
  const adminToggleAllowlist = vi.fn(async (data: AdminToggleAllowlistRequest): Promise<AdminAllowlistItem> => {
    let updated!: AdminAllowlistItem;
    allowlist = allowlist.map(entry => {
      if (entry.id !== data.id) return entry;
      updated = { ...entry, status: data.status, lockVersion: entry.lockVersion + 1 };
      return updated;
    });
    return updated;
  });
  const adminAuditOverview = vi.fn(async (params?: { category?: string; status?: string }): Promise<AdminAuditOverviewResponse> => {
    const filtered = auditOverview.items.filter(item =>
      (!params?.category || item.category === params.category)
      && (!params?.status || item.status === params.status),
    );
    return { metrics: auditOverview.metrics, items: filtered, total: filtered.length };
  });

  const session = makeSession(options.roles);
  const api: ShellApi = {
    search: vi.fn(async () => []),
    save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...session.preferences, ...changes })),
    signOut: vi.fn(async () => undefined),
    adminListRoles,
    adminListMembers,
    adminSetMemberRoles,
    adminListAllowlist,
    adminUpsertAllowlist,
    adminToggleAllowlist,
    adminAuditOverview,
  };

  render(
    <WorkbenchShell session={session} api={api} location="/rd" locale={options.locale ?? 'zh-CN'}>
      <article>Content</article>
    </WorkbenchShell>,
  );

  return {
    user: userEvent.setup(),
    adminListRoles,
    adminListMembers,
    adminSetMemberRoles,
    adminListAllowlist,
    adminUpsertAllowlist,
    adminToggleAllowlist,
    adminAuditOverview,
    setServerMemberRoles(userId: string, nextRoles: string[]) {
      members = members.map(member => member.id === userId ? { ...member, roles: [...nextRoles] } : member);
    },
  };
}

describe('AdminCenterDialog in WorkbenchShell', () => {
  it('does not render the admin center entry for non-administrators', async () => {
    const { user } = setup({ roles: ['member', 'rd_viewer'] });
    await user.click(el('.sw-nav-user'));

    expect(screen.queryByRole('button', { name: '工作台管理中心' })).toBeNull();
    expect(document.querySelector('[data-slot="settings-group"][data-section="admin"]')).toBeNull();
  });

  it('opens from the top of the admin group, renders 3 concise tabs, and adjusts member roles with danger confirmation', async () => {
    const { user, adminListRoles, adminListMembers, adminSetMemberRoles } = setup({ roles: ['admin'] });
    await user.click(el('.sw-nav-user'));

    const adminGroup = document.querySelector('[data-slot="settings-group"][data-section="admin"]')!;
    expect(adminGroup).toBeTruthy();
    const firstItem = adminGroup.querySelector('[data-slot="settings-list-item"]')!;
    expect(firstItem.tagName).toBe('BUTTON');
    expect(firstItem.className).toContain('sw-user-menu-link');
    expect(firstItem.textContent).toContain('工作台管理中心');
    expect(firstItem.querySelector('.lucide-shield-check')).toBeTruthy();

    await user.click(firstItem);

    const dialog = await screen.findByRole('dialog');
    const tabs = Array.from(dialog.querySelectorAll('[role="tab"]'));
    expect(tabs.map(tab => tab.textContent)).toEqual(['成员权限', '准入白名单', '审计态势']);
    expect(tabs.length).toBeLessThanOrEqual(4);
    for (const tab of tabs) {
      expect((tab.textContent ?? '').length).toBeLessThanOrEqual(5);
    }

    await waitFor(() => expect(adminListRoles).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('Dev One')).toBeTruthy());

    // Root account is protected for non-root admin
    const rootRow = dialog.querySelector('[data-member-id="1"]') as HTMLElement;
    expect(within(rootRow).getByRole('button', { name: '调整角色' }).hasAttribute('disabled')).toBe(true);

    // Filter members by keyword
    await user.type(screen.getByLabelText('搜索成员'), 'Dev');
    await waitFor(() => expect(adminListMembers).toHaveBeenLastCalledWith({ keyword: 'Dev' }, expect.any(AbortSignal)));

    // Open inline role editor for Dev One and revoke admin role -> requires ConfirmDangerDialog
    const devRow = dialog.querySelector('[data-member-id="3"]') as HTMLElement;
    await user.click(within(devRow).getByRole('button', { name: '调整角色' }));
    const editor = await waitFor(() => dialog.querySelector('[data-slot="admin-member-role-editor"]') as HTMLElement);
    await user.click(within(editor).getByLabelText('系统管理员'));
    await user.click(within(editor).getByRole('button', { name: '保存' }));

    const dangerDialog = await screen.findByRole('alertdialog');
    expect(dangerDialog.textContent).toContain('确认回收管理员权限');
    expect(adminSetMemberRoles).not.toHaveBeenCalled();

    await user.click(within(dangerDialog).getByRole('button', { name: '确认回收' }));
    await waitFor(() => expect(adminSetMemberRoles).toHaveBeenCalledWith({
      userId: '3',
      roles: ['rd_viewer'],
      expectedRoles: ['admin', 'rd_viewer'],
    }));
    await waitFor(() => expect(dialog.querySelector('[data-slot="admin-member-role-editor"]')).toBeNull());
  });

  it('adds allowlist entries with safe roles only and confirms before disabling an active entry', async () => {
    const { user, adminListAllowlist, adminUpsertAllowlist, adminToggleAllowlist } = setup({ roles: ['root'] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '工作台管理中心' }));
    await user.click(screen.getByRole('tab', { name: '准入白名单' }));

    await waitFor(() => expect(adminListAllowlist).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('existing@example.org')).toBeTruthy());

    // Default role selector must exclude privileged roles
    const roleTrigger = screen.getByRole('combobox', { name: '初始业务角色' });
    await user.click(roleTrigger);
    const roleOptions = screen.getAllByRole('option').map(option => option.getAttribute('data-value'));
    expect(roleOptions).not.toContain('root');
    expect(roleOptions).not.toContain('admin');
    await user.click(screen.getByRole('option', { name: '研发构建者' }));

    // Add a new allowlist entry
    await user.type(screen.getByLabelText('标识值'), 'NewMember@Example.org');
    await user.click(screen.getByRole('button', { name: '添加白名单' }));

    await waitFor(() => expect(adminUpsertAllowlist).toHaveBeenCalledWith({
      identifierType: 'email',
      identifierValue: 'NewMember@Example.org',
      defaultRole: 'rd_builder',
    }));
    await waitFor(() => expect(screen.getByText('newmember@example.org')).toBeTruthy());

    // Disable an active entry via ConfirmDangerDialog
    const activeRow = document.querySelector('[data-allowlist-id="10"]') as HTMLElement;
    await user.click(within(activeRow).getByRole('button', { name: '停用' }));

    const dangerDialog = await screen.findByRole('alertdialog');
    expect(dangerDialog.textContent).toContain('停用准入白名单');
    expect(adminToggleAllowlist).not.toHaveBeenCalled();

    await user.click(within(dangerDialog).getByRole('button', { name: '确认停用' }));
    await waitFor(() => expect(adminToggleAllowlist).toHaveBeenCalledWith({
      id: '10',
      status: 'disabled',
      lockVersion: 1,
    }));
  });

  it('renders audit posture metrics, summary counts, and filterable kit Table without HTTP jargon', async () => {
    const { user, adminAuditOverview } = setup({ roles: ['admin'] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '工作台管理中心' }));
    await user.click(screen.getByRole('tab', { name: '审计态势' }));

    await waitFor(() => expect(adminAuditOverview).toHaveBeenCalled());
    const auditPanel = await waitFor(() => document.querySelector('[data-slot="admin-panel-audit"]') as HTMLElement);

    const cards = auditPanel.querySelectorAll('[data-slot="admin-posture-grid"] .sw-admin-metric-card');
    expect(cards.length).toBe(4);
    expect(auditPanel.querySelector('[data-metric="activeMembers"]')?.textContent).toContain('18');
    expect(auditPanel.querySelector('[data-metric="activeAllowlist"]')?.textContent).toContain('6');
    expect(auditPanel.querySelector('[data-metric="activeMcpKeys"]')?.textContent).toContain('4');
    expect(auditPanel.querySelector('[data-metric="incidents24h"]')?.textContent).toContain('2');
    expect(auditPanel.querySelector('[data-slot="admin-posture-summary"]')?.textContent).toContain('5');
    expect(auditPanel.querySelector('[data-slot="admin-posture-summary"]')?.textContent).toContain('12');

    // Kit Table rendered
    expect(auditPanel.querySelector('[data-slot="table"]')).toBeTruthy();
    expect(screen.getByText('调整成员角色')).toBeTruthy();
    expect(screen.getByText('shell_list_members')).toBeTruthy();

    // Filter by category and status
    await user.click(screen.getByRole('combobox', { name: '审计分类' }));
    await user.click(screen.getByRole('option', { name: 'MCP 调用' }));
    await waitFor(() => expect(adminAuditOverview).toHaveBeenLastCalledWith({ category: 'mcp' }, expect.any(AbortSignal)));
    await waitFor(() => expect(screen.queryByText('调整成员角色')).toBeNull());
    expect(screen.getByText('shell_list_members')).toBeTruthy();

    expect(auditPanel.textContent).not.toMatch(/\b(?:401|403|404|500|503|504)\b/);
  });

  it('resets the member role editor after refresh on 409 conflict so stale drafts cannot restore revoked admin roles', async () => {
    const { user, adminSetMemberRoles, setServerMemberRoles } = setup({ roles: ['admin'] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '工作台管理中心' }));

    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(screen.getByText('Dev One')).toBeTruthy());

    // Admin A opens role editor for Dev One (initially ['admin', 'rd_viewer']) and adds rd_member
    const devRow = dialog.querySelector('[data-member-id="3"]') as HTMLElement;
    await user.click(within(devRow).getByRole('button', { name: '调整角色' }));
    const editor = await waitFor(() => dialog.querySelector('[data-slot="admin-member-role-editor"]') as HTMLElement);
    await user.click(within(editor).getByLabelText('研发成员'));

    // Concurrently, Admin B revokes admin from Dev One on the server
    setServerMemberRoles('3', ['rd_viewer']);

    // Admin A clicks Save -> 409 conflict
    await user.click(within(editor).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(within(editor).getByRole('alert').textContent).toContain('该成员角色已被其他管理员更新'));
    expect(adminSetMemberRoles).toHaveBeenLastCalledWith({
      userId: '3',
      roles: ['admin', 'rd_member', 'rd_viewer'],
      expectedRoles: ['admin', 'rd_viewer'],
    });

    // Admin A refreshes member list -> editor must reset/close so stale draft with admin cannot be submitted
    const membersPanel = dialog.querySelector('[data-slot="admin-panel-members"]') as HTMLElement;
    await user.click(within(membersPanel).getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(dialog.querySelector('[data-slot="admin-member-role-editor"]')).toBeNull());

    // Admin A re-opens editor -> admin checkbox is unchecked; adding rd_member saves without restoring admin
    const refreshedDevRow = dialog.querySelector('[data-member-id="3"]') as HTMLElement;
    await user.click(within(refreshedDevRow).getByRole('button', { name: '调整角色' }));
    const reopenedEditor = await waitFor(() => dialog.querySelector('[data-slot="admin-member-role-editor"]') as HTMLElement);
    expect((within(reopenedEditor).getByLabelText('系统管理员') as HTMLInputElement).checked).toBe(false);

    await user.click(within(reopenedEditor).getByLabelText('研发成员'));
    await user.click(within(reopenedEditor).getByRole('button', { name: '保存' }));

    await waitFor(() => expect(adminSetMemberRoles).toHaveBeenLastCalledWith({
      userId: '3',
      roles: ['rd_member', 'rd_viewer'],
      expectedRoles: ['rd_viewer'],
    }));
    await waitFor(() => expect(dialog.querySelector('[data-slot="admin-member-role-editor"]')).toBeNull());
  });
});
