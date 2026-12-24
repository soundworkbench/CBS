import * as React from 'react'
import type {
  CellStyle,
  ColDef,
  GridApi,
  GridReadyEvent,
  IRowNode,
  RowClickedEvent,
  RowSelectionOptions,
  SelectionChangedEvent,
  SortChangedEvent,
} from 'ag-grid-community'
import {
  GRID_TREE_INDENT_PX,
  WorkbenchDataGrid,
  collectGridTreeExpandableIds,
  createGridTreeCellRenderer,
  filterGridTree,
  flattenGridTree,
  getFlatGridTreeRowId,
  type FlatGridTreeRow,
  type GridTreeNode,
  type GridTreePredicate,
} from './grid'
import type { CollectionColumnOption, CollectionSort, CollectionValue } from './collection-view'
import type { HierarchyTreeColumn, HierarchyTreeNode, HierarchyTreeTableProps } from './hierarchy-tree-table'
import { CellEmpty } from './table'
import { cn } from './utils'

const INTERACTIVE_SELECTOR = [
  'button',
  'a',
  'input',
  'select',
  'textarea',
  'label',
  '[role="button"]',
  '[role^="menu"]',
  '[contenteditable]',
  '[data-slot="grid-tree-toggle"]',
  '.ag-selection-checkbox',
  '.ag-checkbox-input',
].join(', ')

const DEFAULT_GRID_HEIGHT = 480

export interface CollectionGridAdapterProps<T> {
  mode: 'list' | 'tree'
  label: string
  items?: readonly T[]
  getItemId?: (item: T) => string
  columns?: readonly CollectionColumnOption<T>[]
  primaryKey?: string
  tree?: Omit<HierarchyTreeTableProps<T>, 'selectedId' | 'onSelect'>
  /** Optional predicate applied via `filterGridTree` in tree mode. */
  treeFilter?: GridTreePredicate<HierarchyTreeNode<T>>
  sort?: CollectionSort | null
  sortKeys?: readonly string[]
  onSortChange?: (sort: CollectionSort | null) => void
  selectable?: boolean
  selectedIds?: readonly string[]
  onSelectionChange?: (ids: readonly string[]) => void
  activeId?: string | null
  canOpen?: boolean
  onOpen?: (item: T) => void
  density?: 'comfortable' | 'compact'
  height?: React.CSSProperties['height']
  className?: string
}

interface TreeRowPayload<T> {
  node: HierarchyTreeNode<T>
  numbers: readonly (number | undefined)[]
}

function readRawValues<T>(item: T, key: string): (string | number | boolean)[] {
  const raw = (item as Record<string, CollectionValue>)[key]
  return ([] as CollectionValue[])
    .concat(raw as CollectionValue | CollectionValue[])
    .filter((value): value is string | number | boolean => value != null && value !== '')
}

function renderListCellContent<T>(column: CollectionColumnOption<T>, item: T): React.ReactNode {
  if (column.render) return column.render(item)
  const values = readRawValues(item, column.key)
  return values.length > 0 ? values.join('、') : <CellEmpty />
}

function alignmentClass(align?: 'left' | 'center' | 'right'): string | undefined {
  if (align === 'right') return 'sw-grid-align-right'
  if (align === 'center') return 'sw-grid-align-center'
  return undefined
}

function alignmentStyle(align?: 'left' | 'center' | 'right'): CellStyle | undefined {
  if (align === 'right') return { textAlign: 'right', fontVariantNumeric: 'tabular-nums' }
  if (align === 'center') return { textAlign: 'center' }
  return undefined
}

function isInteractiveTarget(target: EventTarget | null | undefined): boolean {
  return target instanceof Element && Boolean(target.closest(INTERACTIVE_SELECTOR))
}

function toGridTreeNodes<T>(nodes: readonly HierarchyTreeNode<T>[]): GridTreeNode<HierarchyTreeNode<T>>[] {
  return nodes.map(node => ({
    id: node.id,
    data: node,
    children: node.children ? toGridTreeNodes(node.children) : undefined,
  }))
}

