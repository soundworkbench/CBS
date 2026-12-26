// @vitest-environment jsdom
import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { el, media, setMobile } from './dom';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import { createDesignSystemDomain } from '../src/shared/design-system';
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

const galleryPath = '/design';
const gallery = createDesignSystemDomain(true);
const gallerySession: ShellBootstrap = {
  ...session, roles: ['design_system_viewer'], defaultLandingPath: galleryPath,
  designStudio: { enabled: true, origin: 'https://studio.example.com' },
  domains: [...session.domains, {
    id: 'platform', shortName: 'Platform', group: 'enabling', basePath: '/platform',
    menus: [{ key: 'entities', label: 'Entities', path: '/platform' }],
  }, gallery],
};

it('shows only the standalone design workbench in navigation and the switcher and keeps sign-out available', async () => {
  const { user, api } = mount(gallerySession, galleryPath);
  expect(el('main article').textContent).toBe('Content');
  expect(Array.from(document.querySelectorAll('aside a'), a => a.getAttribute('href')))
    .toEqual(gallery.menus.map(menu => menu.path));
  expect(Array.from(document.querySelectorAll('aside a'), a => a.textContent))
    .toEqual(['设计工坊', '基础控件', '数据视图', '页面样板', '信息流', '指标与对比', '规范与能力']);
  expect(document.querySelector('.sw-search-trigger, .sw-inbox-trigger')).toBeNull();
  await user.keyboard('{Control>}k{/Control}');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(api.search).not.toHaveBeenCalled();
  await user.click(el('.sw-team-switcher'));
  expect(document.querySelectorAll('.sw-domain-link')).toHaveLength(1);
  expect(el('.sw-domain-link').getAttribute('href')).toBe(galleryPath);
  expect(el('.sw-domain-link').textContent).toContain('设计');
  await user.keyboard('{Escape}');
  await user.click(el('.sw-nav-user'));
  expect(document.querySelector('.sw-user-menu [data-slot="settings-group"]')).toBeNull();
  expect(el('.sw-signout')).toBeTruthy();
});

it('keeps business navigation and the design workbench together for mixed roles', async () => {
  const { user } = mount({ ...gallerySession, roles: ['rd_pmo', 'design_system_viewer'] });
  expect(el('main article').textContent).toBe('Content');
  expect(el('.sw-search-trigger')).toBeTruthy();
  await user.click(el('.sw-team-switcher'));
  expect(Array.from(document.querySelectorAll('.sw-domain-link'), link => link.getAttribute('href')))
    .toEqual(['/rd', '/design', '/platform']);
});

it.each(['/design', '/design?page=studio', '/platform/components', '/platform/design-system'])(
  'denies direct design entry at %s even when the platform domain is open', location => {
    mount({ ...gallerySession, roles: ['rd_member'], defaultLandingPath: '/rd' }, location);
    expect(document.querySelector('main article')).toBeNull();
    expect(el('main .sw-access-denied')).toBeTruthy();
  });

it('accepts design and compatibility routes and never mounts platform or business routes', () => {
  const { view, api } = mount(gallerySession, '/platform/components?tab=ui');
  expect(el('main article').textContent).toBe('Content');
  for (const location of ['/design', '/design?page=studio', '/design?page=record', '/design/tokens', '/platform/design-system']) {
    view.rerender(<WorkbenchShell session={gallerySession} api={api} location={location}><article>Content</article></WorkbenchShell>);
    expect(el('main article').textContent).toBe('Content');
  }
  for (const location of ['/platform', '/platform/entities', '/platform/audit', '/platform/components/item',
    '/design-other', '/rd', '/hub', '/blueprint/platform']) {
    view.rerender(<WorkbenchShell session={gallerySession} api={api} location={location}><article>Content</article></WorkbenchShell>);
    expect(document.querySelector('main article')).toBeNull();
    expect(el('main .sw-access-denied')).toBeTruthy();
  }
});

