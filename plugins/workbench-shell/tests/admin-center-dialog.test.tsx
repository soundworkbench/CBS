// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchShell, type ShellApi } from '../src/client/WorkbenchShell';
import type {
  AdminAllowlistEntry, AdminAllowlistResponse, AdminAuditOverviewResponse,
  AdminMemberItem, AdminMembersResponse, AdminRolesResponse,
} from '../src/client/AdminCenterDialog';
import type { AdminDriftAudit } from '../src/shared/admin-drift';
import type { AdminPlatformOverview } from '../src/shared/admin-platform';
import { shellLandingEntry } from '../src/shared/catalog';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';
import { el } from './dom';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function makeSession(roles: string[] = ['admin']): ShellBootstrap {
  return {
    viewerKey: '1',
    roles,
    domains: [
      { id: 'hub', shortName: '经营总览', group: 'strategy', basePath: '/hub', menus: [] },
      { id: 'rd', shortName: '产品研发', group: 'core-process', basePath: '/rd', menus: [] },
    ],
    defaultLandingPath: '/rd',
    preferences: { defaultHome: null, favorites: [], theme: 'system' },
    pending: { count: 0, items: [] },
  };
}

const defaultRoles: AdminRolesResponse = {
  items: [
    { name: 'admin', title: '管理员', domain: 'platform', securityLevel: 'privileged' },
    { name: 'rd_viewer', title: '研发只读', domain: 'rd', securityLevel: 'standard' },
    { name: 'planning_reader', title: '规划只读', domain: 'planning', securityLevel: 'standard' },
    { name: 'root', title: '超级管理员', domain: 'platform', securityLevel: 'privileged' },
  ],
  groups: {},
};

