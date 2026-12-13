// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { resolveWorkbenchNavIcon, WorkbenchSidebarNav } from '@soundworkbench/workbench-kit';
import { CircleDot } from 'lucide-react';
import { afterEach, expect, it } from 'vitest';
import { createWorkbenchRegistry } from '../../workbench-shell/src/shared/registry.js';
import { hubWorkbenchRegistration, registerHub } from '../src/shared/shell-registration.js';

afterEach(cleanup);

it('keeps the two built-in overviews directly accessible from the sidebar', () => {
  const { menus } = hubWorkbenchRegistration;
  expect(menus).toEqual([
    { key: 'overview', label: '经营总览', path: '/hub', icon: 'dashboard' },
    { key: 'build', label: '建设总览', path: '/hub/build', icon: 'layers' },
  ]);
  render(<WorkbenchSidebarNav items={menus} location="/hub/build" label="导航" />);
  for (const menu of menus) {
    expect(screen.getByRole('link', { name: menu.label }).getAttribute('href')).toBe(menu.path);
  }
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('建设总览');
});

it('assigns distinct kit icons to the full directory and keeps its children text-only', () => {
  const registry = createWorkbenchRegistry();
  const extra = ['核心护城河', '治理台账', '主流程', '能力中台', '底座'].map((label, index) => ({
    key: 'layer-' + index, label, path: '/hub/layer-' + index, group: '目录',
    children: [{ key: 'entry-' + index, label: '模块' + index, path: '/hub?module=item-' + index, icon: 'folder' }],
  }));
  registerHub(registry, { ...hubWorkbenchRegistration, menus: [...hubWorkbenchRegistration.menus, ...extra] });
  const { menus } = registry.getSnapshot()[0];
  expect(menus.map(menu => menu.icon)).toEqual([
    'dashboard', 'layers', 'shield', 'clipboard-check', 'git-branch', 'blocks', 'database',
  ]);
  const icons = new Set(menus.map(menu => resolveWorkbenchNavIcon(menu.icon)));
  expect(icons.size).toBe(7);
  expect(icons.has(CircleDot)).toBe(false);
  render(<WorkbenchSidebarNav items={menus} location="/hub" label="导航" />);
  for (const menu of menus.slice(2)) {
    expect(menu).not.toHaveProperty('group');
    const toggle = screen.getByRole('button', { name: menu.label });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const child = menu.children![0];
    expect(child).not.toHaveProperty('icon');
    const link = screen.getByRole('link', { name: child.label });
    expect(link.getAttribute('href')).toBe(child.path);
    expect(link.querySelector('svg')).toBeNull();
  }
});

it('places the original view first if an adapter adds children to an overview', () => {
  const registry = createWorkbenchRegistry();
  const menus = hubWorkbenchRegistration.menus.map(menu => ({
    ...menu, children: [{ key: menu.key + '-details', label: '明细', path: menu.path + '/details' }],
  }));
  registerHub(registry, { ...hubWorkbenchRegistration, menus });
  const items = registry.getSnapshot()[0].menus;
  for (const [index, original] of menus.entries()) {
    expect(items[index].children?.map(link => link.path)).toEqual([original.path, original.children[0].path]);
    const view = render(<WorkbenchSidebarNav items={items} location={original.path} label="导航" />);
    expect(screen.getByRole('link', { current: 'page' }).getAttribute('href')).toBe(original.path);
    view.unmount();
  }
});
