// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CollectionGridList,
  CollectionGridTree,
  buildListRowClassRules,
  buildTreeRowClassRules,
  compareGridDate,
  describeGridFilterModel,
  resolveColumnFilterType,
} from '../src/collection-grid-adapter'
import { CollectionView, type CollectionColumnOption, type HierarchyTreeColumn, type HierarchyTreeNode } from '../src/records'

interface MockGridProps {
  rowData?: any[]
  pinnedBottomRowData?: any[]
  columnDefs?: any[]
  defaultColDef?: any
  getRowId?: (params: { data: any }) => string
  rowClassRules?: Record<string, (params: { data: any; node?: any }) => boolean>
  getRowClass?: unknown
  rowSelection?: any
  domLayout?: string
  rowHeight?: number
  headerHeight?: number
  onGridReady?: (event: { api: any }) => void
  onRowClicked?: (event: { data: any; event?: { target: EventTarget | null } }) => void
  onCellKeyDown?: (event: { data: any; rowIndex: number; api: any; event: KeyboardEvent }) => void
  onSortChanged?: (event: { api: any }) => void
  onFilterChanged?: (event: { api: any }) => void
  onCellValueChanged?: (event: any) => void
  onSelectionChanged?: (event: { api: any }) => void
  onColumnResized?: (event: any) => void
  quickFilterText?: string
  includeHiddenColumnsInQuickFilter?: boolean
  suppressCellFocus?: boolean
}

let lastGridProps: MockGridProps | null = null
const mockRedrawRows = vi.fn()
const mockSetFocusedCell = vi.fn()
const mockEnsureIndexVisible = vi.fn()
const mockExportDataAsCsv = vi.fn()
const mockSetColumnsVisible = vi.fn()
const mockSetColumnsPinned = vi.fn()
const mockResetColumnState = vi.fn()
const mockSetFilterModel = vi.fn()
const mockOnFilterChanged = vi.fn()
let mockSelectedRows: any[] = []
let mockColumnState: Array<{ colId: string; sort: 'asc' | 'desc' | null }> = []
let mockFilterModel: Record<string, any> = {}
let mockFilteredRows: any[] | null = null

