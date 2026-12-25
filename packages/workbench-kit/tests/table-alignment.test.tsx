// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  Button, CollectionView, ComparisonMatrix, HierarchyTreeTable, InlineEditableTable, Table, TableHead, TableHeader,
  TableRow, WorkbenchDataTable,
} from '../src'
import { CollectionSample } from '../lab/Collection'
import { ShowcaseContext } from '../lab/Sample'

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

interface Item { id: string; name: string; price: number; quantity: number }
const items: Item[] = [
  { id: 'a', name: '甲', price: 860, quantity: 31 },
  { id: 'b', name: '乙', price: 120, quantity: 4 },
]

/** Alignment of the heading followed by that of every body cell below it. */
function column(name: string) {
  const heading = screen.getAllByRole<HTMLTableCellElement>('columnheader').find(cell => cell.textContent === name)!
  const rows = Array.from(heading.closest('table')!.tBodies).flatMap(body => Array.from(body.rows))
  return { heading, align: [heading, ...rows.map(row => row.cells[heading.cellIndex]!)].map(cell => cell.getAttribute('align')) }
}
function expectNumeric(name: string, count: number) {
  const { heading, align } = column(name)
  expect(align).toEqual(Array(count + 1).fill('right'))
  expect(heading.hasAttribute('data-hang-end')).toBe(name.endsWith('）'))
}

it('aligns the numeric headings of the tree table with their numbers and hangs the closing bracket', () => {
  render(<HierarchyTreeTable nodes={items.map(item => ({ id: item.id, title: item.name, data: item }))} columns={[
    { key: 'price', label: '单价（元）', value: item => item.price },
    { key: 'quantity', label: '数量', value: item => item.quantity },
    { key: 'note', label: '备注（选填）', render: item => item.name },
  ]} />)
  expectNumeric('单价（元）', 2)
  expectNumeric('数量', 2)
  const note = column('备注（选填）')
  expect(note.align).toEqual([null, null, null])
  expect(note.heading.hasAttribute('data-hang-end')).toBe(false)
})

it('aligns all numeric columns of the collection tree mode', async () => {
  let capturedCols: Array<{ headerName?: string; type?: string; cellClass?: string; headerClass?: string }> = []
  const community = { AllCommunityModule: {}, themeQuartz: { withParams: (params: object) => params } }
  const AgGridReact = (props: { columnDefs?: typeof capturedCols }) => {
    capturedCols = props.columnDefs ?? []
    return <div role="grid" />
  }
  vi.stubGlobal('requirejs', ([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact } : community))
  try {
    render(<ShowcaseContext.Provider value={{
      page: 'collection', standalone: false, scene: 'normal', setScene() {}, retry() {}, open() {},
      getParam: key => key === 'view' ? 'tree' : null, setParam() {},
    }}>
      <CollectionSample />
    </ShowcaseContext.Provider>)
    expect(await screen.findByRole('grid')).toBeTruthy()
    for (const name of ['预算（万元）', '投入（人）']) {
      const col = capturedCols.find(entry => entry.headerName === name)
      expect(col?.type).toBe('rightAligned')
      expect(col?.cellClass).toBe('sw-cv-grid-cell-right')
      expect(col?.headerClass).toBe('sw-cv-grid-header-right')
    }
  } finally {
    vi.unstubAllGlobals()
  }
})

it('aligns collection headings with their cells', () => {
  render(<CollectionView<Item> label="物料" items={items} getItemId={item => item.id} tableEngine="native" columns={[
    { key: 'name', label: '名称' }, { key: 'price', label: '单价（元）', align: 'right' },
    { key: 'quantity', label: '数量', align: 'right' },
  ]} />)
  expectNumeric('单价（元）', 2)
  expectNumeric('数量', 2)
})

it('aligns sortable data table headings, ignoring the trailing sort icon', () => {
  render(<WorkbenchDataTable label="物料" rows={items} rowKey={item => item.id} columns={[
    { key: 'name', header: '名称', cell: item => item.name },
    { key: 'price', header: '单价（元）', cell: item => item.price, sortable: true, align: 'right' },
  ]} />)
  expectNumeric('单价（元）', 2)
  expect(within(column('单价（元）').heading).getByRole('button').lastElementChild?.tagName).toBe('svg')
  expect(column('名称').align).toEqual([null, null, null])
})

