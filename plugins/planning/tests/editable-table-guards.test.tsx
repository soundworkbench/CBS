// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Chapter, Table, Unit } from '../src/shared/panels';
import { ApiContext, planningApi } from '../src/client/api';
import { EditableTable, canUseInlineEditableTable } from '../src/client/ui/editable-table';

vi.mock('ag-grid-react', () => ({
  AgGridReact: ({ rowData, onRowDoubleClicked }: {
    rowData: { key: string; cells: string[] }[];
    onRowDoubleClicked?: (event: { data: { key: string; cells: string[] } }) => void;
  }) => (
    <div data-testid="mock-grid">
      {rowData.map((row) => (
        <button
          key={row.key}
          type="button"
          data-testid={`row-${row.key}`}
          onDoubleClick={() => onRowDoubleClicked?.({ data: row })}
        >
          {row.cells[0] || row.key}
        </button>
      ))}
    </div>
  ),
}));

const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };

function makeTable(): Table {
  return {
    index: 3,
    name: '重点研发费用包',
    columns: ['科目', '金额', '说明'],
    revision: 7,
    editable: true,
    free: true,
    options: {},
    rows: [
      {
        key: 'r1',
        cells: ['差旅费', '120', '一季度预估'],
        marks: [null, null, null],
        locked: [false, false, false],
        stored: [true, true, true],
        total: false,
        calculated: false,
        deletable: true,
        added: true,
      },
      {
        key: 'r2',
        cells: ['算力租赁', '360', '全年集群'],
        marks: [null, null, null],
        locked: [false, false, false],
        stored: [true, true, true],
        total: false,
        calculated: false,
        deletable: true,
        added: true,
      },
    ],
  };
}

function makeChapter(table: Table): Chapter {
  return {
    number: '5.7',
    title: '年度预算',
    group: '年度',
    status: '待填',
    tableCount: 1,
    deadline: null,
    guidance: '填写预算金额',
    tables: [table],
  };
}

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

async function chooseOption(label: string, name: RegExp | string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: label }), { key: 'ArrowDown' });
  const option = await screen.findByRole('option', { name });
  fireEvent.pointerMove(option);
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}

