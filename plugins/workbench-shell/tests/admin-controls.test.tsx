// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterMenu, type Opt } from '../src/client/AdminControls';

afterEach(() => {
  cleanup();
});

const OPTIONS: readonly Opt[] = [
  ['', '全部工作台'],
  ['rd', '产品研发'],
  ['crm', '销售管理'],
];

describe('AdminControls FilterMenu keyboard focus restoration', () => {
  it('restores focus to the trigger button when closed with Escape', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<FilterMenu label="按工作台筛选" value="" options={OPTIONS} onChange={onChange} />);

    const trigger = screen.getByRole('button', { name: '按工作台筛选' });
    await user.click(trigger);
    const option = screen.getByRole('option', { name: '产品研发' });
    option.focus();
    expect(document.activeElement).toBe(option);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: '按工作台筛选' })).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('restores focus to the trigger button when closed by selecting an option', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [value, setValue] = useState('');
      return <FilterMenu label="按工作台筛选" value={value} options={OPTIONS} onChange={setValue} />;
    }
    render(<Harness />);

    const trigger = screen.getByRole('button', { name: '按工作台筛选' });
    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: '销售管理' }));

    expect(screen.queryByRole('listbox', { name: '按工作台筛选' })).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('销售管理');
    expect(document.activeElement).toBe(trigger);
  });

  it('does not steal focus back when closed by clicking outside', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <FilterMenu label="按工作台筛选" value="" options={OPTIONS} onChange={() => undefined} />
        <button type="button">外部按钮</button>
      </div>,
    );

    const trigger = screen.getByRole('button', { name: '按工作台筛选' });
    const outside = screen.getByRole('button', { name: '外部按钮' });
    await user.click(trigger);
    expect(screen.getByRole('listbox', { name: '按工作台筛选' })).toBeTruthy();

    await user.click(outside);
    expect(screen.queryByRole('listbox', { name: '按工作台筛选' })).toBeNull();
    expect(document.activeElement).toBe(outside);
  });
});
