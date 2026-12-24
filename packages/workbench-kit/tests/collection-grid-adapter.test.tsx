// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ColDef, GridApi, IRowNode } from 'ag-grid-community'
import { CollectionGridAdapter, buildCollectionListColumnDefs } from '../src/collection-grid-adapter'
import { CollectionView, type CollectionColumnOption, type CollectionSort } from '../src/collection-view'
import { GRID_TREE_INDENT_PX, type FlatGridTreeRow } from '../src/grid'
import type { HierarchyTreeColumn, HierarchyTreeNode } from '../src/hierarchy-tree-table'

interface DemoItem {
  id: string
  title: string
  owner: string
  budget: number
  team: string
}

const demoItems: DemoItem[] = [
  { id: 'RD-1', title: '激光测距模块', owner: '林清', budget: 42.5, team: '光学组' },
  { id: 'RD-2', title: '微压差变送器', owner: '陈默', budget: 18.0, team: '传感组' },
  { id: 'RD-3', title: '红外测温探头', owner: '林清', budget: 31.2, team: '热工组' },
]

const demoColumns: CollectionColumnOption<DemoItem>[] = [
  { key: 'title', label: '项目名称', primary: true },
  { key: 'owner', label: '负责人', align: 'center' },
  { key: 'budget', label: '预算（万元）', align: 'right', render: item => item.budget.toFixed(1) },
]

const demoTreeNodes: HierarchyTreeNode<DemoItem>[] = [
  {
    id: 'GROUP-OPTICS',
    title: '光学组',
    data: { id: 'GROUP-OPTICS', title: '光学组', owner: '', budget: 0, team: '光学组' },
    children: [
      { id: 'RD-1', title: '激光测距模块', data: demoItems[0]! },
    ],
  },
  {
    id: 'GROUP-SENSOR',
    title: '传感组',
    data: { id: 'GROUP-SENSOR', title: '传感组', owner: '', budget: 0, team: '传感组' },
    children: [
      { id: 'RD-2', title: '微压差变送器', data: demoItems[1]! },
    ],
  },
]

const demoTreeColumns: HierarchyTreeColumn<DemoItem>[] = [
  { key: 'owner', label: '负责人', render: item => item.owner || null },
  { key: 'budget', label: '预算（万元）', value: item => (item.id.startsWith('GROUP-') ? undefined : item.budget), aggregate: 'sum', format: value => value.toFixed(1) },
]

interface MockAgGridProps<Row = any> {
  rowData?: Row[]
  columnDefs?: ColDef<Row>[]
  defaultColDef?: ColDef<Row>
  getRowId?: (params: { data: Row }) => string
  rowSelection?: { mode: string; checkboxes?: boolean; headerCheckbox?: boolean; enableClickSelection?: boolean }
  onGridReady?: (event: { api: GridApi<Row> }) => void
  onSelectionChanged?: (event: { api: GridApi<Row> }) => void
  onSortChanged?: (event: { api: GridApi<Row> }) => void
  onRowClicked?: (event: { data?: Row; event?: Event | null }) => void
}

const mockGridState: {
  props: MockAgGridProps | null
  api: any
  nodes: any[]
  withParams: ReturnType<typeof vi.fn>
} = {
  props: null,
  api: null,
  nodes: [],
  withParams: vi.fn((params: object) => params),
}