describe('EditableTable destructive delete & unsaved row-switch guards', () => {
  it('opens ConfirmDangerDialog on delete click without calling saveTable, and keeps editor open on cancel', async () => {
    const container = createBoundary();
    const table = makeTable();
    const request = vi.fn(async () => ({ data: { data: { ...table, revision: 8, rows: [table.rows[1]] } } }));

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} onSaved={() => {}} />
      </ApiContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '填写表格' }));
    const editorDialog = await screen.findByRole('dialog', { name: '重点研发费用包' });
    await chooseOption('选择行', /第 1 行/);

    // Enter unsaved edit to ensure cancel preserves editing state
    const amountInput = within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement;
    fireEvent.change(amountInput, { target: { value: '999' } });
    expect(amountInput.value).toBe('999');

    // Click "删除该行" -> must show ConfirmDangerDialog and NOT call saveTable
    fireEvent.click(within(editorDialog).getByRole('button', { name: '删除该行' }));

    const alertDialog = await screen.findByRole('alertdialog');
    expect(alertDialog.textContent).toContain('重点研发费用包');
    expect(alertDialog.textContent).toContain('第 1 行');
    expect(alertDialog.textContent).toContain('差旅费');
    expect(alertDialog.textContent).toContain('当前修订 7');
    expect(alertDialog.textContent).toContain('无法撤销');
    expect(request).toHaveBeenCalledTimes(0);

    // Click "取消" -> saveTable still 0, editor stays open with unsaved edits intact
    fireEvent.click(within(alertDialog).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(request).toHaveBeenCalledTimes(0);
    expect(screen.getByRole('dialog', { name: '重点研发费用包' })).toBeTruthy();
    expect((within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement).value).toBe('999');
  });

  it('calls saveTable exactly once on delete confirm with exact delete_row payload and revision, preventing double-submit', async () => {
    const container = createBoundary();
    const table = makeTable();
    let resolveSave!: (value: { data: { data: Table } }) => void;
    const savePromise = new Promise<{ data: { data: Table } }>((resolve) => {
      resolveSave = resolve;
    });
    const request = vi.fn(() => savePromise);
    const onSaved = vi.fn();

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} onSaved={onSaved} />
      </ApiContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '填写表格' }));
    const editorDialog = await screen.findByRole('dialog', { name: '重点研发费用包' });
    await chooseOption('选择行', /第 1 行/);

    fireEvent.click(within(editorDialog).getByRole('button', { name: '删除该行' }));
    const alertDialog = await screen.findByRole('alertdialog');
    const confirmBtn = within(alertDialog).getByRole('button', { name: /确认删除/ });

    // Rapid double click before promise resolves must only trigger one saveTable request
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'planningWorkbench:saveTable',
      method: 'post',
      data: {
        line: 'P1',
        section: '5.7',
        table: 3,
        revision: 7,
        edit: { operation: 'delete_row', row: 'r1' },
      },
    }));

    const updatedTable: Table = { ...table, revision: 8, rows: [table.rows[1]] };
    resolveSave({ data: { data: updatedTable } });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '重点研发费用包' })).toBeNull();
    });
    expect(onSaved).toHaveBeenCalledWith(updatedTable);
  });

  it('shows error alert without crashing when delete saveTable fails', async () => {
    const container = createBoundary();
    const table = makeTable();
    const request = vi.fn(async () => {
      throw new Error('修订号冲突，请刷新重试');
    });

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} onSaved={() => {}} />
      </ApiContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '填写表格' }));
    const editorDialog = await screen.findByRole('dialog', { name: '重点研发费用包' });
    await chooseOption('选择行', /第 1 行/);

    fireEvent.click(within(editorDialog).getByRole('button', { name: '删除该行' }));
    const alertDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(alertDialog).getByRole('button', { name: /确认删除/ }));

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(within(editorDialog).getByRole('alert').textContent).toContain('修订号冲突');
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('guards delete action in drawer editing mode (drawer && editing)', async () => {
    const container = createBoundary();
    const table = makeTable();
    const updatedTable: Table = { ...table, revision: 8, rows: [table.rows[1]] };
    const request = vi.fn(async () => ({ data: { data: updatedTable } }));

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} details onSaved={() => {}} />
      </ApiContext.Provider>,
    );

    // Double-click row in details mode -> opens detail drawer with shared PropertyGrid
    fireEvent.doubleClick(await screen.findByTestId('row-r1'));
    const detailDrawer = await screen.findByRole('dialog', { name: '重点研发费用包 · 行详情' });
    expect(detailDrawer.querySelector('[data-slot="property-grid"]')).toBeTruthy();
    expect(within(detailDrawer).getByText('差旅费')).toBeTruthy();
    const editRowBtn = within(detailDrawer).getByRole('button', { name: '编辑本行' });
    fireEvent.click(editRowBtn);

    // Click "删除该行" inside drawer editor -> opens ConfirmDangerDialog without calling saveTable
    const deleteBtn = await screen.findByRole('button', { name: '删除该行' });
    fireEvent.click(deleteBtn);

    const alertDialog = await screen.findByRole('alertdialog');
    expect(alertDialog.textContent).toContain('重点研发费用包');
    expect(alertDialog.textContent).toContain('第 1 行');
    expect(request).toHaveBeenCalledTimes(0);

    // Cancel keeps drawer open
    fireEvent.click(within(alertDialog).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(screen.getByRole('button', { name: '删除该行' })).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(0);

    // Confirm submits delete_row once with original revision
    fireEvent.click(screen.getByRole('button', { name: '删除该行' }));
    const alertDialog2 = await screen.findByRole('alertdialog');
    fireEvent.click(within(alertDialog2).getByRole('button', { name: /确认删除/ }));

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'planningWorkbench:saveTable',
      data: expect.objectContaining({
        revision: 7,
        edit: { operation: 'delete_row', row: 'r1' },
      }),
    }));
  });

  it('guards row switching when unsaved edits exist and switches directly when clean', async () => {
    const container = createBoundary();
    const table = makeTable();
    const request = vi.fn(async () => ({ data: { data: table } }));

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} onSaved={() => {}} />
      </ApiContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '填写表格' }));
    const editorDialog = await screen.findByRole('dialog', { name: '重点研发费用包' });

    // 1. Clean switch: no row -> row 1 -> row 2 -> row 1 without any confirm dialog
    await chooseOption('选择行', /第 1 行/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect((within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement).value).toBe('120');

    await chooseOption('选择行', /第 2 行/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect((within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement).value).toBe('360');

    // 2. Edit a cell on row 2 -> switch to row 1 -> must open ConfirmDangerDialog
    const amountInput = within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement;
    fireEvent.change(amountInput, { target: { value: '500' } });
    expect(amountInput.value).toBe('500');

    await chooseOption('选择行', /第 1 行/);
    const alertDialog = await screen.findByRole('alertdialog');
    expect(alertDialog.textContent).toContain('放弃未保存修改并切换行？');
    expect(alertDialog.textContent).toContain('1 处未保存修改');

    // 3. Click "继续编辑" -> stays on row 2 with unsaved input preserved
    fireEvent.click(within(alertDialog).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect((within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement).value).toBe('500');
    expect((within(editorDialog).getByRole('textbox', { name: '科目' }) as HTMLTextAreaElement).value).toBe('算力租赁');

    // 4. Switch again and click "放弃并切换" -> switches to row 1 and clears draft values
    await chooseOption('选择行', /第 1 行/);
    const alertDialog2 = await screen.findByRole('alertdialog');
    fireEvent.click(within(alertDialog2).getByRole('button', { name: /放弃并切换/ }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect((within(editorDialog).getByRole('textbox', { name: '科目' }) as HTMLTextAreaElement).value).toBe('差旅费');
    expect((within(editorDialog).getByRole('textbox', { name: '金额' }) as HTMLTextAreaElement).value).toBe('120');
    expect(request).toHaveBeenCalledTimes(0);
  });
});

describe('EditableTable shared InlineEditableTable & fallback gating', () => {
  it('renders InlineEditableTable for eligible lightweight tables and commits set_cells with current.revision on Enter', async () => {
    const container = createBoundary();
    const table = makeTable();
    const updatedTable: Table = {
      ...table,
      revision: 8,
      rows: [
        { ...table.rows[0], cells: ['差旅费', '185', '一季度预估'] },
        table.rows[1],
      ],
    };
    const request = vi.fn(async () => ({ data: { data: updatedTable } }));
    const onSaved = vi.fn();

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} onSaved={onSaved} />
      </ApiContext.Provider>,
    );

    const inlineTable = document.querySelector('[data-slot="inline-editable-table"]');
    expect(inlineTable).toBeTruthy();
    expect(screen.queryByTestId('mock-grid')).toBeNull();
    expect(screen.getByRole('button', { name: '添加行' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '填写表格' })).toBeTruthy();

    // Click cell button, edit numeric value, press Enter -> commits set_cells with revision 7
    const cellButton = screen.getByRole('button', { name: /r1 金额，120/ });
    fireEvent.click(cellButton);
    const input = await screen.findByRole('spinbutton', { name: 'r1 金额' });
    fireEvent.change(input, { target: { value: '185' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(1);
    });
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'planningWorkbench:saveTable',
      method: 'post',
      data: {
        line: 'P1',
        section: '5.7',
        table: 3,
        revision: 7,
        edit: {
          operation: 'set_cells',
          cells: [{ row: 'r1', col: 1, value: '185' }],
        },
      },
    }));
    expect(onSaved).toHaveBeenCalledWith(updatedTable);
  });

  it('retains draft and shows error when inline cell commit fails', async () => {
    const container = createBoundary();
    const table = makeTable();
    const request = vi.fn(async () => {
      throw new Error('修订号冲突');
    });

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} onSaved={() => {}} />
      </ApiContext.Provider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /r1 科目，差旅费/ }));
    const input = await screen.findByRole('textbox', { name: 'r1 科目' }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '会议费' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('保存失败，请重试')).toBeTruthy();
    });
    expect(input.value).toBe('会议费');
    expect(screen.getByText('修订号冲突')).toBeTruthy();
  });

  it('falls back to ChapterLedger for options, heterogeneous column locks, pending/total rows, or details mode', async () => {
    const base = makeTable();
    expect(canUseInlineEditableTable(base)).toBe(true);
    expect(canUseInlineEditableTable(base, true)).toBe(false);

    const withOptions: Table = { ...base, options: { 0: ['差旅费', '会议费'] } };
    expect(canUseInlineEditableTable(withOptions)).toBe(false);

    const withHeteroLock: Table = {
      ...base,
      rows: [
        { ...base.rows[0], locked: [true, false, false] },
        { ...base.rows[1], locked: [false, false, false] },
      ],
    };
    expect(canUseInlineEditableTable(withHeteroLock)).toBe(false);

    const withPending: Table = {
      ...base,
      rows: [
        { ...base.rows[0], marks: [{ source: 'assistant', pending: true, name: '助理建议', at: '2026-12-20T00:00:00.000Z' }, null, null] },
        base.rows[1],
      ],
    };
    expect(canUseInlineEditableTable(withPending)).toBe(false);

    const container = createBoundary();
    for (const [label, table, details] of [
      ['options', withOptions, false],
      ['hetero-lock', withHeteroLock, false],
      ['details', base, true],
    ] as const) {
      const { unmount } = render(
        <ApiContext.Provider value={planningApi({ request: vi.fn() })}>
          <EditableTable table={table} unit={unit} chapter={makeChapter(table)} container={container} details={details} onSaved={() => {}} />
        </ApiContext.Provider>,
      );
      expect(document.querySelector('[data-slot="inline-editable-table"]'), label).toBeNull();
      expect(await screen.findByTestId('mock-grid'), label).toBeTruthy();
      unmount();
    }
  });
});
