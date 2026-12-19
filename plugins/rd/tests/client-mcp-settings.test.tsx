// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildGenericMcpJson,
  buildWorkPartnerYaml,
  MCP_PLACEHOLDER_TOKEN,
  resolveMcpEndpointUrl,
  setMcpApiClient,
  type McpAdminAuditRow,
  type McpAdminKeyRow,
  type McpAuditRow,
  type McpKeyRow,
} from '../src/client/mcp/mcpApi';
import { McpSettingsView } from '../src/client/mcp/McpSettingsView';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';

const SRC_CLIENT = resolve(__dirname, '../src/client');

function makeKeyRow(overrides: Partial<McpKeyRow> = {}): McpKeyRow {
  return {
    id: 1,
    keyId: 'a1b2c3d4e5f60708',
    keyPrefix: 'swb_mcp_a1b2••••',
    name: '桌面工作伙伴（办公本）',
    expiresAt: '2027-03-16T00:00:00.000Z',
    revokedAt: null,
    revokeReason: '',
    lastUsedAt: '2026-12-16T08:00:00.000Z',
    callCount: 42,
    createdAt: '2026-12-01T09:00:00.000Z',
    status: 'active',
    ...overrides,
  };
}

function makeMockApiClient(options: {
  canManageTeam?: boolean;
  canViewFinancials?: boolean;
  canWrite?: boolean;
  endpointPath?: string;
  keys?: McpKeyRow[];
  audits?: McpAuditRow[];
  adminKeys?: McpAdminKeyRow[];
  adminAudits?: McpAdminAuditRow[];
} = {}) {
  const keysState = [...(options.keys ?? [makeKeyRow()])];
  const adminKeysState = [...(options.adminKeys ?? [])];
  const audits = options.audits ?? [];
  const adminAudits = options.adminAudits ?? [];

  const request = vi.fn(async (cfg: { url: string; method?: string; params?: any; data?: any }) => {
    switch (cfg.url) {
      case 'rdWorkbench:mcpKeysList':
        return {
          data: {
            data: {
              endpointPath: options.endpointPath ?? '/mcp',
              canManageTeam: options.canManageTeam ?? false,
              canManageMcpKeys: options.canManageTeam ?? false,
              canViewFinancials: options.canViewFinancials ?? false,
              canWrite: options.canWrite ?? true,
              items: [...keysState],
              total: keysState.length,
              activeCount: keysState.filter((k) => k.status === 'active').length,
            },
          },
        };
      case 'rdWorkbench:mcpKeyCreate': {
        const created = makeKeyRow({
          id: 99,
          keyId: 'f0e1d2c3b4a59687',
          keyPrefix: 'swb_mcp_f0e1••••',
          name: cfg.data.name,
          callCount: 0,
          lastUsedAt: null,
          status: 'active',
        });
        keysState.unshift(created);
        return {
          data: {
            data: {
              token: 'mock_swb_mcp_f0e1d2c3b4a59687.demoSecretToken',
              key: created,
            },
          },
        };
      }
      case 'rdWorkbench:mcpKeyRevoke': {
        const found = keysState.find((k) => k.keyId === cfg.data.keyId) ?? makeKeyRow({ keyId: cfg.data.keyId });
        found.status = 'revoked';
        found.revokedAt = '2026-12-16T09:00:00.000Z';
        found.revokeReason = cfg.data.reason ?? '';
        return { data: { data: { key: { ...found } } } };
      }
      case 'rdWorkbench:mcpAuditList':
        return {
          data: {
            data: {
              items: audits,
              total: audits.length,
            },
          },
        };
      case 'rdWorkbench:mcpAdminKeysList':
        return {
          data: {
            data: {
              items: [...adminKeysState],
              total: adminKeysState.length,
            },
          },
        };
      case 'rdWorkbench:mcpAdminKeyRevoke': {
        const found =
          adminKeysState.find((k) => k.keyId === cfg.data.keyId) ??
          ({ ...makeKeyRow({ keyId: cfg.data.keyId }), userId: 20 } as McpAdminKeyRow);
        found.status = 'revoked';
        found.revokedAt = '2026-12-16T09:10:00.000Z';
        found.revokeReason = cfg.data.reason ?? '';
        return { data: { data: { key: { ...found } } } };
      }
      case 'rdWorkbench:mcpAdminAuditList':
        return {
          data: {
            data: {
              items: adminAudits,
              total: adminAudits.length,
            },
          },
        };
      case 'rdWorkbench:accessProfileMe':
        return {
          data: {
            data: {
              userId: '101',
              roles: options.canManageTeam ? ['rd_builder', 'admin'] : ['rd_member'],
              capabilities: {
                canWriteWorkbench: options.canWrite ?? true,
                canManageAccess: Boolean(options.canManageTeam),
                canViewBusinessFinancials: Boolean(options.canViewFinancials),
                canViewBlueprint: true,
                canFreezeBaseline: false,
              },
            },
          },
        };
      case 'auth:check':
        return { data: { data: { id: 101, roles: ['rd_member'] } } };
      default:
        return { data: { data: { items: [], total: 0, summary: { openP0P1: 0 } } } };
    }
  });

  return { request };
}

