import * as React from 'react'
import type { ColDef, ColumnResizedEvent, GridApi, GridReadyEvent, RowClassRules, RowClickedEvent, SelectionChangedEvent, SortChangedEvent } from 'ag-grid-community'
import { Button, Switch } from './controls'
import { EmptyState } from './feedback'
import {
  WorkbenchDataGrid,
  collectGridTreeExpandableIds,
  createGridTreeCellRenderer,
  filterGridTree,
  flattenGridTree,
  getFlatGridTreeRowId,
  type FlatGridTreeRow,
  type GridTreeNode,
} from './grid'
import type { HierarchyTreeColumn, HierarchyTreeNode, HierarchyTreeTableProps } from './hierarchy-tree-table'
import { CellEmpty } from './table'
import type { CollectionColumnOption, CollectionSort, CollectionValue } from './collection-view'

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role^="menu"], [contenteditable], .ag-selection-checkbox, .ag-checkbox'

const DIFF_LABELS: Record<NonNullable<HierarchyTreeNode<unknown>['diffStatus']>, string> = {
  added: '新增',
  removed: '移除',
  changed: '变更',
}

function readColumnCell<T>(column: CollectionColumnOption<T>, item: T): React.ReactNode {
  if (column.render) return column.render(item)
  const raw = (item as Record<string, CollectionValue | readonly CollectionValue[]>)[column.key]
  const values = ([] as CollectionValue[])
    .concat(raw as CollectionValue | CollectionValue[])
    .filter((value): value is string | number | boolean => value != null && value !== '')
  return values.length ? values.join('、') : <CellEmpty />
}

function renderGridCellContent(content: React.ReactNode): React.ReactNode {
  if (typeof content === 'string' || typeof content === 'number') {
    return (
      <span className="sw-cv-grid-cell-text" title={String(content)}>
        {content}
      </span>
    )
  }
  return content
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return Boolean(target instanceof Element && target.closest(INTERACTIVE_SELECTOR))
}

export function buildListRowClassRules<T>(
  activeId: string | null,
  getItemId: (item: T) => string,
): RowClassRules<T> {
  return {
    'sw-grid-row-active': params => Boolean(activeId && params.data != null && getItemId(params.data) === activeId),
  }
}

export interface GridTreePayload<T> {
  node: HierarchyTreeNode<T>
  numbers: readonly (number | undefined)[]
}

export function buildTreeRowClassRules<T>(
  activeId: string | null,
): RowClassRules<FlatGridTreeRow<GridTreePayload<T>>> {
  return {
    'sw-grid-row-active': params => Boolean(activeId && params.data?.id === activeId),
  }
}

export function toGridTreeNodes<T>(
  nodes: readonly HierarchyTreeNode<T>[],
  columns: readonly HierarchyTreeColumn<T>[],
  hideEmpty: boolean,
): GridTreeNode<GridTreePayload<T>>[] {
  function visit(list: readonly HierarchyTreeNode<T>[]): GridTreeNode<GridTreePayload<T>>[] {
    const result: GridTreeNode<GridTreePayload<T>>[] = []
    for (const node of list) {
      const children = node.children ? visit(node.children) : undefined
      if (hideEmpty && node.children && (!children || children.length === 0)) continue
      const numbers = columns.map((column, index) => {
        if (!('value' in column)) return undefined
        if (column.aggregate === 'sum' && node.children) {
          let sum: number | undefined
          for (const child of children ?? []) {
            const val = child.data.numbers[index]
            if (val != null) sum = (sum ?? 0) + val
          }
          return sum
        }
        const val = column.value(node.data)
        return val != null && Number.isFinite(val) ? val : undefined
      })
      result.push(
        children && children.length > 0
          ? { id: node.id, data: { node, numbers }, children }
          : { id: node.id, data: { node, numbers } },
      )
    }
    return result
  }
  return visit(nodes)
}

function collectDefaultExpandedIds<T>(nodes: readonly GridTreeNode<T>[], defaultExpandedLevel: number): Set<string> {
  const expanded = new Set<string>()
  const maxExpandedDepth = defaultExpandedLevel - 1
  function walk(list: readonly GridTreeNode<T>[], depth: number) {
    for (const node of list) {
      if (node.children?.length && depth < maxExpandedDepth) {
        expanded.add(node.id)
        walk(node.children, depth + 1)
      }
    }
  }
  if (maxExpandedDepth > 0) walk(nodes, 0)
  return expanded
}