function installAgGridMock() {
  lastGridProps = null
  mockRedrawRows.mockClear()
  mockSetFocusedCell.mockClear()
  mockEnsureIndexVisible.mockClear()
  mockExportDataAsCsv.mockClear()
  mockSetColumnsVisible.mockClear()
  mockSetColumnsPinned.mockClear()
  mockResetColumnState.mockClear()
  mockSetFilterModel.mockClear()
  mockOnFilterChanged.mockClear()
  mockSelectedRows = []
  mockColumnState = []
  mockFilterModel = {}
  mockFilteredRows = null

  const api = {
    isDestroyed: () => false,
    redrawRows: (...args: unknown[]) => mockRedrawRows(...args),
    setFocusedCell: (...args: unknown[]) => mockSetFocusedCell(...args),
    ensureIndexVisible: (...args: unknown[]) => mockEnsureIndexVisible(...args),
    exportDataAsCsv: (...args: unknown[]) => mockExportDataAsCsv(...args),
    setColumnsVisible: (...args: unknown[]) => mockSetColumnsVisible(...args),
    setColumnsPinned: (...args: unknown[]) => mockSetColumnsPinned(...args),
    resetColumnState: (...args: unknown[]) => mockResetColumnState(...args),
    getFilterModel: () => mockFilterModel,
    setFilterModel: (next: Record<string, any> | null) => {
      mockSetFilterModel(next)
      mockFilterModel = next ? { ...next } : {}
      if (!next || Object.keys(next).length === 0) {
        mockFilteredRows = null
      }
    },
    onFilterChanged: () => {
      mockOnFilterChanged()
      lastGridProps?.onFilterChanged?.({ api })
    },
    forEachNode: (cb: (node: { data: any; rowPinned?: string | null; isSelected: () => boolean; setSelected: (v: boolean) => void }) => void) => {
      for (const row of lastGridProps?.rowData ?? []) {
        let selected = mockSelectedRows.includes(row)
        cb({
          data: row,
          rowPinned: null,
          isSelected: () => selected,
          setSelected: (next: boolean) => {
            selected = next
          },
        })
      }
    },
    forEachNodeAfterFilterAndSort: (cb: (node: { data: any; rowPinned?: string | null }) => void) => {
      for (const row of mockFilteredRows ?? lastGridProps?.rowData ?? []) {
        cb({ data: row, rowPinned: null })
      }
    },
    getSelectedRows: () => mockSelectedRows,
    getColumnState: () => mockColumnState,
  }

  const AgGridReact = (props: MockGridProps) => {
    lastGridProps = props
    const readyCalled = React.useRef(false)
    React.useEffect(() => {
      if (!readyCalled.current) {
        readyCalled.current = true
        props.onGridReady?.({ api })
      }
    }, [])

    const renderRows = (rows: any[], prefix: string) => rows.map((row, rowIndex) => {
      const id = props.getRowId ? props.getRowId({ data: row }) : String(rowIndex)
      const matchedClasses = Object.entries(props.rowClassRules ?? {})
        .filter(([, rule]) => typeof rule === 'function' && rule({ data: row, node: { rowPinned: prefix.includes('pinned-bottom') ? 'bottom' : null } }))
        .map(([cls]) => cls)
      const active = matchedClasses.includes('sw-grid-row-active')
      const rowNode = { rowPinned: prefix.includes('pinned-bottom') ? 'bottom' : null }
      return (
        <div
          key={`${prefix}-${id}`}
          data-testid={`${prefix}${id}`}
          data-active-class={active ? 'sw-grid-row-active' : ''}
          data-row-classes={matchedClasses.join(' ')}
          className={['ag-row', ...matchedClasses].join(' ')}
          onClick={event => props.onRowClicked?.({ data: row, node: rowNode, event: { target: event.target } } as any)}
          onKeyDown={event => props.onCellKeyDown?.({ data: row, rowIndex, api, event: event.nativeEvent })}
        >
          {(props.columnDefs ?? []).map((col: any) => (
            <div key={col.colId} col-id={col.colId} data-col={col.colId} data-auto-height={String(Boolean(col.autoHeight))}>
              {col.cellRenderer ? col.cellRenderer({ data: row, value: row?.[col.colId], node: rowNode }) : String(row?.[col.colId] ?? '')}
            </div>
          ))}
        </div>
      )
    })

    return (
      <div data-testid="ag-grid-mock" data-dom-layout={props.domLayout}>
        {renderRows(props.rowData ?? [], 'grid-row-')}
        {props.pinnedBottomRowData?.length ? (
          <div data-testid="ag-grid-pinned-bottom">
            {renderRows(props.pinnedBottomRowData, 'grid-pinned-bottom-row-')}
          </div>
        ) : null}
      </div>
    )
  }

  const community = {
    AllCommunityModule: {},
    themeQuartz: { withParams: (params: object) => params },
  }

  const load = vi.fn(([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact } : community))
  vi.stubGlobal('requirejs', load)

  return { api }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

interface Item {
  id: string
  title: string
  status: string
  budget: number
  due: string
  isGroup?: boolean
}

const sampleItems: Item[] = [
  { id: 'RD-101', title: '激光测距模块', status: '进行中', budget: 42, due: '2026-06-03' },
  { id: 'RD-102', title: '微压差变送器', status: '待评审', budget: 18, due: '2026-06-04' },
  { id: 'RD-103', title: '多通道振动分析仪', status: '已完成', budget: 86, due: '2026-06-06' },
]

const sampleColumns: CollectionColumnOption<Item>[] = [
  { key: 'title', label: '项目名称', primary: true },
  { key: 'status', label: '状态' },
  { key: 'budget', label: '预算', align: 'right' },
  {
    key: 'due',
    label: '计划日期',
    render: item => (
      <div className="lab-schedule">
        <time>{item.due}</time>
        <span>逾期 1 天</span>
      </div>
    ),
  },
]

const sampleTreeNodes: HierarchyTreeNode<Item>[] = [
  {
    id: 'TEAM-OPTICS',
    title: '光学组',
    subtitle: '光路与测距',
    data: { id: 'TEAM-OPTICS', title: '光学组', status: '进行中', budget: 0, due: '2026-06-30', isGroup: true },
    children: [
      { id: 'RD-101', title: '激光测距模块', subtitle: 'RD-101', data: sampleItems[0]! },
    ],
  },
  {
    id: 'TEAM-SENSOR',
    title: '传感组',
    subtitle: '力与微压传感',
    data: { id: 'TEAM-SENSOR', title: '传感组', status: '待评审', budget: 0, due: '2026-06-30', isGroup: true },
    children: [
      { id: 'RD-102', title: '微压差变送器', subtitle: 'RD-102', data: sampleItems[1]! },
    ],
  },
  {
    id: 'TEAM-EMPTY',
    title: '声学组',
    subtitle: '预研规划中',
    data: { id: 'TEAM-EMPTY', title: '声学组', status: '待评审', budget: 0, due: '2026-06-30', isGroup: true },
    children: [],
  },
]

const sampleTreeColumns: HierarchyTreeColumn<Item>[] = [
  { key: 'status', label: '状态', render: item => (item.isGroup ? null : item.status) },
  { key: 'budget', label: '预算', value: item => (item.isGroup ? undefined : item.budget), aggregate: 'sum' },
  {
    key: 'due',
    label: '计划日期',
    render: item => (item.isGroup ? null : (
      <div className="lab-schedule">
        <time>{item.due}</time>
        <span>今天到期</span>
      </div>
    )),
  },
]

describe('CollectionGridList & CollectionGridTree r2 regressions', () => {
  it('enables autoHeight on list and tree columns so two-line schedule cells never clip', async () => {
    installAgGridMock()
    const { rerender } = render(
      <CollectionGridList<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={['budget', 'due']}
        onSortChange={vi.fn()}
        selectable
        canOpen
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(lastGridProps?.defaultColDef?.autoHeight).toBe(true)
    expect(lastGridProps?.columnDefs?.every((col: any) => col.autoHeight === true)).toBe(true)
    expect(screen.getAllByText('逾期 1 天')).toHaveLength(3)

    rerender(
      <CollectionGridTree<Item>
        label="项目树"
        tree={{ nodes: sampleTreeNodes, columns: sampleTreeColumns, firstColumnLabel: '分组与项目', showCounts: true }}
        nodes={sampleTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    await waitFor(() => {
      expect(screen.getByTestId('grid-row-TEAM-OPTICS')).toBeTruthy()
    })
    expect(lastGridProps?.defaultColDef?.autoHeight).toBe(true)
    expect(lastGridProps?.columnDefs?.every((col: any) => col.autoHeight === true)).toBe(true)
    expect(screen.getAllByText('今天到期').length).toBeGreaterThan(0)
  })

  it('uses reactive rowClassRules (not getRowClass) and clears active highlight on drawer close without accumulation', async () => {
    installAgGridMock()
    const onOpen = vi.fn()
    const { rerender } = render(
      <CollectionGridList<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={onOpen}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(lastGridProps?.getRowClass).toBeUndefined()
    expect(typeof lastGridProps?.rowClassRules?.['sw-grid-row-active']).toBe('function')

    // Initially no row highlighted
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('')
    expect(screen.getByTestId('grid-row-RD-102').getAttribute('data-active-class')).toBe('')

    const initialRedraws = mockRedrawRows.mock.calls.length

    // Step 1: Open A (RD-101)
    rerender(
      <CollectionGridList<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId="RD-101"
        onOpen={onOpen}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('sw-grid-row-active')
    expect(screen.getByTestId('grid-row-RD-102').getAttribute('data-active-class')).toBe('')
    expect(mockRedrawRows.mock.calls.length).toBeGreaterThan(initialRedraws)

    // Step 2: Close drawer (activeId = null) -> highlight completely cleared
    const redrawsAfterA = mockRedrawRows.mock.calls.length
    rerender(
      <CollectionGridList<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={onOpen}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('')
    expect(screen.getByTestId('grid-row-RD-102').getAttribute('data-active-class')).toBe('')
    expect(mockRedrawRows.mock.calls.length).toBeGreaterThan(redrawsAfterA)

    // Step 3: Open B (RD-102) -> ONLY B highlighted, A remains clear
    const redrawsAfterClose1 = mockRedrawRows.mock.calls.length
    rerender(
      <CollectionGridList<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId="RD-102"
        onOpen={onOpen}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('')
    expect(screen.getByTestId('grid-row-RD-102').getAttribute('data-active-class')).toBe('sw-grid-row-active')
    expect(mockRedrawRows.mock.calls.length).toBeGreaterThan(redrawsAfterClose1)

    // Step 4: Close drawer again -> all rows clear
    rerender(
      <CollectionGridList<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={onOpen}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('')
    expect(screen.getByTestId('grid-row-RD-102').getAttribute('data-active-class')).toBe('')

    // Pure rule helpers verify the same contract for both list and tree
    const listRule = buildListRowClassRules<Item>('RD-102', i => i.id)['sw-grid-row-active'] as (p: { data: Item }) => boolean
    expect(listRule({ data: sampleItems[0]! })).toBe(false)
    expect(listRule({ data: sampleItems[1]! })).toBe(true)

    const treeRule = buildTreeRowClassRules<Item>(null)['sw-grid-row-active'] as (p: { data: { id: string } }) => boolean
    expect(treeRule({ data: { id: 'RD-101' } })).toBe(false)
  })

  it('preserves group counts and expand-all / collapse-to-level-1 controls in tree mode', async () => {
    installAgGridMock()
    const onVisibleIdsChange = vi.fn()
    render(
      <CollectionGridTree<Item>
        label="研发项目树表"
        tree={{
          nodes: sampleTreeNodes,
          columns: sampleTreeColumns,
          firstColumnLabel: '分组与项目',
          showCounts: true,
          showEmptyFilter: true,
        }}
        nodes={sampleTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
        onVisibleIdsChange={onVisibleIdsChange}
      />,
    )

    expect(await screen.findByTestId('grid-row-TEAM-OPTICS')).toBeTruthy()
    // Group counts rendered for branch rows (including 0 for empty group)
    const counts = screen.getAllByLabelText(/\d+ 个子节点/)
    expect(counts.map(el => el.textContent)).toEqual(['1', '1', '0'])

    // Default level 2 shows children
    expect(screen.getByTestId('grid-row-RD-101')).toBeTruthy()
    expect(screen.getByTestId('grid-row-RD-102')).toBeTruthy()

    // Collapse to level 1 hides children
    fireEvent.click(screen.getByRole('button', { name: '收至一级' }))
    expect(screen.queryByTestId('grid-row-RD-101')).toBeNull()
    expect(screen.queryByTestId('grid-row-RD-102')).toBeNull()
    expect(screen.getByTestId('grid-row-TEAM-OPTICS')).toBeTruthy()

    // Expand all restores children
    fireEvent.click(screen.getByRole('button', { name: '展开全部' }))
    expect(screen.getByTestId('grid-row-RD-101')).toBeTruthy()
    expect(screen.getByTestId('grid-row-RD-102')).toBeTruthy()

    // Hide empty groups switch filters out TEAM-EMPTY
    fireEvent.click(screen.getByRole('switch', { name: '隐藏空分组' }))
    expect(screen.queryByTestId('grid-row-TEAM-EMPTY')).toBeNull()
  })

  it('integrates CollectionView tableEngine="grid" for list and tree with drawer open/close', async () => {
    installAgGridMock()
    render(
      <CollectionView<Item>
        label="项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        modes={['list', 'tree']}
        tableEngine="grid"
        tree={{
          nodes: sampleTreeNodes,
          columns: sampleTreeColumns,
          firstColumnLabel: '分组与项目',
          showCounts: true,
        }}
        getDetailProps={item => ({ title: item.title })}
        renderDetail={item => <div data-testid="detail-body">详情:{item.id}</div>}
      />,
    )

    expect(await screen.findByTestId('grid-row-RD-101')).toBeTruthy()
    fireEvent.click(screen.getByTestId('grid-row-RD-101'))
    expect((await screen.findByTestId('detail-body')).textContent).toBe('详情:RD-101')
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('sw-grid-row-active')

    // Close drawer and verify active row highlight is cleared
    fireEvent.click(screen.getByRole('button', { name: '关闭' }))
    await waitFor(() => {
      expect(screen.queryByTestId('detail-body')).toBeNull()
    })
    expect(screen.getByTestId('grid-row-RD-101').getAttribute('data-active-class')).toBe('')

    // Switch to tree mode
    fireEvent.click(screen.getByRole('radio', { name: '树表视图' }))
    expect(await screen.findByTestId('grid-row-TEAM-OPTICS')).toBeTruthy()
    expect(screen.getByRole('button', { name: '展开全部' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '收至一级' })).toBeTruthy()
  })

  it('defines CBS r2 CSS rules for multi-line cell padding/line-height and hover-only header resize handle', () => {
    const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
    expect(css).toMatch(/\.sw-cv-grid\s+\.ag-cell[\s\S]*?line-height:\s*1\.35/)
    expect(css).toMatch(/\.sw-cv-grid\s+\.ag-cell-wrapper[\s\S]*?padding-block:\s*6px/)
    expect(css).toMatch(/\.sw-cv-grid\s+\.ag-row[\s\S]*?min-height:\s*38px/)
    expect(css).toMatch(/\.sw-cv-grid\s+\.ag-header-cell-resize[\s\S]*?opacity:\s*0/)
    expect(css).toMatch(/\.sw-cv-grid\s+\.ag-header-cell:hover\s+\.ag-header-cell-resize[\s\S]*?opacity:\s*1/)
    expect(css).toMatch(/\.sw-cv-grid\s+\.ag-row\.sw-grid-row-active/)
  })

  it('maps width, minWidth, maxWidth, and pinned to ColDef without forcing flex on fixed-width columns', async () => {
    installAgGridMock()
    const customColumns: CollectionColumnOption<Item>[] = [
      { key: 'title', label: '器件名称', primary: true, width: 220, minWidth: 160, maxWidth: 360, pinned: 'left' },
      { key: 'status', label: '状态', width: 80 },
      { key: 'budget', label: '预算', align: 'right', minWidth: 96, maxWidth: 180 },
      { key: 'due', label: '操作', width: 96, pinned: 'right' },
    ]

    render(
      <CollectionGridList<Item>
        label="物料器件"
        items={sampleItems}
        getItemId={item => item.id}
        columns={customColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(lastGridProps?.defaultColDef?.flex).toBeUndefined()

    const defs = lastGridProps?.columnDefs ?? []
    const [titleCol, statusCol, budgetCol, dueCol] = defs

    expect(titleCol).toMatchObject({
      colId: 'title',
      width: 220,
      minWidth: 160,
      maxWidth: 360,
      pinned: 'left',
    })
    expect(titleCol.flex).toBeUndefined()

    // Narrow fixed-width column should not be clamped up to default 110px or forced into flex
    expect(statusCol).toMatchObject({
      colId: 'status',
      width: 80,
      minWidth: 80,
    })
    expect(statusCol.flex).toBeUndefined()

    // Adaptive column without fixed width keeps flex while honoring minWidth/maxWidth
    expect(budgetCol).toMatchObject({
      colId: 'budget',
      flex: 1,
      minWidth: 96,
      maxWidth: 180,
    })
    expect(budgetCol.width).toBeUndefined()

    expect(dueCol).toMatchObject({
      colId: 'due',
      width: 96,
      minWidth: 96,
      pinned: 'right',
    })
    expect(dueCol.flex).toBeUndefined()
  })

  it('invokes onColumnResized only when finished === true with a valid column width', async () => {
    installAgGridMock()
    const onColumnResized = vi.fn()

    render(
      <CollectionView<Item>
        label="物料"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        tableEngine="grid"
        onColumnResized={onColumnResized}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(typeof lastGridProps?.onColumnResized).toBe('function')

    // Ignored while dragging (finished: false)
    lastGridProps?.onColumnResized?.({
      finished: false,
      column: { getColId: () => 'title', getActualWidth: () => 260 },
    })
    expect(onColumnResized).not.toHaveBeenCalled()

    // Ignored for invalid widths or missing column
    lastGridProps?.onColumnResized?.({
      finished: true,
      column: { getColId: () => 'title', getActualWidth: () => 0 },
    })
    lastGridProps?.onColumnResized?.({
      finished: true,
      column: { getColId: () => 'title', getActualWidth: () => Number.NaN },
    })
    lastGridProps?.onColumnResized?.({
      finished: true,
      column: null,
      columns: [],
    })
    expect(onColumnResized).not.toHaveBeenCalled()

    // Fires when finished === true with valid colId and width
    lastGridProps?.onColumnResized?.({
      finished: true,
      column: { getColId: () => 'title', getActualWidth: () => 284.4 },
    })
    expect(onColumnResized).toHaveBeenCalledTimes(1)
    expect(onColumnResized).toHaveBeenCalledWith('title', 284)
  })

  it('applies density="compact" rowHeight/headerHeight and CSS rules while preserving standard mode defaults', async () => {
    installAgGridMock()
    const { container, rerender } = render(
      <CollectionGridList<Item>
        label="物料"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        density="compact"
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    const gridWrapper = container.querySelector('[data-slot="collection-grid-list"]')
    expect(gridWrapper?.getAttribute('data-density')).toBe('compact')
    expect(gridWrapper?.classList.contains('sw-cv-grid-compact')).toBe(true)
    expect(lastGridProps?.rowHeight).toBe(32)
    expect(lastGridProps?.headerHeight).toBe(32)

    rerender(
      <CollectionGridList<Item>
        label="物料"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        density="comfortable"
      />,
    )

    expect(gridWrapper?.classList.contains('sw-cv-grid-compact')).toBe(false)
    expect(lastGridProps?.rowHeight).toBe(38)
    expect(lastGridProps?.headerHeight).toBe(36)

    const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
    expect(css).toMatch(/\.sw-cv-grid-compact\s+\.ag-row[\s\S]*?min-height:\s*32px/)
    expect(css).toMatch(/\.sw-cv-grid-compact\s+\.ag-cell-wrapper[\s\S]*?padding-block:\s*3px/)
    expect(css).toMatch(/\.sw-cv-grid-compact\s+\.ag-header/)
  })

  it('wraps single-line text cells for flex ellipsis while keeping multi-line schedule cells unclipped', async () => {
    installAgGridMock()
    const longTitle = '高精度工业级多通道MEMS微压差传感器模组-RS485隔离输出版-2026批次'
    const itemsWithLongText: Item[] = [
      { id: 'RD-901', title: longTitle, status: '超长状态描述文本用于验证单行省略号生效', budget: 120, due: '2026-07-01' },
    ]

    const { container } = render(
      <CollectionGridList<Item>
        label="物料"
        items={itemsWithLongText}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()

    // Single-line text cells (including primary open button) are wrapped in .sw-cv-grid-cell-text
    const titleCell = container.querySelector('[data-col="title"] .sw-cv-open .sw-cv-grid-cell-text')
    expect(titleCell?.textContent).toBe(longTitle)
    expect(titleCell?.getAttribute('title')).toBe(longTitle)

    const statusCell = container.querySelector('[data-col="status"] .sw-cv-grid-cell-text')
    expect(statusCell?.textContent).toBe('超长状态描述文本用于验证单行省略号生效')

    // Multi-line JSX cell (two-line schedule) stays unwrapped so it wraps cleanly with autoHeight
    const dueCell = container.querySelector('[data-col="due"]')
    expect(dueCell?.getAttribute('data-auto-height')).toBe('true')
    expect(dueCell?.querySelector('.lab-schedule')).toBeTruthy()
    expect(dueCell?.querySelector('.sw-cv-grid-cell-text')).toBeNull()
    expect(screen.getByText('2026-07-01')).toBeTruthy()
    expect(screen.getByText('逾期 1 天')).toBeTruthy()

    const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
    expect(css).toMatch(
      /\.sw-cv-grid-cell-text\s*\{[\s\S]*?min-width:\s*0;[\s\S]*?overflow:\s*hidden;[\s\S]*?text-overflow:\s*ellipsis;[\s\S]*?white-space:\s*nowrap;/,
    )
  })
})

describe('CollectionGridTree HierarchyTreeTable parity capabilities', () => {
  const richTreeNodes: HierarchyTreeNode<Item>[] = [
    {
      id: 'ASM-1',
      title: '主控整机',
      data: { id: 'ASM-1', title: '主控整机', status: '进行中', budget: 0, due: '2026-07-01', isGroup: true },
      children: [
        {
          id: 'SUB-1',
          title: '电源模组',
          data: { id: 'SUB-1', title: '电源模组', status: '进行中', budget: 0, due: '2026-07-01', isGroup: true },
          children: [
            {
              id: 'PART-A',
              title: '降压芯片',
              diffStatus: 'added',
              data: { id: 'PART-A', title: '降压芯片', status: '新增', budget: 30, due: '2026-07-02' },
              attachedRows: [
                {
                  id: 'ALT-A1',
                  badge: '替代',
                  badgeTone: 'info',
                  title: '兼容降压芯片 B',
                  data: { id: 'ALT-A1', title: '兼容降压芯片 B', status: '备选', budget: 26, due: '2026-07-02' },
                  renderCells: { status: '认证备选' },
                },
              ],
            },
            {
              id: 'PART-B',
              title: '固态电容',
              diffStatus: 'changed',
              data: { id: 'PART-B', title: '固态电容', status: '变更', budget: 12, due: '2026-07-03' },
            },
          ],
        },
        {
          id: 'SUB-2',
          title: '外壳组件',
          data: { id: 'SUB-2', title: '外壳组件', status: '待评审', budget: 0, due: '2026-07-04', isGroup: true },
          children: [
            {
              id: 'PART-B-DUP',
              title: '固态电容',
              diffStatus: 'removed',
              data: { id: 'PART-B-DUP', title: '固态电容', status: '移除', budget: 8, due: '2026-07-04' },
            },
          ],
        },
      ],
    },
  ]

  it('wires diffStatus into rowClassRules, semantic badges, and light/dark CSS rules', async () => {
    installAgGridMock()
    render(
      <CollectionGridTree<Item>
        label="BOM 差异树"
        tree={{ nodes: richTreeNodes, columns: sampleTreeColumns, defaultExpandedLevel: 4 }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-PART-A')).toBeTruthy()
    expect(screen.getByTestId('grid-row-PART-A').getAttribute('data-row-classes')).toContain('sw-grid-row-diff-added')
    expect(screen.getByTestId('grid-row-PART-B').getAttribute('data-row-classes')).toContain('sw-grid-row-diff-changed')
    expect(screen.getByTestId('grid-row-PART-B-DUP').getAttribute('data-row-classes')).toContain('sw-grid-row-diff-removed')

    const addedBadge = screen.getByTestId('grid-row-PART-A').querySelector('.sw-rc-tree-diff[data-diff="added"]')
    const changedBadge = screen.getByTestId('grid-row-PART-B').querySelector('.sw-rc-tree-diff[data-diff="changed"]')
    const removedBadge = screen.getByTestId('grid-row-PART-B-DUP').querySelector('.sw-rc-tree-diff[data-diff="removed"]')
    expect(addedBadge?.textContent).toBe('新增')
    expect(changedBadge?.textContent).toBe('变更')
    expect(removedBadge?.textContent).toBe('移除')

    const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
    expect(css).toMatch(/\.sw-cv-grid-tree\s+\.ag-row\.sw-grid-row-diff-added/)
    expect(css).toMatch(/\.sw-cv-grid-tree\s+\.ag-row\.sw-grid-row-diff-changed/)
    expect(css).toMatch(/\.sw-cv-grid-tree\s+\.ag-row\.sw-grid-row-diff-removed/)
    expect(css).toMatch(/\.sw-cv-grid-tree\s+\.sw-rc-tree-diff\[data-diff="added"\]/)
    expect(css).toMatch(/:is\(\[data-theme="dark"\],\s*\.dark\)\s+\.sw-cv-grid-tree\s+\.ag-row\.sw-grid-row-diff-added/)
  })

  it('supports stickyFirstColumn pinned left and pinnedBottomRowData summaryRow with right-aligned numeric columns', async () => {
    installAgGridMock()
    const { container } = render(
      <CollectionGridTree<Item>
        label="汇总树"
        tree={{
          nodes: richTreeNodes,
          columns: sampleTreeColumns,
          stickyFirstColumn: true,
          summaryRow: { label: '总计' },
          defaultExpandedLevel: 4,
        }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-ASM-1')).toBeTruthy()
    expect(container.querySelector('[data-slot="collection-grid-tree"]')?.getAttribute('data-sticky-first-column')).toBe('true')

    const defs = lastGridProps?.columnDefs ?? []
    expect(defs[0]).toMatchObject({ colId: '__tree__', pinned: 'left' })
    const budgetCol = defs.find((col: any) => col.colId === 'budget')
    expect(budgetCol).toMatchObject({
      type: 'rightAligned',
      cellClass: 'sw-cv-grid-cell-right',
      headerClass: 'sw-cv-grid-header-right',
    })

    const summaryRow = screen.getByTestId('grid-pinned-bottom-row-__summary__')
    expect(summaryRow.getAttribute('data-row-classes')).toContain('sw-grid-row-summary')
    expect(summaryRow.querySelector('[data-slot="grid-tree-summary-label"]')?.textContent).toBe('总计')
    // Total budget across ASM-1 subtree: 30 + 12 + 8 = 50
    expect(summaryRow.querySelector('[data-col="budget"]')?.textContent).toBe('50')
  })

  it('renders attachedRows indented under parent and hides them when parent collapses', async () => {
    installAgGridMock()
    render(
      <CollectionGridTree<Item>
        label="替代料树"
        tree={{ nodes: richTreeNodes, columns: sampleTreeColumns, defaultExpandedLevel: 4 }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    const attachedRow = await screen.findByTestId('grid-row-ALT-A1')
    expect(attachedRow.getAttribute('data-row-classes')).toContain('sw-grid-row-attached')
    expect(attachedRow.querySelector('[data-slot="tree-attached-badge"]')?.textContent).toBe('替代')
    expect(attachedRow.querySelector('[data-col="status"]')?.textContent).toBe('认证备选')
    expect(attachedRow.querySelector('[data-col="budget"]')?.textContent).toBe('26')

    // Collapse SUB-1 -> both PART-A and its attached row ALT-A1 disappear
    const sub1Toggle = screen.getByTestId('grid-row-SUB-1').querySelector('[data-slot="grid-tree-toggle"]')!
    fireEvent.click(sub1Toggle)
    expect(screen.queryByTestId('grid-row-PART-A')).toBeNull()
    expect(screen.queryByTestId('grid-row-ALT-A1')).toBeNull()

    // Expand SUB-1 again -> ALT-A1 reappears
    fireEvent.click(screen.getByTestId('grid-row-SUB-1').querySelector('[data-slot="grid-tree-toggle"]')!)
    expect(screen.getByTestId('grid-row-ALT-A1')).toBeTruthy()
  })

  it('auto-generates hierarchical outline numbers when showOutline is enabled', async () => {
    installAgGridMock()
    render(
      <CollectionGridTree<Item>
        label="大纲树"
        tree={{ nodes: richTreeNodes, columns: sampleTreeColumns, showOutline: true, defaultExpandedLevel: 4 }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-ASM-1')).toBeTruthy()
    expect(screen.getByTestId('grid-row-ASM-1').querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1')
    expect(screen.getByTestId('grid-row-SUB-1').querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1.1')
    expect(screen.getByTestId('grid-row-PART-A').querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1.1.1')
    expect(screen.getByTestId('grid-row-PART-B').querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1.1.2')
    expect(screen.getByTestId('grid-row-SUB-2').querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1.2')
    expect(screen.getByTestId('grid-row-PART-B-DUP').querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1.2.1')
  })

  it('supports subtree focus-drill with breadcrumb navigation and reset to full tree', async () => {
    installAgGridMock()
    const onFocusChange = vi.fn()
    render(
      <CollectionGridTree<Item>
        label="聚焦树"
        tree={{
          nodes: richTreeNodes,
          columns: sampleTreeColumns,
          focusable: true,
          onFocusChange,
          defaultExpandedLevel: 4,
        }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-SUB-1')).toBeTruthy()
    const focusBtn = screen.getByRole('button', { name: '聚焦电源模组' })
    fireEvent.click(focusBtn)

    expect(onFocusChange).toHaveBeenCalledWith('SUB-1')
    // Breadcrumb rendered with path 根 > 主控整机 > 电源模组
    const breadcrumb = screen.getByRole('navigation', { name: '聚焦路径' })
    expect(breadcrumb.textContent).toContain('主控整机')
    expect(breadcrumb.textContent).toContain('电源模组')
    // Only SUB-1 subtree visible; SUB-2 hidden
    expect(screen.getByTestId('grid-row-SUB-1')).toBeTruthy()
    expect(screen.getByTestId('grid-row-PART-A')).toBeTruthy()
    expect(screen.queryByTestId('grid-row-SUB-2')).toBeNull()

    // Reset back to full tree
    fireEvent.click(screen.getByRole('button', { name: '返回全树' }))
    expect(onFocusChange).toHaveBeenCalledWith(null)
    expect(screen.getByTestId('grid-row-SUB-2')).toBeTruthy()
  })

  it('switches cleanly across all 4 viewModes: tree, flat, single, and rollup', async () => {
    installAgGridMock()
    const onViewModeChange = vi.fn()
    render(
      <CollectionGridTree<Item>
        label="多态树表"
        tree={{
          nodes: richTreeNodes,
          columns: sampleTreeColumns,
          viewModes: ['tree', 'flat', 'single', 'rollup'],
          rollupBy: node => (!node.children ? node.title : null),
          rollupSumKeys: ['budget'],
          onViewModeChange,
          defaultExpandedLevel: 4,
        }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
      />,
    )

    // 1. tree mode
    expect(await screen.findByTestId('grid-row-ASM-1')).toBeTruthy()
    expect(screen.getByTestId('grid-row-PART-A')).toBeTruthy()

    // 2. flat mode: leaves only with parent path
    fireEvent.click(screen.getByRole('button', { name: '平铺' }))
    expect(onViewModeChange).toHaveBeenCalledWith('flat')
    expect(screen.queryByTestId('grid-row-ASM-1')).toBeNull()
    expect(screen.getByTestId('grid-row-PART-A')).toBeTruthy()
    expect(screen.getByTestId('grid-row-PART-A').querySelector('[data-slot="grid-tree-path"]')?.textContent).toBe('主控整机 / 电源模组')

    // 3. single mode: direct children of root ASM-1 only (SUB-1, SUB-2)
    fireEvent.click(screen.getByRole('button', { name: '单层' }))
    expect(onViewModeChange).toHaveBeenCalledWith('single')
    expect(screen.getByTestId('grid-row-SUB-1')).toBeTruthy()
    expect(screen.getByTestId('grid-row-SUB-2')).toBeTruthy()
    expect(screen.queryByTestId('grid-row-PART-A')).toBeNull()

    // 4. rollup mode: merges two '固态电容' occurrences (12 + 8 = 20) and expands details
    fireEvent.click(screen.getByRole('button', { name: '汇总' }))
    expect(onViewModeChange).toHaveBeenCalledWith('rollup')
    const rolledCap = screen.getByTestId('grid-row-PART-B')
    expect(rolledCap.querySelector('[data-col="budget"]')?.textContent).toBe('20')
    const mergeBtn = rolledCap.querySelector('[data-slot="tree-rollup-toggle"]')!
    expect(mergeBtn.textContent).toBe('跨 2 处合并')
    fireEvent.click(mergeBtn)
    expect(screen.getByTestId('grid-row-rollup:固态电容:PART-B:0')).toBeTruthy()
    expect(screen.getByTestId('grid-row-rollup:固态电容:PART-B-DUP:1')).toBeTruthy()
  })

  it('supports multi-select checkboxes and BulkActionBar in CollectionView grid tree mode', async () => {
    const { api } = installAgGridMock()
    const onBulkExport = vi.fn()
    render(
      <CollectionView<Item>
        label="研发项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        modes={['tree']}
        tableEngine="grid"
        tree={{
          nodes: sampleTreeNodes,
          columns: sampleTreeColumns,
          defaultExpandedLevel: 3,
        }}
        bulkActions={(selected, clear) => (
          <button type="button" onClick={() => { onBulkExport(selected.map(i => i.id)); clear() }}>
            批量导出
          </button>
        )}
      />,
    )

    expect(await screen.findByTestId('grid-row-RD-101')).toBeTruthy()
    expect(lastGridProps?.rowSelection).toMatchObject({
      mode: 'multiRow',
      checkboxes: true,
      headerCheckbox: true,
    })

    // Simulate selecting RD-101 & RD-102 in AG Grid
    const rd101Row = lastGridProps!.rowData!.find(r => r.id === 'RD-101')
    const rd102Row = lastGridProps!.rowData!.find(r => r.id === 'RD-102')
    mockSelectedRows = [rd101Row, rd102Row]
    lastGridProps?.onSelectionChanged?.({ api })

    // BulkActionBar appears with selected count and fires action
    const bulkBtn = await screen.findByRole('button', { name: '批量导出' })
    fireEvent.click(bulkBtn)
    expect(onBulkExport).toHaveBeenCalledWith(['RD-101', 'RD-102'])
  })

  it('supports controlled expandedIds/onExpandedIdsChange and ArrowRight/ArrowLeft keyboard navigation', async () => {
    installAgGridMock()
    const onExpandedIdsChange = vi.fn()
    const { rerender } = render(
      <CollectionGridTree<Item>
        label="键盘树"
        tree={{ nodes: richTreeNodes, columns: sampleTreeColumns }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
        expandedIds={['ASM-1']}
        onExpandedIdsChange={onExpandedIdsChange}
      />,
    )

    // Controlled expandedIds=['ASM-1']: SUB-1 and SUB-2 visible, PART-A hidden
    expect(await screen.findByTestId('grid-row-SUB-1')).toBeTruthy()
    expect(screen.queryByTestId('grid-row-PART-A')).toBeNull()

    // ArrowRight on collapsed SUB-1 -> requests expanding SUB-1
    fireEvent.keyDown(screen.getByTestId('grid-row-SUB-1'), { key: 'ArrowRight' })
    expect(onExpandedIdsChange).toHaveBeenCalledWith(['ASM-1', 'SUB-1'])

    // Rerender with SUB-1 expanded
    onExpandedIdsChange.mockClear()
    rerender(
      <CollectionGridTree<Item>
        label="键盘树"
        tree={{ nodes: richTreeNodes, columns: sampleTreeColumns }}
        nodes={richTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        onSelect={vi.fn()}
        expandedIds={['ASM-1', 'SUB-1']}
        onExpandedIdsChange={onExpandedIdsChange}
      />,
    )

    expect(screen.getByTestId('grid-row-PART-A')).toBeTruthy()

    // ArrowRight on already-expanded SUB-1 -> focuses first child (PART-A at index 2)
    fireEvent.keyDown(screen.getByTestId('grid-row-SUB-1'), { key: 'ArrowRight' })
    expect(mockSetFocusedCell).toHaveBeenCalledWith(2, '__tree__')

    // ArrowLeft on leaf PART-A -> jumps focus back to parent SUB-1 (index 1)
    mockSetFocusedCell.mockClear()
    fireEvent.keyDown(screen.getByTestId('grid-row-PART-A'), { key: 'ArrowLeft' })
    expect(mockSetFocusedCell).toHaveBeenCalledWith(1, '__tree__')

    // ArrowLeft on expanded SUB-1 -> collapses SUB-1
    fireEvent.keyDown(screen.getByTestId('grid-row-SUB-1'), { key: 'ArrowLeft' })
    expect(onExpandedIdsChange).toHaveBeenCalledWith(['ASM-1'])
  })
})

describe('CollectionView default AG Grid v37 native capabilities', () => {
  it('defaults list and tree to AG Grid v37 without passing tableEngine="grid"', async () => {
    installAgGridMock()
    render(
      <CollectionView<Item>
        label="默认网格"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        modes={['list', 'tree']}
        tree={{ nodes: sampleTreeNodes, columns: sampleTreeColumns, firstColumnLabel: '分组与项目' }}
      />,
    )

    // Default list mode renders AG Grid (no native <table>)
    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()

    // Switch to tree mode -> also renders AG Grid
    fireEvent.click(screen.getByRole('radio', { name: '树表视图' }))
    expect(await screen.findByTestId('grid-row-TEAM-OPTICS')).toBeTruthy()
  })

  it('auto-detects AG Grid column filters, supports floating filter toggle, filter pills and reset all', async () => {
    const { api } = installAgGridMock()
    const cols: CollectionColumnOption<Item>[] = [
      { key: 'title', label: '项目名称', primary: true },
      { key: 'status', label: '状态', filter: 'text' },
      { key: 'budget', label: '预算', align: 'right' },
      { key: 'due', label: '计划日期' },
      { key: 'id', label: '编号', filter: false },
    ]
    expect(resolveColumnFilterType(cols[0]!, sampleItems)).toBe('agTextColumnFilter')
    expect(resolveColumnFilterType(cols[2]!, sampleItems)).toBe('agNumberColumnFilter')
    expect(resolveColumnFilterType(cols[3]!, sampleItems)).toBe('agDateColumnFilter')
    expect(resolveColumnFilterType(cols[4]!, sampleItems)).toBe(false)
    expect(compareGridDate(new Date(2026, 5, 3), '2026-06-03')).toBe(0)
    expect(compareGridDate(new Date(2026, 5, 4), '2026-06-03')).toBe(-1)
    expect(compareGridDate(new Date(2026, 5, 2), '2026-06-03')).toBe(1)

    render(
      <CollectionView<Item>
        label="筛选项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={cols}
        pinnedBottomRowData={visible => visible.length ? [{
          id: '__summary__',
          title: `合计（${visible.length} 项）`,
          status: '',
          budget: visible.reduce((sum, item) => sum + item.budget, 0),
          due: '',
        }] : []}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    const budgetCol = lastGridProps?.columnDefs?.find((col: any) => col.colId === 'budget')
    expect(budgetCol?.filter).toBe('agNumberColumnFilter')
    expect(budgetCol?.filterParams?.buttons).toEqual(['reset', 'apply'])
    expect(lastGridProps?.defaultColDef?.floatingFilter).toBe(false)

    // Initial summary row reflects all 3 items (42 + 18 + 86 = 146)
    expect(screen.getByTestId('grid-pinned-bottom-row-__summary__').textContent).toContain('合计（3 项）')
    expect(screen.getByTestId('grid-pinned-bottom-row-__summary__').textContent).toContain('146')

    // Toggle floating filter row on
    const floatBtn = screen.getByRole('button', { name: '列筛选行' })
    expect(floatBtn.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(floatBtn)
    expect(floatBtn.getAttribute('aria-pressed')).toBe('true')
    expect(lastGridProps?.defaultColDef?.floatingFilter).toBe(true)

    // Simulate AG Grid column filter change
    mockFilterModel = {
      status: { filterType: 'text', type: 'equals', filter: '进行中' },
      budget: { filterType: 'number', type: 'greaterThan', filter: 30 },
    }
    mockFilteredRows = [sampleItems[0]!]
    lastGridProps?.onFilterChanged?.({ api })

    await waitFor(() => {
      expect(screen.getByRole('group', { name: '列筛选条件' })).toBeTruthy()
    })
    expect(screen.getByText('等于 进行中')).toBeTruthy()
    expect(screen.getByText('大于 30')).toBeTruthy()
    // Pinned bottom summary recalculates for the 1 filtered row (42)
    expect(screen.getByTestId('grid-pinned-bottom-row-__summary__').textContent).toContain('合计（1 项）')
    expect(screen.getByTestId('grid-pinned-bottom-row-__summary__').textContent).toContain('42')

    // Remove one filter pill
    fireEvent.click(screen.getByRole('button', { name: '移除状态筛选' }))
    expect(mockSetFilterModel).toHaveBeenLastCalledWith({
      budget: { filterType: 'number', type: 'greaterThan', filter: 30 },
    })

    // Reset all filters
    fireEvent.click(screen.getByRole('button', { name: '重置全部筛选' }))
    expect(mockSetFilterModel).toHaveBeenLastCalledWith(null)
    await waitFor(() => {
      expect(screen.queryByRole('group', { name: '列筛选条件' })).toBeNull()
    })
  })

  it('wires native quickFilterText, CSV export, and column visibility/pinning/reset controls', async () => {
    installAgGridMock()
    render(
      <CollectionView<Item>
        label="工具条项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        csvExportFileName="projects.csv"
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()

    // Minimal toolbar: no legacy filter dropdowns or 显示 menu when filters prop is omitted
    expect(screen.queryByRole('button', { name: '添加筛选' })).toBeNull()
    expect(screen.queryByRole('button', { name: '显示' })).toBeNull()

    // Native quickFilterText wired to search box
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索工具条项目' }), { target: { value: '激光' } })
    expect(lastGridProps?.quickFilterText).toBe('激光')

    // CSV export
    fireEvent.click(screen.getByRole('button', { name: '导出 CSV' }))
    expect(mockExportDataAsCsv).toHaveBeenCalledWith({ fileName: 'projects.csv' })

    // Column visibility & pinning panel
    fireEvent.click(screen.getByRole('button', { name: '列设置' }))
    expect(await screen.findByLabelText('列显隐与冻结')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '固定 状态 到左侧' }))
    expect(mockSetColumnsPinned).toHaveBeenCalledWith(['status'], 'left')
    fireEvent.click(screen.getByRole('checkbox', { name: '显示列 预算' }))
    expect(mockSetColumnsVisible).toHaveBeenCalledWith(['budget'], false)
    fireEvent.click(screen.getByRole('button', { name: '重置列' }))
    expect(mockResetColumnState).toHaveBeenCalledTimes(1)
  })

  it('supports inline double-click cell editors and fires onCellValueChanged without opening drawer on editable cells', async () => {
    installAgGridMock()
    const onCellValueChanged = vi.fn()
    const onOpen = vi.fn()
    const editableColumns: CollectionColumnOption<Item>[] = [
      { key: 'title', label: '项目名称', primary: true },
      { key: 'status', label: '状态', editable: true, cellEditor: 'select', cellEditorOptions: ['进行中', '待评审', '已完成'] },
      { key: 'budget', label: '预算', align: 'right', editable: true, cellEditor: 'number' },
    ]

    render(
      <CollectionGridList<Item>
        label="可编辑项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={editableColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable={false}
        canOpen
        activeId={null}
        onOpen={onOpen}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        onCellValueChanged={onCellValueChanged}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    const statusCol = lastGridProps?.columnDefs?.find((col: any) => col.colId === 'status')
    const budgetCol = lastGridProps?.columnDefs?.find((col: any) => col.colId === 'budget')
    expect(statusCol?.cellEditor).toBe('agSelectCellEditor')
    expect(statusCol?.cellEditorParams).toEqual({ values: ['进行中', '待评审', '已完成'] })
    expect(budgetCol?.cellEditor).toBe('agNumberCellEditor')
    expect(lastGridProps?.suppressCellFocus).toBe(false)

    // Clicking an editable cell does not accidentally open the detail drawer
    const editableCell = screen.getByTestId('grid-row-RD-101').querySelector('[data-col="status"]')!
    fireEvent.click(editableCell)
    expect(onOpen).not.toHaveBeenCalled()

    // Simulate AG Grid onCellValueChanged
    lastGridProps?.onCellValueChanged?.({
      data: { ...sampleItems[0]!, budget: 99 },
      colDef: { colId: 'budget' },
      oldValue: 42,
      newValue: 99,
      node: { rowPinned: null },
    })
    expect(onCellValueChanged).toHaveBeenCalledWith({
      data: expect.objectContaining({ id: 'RD-101', budget: 99 }),
      columnKey: 'budget',
      oldValue: 42,
      newValue: 99,
    })

    // Verify describeGridFilterModel handles compound AND/OR conditions
    const compoundPills = describeGridFilterModel(
      {
        budget: {
          operator: 'AND',
          conditions: [
            { filterType: 'number', type: 'greaterThanOrEqual', filter: 20 },
            { filterType: 'number', type: 'lessThanOrEqual', filter: 80 },
          ],
        },
      },
      editableColumns,
    )
    expect(compoundPills).toEqual([{ colId: 'budget', label: '预算', summary: '≥ 20 且 ≤ 80' }])
  })

  it('removes dual-engine native/AG Grid toggle from lab/Collection.tsx', () => {
    const source = readFileSync(resolve(__dirname, '../lab/Collection.tsx'), 'utf8')
    expect(source).not.toContain('原生表格')
    expect(source).not.toContain('表格引擎')
    expect(source).not.toContain('tableEngine')
  })
})