function setup(options: {
  roles?: string[];
  members?: AdminMemberItem[];
  allowlist?: AdminAllowlistEntry[];
  useFallbackFetch?: boolean;
  locale?: string;
} = {}) {
  let members: AdminMemberItem[] = (options.members ?? [
    { id: '2', username: 'alice', nickname: 'Alice', active: true, roles: ['admin', 'rd_viewer'], domains: ['platform', 'rd'] },
    { id: '3', username: 'bob', nickname: 'Bob', active: true, roles: ['rd_viewer'], domains: ['rd'] },
  ]).map(m => ({ ...m, roles: [...m.roles], domains: [...m.domains] }));

  let allowlist: AdminAllowlistEntry[] = (options.allowlist ?? [
    { id: '10', identifierType: 'email', identifierValue: 'alice@example.org', defaultRole: 'rd_member', status: 'active', lockVersion: 1 },
  ]).map(a => ({ ...a }));

  const adminListRoles = vi.fn(async (): Promise<AdminRolesResponse> => defaultRoles);
  const adminListMembers = vi.fn(async (params?: { keyword?: string; domain?: string; role?: string }): Promise<AdminMembersResponse> => {
    const kw = params?.keyword?.toLowerCase() ?? '';
    const filtered = members.filter(m =>
      (!kw || m.nickname.toLowerCase().includes(kw) || m.username.toLowerCase().includes(kw) || m.id === kw) &&
      (!params?.domain || m.domains.includes(params.domain)) &&
      (!params?.role || m.roles.includes(params.role)),
    );
    return { items: filtered.map(m => ({ ...m, roles: [...m.roles], domains: [...m.domains] })), total: filtered.length };
  });
  const adminSetMemberRoles = vi.fn(async (data: { userId: string; roles: string[]; expectedRoles?: string[] }) => {
    const target = members.find(m => m.id === data.userId)!;
    const currentSorted = [...target.roles].sort();
    const expectedSorted = data.expectedRoles ? [...data.expectedRoles].sort() : null;
    if (expectedSorted && JSON.stringify(expectedSorted) !== JSON.stringify(currentSorted)) {
      throw Object.assign(new Error('Roles changed'), { status: 409, data: { roles: currentSorted } });
    }
    target.roles = [...data.roles].sort();
    return { userId: data.userId, roles: target.roles };
  });
  const adminListAllowlist = vi.fn(async (): Promise<AdminAllowlistResponse> => ({
    available: true,
    items: allowlist.map(a => ({ ...a })),
    total: allowlist.length,
  }));
  const adminUpsertAllowlist = vi.fn(async (data: { identifierType: AdminAllowlistEntry['identifierType']; identifierValue: string; defaultRole?: string }) => {
    const created: AdminAllowlistEntry = {
      id: String(allowlist.length + 11),
      identifierType: data.identifierType,
      identifierValue: data.identifierValue,
      defaultRole: data.defaultRole ?? 'rd_member',
      status: 'active',
      lockVersion: 1,
    };
    allowlist = [created, ...allowlist];
    return created;
  });
  const adminToggleAllowlist = vi.fn(async (data: { id: string; status: 'active' | 'disabled'; lockVersion: number }) => {
    allowlist = allowlist.map(a => a.id === data.id ? { ...a, status: data.status, lockVersion: a.lockVersion + 1 } : a);
    return allowlist.find(a => a.id === data.id)!;
  });
  const adminAuditOverview = vi.fn(async (): Promise<AdminAuditOverviewResponse> => ({
    metrics: {
      activeMembers: 12,
      activeAllowlist: 5,
      allowlistAvailable: true,
      activeMcpKeys: 3,
      incidents24h: 1,
      registeredDomains: 4,
      mcpTools: 18,
    },
    items: [
      {
        category: 'governance',
        id: 1,
        actor_user_id: '1',
        action: 'adminSetMemberRoles',
        target_type: 'member',
        target_id: '2',
        status: 'ok',
        created_at: '2026-12-19T10:00:00.000Z',
      },
      {
        category: 'mcp',
        id: 2,
        actor_user_id: '3',
        action: 'rd.projects.list',
        target_type: 'project',
        target_id: 'p-1',
        status: 'denied',
        created_at: '2026-12-19T09:30:00.000Z',
      },
    ],
    total: 2,
  }));

  const adminPlatformOverview = vi.fn(async (_signal?: AbortSignal): Promise<AdminPlatformOverview> => ({
    nativeAdminPath: '/admin',
    plugins: [],
    metrics: { nativeActive: 21, nativeUnused: 3, workbenches: 5 },
    tables: { native: 100, business: 47, total: 147 },
    capabilities: [
      { title: '可视化工作流引擎', titleEn: 'Workflows', module: 'workflow', status: 'active',
        description: '编排自动任务。', descriptionEn: 'Automate tasks.' },
    ],
  }));
  const adminDriftAudit = vi.fn(async (_signal?: AbortSignal): Promise<AdminDriftAudit> => ({
    metrics: { totalUsers: 4, compliantUsers: 3, complianceRate: 75, highCount: 0, mediumCount: 1, lowCount: 1, expiringExceptions: 1 },
    items: [{ type: 'cross_dept_drift', risk: 'medium', subject: 'Member A', department: 'rd', permissions: ['planning_reader'] },
      { type: 'exception_expiring', risk: 'low', subject: 'Member B', department: 'rd', permissions: ['crm_sales'] }],
    exceptions: [true, false].map((expiring, i) => ({
      id: String(i + 1), subject: 'Member B', roleName: expiring ? 'crm_sales' : 'hub_editor', expiring,
      updatedAt: '2026-01-01T00:00:00Z', expiresAt: expiring ? '2026-01-06T00:00:00Z' : '2026-02-01T00:00:00Z',
    })),
  }));
  const session = makeSession(options.roles);
  const api: ShellApi = {
    search: vi.fn(async () => []),
    save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...session.preferences, ...changes })),
    signOut: vi.fn(async () => undefined),
    ...(options.useFallbackFetch ? {} : {
      adminListRoles,
      adminListMembers,
      adminSetMemberRoles,
      adminListAllowlist,
      adminUpsertAllowlist,
      adminToggleAllowlist,
      adminAuditOverview,
      adminPlatformOverview, adminDriftAudit,
    }),
  };

  render(
    <WorkbenchShell session={session} api={api} location="/rd" locale={options.locale ?? 'zh-CN'}>
      <article>Content</article>
    </WorkbenchShell>,
  );

  return {
    user: userEvent.setup(),
    setServerMemberRoles(userId: string, nextRoles: string[]) {
      const target = members.find(m => m.id === userId);
      if (target) target.roles = [...nextRoles].sort();
    },
    adminListRoles,
    adminListMembers,
    adminSetMemberRoles,
    adminListAllowlist,
    adminUpsertAllowlist,
    adminToggleAllowlist,
    adminAuditOverview,
    adminPlatformOverview, adminDriftAudit,
  };
}

