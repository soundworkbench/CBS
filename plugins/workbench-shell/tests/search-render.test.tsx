// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { el } from './dom';
import { WorkbenchShell } from '../src/client/WorkbenchShell';
import { personalWorkbench } from './legacy';
import type { ShellBootstrap } from '../src/shared/registration';

const session: ShellBootstrap = {
  domains: [personalWorkbench,
    { id: 'platform', shortName: 'Ontology', group: 'enabling', basePath: '/platform',
      settings: [{ key: 'audit', label: 'Event log', path: '/platform/audit', scope: 'system' }],
      menus: [{ key: 'entities', label: 'Entities', path: '/platform/crosswalk' }] }],
  defaultLandingPath: '/my',
  preferences: { defaultHome: null, favorites: [], theme: 'system' },
  pending: { count: 0, items: [] },
};

it('filters remote price data before rendering the command palette', async () => {
  const api = { save: vi.fn(), signOut: vi.fn(), search: vi.fn(async () => [
    { id: 'dirty-label', label: '供应商采购实采底价：£ 17.50', path: '/platform/crosswalk?q=dirty' },
    { id: 'dirty-path', label: 'Other record', path: '/platform/crosswalk?' + new URLSearchParams({ field: '含税单价', amount: '42' }) },
    { id: 'setting', label: 'Event log', path: '/platform/audit?view=one' },
    { id: 'clean', label: 'ZX-4500', path: '/platform/crosswalk?q=ZX-4500' },
  ]) };
  const user = userEvent.setup();
  render(<WorkbenchShell session={session} api={api} location="/platform" />);
  await user.click(el('.sw-search-trigger'));
  expect(el('[role="dialog"] [cmdk-root]')).toBeTruthy();
  expect(el('[cmdk-list]').textContent).not.toContain('Settings');
  fireEvent.change(el('[role="combobox"]'), { target: { value: 'e' } });
  await waitFor(() => expect(el('[cmdk-list]').textContent).toContain('ZX-4500'));
  const labels = Array.from(document.querySelectorAll('.sw-result-label'), node => node.textContent);
  expect(labels).toEqual(expect.arrayContaining(['Entities', 'ZX-4500']));
  expect(labels).not.toContain('Other record');
  expect(labels).not.toContain('Event log');
  expect(labels).not.toContain('供应商采购实采底价：£ 17.50');
  await user.keyboard('{Escape}');
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

const items = ['First', 'Second'].map((label, index) => ({
  id: String(index), path: '/platform/' + index, label, count: 1,
}));
function keyboardShell() {
  const navigate = vi.fn();
  const value = { ...session, pending: { count: 2, items },
    domains: [{ ...session.domains[1]!, menus: items.map(item => ({ ...item, key: item.label })) }] };
  render(<WorkbenchShell session={value} api={{ save: vi.fn(), signOut: vi.fn(), search: async () => [] }}
    location="/platform" navigate={navigate} />);
  return { user: userEvent.setup(), navigate };
}

it('cycles pending links with arrows, restores focus on Escape and follows Enter through the shell', async () => {
  const { user, navigate } = keyboardShell();
  const trigger = el('.sw-inbox-trigger');
  trigger.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(document.activeElement).toBe(el('.sw-pending-list a')));
  await user.keyboard('{ArrowUp}');
  expect(document.activeElement?.textContent).toContain('Second');
  await user.keyboard('{ArrowDown}{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  await user.keyboard('{Enter}{ArrowDown}{Enter}');
  expect(navigate).toHaveBeenCalledWith('/platform/1');
});

it('moves through search results without a pointer and returns focus to the shortcut origin', async () => {
  const { user, navigate } = keyboardShell();
  const origin = el('.sw-sidebar-toggle');
  origin.focus();
  await user.keyboard('{Meta>}k{/Meta}');
  await waitFor(() => expect(document.activeElement).toBe(el('[cmdk-input]')));
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(origin));
  await user.keyboard('{Control>}k{/Control}');
  fireEvent.change(el('[cmdk-input]'), { target: { value: 'ontology' } });
  await waitFor(() => expect(el('[cmdk-item][aria-selected="true"]').textContent).toContain('First'));
  await user.keyboard('{ArrowDown}{ArrowUp}{ArrowDown}{Enter}');
  expect(navigate).toHaveBeenCalledWith('/platform/1');
});
