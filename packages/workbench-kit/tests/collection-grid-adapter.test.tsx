// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CollectionGridList,
  CollectionGridTree,
  buildListRowClassRules,
  buildTreeRowClassRules,
} from '../src/collection-grid-adapter'
import { CollectionView, type CollectionColumnOption, type HierarchyTreeColumn, type HierarchyTreeNode } from '../src/records'

interface MockGridProps {
  rowData?: any[]
  columnDefs?: any[]
  defaultColDef?: any
  getRowId?: (params: { data: any }) => string
  rowClassRules?: Record<string, (params: { data: any }) => boolean>
  getRowClass?: unknown
  rowSelection?: unknown
  domLayout?: string
  rowHeight?: number
  headerHeight?: number
  onGridReady?: (event: { api: any }) => void
  onRowClicked?: (event: { data: any; event?: { target: EventTarget | null } }) => void
  onSortChanged?: (event: { api: any }) => void
  onSelectionChanged?: (event: { api: any }) => void
  onColumnResized?: (event: any) => void
}

let lastGridProps: MockGridProps | null = null
const mockRedrawRows = vi.fn()
let mockSelectedRows: any[] = []
let mockColumnState: Array<{ colId: string; sort: 'asc' | 'desc' | null }> = []

function installAgGridMock() {
  lastGridProps = null
  mockRedrawRows.mockClear()
  mockSelectedRows = []
  mockColumnState = []

  const api = {
    isDestroyed: () => false,
    redrawRows: (...args: unknown[]) => mockRedrawRows(...args),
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

    return (
      <div data-testid="ag-grid-mock" data-dom-layout={props.domLayout}>
        {(props.rowData ?? []).map((row, rowIndex) => {
          const id = props.getRowId ? props.getRowId({ data: row }) : String(rowIndex)
          const active = props.rowClassRules?.['sw-grid-row-active']?.({ data: row }) ?? false
          return (
            <div
              key={id}
              data-testid={`grid-row-${id}`}
              data-active-class={active ? 'sw-grid-row-active' : ''}
              className={active ? 'ag-row sw-grid-row-active' : 'ag-row'}
              onClick={event => props.onRowClicked?.({ data: row, event: { target: event.target } })}
            >
              {(props.columnDefs ?? []).map((col: any) => (
                <div key={col.colId} data-col={col.colId} data-auto-height={String(Boolean(col.autoHeight))}>
                  {col.cellRenderer ? col.cellRenderer({ data: row, value: row?.[col.colId] }) : String(row?.[col.colId] ?? '')}
                </div>
              ))}
            </div>
          )
        })}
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
