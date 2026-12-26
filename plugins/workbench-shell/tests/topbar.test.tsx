// @vitest-environment jsdom
import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { el } from './dom';
import { workbenchRegistry } from '../src/shared/browser-registry';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import { personalWorkbench } from './legacy';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';

const session: ShellBootstrap = {
  domains: [{ ...personalWorkbench, layoutMode: 'topbar' },
    { id: 'hub', shortName: 'Operations', group: 'strategy', basePath: '/hub', menus: [], settings: [
      { key: 'system', scope: 'system', label: 'System logs', path: '/hub/logs' },
      { key: 'local', label: 'Local', path: '/hub/local' },
    ] },
    { id: 'rd', shortName: 'Engineering', group: 'core-process', basePath: '/rd', settings: [{ key: 'rules', label: 'Rules', path: '/rd/rules' }], menus: [
      { key: 'overview', label: 'Overview', path: '/rd' },
      { key: 'active', label: 'Active projects', path: '/rd/projects?status=active' },
    ] },
  ],
  defaultLandingPath: '/hub',
  preferences: { defaultHome: null, favorites: [], theme: 'system' },
  pending: { count: 0, items: [] },
};

function renderShell(location: string, favorites: string[] = []) {
  const preferences = { ...session.preferences, favorites };
  const api = {
    search: vi.fn(), signOut: vi.fn(),
    save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...preferences, ...changes })),
  };
  const element = (path: string) => <WorkbenchShell session={{ ...session, preferences }} api={api} location={path}>
    <article>Workbench content</article>
  </WorkbenchShell>;
  const { rerender } = render(element(location));
  return { api, user: userEvent.setup(), go: (path: string) => rerender(element(path)) };
}

it('renders one deduplicated 48px header without gear, avatar, brand, breadcrumbs or star', () => {
  renderShell('/rd');
  expect(document.querySelectorAll('.sw-inset-header')).toHaveLength(1);
  expect(document.querySelector('.sw-breadcrumb, .sw-brand, .sw-favorite-button, .sw-theme-toggle, .sw-settings-trigger, .sw-avatar, .sw-profile-anchor')).toBeNull();
  expect(Array.from(document.querySelectorAll('.sw-inset-header button'), button => button.getAttribute('aria-label')))
    .toEqual(['Collapse sidebar', 'Global search', 'Pending inbox']);
  expect(el('[data-slot="sidebar-inset"] .sw-content').textContent).toBe('Workbench content');
  expect(el('[data-slot="sidebar-footer"] .sw-nav-user')).toBeTruthy();
});

it('marks the exact active link and ignores incidental query and hash on a plain route', () => {
  const { go } = renderShell('/rd?panel=activity#today');
  expect(el('.sw-sidebar-nav [aria-current]').textContent).toBe('Overview');
  go('/rd/projects?status=active#today');
  expect(el('.sw-sidebar-nav [aria-current]').textContent).toBe('Active projects');
  go('/rd/projects?status=archived');
  expect(document.querySelector('.sw-sidebar-nav [aria-current]')).toBeNull();
});

