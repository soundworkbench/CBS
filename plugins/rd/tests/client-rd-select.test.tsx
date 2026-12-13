// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RdSelect } from '../src/client/ui/RdSelect';
import { chooseOption, openSelect } from './rd-select';

const options = [
  { value: '', label: '全部' },
  { value: 0, label: '零' },
  { value: 1, label: '禁用', disabled: true },
  { value: 2, label: '二' },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('RdSelect', () => {
  it('submits raw values, keeps empty required fields invalid and resets to the default', async () => {
    const submit = vi.fn();
    render(
      <form onSubmit={e => { e.preventDefault(); submit(new FormData(e.currentTarget).get('level')); }}>
        <label htmlFor="level">等级</label>
        <RdSelect id="level" name="level" options={options} required defaultValue={0} aria-describedby="help" />
        <span id="help">选择等级</span>
        <button type="reset">重置</button>
        <button>保存</button>
      </form>,
    );
    const trigger = screen.getByRole('combobox', { name: '等级' });
    const save = screen.getByRole('button', { name: '保存' });
    expect(trigger.getAttribute('aria-describedby')).toBe('help');
    expect(trigger.getAttribute('aria-required')).toBe('true');
    expect(trigger.textContent).toBe('零');
    await chooseOption(trigger, '');
    expect(trigger.textContent).toBe('全部');
    fireEvent.click(save);
    expect(submit).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    await chooseOption(trigger, '2');
    fireEvent.click(save);
    expect(submit).toHaveBeenLastCalledWith('2');
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    expect(trigger.textContent).toBe('零');
    fireEvent.click(save);
    expect(submit).toHaveBeenLastCalledWith('0');
  });

  it('reconciles late options and group labels without manufacturing changes or accepting disabled items', async () => {
    const change = vi.fn();
    const props = { 'aria-label': '阶段', onValueChange: change, value: 2 };
    const { rerender } = render(<RdSelect {...props} options={[]} />);
    const trigger = screen.getByRole('combobox', { name: '阶段' });
    rerender(<RdSelect {...props} options={[{ group: '预研', options }]} />);
    expect(trigger.textContent).toBe('二');
    const items = await openSelect(trigger);
    expect(screen.getByRole('group', { name: '预研' })).toBeTruthy();
    fireEvent.click(items[2]);
    expect(change).not.toHaveBeenCalled();
    fireEvent.click(items[0]);
    expect(change).toHaveBeenCalledExactlyOnceWith('');
    expect(trigger.textContent).toBe('二');
    rerender(<RdSelect {...props} disabled options={options} />);
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  function nestedField() {
    const onClose = vi.fn();
    const onInput = vi.fn();
    render(
      <div role="dialog" aria-label="外层">
        <div role="dialog" aria-label="详情抽屉" data-theme="dark"
          style={{ transform: 'translate3d(0,0,0)', backdropFilter: 'blur(28px)' }}
          onKeyDown={e => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); }}
          onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
          <div className="cs-sheet-body" style={{ overflowY: 'auto' }} onInput={onInput}>
            <RdSelect aria-label="目标" defaultValue={0} options={options} />
          </div>
          <button>其他操作</button>
        </div>
      </div>,
    );
    const trigger = screen.getByRole('combobox', { name: '目标' });
    const sibling = screen.getByRole('button', { name: '其他操作' });
    const dialog = screen.getByRole('dialog', { name: '详情抽屉' });
    return { trigger, sibling, dialog, onClose, onInput };
  }

  it('mounts in the nearest drawer outside the scroller and returns focus on Escape and confirmation', async () => {
    const { trigger, dialog, onClose, onInput } = nestedField();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const list = await screen.findByRole('listbox');
    expect(list.closest('[data-rd-select-portal]')?.parentElement).toBe(dialog);
    expect(list.closest('.cs-sheet-body')).toBeNull();
    expect(list.closest('[data-theme]')?.getAttribute('data-theme')).toBe('dark');
    expect(list.id).toBe(trigger.getAttribute('aria-controls'));
    expect(list.style.minWidth).toContain('--radix-select-content-available-width');
    expect(list.style.maxHeight).toContain('--radix-select-content-available-height');
    expect(list.querySelector<HTMLElement>('[data-radix-select-viewport]')?.style.overflowY).toBe('auto');
    const current = screen.getByRole('option', { name: '零' });
    await waitFor(() => expect(document.activeElement).toBe(current));
    fireEvent.keyDown(current, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(onClose).not.toHaveBeenCalled();
    expect(onInput).not.toHaveBeenCalled();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('option', { name: '零' })));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('option', { name: '二' })));
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(trigger.textContent).toBe('二');
    expect(onInput).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves focus on the next control when an outside pointer dismisses the list', async () => {
    const { trigger, sibling, onClose, onInput } = nestedField();
    await openSelect(trigger);
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('option'));
    fireEvent.pointerDown(sibling, { pointerType: 'mouse', button: 0 });
    // jsdom has no native pointer focus transfer.
    sibling.focus();
    fireEvent.pointerUp(sibling);
    fireEvent.click(sibling);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.activeElement).toBe(sibling);
    expect(onInput).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(trigger.textContent).toBe('零');
  });
});
