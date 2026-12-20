// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { el } from './dom';
import { WorkbenchShell, type ShellApi } from '../src/client/WorkbenchShell';
import type {
  ShellMcpAuditResponse, ShellMcpCatalogResponse, ShellMcpCreateKeyResponse,
  ShellMcpKey, ShellMcpKeysResponse,
} from '../src/client/McpAccessDialog';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';

function makeKey(overrides: Partial<ShellMcpKey> = {}): ShellMcpKey {
  return {
    id: 1,
    keyId: 'a1b2c3d4e5f60718',
    keyPrefix: 'swb_mcp_a1b2••••',
    userId: '1',
    name: 'Local Cursor',
    status: 'active',
    expiresAt: '2027-03-01T00:00:00.000Z',
    revokedAt: null,
    revokedBy: null,
    revokeReason: '',
    lastUsedAt: '2026-12-18T10:30:00.000Z',
    callCount: 12,
    createdAt: '2026-12-01T08:00:00.000Z',
    source: 'primary',
    ...overrides,
  };
}

function makeSession(roles: string[] = ['member']): ShellBootstrap {
  return {
    viewerKey: '1',
    roles,
    domains: [
      { id: 'hub', shortName: '经营总览', group: 'strategy', basePath: '/hub', menus: [] },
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
  keys?: ShellMcpKey[];
  catalog?: ShellMcpCatalogResponse;
  audit?: ShellMcpAuditResponse | 'forbidden';
} = {}) {
  let storedKeys = [...(options.keys ?? [
    makeKey(),
    makeKey({ id: 2, keyId: 'f1e2d3c4b5a69788', keyPrefix: 'swb_mcp_f1e2••••', name: 'Legacy CLI', source: 'legacy', lastUsedAt: null }),
  ])];

  const mcpListKeys = vi.fn(async (_params?: { scope?: 'personal' | 'team' }): Promise<ShellMcpKeysResponse> => ({
    items: storedKeys,
    total: storedKeys.length,
    activeCount: storedKeys.filter(item => item.status === 'active').length,
  }));

  const mcpCreateKey = vi.fn(async (data: { name: string; ttlDays: 30 | 90 | 180 | 365 }): Promise<ShellMcpCreateKeyResponse> => {
    const created = makeKey({
      id: storedKeys.length + 1,
      keyId: '1122334455667788',
      keyPrefix: 'swb_mcp_1122••••',
      name: data.name,
      lastUsedAt: null,
    });
    storedKeys = [created, ...storedKeys];
    return { token: 'swb_mcp_1122334455667788.secretPlaintextTokenForOnceDisplayOnly', key: created };
  });

  const mcpRevokeKey = vi.fn(async (data: { keyId: string }) => {
    storedKeys = storedKeys.map(item => item.keyId === data.keyId
      ? { ...item, status: 'revoked' as const, revokedAt: '2026-12-19T12:00:00.000Z' }
      : item);
    const updated = storedKeys.find(item => item.keyId === data.keyId)!;
    return { key: updated, alreadyRevoked: false };
  });

  const mcpCatalog = vi.fn(async (): Promise<ShellMcpCatalogResponse> => options.catalog ?? {
    domains: ['rd', 'hub'],
    tools: [
      { domainId: 'rd', name: 'rd.projects.list', title: '查询研发项目', description: '按条件读取研发项目列表', tier: 'read' },
      { domainId: 'rd', name: 'rd.tasks.update', title: '更新任务状态', description: '受控更新任务进度', tier: 'controlled_write' },
      { domainId: 'hub', name: 'hub.kpi.read', title: '读取经营指标', description: '读取汇总指标快照', tier: 'read' },
    ],
  });

  const mcpListAudit = vi.fn(async (): Promise<ShellMcpAuditResponse> => {
    if (options.audit === 'forbidden') {
      throw Object.assign(new Error('Administrator required'), { status: 403 });
    }
    return options.audit ?? {
      items: [
        {
          id: 101,
          keyId: 'a1b2c3d4e5f60718',
          userId: '1',
          domainId: 'rd',
          toolName: 'rd.projects.list',
          actionKind: 'read',
          targetEntity: '',
          targetId: '',
          status: 'ok',
          deniedReason: '',
          durationMs: 42,
          createdAt: '2026-12-19T09:00:00.000Z',
        },
        {
          id: 102,
          keyId: 'a1b2c3d4e5f60718',
          userId: '1',
          domainId: '',
          toolName: 'mcpCreateKey',
          actionKind: 'write',
          targetEntity: 'sw_mcp_api_keys',
          targetId: 'a1b2c3d4e5f60718',
          status: 'denied',
          deniedReason: 'Access denied',
          durationMs: 9,
          createdAt: '2026-12-19T08:50:00.000Z',
        },
      ],
      total: 2,
    };
  });

  const session = makeSession(options.roles);
  const api: ShellApi = {
    search: vi.fn(async () => []),
    save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...session.preferences, ...changes })),
    signOut: vi.fn(async () => undefined),
    mcpListKeys,
    mcpCreateKey,
    mcpRevokeKey,
    mcpCatalog,
    mcpListAudit,
  };

  render(
    <WorkbenchShell session={session} api={api} location="/rd" locale={options.locale ?? 'zh-CN'}>
      <article>Content</article>
    </WorkbenchShell>,
  );

  return {
    user: userEvent.setup(),
    api,
    mcpListKeys,
    mcpCreateKey,
    mcpRevokeKey,
    mcpCatalog,
    mcpListAudit,
  };
}