function attachTreeAggregations<T>(
  nodes: readonly GridTreeNode<HierarchyTreeNode<T>>[],
  columns: readonly HierarchyTreeColumn<T>[],
): GridTreeNode<TreeRowPayload<T>>[] {
  return nodes.map(gNode => {
    const node = gNode.data
    const children = gNode.children ? attachTreeAggregations(gNode.children, columns) : undefined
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
    return {
      id: gNode.id,
      data: { node, numbers },
      children,
    }
  })
}

function collectInitialExpandedIds<T>(
  nodes: readonly GridTreeNode<T>[],
  defaultExpandedLevel: number,
): ReadonlySet<string> {
  if (defaultExpandedLevel === Infinity) {
    return new Set(collectGridTreeExpandableIds(nodes))
  }
  const expanded = new Set<string>()
  function walk(list: readonly GridTreeNode<T>[], depth: number) {
    for (const node of list) {
      if (node.children && node.children.length > 0 && depth + 1 < defaultExpandedLevel) {
        expanded.add(node.id)
        walk(node.children, depth + 1)
      }
    }
  }
  walk(nodes, 0)
  return expanded
}

function collectAncestorIds<T>(
  nodes: readonly GridTreeNode<T>[],
  targets: ReadonlySet<string>,
): ReadonlySet<string> {
  const ancestors = new Set<string>()
  function walk(list: readonly GridTreeNode<T>[]): boolean {
    let foundAny = false
    for (const node of list) {
      const childHit = node.children?.length ? walk(node.children) : false
      if (childHit) ancestors.add(node.id)
      if (childHit || targets.has(node.id)) foundAny = true
    }
    return foundAny
  }
  walk(nodes)
  return ancestors
}

function syncSelectionToGrid<Row>(
  api: GridApi<Row>,
  selectedIds: readonly string[],
  guardRef: React.MutableRefObject<boolean>,
) {
  const target = new Set(selectedIds)
  const toSelect: IRowNode<Row>[] = []
  const toDeselect: IRowNode<Row>[] = []
  api.forEachNode(node => {
    const id = node.id
    if (id == null) return
    const wanted = target.has(id)
    if (wanted && !node.isSelected()) toSelect.push(node)
    else if (!wanted && node.isSelected()) toDeselect.push(node)
  })
  if (!toSelect.length && !toDeselect.length) return
  guardRef.current = true
  try {
    if (toSelect.length) api.setNodesSelected({ nodes: toSelect, newValue: true })
    if (toDeselect.length) api.setNodesSelected({ nodes: toDeselect, newValue: false })
  } finally {
    guardRef.current = false
  }
}

export function buildCollectionListColumnDefs<T>({
  columns,
  primaryKey,
  sort,
  sortKeys,
  hasExternalSort,
  canOpen,
  getItemId,
  onOpen,
}: {
  columns: readonly CollectionColumnOption<T>[]
  primaryKey?: string
  sort?: CollectionSort | null
  sortKeys: readonly string[]
  hasExternalSort: boolean
  canOpen: boolean
  getItemId: (item: T) => string
  onOpen?: (item: T) => void
}): ColDef<T>[] {
  return columns.map(column => {
    const sortKey = column.sortKey ?? column.key
    const isSortable = sortKeys.includes(sortKey)
    const isPrimary = column.key === primaryKey
    const alignCls = alignmentClass(column.align)
    const alignSty = alignmentStyle(column.align)
    const activeSort = isSortable && sort && sort.key === sortKey ? sort.direction : null

    return {
      colId: column.key,
      headerName: column.label,
      headerClass: alignCls,
      cellClass: alignCls,
      cellStyle: alignSty,
      sortable: isSortable,
      sort: activeSort,
      comparator: hasExternalSort ? () => 0 : undefined,
      resizable: true,
      suppressMovable: false,
      flex: isPrimary ? 1.5 : 1,
      minWidth: isPrimary ? 180 : 110,
      valueGetter: params => {
        if (!params.data) return null
        return (params.data as Record<string, unknown>)[column.key] ?? null
      },
      cellRenderer: (params: { data?: T }) => {
        const item = params.data
        if (!item) return null
        const content = renderListCellContent(column, item)
        if (canOpen && isPrimary) {
          return (
            <button
              type="button"
              className="sw-cv-open"
              data-record-id={getItemId(item)}
              aria-haspopup="dialog"
              onClick={event => {
                event.stopPropagation()
                onOpen?.(item)
              }}
            >
              {content}
            </button>
          )
        }
        return content
      },
    }
  })
}