function MockAgGridReact(props: MockAgGridProps) {
  mockGridState.props = props
  const selectedSetRef = React.useRef<Set<string>>(new Set())
  const columnStateRef = React.useRef<{ colId: string; sort: 'asc' | 'desc' | null }[]>([])

  const rows = props.rowData ?? []
  const nodes = rows.map(row => {
    const id = props.getRowId ? props.getRowId({ data: row }) : String((row as { id?: string }).id ?? '')
    return {
      id,
      data: row,
      isSelected: () => selectedSetRef.current.has(id),
    } as unknown as IRowNode
  })
  mockGridState.nodes = nodes

  const api = React.useMemo(
    () => ({
      forEachNode: (cb: (node: IRowNode) => void) => {
        for (const node of mockGridState.nodes) cb(node)
      },
      setNodesSelected: ({ nodes: targetNodes, newValue }: { nodes: IRowNode[]; newValue: boolean }) => {
        for (const node of targetNodes) {
          if (node.id == null) continue
          if (newValue) selectedSetRef.current.add(node.id)
          else selectedSetRef.current.delete(node.id)
        }
      },
      getSelectedNodes: () => mockGridState.nodes.filter(node => node.id != null && selectedSetRef.current.has(node.id)),
      getColumnState: () => columnStateRef.current,
      __setColumnSort: (colId: string, sort: 'asc' | 'desc' | null) => {
        columnStateRef.current = sort ? [{ colId, sort }] : []
        mockGridState.props?.onSortChanged?.({ api: api as unknown as GridApi })
      },
      __toggleSelectRow: (id: string) => {
        if (selectedSetRef.current.has(id)) selectedSetRef.current.delete(id)
        else selectedSetRef.current.add(id)
        mockGridState.props?.onSelectionChanged?.({ api: api as unknown as GridApi })
      },
    }),
    [],
  )
  mockGridState.api = api

  React.useEffect(() => {
    props.onGridReady?.({ api: api as unknown as GridApi })
  }, [])

  return (
    <div data-testid="mock-ag-grid" data-row-count={rows.length}>
      <div data-testid="mock-headers">
        {(props.columnDefs ?? []).map(col => (
          <span
            key={col.colId ?? col.headerName}
            data-col-id={col.colId}
            data-header-class={typeof col.headerClass === 'string' ? col.headerClass : ''}
            data-cell-class={typeof col.cellClass === 'string' ? col.cellClass : ''}
            data-sortable={String(Boolean(col.sortable))}
            data-sort={col.sort ?? ''}
          >
            {col.headerName}
          </span>
        ))}
      </div>
      <div data-testid="mock-rows">
        {rows.map((row, rowIndex) => {
          const id = props.getRowId ? props.getRowId({ data: row }) : String(rowIndex)
          return (
            <div
              key={id}
              data-testid={`mock-row-${id}`}
              data-row-id={id}
              onClick={event => props.onRowClicked?.({ data: row, event: event.nativeEvent })}
            >
              {(props.columnDefs ?? []).map(col => {
                const Renderer = col.cellRenderer
                const value = typeof col.valueGetter === 'function'
                  ? (col.valueGetter as (p: { data: unknown }) => unknown)({ data: row })
                  : undefined
                return (
                  <div
                    key={col.colId ?? col.headerName}
                    data-cell-col={col.colId}
                    className={typeof col.cellClass === 'string' ? col.cellClass : undefined}
                  >
                    {typeof Renderer === 'function' ? <Renderer data={row} value={value} /> : String(value ?? '')}
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function setupMockAgGridProvider() {
  mockGridState.props = null
  mockGridState.api = null
  mockGridState.nodes = []
  mockGridState.withParams.mockClear()
  const load = vi.fn(([id]: string[], loaded: (provider: object) => void) => {
    if (id === 'ag-grid-react') loaded({ AgGridReact: MockAgGridReact })
    else loaded({ AllCommunityModule: {}, themeQuartz: { withParams: mockGridState.withParams } })
  })
  vi.stubGlobal('requirejs', load)
  return { captured: mockGridState, withParams: mockGridState.withParams, load }
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('CollectionGridAdapter', () => {
  it('maps list columns with strict right alignment for numeric columns and supports sort callback', async () => {
    const { captured } = setupMockAgGridProvider()
    const onSortChange = vi.fn()

    const colDefs = buildCollectionListColumnDefs({
      columns: demoColumns,
      primaryKey: 'title',
      sort: { key: 'budget', direction: 'desc' },
      sortKeys: ['title', 'budget'],
      hasExternalSort: true,
      canOpen: true,
      getItemId: item => item.id,
    })

    expect(colDefs[0]?.sortable).toBe(true)
    expect(colDefs[1]?.sortable).toBe(false)
    expect(colDefs[1]?.headerClass).toBe('sw-grid-align-center')
    expect(colDefs[1]?.cellClass).toBe('sw-grid-align-center')
    expect(colDefs[2]?.headerClass).toBe('sw-grid-align-right')
    expect(colDefs[2]?.cellClass).toBe('sw-grid-align-right')
    expect(colDefs[2]?.sort).toBe('desc')
    expect(colDefs[2]?.resizable).toBe(true)
    expect(colDefs[2]?.suppressMovable).toBe(false)

    render(
      <CollectionGridAdapter<DemoItem>
        mode="list"
        label="研发项目"
        items={demoItems}
        getItemId={item => item.id}
        columns={demoColumns}
        primaryKey="title"
        sort={{ key: 'budget', direction: 'desc' }}
        sortKeys={['title', 'budget']}
        onSortChange={onSortChange}
      />,
    )

    const grid = await screen.findByTestId('mock-ag-grid')
    expect(grid.getAttribute('data-row-count')).toBe('3')
    const budgetHeader = grid.querySelector('[data-col-id="budget"]')
    expect(budgetHeader?.getAttribute('data-header-class')).toBe('sw-grid-align-right')
    expect(budgetHeader?.getAttribute('data-cell-class')).toBe('sw-grid-align-right')
    expect(budgetHeader?.getAttribute('data-sort')).toBe('desc')

    captured.api.__setColumnSort('title', 'asc')
    expect(onSortChange).toHaveBeenCalledWith({ key: 'title', direction: 'asc' } satisfies CollectionSort)
  })

  it('syncs multi-row selection with selectedIds and invokes onOpen on row or primary button click', async () => {
    const { captured } = setupMockAgGridProvider()
    const onSelectionChange = vi.fn()
    const onOpen = vi.fn()

    const { rerender } = render(
      <CollectionGridAdapter<DemoItem>
        mode="list"
        label="研发项目"
        items={demoItems}
        getItemId={item => item.id}
        columns={demoColumns}
        primaryKey="title"
        selectable
        selectedIds={['RD-1']}
        onSelectionChange={onSelectionChange}
        canOpen
        onOpen={onOpen}
      />,
    )

    await screen.findByTestId('mock-ag-grid')
    expect(captured.props?.rowSelection).toEqual({
      mode: 'multiRow',
      checkboxes: true,
      headerCheckbox: true,
      enableClickSelection: false,
    })

    // External selectedIds synced to AG Grid on mount
    await waitFor(() => {
      expect(captured.api.getSelectedNodes().map((n: IRowNode) => n.id)).toEqual(['RD-1'])
    })

    // User selects RD-2 inside AG Grid -> emits onSelectionChange
    captured.api.__toggleSelectRow('RD-2')
    expect(onSelectionChange).toHaveBeenCalledWith(['RD-1', 'RD-2'])

    // External clear syncs back to AG Grid without looping
    onSelectionChange.mockClear()
    rerender(
      <CollectionGridAdapter<DemoItem>
        mode="list"
        label="研发项目"
        items={demoItems}
        getItemId={item => item.id}
        columns={demoColumns}
        primaryKey="title"
        selectable
        selectedIds={[]}
        onSelectionChange={onSelectionChange}
        canOpen
        onOpen={onOpen}
      />,
    )
    await waitFor(() => {
      expect(captured.api.getSelectedNodes()).toEqual([])
    })
    expect(onSelectionChange).not.toHaveBeenCalled()

    // Clicking primary column button triggers onOpen once (without row click double-fire)
    fireEvent.click(screen.getByRole('button', { name: '激光测距模块' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenLastCalledWith(demoItems[0])

    // Clicking a non-interactive cell on row RD-2 triggers onOpen
    fireEvent.click(screen.getByTestId('mock-row-RD-2'))
    expect(onOpen).toHaveBeenCalledTimes(2)
    expect(onOpen).toHaveBeenLastCalledWith(demoItems[1])
  })

  it('flattens, filters, and toggles tree rows with 20px no-vertical-line indent and numeric sum right alignment', async () => {
    const { captured } = setupMockAgGridProvider()
    const onOpen = vi.fn()
    const onVisibleIdsChange = vi.fn()

    render(
      <CollectionGridAdapter<DemoItem>
        mode="tree"
        label="研发项目树表"
        tree={{
          nodes: demoTreeNodes,
          columns: demoTreeColumns,
          firstColumnLabel: '分组与项目',
          onVisibleIdsChange,
        }}
        canOpen
        onOpen={onOpen}
      />,
    )

    const grid = await screen.findByTestId('mock-ag-grid')
    // Expanded by default: 2 groups + 2 children = 4 rows
    expect(grid.getAttribute('data-row-count')).toBe('4')
    expect(onVisibleIdsChange).toHaveBeenLastCalledWith(['GROUP-OPTICS', 'RD-1', 'GROUP-SENSOR', 'RD-2'])

    // Numeric column is strictly right-aligned
    const budgetHeader = grid.querySelector('[data-col-id="budget"]')
    expect(budgetHeader?.getAttribute('data-header-class')).toBe('sw-grid-align-right')
    expect(budgetHeader?.getAttribute('data-cell-class')).toBe('sw-grid-align-right')

    // Child row has depth * 20px indent and no vertical connector border
    const childRowEl = screen.getByTestId('mock-row-RD-1')
    const treeCell = childRowEl.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(treeCell.style.paddingInlineStart).toBe(`${1 * GRID_TREE_INDENT_PX}px`)
    expect(treeCell.style.borderLeft).toBe('')

    // Group row shows aggregated sum (42.5)
    const groupRowEl = screen.getByTestId('mock-row-GROUP-OPTICS')
    expect(groupRowEl.textContent).toContain('42.5')

    // Toggle collapse on GROUP-OPTICS -> removes RD-1 from flattened rows without triggering onOpen
    const toggleBtn = groupRowEl.querySelector('[data-slot="grid-tree-toggle"]') as HTMLButtonElement
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(toggleBtn)
    expect(onOpen).not.toHaveBeenCalled()

    await waitFor(() => {
      expect(screen.getByTestId('mock-ag-grid').getAttribute('data-row-count')).toBe('3')
    })
    expect(screen.queryByTestId('mock-row-RD-1')).toBeNull()
    expect((captured.props?.rowData as FlatGridTreeRow<unknown>[]).map(r => r.id)).toEqual([
      'GROUP-OPTICS',
      'GROUP-SENSOR',
      'RD-2',
    ])

    // Expand again -> RD-1 returns
    fireEvent.click(screen.getByTestId('mock-row-GROUP-OPTICS').querySelector('[data-slot="grid-tree-toggle"]')!)
    await waitFor(() => {
      expect(screen.getByTestId('mock-ag-grid').getAttribute('data-row-count')).toBe('4')
    })

    // Clicking title button fires onOpen with node data
    fireEvent.click(screen.getByRole('button', { name: '激光测距模块' }))
    expect(onOpen).toHaveBeenCalledWith(demoItems[0])
  })

  it('filters tree nodes via filterGridTree preserving ancestors', async () => {
    setupMockAgGridProvider()

    render(
      <CollectionGridAdapter<DemoItem>
        mode="tree"
        label="过滤树表"
        tree={{
          nodes: demoTreeNodes,
          columns: demoTreeColumns,
        }}
        treeFilter={node => node.data.title.includes('微压差')}
      />,
    )

    const grid = await screen.findByTestId('mock-ag-grid')
    expect(grid.getAttribute('data-row-count')).toBe('2')
    expect(screen.getByTestId('mock-row-GROUP-SENSOR')).toBeTruthy()
    expect(screen.getByTestId('mock-row-RD-2')).toBeTruthy()
    expect(screen.queryByTestId('mock-row-GROUP-OPTICS')).toBeNull()
  })

  it('integrates with CollectionView when tableEngine="grid" while sharing search and bulk actions', async () => {
    const { captured } = setupMockAgGridProvider()
    const onActiveIdChange = vi.fn()

    render(
      <CollectionView<DemoItem>
        label="研发项目"
        items={demoItems}
        getItemId={item => item.id}
        columns={demoColumns}
        modes={['list', 'tree']}
        tableEngine="grid"
        gridHeight={420}
        onActiveIdChange={onActiveIdChange}
        bulkActions={selected => <button type="button">批量处理({selected.length})</button>}
        tree={{
          nodes: demoTreeNodes,
          columns: demoTreeColumns,
        }}
      />,
    )

    // List mode uses lazy CollectionGridAdapter
    const grid = await screen.findByTestId('mock-ag-grid')
    expect(grid.getAttribute('data-row-count')).toBe('3')

    // Search filters rows passed to AG Grid
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索研发项目' }), { target: { value: '激光' } })
    await waitFor(() => {
      expect(screen.getByTestId('mock-ag-grid').getAttribute('data-row-count')).toBe('1')
    })

    // Selecting row in AG Grid shows CollectionView's BulkActionBar
    captured.api.__toggleSelectRow('RD-1')
    expect(await screen.findByRole('button', { name: '批量处理(1)' })).toBeTruthy()

    // Switch to tree mode -> renders tree grid adapter
    fireEvent.click(screen.getByRole('radio', { name: '树表视图' }))
    await waitFor(() => {
      const container = document.querySelector('[data-slot="collection-grid"]')
      expect(container?.getAttribute('data-grid-mode')).toBe('tree')
    })
  })
})