it('hangs the unit bracket of editable number columns', () => {
  render(<InlineEditableTable rows={[{ id: 'a', values: { hours: 8 } }]}
    columns={[{ key: 'hours', label: '工时', inputType: 'number', unit: '小时' }]} />)
  expectNumeric('工时（小时）', 1)
})

it('aligns a comparison heading only when its whole column agrees', () => {
  const columns = [{ id: 'a', label: '方案（一）' }, { id: 'b', label: '方案二', badge: <b>推荐</b> }]
  const number = { id: 'gain', label: '增益', align: 'right' as const, cells: { a: 1, b: 2 } }
  const { rerender } = render(<ComparisonMatrix columns={columns} rows={[number]} />)
  expect(column('方案（一）').align).toEqual(['right', 'right'])
  expect(column('方案（一）').heading.hasAttribute('data-hang-end')).toBe(true)
  expect(column('方案二推荐').align).toEqual(['right', 'right'])
  rerender(<ComparisonMatrix columns={columns} rows={[number, { id: 'port', label: '接口', cells: { a: 'A', b: 'B' } }]} />)
  expect(column('方案（一）').align).toEqual([null, 'right', null])
})

it('leaves headings that end in visible content where they are', () => {
  render(<Table><TableHeader><TableRow>
    <TableHead align="right">折扣率 (%)</TableHead>
    <TableHead align="right">单价（元）<b>必填</b></TableHead>
    <TableHead align="right"><Button variant="ghost">金额【元】</Button></TableHead>
  </TableRow></TableHeader></Table>)
  expect(screen.getAllByRole('columnheader').map(cell => cell.hasAttribute('data-hang-end'))).toEqual([false, false, true])
})

it('keeps the shared alignment rules in the stylesheets', () => {
  const read = (file: string) => readFileSync(resolve(__dirname, '../src', file), 'utf8')
  const shared = read('composites.css')
  expect(shared).toMatch(/\.sw-table-frame \[align="right"\] \{ text-align: right; font-variant-numeric: tabular-nums; \}/)
  expect(shared).toMatch(/th\[data-hang-end\]:not\([^{]+::after \{ content: ""; margin-inline-end: -\.55em; \}/)
  expect(shared).toMatch(/th\[data-hang-end\] > \[data-slot="button"\] \{ margin-inline-end: -\.55em; \}/)
  expect(shared).toMatch(/th\[align="right"\] > \[data-slot="button"\] \{ justify-content: flex-end; \}/)
  const content = read('content.css')
  expect(content).toMatch(/\.sw-table-frame :where\(th, td\):where\(:not\(\[align\]\)\) \{ text-align: start; \}/)
  expect(content).toMatch(/\.sw-table-frame :is\(th, td\)\[align="left"\] \{ text-align: left; \}/)
  expect(content).toMatch(/\.sw-table-frame :is\(th, td\)\[align="center"\] \{ text-align: center; \}/)
  expect(content).toMatch(/\.sw-table-frame :is\(th, td\)\[align="right"\] \{ text-align: right; font-variant-numeric: tabular-nums; \}/)
  expect(content).toMatch(/\.sw-table-frame th > \[data-slot="button"\] \{ justify-content: flex-start; \}/)
  expect(content).toMatch(/\.sw-table-frame th > \[data-slot="button"\]\[data-variant="ghost"\] \{ padding-inline: 0; border-inline-width: 0; \}/)
  expect(content).toMatch(/\.sw-table-frame th\[align="right"\] > \[data-slot="button"\] \{ justify-content: flex-end; \}/)
  expect(content).toMatch(/\.sw-table-frame th\[align="right"\] > \[data-slot="button"\] > svg:last-child \{ order: -1; \}/)
  const collection = read('collection-view.css')
  expect(collection).toMatch(/\.sw-rc-view-strip button:first-child \{ padding-inline-start: 0; \}/)
  expect(collection).toMatch(/\.sw-rc-view-strip button:focus-visible \{[^}]*outline-offset:\s*-2px;/s)
  // Quote inputs: 5px cell padding + 1px border + 6px input padding = 12px heading padding.
  const quote = read('records.css')
  expect(quote).toMatch(/\.sw-rc-quote \.sw-table-frame td:has\(> \[data-slot="input"\]\) \{ padding-inline: 5px; \}/)
  expect(quote).toMatch(/\.sw-rc-quote \.sw-table-frame \[data-slot="input"\] \{[^}]*padding-inline: 6px;/)
})