it('unifies governance links, theme, default home, and sign-out inside the SidebarFooter user popover', async () => {
  const { user, api } = renderShell('/rd');
  const trigger = el('.sw-nav-user');
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
  await user.click(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  const menu = el('[role="dialog"].sw-user-menu');
  expect(menu.querySelector('[data-section="personal"]')?.getAttribute('aria-label')).toBe('My tools');
  expect(menu.querySelector('[data-section="governance"]')?.getAttribute('aria-label')).toBe('Workbench & governance');
  expect(menu.querySelector('.sw-user-menu-role')).toBeNull();
  expect(menu.querySelector('.sw-user-menu-identity span')?.textContent).toBe('Engineering · Admin');
  expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(4);
  const items = Array.from(menu.querySelectorAll('[data-slot="settings-list-item"]'));
  expect(items.map(node => node.textContent)).toEqual(['Default home', 'MCP access', 'Feedback', 'System blueprint', 'Rules', 'System logs']);
  for (const item of items) {
    expect(item.querySelectorAll('svg')).toHaveLength(1);
    expect(item.querySelector('.lucide-chevron-right')).toBeNull();
  }
  expect(menu.querySelector('[data-section="personal"] .lucide-house')).toBeTruthy();
  expect(menu.querySelector('[data-section="governance"] a .lucide-sliders-horizontal')).toBeTruthy();
  expect(menu.querySelector('[data-section="governance"] a .lucide-shield-check')).toBeTruthy();
  expect(Array.from(menu.querySelectorAll('a'), node => node.textContent)).toEqual(['System blueprint', 'Rules', 'System logs']);
  expect(document.querySelector('.sw-user-menu select, .sw-user-menu [role="combobox"], .sw-sidebar-nav a[href="/rd/rules"]')).toBeNull();
  await user.click(el('.sw-user-menu button[aria-haspopup="dialog"]'));
  expect(document.querySelector('.sw-user-menu')).toBeNull();
  expect(el('.sw-preferences[role="dialog"] h2').textContent).toBe('Default home');
  expect(el('.sw-preferences[role="dialog"] legend').textContent).toBe('Choose the default workbench after sign-in');
  expect(document.querySelector('.sw-preferences input[value="/my"]')).toBeNull();
  expect(document.activeElement).toBe(el('.sw-preferences input[value=""]'));
  await user.click(el('.sw-preferences input[value="/rd"]'));
  expect(api.save).toHaveBeenCalledWith({ defaultHome: '/rd' }, expect.any(AbortSignal));
  expect(el('.sw-preferences input:checked').getAttribute('value')).toBe('/rd');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.click(trigger);
  await user.click(screen.getByRole('tab', { name: 'Dark' }));
  expect(api.save).toHaveBeenLastCalledWith({ theme: 'dark' }, expect.any(AbortSignal));
  el('.sw-user-menu .sw-signout .lucide-log-out');
});

it('keeps the previous home on save failure, retries automatic selection and closes on backdrop click', async () => {
  const { api, user } = renderShell('/rd');
  const trigger = el('.sw-nav-user');
  await user.click(trigger);
  await user.click(el('.sw-user-menu button[aria-haspopup="dialog"]'));
  await user.click(el('.sw-preferences input[value="/hub"]'));
  api.save.mockRejectedValueOnce(new Error('failed'));
  await user.click(el('.sw-preferences input[value=""]'));
  expect(el('.sw-preferences [role="alert"]').textContent).toBe('Could not save preferences');
  expect(el('.sw-preferences input:checked').getAttribute('value')).toBe('/hub');
  await user.click(el('.sw-preferences input[value=""]'));
  expect(api.save).toHaveBeenLastCalledWith({ defaultHome: null }, expect.any(AbortSignal));
  expect(el('.sw-preferences input:checked').getAttribute('value')).toBe('');
  expect(document.querySelector('.sw-preferences [role="alert"]')).toBeNull();
  await user.click(el('[data-slot="dialog-overlay"]'));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(document.querySelector('.sw-preferences')).toBeNull();
});

it('scopes consolidation to the current visible settings and renders semantic icons without trailing chevron or inline meta', async () => {
  const icons = { settings: 'settings', key: 'key-round', map: 'map', shield: 'shield-check', users: 'users',
    bell: 'bell', refresh: 'refresh-cw', sliders: 'sliders-horizontal', 'file-text': 'file-text', lock: 'lock' };
  const settings = Object.keys(icons).map(icon => ({ key: icon, icon, label: icon, path: '/rd/' + icon, section: 'tools' as const }));
  const manage = { key: 'manage', label: 'Manage', path: '/rd/manage', icon: 'unknown', section: 'admin' as const,
    meta: '4 items', consolidatesSystemKeys: ['system'] };
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
  const shell = (location: string, granted: boolean) => <WorkbenchShell location={location} api={api}
    session={{ ...session, domains: [session.domains[1]!, { ...session.domains[2]!,
      settings: granted ? [...settings, manage] : settings }] }} />;
  const { rerender } = render(shell('/rd', true));
  const user = userEvent.setup();
  await user.click(el('.sw-nav-user'));
  for (const [icon, glyph] of Object.entries(icons)) {
    expect(el('[data-section="governance"] a[href="/rd/' + icon + '"] .lucide-' + glyph)).toBeTruthy();
  }
  expect(document.querySelector('a[href="/hub/logs"]')).toBeNull();
  const link = el('[data-section="governance"] a[href="/rd/manage"]');
  expect(link.querySelector('.lucide-shield-check')).toBeTruthy();
  expect(link.querySelector('.sw-user-menu-meta')).toBeNull();
  expect(link.querySelector('.lucide-chevron-right')).toBeNull();
  rerender(shell('/hub', true));
  await user.click(el('.sw-nav-user'));
  expect(el('[data-section="governance"] a[href="/hub/logs"]').getAttribute('href')).toBe('/hub/logs');
  expect(document.querySelector('a[href="/rd/manage"]')).toBeNull();
  rerender(shell('/rd', false));
  await user.click(el('.sw-nav-user'));
  expect(el('[data-section="governance"] a[href="/hub/logs"]').getAttribute('href')).toBe('/hub/logs');
});

it('supports full keyboard Tab traversal across personal, governance, theme and sign-out confirm while avoiding pointer auto-focus on first item', async () => {
  const { user, api } = renderShell('/rd');
  const trigger = el('.sw-nav-user');
  await user.click(trigger);
  const pointerPopover = el('.sw-user-menu');
  const firstPointerButton = pointerPopover.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
  expect(firstPointerButton?.textContent).toBe('Default home');
  expect(document.activeElement).not.toBe(firstPointerButton);
  expect(document.activeElement).toBe(pointerPopover);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));

  await user.keyboard('{Enter}');
  const blueprintLink = el('.sw-user-menu a[href="/blueprint"]');
  const firstLink = el('.sw-user-menu a[href="/rd/rules"]');
  const secondLink = el('.sw-user-menu a[href="/hub/logs"]');
  const dialogButtons = Array.from(document.querySelectorAll('.sw-user-menu button[aria-haspopup="dialog"]'));
  const defaultHome = dialogButtons[0]!;
  const mcpAccess = dialogButtons[1]!;
  const feedback = dialogButtons[2]!;
  expect(defaultHome.textContent).toBe('Default home');
  expect(feedback.textContent).toBe('Feedback');
  const signOutBtn = el('.sw-user-menu .sw-signout');

  expect(document.activeElement).toBe(defaultHome);
  await user.tab();
  expect(document.activeElement).toBe(mcpAccess);
  await user.tab();
  expect(document.activeElement).toBe(feedback);
  await user.tab();
  expect(document.activeElement).toBe(blueprintLink);
  await user.tab();
  expect(document.activeElement).toBe(firstLink);
  await user.tab();
  expect(document.activeElement).toBe(secondLink);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(firstLink);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(blueprintLink);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(feedback);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(mcpAccess);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(defaultHome);
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(feedback);
  await user.tab();
  await user.tab();
  await user.tab();
  expect(document.activeElement).toBe(secondLink);
  for (const theme of ['system', 'light', 'dark']) {
    await user.tab();
    expect(document.activeElement).toBe(el('.sw-user-menu button[data-value="' + theme + '"]'));
  }
  await user.tab();
  expect(document.activeElement).toBe(signOutBtn);

  await user.keyboard('{Enter}');
  const cancelBtn = el('.sw-confirm button');
  const confirmBtn = el('.sw-confirm .sw-confirm-danger');
  expect(api.signOut).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(cancelBtn);
  await user.tab();
  expect(document.activeElement).toBe(confirmBtn);

  await user.keyboard('{Escape}');
  expect(document.querySelector('.sw-user-menu')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(trigger));
});