beforeEach(() => {
  setMcpApiClient(null);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: vi.fn(async () => undefined),
    },
  });
});

afterEach(() => {
  cleanup();
  setMcpApiClient(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MCP Self-Service Settings View (#85 Track 2)', () => {
  it('enforces standard outer padding, solid 1px borders (zero dashed borders), zero hex colors, and single WorkbenchPageHeader', () => {
    const css = readFileSync(resolve(SRC_CLIENT, 'mcp/mcp-settings.css'), 'utf8');
    const tsx = readFileSync(resolve(SRC_CLIENT, 'mcp/McpSettingsView.tsx'), 'utf8');

    expect(css).toMatch(/\.rd-mcp-page\s*\{[\s\S]*?padding:\s*20px 24px 28px/);
    expect(css).not.toMatch(/dashed/i);
    expect(css).not.toMatch(/--cs-/);
    expect(css).not.toMatch(/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i);
    expect(tsx).not.toMatch(/<table(?:\s|>|\/)/);
    expect(tsx).not.toMatch(/<select(?:\s|>|\/)/);
    expect((tsx.match(/<WorkbenchPageHeader\b/g) ?? []).length).toBe(1);
  });

  it('computes dynamic endpoint URL from window.location.origin and emits verified WorkPartner YAML indentation & Step 2 file-paste copy', async () => {
    const client = makeMockApiClient({ canManageTeam: false, canViewFinancials: false });
    const toastSpy = vi.fn();

    render(
      <div className="sw-rd-root">
        <McpSettingsView apiClient={client as any} onToast={toastSpy} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: 'MCP 接入' })).toBeTruthy();
    });

    expect(screen.queryByTestId('mcp-open-create-key-btn')).toBeNull();
    expect(screen.queryByTestId('mcp-inline-create-btn')).toBeNull();
    // Dynamic endpoint URL uses live window.location.origin + /mcp
    const expectedUrl = `${window.location.origin}/mcp`;
    expect(resolveMcpEndpointUrl('/mcp')).toBe(expectedUrl);
    expect(screen.getByTestId('mcp-endpoint-url').textContent).toBe(expectedUrl);

    // 1-click Copy URL button shows instant feedback
    const copyEndpointBtn = screen.getByTestId('mcp-copy-endpoint-btn');
    fireEvent.click(copyEndpointBtn);
    await waitFor(() => {
      expect(copyEndpointBtn.textContent).toContain('已复制');
    });
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expectedUrl);

    // Default snippet tab is 工作伙伴（YAML） with exact config: nested indentation
    expect(screen.getByTestId('mcp-snippet-tab-partner').getAttribute('aria-selected')).toBe('true');
    const yamlText = screen.getByTestId('mcp-snippet-code').textContent ?? '';
    const expectedYaml = [
      '- id: mcp-rd-workbench',
      "  name: '@deepseek-ai/dsh-mcp-client'",
      '  config:',
      '    serverName: rd-workbench',
      '    transport: streamable-http',
      `    url: ${expectedUrl}`,
      '    headers:',
      `      Authorization: Bearer ${MCP_PLACEHOLDER_TOKEN}`,
    ].join('\n');
    expect(yamlText).toBe(expectedYaml);
    expect(buildWorkPartnerYaml(expectedUrl)).toBe(expectedYaml);

    // Fix #2 Step 2 copy instructs pasting YAML into config file and saving (zero non-existent GUI form)
    const step2Text = screen.getByTestId('mcp-onboarding-step-2').textContent ?? '';
    expect(step2Text).toContain('配置文件');
    expect(step2Text).toContain('粘贴');
    expect(step2Text).toContain('保存');
    expect(step2Text).not.toContain('添加远程 MCP');

    // Switching to JSON tab produces valid mcpServers JSON + CLI command
    fireEvent.click(screen.getByTestId('mcp-snippet-tab-json'));
    const jsonText = screen.getByTestId('mcp-snippet-code').textContent ?? '';
    expect(jsonText).toBe(buildGenericMcpJson(expectedUrl));
    expect(JSON.parse(jsonText)).toEqual({
      mcpServers: {
        'rd-workbench': {
          type: 'http',
          url: expectedUrl,
          headers: { Authorization: `Bearer ${MCP_PLACEHOLDER_TOKEN}` },
        },
      },
    });
    expect(screen.getByTestId('mcp-cli-command').textContent).toContain(expectedUrl);
  });

  it('supports creating a personal key, one-time plaintext reveal with snippet auto-fill toggle, and revoking with confirmation', async () => {
    const client = makeMockApiClient({ canManageTeam: true, canViewFinancials: false });
    const toastSpy = vi.fn();

    render(
      <div className="sw-rd-root">
        <McpSettingsView apiClient={client as any} onToast={toastSpy} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mcp-key-row-a1b2c3d4e5f60708')).toBeTruthy();
    });

    // Open Create Personal Key modal
    fireEvent.click(screen.getByTestId('mcp-open-create-key-btn'));
    const createDialog = screen.getByTestId('mcp-create-key-dialog');
    expect(createDialog).toBeTruthy();

    fireEvent.change(screen.getByTestId('mcp-create-name-input'), {
      target: { value: 'Cursor 办公本' },
    });
    fireEvent.click(screen.getByTestId('mcp-ttl-180'));
    fireEvent.click(screen.getByTestId('mcp-create-submit-btn'));

    // Verify API payload & one-time plaintext reveal banner
    await waitFor(() => {
      expect(screen.getByTestId('mcp-secret-reveal-banner')).toBeTruthy();
    });
    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'rdWorkbench:mcpKeyCreate',
        method: 'post',
        data: { name: 'Cursor 办公本', ttlDays: 180 },
      }),
    );

    const revealBanner = screen.getByTestId('mcp-secret-reveal-banner');
    expect(revealBanner.textContent).toContain('明文仅本次展示，关闭后后台仅存不可逆哈希，无法再次查看');
    expect(screen.getByTestId('mcp-plaintext-token').textContent).toBe(
      'mock_swb_mcp_f0e1d2c3b4a59687.demoSecretToken',
    );

    // YAML snippet auto-fills the just-created plaintext token and can toggle to placeholder
    expect(screen.getByTestId('mcp-snippet-code').textContent).toContain(
      'Authorization: Bearer mock_swb_mcp_f0e1d2c3b4a59687.demoSecretToken',
    );
    fireEvent.click(screen.getByTestId('mcp-fill-placeholder-btn'));
    expect(screen.getByTestId('mcp-snippet-code').textContent).toContain(
      `Authorization: Bearer ${MCP_PLACEHOLDER_TOKEN}`,
    );

    // Revoke newly created key with explicit confirmation modal
    fireEvent.click(screen.getByTestId('mcp-revoke-btn-f0e1d2c3b4a59687'));
    const revokeDialog = screen.getByTestId('mcp-revoke-key-dialog');
    expect(revokeDialog.textContent).toContain('Cursor 办公本');

    fireEvent.click(screen.getByTestId('mcp-revoke-confirm-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('mcp-revoke-key-dialog')).toBeNull();
    });
    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'rdWorkbench:mcpKeyRevoke',
        method: 'post',
        data: { keyId: 'f0e1d2c3b4a59687' },
      }),
    );
    // Revoked key clears plaintext banner & displays 已吊销 pill
    expect(screen.queryByTestId('mcp-secret-reveal-banner')).toBeNull();
    expect(screen.getByTestId('mcp-key-row-f0e1d2c3b4a59687').textContent).toContain('已吊销');
  });

  it('hides 团队密钥治理 tab for regular members, isolates financial domain in scope tab, and loads personal audit', async () => {
    const client = makeMockApiClient({
      canManageTeam: false,
      canViewFinancials: false,
      canWrite: true,
      audits: [
        {
          id: 11,
          keyId: 'a1b2c3d4e5f60708',
          keyPrefix: 'swb_mcp_a1b2••••',
          toolName: 'ipd_task_update',
          actionKind: 'write',
          targetEntity: 'ipd_task',
          targetId: 'TASK-001',
          status: 'ok',
          durationMs: 95,
          createdAt: '2026-12-16T08:15:00.000Z',
        },
        {
          id: 12,
          keyId: 'a1b2c3d4e5f60708',
          keyPrefix: 'swb_mcp_a1b2••••',
          toolName: 'biz_case_get',
          actionKind: 'read',
          targetEntity: 'business_case',
          targetId: 'BC-009',
          status: 'denied',
          deniedReason: '缺少财务视图角色',
          durationMs: 14,
          createdAt: '2026-12-16T08:10:00.000Z',
        },
      ],
    });

    render(
      <div className="sw-rd-root">
        <McpSettingsView apiClient={client as any} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mcp-workspace-tabs')).toBeTruthy();
    });

    // Regular member sees 3 text-only segmented tabs, NOT 团队密钥治理
    const tabs = within(screen.getByTestId('mcp-workspace-tabs')).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['密钥与接入配置', '权限范围与红线', '个人调用审计']);
    expect(screen.queryByTestId('mcp-tab-governance')).toBeNull();

    // Scope & redlines tab hides financial tools for non-financial members
    fireEvent.click(screen.getByTestId('mcp-tab-scope'));
    const scopePanel = screen.getByTestId('mcp-scope-panel');
    expect(scopePanel.textContent).toContain('local_edited_fields');
    expect(screen.getByTestId('mcp-scope-card-financials').textContent).toContain('当前账号无权 · 已隐藏');
    expect(screen.getByTestId('mcp-redlines-card').textContent).toContain('严禁物理删库与硬删除');
    expect(screen.getByTestId('mcp-redlines-card').textContent).toContain('严禁修改权限与白名单');

    // Personal audit tab queries mcpAuditList
    fireEvent.click(screen.getByTestId('mcp-tab-audit'));
    await waitFor(() => {
      expect(screen.getByTestId('mcp-audit-panel').textContent).toContain('ipd_task_update');
    });
    expect(screen.getByTestId('mcp-audit-panel').textContent).toContain('越权拦截');
    expect(screen.getByTestId('mcp-audit-panel').textContent).toContain('缺少财务视图角色');

    // Admin endpoints are NEVER called for regular members
    const calledUrls = client.request.mock.calls.map(([c]) => c.url);
    expect(calledUrls).not.toContain('rdWorkbench:mcpAdminKeysList');
    expect(calledUrls).not.toContain('rdWorkbench:mcpAdminAuditList');
  });

  it('shows 团队密钥治理 tab for admins and supports force-revoking a member key with reason', async () => {
    const client = makeMockApiClient({
      canManageTeam: true,
      canViewFinancials: true,
      canWrite: true,
      adminKeys: [
        {
          ...makeKeyRow({
            id: 21,
            keyId: '1122334455667788',
            keyPrefix: 'swb_mcp_1122••••',
            name: '研发成员办公机',
            status: 'active',
            callCount: 120,
          }),
          userId: 502,
          userDisplayName: '成员 A',
          userRoles: ['rd_member'],
        },
      ],
      adminAudits: [
        {
          id: 301,
          keyId: '1122334455667788',
          keyPrefix: 'swb_mcp_1122••••',
          userId: 502,
          userDisplayName: '成员 A',
          toolName: 'biz_case_get',
          actionKind: 'read',
          targetEntity: 'business_case',
          targetId: 'BC-100',
          status: 'denied',
          deniedReason: '非财务角色拦截',
          createdAt: '2026-12-16T08:05:00.000Z',
        },
      ],
    });

    render(
      <div className="sw-rd-root">
        <McpSettingsView apiClient={client as any} />
      </div>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mcp-tab-governance')).toBeTruthy();
    });

    const tabs = within(screen.getByTestId('mcp-workspace-tabs')).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual([
      '密钥与接入配置',
      '权限范围与红线',
      '个人调用审计',
      '团队密钥治理',
    ]);

    fireEvent.click(screen.getByTestId('mcp-tab-governance'));
    await waitFor(() => {
      expect(screen.getByTestId('mcp-team-key-row-1122334455667788')).toBeTruthy();
    });
    expect(screen.getByTestId('mcp-team-key-row-1122334455667788').textContent).toContain('rd_member');
    expect(screen.getByTestId('mcp-team-audit-card').textContent).toContain('非财务角色拦截');

    // Single-line standard faceted status filter in team governance header
    const teamFilters = screen.getByTestId('mcp-team-filters');
    expect(teamFilters.className).toContain('rd-mcp-filters--inline');
    fireEvent.click(within(teamFilters).getByRole('button', { name: '密钥状态' }));
    fireEvent.click(await screen.findByRole('option', { name: /已吊销/ }));
    expect(screen.queryByTestId('mcp-team-key-row-1122334455667788')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '清空已选' }));
    expect(screen.getByTestId('mcp-team-key-row-1122334455667788')).toBeTruthy();

    // Force-revoke with reason
    fireEvent.click(screen.getByTestId('mcp-force-revoke-btn-1122334455667788'));
    fireEvent.change(screen.getByTestId('mcp-revoke-reason-input'), {
      target: { value: '成员调岗清理' },
    });
    fireEvent.click(screen.getByTestId('mcp-revoke-confirm-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('mcp-revoke-key-dialog')).toBeNull();
    });
    expect(client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'rdWorkbench:mcpAdminKeyRevoke',
        method: 'post',
        data: { keyId: '1122334455667788', reason: '成员调岗清理' },
      }),
    );
    expect(screen.getByTestId('mcp-team-key-row-1122334455667788').textContent).toContain('已吊销');
  });

  it('routes /rd/settings/mcp cleanly without adding sidebar menu items and preserves all RdWorkbenchApp private-overlay anchors verbatim', async () => {
    // 1. Router mapping
    expect(readInitialRoute(undefined, { pathname: '/rd/settings/mcp', hash: '' }).nav).toBe('mcp');
    expect(readInitialRoute(undefined, { pathname: '/rd', hash: '#settings-mcp' }).nav).toBe('mcp');
    expect(readInitialRoute(undefined, { pathname: '/rd', hash: '#mcp' }).nav).toBe('mcp');

    // 2. Zero new left-sidebar menu items (4 groups preserved, no mcp menu entry)
    expect(NAV_GROUPS.map((g) => g.key)).toEqual(['biz', 'plan', 'dev', 'eng']);
    const allSidebarIds = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id));
    expect(allSidebarIds).not.toContain('mcp');
    expect(allSidebarIds).not.toContain('settings-mcp');

    // 3. RdWorkbenchApp preserves all private-overlay anchors verbatim
    const appSource = readFileSync(resolve(SRC_CLIENT, 'components/RdWorkbenchApp.tsx'), 'utf8');
    expect(appSource).toContain('OverlayHostContext.Provider');
    expect(appSource).toContain('sw-workbench-root sw-rd-root cry-rd-root');
    expect(appSource).toContain('id="csApp"');
    expect(appSource).toContain('className="rd-overlay-host"');
    expect(appSource).toContain("deferPanel(() => import('../mcp/McpSettingsView').then(m => m.McpSettingsView))");

    // 4. Lazy route mount renders McpSettingsView inside #mainContent
    const client = makeMockApiClient({ canManageTeam: false, canViewFinancials: false });
    setMcpApiClient(client as any);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const action = String(url).split('rdWorkbench:')[1]?.split('?')[0] ?? '';
        const res = await client.request({ url: `rdWorkbench:${action}`, method: 'get' });
        return Response.json(res.data);
      }),
    );
    window.localStorage.setItem('NOCOBASE_TOKEN', 'mock_token_for_route_test');

    const { container } = render(<RdWorkbenchApp initialNav="mcp" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="rd-mcp-settings-view"]')).toBeTruthy();
    });
    expect(container.querySelector('#csApp')?.getAttribute('data-nav-view')).toBe('mcp');
    expect(container.querySelector('#mainContent')).toBeTruthy();
    expect(container.querySelector('.rd-overlay-host')).toBeTruthy();
    window.localStorage.removeItem('NOCOBASE_TOKEN');
  });
});
