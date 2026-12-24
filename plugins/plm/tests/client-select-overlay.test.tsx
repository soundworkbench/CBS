// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RdSelect } from '../src/client/ui/RdSelect';
import { chooseOption } from './rd-select';
import { DetailDrawer } from '@soundworkbench/workbench-kit';
import { Overlay } from '../src/client/ui/Overlay';
import { injectWorkbenchStyles } from '../src/client/styles/injectStyles';

function Control() {
  return <RdSelect defaultValue="one" name="project" aria-label="项目"
    className="project-filter" style={{ minWidth: 140 }}
    options={[{ value: 'one', label: '项目一' }, { value: 'two', label: '项目二' }]} />;
}

function Sheet({ theme, close }: {theme: string; close: () => void}) {
  const [dirty, setDirty] = React.useState(false);
  React.useLayoutEffect(() => {
    document.body.setAttribute('data-theme', theme);
    return () => { document.body.removeAttribute('data-theme'); };
  }, [theme]);
  return <div className="sw-rd-root cry-rd-root"><div data-theme={theme}>
    <DetailDrawer
      open
      onOpenChange={(next) => { if (!next) close(); }}
      recordKey="demo"
      title="项目"
      dirty={dirty}
      nonModal
    >
      <input aria-label="草稿" onChange={() => setDirty(true)} />
      <Control />
    </DetailDrawer>
  </div></div>;
}

const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  injectWorkbenchStyles();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if (originalScroll) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', originalScroll);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  document.getElementById('swb-rd-workbench-styles')?.remove();
});

it.each(['light', 'dark'])('returns Escape to the drawer only after the %s list has closed', async theme => {
  const close = vi.fn();
  render(<Sheet theme={theme} close={close} />);
  fireEvent.change(screen.getByLabelText('草稿'), { target: { value: '修改' } });
  const trigger = screen.getByRole('combobox');
  expect(trigger.classList.contains('project-filter')).toBe(true);
  expect(trigger.style.minWidth).toBe('140px');
  expect(trigger.querySelector('svg')).toBeTruthy();
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  const list = await screen.findByRole('listbox');
  expect(list.closest('[data-theme]')?.getAttribute('data-theme')).toBe(theme);
  expect(list.closest('.sw-select[data-rd-select-portal]')).toBeTruthy();
  expect(list.closest('[role="dialog"]')).toBe(trigger.closest('[role="dialog"]'));
  expect(trigger.getAttribute('aria-controls')).toBe(list.id);
  expect(list.closest('[data-slot="detail-drawer-body"]')).toBeNull();
  await waitFor(() => expect(list.contains(document.activeElement)).toBe(true));
  expect(fireEvent.keyDown(document.activeElement!, { key: 'Tab' })).toBe(false);
  expect(list.contains(document.activeElement)).toBe(true);
  expect(list.querySelector('[role="option"] svg')).toBeTruthy();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(close).not.toHaveBeenCalled();
  expect(document.querySelector('[data-slot="detail-drawer-dirty-dialog"]')).toBeNull();
  fireEvent.keyDown(trigger, { key: 'Escape' });
  const dirtyDialog = await screen.findByRole('alertdialog');
  expect(dirtyDialog).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  expect((screen.getByLabelText('草稿') as HTMLInputElement).value).toBe('修改');
  fireEvent.click(screen.getByRole('button', { name: '放弃并关闭' }));
  expect(close).toHaveBeenCalledOnce();
});

it('ignores unrelated lists and removes the drawer listener on unmount', () => {
  const close = vi.fn();
  const { unmount } = render(<><div className="sw-select"><div data-slot="select-content" data-state="open" /></div>
    <Overlay drawer onRequestClose={close}><Control /></Overlay></>);
  const trigger = screen.getByRole('combobox');
  expect(fireEvent.keyDown(trigger, { key: 'ArrowLeft' })).toBe(true);
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  unmount();
  expect(fireEvent.keyDown(window, { key: 'Escape' })).toBe(true);
  expect(close).toHaveBeenCalledOnce();
});

it.each([true, false])('tracks accepted values once and allows a revert in a drawer with form=%s', async form => {
  const close = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const input = vi.fn();
  const change = vi.fn();
  render(<Overlay drawer protectChanges onRequestClose={close}>
    <button>起点</button>{form ? <form><Control /></form> : <Control />}
  </Overlay>);
  const dialog = screen.getByRole('dialog');
  dialog.addEventListener('input', input);
  dialog.addEventListener('change', change);
  const trigger = screen.getByRole('combobox');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  await screen.findByRole('listbox');
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(input).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(confirm).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  close.mockClear();
  await chooseOption(trigger, 'two');
  expect(trigger.getAttribute('data-value')).toBe('two');
  expect(input).toHaveBeenCalledTimes(form ? 0 : 1);
  expect(change).toHaveBeenCalledTimes(form ? 1 : 0);
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(confirm).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  await chooseOption(trigger, 'one');
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(fireEvent.keyDown(trigger, { key: 'Tab' })).toBe(false);
  expect(document.activeElement).toBe(screen.getByText('起点'));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledOnce();
});

it('keeps the outer drawer clean when its nested dialog changes', async () => {
  const close = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  function Nested() {
    const [open, setOpen] = React.useState(false);
    return <Overlay drawer protectChanges onRequestClose={close}>
      <button onClick={() => setOpen(true)}>编辑</button>
      {open && <Overlay protectChanges onRequestClose={() => setOpen(false)}><Control /></Overlay>}
    </Overlay>;
  }
  render(<Nested />);
  fireEvent.click(screen.getByText('编辑'));
  const trigger = screen.getByRole('combobox');
  await chooseOption(trigger, 'two');
  fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(confirm).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByText('编辑'), { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
  expect(confirm).toHaveBeenCalledOnce();
});
