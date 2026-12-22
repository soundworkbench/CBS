// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Chapter, Table, Unit } from '../src/shared/panels';
import { ApiContext, planningApi } from '../src/client/api';
import { BudgetPanel } from '../src/client/panels/Budget';
import { EditableTable } from '../src/client/ui/editable-table';

vi.mock('ag-grid-react', () => ({
  AgGridReact: ({ rowData }: { rowData: object[] }) => <output>{JSON.stringify(rowData)}</output>,
}));

const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };
const table: Table = {
  index: 0,
  name: '费用包',
  columns: ['科目', '金额'],
  revision: 2,
  editable: true,
  free: true,
  options: {},
  rows: [{
    key: 't0',
    cells: ['测试科目', '200'],
    marks: [null, null],
    locked: [true, false],
    stored: [false, true],
    total: false,
    calculated: false,
    deletable: false,
    added: false,
  }],
};
const chapter: Chapter = {
  number: '5.7',
  title: '年度预算',
  group: '年度',
  status: '待填',
  tableCount: 1,
  deadline: null,
  guidance: '填写预算金额',
  tables: [table],
};

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;

const containers: HTMLElement[] = [];

function createBoundary() {
  const boundary = document.createElement('div');
  boundary.className = 'wb-plan-root';
  document.body.append(boundary);
  containers.push(boundary);
  return boundary;
}

afterEach(() => {
  cleanup();
  while (containers.length) containers.pop()?.remove();
});

function mount(element: React.ReactElement, data: Record<string, unknown> = {}) {
  const request = vi.fn(async ({ url }: { url: string }) => ({
    data: { data: data[url.split(':').at(-1)!] },
  }));
  return render(<ApiContext.Provider value={planningApi({ request })}>{element}</ApiContext.Provider>);
}

async function chooseOption(label: string, name: RegExp | string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  const option = await screen.findByRole('option', { name });
  fireEvent.pointerMove(option);
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}

it('restores focus to trigger button when TableEditor dialog closes via Escape (unselected and selected row)', async () => {
  const container = createBoundary();
  mount(<EditableTable table={table} unit={unit} chapter={chapter} container={container} onSaved={() => {}} />);

  const trigger = screen.getByRole('button', { name: '填写表格' });

  // Unselected row -> Escape
  trigger.focus();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);

  const dialog1 = await screen.findByRole('dialog', { name: '费用包' });
  fireEvent.keyDown(dialog1, { key: 'Escape' });

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '费用包' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  expect(document.activeElement).not.toBe(document.body);

  // Selected row -> Escape
  trigger.focus();
  fireEvent.click(trigger);

  const dialog2 = await screen.findByRole('dialog', { name: '费用包' });
  await chooseOption('选择行', /第 1 行/);
  const amountInput = await within(dialog2).findByRole('textbox', { name: '金额' });
  amountInput.focus();
  fireEvent.keyDown(amountInput, { key: 'Escape' });

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '费用包' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  expect(document.activeElement).not.toBe(document.body);
});

it('restores focus to trigger button when TableEditor dialog closes via Cancel button', async () => {
  const container = createBoundary();
  mount(<EditableTable table={table} unit={unit} chapter={chapter} container={container} onSaved={() => {}} />);

  const trigger = screen.getByRole('button', { name: '填写表格' });
  trigger.focus();
  expect(document.activeElement).toBe(trigger);
  fireEvent.click(trigger);

  const dialog = await screen.findByRole('dialog', { name: '费用包' });
  const cancelButton = within(dialog).getByRole('button', { name: '取消' });
  cancelButton.focus();
  fireEvent.click(cancelButton);

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: '费用包' })).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
  expect(document.activeElement).not.toBe(document.body);
});

it('restores focus to trigger button when Budget AiDownload dialog closes', async () => {
  const container = createBoundary();
  mount(<BudgetPanel unit={unit} params={new URLSearchParams()} path="/planning/budget" container={container} />, {
    budget: {
      sections: [chapter],
      versions: [],
      canSaveVersion: false,
      draftReviews: [],
      checks: [],
    },
    chapter,
  });

  const aiTrigger = await screen.findByRole('button', { name: 'AI 编制资料包' });

  // Close via Escape
  aiTrigger.focus();
  expect(document.activeElement).toBe(aiTrigger);
  fireEvent.click(aiTrigger);

  const dialog1 = await screen.findByRole('dialog', { name: 'AI 编制资料包' });
  fireEvent.keyDown(dialog1, { key: 'Escape' });

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'AI 编制资料包' })).toBeNull();
    expect(document.activeElement).toBe(aiTrigger);
  });
  expect(document.activeElement).not.toBe(document.body);

  // Close via Close button
  aiTrigger.focus();
  fireEvent.click(aiTrigger);

  const dialog2 = await screen.findByRole('dialog', { name: 'AI 编制资料包' });
  const closeButtons = within(dialog2).getAllByRole('button', { name: '关闭' });
  const footerClose = closeButtons[closeButtons.length - 1];
  footerClose.focus();
  fireEvent.click(footerClose);

  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'AI 编制资料包' })).toBeNull();
    expect(document.activeElement).toBe(aiTrigger);
  });
  expect(document.activeElement).not.toBe(document.body);
});