it('renders one deduplicated inset header and a single-row SidebarFooter user menu', async () => {
  const { user } = mount();
  expect(document.querySelectorAll('.sw-inset-header, .sw-topbar')).toHaveLength(1);
  const switcher = el('.sw-team-switcher');
  expect(switcher.getAttribute('aria-label')).toBe('Research Workbench');
  expect(switcher.textContent).toBe('Research Workbench');
  expect(switcher.classList.contains('group/switcher')).toBe(true);
  const switcherChevron = switcher.querySelector('svg.sw-team-chevron');
  expect(switcherChevron).not.toBeNull();
  expect(switcherChevron?.classList.contains('lucide-chevron-down')).toBe(true);
  expect(switcherChevron?.getAttribute('width')).toBe('12');
  expect(switcherChevron?.getAttribute('height')).toBe('12');
  expect(switcherChevron?.classList.contains('opacity-45')).toBe(true);
  expect(switcherChevron?.classList.contains('group-hover/switcher:opacity-90')).toBe(true);
  expect(switcherChevron?.classList.contains('group-focus-visible/switcher:opacity-90')).toBe(true);
  expect(switcherChevron?.classList.contains('group-data-[state=open]/switcher:opacity-90')).toBe(true);
  expect(switcher.querySelector('.lucide-chevrons-up-down')).toBeNull();
  expect(el('.sw-inset-header .sw-badge').textContent).toBe('3');
  expect(el('main.sw-content article').textContent).toBe('Content');
  for (const name of ['sw-sidebar-toggle', 'sw-search-trigger', 'sw-inbox-trigger']) el('.sw-inset-header .' + name);
  expect(document.querySelector('.sw-inset-header .sw-settings-trigger, .sw-inset-header .sw-avatar, .sw-inset-header .sw-profile-anchor')).toBeNull();
  const footer = el('aside [data-slot="sidebar-footer"]');
  expect(footer.querySelector('[data-slot="sidebar-separator"]')).toBeNull();
  expect(footer.querySelectorAll('button')).toHaveLength(1);
  expect(footer.querySelector('.sw-nav-user-name')?.textContent).toBe('Profile');
  expect(footer.querySelector('.sw-nav-user-chevron')).toBeNull();
  expect(footer.querySelector('.lucide-chevrons-up-down')).toBeNull();
  await user.click(el('.sw-team-switcher'));
  expect(el('[role="menu"] .sw-domain-link').getAttribute('href')).toBe('/rd');
  expect(el('[role="menu"] [data-slot="dropdown-menu-label"]').textContent).toBe('Switch workbench');
  expect(document.querySelector('.sw-recent, .sw-favorites')).toBeNull();
  await user.keyboard('{Escape}');
  await user.click(el('.sw-nav-user'));
  const menu = el('[role="dialog"].sw-user-menu');
  expect(menu.dataset.side).toBe('top');
  expect(menu.querySelector('[data-slot="settings-group"][data-section="personal"]')).not.toBeNull();
  expect(menu.querySelector('[data-slot="settings-group"][data-section="governance"]')).not.toBeNull();
  expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(4);
  expect(menu.querySelector('.sw-user-menu-role')).toBeNull();
  expect(menu.querySelector('.sw-user-menu-identity span')?.textContent).toBe('Research Workbench · Member');
  expect(menu.querySelector('.lucide-chevron-right')).toBeNull();
  expect(menu.querySelectorAll('[data-section="personal"] [data-slot="settings-list-item"]')).toHaveLength(3);
  expect(menu.querySelectorAll('[data-section="governance"] [data-slot="settings-list-item"]')).toHaveLength(1);
  expect(menu.querySelector('.sw-signout')).toBeTruthy();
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
  expect(el('[role="dialog"] [data-slot="sidebar-footer"] .sw-nav-user')).toBeTruthy();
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
  await user.click(el('.sw-nav-user'));
  const themes = within(screen.getByRole('tablist', { name: 'Appearance' }));
  const controls = themes.getAllByRole('tab');
  expect(controls.map(button => [button.title, button.getAttribute('aria-label'),
    button.querySelector('svg')?.classList.item(1), button.getAttribute('aria-selected'), button.textContent])).toEqual([
    ['System', 'System', 'lucide-monitor', 'false', ''],
    ['Light', 'Light', 'lucide-sun', 'true', ''],
    ['Dark', 'Dark', 'lucide-moon', 'false', ''],
  ]);
  for (const [name, theme] of [['Dark', 'dark'], ['Light', 'light']] as const) {
    await user.click(screen.getByRole('tab', { name }));
    expect(themes.getByRole('tab', { selected: true }).dataset.value).toBe(theme);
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
  await user.click(el('.sw-nav-user'));
  await user.click(screen.getByRole('tab', { name: 'System' }));
  expect(screen.getByRole('tab', { name: 'System', selected: true }).dataset.value).toBe('system');
  const query = media.get('(prefers-color-scheme: dark)')!;
  const remove = vi.spyOn(query, 'removeEventListener');
  expect(document.documentElement.dataset.theme).toBe('light');
  Object.assign(query, { matches: true });
  act(() => { query.dispatchEvent(new Event('change')); });
  expect(el('.sw-shell-root').dataset.theme).toBe('dark');
  expect(localStorage.getItem('sw.shell.theme')).toBe('dark');
  await user.click(screen.getByRole('tab', { name: 'Light' }));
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

it('renders full Chinese shell labels when runtime locale is zh-CN', async () => {
  const zhSession: ShellBootstrap = {
    domains: [
      { id: 'hub', shortName: '经营', displayTitle: '经营工作台', layoutMode: 'inset',
        group: 'strategy', basePath: '/hub', menus: [{ key: 'overview', label: '总览', path: '/hub' }] },
      { id: 'platform', shortName: '数智底座', displayTitle: '数智底座', layoutMode: 'inset',
        group: 'enabling', basePath: '/platform', menus: [{ key: 'conflicts', label: '冲突审批队列', path: '/platform' }] },
    ],
    defaultLandingPath: '/hub',
    preferences: { defaultHome: null, favorites: ['/hub'], theme: 'light' },
    pending: {
      count: 2,
      items: [{ id: 'p-1', label: '待审批项', path: '/hub', count: 2 }],
    },
  };
  const api = {
    search: vi.fn(async () => []),
    signOut: vi.fn(async () => {}),
    save: vi.fn(async (changes: Partial<ShellPreferences>) => ({ ...zhSession.preferences, ...changes })),
  };
  const user = userEvent.setup();
  render(<WorkbenchShell session={zhSession} api={api} location="/hub" locale="zh-CN"><article>正文</article></WorkbenchShell>);

  expect(el('.sw-team-switcher').textContent).toBe('经营工作台');
  expect(el('.sw-search-trigger').textContent).toContain('全局搜索');
  expect(el('.sw-inbox-trigger').textContent).toContain('待办');
  expect(document.querySelector('.sw-settings-trigger, .sw-avatar')).toBeNull();
  expect(el('.sw-nav-user').getAttribute('aria-label')).toBe('个人信息');

  await user.click(el('.sw-nav-user'));
  expect(el('.sw-user-menu .sw-user-menu-identity span').textContent).toBe('经营工作台 · 成员');
  expect(el('.sw-user-menu').textContent).toContain('外观主题');
  const themes = within(screen.getByRole('tablist', { name: '外观主题' }));
  for (const name of ['跟随系统', '浅色', '深色']) {
    expect(themes.getByRole('tab', { name, selected: name === '浅色' }).title).toBe(name);
  }
  expect(el('.sw-user-menu [data-section="personal"]').getAttribute('aria-label')).toBe('我的工具');
  expect(el('.sw-user-menu [data-section="governance"]').getAttribute('aria-label')).toBe('工作台与治理');
  expect(el('.sw-user-menu').textContent).toContain('默认首页');
  expect(el('.sw-user-menu').textContent).not.toContain('偏好设置');
  expect(el('.sw-user-menu .sw-signout').textContent).toBe('退出登录');
  await user.keyboard('{Escape}');

  await user.click(el('.sw-team-switcher'));
  expect(el('[role="menu"] [data-slot="dropdown-menu-label"]').textContent).toBe('切换工作台');
  const domainLinks = Array.from(document.querySelectorAll('[role="menu"] .sw-domain-link')).map((n) => n.textContent);
  expect(domainLinks).toEqual(['经营', '数智底座']);
  await user.keyboard('{Escape}');

  await user.click(el('.sw-inbox-trigger'));
  expect(el('.sw-drawer-title h2').textContent).toBe('待办收件箱');
  expect(el('[data-filter-domain="all"]').textContent).toContain('全部');
});

it.each(['/hub', '/hub/reports?year=2026#summary', '/planning', '/insights', '/platform'])(
  'keeps authorized navigation and returns an rd_member from %s to their landing page', async location => {
    const navigate = vi.fn();
    const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
    const member = { ...session, roles: ['rd_member'], defaultLandingPath: '/rd/ipd/projects/42' };
    const shell = (path: string) => <WorkbenchShell session={member} api={api} location={path} locale="zh-CN" navigate={navigate}>
      <article>Business content</article>
    </WorkbenchShell>;
    const view = render(shell(location));
    expect(el('.sw-shell-root').dataset.swDomain).toBe('rd');
    el('.sw-sidebar-nav a[href="/rd"]');
    el('.sw-inset-header .sw-search-trigger');
    expect(el('main [role="alert"] h1').textContent).toBe('无权访问该工作台');
    expect(el('main [role="alert"] p').textContent).toBe('当前账号角色未开放该工作台的访问权限，请切换到已授权的工作台继续操作。');
    expect(view.queryByRole('article')).toBeNull();
    await userEvent.setup().click(view.getByRole('button', { name: '返回默认工作台' }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(member.defaultLandingPath);
    view.rerender(shell(member.defaultLandingPath));
    expect(view.queryByRole('alert')).toBeNull();
    expect(view.getByRole('article').textContent).toBe('Business content');
  },
);

it('falls back to the first permitted workbench when the configured landing is no longer available', async () => {
  const navigate = vi.fn();
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
  const view = render(<WorkbenchShell session={{ ...session, defaultLandingPath: '/hub' }}
    api={api} location="/hub" navigate={navigate} />);
  await userEvent.setup().click(view.getByRole('button', { name: 'Return to default workbench' }));
  expect(navigate).toHaveBeenCalledExactlyOnceWith('/rd');
});

it('shows a denial without a dead return action if there is no business workbench', () => {
  const { view } = mount({ ...session, domains: [], defaultLandingPath: '/' }, '/hub');
  expect(view.getByRole('alert').textContent).toContain('Access denied');
  expect(view.queryByRole('button')).toBeNull();
  expect(view.queryByRole('article')).toBeNull();
});

it.each(['/admin', '/signin', '/standalone', '/hub-other', '/plm-other'])('does not claim %s as a denied workbench', location => {
  mount(session, location);
  expect(document.querySelector('.sw-shell-root, [role="alert"]')).toBeNull();
});

it('renders access denied when a hub-only session visits /plm/planning/pre-research', () => {
  const hubOnly: ShellBootstrap = {
    ...session,
    roles: ['hub_viewer'],
    defaultLandingPath: '/hub',
    domains: [{
      id: 'hub', shortName: 'Hub', group: 'strategy', basePath: '/hub',
      menus: [{ key: 'overview', label: 'Overview', path: '/hub' }],
    }],
  };
  const api = { search: vi.fn(), signOut: vi.fn(), save: vi.fn() };
  const zhView = render(<WorkbenchShell session={hubOnly} api={api} location="/plm/planning/pre-research" locale="zh-CN">
    <article>PLM content</article>
  </WorkbenchShell>);
  expect(el('main [role="alert"] h1').textContent).toBe('无权访问该工作台');
  expect(zhView.queryByRole('article')).toBeNull();
  zhView.unmount();

  const enView = render(<WorkbenchShell session={hubOnly} api={api} location="/plm/planning/pre-research" locale="en-US">
    <article>PLM content</article>
  </WorkbenchShell>);
  expect(enView.getByRole('alert').textContent).toContain('Access denied');
  expect(enView.queryByRole('article')).toBeNull();
});

it('suspends both copies of the runtime palette in dark mode and restores the latest light values', async () => {
  const root = document.documentElement.style;
  const style = document.createElement('style');
  style.id = 'sw-runtime-theme';
  document.head.appendChild(style);
  function applyPalette(primary: string) {
    root.setProperty('--primary', primary);
    root.setProperty('--sidebar', '#ffffff');
    style.textContent = `:root:root :is(.sw-shell-root, .sw-workbench-root) {
      --sidebar: #ffffff; --primary: ${primary}; --sw-accent: ${primary};
    }`;
  }
  const { user, view } = mount();
  try {
    root.setProperty('--host', 'unchanged');
    applyPalette('#472184');
    expect(getComputedStyle(el('.sw-shell-root')).getPropertyValue('--primary')).toBe('#472184');
    await user.click(el('.sw-nav-user'));
    await user.click(el('.sw-user-menu [data-value="dark"]'));
    expect(style.media).toBe('not all');
    expect(root.getPropertyValue('--sidebar')).toBe('');
    expect(root.getPropertyValue('--primary')).toBe('');
    expect(root.getPropertyValue('--host')).toBe('unchanged');
    await act(async () => applyPalette('#205090'));
    expect(style.media).toBe('not all');
    expect(root.getPropertyValue('--primary')).toBe('');
    await user.click(el('.sw-user-menu [data-value="light"]'));
    expect(style.hasAttribute('media')).toBe(false);
    expect(getComputedStyle(el('.sw-shell-root')).getPropertyValue('--primary')).toBe('#205090');
    expect(root.getPropertyValue('--sidebar')).toBe('#ffffff');
    expect(root.getPropertyValue('--primary')).toBe('#205090');
    expect(root.getPropertyValue('--sw-accent')).toBe('');
    await user.click(el('.sw-user-menu [data-value="dark"]'));
    view.unmount();
    expect(style.hasAttribute('media')).toBe(false);
    expect(root.getPropertyValue('--primary')).toBe('#205090');
  } finally {
    view.unmount();
    style.remove();
    for (const key of ['--host', '--sidebar', '--primary']) root.removeProperty(key);
  }
});