export interface CollectionGridListProps<T> {
  label: string
  items: readonly T[]
  getItemId: (item: T) => string
  columns: readonly CollectionColumnOption<T>[]
  primaryKey?: string
  sort: CollectionSort | null
  sortKeys: readonly string[]
  onSortChange: (sort: CollectionSort | null) => void
  selectable: boolean
  canOpen: boolean
  activeId: string | null
  onOpen: (item: T) => void
  selectedIds: readonly string[]
  onSelectedIdsChange: (ids: readonly string[]) => void
  density?: 'comfortable' | 'compact'
  height?: React.CSSProperties['height']
  onColumnResized?: (columnKey: string, width: number) => void
}

export function CollectionGridList<T>({
  label,
  items,
  getItemId,
  columns,
  primaryKey,
  sort,
  sortKeys,
  onSortChange,
  selectable,
  canOpen,
  activeId,
  onOpen,
  selectedIds,
  onSelectedIdsChange,
  density,
  height,
  onColumnResized,
}: CollectionGridListProps<T>) {
  const gridApiRef = React.useRef<GridApi<T> | null>(null)
  const syncingSelectionRef = React.useRef(false)
  const sortRef = React.useRef(sort)
  sortRef.current = sort
  const selectedIdsRef = React.useRef(selectedIds)
  selectedIdsRef.current = selectedIds

  const columnSortKeyMap = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const column of columns) {
      map.set(column.key, column.sortKey ?? column.key)
    }
    return map
  }, [columns])

  const defaultColDef = React.useMemo<ColDef<T>>(() => ({
    autoHeight: true,
    resizable: true,
    sortable: false,
    suppressMovable: true,
    minWidth: 110,
  }), [])

  const columnDefs = React.useMemo<ColDef<T>[]>(() => columns.map(column => {
    const sortKey = column.sortKey ?? column.key
    const isSortable = sortKeys.includes(sortKey)
    const isPrimary = column.key === primaryKey
    const hasFixedWidth = column.width != null
    const defaultMinWidth = isPrimary ? 180 : 110
    const alignClass = column.align === 'right'
      ? 'sw-cv-grid-cell-right'
      : column.align === 'center'
        ? 'sw-cv-grid-cell-center'
        : undefined
    const headerAlignClass = column.align === 'right'
      ? 'sw-cv-grid-header-right'
      : column.align === 'center'
        ? 'sw-cv-grid-header-center'
        : undefined

    return {
      colId: column.key,
      headerName: column.label,
      autoHeight: true,
      sortable: isSortable,
      sort: isSortable && sort?.key === sortKey ? sort.direction : null,
      // Sorting is controlled by CollectionView so manual and client modes stay consistent.
      comparator: isSortable ? () => 0 : undefined,
      type: column.align === 'right' ? 'rightAligned' : undefined,
      cellClass: alignClass,
      headerClass: headerAlignClass,
      minWidth: column.minWidth ?? (hasFixedWidth ? Math.min(column.width!, defaultMinWidth) : defaultMinWidth),
      ...(hasFixedWidth ? { width: column.width } : { flex: isPrimary ? 1.4 : 1 }),
      ...(column.maxWidth != null ? { maxWidth: column.maxWidth } : {}),
      ...(column.pinned != null ? { pinned: column.pinned } : {}),
      cellRenderer: (params: { data?: T }) => {
        if (params.data == null) return null
        const content = renderGridCellContent(readColumnCell(column, params.data))
        if (canOpen && isPrimary) {
          const id = getItemId(params.data)
          return (
            <button
              type="button"
              className="sw-cv-open"
              data-record-id={id}
              aria-haspopup="dialog"
              onClick={event => {
                event.stopPropagation()
                onOpen(params.data!)
              }}
            >
              {content}
            </button>
          )
        }
        return content
      },
    }
  }), [columns, primaryKey, sortKeys, sort?.key, sort?.direction, canOpen, getItemId, onOpen])

  const rowClassRules = React.useMemo(
    () => buildListRowClassRules(activeId, getItemId),
    [activeId, getItemId],
  )

  const syncGridSelection = React.useCallback((api: GridApi<T>, ids: readonly string[]) => {
    if (!selectable || api.isDestroyed?.()) return
    const selectedSet = new Set(ids)
    syncingSelectionRef.current = true
    try {
      api.forEachNode(node => {
        if (node.data == null) return
        const shouldSelect = selectedSet.has(getItemId(node.data))
        if (node.isSelected() !== shouldSelect) {
          node.setSelected(shouldSelect, false, 'api')
        }
      })
    } finally {
      syncingSelectionRef.current = false
    }
  }, [selectable, getItemId])

  React.useEffect(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    api.redrawRows()
  }, [activeId])

  React.useEffect(() => {
    const api = gridApiRef.current
    if (!api) return
    syncGridSelection(api, selectedIds)
  }, [selectedIds, items, syncGridSelection])

  const handleGridReady = React.useCallback((event: GridReadyEvent<T>) => {
    gridApiRef.current = event.api
    syncGridSelection(event.api, selectedIdsRef.current)
  }, [syncGridSelection])

  const handleSortChanged = React.useCallback((event: SortChangedEvent<T>) => {
    const sortedCol = event.api.getColumnState().find(col => col.sort === 'asc' || col.sort === 'desc')
    const nextSort: CollectionSort | null = sortedCol?.colId
      ? { key: columnSortKeyMap.get(sortedCol.colId) ?? sortedCol.colId, direction: sortedCol.sort as 'asc' | 'desc' }
      : null
    const current = sortRef.current
    if (current?.key === nextSort?.key && current?.direction === nextSort?.direction) return
    onSortChange(nextSort)
  }, [columnSortKeyMap, onSortChange])

  const handleSelectionChanged = React.useCallback((event: SelectionChangedEvent<T>) => {
    if (!selectable || syncingSelectionRef.current) return
    const nextIds = event.api.getSelectedRows().map(getItemId)
    const prevIds = selectedIdsRef.current
    if (nextIds.length === prevIds.length && nextIds.every((id, index) => id === prevIds[index])) return
    onSelectedIdsChange(nextIds)
  }, [selectable, getItemId, onSelectedIdsChange])

  const handleRowClicked = React.useCallback((event: RowClickedEvent<T>) => {
    if (!canOpen || event.data == null) return
    if (isInteractiveTarget(event.event?.target ?? null)) return
    onOpen(event.data)
  }, [canOpen, onOpen])

  const handleColumnResized = React.useCallback((event: ColumnResizedEvent<T>) => {
    if (!onColumnResized || !event.finished) return
    const targetColumn = event.column ?? (event.columns?.length === 1 ? event.columns[0] : null)
    if (!targetColumn) return
    const colId = targetColumn.getColId?.()
    const actualWidth = targetColumn.getActualWidth?.()
    if (!colId || typeof actualWidth !== 'number' || !Number.isFinite(actualWidth) || actualWidth <= 0) return
    onColumnResized(colId, Math.round(actualWidth))
  }, [onColumnResized])

  const isCompact = density === 'compact'
  const rowHeight = isCompact ? 32 : 38
  const headerHeight = isCompact ? 32 : 36

  const rowSelection = React.useMemo(() => selectable
    ? { mode: 'multiRow' as const, checkboxes: true, headerCheckbox: true, enableClickSelection: false }
    : undefined, [selectable])

  return (
    <div
      className={isCompact ? 'sw-cv-grid sw-cv-grid-compact' : 'sw-cv-grid'}
      data-slot="collection-grid-list"
      data-density={density}
    >
      <WorkbenchDataGrid<T>
        label={label}
        height={height ?? 'auto'}
        domLayout={height != null ? 'normal' : 'autoHeight'}
        rowData={items as T[]}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        rowHeight={rowHeight}
        headerHeight={headerHeight}
        getRowId={params => getItemId(params.data)}
        rowClassRules={rowClassRules}
        rowSelection={rowSelection}
        suppressCellFocus
        animateRows={false}
        onGridReady={handleGridReady}
        onSortChanged={handleSortChanged}
        onSelectionChanged={handleSelectionChanged}
        onRowClicked={handleRowClicked}
        onColumnResized={onColumnResized ? handleColumnResized : undefined}
      />
    </div>
  )
}

