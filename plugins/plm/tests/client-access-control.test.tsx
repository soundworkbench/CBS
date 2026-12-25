// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { waitFor } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AccessAllowlistListResponse,
  AccessAuditLogsListResponse,
  AccessMembersListResponse,
  AccessProfileMeResponse,
} from '../src/shared/access-control/index';
import {
  AccessControlPanel,
  AccessControlProvider,
  MembersRolesView,
  TrialAllowlistView,
  setAccessControlApiClient,
  useWorkbenchCapabilities,
} from '../src/client/access-control/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setAccessControlApiClient(null);
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : element instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function assertUiHygiene(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  let primaryPurpleButtons = 0;
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
    const bg = node.style.backgroundColor.toLowerCase();
    if (
      node.tagName === 'BUTTON' &&
      (bg.includes('#170057') || bg.includes('rgb(23, 0, 87)'))
    ) {
      primaryPurpleButtons += 1;
    }
  }
  expect(primaryPurpleButtons).toBeLessThanOrEqual(1);
}

function makeAdminProfile(): AccessProfileMeResponse {
  return {
    userId: '1',
    roles: ['rd_builder'],
    standardRoles: ['rd_builder'],
    primaryRole: 'rd_builder',
    primaryRoleLabel: '系统管理员',
    isAdmin: true,
    capabilities: {
      canManageAccess: true,
      canManageVault: true,
      canDownloadVault: true,
      canViewConfidentialVault: true,
      canViewBom: true,
      canManageMcpKeys: true,
      canViewBlueprint: true,
      canViewBusinessFinancials: false,
      canDeleteProject: false,
      canFreezeBaseline: true,
      canManageCapacity: true,
      canManageTrl: true,
      canMassReplaceEcn: true,
      canManageExGuard: true,
      canManageTargetCost: true,
      canManageDocTemplates: true,
      canWriteWorkbench: true,
    },
  };
}

function makeMemberProfile(): AccessProfileMeResponse {
  return {
    userId: '12',
    roles: ['rd_member'],
    standardRoles: ['rd_member'],
    primaryRole: 'rd_member',
    primaryRoleLabel: '研发成员',
    isAdmin: false,
    capabilities: {
      canManageAccess: false,
      canManageVault: false,
      canDownloadVault: false,
      canViewConfidentialVault: false,
      canViewBom: true,
      canManageMcpKeys: false,
      canViewBlueprint: true,
      canViewBusinessFinancials: false,
      canDeleteProject: false,
      canFreezeBaseline: false,
      canManageCapacity: false,
      canManageTrl: false,
      canMassReplaceEcn: false,
      canManageExGuard: false,
      canManageTargetCost: false,
      canManageDocTemplates: false,
      canWriteWorkbench: true,
    },
  };
}

function makeMembersFixture(): AccessMembersListResponse {
  return {
    total: 2,
    page: 1,
    pageSize: 20,
    roleCounts: {
      rd_builder: 1,
      rd_pmo: 0,
      plm_admin: 0,
      doc_control: 0,
      rd_member: 1,
      rd_viewer: 0,
    },
    items: [
      {
        userId: '1',
        username: 'rd_sys_admin',
        displayName: '宁小树',
        employeeNo: 'RD-001',
        roles: ['rd_builder'],
        hasProtectedHostRole: true,
        status: 'active',
        lastLoginAt: '2026-12-10T08:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        userId: '12',
        username: 'rd_eng_12',
        displayName: 'rd_eng_12',
        employeeNo: 'RD-012',
        roles: ['rd_member'],
        hasProtectedHostRole: false,
        status: 'active',
        lastLoginAt: '2026-12-10T09:15:00.000Z',
        createdAt: '2026-05-01T00:00:00.000Z',
      },
    ],
  };
}

function makeAllowlistFixture(): AccessAllowlistListResponse {
  return {
    total: 1,
    page: 1,
    pageSize: 20,
    summary: { total: 1, activeCount: 1, disabledCount: 0 },
    items: [
      {
        id: '101',
        identifierType: 'email',
        identifierValue: 'trial@example.com',
        displayLabel: '光学硬件部',
        defaultRole: 'rd_member',
        status: 'active',
        note: '首批试点',
        lockVersion: 1,
        updatedByUserId: '1',
        updatedByName: '系统管理员',
        createdAt: '2026-12-09T10:00:00.000Z',
        updatedAt: '2026-12-09T10:00:00.000Z',
      },
    ],
  };
}

