// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as shared from '../src/shared-kit'
import {
  CellCode, CellEmpty, CellText, CollectionView, HierarchyTreeTable, InlineEditableTable, QuoteLineEditor,
} from '../src'
import { sharedRuntime } from '../src/runtime'
import { CatalogSample } from '../lab/Catalog'

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const read = (file: string) => readFileSync(resolve(__dirname, '../src', file), 'utf8')
/** Declarations of the rule with exactly this selector. */
function rule(css: string, selector: string) {
  const start = css.indexOf('\n' + selector + ' {')
  expect(start, selector).toBeGreaterThan(-1)
  return css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start))
}

it('exports the cell components to plugins through the shell runtime', () => {
  for (const name of ['CellCode', 'CellText', 'CellEmpty'] as const) {
    expect(shared[name]).toBeTypeOf('function')
    expect(sharedRuntime['@soundworkbench/workbench-kit'][name]).toBe(shared[name])
    expect(sharedRuntime['@soundworkbench/workbench-kit/patterns'][name]).toBe(shared[name])
    expect(sharedRuntime['@soundworkbench/workbench-kit/table'][name]).toBe(shared[name])
  }
})

it('keeps leading zeros and offers the full text of a code, untranslated', () => {
  render(<>
    <CellCode>000471-R02</CellCode>
    <CellCode className="own" title="完整说明" data-testid="named">{'MC'}{78}{'M08'}</CellCode>
    <CellCode data-testid="joined">{'MC'}{78}{'M08'}</CellCode>
    <CellCode data-testid="rich"><b>MC78M08</b></CellCode>
    <CellCode data-testid="zero">{0}</CellCode>
  </>)
  const code = screen.getByText('000471-R02')
  expect(code.title).toBe('000471-R02')
  expect(code.getAttribute('translate')).toBe('no')
  expect(code.className).toBe('sw-cell-code')
  expect(code.getAttribute('style')).toBeNull()
  expect(screen.getByTestId('named').title).toBe('完整说明')
  expect(screen.getByTestId('named').className).toBe('sw-cell-code own')
  expect(screen.getByTestId('joined').title).toBe('MC78M08')
  expect(screen.getByTestId('rich').hasAttribute('title')).toBe(false)
  expect(screen.getByTestId('zero').title).toBe('0')
})

it('cuts text on request only and marks a missing value without a size of its own', () => {
  render(<>
    <CellText>普通说明</CellText><CellText truncate>很长的名称</CellText><CellEmpty data-testid="empty" />
  </>)
  const plain = screen.getByText('普通说明')
  expect(plain.hasAttribute('data-truncate')).toBe(false)
  expect(plain.hasAttribute('title')).toBe(false)
  const cut = screen.getByText('很长的名称')
  expect(cut.dataset.truncate).toBe('true')
  expect(cut.title).toBe('很长的名称')
  expect(screen.getByTestId('empty').textContent).toBe('—')
  expect(screen.getByTestId('empty').className).toBe('sw-cell-empty')
})

it('leaves the type of the row alone and never breaks inside a word', () => {
  const content = read('content.css')
  const cells = rule(content, '.sw-table-frame :is(th, td)')
  expect(cells).toContain('overflow-wrap: normal; word-break: normal;')
  expect(rule(read('collection-view.css'), '.sw-rc-tree-name')).toContain('overflow-wrap: normal; word-break: normal;')
  const clipped = rule(content, ':is(.sw-cell-code, .sw-cell-text[data-truncate])')
  for (const declaration of ['overflow: hidden', 'text-overflow: ellipsis', 'white-space: nowrap']) expect(clipped).toContain(declaration)
  expect(rule(content, '.sw-cell-code').trim()).toBe('font-variant-numeric: tabular-nums;')
  expect(rule(content, '.sw-cell-empty').trim()).toBe('color: var(--sw-muted-text);')
  for (const [selector] of content.matchAll(/[^{}]*\.sw-cell-[^{}]*\{[^}]*\}/g)) {
    expect(selector).not.toMatch(/font(?:-size|-family|-weight)?:|line-height|anywhere|break-all/)
  }
})