it('navigates governance links through follow() and closes the user popup', async () => {
  const navigate = vi.fn();
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
  render(<WorkbenchShell session={session} api={api} location="/rd" navigate={navigate}><article>Body</article></WorkbenchShell>);
  const user = userEvent.setup();
  await user.click(el('.sw-nav-user'));
  await user.click(el('.sw-user-menu a[href="/rd/rules"]'));
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/rd/rules');
  expect(document.querySelector('.sw-user-menu')).toBeNull();
});

it('renders a flat sidebar-07 switcher with icon boxes, no group titles, and restores focus on Escape', async () => {
  const { api, user } = renderShell('/rd', ['/rd', '/unavailable']);
  const trigger = el('.sw-team-switcher');
  await user.click(trigger);
  expect(document.querySelector('.sw-favorites, .sw-recent, a[href="/my"]')).toBeNull();
  expect(document.querySelectorAll('#sw-workbench-switcher h2')).toHaveLength(0);
  expect(el('#sw-workbench-switcher [data-slot="dropdown-menu-label"]').textContent).toBe('Switch workbench');
  expect(document.querySelectorAll('#sw-workbench-switcher .sw-domain-icon svg')).toHaveLength(2);
  expect(el('#sw-workbench-switcher .sw-domain-icon svg').getAttribute('width')).toBe('14');
  expect(document.querySelector('#sw-workbench-switcher [data-slot="dropdown-menu-separator"]')).toBeNull();
  expect(el('#sw-workbench-switcher [aria-current="page"]').getAttribute('href')).toBe('/rd');
  expect(api.save).not.toHaveBeenCalled();
  expect(localStorage.getItem('sw.shell.recent.session')).toBeNull();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('#sw-workbench-switcher')).toBeNull();
});