function makeAuditFixture(): AccessAuditLogsListResponse {
  return {
    total: 1,
    page: 1,
    pageSize: 20,
    items: [
      {
        id: '501',
        eventType: 'allowlist_added',
        actorUserId: '1',
        actorRoleLabel: '系统管理员',
        targetUserId: null,
        targetIdentifier: 'allowlist#101',
        beforeJson: null,
        afterJson: { defaultRole: 'rd_member', status: 'active' },
        reason: '开通飞书试用白名单',
        createdAt: '2026-12-09T10:00:00.000Z',
      },
    ],
  };
}

describe('Access Control source file hygiene & line limits', () => {
  it('enforces zero antd imports, zero border-left stripes, and strict line limits', () => {
    const clientDir = path.resolve(__dirname, '../src/client/access-control');
    const serverDir = path.resolve(__dirname, '../src/server/access-control');

    for (const file of fs.readdirSync(clientDir)) {
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use borderLeft`).not.toMatch(/borderLeft|border-left/i);
      if (file.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${file} must stay < 550 lines`).toBeLessThan(550);
      }
    }

    for (const file of fs.readdirSync(serverDir)) {
      if (file.endsWith('.ts')) {
        const content = fs.readFileSync(path.join(serverDir, file), 'utf8');
        const lines = content.split(/\r?\n/).length;
        expect(lines, `${file} must stay < 600 lines`).toBeLessThan(600);
      }
    }
  });
});

describe('useWorkbenchCapabilities fail-closed context behavior', () => {
  const CapabilityProbe: React.FC = () => {
    const ctx = useWorkbenchCapabilities();
    return (
      <div data-testid="probe">
        <span data-testid="role">{ctx.primaryRole}</span>
        <span data-testid="manage">{String(ctx.capabilities.canManageAccess)}</span>
        <span data-testid="write">{String(ctx.capabilities.canWriteWorkbench)}</span>
        <span data-testid="freeze">{String(ctx.capabilities.canFreezeBaseline)}</span>
        <span data-testid="ecn">{String(ctx.capabilities.canMassReplaceEcn)}</span>
        <span data-testid="bom">{String(ctx.capabilities.canViewBom)}</span>
        <span data-testid="vault">{String(ctx.capabilities.canManageVault)}</span>
        <span data-testid="download">{String(ctx.capabilities.canDownloadVault)}</span>
      </div>
    );
  };

  it('defaults to fail-closed read-only outside provider and on API failure', async () => {
    await act(async () => {
      root.render(<CapabilityProbe />);
    });
    expect(container.querySelector('[data-testid="role"]')?.textContent).toBe('none');
    expect(container.querySelector('[data-testid="manage"]')?.textContent).toBe('false');
    expect(container.querySelector('[data-testid="write"]')?.textContent).toBe('false');

    const failingClient = {
      request: vi.fn(async () => {
        throw new Error('401 Unauthorized');
      }),
    };
    await act(async () => {
      root.render(
        <AccessControlProvider apiClient={failingClient}>
          <CapabilityProbe />
        </AccessControlProvider>,
      );
    });
    expect(container.querySelector('[data-testid="manage"]')?.textContent).toBe('false');
    expect(container.querySelector('[data-testid="write"]')?.textContent).toBe('false');
  });

  it.each([
    { roles: ['root'], capabilities: {}, bom: true, vault: true },
    { roles: ['rd_viewer'], capabilities: {}, bom: false, vault: false },
    { roles: ['root'], capabilities: { canViewBom: false }, bom: false, vault: true },
    { roles: ['rd_viewer'], capabilities: { canViewBom: 'true', canManageVault: 1 }, bom: false, vault: false },
    { roles: [], capabilities: { canViewBom: true, canDownloadVault: true }, bom: false, vault: false },
  ])('resolves $roles with explicit capabilities $capabilities', async ({ roles, capabilities, bom, vault }) => {
    const request = vi.fn(async (): Promise<{ data: any }> => ({ data: { data: { roles, permissions: [], capabilities } } }));
    await act(async () => {
      root.render(
        <AccessControlProvider apiClient={{ request }}>
          <CapabilityProbe />
        </AccessControlProvider>,
      );
    });
    expect(request).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-testid="bom"]')?.textContent).toBe(String(bom));
    expect(container.querySelector('[data-testid="vault"]')?.textContent).toBe(String(vault));
    expect(container.querySelector('[data-testid="download"]')?.textContent).toBe(String(vault));
  });

  it('exposes exact capabilities after loading accessProfileMe', async () => {
    const memberClient = {
      request: vi.fn(async (): Promise<{ data: any }> => ({ data: { data: makeMemberProfile() } })),
    };

    await act(async () => {
      root.render(
        <AccessControlProvider apiClient={memberClient}>
          <CapabilityProbe />
        </AccessControlProvider>,
      );
    });

    expect(container.querySelector('[data-testid="role"]')?.textContent).toBe('rd_member');
    expect(container.querySelector('[data-testid="manage"]')?.textContent).toBe('false');
    expect(container.querySelector('[data-testid="write"]')?.textContent).toBe('true');
    expect(container.querySelector('[data-testid="freeze"]')?.textContent).toBe('false');
    expect(container.querySelector('[data-testid="ecn"]')?.textContent).toBe('false');
  });
});

