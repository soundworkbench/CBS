// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiContext, planningApi } from '../src/client/api';
import { Ledger } from '../src/client/ui/ledger';
import { AnnualViews } from '../src/client/panels/AnnualViews';
import { PlanningWorkbenchView } from '../src/client/Workbench';
import type { Unit } from '../src/shared/panels';

Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
});
Object.defineProperties(HTMLDialogElement.prototype, {
  showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
  close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
});
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
}
HTMLElement.prototype.scrollIntoView ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;

afterEach(cleanup);

async function chooseFacet(title: string, ...options: RegExp[]) {
  fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + title), expanded: false }));
  const menu = await screen.findByRole('dialog', { name: title });
  for (const name of options) fireEvent.click(within(menu).getByRole('option', { name }));
  fireEvent.keyDown(menu, { key: 'Escape' });
  await waitFor(() => expect(menu.isConnected).toBe(false));
}

async function toggleDisplayColumn(name: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: /显示/ }), { key: 'Enter' });
  const item = await screen.findByRole('menuitemcheckbox', { name });
  const before = item.getAttribute('aria-checked');
  fireEvent.click(item);
  expect(item.getAttribute('aria-checked')).toBe(before === 'true' ? 'false' : 'true');
  fireEvent.keyDown(item, { key: 'Escape' });
  await waitFor(() => expect(item.isConnected).toBe(false));
}

describe('Ledger CollectionView migration (P29 / P28)', () => {
  type SampleRow = { id: string; title: string; owner: string; status: string; amount: number };

  const sampleRows: SampleRow[] = [
    { id: 'r1', title: '收入目标', owner: '销售部', status: '已完成', amount: 120 },
    { id: 'r2', title: '费用预算', owner: '财务部', status: '', amount: 80 },
    { id: 'r3', title: '研发里程碑', owner: '研发部', status: '待确认', amount: 200 },
  ];

  it('renders CollectionView in list mode with search, pinned facet including empty value, and column visibility', async () => {
    const { container } = render(
      <Ledger<SampleRow>
        label="待协同章节"
        rows={sampleRows}
        rowKey={(row) => row.id}
        facet={{ label: '状态', value: (row) => row.status }}
        columns={[
          { key: 'title', header: '章节', cell: (row) => row.title },
          { key: 'owner', header: '责任部门', accessor: (row) => '负责:' + row.owner, cell: (row) => row.owner },
          { key: 'status', header: '状态', hideable: false, cell: (row) => row.status || '—' },
          { key: 'amount', header: '金额', align: 'right', accessor: (row) => row.amount, cell: (row) => String(row.amount) },
        ]}
      />,
    );

    const cv = container.querySelector<HTMLElement>('[data-slot="collection-view"]');
    expect(cv).toBeTruthy();
    expect(cv?.dataset.mode).toBe('list');
    // Single-mode CollectionView does not render a view-mode switcher
    expect(screen.queryByRole('radiogroup', { name: '视图切换' })).toBeNull();

    const table = within(screen.getByRole('table', { name: '待协同章节' }));
    expect(table.getByRole('columnheader', { name: '金额' }).getAttribute('align')).toBe('right');

    // Search matches both direct key and accessor values
    const searchbox = screen.getByRole('searchbox', { name: '搜索待协同章节' });
    fireEvent.change(searchbox, { target: { value: '负责:财务部' } });
    expect(table.getByText('费用预算')).toBeTruthy();
    expect(table.queryByText('收入目标')).toBeNull();
    expect(table.queryByText('研发里程碑')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(table.getByText('收入目标')).toBeTruthy();

    // Pinned facet supports empty values labeled as 「未填写」
    await chooseFacet('状态', /^未填写/);
    expect(table.getByText('费用预算')).toBeTruthy();
    expect(table.queryByText('收入目标')).toBeNull();
    expect(table.queryByText('研发里程碑')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    expect(table.getByText('收入目标')).toBeTruthy();
    expect(table.getByText('研发里程碑')).toBeTruthy();

    // Column visibility: first column & hideable:false column are locked; other columns toggle cleanly
    fireEvent.keyDown(screen.getByRole('button', { name: /显示/ }), { key: 'Enter' });
    expect((await screen.findByRole('menuitemcheckbox', { name: '章节' })).getAttribute('aria-disabled')).toBe('true');
    const statusCol = screen.getByRole('menuitemcheckbox', { name: '状态' });
    expect(statusCol.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitemcheckbox', { name: '责任部门' }).getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.keyDown(statusCol, { key: 'Escape' });
    await waitFor(() => expect(statusCol.isConnected).toBe(false));

    await toggleDisplayColumn('责任部门');
    expect(table.queryByText('销售部')).toBeNull();
    await toggleDisplayColumn('责任部门');
    expect(table.getByText('销售部')).toBeTruthy();
  });

  it('locks columns when a Ledger has <= 2 columns (e.g. support materials) and omits standalone column toggle', async () => {
    const request = vi.fn(async ({ url }: { url: string }) => ({
      data: {
        data: url.endsWith(':annualMaterials')
          ? [
              { id: 'doc-1', title: '填报手册', kind: 'document', updatedAt: '2026-01-01T00:00:00Z' },
              { id: 'fnd-1', title: '产品家底', kind: 'foundation', updatedAt: '2026-01-02T00:00:00Z' },
            ]
          : null,
      },
    }));

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <AnnualViews container={document.body} params={new URLSearchParams('tab=materials')} />
      </ApiContext.Provider>,
    );

    const table = within(await screen.findByRole('table', { name: '支撑资料' }));
    expect(table.getByText('填报手册')).toBeTruthy();
    expect(table.getByText('产品家底')).toBeTruthy();
    // No standalone "显示列" button
    expect(screen.queryByRole('button', { name: '显示列' })).toBeNull();

    // Under CollectionView DisplayMenu, both columns in a 2-column table are locked
    fireEvent.keyDown(screen.getByRole('button', { name: /显示/ }), { key: 'Enter' });
    expect((await screen.findByRole('menuitemcheckbox', { name: '资料名称' })).getAttribute('aria-disabled')).toBe('true');
    const kindCol = screen.getByRole('menuitemcheckbox', { name: '类型' });
    expect(kindCol.getAttribute('aria-disabled')).toBe('true');
    fireEvent.keyDown(kindCol, { key: 'Escape' });
  });
});

describe('Target comparison static table (P26)', () => {
  const lineA: Unit = { id: 'P1', name: '甲产线', scope: 'product_line' };
  const lineB: Unit = { id: 'P2', name: '乙产线', scope: 'product_line' };

  it('renders a static WorkbenchDataTable without search/facet/column-toggle chrome and right-aligns numeric columns', async () => {
    const request = vi.fn(async ({ url }: { url: string }) => ({
      data: {
        data: url.endsWith(':targetComparison')
          ? {
              lines: [lineA, lineB],
              rows: [
                {
                  year: 2027, tier: '达标',
                  company: { amount: 100, prefill: true },
                  values: [{ amount: 60, prefill: false }, { amount: 45, prefill: false }],
                  total: { amount: 105, prefill: false },
                  difference: { amount: 5, prefill: false },
                },
                {
                  year: 2027, tier: '挑战',
                  company: { amount: 130, prefill: false },
                  values: [{ amount: 70, prefill: false }, { amount: 50, prefill: false }],
                  total: { amount: 120, prefill: false },
                  difference: { amount: -10, prefill: false },
                },
              ],
            }
          : null,
      },
    }));

    render(
      <ApiContext.Provider value={planningApi({ request })}>
        <AnnualViews container={document.body} params={new URLSearchParams('tab=comparison')} />
      </ApiContext.Provider>,
    );

    const tableEl = await screen.findByRole('table', { name: '达标与挑战目标对照' });
    const table = within(tableEl);

    // No searchbox, no facet filter, no column toggle, no pagination
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: /^情景/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /显示/ })).toBeNull();
    expect(screen.queryByRole('navigation', { name: /分页/ })).toBeNull();

    // Non-numeric headers do not force right alignment
    expect(table.getByRole('columnheader', { name: '年度' }).getAttribute('align')).toBeNull();
    expect(table.getByRole('columnheader', { name: '情景' }).getAttribute('align')).toBeNull();

    // Numeric column headers and cells are explicitly right-aligned
    for (const heading of ['公司目标', '甲产线', '乙产线', '产线合计', '差额']) {
      expect(table.getByRole('columnheader', { name: heading }).getAttribute('align')).toBe('right');
    }
    const firstDataRow = tableEl.querySelectorAll('tbody tr')[0];
    const cells = Array.from(firstDataRow.querySelectorAll('td'));
    expect(cells.map((cell) => cell.getAttribute('align'))).toEqual([null, null, 'right', 'right', 'right', 'right', 'right']);
  });
});

