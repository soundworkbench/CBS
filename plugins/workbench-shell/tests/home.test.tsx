// @vitest-environment jsdom
import React from 'react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  WorkbenchSidebarNav, WorkbenchTabs, WorkbenchPageHeader, WorkbenchEmpty, WorkbenchLoading,
  WorkbenchForbidden, WorkbenchError,
} from '@soundworkbench/workbench-kit';
import { el } from './dom';

it('keeps sibling disclosures independent with whole-row triggers, no group titles, text-only children and shared indicators', async () => {
  const user = userEvent.setup();
  const items = ['one', 'two'].map(key => ({
    key, label: key, path: '/' + key, group: 'Projects', icon: 'grid', alert: 'orange' as const,
    children: [{ key: key + '-child', label: 'Queue', path: '/' + key + '/queue', badge: 3, alert: 'red' as const }],
  }));
  const view = (location: string) => <WorkbenchSidebarNav items={items} label="Sections" location={location} />;
  const { rerender } = render(view('/one'));
  expect(el('.sw-nav-row svg').getAttribute('stroke-width')).toBe('1.75');
  expect(el('.sw-nav-row svg').getAttribute('width')).toBe('16');
  expect(document.querySelector('.sw-sidebar-nav h2')).toBeNull();
  expect(document.querySelectorAll('.sw-nav-children')).toHaveLength(2);
  expect(document.querySelectorAll('[aria-expanded="true"]')).toHaveLength(2);
  expect(document.querySelector('.sw-nav-children svg')).toBeNull();
  expect(el('.sw-nav-children .sw-badge').textContent).toBe('3');
  el('[data-alert="red"]');
  el('[data-alert="orange"]');
  await user.click(el('button.sw-nav-row[title="one"]'));
  expect(document.querySelectorAll('.sw-nav-children')).toHaveLength(1);
  await user.click(el('button.sw-nav-row[title="two"]'));
  expect(document.querySelectorAll('.sw-nav-children')).toHaveLength(0);
  await user.click(el('button.sw-nav-row[title="one"]'));
  expect(document.querySelectorAll('.sw-nav-children')).toHaveLength(1);
  await user.click(el('button.sw-nav-row[title="two"]'));
  expect(document.querySelectorAll('.sw-nav-children')).toHaveLength(2);
  await user.click(el('button.sw-nav-row[title="one"]'));
  expect(document.querySelectorAll('.sw-nav-children')).toHaveLength(1);
  rerender(view('/one/queue?case=one'));
  expect(el('.sw-nav-children [aria-current]').getAttribute('href')).toBe('/one/queue');
  expect(document.querySelectorAll('[aria-expanded="true"]')).toHaveLength(2);
});

it('provides keyboard tabs, page actions and accessible loading, empty, error and denied states', async () => {
  const user = userEvent.setup();
  const select = vi.fn(), retry = vi.fn();
  render(<>
    <WorkbenchPageHeader title="Cases" description="Records" actions={<button>New</button>} />
    <WorkbenchTabs label="Detail" items={[{ key: 'one', label: 'One' }, { key: 'two', label: 'Two' }]}
      value="one" onChange={select} />
    <WorkbenchLoading message="Loading" /><WorkbenchEmpty message="Empty" />
    <WorkbenchError message="Failed" retryLabel="Retry" onRetry={retry} />
    <WorkbenchForbidden message="Denied" />
  </>);
  expect(el('h1').textContent).toBe('Cases');
  el('[role="tab"][aria-selected="true"]').focus();
  await user.keyboard('{ArrowRight}');
  expect(select).toHaveBeenCalledWith('two');
  expect(document.activeElement?.textContent).toBe('Two');
  el('[aria-busy="true"] i');
  expect(el('.sw-empty').textContent).toBe('Empty');
  await user.click(el('.sw-error button'));
  expect(retry).toHaveBeenCalledOnce();
  expect(el('.sw-forbidden').textContent).toBe('Denied');
});

it('shares the page controls through the shell client and keeps actions outside the field grid', async () => {
  const { WorkbenchPageShell, WorkbenchFormCard, Label, Checkbox, Button, Input, Badge } = await import('../src/client');
  const user = userEvent.setup();
  render(<WorkbenchPageShell>
    <WorkbenchFormCard title="Details" actions={<Button>Save</Button>}>
      {Array.from({ length: 7 }, (_, i) => <div key={i}>
        <Label htmlFor={'field-' + i}>Field {i}</Label><Input id={'field-' + i} />
      </div>)}
      <Label><Checkbox />Publish</Label>
    </WorkbenchFormCard>
    <Badge>Draft</Badge>
  </WorkbenchPageShell>);
  expect(document.querySelectorAll('.sw-form-grid[data-columns="4"] > *')).toHaveLength(8);
  expect(el('.sw-form-actions button').getAttribute('type')).toBe('button');
  await user.click(el('.sw-form-grid > label'));
  expect((el('[data-slot="checkbox"]') as HTMLInputElement).checked).toBe(true);
  expect(el('[data-slot="badge"]').textContent).toBe('Draft');
});

it('uses a single selected trigger for a date range and supports keyboard navigation', async () => {
  function Range() {
    const [value, change] = React.useState('week');
    return <WorkbenchTabs label="Period" value={value} onChange={change}
      items={[{ key: 'week', label: 'This week' }, { key: 'month', label: 'This month' }]} />;
  }
  render(<Range />);
  const user = userEvent.setup();
  el('[role="tab"][aria-selected="true"]').focus();
  await user.keyboard('{End}');
  expect(el('[role="tab"][aria-selected="true"]').textContent).toBe('This month');
  expect(document.querySelectorAll('[role="tab"][tabindex="0"]')).toHaveLength(1);
  await user.keyboard('{Home}');
  expect(el('[role="tab"][aria-selected="true"]').textContent).toBe('This week');
});