it('orders business workbenches flat and places design strictly above platform in enabling domains', async () => {
  const extra: ShellBootstrap['domains'] = [
    ...['planning', 'insights'].map(id => ({
      id, basePath: '/' + id, shortName: id, group: 'strategy' as const, menus: [],
    })),
    { id: 'platform', basePath: '/platform', shortName: 'Platform', group: 'enabling' as const, menus: [] },
    { id: 'design', basePath: '/design', shortName: 'Design', group: 'enabling' as const, menus: [] },
    { id: 'capability', basePath: '/capability', shortName: 'Capability', group: 'enabling' as const, menus: [] },
  ];
  render(<WorkbenchShell session={{ ...session, roles: ['admin'], domains: [...extra, ...session.domains] }}
    api={{ search: vi.fn(), signOut: vi.fn(), save: vi.fn() }} location="/hub" />);
  await userEvent.setup().click(el('.sw-team-switcher'));
  expect(Array.from(document.querySelectorAll('#sw-workbench-switcher a'), link => link.getAttribute('href')))
    .toEqual(['/hub', '/insights', '/planning', '/rd', '/capability', '/design', '/platform']);
  expect(document.querySelectorAll('#sw-workbench-switcher [data-slot="dropdown-menu-separator"]')).toHaveLength(1);
});

