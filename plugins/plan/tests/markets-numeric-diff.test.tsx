// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ColDef } from 'ag-grid-community';
import type { AnnualHistory, MarketCell, Table, Unit } from '../src/shared/panels';
import { ApiContext, planningApi } from '../src/client/api';
import { MarketsPanel } from '../src/client/panels/Markets';
import { GrowthPanel } from '../src/client/panels/Growth';
import { AnnualWorkspace } from '../src/client/panels/AnnualWorkspace';
import { ChapterGrid } from '../src/client/ui/grid';

let capturedColumns: ColDef[] = [];

vi.mock('ag-grid-react', () => ({
  AgGridReact: ({ columnDefs }: { columnDefs: ColDef[] }) => {
    capturedColumns = columnDefs;
    return <output data-testid="mock-ag-grid">{columnDefs.map((col) => col.headerName).join(',')}</output>;
  },
}));

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;

afterEach(() => {
  cleanup();
  capturedColumns = [];
});

function mount(element: React.ReactElement, data: Record<string, unknown>) {
  const request = vi.fn(async ({ url, params }: { url: string; params?: { level?: number } }) => {
    const action = url.split(':').at(-1)!;
    const key = action === 'marketCells' ? 'marketCells' + params?.level : action;
    return { data: { data: data[key] } };
  });
  return render(<ApiContext.Provider value={planningApi({ request })}>{element}</ApiContext.Provider>);
}

it('switches market measures by clicking stat cards without rendering duplicate measure tabs', async () => {
  const cell: MarketCell = {
    cell_key: 'A|I',
    application_id: 'A',
    application_name: '工业检测',
    industry_id: 'I',
    industry_name: '汽车',
    global_market_size_yi: 12,
    serviceable_market_size_yi: 5,
    our_revenue_2025_yi: 1.5,
    competitor_revenue_allocated_yi: 4,
    competitor_count: 5,
    coverage_gap: true,
    our_solutions_on_sale: 0,
    our_solutions_planned: 1,
  };
  const boundary = document.createElement('div');
  boundary.className = 'wb-plan-root';
  document.body.append(boundary);
  try {
    const { container } = mount(<MarketsPanel container={boundary} />, {
      marketCells1: { rows: [cell] },
      marketCells2: { rows: [] },
      marketDetail: { ...cell, solutions: [], competitors: [] },
    });

    const globalCard = await screen.findByRole('button', { name: /全球规模/ });
    const serviceableCard = screen.getByRole('button', { name: /可服务规模/ });
    const competitorCard = screen.getByRole('button', { name: /竞品营收（D 级分摊）/ });

    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(globalCard.getAttribute('aria-pressed')).toBe('true');
    expect(globalCard.dataset.active).toBe('true');
    expect(serviceableCard.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('tfoot td:last-child')?.textContent).toBe('12');

    fireEvent.click(serviceableCard);
    expect(serviceableCard.getAttribute('aria-pressed')).toBe('true');
    expect(serviceableCard.dataset.active).toBe('true');
    expect(globalCard.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('tfoot td:last-child')?.textContent).toBe('5');

    fireEvent.click(competitorCard);
    expect(competitorCard.getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('tfoot td:last-child')?.textContent).toBe('4');

    fireEvent.click(screen.getByRole('button', { name: /工业检测 × 汽车 · 4 亿元/ }));
    const drawer = await screen.findByRole('dialog', { name: '工业检测 × 汽车' });
    expect(within(drawer).getByText('竞品营收（D 级分摊）')).toBeTruthy();
  } finally {
    cleanup();
    boundary.remove();
  }
});

it('right-aligns numeric columns in static chapter tables and marks growth reconciliation numeric columns', async () => {
  const staticTable: Table = {
    index: 0,
    name: '财务目标',
    columns: ['指标名称', '2027', '预算金额（万元）', '说明'],
    revision: 1,
    editable: false,
    free: false,
    options: {},
    rows: [
      {
        key: 'r0',
        cells: ['营业收入', '1200', '350', '达标口径'],
        marks: [null, null, null, null],
        locked: [true, true, true, true],
        stored: [false, false, false, false],
        total: false,
        calculated: false,
        deletable: false,
        added: false,
      },
    ],
  };
  const { unmount } = render(<ChapterGrid table={staticTable} name="财务目标" />);
  const tableEl = screen.getByRole('table', { name: '财务目标' });
  const headers = within(tableEl).getAllByRole('columnheader');
  const cells = within(tableEl).getAllByRole('cell');

  expect(headers.map((th) => th.getAttribute('align'))).toEqual([null, 'right', 'right', null]);
  expect(cells.map((td) => td.getAttribute('align'))).toEqual([null, 'right', 'right', null]);
  unmount();

  const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };
  mount(<GrowthPanel unit={unit} />, {
    growth: {
      reconciliation: [{ line: 'P1', name: '甲线', year: 2027, forecast: 85, target: 100, difference: -15 }],
      sections: [],
    },
  });
  await screen.findByTestId('mock-ag-grid');
  await waitFor(() => expect(capturedColumns.length).toBe(5));

  const byField = Object.fromEntries(capturedColumns.map((col) => [col.field, col.type]));
  expect(byField).toEqual({
    name: undefined,
    year: 'numericColumn',
    forecast: 'numericColumn',
    target: 'numericColumn',
    difference: 'numericColumn',
  });
});