it('tells zero from a missing value in every shared table', () => {
  interface Part { id: string; name: string; stock?: number }
  const parts: Part[] = [{ id: 'a', name: '甲', stock: 0 }, { id: 'b', name: '乙' }]
  const empties = (table: HTMLElement) => Array.from(table.querySelectorAll('[data-slot="cell-empty"]'), entry =>
    entry.closest('tr')!.textContent)
  render(<CollectionView<Part> label="集合" items={parts} getItemId={part => part.id} tableEngine="native"
    columns={[{ key: 'name', label: '名称' }, { key: 'stock', label: '库存', align: 'right' }]} />)
  expect(within(screen.getByRole('table')).getByText('0')).toBeTruthy()
  expect(empties(screen.getByRole('table'))).toEqual(['乙—'])
  cleanup()

  render(<HierarchyTreeTable nodes={parts.map(part => ({ id: part.id, title: part.name, data: part }))}
    columns={[{ key: 'stock', label: '库存', value: part => part.stock }]} />)
  expect(empties(screen.getByRole('treegrid'))).toEqual(['乙—'])
  cleanup()

  render(<InlineEditableTable rows={[{ id: 'a', values: { stock: 0 } }, { id: 'b', values: {} }]}
    columns={[{ key: 'stock', label: '库存' }]} />)
  expect(empties(screen.getByRole('table'))).toEqual(['—'])
  expect(screen.getByRole('cell', { name: '0' }).title).toBe('0')
  cleanup()

  render(<QuoteLineEditor readOnly initialLines={[{ id: 'a', name: 'MC78M08', quantity: 2, unitPrice: 1 }]} />)
  expect(screen.getByRole('cell', { name: 'MC78M08' }).title).toBe('MC78M08')
  expect(empties(screen.getByRole('table'))).toHaveLength(1)
})

it('shows long models, zeros, missing values and statuses side by side in the lab', async () => {
  const community = { AllCommunityModule: {}, themeQuartz: { withParams: (params: object) => params } }
  const AgGridReact = (props: { rowData?: any[]; columnDefs?: any[] }) => (
    <div role="grid">
      <div role="row">
        {(props.columnDefs ?? []).map(col => <div key={col.colId} role="columnheader">{col.headerName}</div>)}
      </div>
      {(props.rowData ?? []).map((row, idx) => (
        <div key={idx} role="row" data-body-row="true">
          {(props.columnDefs ?? []).map(col => (
            <div key={col.colId} role="gridcell" data-align={col.type === 'rightAligned' ? 'right' : ''}>
              {col.cellRenderer ? col.cellRenderer({ data: row, value: row?.[col.colId], node: { rowPinned: null } }) : String(row?.[col.colId] ?? '')}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
  vi.stubGlobal('requirejs', ([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact } : community))
  render(<CatalogSample />)
  const grid = await screen.findByRole('grid')
  const headings = within(grid).getAllByRole('columnheader').map(cell => cell.textContent)
  const rows = Array.from(grid.querySelectorAll('[data-body-row="true"]'), row => {
    const cells = Array.from(row.querySelectorAll<HTMLElement>('[role="gridcell"]'))
    return (label: string) => cells[headings.indexOf(label)]!
  })
  const long = rows[0]!('型号').querySelector<HTMLElement>('[data-slot="cell-code"]')!
  expect(long.textContent!.length).toBeGreaterThan(40)
  expect(long.title).toBe(long.textContent)
  expect(rows[1]!('型号').textContent).toMatch(/^000/)
  expect(rows[2]!('型号').querySelector('[data-slot="cell-empty"]')).toBeTruthy()
  expect(rows[0]!('库存').textContent).toBe('0')
  expect(rows[0]!('库存').dataset.align).toBe('right')
  expect(rows[0]!('等级').querySelector('[data-slot="status-pill"]')).toBeTruthy()
  expect(grid.querySelector('code')).toBeNull()
})
