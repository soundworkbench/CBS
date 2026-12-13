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

it('renders one shared header without the former brand, breadcrumbs or star', () => {
  renderShell('/rd');
  expect(document.querySelectorAll('.sw-inset-header')).toHaveLength(1);
  expect(document.querySelector('.sw-breadcrumb, .sw-brand, .sw-favorite-button, .sw-theme-toggle')).toBeNull();
  expect(Array.from(document.querySelectorAll('.sw-inset-header button'), button => button.getAttribute('aria-label')))
    .toEqual(['Collapse sidebar', 'Global search', 'Pending inbox', 'Settings', 'Profile']);
  expect(el('[data-slot="sidebar-inset"] .sw-content').textContent).toBe('Workbench content');
});

it('marks the exact active link and ignores incidental query and hash on a plain route', () => {
  const { go } = renderShell('/rd?panel=activity#today');
  expect(el('.sw-sidebar-nav [aria-current]').textContent).toBe('Overview');
  go('/rd/projects?status=active#today');
  expect(el('.sw-sidebar-nav [aria-current]').textContent).toBe('Active projects');
  go('/rd/projects?status=archived');
  expect(document.querySelector('.sw-sidebar-nav [aria-current]')).toBeNull();
});

it('keeps preferences and authorized settings in the gear alone with unified SheetHeader and grouped list cards', async () => {
  const { user, api } = renderShell('/rd');
  await user.click(el('.sw-settings-trigger'));
  // Settings drawer must use unified SheetHeader (no nested WorkbenchPageShell / WorkbenchPageHeader / h1).
  expect(document.querySelector('.sw-settings .sw-page-shell, .sw-settings .sw-page-header, .sw-settings h1')).toBeNull();
  const header = el('.sw-settings [data-slot="dialog-header"].sw-drawer-title');
  expect(header.querySelector('h2')?.textContent).toBe('Settings');
  expect(header.querySelector('.sw-drawer-description')?.textContent).toContain('Manage your home');
  const closeBtn = header.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
  expect(closeBtn?.getAttribute('data-size')).toBe('icon-sm');
  // Grouped settings list cards render with leading icon and trailing chevron.
  const cards = document.querySelectorAll('.sw-settings [data-slot="settings-list-card"]');
  expect(cards).toHaveLength(2);
  const items = Array.from(document.querySelectorAll('.sw-settings [data-slot="settings-list-item"]'));
  expect(items.map(node => node.textContent)).toEqual(['System logs', 'Rules']);
  for (const item of items) {
    expect(item.querySelectorAll('svg')).toHaveLength(2);
  }
  expect(Array.from(document.querySelectorAll('.sw-settings a'), node => node.textContent)).toEqual(['System logs', 'Rules']);
  expect(document.querySelector('.sw-settings select, .sw-sidebar-nav a[href="/rd/rules"]')).toBeNull();
  await user.click(el('.sw-settings [role="combobox"]'));
  expect(document.querySelector('.sw-settings [role="option"][data-value="/my"]')).toBeNull();
  await user.click(el('.sw-settings [role="option"][data-value="/rd"]'));
  expect(api.save).toHaveBeenCalledWith({ defaultHome: '/rd' }, expect.any(AbortSignal));
  await user.keyboard('{Escape}');
  await user.click(el('.sw-avatar'));
  expect(document.querySelector('.sw-profile select, .sw-profile [role="combobox"], .sw-profile [role="tablist"]')).toBeNull();
  el('.sw-profile .sw-signout');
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