it('renders annual workspace history diffs as structured field transitions without raw JSON', async () => {
  const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };
  const budgetTable: Table = {
    index: 0,
    name: '费用包',
    columns: ['科目', '金额（万元）', '备注'],
    revision: 3,
    editable: true,
    free: true,
    options: {},
    rows: [
      {
        key: 't0',
        cells: ['研发投入', '350', '新增样机'],
        marks: [null, null, null],
        locked: [true, false, false],
        stored: [false, true, true],
        total: false,
        calculated: false,
        deletable: false,
        added: false,
      },
    ],
  };
  const chapter = {
    number: '5.7',
    title: '年度预算',
    group: '年度经营',
    status: '待填',
    tableCount: 1,
    deadline: null,
    guidance: '',
    tables: [budgetTable],
  };
  const historyItems: AnnualHistory[] = [
    {
      id: 'table:1',
      at: '2026-12-20T08:00:00.000Z',
      kind: 'table',
      actor: '张工',
      operation: 'set_cells',
      table: 0,
      revision: '3',
      before: { t0: { key: 't0', cells: { '1': { v: '200' }, '2': { v: '' } } } },
      after: { t0: { key: 't0', cells: { '1': { v: '350' }, '2': { v: '新增样机' } } } },
    },
    {
      id: 'table:2',
      at: '2026-12-20T08:05:00.000Z',
      kind: 'table',
      actor: '张工',
      operation: 'add_row',
      table: 0,
      revision: '4',
      before: { n1: null },
      after: { n1: { key: 'n1', cells: {} } },
    },
    {
      id: 'table:3',
      at: '2026-12-20T08:10:00.000Z',
      kind: 'table',
      actor: '张工',
      operation: 'delete_row',
      table: 0,
      revision: '5',
      before: { n2: { key: 'n2', cells: { '0': { v: '差旅费' }, '1': { v: '20' } } } },
      after: { n2: { key: 'n2', deleted: true, cells: { '0': { v: '差旅费' }, '1': { v: '20' } } } },
    },
    {
      id: 'section:4',
      at: '2026-12-20T08:15:00.000Z',
      kind: 'section',
      actor: '李总',
      operation: 'confirm_section',
      table: null,
      revision: '6',
      before: { status: '待填' },
      after: { status: '已确认' },
    },
  ];

  const boundary = document.createElement('div');
  boundary.className = 'wb-plan-root';
  document.body.append(boundary);
  try {
    mount(<AnnualWorkspace line="P1" requested="5.7" container={boundary} />, {
      annualWorkspace: { unit, owner: '测试负责人', sections: [chapter], draftCount: 0 },
      annualState: { status: 'draft', version: 0, canSubmit: false },
      chapter,
      annualHistory: { items: historyItems, more: false, pageSize: 20 },
    });

    fireEvent.click(await screen.findByRole('button', { name: '记录' }));
    const dialog = await screen.findByRole('dialog', { name: '记录 · 年度预算' });
    await within(dialog).findByText(/编辑单元格/);

    expect(dialog.querySelector('pre')).toBeNull();
    const diffLists = [...dialog.querySelectorAll('[data-slot="field-diff-list"]')];
    expect(diffLists.length).toBe(3);

    const entryRows = [...dialog.querySelectorAll('[data-slot="field-diff-entry"]')].map((el) => ({
      kind: el.getAttribute('data-kind'),
      field: el.querySelector('.sw-rc-diff-field')?.textContent,
      before: el.querySelector('del')?.textContent ?? null,
      after: el.querySelector('ins')?.textContent ?? null,
    }));
    expect(entryRows).toEqual(expect.arrayContaining([
      { kind: 'changed', field: '金额（万元）', before: '200', after: '350' },
      { kind: 'added', field: '备注', before: null, after: '新增样机' },
      { kind: 'removed', field: '科目', before: '差旅费', after: null },
      { kind: 'changed', field: '状态', before: '待填', after: '已确认' },
    ]));

    const diffText = [...dialog.querySelectorAll('.plan-change-values')].map((el) => el.textContent).join('\n');
    expect(diffText).toContain('新增空白行（n1）');
    expect(diffText).toContain('删除行（差旅费）');
    expect(diffText).not.toContain('{');
    expect(diffText).not.toContain('}');
  } finally {
    cleanup();
    boundary.remove();
  }
});