export interface CollectionGridTreeProps<T> {
  label: string
  tree: Omit<HierarchyTreeTableProps<T>, 'selectedId' | 'onSelect'>
  nodes: readonly HierarchyTreeNode<T>[]
  columns: readonly HierarchyTreeColumn<T>[]
  activeId: string | null
  canOpen: boolean
  onSelect: (node: HierarchyTreeNode<T>) => void
  revealIds?: readonly string[]
  onVisibleIdsChange?: (ids: readonly string[]) => void
  density?: 'comfortable' | 'compact'
  height?: React.CSSProperties['height']
}

export function CollectionGridTree<T>({
  label,
  tree,
  nodes,
  columns,
  activeId,
  canOpen,
  onSelect,
  revealIds,
  onVisibleIdsChange,
  density,
  height,
}: CollectionGridTreeProps<T>) {
  const gridApiRef = React.useRef<GridApi<FlatGridTreeRow<GridTreePayload<T>>> | null>(null)
  const [hideEmpty, setHideEmpty] = React.useState(false)
  const emptyFilterId = React.useId()
  const showCounts = tree.showCounts ?? true
  const defaultExpandedLevel = tree.defaultExpandedLevel ?? 2

  const rawGridNodes = React.useMemo(
    () => toGridTreeNodes(nodes, columns, hideEmpty),
    [nodes, columns, hideEmpty],
  )

  const revealKey = revealIds !== undefined ? JSON.stringify(revealIds) : undefined

  const effectiveGridNodes = React.useMemo(() => {
    if (revealKey === undefined) return rawGridNodes
    const hitSet = new Set<string>(JSON.parse(revealKey) as string[])
    return filterGridTree(rawGridNodes, node => hitSet.has(node.id))
  }, [rawGridNodes, revealKey])

  const allExpandableIds = React.useMemo(
    () => collectGridTreeExpandableIds(effectiveGridNodes),
    [effectiveGridNodes],
  )

  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() =>
    collectDefaultExpandedIds(rawGridNodes, defaultExpandedLevel),
  )
  const [searchOverride, setSearchOverride] = React.useState<{ key: string; ids: Set<string> } | null>(null)

  const activeExpandedIds = React.useMemo(() => {
    if (revealKey !== undefined) {
      if (searchOverride?.key === revealKey) return searchOverride.ids
      return new Set(allExpandableIds)
    }
    return expandedIds
  }, [revealKey, searchOverride, allExpandableIds, expandedIds])

  const setActiveExpandedIds = React.useCallback((next: Set<string>) => {
    if (revealKey !== undefined) {
      setSearchOverride({ key: revealKey, ids: next })
    } else {
      setExpandedIds(next)
    }
  }, [revealKey])

  const handleToggle = React.useCallback((id: string) => {
    const next = new Set(activeExpandedIds)
    if (!next.delete(id)) next.add(id)
    setActiveExpandedIds(next)
  }, [activeExpandedIds, setActiveExpandedIds])

  const expandAll = React.useCallback(() => {
    setActiveExpandedIds(new Set(allExpandableIds))
  }, [allExpandableIds, setActiveExpandedIds])

  const collapseToLevel1 = React.useCallback(() => {
    setActiveExpandedIds(new Set())
  }, [setActiveExpandedIds])

  const flatRows = React.useMemo(
    () => flattenGridTree(effectiveGridNodes, activeExpandedIds),
    [effectiveGridNodes, activeExpandedIds],
  )

  const visibleIdsKey = JSON.stringify(flatRows.map(row => row.id))
  const reportVisibleIds = React.useRef(onVisibleIdsChange)
  React.useLayoutEffect(() => { reportVisibleIds.current = onVisibleIdsChange })
  React.useLayoutEffect(() => {
    reportVisibleIds.current?.(JSON.parse(visibleIdsKey) as string[])
  }, [visibleIdsKey])

  const treeCellRenderer = React.useMemo(
    () => createGridTreeCellRenderer<GridTreePayload<T>>({
      onToggle: id => handleToggle(id),
      renderLabel: row => {
        const { node } = row.data
        return (
          <span className="sw-cv-grid-tree-label">
            {node.icon && <span className="sw-rc-tree-icon" aria-hidden="true">{node.icon}</span>}
            {node.thumbnail && <span className="sw-rc-tree-thumb" aria-hidden="true">{node.thumbnail}</span>}
            <span className="sw-cv-grid-tree-text">
              <span className="sw-rc-tree-name">{node.title}</span>
              {node.subtitle != null && <span className="sw-rc-tree-sub">{node.subtitle}</span>}
            </span>
            {showCounts && node.children !== undefined && (
              <span
                className="sw-rc-tree-count"
                data-slot="grid-tree-count"
                aria-label={`${row.childCount} 个子节点`}
              >
                {row.childCount}
              </span>
            )}
            {node.diffStatus && (
              <span className="sw-rc-tree-diff">{DIFF_LABELS[node.diffStatus]}</span>
            )}
          </span>
        )
      },
    }),
    [handleToggle, showCounts],
  )

  const defaultColDef = React.useMemo<ColDef<FlatGridTreeRow<GridTreePayload<T>>>>(() => ({
    autoHeight: true,
    resizable: true,
    sortable: false,
    suppressMovable: true,
    flex: 1,
    minWidth: 110,
  }), [])

  const columnDefs = React.useMemo<ColDef<FlatGridTreeRow<GridTreePayload<T>>>[]>(() => {
    const firstCol: ColDef<FlatGridTreeRow<GridTreePayload<T>>> = {
      colId: '__tree__',
      headerName: tree.firstColumnLabel ?? '名称',
      autoHeight: true,
      flex: 1.8,
      minWidth: 240,
      cellRenderer: treeCellRenderer,
    }
    const dataCols: ColDef<FlatGridTreeRow<GridTreePayload<T>>>[] = columns.map((column, index) => {
      const isNumeric = 'value' in column
      const align = isNumeric ? 'right' : column.align
      return {
        colId: column.key,
        headerName: column.label,
        autoHeight: true,
        type: align === 'right' ? 'rightAligned' : undefined,
        cellClass: align === 'right' ? 'sw-cv-grid-cell-right' : align === 'center' ? 'sw-cv-grid-cell-center' : undefined,
        headerClass: align === 'right' ? 'sw-cv-grid-header-right' : align === 'center' ? 'sw-cv-grid-header-center' : undefined,
        cellRenderer: (params: { data?: FlatGridTreeRow<GridTreePayload<T>> }) => {
          const row = params.data
          if (!row) return null
          if ('render' in column) return renderGridCellContent(column.render(row.data.node.data))
          const value = row.data.numbers[index]
          if (value == null) return <CellEmpty />
          return renderGridCellContent(column.format ? column.format(value) : value)
        },
      }
    })
    return [firstCol, ...dataCols]
  }, [tree.firstColumnLabel, treeCellRenderer, columns])

  const rowClassRules = React.useMemo(
    () => buildTreeRowClassRules<T>(activeId),
    [activeId],
  )

  React.useEffect(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    api.redrawRows()
  }, [activeId])

  const handleGridReady = React.useCallback((event: GridReadyEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    gridApiRef.current = event.api
  }, [])

  const handleRowClicked = React.useCallback((event: RowClickedEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    if (!canOpen || !event.data) return
    if (isInteractiveTarget(event.event?.target ?? null)) return
    onSelect(event.data.data.node)
  }, [canOpen, onSelect])

  const hasExpandable = allExpandableIds.length > 0
  const isAllExpanded = hasExpandable && allExpandableIds.every(id => activeExpandedIds.has(id))
  const isCollapsedToLevel1 = hasExpandable && activeExpandedIds.size === 0
  const showToolbar = hasExpandable || Boolean(tree.showEmptyFilter)

  return (
    <div
      className={density === 'compact' ? 'sw-cv-grid sw-cv-grid-tree sw-cv-grid-compact' : 'sw-cv-grid sw-cv-grid-tree'}
      data-slot="collection-grid-tree"
      data-density={density}
    >
      {showToolbar && (
        <div className="sw-rc-tree-tools sw-cv-grid-tree-tools" data-slot="grid-tree-toolbar">
          {hasExpandable && (
            <div role="group" aria-label="按级收展">
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={isCollapsedToLevel1}
                onClick={collapseToLevel1}
              >
                收至一级
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-pressed={isAllExpanded}
                onClick={expandAll}
              >
                展开全部
              </Button>
            </div>
          )}
          {tree.showEmptyFilter && (
            <label htmlFor={emptyFilterId}>
              <Switch id={emptyFilterId} checked={hideEmpty} onCheckedChange={setHideEmpty} />
              隐藏空分组
            </label>
          )}
        </div>
      )}
      {flatRows.length === 0 ? (
        <EmptyState title={hideEmpty && nodes.length ? '已隐藏全部空分组' : '暂无数据'} />
      ) : (
        <WorkbenchDataGrid<FlatGridTreeRow<GridTreePayload<T>>>
          label={tree['aria-label'] ?? label}
          height={height ?? 'auto'}
          domLayout={height != null ? 'normal' : 'autoHeight'}
          rowData={flatRows}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          rowHeight={density === 'compact' ? 32 : 38}
          headerHeight={density === 'compact' ? 32 : 36}
          getRowId={getFlatGridTreeRowId}
          rowClassRules={rowClassRules}
          suppressCellFocus
          animateRows={false}
          onGridReady={handleGridReady}
          onRowClicked={handleRowClicked}
        />
      )}
    </div>
  )
}
