// @vitest-environment jsdom
import React from 'react';
import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { el } from './dom';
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
  expect(menu.querySelector('[data-section="admin"]')?.getAttribute('aria-label')).toBe('System & governance');
  expect(menu.querySelector('.sw-user-menu-role')?.textContent).toBe('Admin');
  expect(menu.querySelector('.sw-user-menu-identity span')?.textContent).toBe('Engineering');
  expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(4);
  const items = Array.from(menu.querySelectorAll('[data-slot="settings-list-item"]'));
  expect(items.map(node => node.textContent)).toEqual(['PreferencesDefault home', 'Rules', 'System logs']);
  for (const item of items) {
    expect(item.querySelectorAll('svg')).toHaveLength(2);
  }
  expect(menu.querySelector('[data-section="tools"] .lucide-settings')).toBeTruthy();
  expect(menu.querySelector('[data-section="tools"] a .lucide-sliders-horizontal')).toBeTruthy();
  expect(menu.querySelector('[data-section="admin"] a .lucide-shield-check')).toBeTruthy();
  expect(Array.from(menu.querySelectorAll('a'), node => node.textContent)).toEqual(['Rules', 'System logs']);
  expect(document.querySelector('.sw-user-menu select, .sw-user-menu [role="combobox"], .sw-sidebar-nav a[href="/rd/rules"]')).toBeNull();
  await user.click(el('.sw-user-menu button[aria-haspopup="dialog"]'));
  expect(document.querySelector('.sw-user-menu')).toBeNull();
  expect(el('.sw-preferences[role="dialog"] h2').textContent).toBe('Preferences');
  expect(document.querySelector('.sw-preferences input[value="/my"]')).toBeNull();
  expect(document.activeElement).toBe(el('.sw-preferences input[value=""]'));
  await user.click(el('.sw-preferences input[value="/rd"]'));
  expect(api.save).toHaveBeenCalledWith({ defaultHome: '/rd' }, expect.any(AbortSignal));
  expect(el('.sw-preferences input:checked').getAttribute('value')).toBe('/rd');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.click(trigger);
  await user.click(el('.sw-user-menu button[aria-pressed][data-value="dark"]'));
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

it('scopes consolidation to the current visible settings and renders semantic icons and metadata', async () => {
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
    expect(el('[data-section="tools"] a[href="/rd/' + icon + '"] .lucide-' + glyph)).toBeTruthy();
  }
  expect(document.querySelector('a[href="/hub/logs"]')).toBeNull();
  const link = el('[data-section="admin"] a[href="/rd/manage"]');
  expect(link.querySelector('.lucide-shield-check')).toBeTruthy();
  expect(link.querySelector('.sw-user-menu-meta')?.textContent).toBe('4 items');
  expect(link.lastElementChild?.classList.contains('lucide-chevron-right')).toBe(true);
  rerender(shell('/hub', true));
  await user.click(el('.sw-nav-user'));
  expect(el('[data-section="admin"] a').getAttribute('href')).toBe('/hub/logs');
  expect(document.querySelector('a[href="/rd/manage"]')).toBeNull();
  rerender(shell('/rd', false));
  await user.click(el('.sw-nav-user'));
  expect(el('[data-section="admin"] a').getAttribute('href')).toBe('/hub/logs');
});

it('supports full keyboard Tab traversal across preferences, tools, governance, theme and sign-out confirm', async () => {
  const { user, api } = renderShell('/rd');
  const trigger = el('.sw-nav-user');
  await user.click(trigger);
  const firstLink = el('.sw-user-menu a[href="/rd/rules"]');
  const secondLink = el('.sw-user-menu a[href="/hub/logs"]');
  const preferences = el('.sw-user-menu button[aria-haspopup="dialog"]');
  const signOutBtn = el('.sw-user-menu .sw-signout');

  expect(document.activeElement).toBe(preferences);
  await user.tab();
  expect(document.activeElement).toBe(firstLink);
  await user.tab();
  expect(document.activeElement).toBe(secondLink);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(firstLink);
  await user.tab({ shift: true });
  expect(document.activeElement).toBe(preferences);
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

it('orders business workbenches flat and separates enabling platform domains at the bottom only when present', async () => {
  const extra: ShellBootstrap['domains'] = [
    ...['planning', 'insights'].map(id => ({
      id, basePath: '/' + id, shortName: id, group: 'strategy' as const, menus: [],
    })),
    { id: 'platform', basePath: '/platform', shortName: 'Platform', group: 'enabling' as const, menus: [] },
  ];
  render(<WorkbenchShell session={{ ...session, domains: [...extra, ...session.domains] }}
    api={{ search: vi.fn(), signOut: vi.fn(), save: vi.fn() }} location="/hub" />);
  await userEvent.setup().click(el('.sw-team-switcher'));
  expect(Array.from(document.querySelectorAll('#sw-workbench-switcher a'), link => link.getAttribute('href')))
    .toEqual(['/hub', '/insights', '/planning', '/rd', '/platform']);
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
