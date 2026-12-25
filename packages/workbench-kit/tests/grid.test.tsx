// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GRID_TREE_INDENT_PX,
  WorkbenchDataGrid,
  WorkbenchGridTreeCell,
  createGridTreeCellRenderer,
  filterGridTree,
  flattenGridTree,
  getFlatGridTreeRowId,
  rollupGridTree,
  workbenchGridThemeParams,
  type FlatGridTreeRow,
} from '../src/grid'
import { sharedRuntime } from '../src/runtime'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('WorkbenchDataGrid CBS theme and tree helpers', () => {
  it('applies CBS minimal borderless Quartz theme params and forwards getRowId', async () => {
    const withParams = vi.fn((params: object) => params)
    const community = { AllCommunityModule: {}, themeQuartz: { withParams } }
    const gridSpy = vi.fn((props: { localeText: Record<string, string>; getRowId?: (p: { data: { id: string } }) => string }) => (
      <span data-testid="grid-mock">
        {props.localeText.noRowsToShow}|{props.getRowId?.({ data: { id: 'row-42' } })}
      </span>
    ))
    const load = vi.fn(([id]: string[], loaded: (provider: object) => void) =>
      loaded(id === 'ag-grid-react' ? { AgGridReact: gridSpy } : community))
    vi.stubGlobal('requirejs', load)

    const rows = flattenGridTree([{ id: 'r1', data: { name: 'Root' } }])
    render(
      <WorkbenchDataGrid<FlatGridTreeRow<{ name: string }>>
        label="BOM树表"
        rowData={rows}
        getRowId={getFlatGridTreeRowId}
      />,
    )

    expect(await screen.findByText('暂无数据|row-42')).toBeTruthy()
    expect(withParams).toHaveBeenCalledWith(expect.objectContaining({
      browserColorScheme: 'inherit',
      wrapperBorder: false,
      columnBorder: false,
      headerColumnBorder: false,
      rowHeight: 38,
      headerHeight: 36,
      fontSize: 13,
      headerFontSize: 12,
      accentColor: 'var(--sw-accent)',
    }))
    expect(workbenchGridThemeParams.wrapperBorder).toBe(false)
    expect(workbenchGridThemeParams.columnBorder).toBe(false)
    expect(workbenchGridThemeParams.headerColumnBorder).toBe(false)
  })

  it('renders tree cells with depth * 20px indent, toggle chevron, no vertical connector lines, and leaf alignment', () => {
    const onToggle = vi.fn()
    const onRowClick = vi.fn()
    const branchRow: FlatGridTreeRow<{ name: string }> = {
      id: 'sub-1',
      parentId: 'asm-1',
      depth: 2,
      hasChildren: true,
      childCount: 3,
      isExpanded: false,
      data: { name: '电源模组' },
    }
    const leafRow: FlatGridTreeRow<{ name: string }> = {
      id: 'part-1',
      parentId: 'sub-1',
      depth: 3,
      hasChildren: false,
      childCount: 0,
      isExpanded: false,
      data: { name: '降压芯片' },
    }

    const Renderer = createGridTreeCellRenderer<{ name: string }>({
      onToggle,
      renderLabel: row => row.data.name,
    })

    const { rerender, container } = render(
      <div onClick={onRowClick}>
        <Renderer data={branchRow} />
      </div>,
    )

    const cell = container.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(cell.style.paddingInlineStart).toBe(`${2 * GRID_TREE_INDENT_PX}px`)
    expect(cell.style.borderLeft).toBe('')
    expect(screen.getByText('电源模组')).toBeTruthy()

    const toggleBtn = screen.getByRole('button', { name: '展开子节点' })
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggleBtn)
    expect(onToggle).toHaveBeenCalledWith('sub-1', branchRow)
    expect(onRowClick).not.toHaveBeenCalled()

    rerender(
      <WorkbenchGridTreeCell row={leafRow}>
        {leafRow.data.name}
      </WorkbenchGridTreeCell>,
    )
    const leafCell = container.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(leafCell.style.paddingInlineStart).toBe(`${3 * GRID_TREE_INDENT_PX}px`)
    expect(leafCell.style.gap).toBe('6px')
    expect(container.querySelector('[data-slot="grid-tree-toggle"]')).toBeNull()
    expect(container.querySelector('[data-slot="grid-tree-spacer"]')).toBeTruthy()

    const FlatRenderer = createGridTreeCellRenderer<{ name: string }>({
      reserveToggleSlot: false,
      renderLabel: row => row.data.name,
    })
    rerender(<FlatRenderer data={leafRow} />)
    const flatLeafCell = container.querySelector('[data-slot="grid-tree-cell"]') as HTMLElement
    expect(flatLeafCell.style.gap).toBe('0')
    expect(container.querySelector('[data-slot="grid-tree-toggle"]')).toBeNull()
    expect(container.querySelector('[data-slot="grid-tree-spacer"]')).toBeNull()
  })

  it('catches AG Grid lazy-load rejection in ErrorBoundary and recovers after clicking retry', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const withParams = vi.fn((params: object) => params)
    const community = { AllCommunityModule: {}, themeQuartz: { withParams } }
    const gridSpy = vi.fn(() => <span data-testid="grid-recovered">表格已恢复</span>)
    let shouldFail = true
    const load = vi.fn(
      ([id]: string[], loaded: (provider: object) => void, fail?: (err: unknown) => void) => {
        if (shouldFail) {
          fail?.(new Error('chunk load failed'))
          return
        }
        loaded(id === 'ag-grid-react' ? { AgGridReact: gridSpy } : community)
      },
    )
    vi.stubGlobal('requirejs', load)
    vi.resetModules()
    const { WorkbenchDataGrid: FreshWorkbenchDataGrid } = await import('../src/grid')

    try {
      render(
        <FreshWorkbenchDataGrid<{ id: string }>
          label="BOM树表"
          rowData={[{ id: 'r1' }]}
        />,
      )

      const alert = await screen.findByRole('alert')
      expect(alert.getAttribute('data-slot')).toBe('data-grid-error')
      expect(alert.textContent).toContain('加载失败')

      const retryBtn = screen.getByRole('button', { name: '重试' })
      shouldFail = false
      fireEvent.click(retryBtn)

      expect(await screen.findByTestId('grid-recovered')).toBeTruthy()
      expect(screen.queryByRole('alert')).toBeNull()
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('exposes grid tree engine and helpers through sharedRuntime', () => {
    const gridRuntime = sharedRuntime['@soundworkbench/workbench-kit/grid']
    const rootRuntime = sharedRuntime['@soundworkbench/workbench-kit']
    expect(gridRuntime.flattenGridTree).toBe(flattenGridTree)
    expect(gridRuntime.filterGridTree).toBe(filterGridTree)
    expect(gridRuntime.rollupGridTree).toBe(rollupGridTree)
    expect(gridRuntime.WorkbenchGridTreeCell).toBe(WorkbenchGridTreeCell)
    expect(gridRuntime.createGridTreeCellRenderer).toBe(createGridTreeCellRenderer)
    expect(gridRuntime.getFlatGridTreeRowId).toBe(getFlatGridTreeRowId)
    expect(rootRuntime.flattenGridTree).toBe(flattenGridTree)
  })
})