it('filters pending inbox items by authorized workbench using pill buttons with counts', async () => {
  const user = userEvent.setup();
  const pendingSession: ShellBootstrap = {
    ...session,
    domains: [
      ...session.domains,
      { id: 'planning', shortName: 'Planning', group: 'strategy', basePath: '/planning', menus: [] },
    ],
    pending: {
      count: 5,
      items: [
        { id: 'rd-1', label: 'Gate review', path: '/rd/projects?status=active', count: 2 },
        { id: 'plan-1', label: 'Quarterly plan', path: '/planning', count: 3 },
      ],
    },
  };
  render(<WorkbenchShell session={pendingSession} api={{ search: vi.fn(), signOut: vi.fn(), save: vi.fn() }} location="/rd" />);
  await user.click(el('.sw-inbox-trigger'));

  // Only "All" and authorized domains with pending items appear (Operations has 0 pending so omitted).
  const pills = Array.from(document.querySelectorAll<HTMLButtonElement>('.sw-inbox-filters .sw-inbox-pill'));
  expect(pills.map(p => p.getAttribute('data-filter-domain'))).toEqual(['all', 'rd', 'planning']);
  expect(pills.map(p => p.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['All5', 'Engineering2', 'Planning3']);
  expect(document.querySelectorAll('.sw-pending-list li')).toHaveLength(2);

  await user.click(el('.sw-inbox-pill[data-filter-domain="rd"]'));
  expect(el('.sw-inbox-pill[data-filter-domain="rd"]').getAttribute('aria-pressed')).toBe('true');
  expect(Array.from(document.querySelectorAll('.sw-pending-list a'), a => a.getAttribute('href'))).toEqual(['/rd/projects?status=active']);

  await user.click(el('.sw-inbox-pill[data-filter-domain="planning"]'));
  expect(Array.from(document.querySelectorAll('.sw-pending-list a'), a => a.getAttribute('href'))).toEqual(['/planning']);

  await user.click(el('.sw-inbox-pill[data-filter-domain="all"]'));
  expect(document.querySelectorAll('.sw-pending-list li')).toHaveLength(2);
});

it('renders before pending resolves, shares reads across routes and merges inbox entries by key', async () => {
  const user = userEvent.setup();
  const item = { id: 'review', label: 'Review', path: '/rd', count: 2, dedupeKey: 'rd:review' };
  const unregister = workbenchRegistry.register({
    ...session.domains[2]!, pendingCountAdapter: async () => ({ count: 2, items: [item] }),
  });
  try {
    let finish!: (summary: ShellBootstrap['pending']) => void;
    const pending = vi.fn((_signal: AbortSignal) => new Promise<ShellBootstrap['pending']>(resolve => { finish = resolve; }));
    const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn(), pending };
    const frame = (location: string) => <WorkbenchShell session={{ ...session, viewerKey: '1' }} api={api} location={location}>
      <article>Ready</article>
    </WorkbenchShell>;
    const { rerender } = render(frame('/rd'));
    expect(screen.getByText('Ready')).toBeTruthy();
    await waitFor(() => expect(el('.sw-badge').textContent).toBe('2'));
    rerender(frame('/hub'));
    expect(pending).toHaveBeenCalledOnce();
    expect(pending.mock.calls[0]![0].aborted).toBe(false);
    await act(async () => finish({ count: 5, items: [
      { ...item, id: 'rd:task' }, { id: 'plan', label: 'Plan', path: '/hub', count: 3 },
    ] }));
    await waitFor(() => expect(el('.sw-badge').textContent).toBe('5'));
    await user.click(el('.sw-inbox-trigger'));
    expect(document.querySelectorAll('.sw-pending-list li')).toHaveLength(2);
    expect(el('.sw-pending-list').textContent).toContain('Plan');
    rerender(frame('/rd'));
    expect(pending).toHaveBeenCalledOnce();
  } finally {
    unregister();
  }
});

it('isolates pending reads by verified viewer and roles, discarding stale and invalid results', async () => {
  const reads: Array<(value: unknown) => void> = [];
  const pending = vi.fn((_signal: AbortSignal) => new Promise(resolve => reads.push(resolve)));
  let current = true;
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn(), pending, current: () => current };
  const frame = (viewerKey: string, role = 'viewer', verified = true) =>
    <WorkbenchShell session={{ ...session, viewerKey, roles: [role] }} api={api} location="/hub" verified={verified} />;
  const view = render(frame('1', 'viewer', false));
  expect(pending).not.toHaveBeenCalled();
  view.rerender(frame('1'));
  view.rerender(frame('2'));
  expect(pending.mock.calls[0]![0].aborted).toBe(true);
  await act(async () => {
    reads[1]!({ count: 4, items: [] });
    reads[0]!({ count: 9, items: [] });
  });
  expect(el('.sw-badge').textContent).toBe('4');
  view.rerender(frame('2', 'editor'));
  expect(document.querySelector('.sw-badge')).toBeNull();
  await act(async () => reads[2]!({ count: '9', items: [] }));
  expect(document.querySelector('.sw-badge')).toBeNull();
  view.rerender(frame('3'));
  current = false;
  await act(async () => reads[3]!({ count: 9, items: [] }));
  expect(document.querySelector('.sw-badge')).toBeNull();
  view.unmount();
  expect(pending.mock.calls[3]![0].aborted).toBe(true);
});

it('refreshes on navigation after 30 seconds and silently keeps the last good summary on failure', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const pending = vi.fn().mockResolvedValueOnce({ count: 3, items: [] }).mockRejectedValueOnce(new Error('Unavailable'));
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn(), pending };
  const frame = (location: string) => <WorkbenchShell session={{ ...session, viewerKey: '1' }} api={api} location={location} />;
  const view = render(frame('/hub'));
  await waitFor(() => expect(el('.sw-badge').textContent).toBe('3'));
  now.mockReturnValue(30_999);
  view.rerender(frame('/rd'));
  expect(pending).toHaveBeenCalledOnce();
  now.mockReturnValue(31_000);
  await act(async () => view.rerender(frame('/hub')));
  expect(pending).toHaveBeenCalledTimes(2);
  expect(el('.sw-badge').textContent).toBe('3');
});