describe('MCP access dialog in WorkbenchShell', () => {
  it('opens from the sidebar user menu, creates a key with one-time secret display, and revokes via ConfirmDangerDialog', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    const { user, mcpListKeys, mcpCreateKey, mcpRevokeKey } = setup({ roles: ['member', 'admin'] });
    await user.click(el('.sw-nav-user'));

    const mcpButton = screen.getByRole('button', { name: 'MCP 接入' });
    expect(mcpButton.className).toContain('sw-user-menu-link');
    await user.click(mcpButton);

    const dialog = await screen.findByRole('dialog');
    const tabs = Array.from(dialog.querySelectorAll('[role="tab"]'));
    expect(tabs.map(tab => tab.textContent)).toEqual(['我的密钥', '可用工具', '调用审计']);
    for (const tab of tabs) {
      expect((tab.textContent ?? '').length).toBeLessThanOrEqual(5);
    }

    // Unified endpoint and JSON config snippet
    expect(dialog.querySelector('[data-slot="mcp-endpoint"]')?.textContent).toBe(`${window.location.origin}/mcp`);
    expect(dialog.querySelector('[data-slot="mcp-config-snippet"]')?.textContent).toContain(`${window.location.origin}/mcp`);

    // Existing keys including legacy compatibility badge
    await waitFor(() => expect(screen.getByText('Local Cursor')).toBeTruthy());
    expect(screen.getByText('Legacy CLI')).toBeTruthy();
    expect(screen.getByText('存量兼容密钥')).toBeTruthy();

    // Admin scope switching
    await user.click(screen.getByRole('button', { name: '团队' }));
    await waitFor(() => expect(mcpListKeys).toHaveBeenCalledWith({ scope: 'team' }, expect.any(AbortSignal)));

    // Validation on empty name
    await user.click(screen.getByRole('button', { name: '创建密钥' }));
    expect(screen.getByRole('alert').textContent).toContain('请输入密钥名称');
    expect(mcpCreateKey).not.toHaveBeenCalled();

    // Create a new key and verify one-time plaintext display
    await user.type(screen.getByLabelText('密钥名称'), 'Codex CLI');
    await user.click(screen.getByRole('radio', { name: '180 天' }));
    await user.click(screen.getByRole('button', { name: '创建密钥' }));

    await waitFor(() => expect(mcpCreateKey).toHaveBeenCalledWith({ name: 'Codex CLI', ttlDays: 180 }));
    const secretNode = await waitFor(() => dialog.querySelector('[data-slot="mcp-plaintext-token"]')!);
    expect(secretNode.textContent).toBe('swb_mcp_1122334455667788.secretPlaintextTokenForOnceDisplayOnly');

    // Dismissing hides the secret forever
    await user.click(screen.getByRole('button', { name: '我已保存' }));
    expect(dialog.querySelector('[data-slot="mcp-issued-secret"]')).toBeNull();

    // Revoke via ConfirmDangerDialog
    const revokeButtons = screen.getAllByRole('button', { name: '吊销' });
    await user.click(revokeButtons[0]!);
    const dangerDialog = await screen.findByRole('alertdialog');
    expect(dangerDialog.textContent).toContain('吊销 MCP 密钥');
    await user.click(screen.getByRole('button', { name: '确认吊销' }));

    await waitFor(() => expect(mcpRevokeKey).toHaveBeenCalledWith({ keyId: '1122334455667788' }));
    await waitFor(() => expect(screen.getByText('已吊销')).toBeTruthy());

    // Closing and reopening never re-displays plaintext secret
    await user.click(screen.getByRole('button', { name: '关闭' }));
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    await waitFor(() => expect(screen.getByText('Codex CLI')).toBeTruthy());
    expect(document.querySelector('[data-slot="mcp-issued-secret"]')).toBeNull();
  }, 15_000);

  it('lists and filters authorized tools by keyword and displays read/controlled_write badges', async () => {
    const { user, mcpCatalog } = setup();
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    await user.click(screen.getByRole('tab', { name: '可用工具' }));

    await waitFor(() => expect(mcpCatalog).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('rd.projects.list')).toBeTruthy());
    const toolsPanel = document.querySelector('[data-slot="mcp-panel-tools"]')!;
    expect(toolsPanel.querySelector('[data-domain="rd"] h3')?.textContent).toBe('研发工作台');
    expect(toolsPanel.querySelector('[data-domain="hub"] h3')?.textContent).toBe('经营总览');
    expect(screen.getAllByText('只读').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('受控写')).toBeTruthy();

    const searchInput = screen.getByLabelText('搜索可用工具');
    await user.type(searchInput, 'hub.kpi');
    expect(screen.getByText('hub.kpi.read')).toBeTruthy();
    expect(screen.queryByText('rd.projects.list')).toBeNull();

    await user.clear(searchInput);
    await user.type(searchInput, 'non-existent-tool-xyz');
    expect(screen.getByText('未找到匹配的 MCP 工具。')).toBeTruthy();
  });

  it('renders audit logs with workbench-kit Table and handles non-admin 403 gracefully without HTTP jargon', async () => {
    const adminRun = setup({ roles: ['admin'] });
    await adminRun.user.click(el('.sw-nav-user'));
    await adminRun.user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    await adminRun.user.click(screen.getByRole('tab', { name: '调用审计' }));

    await waitFor(() => expect(adminRun.mcpListAudit).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('rd.projects.list')).toBeTruthy());
    const auditPanel = document.querySelector('[data-slot="mcp-panel-audit"]')!;
    expect(auditPanel.querySelector('[data-slot="table"]')).toBeTruthy();
    expect(screen.getByText('成功')).toBeTruthy();
    expect(screen.getByText('已拒绝')).toBeTruthy();
    expect(screen.getByText('42 ms')).toBeTruthy();
    expect(auditPanel.textContent).not.toMatch(/\b(?:401|403|404|500|504)\b/);
  });

  it('suppresses legacy domain MCP settings in the sidebar user menu while preserving other settings and opening the unified dialog', async () => {
    const mcpListKeys = vi.fn(async (): Promise<ShellMcpKeysResponse> => ({
      items: [makeKey()],
      total: 1,
      activeCount: 1,
    }));
    const session: ShellBootstrap = {
      viewerKey: '1',
      roles: ['member'],
      domains: [
        {
          id: 'plm',
          shortName: '研发 PLM',
          group: 'core-process',
          basePath: '/plm',
          menus: [],
          settings: [
            { key: 'mcp', label: 'MCP 接入', path: '/plm/settings/mcp', scope: 'workbench', section: 'tools' },
            { key: 'mcp-access', label: '旧版 MCP 接入', path: '/plm/settings/keys', scope: 'workbench', section: 'tools' },
            { key: 'legacy-mcp-route', label: '研发 MCP', path: '/rd/mcp', scope: 'workbench', section: 'tools' },
            { key: 'blueprint', label: '系统蓝图', path: '/plm/settings/blueprint', scope: 'workbench', section: 'tools', icon: 'map' },
          ],
        },
      ],
      defaultLandingPath: '/plm',
      preferences: { defaultHome: null, favorites: [], theme: 'system' },
      pending: { count: 0, items: [] },
    };
    const api: ShellApi = {
      search: vi.fn(async () => []),
      save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...session.preferences, ...changes })),
      signOut: vi.fn(async () => undefined),
      mcpListKeys,
    };

    render(
      <WorkbenchShell session={session} api={api} location="/plm" locale="zh-CN">
        <article>PLM Content</article>
      </WorkbenchShell>,
    );

    const user = userEvent.setup();
    await user.click(el('.sw-nav-user'));

    const menu = el('[role="dialog"].sw-user-menu');
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(2);
    expect(menu.querySelector('.lucide-chevron-right')).toBeNull();

    const menuItems = Array.from(menu.querySelectorAll('[data-slot="settings-list-item"]'));
    expect(menuItems.map(node => node.textContent)).toEqual(['偏好设置', 'MCP 接入', '系统蓝图']);

    const mcpMatches = screen.getAllByText('MCP 接入');
    expect(mcpMatches).toHaveLength(1);
    expect(menu.querySelector('a[href="/plm/settings/mcp"]')).toBeNull();
    expect(menu.querySelector('a[href="/plm/settings/keys"]')).toBeNull();
    expect(menu.querySelector('a[href="/rd/mcp"]')).toBeNull();

    const blueprintLink = menu.querySelector('a[href="/plm/settings/blueprint"]');
    expect(blueprintLink?.textContent).toBe('系统蓝图');

    await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('[data-slot="mcp-endpoint"]')?.textContent).toBe(`${window.location.origin}/mcp`);
    await waitFor(() => expect(mcpListKeys).toHaveBeenCalled());
  });

  it('shows friendly empty notice when audit endpoint denies non-admin access', async () => {
    const { user, mcpListAudit } = setup({ roles: ['member'], audit: 'forbidden' });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    await user.click(screen.getByRole('tab', { name: '调用审计' }));

    await waitFor(() => expect(mcpListAudit).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByText('仅管理员可查看团队调用审计记录。')).toBeTruthy());
    expect(document.querySelector('[data-slot="mcp-panel-audit"]')?.textContent).not.toContain('403');
  });

  describe('fallbackFetch auth headers', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      localStorage.clear();
    });

    function createFallbackFetchMock() {
      let keys: ShellMcpKey[] = [makeKey()];
      return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
        const url = String(input);
        let data: unknown;
        if (url.includes(':mcpListKeys')) {
          data = {
            items: keys,
            total: keys.length,
            activeCount: keys.filter(item => item.status === 'active').length,
          } satisfies ShellMcpKeysResponse;
        } else if (url.includes(':mcpCreateKey')) {
          const created = makeKey({
            id: 99,
            keyId: '9988776655443322',
            keyPrefix: 'swb_mcp_9988••••',
            name: 'Fallback Key',
            lastUsedAt: null,
          });
          keys = [created, ...keys];
          data = { token: 'swb_mcp_9988776655443322.secretToken', key: created } satisfies ShellMcpCreateKeyResponse;
        } else if (url.includes(':mcpRevokeKey')) {
          keys = keys.map(item => (item.keyId === '9988776655443322'
            ? { ...item, status: 'revoked' as const, revokedAt: '2026-12-19T12:00:00.000Z' }
            : item));
          data = { key: keys[0]!, alreadyRevoked: false };
        } else if (url.includes(':mcpCatalog')) {
          data = {
            domains: ['rd'],
            tools: [{ domainId: 'rd', name: 'rd.projects.list', title: '查询研发项目', description: '读取列表', tier: 'read' }],
          } satisfies ShellMcpCatalogResponse;
        } else if (url.includes(':mcpListAudit')) {
          data = { items: [], total: 0 } satisfies ShellMcpAuditResponse;
        } else {
          throw new Error(`Unexpected fetch URL: ${url}`);
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ data }),
        } as Response;
      });
    }

    function renderFallbackShell() {
      const session = makeSession(['admin']);
      const api: ShellApi = {
        search: vi.fn(async () => []),
        save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...session.preferences, ...changes })),
        signOut: vi.fn(async () => undefined),
      };
      render(
        <WorkbenchShell session={session} api={api} location="/rd" locale="zh-CN">
          <article>Content</article>
        </WorkbenchShell>,
      );
      return userEvent.setup();
    }

    it('attaches Authorization and X-Role from localStorage on all fallbackFetch MCP actions', async () => {
      localStorage.setItem('NOCOBASE_TOKEN', 'spa-jwt-token-123');
      localStorage.setItem('NOCOBASE_ROLE', 'admin');
      const fetchMock = createFallbackFetchMock();
      vi.stubGlobal('fetch', fetchMock);

      const user = renderFallbackShell();
      await user.click(el('.sw-nav-user'));
      await user.click(screen.getByRole('button', { name: 'MCP 接入' }));

      // 1. mcpListKeys (GET)
      await waitFor(() => expect(screen.getByText('Local Cursor')).toBeTruthy());

      // 2. mcpCreateKey (POST)
      await user.type(screen.getByLabelText('密钥名称'), 'Fallback Key');
      await user.click(screen.getByRole('button', { name: '创建密钥' }));
      await waitFor(() => expect(document.querySelector('[data-slot="mcp-plaintext-token"]')?.textContent).toBe('swb_mcp_9988776655443322.secretToken'));

      // 3. mcpRevokeKey (POST)
      const revokeButtons = screen.getAllByRole('button', { name: '吊销' });
      await user.click(revokeButtons[0]!);
      await screen.findByRole('alertdialog');
      await user.click(screen.getByRole('button', { name: '确认吊销' }));
      await waitFor(() => expect(screen.getByText('已吊销')).toBeTruthy());

      // 4. mcpCatalog (GET)
      await user.click(screen.getByRole('tab', { name: '可用工具' }));
      await waitFor(() => expect(screen.getByText('rd.projects.list')).toBeTruthy());

      // 5. mcpListAudit (GET)
      await user.click(screen.getByRole('tab', { name: '调用审计' }));
      await waitFor(() => expect(screen.getByText('暂无调用审计记录。')).toBeTruthy());

      const actions = ['mcpListKeys', 'mcpCreateKey', 'mcpRevokeKey', 'mcpCatalog', 'mcpListAudit'] as const;
      for (const action of actions) {
        const call = fetchMock.mock.calls.find(([url]) => String(url).includes(`:workbenchShell:${action}`) || String(url).includes(`workbenchShell:${action}`));
        expect(call, `expected fetch call for ${action}`).toBeTruthy();
        const [, init] = call!;
        expect(init?.credentials).toBe('same-origin');
        const headers = init?.headers as Record<string, string> | undefined;
        expect(headers?.Authorization).toBe('Bearer spa-jwt-token-123');
        expect(headers?.['X-Role']).toBe('admin');
        if (action === 'mcpCreateKey' || action === 'mcpRevokeKey') {
          expect(headers?.['Content-Type']).toBe('application/json');
        }
      }
    }, 15_000);

    it('omits Authorization and X-Role headers when localStorage has no token or role', async () => {
      localStorage.removeItem('NOCOBASE_TOKEN');
      localStorage.removeItem('NOCOBASE_ROLE');
      const fetchMock = createFallbackFetchMock();
      vi.stubGlobal('fetch', fetchMock);

      const user = renderFallbackShell();
      await user.click(el('.sw-nav-user'));
      await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
      await waitFor(() => expect(screen.getByText('Local Cursor')).toBeTruthy());

      await user.type(screen.getByLabelText('密钥名称'), 'No Token Key');
      await user.click(screen.getByRole('button', { name: '创建密钥' }));
      await waitFor(() => expect(document.querySelector('[data-slot="mcp-plaintext-token"]')?.textContent).toBe('swb_mcp_9988776655443322.secretToken'));

      const listCall = fetchMock.mock.calls.find(([url]) => String(url).includes('workbenchShell:mcpListKeys'));
      expect(listCall).toBeTruthy();
      expect(listCall![1]?.credentials).toBe('same-origin');
      const listHeaders = listCall![1]?.headers as Record<string, string> | undefined;
      expect(listHeaders?.Authorization).toBeUndefined();
      expect(listHeaders?.['X-Role']).toBeUndefined();

      const createCall = fetchMock.mock.calls.find(([url]) => String(url).includes('workbenchShell:mcpCreateKey'));
      expect(createCall).toBeTruthy();
      expect(createCall![1]?.credentials).toBe('same-origin');
      const createHeaders = createCall![1]?.headers as Record<string, string> | undefined;
      expect(createHeaders?.['Content-Type']).toBe('application/json');
      expect(createHeaders?.Authorization).toBeUndefined();
      expect(createHeaders?.['X-Role']).toBeUndefined();
    });
  });
});