describe('AdminCenterDialog', () => {
  it('shows admin center entry only for administrators while preserving PR #498 NavUser structure', async () => {
    const memberRun = setup({ roles: ['member'] });
    await memberRun.user.click(el('.sw-nav-user'));
    const memberMenu = el('[role="dialog"].sw-user-menu');
    expect(within(memberMenu).queryByRole('button', { name: '系统管理' })).toBeNull();
    expect(memberMenu.querySelectorAll('[role="separator"]')).toHaveLength(4);
    expect(memberMenu.querySelector('.sw-user-menu-role')).toBeNull();
    expect(memberMenu.querySelector('.lucide-chevron-right')).toBeNull();
    expect(memberMenu.textContent).toContain('默认首页');
    expect(memberMenu.textContent).not.toContain('偏好设置');
    await memberRun.user.keyboard('{Escape}');

    const adminRun = setup({ roles: ['admin'] });
    const triggers = document.querySelectorAll<HTMLButtonElement>('.sw-nav-user');
    await adminRun.user.click(triggers[triggers.length - 1]!);
    const adminMenu = el('[role="dialog"].sw-user-menu');
    expect(adminMenu.querySelectorAll('[role="separator"]')).toHaveLength(4);
    expect(adminMenu.querySelector('.sw-user-menu-role')).toBeNull();
    expect(adminMenu.querySelector('.lucide-chevron-right')).toBeNull();
    expect(adminMenu.textContent).toContain('默认首页');
    expect(adminMenu.textContent).not.toContain('偏好设置');
    const entry = within(adminMenu).getByRole('button', { name: '系统管理' });
    expect(entry.closest('[data-section="governance"]')).not.toBeNull();
  });

  it('loads platform metrics on demand and opens the native admin route outside shell landing', async () => {
    const { user, adminPlatformOverview, adminDriftAudit } = setup({ roles: ['admin'] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '系统管理' }));
    const view = within(await screen.findByRole('dialog', { name: '系统管理' }));
    expect(adminDriftAudit).not.toHaveBeenCalled();
    expect(adminPlatformOverview).not.toHaveBeenCalled();
    await user.click(view.getByRole('tab', { name: '底座能力' }));
    const link = await view.findByRole('link', { name: '打开 NocoBase 原生后台 ↗' });
    expect(adminPlatformOverview).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(adminDriftAudit).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
    expect(await view.findByText('权限偏离雷达')).toBeTruthy();
    expect(Array.from(el('[data-slot="admin-drift-metrics"]').querySelectorAll('strong'), node => node.textContent))
      .toEqual(['75%', '0', '1', '1']);
    expect(view.getByRole('row', { name: /Member A 产品研发 超出部门基线 planning_reader · 回收或特批 中风险/ })).toBeTruthy();
    expect(view.getByRole('row', { name: /Member B crm_sales .* 即将到期/ })).toBeTruthy();
    expect(view.getByRole('row', { name: /Member B hub_editor .* 有效/ })).toBeTruthy();
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('href')).toBe('/admin?manage=1');
    expect(shellLandingEntry(link.getAttribute('href')!)).toBeUndefined();
    expect(Array.from(el('[data-slot="admin-platform-metrics"]').querySelectorAll('strong'), node => node.textContent))
      .toEqual(['21', '3', '5', '147']);
    expect(view.getByRole('row', { name: /可视化工作流引擎 workflow 运行中 编排自动任务/ })).toBeTruthy();
    await user.click(view.getByRole('tab', { name: '成员与权限' }));
    expect(view.queryByRole('link', { name: /NocoBase/ })).toBeNull();
  });

  it('renders all three governance tabs without any native <select> elements', async () => {
    const { user, adminListMembers, adminUpsertAllowlist, adminToggleAllowlist, adminAuditOverview } = setup({ roles: ['admin'] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '系统管理' }));

    const dialog = await screen.findByRole('dialog', { name: '系统管理' });
    expect(dialog.querySelector('select')).toBeNull();
    await waitFor(() => expect(within(dialog).getByText('Alice')).toBeTruthy());

    // Filter members by custom listbox (no native <select>)
    await user.click(within(dialog).getByRole('button', { name: '按工作台筛选' }));
    const listbox = within(dialog).getByRole('listbox', { name: '按工作台筛选' });
    expect(within(listbox).getByRole('option', { name: '销售管理' })).toBeTruthy();
    await user.click(within(listbox).getByRole('option', { name: '销售管理' }));
    await waitFor(() => expect(adminListMembers).toHaveBeenLastCalledWith(
      expect.objectContaining({ domain: 'crm' }),
      expect.any(AbortSignal),
    ));

    await user.click(within(dialog).getByRole('button', { name: '按工作台筛选' }));
    const listbox2 = within(dialog).getByRole('listbox', { name: '按工作台筛选' });
    await user.click(within(listbox2).getByRole('option', { name: '产品研发' }));
    await waitFor(() => expect(adminListMembers).toHaveBeenLastCalledWith(
      expect.objectContaining({ domain: 'rd' }),
      expect.any(AbortSignal),
    ));

    // Switch to Allowlist tab
    await user.click(within(dialog).getByRole('tab', { name: '登录白名单' }));
    await waitFor(() => expect(within(dialog).getByText('alice@example.org')).toBeTruthy());
    expect(dialog.querySelector('select')).toBeNull();

    await user.type(within(dialog).getByLabelText('标识值'), 'new@example.org');
    await user.click(within(dialog).getByRole('button', { name: '添加规则' }));
    await waitFor(() => expect(adminUpsertAllowlist).toHaveBeenCalledWith(expect.objectContaining({
      identifierType: 'email',
      identifierValue: 'new@example.org',
      defaultRole: 'rd_member',
    }), undefined));

    const disableButtons = within(dialog).getAllByRole('button', { name: '停用' });
    await user.click(disableButtons[0]!);
    await waitFor(() => expect(adminToggleAllowlist).toHaveBeenCalledWith(expect.objectContaining({
      status: 'disabled',
      lockVersion: 1,
    }), undefined));

    // Switch to Security Audit tab
    await user.click(within(dialog).getByRole('tab', { name: '安全审计' }));
    await waitFor(() => expect(within(dialog).getByText('adminSetMemberRoles')).toBeTruthy());
    expect(dialog.querySelector('select')).toBeNull();
    const metrics = dialog.querySelector('[data-slot="admin-posture-metrics"]')!;
    expect(metrics.textContent).toContain('12');
    expect(metrics.textContent).toContain('18');
    expect(adminAuditOverview).toHaveBeenCalled();
  });

  it('resets draftRoles and baselineRoles to latest server snapshot on 409 conflict and manual refresh', async () => {
    const { user, setServerMemberRoles, adminSetMemberRoles } = setup({ roles: ['admin'] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '系统管理' }));

    const dialog = await screen.findByRole('dialog', { name: '系统管理' });
    await waitFor(() => expect(within(dialog).getByText('Alice')).toBeTruthy());

    // Start editing Alice (initial roles: ['admin', 'rd_viewer'])
    const aliceRow = dialog.querySelector('tr[data-member-id="2"]') as HTMLElement;
    await user.click(within(aliceRow).getByRole('button', { name: '编辑角色' }));
    const editor = dialog.querySelector('[data-slot="admin-role-editor"]') as HTMLElement;
    expect(within(editor).getByRole('button', { name: /^管理员/ }).getAttribute('aria-pressed')).toBe('true');

    // Admin toggles planning_reader on while another admin revokes 'admin' on the server
    await user.click(within(editor).getByRole('button', { name: '规划只读' }));
    setServerMemberRoles('2', ['rd_viewer']);

    // Save triggers 409 conflict -> must sync draftRoles & baselineRoles to ['rd_viewer']
    await user.click(within(editor).getByRole('button', { name: '保存角色' }));
    await waitFor(() => expect(editor.querySelector('[data-conflict="true"]')).not.toBeNull());
    await waitFor(() => {
      expect(within(editor).getByRole('button', { name: /^管理员/ }).getAttribute('aria-pressed')).toBe('false');
      expect(within(editor).getByRole('button', { name: '规划只读' }).getAttribute('aria-pressed')).toBe('false');
      expect(within(editor).getByRole('button', { name: '研发只读' }).getAttribute('aria-pressed')).toBe('true');
    });

    // Second save after toggling planning_reader MUST NOT silently re-grant revoked 'admin'
    await user.click(within(editor).getByRole('button', { name: '规划只读' }));
    await user.click(within(editor).getByRole('button', { name: '保存角色' }));
    await waitFor(() => expect(adminSetMemberRoles).toHaveBeenLastCalledWith({
      userId: '2',
      roles: ['planning_reader', 'rd_viewer'],
      expectedRoles: ['rd_viewer'],
    }, undefined));

    // Manual refresh while editing also resets draftRoles to server snapshot
    await waitFor(() => expect(dialog.querySelector('[data-slot="admin-role-editor"]')).toBeNull());
    const aliceRowAfter = dialog.querySelector('tr[data-member-id="2"]') as HTMLElement;
    await user.click(within(aliceRowAfter).getByRole('button', { name: '编辑角色' }));
    const editor2 = dialog.querySelector('[data-slot="admin-role-editor"]') as HTMLElement;
    await user.click(within(editor2).getByRole('button', { name: /^管理员/ }));
    expect(within(editor2).getByRole('button', { name: /^管理员/ }).getAttribute('aria-pressed')).toBe('true');

    setServerMemberRoles('2', ['rd_viewer']);
    await user.click(within(dialog).getByRole('button', { name: '刷新' }));
    await waitFor(() => {
      expect(within(editor2).getByRole('button', { name: /^管理员/ }).getAttribute('aria-pressed')).toBe('false');
      expect(within(editor2).getByRole('button', { name: '规划只读' }).getAttribute('aria-pressed')).toBe('false');
      expect(within(editor2).getByRole('button', { name: '研发只读' }).getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('passes Bearer Authorization and X-Role headers on standalone SPA fallback fetch', async () => {
    localStorage.setItem('NOCOBASE_TOKEN', 'test-jwt-token');
    localStorage.setItem('NOCOBASE_ROLE', 'admin');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('adminListRoles')) {
        return new Response(JSON.stringify({ data: defaultRoles }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: { items: [], total: 0 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { user } = setup({ roles: ['admin'], useFallbackFetch: true });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: '系统管理' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/workbenchShell:adminListMembers'),
      expect.objectContaining({
        method: 'GET',
        credentials: 'same-origin',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-jwt-token',
          'X-Role': 'admin',
        }),
      }),
    ));
  });

  it('displays Plan for planning domain in English locale while keeping Chinese label in zh-CN', async () => {
    const { user } = setup({ roles: ['admin'], locale: 'en-US' });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: 'System admin' }));

    const dialog = await screen.findByRole('dialog', { name: 'System admin' });
    await user.click(within(dialog).getByRole('button', { name: 'Workbench' }));
    const listbox = within(dialog).getByRole('listbox', { name: 'Workbench' });
    expect(within(listbox).getByRole('option', { name: 'Plan' })).toBeTruthy();
    expect(within(listbox).queryByRole('option', { name: 'Planning' })).toBeNull();
  });
});