it('deduplicates legacy MCP entries across domains and keeps only one shell MCP access button', async () => {
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
  const domains: ShellBootstrap['domains'] = [
    {
      id: 'planning',
      shortName: '规划',
      displayTitle: '战略规划台',
      group: 'strategy',
      basePath: '/planning',
      menus: [],
      settings: [
        { key: 'mcp', label: '产品台 MCP', path: '/plm/settings/mcp' },
        { key: 'mcp-credentials', label: '规划台 MCP 凭证', path: '/planning/settings/mcp-credentials' },
        { key: 'mcp-access', label: '旧版 MCP 接入', path: '/planning/settings/mcp-access' },
        { key: 'custom-agent', label: '自定义 MCP 入口', path: '/rd/mcp' },
        { key: 'planning-rules', label: '规划配置', path: '/planning/settings/rules' },
      ],
    },
    {
      id: 'platform',
      shortName: '底座',
      group: 'enabling',
      basePath: '/platform',
      menus: [],
      settings: [
        { key: 'blueprint', scope: 'system', label: '系统蓝图', path: '/platform/blueprint', icon: 'map' },
        { key: 'mcp-system', scope: 'system', label: '全局 MCP', path: '/platform/settings/mcp' },
      ],
    },
  ];
  render(
    <WorkbenchShell
      session={{ ...session, domains, roles: ['member'] }}
      api={api}
      location="/planning"
      locale="zh-CN"
    >
      <article>Planning</article>
    </WorkbenchShell>,
  );
  const user = userEvent.setup();
  await user.click(el('.sw-nav-user'));
  const menu = el('[role="dialog"].sw-user-menu');
  const mcpItems = Array.from(menu.querySelectorAll('[data-slot="settings-list-item"]'))
    .filter(node => node.textContent?.includes('MCP'));
  expect(mcpItems).toHaveLength(1);
  expect(mcpItems[0]?.tagName).toBe('BUTTON');
  expect(mcpItems[0]?.textContent).toBe('MCP 接入');
  expect(menu.querySelector('a[href="/plm/settings/mcp"]')).toBeNull();
  expect(menu.querySelector('a[href="/planning/settings/mcp-credentials"]')).toBeNull();
  expect(menu.querySelector('a[href="/planning/settings/mcp-access"]')).toBeNull();
  expect(menu.querySelector('a[href="/rd/mcp"]')).toBeNull();
  expect(menu.querySelector('a[href="/platform/settings/mcp"]')).toBeNull();
  expect(menu.querySelector('a[href="/planning/settings/rules"]')?.textContent).toBe('规划配置');
  expect(menu.querySelector('a[href="/platform/blueprint"]')?.textContent).toBe('系统蓝图');
  expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(4);
  expect(menu.querySelector('.lucide-chevron-right')).toBeNull();
});

