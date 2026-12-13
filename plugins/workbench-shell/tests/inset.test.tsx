// @vitest-environment jsdom
import React from 'react';
import { act, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { el, media, setMobile } from './dom';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import type { ShellBootstrap, ShellPreferences } from '../src/shared/registration';

const session: ShellBootstrap = {
  domains: [{ id: 'rd', shortName: 'Research', displayTitle: 'Research Workbench', layoutMode: 'inset',
    group: 'core-process', basePath: '/rd', menus: [{ key: 'overview', label: 'Overview', path: '/rd' }] }],
  defaultLandingPath: '/rd', preferences: { defaultHome: null, favorites: ['/rd'], theme: 'light' },
  pending: { count: 3, items: [] },
};
function mount(value = session, location = '/rd') {
  const api = { search: vi.fn(), signOut: vi.fn(),
    save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...value.preferences, ...changes })) };
  const view = render(<WorkbenchShell session={value} api={api} location={location}><article>Content</article></WorkbenchShell>);
  return { view, api, user: userEvent.setup() };
}

it('renders one inset header with controls, a registered one-line switcher and profile menu', async () => {
  const { user } = mount();
  expect(document.querySelectorAll('.sw-inset-header, .sw-topbar')).toHaveLength(1);
  expect(el('.sw-team-switcher').getAttribute('aria-label')).toBe('Research Workbench');
  expect(el('.sw-team-switcher').textContent).toBe('Research Workbench');
  expect(el('.sw-inset-header .sw-badge').textContent).toBe('3');
  expect(el('main.sw-content article').textContent).toBe('Content');
  for (const name of ['sw-search-trigger', 'sw-inbox-trigger', 'sw-settings-trigger', 'sw-avatar']) el('.sw-inset-header .' + name);
  await user.click(el('.sw-team-switcher'));
  expect(el('[role="menu"] .sw-domain-link').getAttribute('href')).toBe('/rd');
  expect(el('[role="menu"] [data-slot="dropdown-menu-label"]').textContent).toBe('Switch workbench');
  expect(document.querySelector('.sw-recent, .sw-favorites')).toBeNull();
  await user.keyboard('{Escape}');
  await user.click(el('.sw-avatar'));
  el('[role="menu"] .sw-profile');
});

it('publishes desktop collapse on the stable portal slot and restores it on remount', async () => {
  const dispatch = vi.spyOn(window, 'dispatchEvent');
  const { view, user } = mount();
  const slot = el('#sw-inset-sidebar-slot');
  expect(slot.dataset.collapsed).toBe('false');
  await user.click(el('.sw-sidebar-toggle'));
  expect(slot.dataset.collapsed).toBe('true');
  expect(el('.sw-sidebar-toggle').getAttribute('aria-expanded')).toBe('false');
  expect(localStorage.getItem('sw.shell.sidebar.collapsed')).toBe('true');
  expect(dispatch.mock.calls.at(-1)?.[0]).toMatchObject({ type: 'sw:sidebar-collapse', detail: { collapsed: true } });
  view.unmount();
  mount();
  expect(el('#sw-inset-sidebar-slot').dataset.collapsed).toBe('true');
  await user.keyboard('{Control>}b{/Control}');
  expect(el('#sw-inset-sidebar-slot').dataset.collapsed).toBe('false');
});

it('opens a mobile Sheet and nested menu without changing desktop collapse', async () => {
  setMobile(true);
  localStorage.setItem('sw.shell.sidebar.collapsed', 'true');
  const { user } = mount();
  const slot = el('#sw-inset-sidebar-slot');
  await user.click(el('.sw-sidebar-toggle'));
  expect(el('[role="dialog"] #sw-inset-sidebar-slot')).toBe(slot);
  await user.click(el('.sw-team-switcher'));
  expect(getComputedStyle(el('#sw-workbench-switcher a')).pointerEvents).not.toBe('none');
  await user.keyboard('{Escape}');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  await user.keyboard('{Escape}');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(el('#sw-inset-sidebar-slot')).toBe(slot);
  expect(localStorage.getItem('sw.shell.sidebar.collapsed')).toBe('true');
});

it.each([undefined, 'topbar'] as const)('uses the shared sidebar for layoutMode %s', layoutMode => {
  mount({ ...session, domains: [{ ...session.domains[0]!, layoutMode }] });
  expect(document.querySelectorAll('.sw-inset-header')).toHaveLength(1);
  el('aside .sw-sidebar-nav');
  expect(document.querySelector('.sw-breadcrumb')).toBeNull();
});

it('falls back to the short title when no display title is registered', () => {
  mount({ ...session, domains: [{ ...session.domains[0]!, displayTitle: undefined }] });
  expect(el('.sw-team-title').textContent).toBe('Research');
});

it('toggles the host theme, persists the explicit choice and saves it', async () => {
  const { user, api } = mount();
  await user.click(el('.sw-settings-trigger'));
  for (const theme of ['dark', 'light']) {
    await user.click(el('.sw-settings [role="tab"][data-value="' + theme + '"]'));
    expect(el('.sw-settings [aria-selected="true"]').dataset.value).toBe(theme);
    expect(el('.sw-shell-root').dataset.theme).toBe(theme);
    expect(document.documentElement.dataset.theme).toBe(theme);
    expect(document.documentElement.classList.contains('dark')).toBe(theme === 'dark');
    expect(localStorage.getItem('sw.shell.theme')).toBeNull();
    expect(api.save).toHaveBeenLastCalledWith({ theme }, expect.any(AbortSignal));
  }
});

it('ignores a previous viewer cache then tracks system updates and cleans up media subscriptions', async () => {
  localStorage.setItem('sw.shell.theme', 'dark');
  const { user, view } = mount({ ...session, domains: [{ ...session.domains[0]!, layoutMode: undefined }] });
  expect(el('.sw-shell-root').dataset.theme).toBe('light');
  await user.click(el('.sw-settings-trigger'));
  await user.click(el('.sw-settings [role="tab"][data-value="system"]'));
  const query = media.get('(prefers-color-scheme: dark)')!;
  const remove = vi.spyOn(query, 'removeEventListener');
  expect(document.documentElement.dataset.theme).toBe('light');
  Object.assign(query, { matches: true });
  act(() => { query.dispatchEvent(new Event('change')); });
  expect(el('.sw-shell-root').dataset.theme).toBe('dark');
  expect(localStorage.getItem('sw.shell.theme')).toBe('dark');
  await user.click(el('.sw-settings [role="tab"][data-value="light"]'));
  act(() => { query.dispatchEvent(new Event('change')); });
  expect(document.documentElement.dataset.theme).toBe('light');
  view.unmount();
  expect(remove).toHaveBeenCalledWith('change', expect.any(Function));
});

it('uses server preferences if browser storage is blocked', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked'); });
  mount({ ...session, preferences: { ...session.preferences, theme: 'dark' } });
  expect(el('.sw-shell-root').dataset.theme).toBe('dark');
});

it('keeps the switcher operable in a collapsed rail', async () => {
  const { user } = mount();
  await user.click(el('.sw-sidebar-toggle'));
  await user.click(el('.sw-team-switcher'));
  expect(el('.sw-domain-link').getAttribute('href')).toBe('/rd');
  expect(el('#sw-inset-sidebar-slot').dataset.collapsed).toBe('true');
});