describe('AccessControlPanel 4-tab workflow & role-aware protection', () => {
  it('renders all 4 tabs for rd_builder, handles role edit + allowlist upsert/toggle + audit logs', async () => {
    const requestMock = vi.fn(
      async (cfg: { url?: string; method?: string; data?: any }): Promise<{ data: any }> => {
      switch (cfg.url) {
        case 'plmWorkbench:accessProfileMe':
          return { data: { data: makeAdminProfile() } };
        case 'plmWorkbench:accessMembersList':
          return { data: { data: makeMembersFixture() } };
        case 'plmWorkbench:accessMemberRolesUpdate':
          return {
            data: {
              data: {
                userId: String(cfg.data?.userId),
                roles: cfg.data?.roles ?? [],
                addedRoles: ['rd_pmo'],
                removedRoles: [],
                auditLogId: '502',
              },
            },
          };
        case 'plmWorkbench:accessAllowlistList':
          return { data: { data: makeAllowlistFixture() } };
        case 'plmWorkbench:accessAllowlistUpsert':
          return {
            data: {
              data: {
                item: makeAllowlistFixture().items[0],
                items: makeAllowlistFixture().items,
                createdCount: 2,
                updatedCount: 0,
              },
            },
          };
        case 'plmWorkbench:accessAllowlistToggle':
          return {
            data: {
              data: {
                ...makeAllowlistFixture().items[0],
                status: 'disabled',
                lockVersion: 2,
              },
            },
          };
        case 'plmWorkbench:accessAuditLogsList':
          return { data: { data: makeAuditFixture() } };
        default:
          throw new Error(`Unexpected action ${cfg.url}`);
      }
    });

    await act(async () => {
      root.render(<AccessControlPanel apiClient={{ request: requestMock }} />);
    });

    const tabs = Array.from(container.querySelectorAll('[role="tab"]'), (tab) => tab.textContent!.trim());
    expect(tabs).toEqual(['成员角色', '试用白名单', '权限矩阵', '操作审计']);
    for (const label of tabs) expect(Array.from(label).length, label).toBeLessThanOrEqual(5);

    // Tab 1: Members & Role Assignment
    expect(container.textContent).toContain('权限与成员治理台');
    await waitFor(() => {
      expect(container.textContent).toContain('成员姓名 / 账号');
      expect(container.textContent).toContain('宁小树');
      expect(
        Array.from(container.querySelectorAll('button')).filter(
          (b) => b.textContent?.trim() === '调整角色',
        ).length,
      ).toBe(2);
    });
    const memberCell = container.querySelector('[role="row"][row-id="1"] [col-id="member"]');
    expect(Array.from(memberCell?.querySelectorAll('div') ?? []).some((d) => d.textContent === '宁小树')).toBe(true);
    expect(memberCell?.textContent).toContain('工号：RD-001');
    expect(container.querySelector('input[aria-label="搜索成员"]')?.getAttribute('placeholder'))
      .toBe('按真实姓名、用户 ID 或账号检索...');
    expect(container.textContent).toContain('rd_sys_admin');
    expect(container.textContent).toContain('rd_eng_12');
    assertUiHygiene(container);

    // Open role modal for last rd_builder (#1) and verify anti-self-lockout hint
    const getEditButtons = () =>
      Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === '调整角色',
      );
    expect(getEditButtons().length).toBe(2);
    await act(async () => {
      getEditButtons()[0].click();
    });
    assertUiHygiene(container);

    const builderCheckbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(builderCheckbox?.checked).toBe(true);
    await act(async () => {
      (builderCheckbox!.previousElementSibling as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="last-builder-lockout-hint"]')).not.toBeNull();

    // Close and edit member #12 to add rd_pmo
    const cancelBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '取消',
    );
    await act(async () => {
      cancelBtn!.click();
    });
    await act(async () => {
      getEditButtons()[1].click();
    });
    const saveRoleBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '保存角色变更',
    );
    await act(async () => {
      saveRoleBtn!.click();
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:accessMemberRolesUpdate', method: 'POST' }),
    );

    // Tab 2: Trial Allowlist & Batch Import + Toggle
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-allowlist"]')?.click();
    });
    await waitFor(() => {
      expect(container.textContent).toContain('trial@example.com');
    });
    assertUiHygiene(container);

    // Open batch modal and submit
    const openCreateBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '开通试用准入',
    );
    await act(async () => {
      openCreateBtn!.click();
    });
    assertUiHygiene(container);
    const batchModeBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '批量粘贴开通',
    );
    await act(async () => {
      batchModeBtn!.click();
    });
    const batchArea = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="批量标识清单"]');
    await act(async () => {
      setNativeValue(batchArea!, 'user1@example.com\nuser2@example.com');
    });
    const confirmBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === '确认开通',
    );
    await act(async () => {
      confirmBtn!.click();
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:accessAllowlistUpsert', method: 'POST' }),
    );

    // Toggle active -> disabled
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const disableBtn = await waitFor(() => {
      const btn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === '停用',
      );
      expect(btn).toBeTruthy();
      return btn!;
    });
    await act(async () => {
      disableBtn.click();
    });
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:accessAllowlistToggle', method: 'POST' }),
    );

    // Tab 3: 6-Role Permission Matrix
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-matrix"]')?.click();
    });
    expect(container.textContent).toContain('6 角色全站模块读写边界对照表');
    expect(container.textContent).toContain('系统管理员');
    expect(container.textContent).toContain('只读观察者');
    await waitFor(() => {
      expect(container.textContent).toContain('数据安全红线');
    });
    assertUiHygiene(container);

    // Tab 4: Audit Logs
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-audit"]')?.click();
    });
    await waitFor(() => {
      expect(container.textContent).toContain('allowlist#101');
    });
    expect(container.textContent).toContain('审计记录无法修改或删除');
    assertUiHygiene(container);
  });

  it('debounces member input, retains existing rows, and ignores the old response', async () => {
    const members = makeMembersFixture();
    const items = members.items.map((record, n) => ({
      ...record, displayName: n ? '测试负责人' : '硬件工程师',
    }));
    const pending = new Map<string, (data: { data: AccessMembersListResponse }) => void>();
    const request = vi.fn(({ params }: { params?: { search?: string } }) => {
      if (!params?.search) return Promise.resolve({ data: { ...members, items } });
      return new Promise((resolve) => pending.set(params.search!, resolve));
    });
    setAccessControlApiClient({ request } as never);
    await act(async () => root.render(<MembersRolesView canManageAccess currentUserId={null} />));
    const firstRow = await waitFor(() => {
      const row = container.querySelector('[role="row"][row-id]');
      expect(row).not.toBeNull();
      return row!;
    });
    const input = container.querySelector<HTMLInputElement>('[aria-label="搜索成员"]')!;
    vi.useFakeTimers();
    try {
      await act(async () => {
        setNativeValue(input, '硬');
        await vi.advanceTimersByTimeAsync(60);
        setNativeValue(input, '硬件');
      });
      expect(input.value).toBe('硬件');
      expect(request).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(180));
      expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ params: expect.objectContaining({ search: '硬件' }) }));
      expect(container.querySelector('[role="row"][row-id]')).toBe(firstRow);
      expect(container.querySelector('[role="grid"], [role="treegrid"]')?.getAttribute('aria-busy')).toBe('true');
      await act(async () => setNativeValue(input, '测试'));
      await act(async () => vi.advanceTimersByTimeAsync(180));
      await act(async () => pending.get('测试')!({ data: { ...members, items: [items[1]!] } }));
      await act(async () => pending.get('硬件')!({ data: { ...members, items: [items[0]!] } }));
    } finally {
      vi.useRealTimers();
    }
    await waitFor(() => {
      const gridText = container.querySelector('[role="grid"], [role="treegrid"]')?.textContent ?? '';
      expect(gridText).toContain('测试负责人');
      expect(gridText).not.toContain('硬件工程师');
    });
    const edit = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '调整角色');
    await act(async () => edit!.click());
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toContain('测试负责人');
    expect(dialog.textContent).toContain(items[1]!.username);
    expect(dialog.textContent).toContain(`用户 ID #${items[1]!.userId}`);
  });

  it('confirms the exact allowlist entry, locks only that row, and enables recovery', async () => {
    const list = makeAllowlistFixture();
    const first = list.items[0]!;
    const second = { ...first, id: '102', identifierValue: 'other@example.com' };
    let items = [first, second];
    let finish!: () => void;
    const request = vi.fn(({ method, data }: { method: string; data?: { status: typeof first.status } }) => {
      if (method === 'GET') return Promise.resolve({ data: { ...list, items } });
      return new Promise((resolve) => {
        finish = () => {
          const updated = { ...first, status: data!.status, lockVersion: first.lockVersion + 1 };
          items = [updated, second];
          resolve({ data: updated });
        };
      });
    });
    setAccessControlApiClient({ request } as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    await act(async () => root.render(<TrialAllowlistView canManageAccess />));
    const getToggles = () =>
      Array.from(container.querySelectorAll('[role="row"][row-id] button')).filter(
        (button) => button.textContent === '停用' || button.textContent === '启用' || button.textContent === '提交中…',
      ) as HTMLButtonElement[];
    await waitFor(() => {
      expect(getToggles().filter((b) => b.textContent === '停用')).toHaveLength(2);
    });
    await act(async () => getToggles()[0]!.click());
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining(first.identifierValue));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('飞书登录将拦截'));
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => {
      getToggles()[0]!.click();
      getToggles()[0]!.click();
    });
    expect(request.mock.calls.filter(([cfg]) => cfg.method === 'POST')).toHaveLength(1);
    await waitFor(() => {
      const current = getToggles();
      expect(current[0]?.disabled).toBe(true);
      expect(current[1]?.disabled).toBe(false);
    });
    await act(async () => finish());
    await waitFor(() => {
      const current = getToggles();
      expect(current[0]?.textContent).toBe('启用');
      expect(current[0]?.disabled).toBe(false);
    });
  });

  it('hides admin management controls and avoids admin API calls for non-admin users', async () => {
    const requestMock = vi.fn(async (cfg: { url?: string }): Promise<{ data: any }> => {
      if (cfg.url === 'plmWorkbench:accessProfileMe') {
        return { data: { data: makeMemberProfile() } };
      }
      throw new Error(`Non-admin must NOT call ${cfg.url}`);
    });

    await act(async () => {
      root.render(<AccessControlPanel apiClient={{ request: requestMock }} />);
    });

    expect(container.querySelector('[data-testid="members-readonly-notice"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="current-role-badge"]')?.textContent).toContain(
      '研发成员',
    );

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-allowlist"]')?.click();
    });
    expect(container.querySelector('[data-testid="allowlist-readonly-notice"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-audit"]')?.click();
    });
    expect(container.querySelector('[data-testid="audit-readonly-notice"]')).not.toBeNull();

    // Matrix tab remains readable for transparency
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-matrix"]')?.click();
    });
    expect(container.textContent).toContain('6 角色全站模块读写边界对照表');

    // Only accessProfileMe was called
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:accessProfileMe' }),
    );
  });

  it('defaults to RoleMatrixView and avoids 404 admin requests when accessAdminEnabled is false', async () => {
    const requestMock = vi.fn(async (cfg: { url?: string }): Promise<{ data: any }> => {
      if (cfg.url === 'plmWorkbench:accessProfileMe') {
        return {
          data: {
            data: {
              ...makeAdminProfile(),
              accessAdminEnabled: false,
            },
          },
        };
      }
      throw new Error(`Must NOT call ${cfg.url} when accessAdminEnabled is false`);
    });

    await act(async () => {
      root.render(<AccessControlPanel apiClient={{ request: requestMock }} />);
    });

    // Defaults to matrix tab with zero 404 admin calls
    expect(
      container.querySelector('[data-testid="access-tab-matrix"]')?.getAttribute('aria-selected'),
    ).toBe('true');
    expect(container.textContent).toContain('6 角色全站模块读写边界对照表');

    // Switching to members / allowlist shows concise read-only notice without calling API
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-members"]')?.click();
    });
    expect(container.querySelector('[data-testid="access-admin-disabled-notice"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="access-tab-allowlist"]')?.click();
    });
    expect(container.querySelector('[data-testid="access-admin-disabled-notice"]')).not.toBeNull();

    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:accessProfileMe' }),
    );
  });
});