it('suppresses cross-domain system audit entry when admin center is shown while keeping it for non-admins', async () => {
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
  const domains: ShellBootstrap['domains'] = [
    {
      id: 'planning',
      shortName: '规划',
      displayTitle: '战略规划台',
      group: 'strategy',
      basePath: '/planning',
      menus: [],
      settings: [{ key: 'planning-rules', label: '规划配置', path: '/planning/settings/rules' }],
    },
    {
      id: 'platform',
      shortName: '底座',
      group: 'enabling',
      basePath: '/platform',
      menus: [],
      settings: [
        { key: 'audit', scope: 'system', label: '防篡改审计', path: '/platform/audit', icon: 'shield' },
        { key: 'blueprint', scope: 'system', label: '系统蓝图', path: '/platform/blueprint', icon: 'map' },
      ],
    },
  ];
  const user = userEvent.setup();

  const adminView = render(
    <WorkbenchShell
      session={{ ...session, domains, roles: ['admin'] }}
      api={api}
      location="/planning"
      locale="zh-CN"
    >
      <article>Planning</article>
    </WorkbenchShell>,
  );
  await user.click(el('.sw-nav-user'));
  const adminMenu = el('[role="dialog"].sw-user-menu');
  expect(Array.from(adminMenu.querySelectorAll('[data-section="personal"] [data-slot="settings-list-item"]'), node => node.textContent))
    .toEqual(['默认首页', 'MCP 接入', '问题反馈']);
  expect(Array.from(adminMenu.querySelectorAll('[data-section="governance"] [data-slot="settings-list-item"]'), node => node.textContent))
    .toEqual(['规划配置', '系统管理', '系统蓝图']);
  expect(Array.from(adminMenu.querySelectorAll('button')).some(btn => btn.textContent === '系统管理')).toBe(true);
  expect(adminMenu.querySelector('a[href="/platform/audit"]')).toBeNull();
  expect(adminMenu.querySelector('a[href="/platform/blueprint"]')?.textContent).toBe('系统蓝图');
  expect(adminMenu.querySelector('a[href="/planning/settings/rules"]')?.textContent).toBe('规划配置');
  expect(adminMenu.querySelectorAll('[role="separator"]')).toHaveLength(4);
  expect(adminMenu.querySelector('.lucide-chevron-right')).toBeNull();
  adminView.unmount();

  render(
    <WorkbenchShell
      session={{ ...session, domains, roles: ['auditor'] }}
      api={api}
      location="/planning"
      locale="zh-CN"
    >
      <article>Planning</article>
    </WorkbenchShell>,
  );
  await user.click(el('.sw-nav-user'));
  const auditorMenu = el('[role="dialog"].sw-user-menu');
  expect(Array.from(auditorMenu.querySelectorAll('button')).some(btn => btn.textContent === '系统管理')).toBe(false);
  expect(auditorMenu.querySelector('a[href="/platform/audit"]')?.textContent).toBe('防篡改审计');
  expect(auditorMenu.querySelector('a[href="/platform/blueprint"]')?.textContent).toBe('系统蓝图');
});

it('exposes stable data-testid markers for user menu, sidebar nav/groups, and main content', async () => {
  const { user } = renderShell('/rd');
  expect(el('[data-testid="sw-main-content"]').tagName).toBe('MAIN');
  expect(el('[data-testid="sw-main-content"]').textContent).toBe('Workbench content');
  const nav = el('[data-testid="sw-sidebar-nav"]');
  expect(nav.tagName).toBe('NAV');
  const groups = Array.from(nav.querySelectorAll<HTMLElement>('[data-testid="sw-sidebar-group"]'));
  expect(groups.map(group => group.getAttribute('data-group-key'))).toEqual(['overview', 'active']);

  const trigger = el('[data-testid="sw-user-menu-trigger"]');
  await user.click(trigger);
  const popover = el('[data-testid="sw-user-menu-popover"]');
  const menuItems = Array.from(popover.querySelectorAll<HTMLElement>('[data-testid="sw-user-menu-item"]'));
  expect(menuItems.map(item => item.textContent)).toEqual([
    'Default home',
    'MCP access',
    'Feedback',
    'System blueprint',
    'Rules',
    'System logs',
    'Sign out',
  ]);
});

