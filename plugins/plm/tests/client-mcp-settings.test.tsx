// @vitest-environment jsdom
import React from 'react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { McpSettingsView } from '../src/client/mcp/McpSettingsView';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { NAV_GROUPS } from '../src/client/components/workbenchNavigation';
import { RdWorkbenchApp } from '../src/client/components/RdWorkbenchApp';

const SRC_CLIENT = resolve(__dirname, '../src/client');

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView ??= vi.fn();
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem('NOCOBASE_TOKEN');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MCP 旧入口', () => {
  it('移除独立样式和旧客户端，仅使用共享组件', () => {
    expect(existsSync(resolve(SRC_CLIENT, 'mcp/mcp-settings.css'))).toBe(false);
    expect(existsSync(resolve(SRC_CLIENT, 'mcp/mcpApi.ts'))).toBe(false);
    const tsx = readFileSync(resolve(SRC_CLIENT, 'mcp/McpSettingsView.tsx'), 'utf8');
    expect(tsx).not.toMatch(/mcpKeyCreate|mcpApi|\.css|style=|className=|<(?:table|select|form)\b/);
    expect(tsx.match(/<WorkbenchPageHeader\b/g)).toHaveLength(1);
  });

  it('只显示统一入口指引，展开导航也不发起密钥请求', () => {
    const client = { request: vi.fn() };
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const toggle = vi.fn();
    const { container } = render(<McpSettingsView apiClient={client} onToggleMobileNav={toggle} />);
    expect(screen.getByText(/顶部共享外壳的「MCP 接入」按钮/).textContent).toContain('/mcp');
    expect(screen.getByRole('alert').textContent).toContain('无需换钥');
    expect(container.querySelector('form, input, textarea, select, [role="dialog"]')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '展开导航菜单' }));
    expect(toggle).toHaveBeenCalledOnce();
    expect(client.request).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('routes /plm/settings/mcp and /rd/settings/mcp cleanly without adding sidebar menu items and preserves all RdWorkbenchApp private-overlay anchors verbatim', async () => {
    // 1. Router mapping
    expect(readInitialRoute(undefined, { pathname: '/plm/settings/mcp', hash: '' }).nav).toBe('mcp');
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
    const fetch = vi.fn(async (url: string) => {
      const data = String(url).includes('plmWorkbench:accessProfileMe')
        ? { userId: '101', roles: ['rd_member'], capabilities: { canWriteWorkbench: true, canViewBlueprint: true } }
        : { items: [], total: 0, summary: { openP0P1: 0 } };
      return Response.json({ data });
    });
    vi.stubGlobal('fetch', fetch);
    window.localStorage.setItem('NOCOBASE_TOKEN', 'mock_token_for_route_test');

    const { container } = render(<RdWorkbenchApp initialNav="mcp" />);
    await waitFor(() => {
      expect(container.querySelector('[data-testid="rd-mcp-settings-view"]')).toBeTruthy();
    });
    expect(container.querySelector('#csApp')?.getAttribute('data-nav-view')).toBe('mcp');
    expect(container.querySelector('#mainContent')).toBeTruthy();
    expect(container.querySelector('.rd-overlay-host')).toBeTruthy();
    expect(container.querySelector('#mainContent [role="alert"]')?.textContent).toContain('无需换钥');
    expect(fetch.mock.calls.some(([url]) => String(url).includes('mcpKeyCreate'))).toBe(false);
  });
});