describe('Annual review queue static table (P39)', () => {
  it('renders without redundant search/column-toggle/pagination and displays real queue columns', async () => {
    const unit: Unit = { id: 'P1', name: '甲线', scope: 'product_line' };
    const data: Record<string, unknown> = {
      units: [unit],
      annualQueue: [
        { line: 'P1', name: '甲线' },
        { line: 'CO', name: '公司总览' },
      ],
      budget: { sections: [], checks: [], draftReviews: [], versions: [], canSaveVersion: false },
    };
    const client = {
      request: vi.fn(async ({ url }: { url: string }) => ({
        data: { data: data[url.split(':').at(-1)!] },
      })),
    };

    render(
      <div className="sw-shell-root">
        <PlanningWorkbenchView
          client={client}
          location={{ pathname: '/planning/budget', search: '?status=review', hash: '' }}
        />
      </div>,
    );

    const queueTable = await screen.findByRole('table', { name: '年度评审队列' });
    const table = within(queueTable);

    // No redundant search, column toggle, or pagination on the review queue card
    const card = queueTable.closest('[data-slot="card"]') as HTMLElement;
    expect(within(card).queryByRole('searchbox')).toBeNull();
    expect(within(card).queryByRole('button', { name: /显示/ })).toBeNull();
    expect(within(card).queryByRole('navigation', { name: /分页/ })).toBeNull();

    // Displays real fields: 规划单元 (linked) and 单元编号
    expect(table.getByRole('columnheader', { name: '规划单元' })).toBeTruthy();
    expect(table.getByRole('columnheader', { name: '单元编号' })).toBeTruthy();
    expect(table.getByRole('link', { name: '甲线' }).getAttribute('href')).toBe('/planning/annual/P1');
    expect(table.getByText('P1')).toBeTruthy();
    expect(table.getByRole('link', { name: '公司总览' }).getAttribute('href')).toBe('/planning/annual/CO');
    expect(table.getByText('CO')).toBeTruthy();
  });
});