function ListGridAdapter<T>({
  label,
  items = [],
  getItemId = (item: T) => String((item as Record<string, unknown>).id ?? ''),
  columns = [],
  primaryKey,
  sort = null,
  sortKeys = [],
  onSortChange,
  selectable = false,
  selectedIds = [],
  onSelectionChange,
  activeId,
  canOpen = false,
  onOpen,
  density,
  height = DEFAULT_GRID_HEIGHT,
  className,
}: Omit<CollectionGridAdapterProps<T>, 'mode' | 'tree' | 'treeFilter'>) {
  const apiRef = React.useRef<GridApi<T> | null>(null)
  const syncingSelectionRef = React.useRef(false)
  const rowData = React.useMemo(() => [...items], [items])
  const resolvedPrimaryKey = primaryKey ?? (columns.find(col => col.primary) ?? columns[0])?.key

  const sortKeyByColId = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const column of columns) map.set(column.key, column.sortKey ?? column.key)
    return map
  }, [columns])

  const columnDefs = React.useMemo<ColDef<T>[]>(
    () =>
      buildCollectionListColumnDefs({
        columns,
        primaryKey: resolvedPrimaryKey,
        sort,
        sortKeys,
        hasExternalSort: Boolean(onSortChange),
        canOpen,
        getItemId,
        onOpen,
      }),
    [columns, resolvedPrimaryKey, sort, sortKeys, onSortChange, canOpen, getItemId, onOpen],
  )

  const defaultColDef = React.useMemo<ColDef<T>>(
    () => ({
      resizable: true,
      sortable: false,
      suppressMovable: false,
      flex: 1,
      minWidth: 100,
    }),
    [],
  )

  const rowSelection = React.useMemo<RowSelectionOptions<T> | undefined>(
    () =>
      selectable
        ? {
            mode: 'multiRow',
            checkboxes: true,
            headerCheckbox: true,
            enableClickSelection: false,
          }
        : undefined,
    [selectable],
  )

  React.useEffect(() => {
    if (!selectable || !apiRef.current) return
    syncSelectionToGrid(apiRef.current, selectedIds, syncingSelectionRef)
  }, [selectable, selectedIds, rowData])

  const handleGridReady = React.useCallback(
    (event: GridReadyEvent<T>) => {
      apiRef.current = event.api
      if (selectable) {
        syncSelectionToGrid(event.api, selectedIds, syncingSelectionRef)
      }
    },
    [selectable, selectedIds],
  )

  const handleSelectionChanged = React.useCallback(
    (event: SelectionChangedEvent<T>) => {
      if (!selectable || syncingSelectionRef.current) return
      const nextIds = event.api
        .getSelectedNodes()
        .map(node => node.id)
        .filter((id): id is string => typeof id === 'string')
      if (
        nextIds.length === selectedIds.length &&
        nextIds.every((id, index) => id === selectedIds[index])
      ) {
        return
      }
      onSelectionChange?.(nextIds)
    },
    [selectable, selectedIds, onSelectionChange],
  )

  const handleSortChanged = React.useCallback(
    (event: SortChangedEvent<T>) => {
      if (!onSortChange) return
      const sortedCol = event.api
        .getColumnState()
        .find(state => state.sort === 'asc' || state.sort === 'desc')
      const nextSort: CollectionSort | null = sortedCol
        ? {
            key: sortKeyByColId.get(sortedCol.colId) ?? sortedCol.colId,
            direction: sortedCol.sort as 'asc' | 'desc',
          }
        : null
      if (nextSort?.key === sort?.key && nextSort?.direction === sort?.direction) return
      onSortChange(nextSort)
    },
    [onSortChange, sort, sortKeyByColId],
  )

  const handleRowClicked = React.useCallback(
    (event: RowClickedEvent<T>) => {
      if (!canOpen || !event.data) return
      if (isInteractiveTarget(event.event?.target)) return
      onOpen?.(event.data)
    },
    [canOpen, onOpen],
  )

  const getRowId = React.useCallback(
    (params: { data: T }) => getItemId(params.data),
    [getItemId],
  )

  const getRowClass = React.useCallback(
    (params: { data?: T }) =>
      activeId && params.data && getItemId(params.data) === activeId
        ? 'sw-grid-row-active'
        : undefined,
    [activeId, getItemId],
  )

  return (
    <div className={cn('sw-cv-grid', className)} data-slot="collection-grid" data-grid-mode="list">
      <WorkbenchDataGrid<T>
        label={label}
        height={height}
        rowData={rowData}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        getRowId={getRowId}
        getRowClass={getRowClass}
        rowSelection={rowSelection}
        rowHeight={density === 'compact' ? 32 : 38}
        headerHeight={density === 'compact' ? 32 : 36}
        onGridReady={handleGridReady}
        onSelectionChanged={handleSelectionChanged}
        onSortChanged={handleSortChanged}
        onRowClicked={handleRowClicked}
      />
    </div>
  )
}

