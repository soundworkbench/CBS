// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CollectionGridList,
  CollectionGridTree,
  buildListRowClassRules,
  buildTreeRowClassRules,
} from '../src/collection-grid-adapter'
import {
  CollectionView,
  resolveTableEngine,
  type CollectionColumnOption,
  type HierarchyTreeColumn,
  type HierarchyTreeNode,
} from '../src/records'

interface MockGridProps {
  rowData?: any[]
  pinnedBottomRowData?: any[]
  columnDefs?: any[]
  defaultColDef?: any
  getRowId?: (params: { data: any }) => string
  rowClassRules?: Record<string, (params: { data: any }) => boolean>
  getRowClass?: unknown
  rowSelection?: any
  selectionColumnDef?: any
  domLayout?: string
  rowHeight?: number
  headerHeight?: number
  quickFilterText?: string
  singleClickEdit?: boolean
  suppressCellFocus?: boolean
  onGridReady?: (event: { api: any }) => void
  onRowClicked?: (event: { data: any; event?: { target: EventTarget | null } }) => void
  onCellKeyDown?: (event: { data: any; rowIndex: number; api: any; event: KeyboardEvent }) => void
  onSortChanged?: (event: { api: any }) => void
  onSelectionChanged?: (event: { api: any }) => void
  onColumnResized?: (event: any) => void
  onFilterChanged?: (event: { api: any }) => void
  onCellValueChanged?: (event: any) => void
}

let lastGridProps: MockGridProps | null = null
const mockRedrawRows = vi.fn()
const mockSetFocusedCell = vi.fn()
const mockEnsureIndexVisible = vi.fn()
const mockExportDataAsCsv = vi.fn()
const mockSetFilterModel = vi.fn()
let mockSelectedRows: any[] = []
let mockColumnState: Array<{ colId: string; sort: 'asc' | 'desc' | null }> = []
let mockFilterModel: Record<string, Record<string, unknown>> = {}
let mockFilteredRows: any[] | null = null