it('renders exactly one system blueprint link in SidebarUserMenu across all four scenarios and navigates via SPA', async () => {
  const user = userEvent.setup();
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };

  // Scenario A: domain has systemBlueprint and empty settings -> 1 link to /blueprint/qms
  const navigateA = vi.fn();
  const viewA = render(
    <WorkbenchShell
      session={{
        ...session,
        domains: [{
          id: 'qms', shortName: '质量', group: 'core-process', basePath: '/qms', menus: [], settings: [],
          systemBlueprint: { route: '/blueprint/qms', label: '系统蓝图' },
        }],
        defaultLandingPath: '/qms',
      }}
      api={api}
      location="/qms"
      navigate={navigateA}
      locale="zh-CN"
    />,
  );
  await user.click(el('[data-testid="sw-user-menu-trigger"]'));
  const menuA = el('[data-testid="sw-user-menu-popover"]');
  const linksA = Array.from(menuA.querySelectorAll<HTMLAnchorElement>('[data-testid="sw-user-menu-item"]'))
    .filter(node => node.textContent === '系统蓝图');
  expect(linksA).toHaveLength(1);
  expect(linksA[0]!.getAttribute('href')).toBe('/blueprint/qms');
  expect(linksA[0]!.querySelector('.lucide-map')).toBeTruthy();
  await user.click(linksA[0]!);
  expect(navigateA).toHaveBeenCalledExactlyOnceWith('/blueprint/qms');
  expect(document.querySelector('[data-testid="sw-user-menu-popover"]')).toBeNull();
  viewA.unmount();

  // Scenario B: domain has both systemBlueprint and legacy overview setting -> suppresses legacy, 1 link to /blueprint/plm
  const viewB = render(
    <WorkbenchShell
      session={{
        ...session,
        domains: [{
          id: 'rd', shortName: '产品', group: 'core-process', basePath: '/plm', menus: [],
          systemBlueprint: { route: '/blueprint/plm', label: '系统蓝图' },
          settings: [{ key: 'overview', label: '系统蓝图', path: '/plm/overview', icon: 'map' }],
        }],
        defaultLandingPath: '/plm',
      }}
      api={api}
      location="/plm"
      locale="zh-CN"
    />,
  );
  await user.click(el('[data-testid="sw-user-menu-trigger"]'));
  const menuB = el('[data-testid="sw-user-menu-popover"]');
  const linksB = Array.from(menuB.querySelectorAll<HTMLAnchorElement>('[data-testid="sw-user-menu-item"]'))
    .filter(node => node.textContent === '系统蓝图');
  expect(linksB).toHaveLength(1);
  expect(linksB[0]!.getAttribute('href')).toBe('/blueprint/plm');
  expect(menuB.querySelector('a[href="/plm/overview"]')).toBeNull();
  viewB.unmount();

  // Scenario C: domain has neither systemBlueprint nor legacy setting -> 1 fallback link to /blueprint
  const navigateC = vi.fn();
  const viewC = render(
    <WorkbenchShell
      session={{
        ...session,
        domains: [{
          id: 'hub', shortName: '经营', group: 'strategy', basePath: '/hub', menus: [], settings: [],
        }],
        defaultLandingPath: '/hub',
      }}
      api={api}
      location="/hub"
      navigate={navigateC}
      locale="zh-CN"
    />,
  );
  await user.click(el('[data-testid="sw-user-menu-trigger"]'));
  const menuC = el('[data-testid="sw-user-menu-popover"]');
  const linksC = Array.from(menuC.querySelectorAll<HTMLAnchorElement>('[data-testid="sw-user-menu-item"]'))
    .filter(node => node.textContent === '系统蓝图');
  expect(linksC).toHaveLength(1);
  expect(linksC[0]!.getAttribute('href')).toBe('/blueprint');
  await user.click(linksC[0]!);
  expect(navigateC).toHaveBeenCalledExactlyOnceWith('/blueprint');
  expect(document.querySelector('[data-testid="sw-user-menu-popover"]')).toBeNull();
  viewC.unmount();

  // Scenario D: domain has no systemBlueprint but has legacy /plm/overview -> keeps 1 link to /plm/overview
  const viewD = render(
    <WorkbenchShell
      session={{
        ...session,
        domains: [{
          id: 'rd', shortName: '产品', group: 'core-process', basePath: '/plm', menus: [],
          settings: [{ key: 'overview', label: '系统蓝图', path: '/plm/overview', icon: 'map' }],
        }],
        defaultLandingPath: '/plm',
      }}
      api={api}
      location="/plm"
      locale="zh-CN"
    />,
  );
  await user.click(el('[data-testid="sw-user-menu-trigger"]'));
  const menuD = el('[data-testid="sw-user-menu-popover"]');
  const linksD = Array.from(menuD.querySelectorAll<HTMLAnchorElement>('[data-testid="sw-user-menu-item"]'))
    .filter(node => node.textContent === '系统蓝图');
  expect(linksD).toHaveLength(1);
  expect(linksD[0]!.getAttribute('href')).toBe('/plm/overview');
  expect(menuD.querySelector('a[href="/blueprint"]')).toBeNull();
  viewD.unmount();
});