function TreeGridAdapter<T>({
  label,
  tree,
  treeFilter,
  activeId,
  canOpen = false,
  onOpen,
  density,
  height = DEFAULT_GRID_HEIGHT,
  className,
}: Omit<CollectionGridAdapterProps<T>, 'mode' | 'items' | 'getItemId' | 'columns' | 'primaryKey' | 'sort' | 'sortKeys' | 'onSortChange' | 'selectable' | 'selectedIds' | 'onSelectionChange'>) {
  const treeNodes = tree?.nodes ?? []
  const treeColumns = tree?.columns ?? []
  const firstColumnLabel = tree?.firstColumnLabel ?? '名称'
  const defaultExpandedLevel = tree?.defaultExpandedLevel ?? Infinity
  const revealIds = tree?.revealIds

  const baseGridNodes = React.useMemo(() => {
    const raw = toGridTreeNodes(treeNodes)
    return treeFilter ? filterGridTree(raw, treeFilter) : raw
  }, [treeNodes, treeFilter])

  const aggregatedNodes = React.useMemo(
    () => attachTreeAggregations(baseGridNodes, treeColumns),
    [baseGridNodes, treeColumns],
  )

  const [expandedIds, setExpandedIds] = React.useState<ReadonlySet<string>>(() =>
    collectInitialExpandedIds(baseGridNodes, defaultExpandedLevel),
  )

  // Keep newly appearing expandable nodes in sync when tree data replaces completely.
  const expandableKey = React.useMemo(
    () => collectGridTreeExpandableIds(baseGridNodes).join('\u0000'),
    [baseGridNodes],
  )
  const prevExpandableKey = React.useRef(expandableKey)
  React.useEffect(() => {
    if (prevExpandableKey.current !== expandableKey) {
      prevExpandableKey.current = expandableKey
      setExpandedIds(collectInitialExpandedIds(baseGridNodes, defaultExpandedLevel))
    }
  }, [expandableKey, baseGridNodes, defaultExpandedLevel])

  const effectiveExpandedIds = React.useMemo(() => {
    if (!revealIds?.length) return expandedIds
    const ancestors = collectAncestorIds(baseGridNodes, new Set(revealIds))
    if (!ancestors.size) return expandedIds
    const merged = new Set(expandedIds)
    for (const id of ancestors) merged.add(id)
    return merged
  }, [expandedIds, revealIds, baseGridNodes])

  const flatRows = React.useMemo<FlatGridTreeRow<TreeRowPayload<T>>[]>(
    () => flattenGridTree(aggregatedNodes, effectiveExpandedIds),
    [aggregatedNodes, effectiveExpandedIds],
  )

  const visibleIdsKey = React.useMemo(() => JSON.stringify(flatRows.map(row => row.id)), [flatRows])
  const onVisibleIdsChangeRef = React.useRef(tree?.onVisibleIdsChange)
  React.useLayoutEffect(() => {
    onVisibleIdsChangeRef.current = tree?.onVisibleIdsChange
  })
  React.useLayoutEffect(() => {
    onVisibleIdsChangeRef.current?.(JSON.parse(visibleIdsKey) as string[])
  }, [visibleIdsKey])

  const handleToggle = React.useCallback((id: string) => {
    setExpandedIds(current => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [])

  const treeCellRenderer = React.useMemo(
    () =>
      createGridTreeCellRenderer<TreeRowPayload<T>>({
        onToggle: handleToggle,
        indentPx: GRID_TREE_INDENT_PX,
        renderLabel: row => {
          const { node } = row.data
          if (canOpen) {
            return (
              <button
                type="button"
                className="sw-cv-open"
                data-record-id={node.id}
                aria-haspopup="dialog"
                onClick={event => {
                  event.stopPropagation()
                  onOpen?.(node.data)
                }}
              >
                {node.title}
              </button>
            )
          }
          return node.title
        },
      }),
    [handleToggle, canOpen, onOpen],
  )

  const columnDefs = React.useMemo<ColDef<FlatGridTreeRow<TreeRowPayload<T>>>[]>(() => {
    const primaryCol: ColDef<FlatGridTreeRow<TreeRowPayload<T>>> = {
      colId: '__tree_primary',
      headerName: firstColumnLabel,
      minWidth: 220,
      flex: 1.5,
      sortable: false,
      resizable: true,
      suppressMovable: true,
      valueGetter: params => params.data?.data.node.title ?? '',
      cellRenderer: treeCellRenderer,
    }

    const extraCols: ColDef<FlatGridTreeRow<TreeRowPayload<T>>>[] = treeColumns.map((column, colIndex) => {
      if ('value' in column) {
        return {
          colId: column.key,
          headerName: column.label,
          headerClass: 'sw-grid-align-right',
          cellClass: 'sw-grid-align-right',
          cellStyle: alignmentStyle('right'),
          sortable: false,
          resizable: true,
          flex: 1,
          minWidth: 110,
          valueGetter: params => params.data?.data.numbers[colIndex] ?? null,
          cellRenderer: (params: { data?: FlatGridTreeRow<TreeRowPayload<T>> }) => {
            const val = params.data?.data.numbers[colIndex]
            if (val == null) return <CellEmpty />
            return column.format ? column.format(val) : String(val)
          },
        }
      }
      const alignCls = alignmentClass(column.align)
      return {
        colId: column.key,
        headerName: column.label,
        headerClass: alignCls,
        cellClass: alignCls,
        cellStyle: alignmentStyle(column.align),
        sortable: false,
        resizable: true,
        flex: 1,
        minWidth: 110,
        cellRenderer: (params: { data?: FlatGridTreeRow<TreeRowPayload<T>> }) => {
          if (!params.data) return null
          return column.render(params.data.data.node.data) ?? <CellEmpty />
        },
      }
    })

    return [primaryCol, ...extraCols]
  }, [firstColumnLabel, treeCellRenderer, treeColumns])

  const defaultColDef = React.useMemo<ColDef<FlatGridTreeRow<TreeRowPayload<T>>>>(
    () => ({
      resizable: true,
      sortable: false,
      suppressMovable: false,
      flex: 1,
      minWidth: 100,
    }),
    [],
  )

  const handleRowClicked = React.useCallback(
    (event: RowClickedEvent<FlatGridTreeRow<TreeRowPayload<T>>>) => {
      if (!canOpen || !event.data) return
      if (isInteractiveTarget(event.event?.target)) return
      onOpen?.(event.data.data.node.data)
    },
    [canOpen, onOpen],
  )

  const getRowClass = React.useCallback(
    (params: { data?: FlatGridTreeRow<TreeRowPayload<T>> }) =>
      activeId && params.data?.id === activeId ? 'sw-grid-row-active' : undefined,
    [activeId],
  )

  return (
    <div className={cn('sw-cv-grid', className)} data-slot="collection-grid" data-grid-mode="tree">
      <WorkbenchDataGrid<FlatGridTreeRow<TreeRowPayload<T>>>
        label={tree?.['aria-label'] ?? label}
        height={height}
        rowData={flatRows}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        getRowId={getFlatGridTreeRowId}
        getRowClass={getRowClass}
        rowHeight={density === 'compact' ? 32 : 38}
        headerHeight={density === 'compact' ? 32 : 36}
        onRowClicked={handleRowClicked}
      />
    </div>
  )
}

export function CollectionGridAdapter<T>(props: CollectionGridAdapterProps<T>) {
  if (props.mode === 'tree') {
    const { mode: _mode, ...rest } = props
    return <TreeGridAdapter<T> {...rest} />
  }
  const { mode: _mode, ...rest } = props
  return <ListGridAdapter<T> {...rest} />
}