function installAgGridMock() {
  lastGridProps = null
  mockRedrawRows.mockClear()
  mockSetFocusedCell.mockClear()
  mockEnsureIndexVisible.mockClear()
  mockExportDataAsCsv.mockClear()
  mockSetFilterModel.mockClear()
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
    getFilterModel: () => mockFilterModel,
    setFilterModel: (next: Record<string, Record<string, unknown>> | null) => {
      mockSetFilterModel(next)
      mockFilterModel = next ? { ...next } : {}
    },
    forEachNodeAfterFilter: (cb: (node: { data: any }) => void) => {
      for (const row of mockFilteredRows ?? lastGridProps?.rowData ?? []) {
        cb({ data: row })
      }
    },
    forEachNode: (cb: (node: { data: any; isSelected: () => boolean; setSelected: (v: boolean) => void }) => void) => {
      for (const row of lastGridProps?.rowData ?? []) {
        let selected = mockSelectedRows.includes(row)
        cb({
          data: row,
          isSelected: () => selected,
          setSelected: (next: boolean) => {
            selected = next
          },
        })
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
        .filter(([, rule]) => typeof rule === 'function' && rule({ data: row }))
        .map(([cls]) => cls)
      const active = matchedClasses.includes('sw-grid-row-active')
      return (
        <div
          key={`${prefix}-${id}`}
          data-testid={`${prefix}${id}`}
          data-active-class={active ? 'sw-grid-row-active' : ''}
          data-row-classes={matchedClasses.join(' ')}
          className={['ag-row', ...matchedClasses].join(' ')}
          onClick={event => props.onRowClicked?.({ data: row, event: { target: event.target } })}
          onKeyDown={event => props.onCellKeyDown?.({ data: row, rowIndex, api, event: event.nativeEvent })}
        >
          {(props.columnDefs ?? []).map((col: any) => (
            <div key={col.colId} data-col={col.colId} data-auto-height={String(Boolean(col.autoHeight))}>
              {col.cellRenderer ? col.cellRenderer({ data: row, value: row?.[col.colId] }) : String(row?.[col.colId] ?? '')}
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
    expect(lastGridProps?.selectionColumnDef).toMatchObject({
      pinned: 'left',
      lockPinned: true,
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

  it('aligns tree first-column header with 24px toggle slot when expandable, omits slot and header offset when flat, and keeps checkbox column unaffected', async () => {
    installAgGridMock()
    const flatOnlyNodes: HierarchyTreeNode<Item>[] = [
      { id: 'RD-101', title: '激光测距模块', data: sampleItems[0]! },
      { id: 'RD-102', title: '微压差变送器', data: sampleItems[1]!, children: [] },
    ]

    // 1. Expandable tree (even when collapsed to level 1) + selectable checkbox column
    const { rerender } = render(
      <CollectionGridTree<Item>
        label="研发任务树"
        tree={{
          nodes: sampleTreeNodes,
          columns: sampleTreeColumns,
          firstColumnLabel: '任务标题',
          defaultExpandedLevel: 1,
        }}
        nodes={sampleTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        selectable
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-TEAM-OPTICS')).toBeTruthy()
    const expandableDefs = lastGridProps?.columnDefs ?? []
    expect(expandableDefs[0]).toMatchObject({
      colId: '__tree__',
      headerName: '任务标题',
      headerClass: 'sw-cv-grid-tree-header',
    })
    // Selection checkbox column must NOT receive the tree header offset class
    expect(lastGridProps?.selectionColumnDef).toMatchObject({
      pinned: 'left',
      lockPinned: true,
    })
    expect(lastGridProps?.selectionColumnDef?.headerClass).toBeUndefined()
    // Non-tree data columns must NOT receive sw-cv-grid-tree-header
    for (const col of expandableDefs.slice(1)) {
      expect(String(col.headerClass ?? '')).not.toContain('sw-cv-grid-tree-header')
    }

    // Branch row renders 18px toggle button with 6px gap; empty-group leaf renders 18px spacer
    const branchRow = screen.getByTestId('grid-row-TEAM-OPTICS')
    const branchCell = branchRow.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(branchCell.style.gap).toBe('6px')
    expect(branchRow.querySelector('[data-slot="grid-tree-toggle"]')).toBeTruthy()

    const leafRow = screen.getByTestId('grid-row-TEAM-EMPTY')
    const leafCell = leafRow.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(leafCell.style.gap).toBe('6px')
    expect(leafRow.querySelector('[data-slot="grid-tree-spacer"]')).toBeTruthy()

    // 2. Flat tree (zero expandable nodes) -> no headerClass offset, no spacer, 0px gap
    rerender(
      <CollectionGridTree<Item>
        label="扁平任务树"
        tree={{
          nodes: flatOnlyNodes,
          columns: sampleTreeColumns,
          firstColumnLabel: '任务标题',
        }}
        nodes={flatOnlyNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen
        selectable
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        onSelect={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-RD-101')).toBeTruthy()
    const flatDefs = lastGridProps?.columnDefs ?? []
    expect(flatDefs[0]?.colId).toBe('__tree__')
    expect(flatDefs[0]?.headerClass).toBeUndefined()

    const flatRow1 = screen.getByTestId('grid-row-RD-101')
    const flatCell1 = flatRow1.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(flatCell1.style.gap).toBe('0')
    expect(flatRow1.querySelector('[data-slot="grid-tree-toggle"]')).toBeNull()
    expect(flatRow1.querySelector('[data-slot="grid-tree-spacer"]')).toBeNull()

    const flatRow2 = screen.getByTestId('grid-row-RD-102')
    expect(flatRow2.querySelector('[data-slot="grid-tree-spacer"]')).toBeNull()

    // 3. Regular non-tree list table is completely unaffected
    rerender(
      <CollectionGridList<Item>
        label="普通列表"
        items={sampleItems}
        getItemId={item => item.id}
        columns={sampleColumns}
        primaryKey="title"
        sort={null}
        sortKeys={[]}
        onSortChange={vi.fn()}
        selectable
        canOpen
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
      />,
    )

    expect(await screen.findByTestId('grid-row-RD-101')).toBeTruthy()
    for (const col of lastGridProps?.columnDefs ?? []) {
      expect(String(col.headerClass ?? '')).not.toContain('sw-cv-grid-tree-header')
    }

    // 4. CSS rule aligns header label by exact 18px toggle + 6px gap = 24px
    const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
    expect(css).toMatch(/\.sw-cv-grid-tree\s+\.sw-cv-grid-tree-header\s+\.ag-header-cell-label\s*\{\s*padding-inline-start:\s*24px;\s*\}/)
  })
})

describe('AG Grid Community v37 native capabilities & resolveTableEngine', () => {
  it('resolves tableEngine: explicit wins, browsers/Playwright default to grid, JSDOM defaults to native', () => {
    const jsdomUa = 'Mozilla/5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/24.0.0'
    const chromeUa = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    const playwrightUa = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36'

    expect(resolveTableEngine('grid', jsdomUa)).toBe('grid')
    expect(resolveTableEngine('native', chromeUa)).toBe('native')
    expect(resolveTableEngine(undefined, chromeUa)).toBe('grid')
    expect(resolveTableEngine(undefined, playwrightUa)).toBe('grid')
    expect(resolveTableEngine(undefined, '')).toBe('grid')
    expect(resolveTableEngine(undefined, jsdomUa)).toBe('native')
  })

  it('omits standalone grid bar by default, integrates export next to Display, moves floatingFilter into Display menu, pins selection column left, and shows filter pills on demand', async () => {
    const { api } = installAgGridMock()
    const user = userEvent.setup()
    const filterableColumns: CollectionColumnOption<Item>[] = [
      { key: 'title', label: '项目名称', primary: true, pinned: 'left', filter: 'text' },
      { key: 'status', label: '状态', filter: 'text' },
      { key: 'budget', label: '预算', align: 'right', filter: 'number', summary: 'sum', summaryFormat: v => `${v.toFixed(1)}` },
      { key: 'due', label: '计划日期', filter: 'date', filterValueGetter: item => item.due },
    ]

    const { container } = render(
      <CollectionView<Item>
        label="研发项目"
        items={sampleItems}
        getItemId={item => item.id}
        columns={filterableColumns}
        modes={['list', 'cards']}
        tableEngine="grid"
        exportable={{ fileName: 'projects.csv' }}
        summaryRow={{ label: '合计' }}
        bulkActions={(_selected, clear) => (
          <button type="button" onClick={clear}>批量处理</button>
        )}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()

    // 1. Default state: zero standalone secondary grid bar above AG Grid
    expect(container.querySelector('[data-slot="collection-grid-bar"]')).toBeNull()
    expect(screen.queryByRole('button', { name: '列筛选行' })).toBeNull()
    expect(screen.queryByRole('button', { name: '导出 CSV' })).toBeNull()

    // 2. Selection checkbox column is pinned left before pinned primary column
    expect(lastGridProps?.selectionColumnDef).toMatchObject({
      pinned: 'left',
      lockPinned: true,
    })
    const byId = Object.fromEntries((lastGridProps?.columnDefs ?? []).map((c: any) => [c.colId, c]))
    expect(byId.title.pinned).toBe('left')

    // Column filter types mapped to free AG Grid Community filters
    expect(byId.title.filter).toBe('agTextColumnFilter')
    expect(byId.budget.filter).toBe('agNumberColumnFilter')
    expect(byId.due.filter).toBe('agDateColumnFilter')
    expect(typeof byId.due.filterParams?.comparator).toBe('function')
    expect(byId.due.filterParams.comparator(new Date(2026, 5, 3), '2026-06-03')).toBe(0)
    expect(byId.due.filterParams.comparator(new Date(2026, 5, 4), '2026-06-03')).toBe(-1)
    expect(byId.due.filterParams.comparator(new Date(2026, 5, 2), '2026-06-03')).toBe(1)

    // 3. Export button sits in main toolbar .sw-cv-controls right next to「显示」button
    const controls = container.querySelector('.sw-cv-controls') as HTMLElement
    const displayBtn = within(controls).getByRole('button', { name: '显示' })
    const exportBtn = within(controls).getByRole('button', { name: '导出' })
    expect(exportBtn.getAttribute('data-slot')).toBe('grid-export-csv')
    expect(exportBtn.getAttribute('title')).toBe('导出当前视图 CSV')
    expect(displayBtn.nextElementSibling).toBe(exportBtn)

    // Clicking「导出」calls AG Grid native exportDataAsCsv
    fireEvent.click(exportBtn)
    expect(mockExportDataAsCsv).toHaveBeenCalledWith({
      fileName: 'projects.csv',
      columnKeys: ['title', 'status', 'budget', 'due'],
    })

    // 4.「显示列筛选行」toggle lives inside「显示」dropdown menu, default off, toggles floatingFilter
    expect(lastGridProps?.defaultColDef?.floatingFilter).toBe(false)
    await user.click(displayBtn)
    const floatingToggle = screen.getByRole('menuitemcheckbox', { name: '显示列筛选行' })
    expect(floatingToggle.getAttribute('aria-checked')).toBe('false')
    await user.click(floatingToggle)
    expect(floatingToggle.getAttribute('aria-checked')).toBe('true')
    expect(lastGridProps?.defaultColDef?.floatingFilter).toBe(true)
    expect(lastGridProps?.columnDefs?.find((c: any) => c.colId === 'budget')?.floatingFilter).toBe(true)
    await user.keyboard('{Escape}')

    // Pinned bottom summary row starts with sum of all 3 items (42 + 18 + 86 = 146.0)
    expect(screen.getByTestId('grid-pinned-bottom-row-__sw_summary__').textContent).toContain('146.0')
    expect(screen.getByTestId('grid-pinned-bottom-row-__sw_summary__').textContent).toContain('合计（3 项）')

    // 5. Active column filter pills bar appears ONLY when column filters are active
    mockFilterModel = {
      budget: { filterType: 'number', type: 'greaterThan', filter: 30 },
      status: { filterType: 'text', type: 'contains', filter: '进行中' },
    }
    mockFilteredRows = [sampleItems[0]!]
    lastGridProps?.onFilterChanged?.({ api })

    expect(await screen.findByText(/大于 30/)).toBeTruthy()
    expect(container.querySelector('[data-slot="collection-grid-bar"]')).toBeTruthy()
    expect(screen.getByText(/包含 进行中/)).toBeTruthy()
    expect(screen.getByTestId('grid-pinned-bottom-row-__sw_summary__').textContent).toContain('42.0')
    expect(screen.getByTestId('grid-pinned-bottom-row-__sw_summary__').textContent).toContain('合计（1 项）')

    // Clear a single filter pill
    fireEvent.click(screen.getByRole('button', { name: '清除状态筛选' }))
    expect(mockSetFilterModel).toHaveBeenLastCalledWith({
      budget: { filterType: 'number', type: 'greaterThan', filter: 30 },
    })

    // Clear all column filters -> compact bar disappears again
    fireEvent.click(screen.getByRole('button', { name: '清除筛选' }))
    expect(mockSetFilterModel).toHaveBeenLastCalledWith(null)
    expect(container.querySelector('[data-slot="collection-grid-bar"]')).toBeNull()

    // When rows are selected, top-right「导出」exports selected rows directly
    mockSelectedRows = [sampleItems[0]!]
    lastGridProps?.onSelectionChanged?.({ api })
    await waitFor(() => {
      expect(exportBtn.getAttribute('title')).toBe('导出已选 1 条记录 CSV')
    })
    mockExportDataAsCsv.mockClear()
    fireEvent.click(exportBtn)
    expect(mockExportDataAsCsv).toHaveBeenCalledWith({
      fileName: 'projects.csv',
      columnKeys: ['title', 'status', 'budget', 'due'],
      onlySelected: true,
    })

    // Switching to cards mode hides grid-only「导出」button
    await user.click(screen.getByRole('radio', { name: '卡片视图' }))
    expect(screen.queryByRole('button', { name: '导出' })).toBeNull()
  })

  it('wires colDef editable/cellEditor/cellEditorParams/valueParser and onCellValueChanged for select, number, and text', async () => {
    installAgGridMock()
    const onCellValueChanged = vi.fn()
    const editableColumns: CollectionColumnOption<Item>[] = [
      { key: 'title', label: '项目名称', primary: true, editable: true, editor: 'text' },
      { key: 'status', label: '状态', editable: true, editor: 'select', editorOptions: ['进行中', '待评审', '已完成'] },
      { key: 'budget', label: '预算', align: 'right', editable: true, editor: 'number', summary: 'sum' },
      { key: 'due', label: '计划日期' },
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
        canOpen={false}
        activeId={null}
        onOpen={vi.fn()}
        selectedIds={[]}
        onSelectedIdsChange={vi.fn()}
        onCellValueChanged={onCellValueChanged}
        summaryRow={{ label: '合计' }}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(lastGridProps?.singleClickEdit).toBe(false)
    expect(lastGridProps?.suppressCellFocus).toBe(false)

    const byId = Object.fromEntries((lastGridProps?.columnDefs ?? []).map((c: any) => [c.colId, c]))
    const summaryRow = lastGridProps?.pinnedBottomRowData?.[0]

    // Text editor colDef
    expect(byId.title.cellEditor).toBe('agTextCellEditor')
    expect(byId.title.editable({ data: sampleItems[0] })).toBe(true)
    expect(byId.title.editable({ data: summaryRow })).toBe(false)
    expect(byId.title.valueParser({ newValue: '  新名称  ', oldValue: '激光测距模块' })).toBe('新名称')

    // Select editor colDef
    expect(byId.status.cellEditor).toBe('agSelectCellEditor')
    expect(byId.status.cellEditorParams).toEqual({ values: ['进行中', '待评审', '已完成'] })
    expect(byId.status.editable({ data: sampleItems[0] })).toBe(true)

    // Number editor colDef & valueParser rejects invalid input
    expect(byId.budget.cellEditor).toBe('agNumberCellEditor')
    expect(byId.budget.valueParser({ newValue: '55.5', oldValue: 42 })).toBe(55.5)
    expect(byId.budget.valueParser({ newValue: 'abc', oldValue: 42 })).toBe(42)
    expect(byId.budget.valueParser({ newValue: '', oldValue: 42 })).toBe(42)

    // Non-editable column has no cellEditor
    expect(byId.due.editable).toBeUndefined()
    expect(byId.due.cellEditor).toBeUndefined()

    // onCellValueChanged callback wiring
    lastGridProps?.onCellValueChanged?.({
      data: sampleItems[0],
      colDef: { colId: 'budget' },
      oldValue: 42,
      newValue: 60,
    })
    expect(onCellValueChanged).toHaveBeenCalledWith({
      item: sampleItems[0],
      id: 'RD-101',
      columnKey: 'budget',
      oldValue: 42,
      newValue: 60,
    })

    // Ignores summary row & no-op edits
    onCellValueChanged.mockClear()
    lastGridProps?.onCellValueChanged?.({
      data: summaryRow,
      colDef: { colId: 'budget' },
      oldValue: 146,
      newValue: 200,
    })
    lastGridProps?.onCellValueChanged?.({
      data: sampleItems[0],
      colDef: { colId: 'budget' },
      oldValue: 42,
      newValue: 42,
    })
    expect(onCellValueChanged).not.toHaveBeenCalled()
  })

  it('skips AG Grid quickFilterText when manual or getSearchText is provided so non-displayed field hits are never dropped', async () => {
    installAgGridMock()
    interface SecretItem extends Item {
      secretCode: string
    }
    const secretItems: SecretItem[] = [
      { ...sampleItems[0]!, secretCode: 'HIDDEN-ALPHA' },
      { ...sampleItems[1]!, secretCode: 'HIDDEN-BETA' },
    ]
    const visibleOnlyColumns: CollectionColumnOption<SecretItem>[] = [
      { key: 'title', label: '项目名称', primary: true },
      { key: 'status', label: '状态' },
    ]

    const { rerender } = render(
      <CollectionView<SecretItem>
        label="涉密项目"
        items={secretItems}
        getItemId={item => item.id}
        columns={visibleOnlyColumns}
        tableEngine="grid"
        search="HIDDEN-ALPHA"
        getSearchText={item => `${item.title} ${item.secretCode}`}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    // Matched by non-displayed secretCode -> 1 row kept, quickFilterText skipped (undefined)
    expect(lastGridProps?.rowData).toHaveLength(1)
    expect(lastGridProps?.rowData?.[0]?.id).toBe('RD-101')
    expect(lastGridProps?.quickFilterText).toBeUndefined()

    // Manual mode -> quickFilterText skipped (undefined)
    rerender(
      <CollectionView<SecretItem>
        label="涉密项目"
        items={secretItems}
        getItemId={item => item.id}
        columns={visibleOnlyColumns}
        tableEngine="grid"
        manual
        search="激光"
      />,
    )
    expect(lastGridProps?.quickFilterText).toBeUndefined()

    // Neither manual nor getSearchText -> quickFilterText receives search
    rerender(
      <CollectionView<SecretItem>
        label="涉密项目"
        items={secretItems}
        getItemId={item => item.id}
        columns={visibleOnlyColumns}
        tableEngine="grid"
        search="激光"
      />,
    )
    expect(lastGridProps?.quickFilterText).toBe('激光')
  })

  it('removes dual-engine switcher and hand-rolled filters from lab/Collection.tsx', () => {
    const source = readFileSync(resolve(__dirname, '../lab/Collection.tsx'), 'utf8')
    expect(source).not.toContain('原生表格')
    expect(source).not.toContain('表格引擎')
    expect(source).not.toContain('filters={filters}')
    expect(source).not.toContain('ag-grid-enterprise')
    expect(source).toContain('exportable=')
    expect(source).toContain('summaryRow=')
    expect(source).toContain('onCellValueChanged=')
  })

  it('supports exportable, floatingFilter toggle in Display menu, columnPresets, and quickFilters in grid tree mode', async () => {
    const { api } = installAgGridMock()
    const user = userEvent.setup()
    const onPresetChange = vi.fn()
    const onQuickFilterChange = vi.fn()

    const { container } = render(
      <CollectionView<Item>
        label="工程 BOM"
        items={[...sampleItems, ...sampleTreeNodes.map(n => n.data)]}
        getItemId={item => item.id}
        modes={['tree']}
        tableEngine="grid"
        exportable={{ fileName: 'bom.csv' }}
        bulkActions={(_selected, clear) => (
          <button type="button" onClick={clear}>批量处理</button>
        )}
        tree={{
          nodes: sampleTreeNodes,
          columns: sampleTreeColumns,
          firstColumnLabel: '节点名称',
          columnPresets: [
            { id: 'all', label: '全量列', columnKeys: ['status', 'budget', 'due'] },
            { id: 'cost', label: '成本视图', columnKeys: ['budget'] },
          ],
          onPresetChange,
          quickFilters: [
            {
              id: 'high-budget',
              label: '高预算',
              tone: 'warning',
              match: node => !node.data.isGroup && node.data.budget >= 30,
            },
            {
              id: 'pending',
              label: '待评审',
              tone: 'info',
              match: node => !node.data.isGroup && node.data.status === '待评审',
            },
          ],
          onQuickFilterChange,
        }}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()

    // 1. Export button renders next to Display in tree mode and calls exportDataAsCsv
    const controls = container.querySelector('.sw-cv-controls') as HTMLElement
    const displayBtn = within(controls).getByRole('button', { name: '显示' })
    const exportBtn = within(controls).getByRole('button', { name: '导出' })
    expect(exportBtn.getAttribute('data-slot')).toBe('grid-export-csv')

    fireEvent.click(exportBtn)
    expect(mockExportDataAsCsv).toHaveBeenCalledWith({
      fileName: 'bom.csv',
      columnKeys: ['__tree__', 'status', 'budget', 'due'],
    })

    // 2. Display menu includes「显示列筛选行」and toggles floatingFilter on tree grid
    expect(lastGridProps?.defaultColDef?.floatingFilter).toBe(false)
    await user.click(displayBtn)
    const floatingToggle = screen.getByRole('menuitemcheckbox', { name: '显示列筛选行' })
    expect(floatingToggle.getAttribute('aria-checked')).toBe('false')
    await user.click(floatingToggle)
    expect(floatingToggle.getAttribute('aria-checked')).toBe('true')
    expect(lastGridProps?.defaultColDef?.floatingFilter).toBe(true)
    expect(lastGridProps?.columnDefs?.find((c: any) => c.colId === '__tree__')?.floatingFilter).toBe(true)
    expect(lastGridProps?.columnDefs?.find((c: any) => c.colId === 'budget')?.filter).toBe('agNumberColumnFilter')
    await user.keyboard('{Escape}')

    // Column filter pills appear on filter change and clear cleanly
    mockFilterModel = { __tree__: { filterType: 'text', type: 'contains', filter: '激光' } }
    lastGridProps?.onFilterChanged?.({ api })
    expect(await screen.findByText(/包含 激光/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '清除节点名称筛选' }))
    expect(mockSetFilterModel).toHaveBeenLastCalledWith(null)
    expect(container.querySelector('[data-slot="collection-grid-bar"]')).toBeNull()

    // 3. columnPresets renders in tree toolbar and switches active columns
    const presetsGroup = container.querySelector('[data-slot="tree-column-presets"]') as HTMLElement
    expect(presetsGroup).toBeTruthy()
    const costPresetBtn = within(presetsGroup).getByRole('button', { name: '成本视图' })
    fireEvent.click(costPresetBtn)
    expect(onPresetChange).toHaveBeenCalledWith('cost')
    expect(costPresetBtn.getAttribute('aria-pressed')).toBe('true')
    expect((lastGridProps?.columnDefs ?? []).map((c: any) => c.colId)).toEqual(['__tree__', 'budget'])

    // Export respects active preset columns
    fireEvent.click(exportBtn)
    expect(mockExportDataAsCsv).toHaveBeenLastCalledWith({
      fileName: 'bom.csv',
      columnKeys: ['__tree__', 'budget'],
    })

    // 4. quickFilters renders chips with counts, filters tree preserving ancestors, and toggles off
    const qfGroup = container.querySelector('[data-slot="tree-quick-filters"]') as HTMLElement
    expect(qfGroup).toBeTruthy()
    const highBudgetChip = within(qfGroup).getByRole('button', { name: /高预算/ })
    expect(highBudgetChip.textContent).toContain('1')
    expect(highBudgetChip.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(highBudgetChip)
    expect(onQuickFilterChange).toHaveBeenCalledWith('high-budget')
    expect(highBudgetChip.getAttribute('aria-pressed')).toBe('true')
    // Preserves ancestor TEAM-OPTICS + matched leaf RD-101, excludes TEAM-SENSOR / RD-102 / TEAM-EMPTY
    expect((lastGridProps?.rowData ?? []).map((row: any) => row.id)).toEqual(['TEAM-OPTICS', 'RD-101'])

    // Second click clears quickFilter and restores all rows
    fireEvent.click(highBudgetChip)
    expect(onQuickFilterChange).toHaveBeenLastCalledWith(null)
    expect(highBudgetChip.getAttribute('aria-pressed')).toBe('false')
    expect((lastGridProps?.rowData ?? []).map((row: any) => row.id)).toContain('TEAM-SENSOR')
  })

  it('omits columnPresets and quickFilters containers when not provided in CollectionGridTree', async () => {
    installAgGridMock()
    const { container } = render(
      <CollectionGridTree<Item>
        label="需求树"
        tree={{ nodes: sampleTreeNodes, columns: sampleTreeColumns }}
        nodes={sampleTreeNodes}
        columns={sampleTreeColumns}
        activeId={null}
        canOpen={false}
        onSelect={() => {}}
      />,
    )

    expect(await screen.findByTestId('ag-grid-mock')).toBeTruthy()
    expect(container.querySelector('[data-slot="tree-column-presets"]')).toBeNull()
    expect(container.querySelector('[data-slot="tree-quick-filters"]')).toBeNull()
  })
})
