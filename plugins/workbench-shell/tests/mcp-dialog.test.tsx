// @vitest-environment jsdom
import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { el } from './dom';
import * as dialogs from '../src/client/dialog-loader';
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
  it('keeps the shell usable after a failed chunk request and retries on demand', async () => {
    const load = vi.spyOn(dialogs, 'loadPluginChunk').mockRejectedValueOnce(new Error('offline'));
    const { user, mcpListKeys } = setup();
    await user.click(el('.sw-nav-user'));
    expect(load).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    await screen.findByRole('dialog', { name: '加载失败' });
    expect(mcpListKeys).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '重试' }));
    await screen.findByRole('dialog', { name: 'MCP 接入' });
    expect(load.mock.calls).toEqual([['mcp'], ['mcp']]);
    expect(mcpListKeys).toHaveBeenCalledOnce();
  });

  it('opens from the sidebar user menu, creates a key with one-time secret display, and revokes via ConfirmDangerDialog', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

    const { user, mcpListKeys, mcpCreateKey, mcpRevokeKey } = setup({ roles: ['member', 'admin'] });
    await user.click(el('.sw-nav-user'));

    const mcpButton = screen.getByRole('button', { name: 'MCP 接入' });
    expect(mcpButton.className).toContain('sw-user-menu-link');
    await user.click(mcpButton);

    const dialog = await screen.findByRole('dialog', { name: 'MCP 接入' });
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

  it('labels migrated keys without expiry and revokes by key ID', async () => {
    const key = makeKey({ source: 'migrated', expiresAt: null, keyPrefix: 'example1', name: 'Imported' });
    const { user, mcpRevokeKey } = setup({ keys: [key] });
    await user.click(el('.sw-nav-user'));
    await user.click(screen.getByRole('button', { name: 'MCP 接入' }));
    expect(await screen.findByText('迁移密钥')).toBeTruthy();
    expect(screen.getByText('长期有效')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '吊销' }));
    await user.click(screen.getByRole('button', { name: '确认吊销' }));
    expect(await screen.findByText('已吊销')).toBeTruthy();
    expect(mcpRevokeKey).toHaveBeenCalledWith({ keyId: key.keyId });
  });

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

  describe('request sequencing and scope isolation', () => {
    function deferred<T>() {
      let resolve!: (value: T) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    function renderWithCustomApi(overrides: Partial<ShellApi>, roles: string[] = ['admin']) {
      const session = makeSession(roles);
      const api: ShellApi = {
        search: vi.fn(async () => []),
        save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...session.preferences, ...changes })),
        signOut: vi.fn(async () => undefined),
        ...overrides,
      };
      render(
        <WorkbenchShell session={session} api={api} location="/rd" locale="zh-CN">
          <article>Content</article>
        </WorkbenchShell>,
      );
      return userEvent.setup();
    }

    it('clears previous scope rows immediately on switch and ignores out-of-order stale scope responses and errors', async () => {
      const calls: Array<{
        scope: 'personal' | 'team';
        signal: AbortSignal | undefined;
        defer: ReturnType<typeof deferred<ShellMcpKeysResponse>>;
      }> = [];
      const mcpListKeys = vi.fn((params?: { scope?: 'personal' | 'team' }, signal?: AbortSignal) => {
        const defer = deferred<ShellMcpKeysResponse>();
        calls.push({ scope: params?.scope ?? 'personal', signal, defer });
        return defer.promise;
      });

      const user = renderWithCustomApi({ mcpListKeys });
      await user.click(el('.sw-nav-user'));
      await user.click(screen.getByRole('button', { name: 'MCP 接入' }));

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]!.scope).toBe('personal');
      expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);

      // Resolve initial personal list
      calls[0]!.defer.resolve({
        items: [makeKey({ id: 1, keyId: 'k-personal-1', name: 'Personal Alpha', keyPrefix: 'swb_mcp_p101••••' })],
        total: 1,
        activeCount: 1,
      });
      await waitFor(() => expect(screen.getByText('Personal Alpha')).toBeTruthy());
      expect(screen.getByText('1 / 10')).toBeTruthy();

      // Switch to team: old personal table and badge must clear immediately into loading state
      await user.click(screen.getByRole('button', { name: '团队' }));
      await waitFor(() => expect(calls).toHaveLength(2));
      expect(calls[1]!.scope).toBe('team');
      expect(screen.queryByText('Personal Alpha')).toBeNull();
      expect(screen.queryByText('1 / 10')).toBeNull();
      expect(screen.getByText('正在加载密钥列表…')).toBeTruthy();

      // Switch back to personal while team request is still pending: team signal must abort
      await user.click(screen.getByRole('button', { name: '个人' }));
      await waitFor(() => expect(calls).toHaveLength(3));
      expect(calls[1]!.signal?.aborted).toBe(true);
      expect(calls[2]!.scope).toBe('personal');
      expect(screen.getByText('正在加载密钥列表…')).toBeTruthy();

      // Latest personal request resolves first
      calls[2]!.defer.resolve({
        items: [
          makeKey({ id: 2, keyId: 'k-personal-2', name: 'Personal Latest A', keyPrefix: 'swb_mcp_p201••••' }),
          makeKey({ id: 3, keyId: 'k-personal-3', name: 'Personal Latest B', keyPrefix: 'swb_mcp_p202••••' }),
        ],
        total: 2,
        activeCount: 2,
      });
      await waitFor(() => expect(screen.getByText('Personal Latest A')).toBeTruthy());
      expect(screen.getByText('Personal Latest B')).toBeTruthy();
      expect(screen.getByText('2 / 10')).toBeTruthy();
      expect(screen.getByRole('button', { name: '个人' }).getAttribute('aria-pressed')).toBe('true');

      // Stale team request resolves late (ignoring AbortSignal): must be silently discarded
      calls[1]!.defer.resolve({
        items: [makeKey({ id: 9, keyId: 'k-team-stale', name: 'Team Stale Key', keyPrefix: 'swb_mcp_t909••••' })],
        total: 1,
        activeCount: 7,
      });
      await Promise.resolve();
      expect(screen.queryByText('Team Stale Key')).toBeNull();
      expect(screen.queryByText('7 / 10')).toBeNull();
      expect(screen.getByText('Personal Latest A')).toBeTruthy();
      expect(screen.getByText('2 / 10')).toBeTruthy();

      // Switch to team, then back to personal, and let stale team reject late: must not show error
      await user.click(screen.getByRole('button', { name: '团队' }));
      await waitFor(() => expect(calls).toHaveLength(4));
      expect(screen.queryByText('Personal Latest A')).toBeNull();
      await user.click(screen.getByRole('button', { name: '个人' }));
      await waitFor(() => expect(calls).toHaveLength(5));
      expect(calls[3]!.signal?.aborted).toBe(true);

      calls[4]!.defer.resolve({
        items: [makeKey({ id: 4, keyId: 'k-personal-4', name: 'Personal Final', keyPrefix: 'swb_mcp_p401••••' })],
        total: 1,
        activeCount: 1,
      });
      await waitFor(() => expect(screen.getByText('Personal Final')).toBeTruthy());

      calls[3]!.defer.reject(new Error('late team failure'));
      await Promise.resolve();
      expect(screen.queryByText('密钥列表加载失败，请重试。')).toBeNull();
      expect(screen.getByText('Personal Final')).toBeTruthy();
      expect(screen.getByText('1 / 10')).toBeTruthy();
    });

    it('aborts and ignores stale manual refresh and post-write refresh responses', async () => {
      const listCalls: Array<{
        scope: 'personal' | 'team';
        signal: AbortSignal | undefined;
        defer: ReturnType<typeof deferred<ShellMcpKeysResponse>>;
      }> = [];
      const mcpListKeys = vi.fn((params?: { scope?: 'personal' | 'team' }, signal?: AbortSignal) => {
        const defer = deferred<ShellMcpKeysResponse>();
        listCalls.push({ scope: params?.scope ?? 'personal', signal, defer });
        return defer.promise;
      });
      const mcpCreateKey = vi.fn(async (data: { name: string; ttlDays: 30 | 90 | 180 | 365 }): Promise<ShellMcpCreateKeyResponse> => {
        const created = makeKey({
          id: 20,
          keyId: 'k-created-20',
          keyPrefix: 'swb_mcp_c020••••',
          name: data.name,
        });
        return { token: 'swb_mcp_c020.syntheticOnceToken', key: created };
      });

      const user = renderWithCustomApi({ mcpListKeys, mcpCreateKey });
      await user.click(el('.sw-nav-user'));
      await user.click(screen.getByRole('button', { name: 'MCP 接入' }));

      await waitFor(() => expect(listCalls).toHaveLength(1));
      listCalls[0]!.defer.resolve({
        items: [makeKey({ id: 1, keyId: 'k-initial', name: 'Initial Key', keyPrefix: 'swb_mcp_i001••••' })],
        total: 1,
        activeCount: 1,
      });
      await waitFor(() => expect(screen.getByText('Initial Key')).toBeTruthy());

      // Trigger manual refresh (request #2)
      await user.click(screen.getByRole('button', { name: '刷新' }));
      await waitFor(() => expect(listCalls).toHaveLength(2));
      expect(listCalls[1]!.signal).toBeInstanceOf(AbortSignal);

      // While manual refresh is pending, create a key -> triggers post-write refresh (request #3)
      await user.type(screen.getByLabelText('密钥名称'), 'Created Key');
      await user.click(screen.getByRole('button', { name: '创建密钥' }));
      await waitFor(() => expect(listCalls).toHaveLength(3));
      expect(listCalls[1]!.signal?.aborted).toBe(true);
      expect(listCalls[2]!.signal).toBeInstanceOf(AbortSignal);
      expect(listCalls[2]!.signal?.aborted).toBe(false);

      // Post-write refresh resolves first
      listCalls[2]!.defer.resolve({
        items: [
          makeKey({ id: 20, keyId: 'k-created-20', name: 'Created Key', keyPrefix: 'swb_mcp_c020••••' }),
          makeKey({ id: 1, keyId: 'k-initial', name: 'Initial Key', keyPrefix: 'swb_mcp_i001••••' }),
        ],
        total: 2,
        activeCount: 2,
      });
      await waitFor(() => expect(screen.getByText('2 / 10')).toBeTruthy());
      const keysTable = el('[data-slot="mcp-panel-keys"] [data-slot="table"]');
      expect(within(keysTable).getByText('Created Key')).toBeTruthy();

      // Stale manual refresh resolves late: must not overwrite post-write result
      listCalls[1]!.defer.resolve({
        items: [makeKey({ id: 99, keyId: 'k-stale-refresh', name: 'Stale Refresh Key', keyPrefix: 'swb_mcp_s099••••' })],
        total: 1,
        activeCount: 9,
      });
      await Promise.resolve();
      expect(screen.queryByText('Stale Refresh Key')).toBeNull();
      expect(screen.queryByText('9 / 10')).toBeNull();
      expect(within(el('[data-slot="mcp-panel-keys"] [data-slot="table"]')).getByText('Created Key')).toBeTruthy();
      expect(screen.getByText('2 / 10')).toBeTruthy();

      // Create another key, then switch scope to team before post-write refresh finishes
      await user.type(screen.getByLabelText('密钥名称'), 'Second Key');
      await user.click(screen.getByRole('button', { name: '创建密钥' }));
      await waitFor(() => expect(listCalls).toHaveLength(4));
      await user.click(screen.getByRole('button', { name: '团队' }));
      await waitFor(() => expect(listCalls).toHaveLength(5));
      expect(listCalls[3]!.signal?.aborted).toBe(true);
      expect(listCalls[4]!.scope).toBe('team');

      listCalls[4]!.defer.resolve({
        items: [makeKey({ id: 30, keyId: 'k-team-30', name: 'Team Fresh Key', keyPrefix: 'swb_mcp_t030••••' })],
        total: 1,
        activeCount: 3,
      });
      await waitFor(() => expect(screen.getByText('Team Fresh Key')).toBeTruthy());
      expect(screen.getByText('3 / 10')).toBeTruthy();

      // Stale post-write personal refresh resolves late: must not overwrite team view
      listCalls[3]!.defer.resolve({
        items: [makeKey({ id: 31, keyId: 'k-stale-postwrite', name: 'Stale Postwrite Key', keyPrefix: 'swb_mcp_p031••••' })],
        total: 1,
        activeCount: 8,
      });
      await Promise.resolve();
      expect(screen.queryByText('Stale Postwrite Key')).toBeNull();
      expect(screen.queryByText('8 / 10')).toBeNull();
      expect(screen.getByText('Team Fresh Key')).toBeTruthy();
      expect(screen.getByText('3 / 10')).toBeTruthy();
    });
  });
});
