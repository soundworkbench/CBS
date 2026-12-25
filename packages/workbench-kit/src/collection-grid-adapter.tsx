import * as React from 'react'
import type {
  CellKeyDownEvent,
  CellValueChangedEvent,
  ColDef,
  ColumnResizedEvent,
  FilterChangedEvent,
  GridApi,
  GridReadyEvent,
  RowClassRules,
  RowClickedEvent,
  SelectionChangedEvent,
  SortChangedEvent,
} from 'ag-grid-community'
import { Button, Switch } from './controls'
import { EmptyState } from './feedback'
import {
  WorkbenchDataGrid,
  collectGridTreeExpandableIds,
  computeGridTreeOutlines,
  createGridTreeCellRenderer,
  filterGridTree,
  findGridTreeTrail,
  getFlatGridTreeRowId,
  resolveGridTreeArrowNavigation,
  type FlatGridTreeRow,
  type GridTreeNode,
} from './grid'
import type {
  HierarchyTreeAttachedRow,
  HierarchyTreeColumn,
  HierarchyTreeNode,
  HierarchyTreeTableProps,
  HierarchyTreeViewMode,
} from './hierarchy-tree-table'
import { CellEmpty } from './table'
import type {
  CollectionCellValueChangedEvent,
  CollectionColumnOption,
  CollectionSort,
  CollectionValue,
} from './collection-view'

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role^="menu"], [contenteditable], .ag-selection-checkbox, .ag-checkbox'

const FILTER_OP_LABELS: Record<string, string> = {
  contains: '包含',
  notContains: '不包含',
  equals: '等于',
  notEqual: '不等于',
  startsWith: '开头是',
  endsWith: '结尾是',
  lessThan: '小于',
  lessThanOrEqual: '≤',
  greaterThan: '大于',
  greaterThanOrEqual: '≥',
  inRange: '介于',
  blank: '为空',
  notBlank: '不为空',
}

export interface CollectionGridFilterPill {
  colId: string
  label: string
  summary: string
}

export interface CollectionGridController {
  exportCsv(fileName?: string): void
  setColumnVisible(colId: string, visible: boolean): void
  setColumnPinned(colId: string, pinned: 'left' | 'right' | null): void
  resetColumns(): void
  clearFilter(colId: string): void
  resetAllFilters(): void
}

function formatFilterCondition(entry: Record<string, unknown>): string {
  const op = String(entry.type ?? 'contains')
  const opLabel = FILTER_OP_LABELS[op] ?? op
  if (op === 'blank' || op === 'notBlank') return opLabel
  const filterType = String(entry.filterType ?? 'text')
  if (filterType === 'date') {
    const from = typeof entry.dateFrom === 'string' ? entry.dateFrom.slice(0, 10) : ''
    const to = typeof entry.dateTo === 'string' ? entry.dateTo.slice(0, 10) : ''
    if (op === 'inRange') return `${from} 至 ${to}`
    return `${opLabel} ${from}`.trim()
  }
  const value = entry.filter != null ? String(entry.filter) : ''
  if (op === 'inRange') {
    const to = entry.filterTo != null ? String(entry.filterTo) : ''
    return `${value} 至 ${to}`
  }
  return `${opLabel} ${value}`.trim()
}

export function describeGridFilterModel(
  model: Record<string, unknown> | null | undefined,
  columns: readonly { key: string; label: string }[],
): CollectionGridFilterPill[] {
  if (!model) return []
  const labelMap = new Map(columns.map(column => [column.key, column.label]))
  const pills: CollectionGridFilterPill[] = []
  for (const [colId, raw] of Object.entries(model)) {
    if (!raw || typeof raw !== 'object') continue
    const entry = raw as Record<string, unknown>
    const label = labelMap.get(colId) ?? colId
    if (Array.isArray(entry.conditions) && entry.conditions.length > 0) {
      const joiner = entry.operator === 'OR' ? ' 或 ' : ' 且 '
      const summary = entry.conditions
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map(formatFilterCondition)
        .filter(Boolean)
        .join(joiner)
      if (summary) pills.push({ colId, label, summary })
      continue
    }
    const summary = formatFilterCondition(entry)
    if (summary) pills.push({ colId, label, summary })
  }
  return pills
}

export function compareGridDate(filterLocalDateAtMidnight: Date, cellValue: unknown): number {
  if (cellValue == null || cellValue === '') return -1
  let cellDate: Date | null = null
  if (cellValue instanceof Date && Number.isFinite(cellValue.getTime())) {
    cellDate = new Date(cellValue.getFullYear(), cellValue.getMonth(), cellValue.getDate())
  } else {
    const match = String(cellValue).match(/^(\d{4})-(\d{2})-(\d{2})/)
    if (match) {
      cellDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    }
  }
  if (!cellDate || !Number.isFinite(cellDate.getTime())) return -1
  const cellMs = cellDate.getTime()
  const filterMs = filterLocalDateAtMidnight.getTime()
  if (cellMs === filterMs) return 0
  return cellMs < filterMs ? -1 : 1
}

export function resolveColumnFilterType<T>(
  column: CollectionColumnOption<T>,
  items: readonly T[],
): 'agTextColumnFilter' | 'agNumberColumnFilter' | 'agDateColumnFilter' | false {
  if (column.filter === false) return false
  if (column.filter === 'number') return 'agNumberColumnFilter'
  if (column.filter === 'date') return 'agDateColumnFilter'
  if (column.filter === 'text') return 'agTextColumnFilter'
  if (column.cellEditor === 'number') return 'agNumberColumnFilter'
  for (const item of items) {
    const raw = column.valueGetter
      ? column.valueGetter(item)
      : (item as Record<string, unknown>)[column.key]
    if (raw == null || raw === '') continue
    if (typeof raw === 'number') return 'agNumberColumnFilter'
    if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw)) return 'agDateColumnFilter'
    break
  }
  return 'agTextColumnFilter'
}

const DIFF_LABELS: Record<NonNullable<HierarchyTreeNode<unknown>['diffStatus']>, string> = {
  added: '新增',
  removed: '移除',
  changed: '变更',
}

const TREE_MODE_LABELS: Record<HierarchyTreeViewMode, string> = {
  tree: '层级',
  flat: '平铺',
  single: '单层',
  rollup: '汇总',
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
    'sw-grid-row-active': params =>
      Boolean(!params.node?.rowPinned && activeId && params.data != null && getItemId(params.data) === activeId),
    'sw-grid-row-summary': params => params.node?.rowPinned === 'bottom',
  }
}

export type GridTreeRowKind = 'node' | 'attached' | 'rollup' | 'rollup-detail' | 'summary'

export interface GridTreePayload<T> {
  kind: GridTreeRowKind
  node?: HierarchyTreeNode<T>
  numbers: readonly (number | undefined)[]
  path?: string
  outline?: string
  attached?: HierarchyTreeAttachedRow<T>
  parentNode?: HierarchyTreeNode<T>
  rollupKey?: string
  occurrenceCount?: number
  summaryLabel?: string
  summaryValues?: Readonly<Record<string, React.ReactNode | number | null | undefined>>
}

export function buildTreeRowClassRules<T>(
  activeId: string | null,
): RowClassRules<FlatGridTreeRow<GridTreePayload<T>>> {
  return {
    'sw-grid-row-active': params =>
      Boolean(activeId && params.data?.id === activeId && params.data?.data?.kind !== 'summary'),
    'sw-grid-row-diff-added': params =>
      params.data?.data?.kind === 'node' && params.data.data.node?.diffStatus === 'added',
    'sw-grid-row-diff-changed': params =>
      params.data?.data?.kind === 'node' && params.data.data.node?.diffStatus === 'changed',
    'sw-grid-row-diff-removed': params =>
      params.data?.data?.kind === 'node' && params.data.data.node?.diffStatus === 'removed',
    'sw-grid-row-attached': params => params.data?.data?.kind === 'attached',
    'sw-grid-row-rollup-detail': params => params.data?.data?.kind === 'rollup-detail',
    'sw-grid-row-summary': params => params.data?.data?.kind === 'summary',
    'sw-grid-row-level-1': params =>
      params.data?.data?.kind === 'node' && params.data.depth === 0 && Boolean(params.data.hasChildren),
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
      const payload: GridTreePayload<T> = { kind: 'node', node, numbers }
      result.push(
        children && children.length > 0
          ? { id: node.id, data: payload, children }
          : { id: node.id, data: payload },
      )
    }
    return result
  }
  return visit(nodes)
}

function renderAttachedGridCell<T>(
  column: HierarchyTreeColumn<T>,
  attached: HierarchyTreeAttachedRow<T>,
): React.ReactNode {
  if (attached.renderCells) {
    const custom = typeof attached.renderCells === 'function'
      ? attached.renderCells(column, attached.data)
      : attached.renderCells[column.key]
    if (custom !== undefined) return renderGridCellContent(custom)
  }
  if ('render' in column) return renderGridCellContent(column.render(attached.data))
  const value = column.value(attached.data)
  if (value == null || !Number.isFinite(value)) return <CellEmpty />
  return renderGridCellContent(column.format ? column.format(value) : value)
}

function hasAnyExplicitOutline<T>(nodes: readonly HierarchyTreeNode<T>[]): boolean {
  for (const node of nodes) {
    if (node.outline != null) return true
    if (node.children?.length && hasAnyExplicitOutline(node.children)) return true
  }
  return false
}

function buildTreeFlatRows<T>(
  nodes: readonly GridTreeNode<GridTreePayload<T>>[],
  expandedIds: ReadonlySet<string>,
  autoOutlines: ReadonlyMap<string, string>,
  expandedAttachedSet?: ReadonlySet<string>,
): FlatGridTreeRow<GridTreePayload<T>>[] {
  const rows: FlatGridTreeRow<GridTreePayload<T>>[] = []
  const activePath = new Set<string>()

  function visit(
    list: readonly GridTreeNode<GridTreePayload<T>>[],
    parentId: string | null,
    depth: number,
  ) {
    for (const gridNode of list) {
      if (activePath.has(gridNode.id)) continue
      const children = gridNode.children ?? []
      const hasChildren = children.length > 0
      const isExpanded = hasChildren && expandedIds.has(gridNode.id)
      const hNode = gridNode.data.node!
      const outline = hNode.outline ?? autoOutlines.get(gridNode.id)
      rows.push({
        id: gridNode.id,
        parentId,
        depth,
        hasChildren,
        childCount: children.length,
        isExpanded,
        outline,
        data: {
          ...gridNode.data,
          kind: 'node',
          outline,
        },
      })
      if (isExpanded) {
        activePath.add(gridNode.id)
        visit(children, gridNode.id, depth + 1)
        activePath.delete(gridNode.id)
      }
      const attachedList = hNode.attachedRows
      if (attachedList && attachedList.length > 0) {
        const isAttachedExpanded = hNode.attachedExpanded !== undefined
          ? hNode.attachedExpanded
          : expandedAttachedSet !== undefined
            ? expandedAttachedSet.has(hNode.id)
            : hasChildren
              ? isExpanded
              : true
        if (isAttachedExpanded) {
          for (const attached of attachedList) {
            rows.push({
              id: attached.id,
              parentId: hNode.id,
              depth: depth + 1,
              hasChildren: false,
              childCount: 0,
              isExpanded: false,
              data: {
                kind: 'attached',
                attached,
                parentNode: hNode,
                numbers: [],
              },
            })
          }
        }
      }
    }
  }

  visit(nodes, null, 0)
  return rows
}

function buildFlatLeafRows<T>(
  nodes: readonly GridTreeNode<GridTreePayload<T>>[],
  autoOutlines: ReadonlyMap<string, string>,
): FlatGridTreeRow<GridTreePayload<T>>[] {
  const rows: FlatGridTreeRow<GridTreePayload<T>>[] = []
  function visit(list: readonly GridTreeNode<GridTreePayload<T>>[], path: string) {
    for (const gridNode of list) {
      const hNode = gridNode.data.node!
      if (hNode.children !== undefined) {
        const nextPath = path ? `${path} / ${hNode.title}` : hNode.title
        if (gridNode.children?.length) visit(gridNode.children, nextPath)
        continue
      }
      const outline = hNode.outline ?? autoOutlines.get(gridNode.id)
      rows.push({
        id: gridNode.id,
        parentId: null,
        depth: 0,
        hasChildren: false,
        childCount: 0,
        isExpanded: false,
        outline,
        data: {
          ...gridNode.data,
          kind: 'node',
          path,
          outline,
        },
      })
    }
  }
  visit(nodes, '')
  return rows
}

function buildSingleLevelGridRows<T>(
  allNodes: readonly GridTreeNode<GridTreePayload<T>>[],
  focusedNode: GridTreeNode<GridTreePayload<T>> | null,
  autoOutlines: ReadonlyMap<string, string>,
): FlatGridTreeRow<GridTreePayload<T>>[] {
  const directChildren = focusedNode
    ? (focusedNode.children ?? [])
    : allNodes.length === 1 && allNodes[0]!.data.node?.children !== undefined
      ? (allNodes[0]!.children ?? [])
      : allNodes

  return directChildren.map(gridNode => {
    const hNode = gridNode.data.node!
    const outline = hNode.outline ?? autoOutlines.get(gridNode.id)
    return {
      id: gridNode.id,
      parentId: null,
      depth: 0,
      hasChildren: false,
      childCount: gridNode.children?.length ?? 0,
      isExpanded: false,
      outline,
      data: {
        ...gridNode.data,
        kind: 'node',
        outline,
      },
    }
  })
}

function buildRollupGridRows<T>(
  nodes: readonly GridTreeNode<GridTreePayload<T>>[],
  columns: readonly HierarchyTreeColumn<T>[],
  rollupBy: ((node: HierarchyTreeNode<T>) => string | null | undefined) | undefined,
  rollupSumKeys: readonly string[] | undefined,
  expandedRollups: ReadonlySet<string>,
  autoOutlines: ReadonlyMap<string, string>,
): FlatGridTreeRow<GridTreePayload<T>>[] {
  interface Occurrence {
    gridNode: GridTreeNode<GridTreePayload<T>>
    path: string
  }
  const groups = new Map<string, Occurrence[]>()
  const sumKeySet = rollupSumKeys ? new Set(rollupSumKeys) : null

  function collect(list: readonly GridTreeNode<GridTreePayload<T>>[], path: string) {
    for (const gridNode of list) {
      const hNode = gridNode.data.node!
      const key = rollupBy ? rollupBy(hNode) : (hNode.children === undefined ? hNode.title : null)
      if (key != null && key !== '') {
        const bucket = groups.get(key)
        if (bucket) bucket.push({ gridNode, path })
        else groups.set(key, [{ gridNode, path }])
      }
      if (gridNode.children?.length) {
        const nextPath = path ? `${path} / ${hNode.title}` : hNode.title
        collect(gridNode.children, nextPath)
      }
    }
  }
  collect(nodes, '')

  const rows: FlatGridTreeRow<GridTreePayload<T>>[] = []
  for (const [key, occurrences] of groups.entries()) {
    const first = occurrences[0]!
    const firstNode = first.gridNode.data.node!
    const numbers = columns.map((column, index) => {
      if (!('value' in column)) return undefined
      const shouldSum = sumKeySet ? sumKeySet.has(column.key) : true
      if (!shouldSum) return first.gridNode.data.numbers[index]
      let sum: number | undefined
      for (const occ of occurrences) {
        const value = occ.gridNode.data.numbers[index]
        if (value != null) sum = (sum ?? 0) + value
      }
      return sum
    })
    const hasDetails = occurrences.length > 1
    const isExpanded = hasDetails && expandedRollups.has(key)
    rows.push({
      id: firstNode.id,
      parentId: null,
      depth: 0,
      hasChildren: hasDetails,
      childCount: occurrences.length,
      isExpanded,
      data: {
        kind: 'rollup',
        node: firstNode,
        numbers,
        rollupKey: key,
        occurrenceCount: occurrences.length,
      },
    })
    if (isExpanded) {
      occurrences.forEach((occ, occIndex) => {
        const occNode = occ.gridNode.data.node!
        const outline = occNode.outline ?? autoOutlines.get(occ.gridNode.id)
        rows.push({
          id: `rollup:${key}:${occNode.id}:${occIndex}`,
          parentId: firstNode.id,
          depth: 1,
          hasChildren: false,
          childCount: 0,
          isExpanded: false,
          outline,
          data: {
            kind: 'rollup-detail',
            node: occNode,
            numbers: occ.gridNode.data.numbers,
            path: occ.path,
            outline,
            rollupKey: key,
          },
        })
      })
    }
  }
  return rows
}

function sumColumnInTree<T>(
  nodes: readonly GridTreeNode<GridTreePayload<T>>[],
  colIndex: number,
  topLevelOnly: boolean,
): number | undefined {
  let total: number | undefined
  function walk(list: readonly GridTreeNode<GridTreePayload<T>>[]) {
    for (const node of list) {
      const value = node.data.numbers[colIndex]
      if (value != null && Number.isFinite(value)) {
        total = (total ?? 0) + value
      }
      if (!topLevelOnly && node.children?.length) {
        walk(node.children)
      }
    }
  }
  walk(nodes)
  return total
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
  floatingFilter?: boolean
  quickFilterText?: string
  onGridFilterChange?: (pills: readonly CollectionGridFilterPill[], filteredCount: number) => void
  onCellValueChanged?: (event: CollectionCellValueChangedEvent<T>) => void
  pinnedBottomRowData?: readonly T[] | ((visibleItems: readonly T[]) => readonly T[])
  pinnedColumns?: Readonly<Record<string, 'left' | 'right' | null>>
  controllerRef?: React.MutableRefObject<CollectionGridController | null>
  csvExportFileName?: string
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
  floatingFilter = false,
  quickFilterText,
  onGridFilterChange,
  onCellValueChanged,
  pinnedBottomRowData,
  pinnedColumns,
  controllerRef,
  csvExportFileName,
}: CollectionGridListProps<T>) {
  const gridApiRef = React.useRef<GridApi<T> | null>(null)
  const syncingSelectionRef = React.useRef(false)
  const sortRef = React.useRef(sort)
  sortRef.current = sort
  const selectedIdsRef = React.useRef(selectedIds)
  selectedIdsRef.current = selectedIds
  const columnsRef = React.useRef(columns)
  columnsRef.current = columns
  const onGridFilterChangeRef = React.useRef(onGridFilterChange)
  onGridFilterChangeRef.current = onGridFilterChange
  const [filteredItems, setFilteredItems] = React.useState<readonly T[] | null>(null)

  const hasEditableColumns = React.useMemo(
    () => columns.some(column => Boolean(column.editable)),
    [columns],
  )

  const editableColumnKeys = React.useMemo(
    () => new Set(columns.filter(column => Boolean(column.editable)).map(column => column.key)),
    [columns],
  )

  const rowData = React.useMemo<T[]>(
    () => (hasEditableColumns ? items.map(item => ({ ...item })) : (items as T[])),
    [items, hasEditableColumns],
  )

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
    floatingFilter: Boolean(floatingFilter),
    minWidth: 110,
  }), [floatingFilter])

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
    const filterType = resolveColumnFilterType(column, items)
    const filterParams = filterType === 'agDateColumnFilter'
      ? { buttons: ['reset', 'apply'], closeOnApply: true, comparator: compareGridDate }
      : filterType
        ? { buttons: ['reset', 'apply'], closeOnApply: true }
        : undefined
    const resolvedPinned = pinnedColumns && column.key in pinnedColumns
      ? (pinnedColumns[column.key] ?? undefined)
      : column.pinned
    const isEditable = Boolean(column.editable)
    const cellEditor = !isEditable
      ? undefined
      : column.cellEditor === 'select'
        ? 'agSelectCellEditor'
        : column.cellEditor === 'number'
          ? 'agNumberCellEditor'
          : 'agTextCellEditor'
    const cellEditorParams = isEditable && column.cellEditor === 'select'
      ? { values: [...(column.cellEditorOptions ?? [])] }
      : undefined

    return {
      colId: column.key,
      headerName: column.label,
      autoHeight: true,
      sortable: isSortable,
      sort: isSortable && sort?.key === sortKey ? sort.direction : null,
      // Sorting is controlled by CollectionView so manual and client modes stay consistent.
      comparator: isSortable ? () => 0 : undefined,
      filter: filterType,
      ...(filterParams ? { filterParams } : {}),
      floatingFilter: Boolean(floatingFilter && filterType),
      valueGetter: params => {
        if (params.data == null) return undefined
        return column.valueGetter
          ? column.valueGetter(params.data)
          : (params.data as Record<string, unknown>)[column.key]
      },
      ...(column.valueFormatter ? {
        valueFormatter: params => (params.data == null ? '' : column.valueFormatter!(params.value as CollectionValue, params.data)),
      } : {}),
      editable: typeof column.editable === 'function'
        ? params => Boolean(params.data && !params.node?.rowPinned && (column.editable as (item: T) => boolean)(params.data))
        : isEditable
          ? params => !params.node?.rowPinned
          : false,
      ...(cellEditor ? { cellEditor } : {}),
      ...(cellEditorParams ? { cellEditorParams } : {}),
      ...(isEditable ? {
        valueSetter: params => {
          if (!params.data || params.node?.rowPinned) return false
          if (column.cellEditor === 'number') {
            const next = Number(params.newValue)
            if (!Number.isFinite(next)) return false
            ;(params.data as Record<string, unknown>)[column.key] = next
            return true
          }
          ;(params.data as Record<string, unknown>)[column.key] = params.newValue
          return true
        },
      } : {}),
      type: column.align === 'right' ? 'rightAligned' : undefined,
      cellClass: alignClass,
      headerClass: headerAlignClass,
      minWidth: column.minWidth ?? (hasFixedWidth ? Math.min(column.width!, defaultMinWidth) : defaultMinWidth),
      ...(hasFixedWidth ? { width: column.width } : { flex: isPrimary ? 1.4 : 1 }),
      ...(column.maxWidth != null ? { maxWidth: column.maxWidth } : {}),
      ...(resolvedPinned != null ? { pinned: resolvedPinned } : {}),
      cellRenderer: (params: { data?: T; node?: { rowPinned?: string | null } }) => {
        if (params.data == null) return null
        if (params.node?.rowPinned === 'bottom') {
          if (column.renderSummary) {
            return renderGridCellContent(column.renderSummary(params.data))
          }
          const raw = (params.data as Record<string, unknown>)[column.key]
          if (raw == null || raw === '') return null
          const text = String(raw)
          return isPrimary
            ? <span className="sw-cv-grid-summary-label" data-slot="grid-list-summary-label">{text}</span>
            : renderGridCellContent(text)
        }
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
  }), [columns, items, primaryKey, sortKeys, sort?.key, sort?.direction, floatingFilter, pinnedColumns, canOpen, getItemId, onOpen])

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
        if (node.data == null || node.rowPinned) return
        const shouldSelect = selectedSet.has(getItemId(node.data))
        if (node.isSelected() !== shouldSelect) {
          node.setSelected(shouldSelect, false, 'api')
        }
      })
    } finally {
      syncingSelectionRef.current = false
    }
  }, [selectable, getItemId])

  const readDisplayedRows = React.useCallback((api: GridApi<T>): T[] => {
    const displayed: T[] = []
    if (typeof api.forEachNodeAfterFilterAndSort === 'function') {
      api.forEachNodeAfterFilterAndSort(node => {
        if (node.data != null && !node.rowPinned) displayed.push(node.data)
      })
      return displayed
    }
    api.forEachNode?.(node => {
      if (node.data != null && !node.rowPinned) displayed.push(node.data)
    })
    return displayed
  }, [])

  const bindController = React.useCallback((api: GridApi<T> | null) => {
    if (!controllerRef) return
    if (!api) {
      controllerRef.current = null
      return
    }
    controllerRef.current = {
      exportCsv(fileName?: string) {
        if (api.isDestroyed?.()) return
        api.exportDataAsCsv?.({ fileName: fileName ?? csvExportFileName ?? `${label}.csv` })
      },
      setColumnVisible(colId: string, visible: boolean) {
        if (api.isDestroyed?.()) return
        api.setColumnsVisible?.([colId], visible)
      },
      setColumnPinned(colId: string, pinned: 'left' | 'right' | null) {
        if (api.isDestroyed?.()) return
        api.setColumnsPinned?.([colId], pinned)
      },
      resetColumns() {
        if (api.isDestroyed?.()) return
        api.resetColumnState?.()
      },
      clearFilter(colId: string) {
        if (api.isDestroyed?.()) return
        const current = { ...(api.getFilterModel?.() ?? {}) }
        delete current[colId]
        api.setFilterModel?.(Object.keys(current).length ? current : null)
        api.onFilterChanged?.()
      },
      resetAllFilters() {
        if (api.isDestroyed?.()) return
        api.setFilterModel?.(null)
        api.onFilterChanged?.()
      },
    }
  }, [controllerRef, csvExportFileName, label])

  React.useEffect(() => {
    if (gridApiRef.current) bindController(gridApiRef.current)
    return () => {
      if (controllerRef) controllerRef.current = null
    }
  }, [bindController, controllerRef])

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

  // Re-sync filtered items when rowData updates while a column filter is active.
  React.useEffect(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    const model = api.getFilterModel?.() ?? {}
    if (Object.keys(model).length > 0) {
      setFilteredItems(readDisplayedRows(api))
    } else {
      setFilteredItems(null)
    }
  }, [rowData, readDisplayedRows])

  const handleGridReady = React.useCallback((event: GridReadyEvent<T>) => {
    gridApiRef.current = event.api
    bindController(event.api)
    syncGridSelection(event.api, selectedIdsRef.current)
  }, [bindController, syncGridSelection])

  const handleSortChanged = React.useCallback((event: SortChangedEvent<T>) => {
    const sortedCol = event.api.getColumnState().find(col => col.sort === 'asc' || col.sort === 'desc')
    const nextSort: CollectionSort | null = sortedCol?.colId
      ? { key: columnSortKeyMap.get(sortedCol.colId) ?? sortedCol.colId, direction: sortedCol.sort as 'asc' | 'desc' }
      : null
    const current = sortRef.current
    if (current?.key === nextSort?.key && current?.direction === nextSort?.direction) return
    onSortChange(nextSort)
  }, [columnSortKeyMap, onSortChange])

  const handleFilterChanged = React.useCallback((event: FilterChangedEvent<T>) => {
    const model = (event.api.getFilterModel?.() ?? {}) as Record<string, unknown>
    const pills = describeGridFilterModel(model, columnsRef.current)
    const displayed = readDisplayedRows(event.api)
    setFilteredItems(pills.length > 0 ? displayed : null)
    onGridFilterChangeRef.current?.(pills, pills.length > 0 ? displayed.length : items.length)
  }, [items.length, readDisplayedRows])

  const handleCellValueChanged = React.useCallback((event: CellValueChangedEvent<T>) => {
    if (!event.data || event.node?.rowPinned) return
    const columnKey = event.colDef.colId ?? event.colDef.field ?? ''
    if (!columnKey || Object.is(event.oldValue, event.newValue)) return
    onCellValueChanged?.({
      data: event.data,
      columnKey,
      oldValue: event.oldValue,
      newValue: event.newValue,
    })
  }, [onCellValueChanged])

  const handleSelectionChanged = React.useCallback((event: SelectionChangedEvent<T>) => {
    if (!selectable || syncingSelectionRef.current) return
    const nextIds = event.api.getSelectedRows().map(getItemId)
    const prevIds = selectedIdsRef.current
    if (nextIds.length === prevIds.length && nextIds.every((id, index) => id === prevIds[index])) return
    onSelectedIdsChange(nextIds)
  }, [selectable, getItemId, onSelectedIdsChange])

  const handleRowClicked = React.useCallback((event: RowClickedEvent<T>) => {
    if (!canOpen || event.data == null || event.node?.rowPinned) return
    const target = event.event?.target ?? null
    if (isInteractiveTarget(target)) return
    if (editableColumnKeys.size > 0 && target instanceof Element) {
      const colId = target.closest('[col-id]')?.getAttribute('col-id')
      if (colId && editableColumnKeys.has(colId)) return
    }
    onOpen(event.data)
  }, [canOpen, editableColumnKeys, onOpen])

  const handleColumnResized = React.useCallback((event: ColumnResizedEvent<T>) => {
    if (!onColumnResized || !event.finished) return
    const targetColumn = event.column ?? (event.columns?.length === 1 ? event.columns[0] : null)
    if (!targetColumn) return
    const colId = targetColumn.getColId?.()
    const actualWidth = targetColumn.getActualWidth?.()
    if (!colId || typeof actualWidth !== 'number' || !Number.isFinite(actualWidth) || actualWidth <= 0) return
    onColumnResized(colId, Math.round(actualWidth))
  }, [onColumnResized])

  const effectiveVisibleItems = filteredItems ?? items
  const resolvedPinnedBottomRowData = React.useMemo<T[] | undefined>(() => {
    if (!pinnedBottomRowData) return undefined
    const rows = typeof pinnedBottomRowData === 'function'
      ? pinnedBottomRowData(effectiveVisibleItems)
      : pinnedBottomRowData
    return rows.length > 0 ? [...rows] : undefined
  }, [pinnedBottomRowData, effectiveVisibleItems])

  const isCompact = density === 'compact'
  const rowHeight = isCompact ? 32 : 38
  const headerHeight = isCompact ? 32 : 36

  const rowSelection = React.useMemo(() => selectable
    ? {
        mode: 'multiRow' as const,
        checkboxes: true,
        headerCheckbox: true,
        enableClickSelection: false,
        isRowSelectable: (node: { rowPinned?: string | null }) => !node.rowPinned,
      }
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
        rowData={rowData}
        pinnedBottomRowData={resolvedPinnedBottomRowData}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        quickFilterText={quickFilterText || undefined}
        includeHiddenColumnsInQuickFilter
        rowHeight={rowHeight}
        headerHeight={headerHeight}
        getRowId={params => getItemId(params.data)}
        rowClassRules={rowClassRules}
        rowSelection={rowSelection}
        suppressCellFocus={!hasEditableColumns}
        animateRows={false}
        onGridReady={handleGridReady}
        onSortChanged={handleSortChanged}
        onFilterChanged={handleFilterChanged}
        onCellValueChanged={hasEditableColumns ? handleCellValueChanged : undefined}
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
  selectable?: boolean
  selectedIds?: readonly string[]
  onSelectedIdsChange?: (ids: readonly string[]) => void
  expandedIds?: readonly string[] | ReadonlySet<string>
  onExpandedIdsChange?: (ids: readonly string[]) => void
  pinnedBottomRowData?: readonly FlatGridTreeRow<GridTreePayload<T>>[]
  floatingFilter?: boolean
  quickFilterText?: string
  onGridFilterChange?: (pills: readonly CollectionGridFilterPill[], filteredCount: number) => void
  pinnedColumns?: Readonly<Record<string, 'left' | 'right' | null>>
  controllerRef?: React.MutableRefObject<CollectionGridController | null>
  csvExportFileName?: string
}

function toExpandedSet(ids: readonly string[] | ReadonlySet<string>): Set<string> {
  return ids instanceof Set ? new Set(ids) : new Set(ids)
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
  selectable = false,
  selectedIds = [],
  onSelectedIdsChange,
  expandedIds: propExpandedIds,
  onExpandedIdsChange: propOnExpandedIdsChange,
  pinnedBottomRowData: propPinnedBottomRowData,
  floatingFilter = false,
  quickFilterText,
  onGridFilterChange,
  pinnedColumns,
  controllerRef,
  csvExportFileName,
}: CollectionGridTreeProps<T>) {
  const gridApiRef = React.useRef<GridApi<FlatGridTreeRow<GridTreePayload<T>>> | null>(null)
  const syncingSelectionRef = React.useRef(false)
  const selectedIdsRef = React.useRef(selectedIds)
  selectedIdsRef.current = selectedIds
  const onGridFilterChangeRef = React.useRef(onGridFilterChange)
  onGridFilterChangeRef.current = onGridFilterChange
  const quickFilterTextRef = React.useRef(quickFilterText)
  quickFilterTextRef.current = quickFilterText

  const [hideEmpty, setHideEmpty] = React.useState(false)
  const [ownViewMode, setOwnViewMode] = React.useState<HierarchyTreeViewMode>(tree.defaultViewMode ?? 'tree')
  const [ownFocusId, setOwnFocusId] = React.useState<string | null>(null)
  const [expandedRollups, setExpandedRollups] = React.useState<ReadonlySet<string>>(() => new Set())
  const emptyFilterId = React.useId()

  const showCounts = tree.showCounts ?? true
  const defaultExpandedLevel = tree.defaultExpandedLevel ?? 2
  const controlledExpanded = propExpandedIds ?? tree.expandedIds
  const onExpandedChange = propOnExpandedIdsChange ?? tree.onExpandedIdsChange

  const modeList: readonly HierarchyTreeViewMode[] | undefined = tree.viewModes?.length
    ? tree.viewModes
    : tree.showModeToggle
      ? (['tree', 'flat'] as const)
      : undefined
  const mode: HierarchyTreeViewMode = tree.viewMode !== undefined
    ? tree.viewMode
    : (modeList || tree.defaultViewMode) ? ownViewMode : 'tree'
  const isTreeMode = mode === 'tree'

  const rawGridNodes = React.useMemo(
    () => toGridTreeNodes(nodes, columns, hideEmpty),
    [nodes, columns, hideEmpty],
  )

  const autoOutlines = React.useMemo(
    () => computeGridTreeOutlines(rawGridNodes),
    [rawGridNodes],
  )

  const showOutline = React.useMemo(() => {
    if (tree.showOutline === true) return true
    if (tree.showOutline === false) return false
    return hasAnyExplicitOutline(nodes)
  }, [tree.showOutline, nodes])

  const activeFocusId = tree.focusRootId !== undefined ? tree.focusRootId : ownFocusId
  const focusTrail = React.useMemo(
    () => (activeFocusId ? findGridTreeTrail(rawGridNodes, activeFocusId) : null),
    [rawGridNodes, activeFocusId],
  )
  const focusedNode = focusTrail ? focusTrail[focusTrail.length - 1]! : null

  const scopedGridNodes = React.useMemo(
    () => (focusedNode ? [focusedNode] : rawGridNodes),
    [focusedNode, rawGridNodes],
  )

  const revealKey = revealIds !== undefined ? JSON.stringify(revealIds) : undefined

  const effectiveGridNodes = React.useMemo(() => {
    if (revealKey === undefined) return scopedGridNodes
    const hitSet = new Set<string>(JSON.parse(revealKey) as string[])
    return filterGridTree(scopedGridNodes, node => hitSet.has(node.id))
  }, [scopedGridNodes, revealKey])

  const allExpandableIds = React.useMemo(
    () => collectGridTreeExpandableIds(effectiveGridNodes),
    [effectiveGridNodes],
  )

  const [ownExpandedIds, setOwnExpandedIds] = React.useState<Set<string>>(() =>
    collectDefaultExpandedIds(rawGridNodes, defaultExpandedLevel),
  )
  const [searchOverride, setSearchOverride] = React.useState<{ key: string; ids: Set<string> } | null>(null)

  const activeExpandedIds = React.useMemo(() => {
    if (controlledExpanded !== undefined) {
      return toExpandedSet(controlledExpanded)
    }
    if (revealKey !== undefined) {
      if (searchOverride?.key === revealKey) return searchOverride.ids
      return new Set(allExpandableIds)
    }
    return ownExpandedIds
  }, [controlledExpanded, revealKey, searchOverride, allExpandableIds, ownExpandedIds])

  const setActiveExpandedIds = React.useCallback((next: Set<string>) => {
    if (controlledExpanded === undefined) {
      if (revealKey !== undefined) {
        setSearchOverride({ key: revealKey, ids: next })
      } else {
        setOwnExpandedIds(next)
      }
    }
    onExpandedChange?.(Array.from(next))
  }, [controlledExpanded, revealKey, onExpandedChange])

  const handleToggle = React.useCallback((id: string) => {
    const next = new Set(activeExpandedIds)
    if (!next.delete(id)) next.add(id)
    setActiveExpandedIds(next)
  }, [activeExpandedIds, setActiveExpandedIds])

  const handleToggleRollup = React.useCallback((rollupKey: string) => {
    setExpandedRollups(prev => {
      const next = new Set(prev)
      if (!next.delete(rollupKey)) next.add(rollupKey)
      return next
    })
  }, [])

  const expandAll = React.useCallback(() => {
    setActiveExpandedIds(new Set(allExpandableIds))
  }, [allExpandableIds, setActiveExpandedIds])

  const collapseToLevel1 = React.useCallback(() => {
    setActiveExpandedIds(new Set())
  }, [setActiveExpandedIds])

  const handleViewModeChange = React.useCallback((next: HierarchyTreeViewMode) => {
    if (tree.viewMode === undefined) setOwnViewMode(next)
    tree.onViewModeChange?.(next)
  }, [tree.viewMode, tree.onViewModeChange])

  const handleFocusChange = React.useCallback((nextId: string | null) => {
    if (tree.focusRootId === undefined) setOwnFocusId(nextId)
    if (nextId != null && !activeExpandedIds.has(nextId)) {
      const next = new Set(activeExpandedIds)
      next.add(nextId)
      setActiveExpandedIds(next)
    }
    tree.onFocusChange?.(nextId)
  }, [tree.focusRootId, tree.onFocusChange, activeExpandedIds, setActiveExpandedIds])

  const expandedAttachedSet = React.useMemo(
    () => (tree.expandedAttachedIds !== undefined ? new Set(tree.expandedAttachedIds) : undefined),
    [tree.expandedAttachedIds],
  )

  const flatRows = React.useMemo<FlatGridTreeRow<GridTreePayload<T>>[]>(() => {
    if (mode === 'flat') {
      return buildFlatLeafRows(effectiveGridNodes, autoOutlines)
    }
    if (mode === 'single') {
      return buildSingleLevelGridRows(rawGridNodes, focusedNode, autoOutlines)
    }
    if (mode === 'rollup') {
      return buildRollupGridRows(
        effectiveGridNodes,
        columns,
        tree.rollupBy,
        tree.rollupSumKeys,
        expandedRollups,
        autoOutlines,
      )
    }
    return buildTreeFlatRows(effectiveGridNodes, activeExpandedIds, autoOutlines, expandedAttachedSet)
  }, [
    mode,
    effectiveGridNodes,
    rawGridNodes,
    focusedNode,
    columns,
    tree.rollupBy,
    tree.rollupSumKeys,
    expandedRollups,
    activeExpandedIds,
    autoOutlines,
    expandedAttachedSet,
  ])

  const pinnedBottomRowData = React.useMemo<FlatGridTreeRow<GridTreePayload<T>>[] | undefined>(() => {
    if (propPinnedBottomRowData !== undefined) {
      return propPinnedBottomRowData.length > 0 ? [...propPinnedBottomRowData] : undefined
    }
    if (!tree.summaryRow || flatRows.length === 0) return undefined
    const config = typeof tree.summaryRow === 'object' ? tree.summaryRow : {}
    const customValues = config.values
    const numbers = columns.map((column, index) => {
      if (customValues && column.key in customValues) {
        const custom = customValues[column.key]
        return typeof custom === 'number' && Number.isFinite(custom) ? custom : undefined
      }
      if (!('value' in column)) return undefined
      if (mode === 'tree') {
        return sumColumnInTree(effectiveGridNodes, index, column.aggregate === 'sum')
      }
      let total: number | undefined
      for (const row of flatRows) {
        if (mode === 'rollup' ? row.data.kind !== 'rollup' : row.data.kind !== 'node') continue
        const val = row.data.numbers[index]
        if (val != null && Number.isFinite(val)) total = (total ?? 0) + val
      }
      return total
    })
    return [{
      id: '__summary__',
      parentId: null,
      depth: 0,
      hasChildren: false,
      childCount: 0,
      isExpanded: false,
      data: {
        kind: 'summary',
        summaryLabel: config.label ?? '合计',
        summaryValues: customValues,
        numbers,
      },
    }]
  }, [propPinnedBottomRowData, tree.summaryRow, flatRows, columns, mode, effectiveGridNodes])

  const visibleIdsKey = JSON.stringify(flatRows.map(row => row.id))
  const reportVisibleIds = React.useRef(onVisibleIdsChange)
  React.useLayoutEffect(() => { reportVisibleIds.current = onVisibleIdsChange })
  React.useLayoutEffect(() => {
    reportVisibleIds.current?.(JSON.parse(visibleIdsKey) as string[])
  }, [visibleIdsKey])

  const handleRowToggle = React.useCallback((id: string, row: FlatGridTreeRow<GridTreePayload<T>>) => {
    if (row.data.kind === 'rollup' && row.data.rollupKey) {
      handleToggleRollup(row.data.rollupKey)
      return
    }
    handleToggle(id)
  }, [handleToggle, handleToggleRollup])

  const treeCellRenderer = React.useMemo(
    () => createGridTreeCellRenderer<GridTreePayload<T>>({
      onToggle: handleRowToggle,
      renderLabel: row => {
        const payload = row.data
        if (payload.kind === 'summary') {
          return (
            <span className="sw-cv-grid-summary-label" data-slot="grid-tree-summary-label">
              {payload.summaryLabel ?? '合计'}
            </span>
          )
        }
        if (payload.kind === 'attached' && payload.attached) {
          const { attached } = payload
          return (
            <span className="sw-cv-grid-tree-label sw-cv-grid-tree-attached-label" data-attached="true">
              <span className="sw-rc-tree-attached-badge" data-slot="tree-attached-badge" data-tone={attached.badgeTone}>
                {attached.badge}
              </span>
              <span className="sw-cv-grid-tree-text">
                <span className="sw-rc-tree-name">{attached.title}</span>
              </span>
            </span>
          )
        }
        if (payload.kind === 'rollup-detail' && payload.node) {
          return (
            <span className="sw-cv-grid-tree-label sw-cv-grid-tree-rollup-detail">
              {showOutline && payload.outline && (
                <span className="sw-rc-tree-outline" data-slot="tree-outline">{payload.outline}</span>
              )}
              <span className="sw-rc-tree-rollup-path" data-slot="tree-rollup-path" title={payload.path || payload.node.title}>
                {payload.path || payload.node.title}
              </span>
            </span>
          )
        }
        const node = payload.node
        if (!node) return null
        const canFocus = Boolean(
          tree.focusable
          && (isTreeMode || mode === 'single')
          && row.childCount > 0
          && node.id !== focusedNode?.id,
        )
        return (
          <span className="sw-cv-grid-tree-label">
            {showOutline && payload.kind === 'node' && (
              <span className="sw-rc-tree-outline" data-slot="tree-outline">{payload.outline ?? ''}</span>
            )}
            {node.icon && <span className="sw-rc-tree-icon" aria-hidden="true">{node.icon}</span>}
            {node.thumbnail && <span className="sw-rc-tree-thumb" aria-hidden="true">{node.thumbnail}</span>}
            <span className="sw-cv-grid-tree-text">
              <span className="sw-rc-tree-name">{node.title}</span>
              {node.subtitle != null && <span className="sw-rc-tree-sub">{node.subtitle}</span>}
              {payload.path && <span className="sw-rc-tree-path" data-slot="grid-tree-path">{payload.path}</span>}
            </span>
            {payload.kind === 'rollup' && payload.occurrenceCount && payload.occurrenceCount > 1 && payload.rollupKey && (
              <button
                type="button"
                className="sw-rc-tree-rollup-btn"
                data-slot="tree-rollup-toggle"
                aria-expanded={row.isExpanded}
                onClick={event => {
                  event.stopPropagation()
                  handleToggleRollup(payload.rollupKey!)
                }}
              >
                {`跨 ${payload.occurrenceCount} 处合并`}
              </button>
            )}
            {payload.kind === 'node' && showCounts && node.children !== undefined && (
              <span
                className="sw-rc-tree-count"
                data-slot="grid-tree-count"
                aria-label={`${row.childCount} 个子节点`}
              >
                {row.childCount}
              </span>
            )}
            {payload.kind === 'node' && node.diffStatus && (
              <span className="sw-rc-tree-diff" data-diff={node.diffStatus}>{DIFF_LABELS[node.diffStatus]}</span>
            )}
            {canFocus && (
              <button
                type="button"
                className="sw-rc-tree-focus-btn"
                data-slot="tree-focus-button"
                aria-label={`聚焦${node.title}`}
                onClick={event => {
                  event.stopPropagation()
                  handleFocusChange(node.id)
                }}
              >
                聚焦
              </button>
            )}
          </span>
        )
      },
    }),
    [handleRowToggle, handleToggleRollup, handleFocusChange, showCounts, showOutline, tree.focusable, isTreeMode, mode, focusedNode?.id],
  )

  const defaultColDef = React.useMemo<ColDef<FlatGridTreeRow<GridTreePayload<T>>>>(() => ({
    autoHeight: true,
    resizable: true,
    sortable: false,
    suppressMovable: true,
    floatingFilter: Boolean(floatingFilter),
    flex: 1,
    minWidth: 110,
  }), [floatingFilter])

  const treeFilterColumns = React.useMemo(
    () => [
      { key: '__tree__', label: tree.firstColumnLabel ?? '名称' },
      ...columns.map(column => ({ key: column.key, label: column.label })),
    ],
    [tree.firstColumnLabel, columns],
  )
  const treeFilterColumnsRef = React.useRef(treeFilterColumns)
  treeFilterColumnsRef.current = treeFilterColumns

  const columnDefs = React.useMemo<ColDef<FlatGridTreeRow<GridTreePayload<T>>>[]>(() => {
    const firstColPinned = pinnedColumns && '__tree__' in pinnedColumns
      ? (pinnedColumns['__tree__'] ?? undefined)
      : tree.stickyFirstColumn
        ? ('left' as const)
        : undefined
    const firstCol: ColDef<FlatGridTreeRow<GridTreePayload<T>>> = {
      colId: '__tree__',
      headerName: tree.firstColumnLabel ?? '名称',
      autoHeight: true,
      flex: 1.8,
      minWidth: 240,
      filter: 'agTextColumnFilter',
      filterParams: { buttons: ['reset', 'apply'], closeOnApply: true },
      floatingFilter: Boolean(floatingFilter),
      valueGetter: params => {
        const payload = params.data?.data
        if (!payload) return ''
        if (payload.kind === 'summary') return payload.summaryLabel ?? '合计'
        if (payload.kind === 'attached') return payload.attached?.title ?? ''
        return [payload.node?.title, payload.node?.subtitle].filter(Boolean).join(' ')
      },
      // Preserve ancestor group rows when quickFilterText is active on a pruned tree.
      getQuickFilterText: params => {
        const row = params.data
        if (!row) return ''
        const payload = row.data
        if (payload.kind === 'summary') return quickFilterTextRef.current ?? ''
        const base = payload.kind === 'attached'
          ? (payload.attached?.title ?? '')
          : [payload.node?.title, payload.node?.subtitle, payload.path].filter(Boolean).join(' ')
        if (row.hasChildren && quickFilterTextRef.current) {
          return `${base} ${quickFilterTextRef.current}`
        }
        return base
      },
      ...(firstColPinned ? { pinned: firstColPinned } : {}),
      cellRenderer: treeCellRenderer,
    }
    const dataCols: ColDef<FlatGridTreeRow<GridTreePayload<T>>>[] = columns.map((column, index) => {
      const isNumeric = 'value' in column
      const align = isNumeric ? 'right' : column.align
      const colPinned = pinnedColumns && column.key in pinnedColumns
        ? (pinnedColumns[column.key] ?? undefined)
        : undefined
      return {
        colId: column.key,
        headerName: column.label,
        autoHeight: true,
        filter: isNumeric ? 'agNumberColumnFilter' : 'agTextColumnFilter',
        filterParams: { buttons: ['reset', 'apply'], closeOnApply: true },
        floatingFilter: Boolean(floatingFilter),
        valueGetter: params => {
          const payload = params.data?.data
          if (!payload) return undefined
          if (isNumeric) return payload.numbers[index]
          if (payload.kind === 'attached' && payload.attached) {
            return (payload.attached.data as Record<string, unknown>)[column.key]
          }
          if (!payload.node) return undefined
          return (payload.node.data as Record<string, unknown>)[column.key]
        },
        ...(colPinned ? { pinned: colPinned } : {}),
        type: align === 'right' ? 'rightAligned' : undefined,
        cellClass: align === 'right' ? 'sw-cv-grid-cell-right' : align === 'center' ? 'sw-cv-grid-cell-center' : undefined,
        headerClass: align === 'right' ? 'sw-cv-grid-header-right' : align === 'center' ? 'sw-cv-grid-header-center' : undefined,
        cellRenderer: (params: { data?: FlatGridTreeRow<GridTreePayload<T>> }) => {
          const row = params.data
          if (!row) return null
          const payload = row.data
          if (payload.kind === 'summary') {
            if (payload.summaryValues && column.key in payload.summaryValues) {
              const custom = payload.summaryValues[column.key]
              if (custom == null) return <CellEmpty />
              if (typeof custom === 'number' && 'value' in column && column.format) {
                return renderGridCellContent(column.format(custom))
              }
              return renderGridCellContent(custom)
            }
            if ('value' in column) {
              const val = payload.numbers[index]
              if (val == null) return <CellEmpty />
              return renderGridCellContent(column.format ? column.format(val) : val)
            }
            return null
          }
          if (payload.kind === 'attached' && payload.attached) {
            return renderAttachedGridCell(column, payload.attached)
          }
          if (!payload.node) return null
          if ('render' in column) return renderGridCellContent(column.render(payload.node.data))
          const value = payload.numbers[index]
          if (value == null) return <CellEmpty />
          return renderGridCellContent(column.format ? column.format(value) : value)
        },
      }
    })
    return [firstCol, ...dataCols]
  }, [tree.firstColumnLabel, tree.stickyFirstColumn, treeCellRenderer, columns, floatingFilter, pinnedColumns])

  const rowClassRules = React.useMemo(
    () => buildTreeRowClassRules<T>(activeId),
    [activeId],
  )

  const syncGridSelection = React.useCallback((
    api: GridApi<FlatGridTreeRow<GridTreePayload<T>>>,
    ids: readonly string[],
  ) => {
    if (!selectable || api.isDestroyed?.()) return
    const selectedSet = new Set(ids)
    syncingSelectionRef.current = true
    try {
      api.forEachNode(node => {
        if (!node.data) return
        if (node.data.data.kind !== 'node' && node.data.data.kind !== 'rollup') return
        const shouldSelect = selectedSet.has(node.data.id)
        if (node.isSelected() !== shouldSelect) {
          node.setSelected(shouldSelect, false, 'api')
        }
      })
    } finally {
      syncingSelectionRef.current = false
    }
  }, [selectable])

  React.useEffect(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    api.redrawRows()
  }, [activeId])

  React.useEffect(() => {
    const api = gridApiRef.current
    if (!api) return
    syncGridSelection(api, selectedIds)
  }, [selectedIds, flatRows, syncGridSelection])

  const bindController = React.useCallback((api: GridApi<FlatGridTreeRow<GridTreePayload<T>>> | null) => {
    if (!controllerRef) return
    if (!api) {
      controllerRef.current = null
      return
    }
    controllerRef.current = {
      exportCsv(fileName?: string) {
        if (api.isDestroyed?.()) return
        api.exportDataAsCsv?.({ fileName: fileName ?? csvExportFileName ?? `${label}.csv` })
      },
      setColumnVisible(colId: string, visible: boolean) {
        if (api.isDestroyed?.()) return
        api.setColumnsVisible?.([colId], visible)
      },
      setColumnPinned(colId: string, pinned: 'left' | 'right' | null) {
        if (api.isDestroyed?.()) return
        api.setColumnsPinned?.([colId], pinned)
      },
      resetColumns() {
        if (api.isDestroyed?.()) return
        api.resetColumnState?.()
      },
      clearFilter(colId: string) {
        if (api.isDestroyed?.()) return
        const current = { ...(api.getFilterModel?.() ?? {}) }
        delete current[colId]
        api.setFilterModel?.(Object.keys(current).length ? current : null)
        api.onFilterChanged?.()
      },
      resetAllFilters() {
        if (api.isDestroyed?.()) return
        api.setFilterModel?.(null)
        api.onFilterChanged?.()
      },
    }
  }, [controllerRef, csvExportFileName, label])

  React.useEffect(() => {
    if (gridApiRef.current) bindController(gridApiRef.current)
    return () => {
      if (controllerRef) controllerRef.current = null
    }
  }, [bindController, controllerRef])

  const handleGridReady = React.useCallback((event: GridReadyEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    gridApiRef.current = event.api
    bindController(event.api)
    syncGridSelection(event.api, selectedIdsRef.current)
  }, [bindController, syncGridSelection])

  const handleFilterChanged = React.useCallback((
    event: FilterChangedEvent<FlatGridTreeRow<GridTreePayload<T>>>,
  ) => {
    const model = (event.api.getFilterModel?.() ?? {}) as Record<string, unknown>
    const pills = describeGridFilterModel(model, treeFilterColumnsRef.current)
    let count = 0
    if (typeof event.api.forEachNodeAfterFilterAndSort === 'function') {
      event.api.forEachNodeAfterFilterAndSort(node => {
        if (node.data && node.data.data.kind !== 'summary') count += 1
      })
    } else {
      count = flatRows.length
    }
    onGridFilterChangeRef.current?.(pills, count)
  }, [flatRows.length])

  const handleSelectionChanged = React.useCallback((
    event: SelectionChangedEvent<FlatGridTreeRow<GridTreePayload<T>>>,
  ) => {
    if (!selectable || syncingSelectionRef.current || !onSelectedIdsChange) return
    const nextIds = event.api
      .getSelectedRows()
      .filter(row => row.data.kind === 'node' || row.data.kind === 'rollup')
      .map(row => row.id)
    const prevIds = selectedIdsRef.current
    if (nextIds.length === prevIds.length && nextIds.every((id, index) => id === prevIds[index])) return
    onSelectedIdsChange(nextIds)
  }, [selectable, onSelectedIdsChange])

  const handleRowClicked = React.useCallback((event: RowClickedEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    if (!canOpen || !event.data) return
    if (event.data.data.kind === 'summary' || event.data.data.kind === 'attached') return
    if (!event.data.data.node) return
    if (isInteractiveTarget(event.event?.target ?? null)) return
    onSelect(event.data.data.node)
  }, [canOpen, onSelect])

  const handleCellKeyDown = React.useCallback((event: CellKeyDownEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    const keyboardEvent = event.event as KeyboardEvent | null | undefined
    if (!keyboardEvent) return
    const key = keyboardEvent.key
    if (key !== 'ArrowRight' && key !== 'ArrowLeft') return
    if (keyboardEvent.target instanceof Element && keyboardEvent.target.closest('input, textarea, select, [contenteditable]')) {
      return
    }
    const rowIndex = event.rowIndex ?? (event.data ? flatRows.findIndex(r => r.id === event.data?.id) : -1)
    if (rowIndex < 0) return
    const action = resolveGridTreeArrowNavigation(flatRows, rowIndex, key)
    if (action.action === 'none') return
    keyboardEvent.preventDefault?.()
    if (action.action === 'expand' || action.action === 'collapse') {
      const targetRow = flatRows[rowIndex]
      if (targetRow) handleRowToggle(action.id, targetRow)
      return
    }
    if (action.action === 'focus') {
      event.api?.setFocusedCell?.(action.index, '__tree__')
      event.api?.ensureIndexVisible?.(action.index)
    }
  }, [flatRows, handleRowToggle])

  const rowSelection = React.useMemo(() => selectable
    ? {
        mode: 'multiRow' as const,
        checkboxes: true,
        headerCheckbox: true,
        enableClickSelection: false,
        isRowSelectable: (node: { data?: FlatGridTreeRow<GridTreePayload<T>> }) =>
          node.data?.data.kind === 'node' || node.data?.data.kind === 'rollup',
      }
    : undefined, [selectable])

  const hasExpandable = isTreeMode && allExpandableIds.length > 0
  const isAllExpanded = hasExpandable && allExpandableIds.every(id => activeExpandedIds.has(id))
  const isCollapsedToLevel1 = hasExpandable && activeExpandedIds.size === 0
  const showToolbar = Boolean(hasExpandable || modeList?.length || (isTreeMode && tree.showEmptyFilter))

  const emptyTitle = mode === 'flat' || mode === 'rollup' || mode === 'single'
    ? '暂无明细'
    : hideEmpty && nodes.length
      ? '已隐藏全部空分组'
      : '暂无数据'

  return (
    <div
      className={density === 'compact' ? 'sw-cv-grid sw-cv-grid-tree sw-cv-grid-compact' : 'sw-cv-grid sw-cv-grid-tree'}
      data-slot="collection-grid-tree"
      data-density={density}
      data-view-mode={mode}
      data-sticky-first-column={tree.stickyFirstColumn ? 'true' : undefined}
    >
      {showToolbar && (
        <div className="sw-rc-tree-tools sw-cv-grid-tree-tools" data-slot="grid-tree-toolbar">
          {modeList && modeList.length > 0 && (
            <div role="group" aria-label="展示方式" className="sw-rc-tree-modes" data-slot="tree-view-modes">
              {modeList.map(m => (
                <Button
                  key={m}
                  size="sm"
                  variant="ghost"
                  aria-pressed={mode === m}
                  onClick={() => handleViewModeChange(m)}
                >
                  {TREE_MODE_LABELS[m]}
                </Button>
              ))}
            </div>
          )}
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
          {isTreeMode && tree.showEmptyFilter && (
            <label htmlFor={emptyFilterId}>
              <Switch id={emptyFilterId} checked={hideEmpty} onCheckedChange={setHideEmpty} />
              隐藏空分组
            </label>
          )}
        </div>
      )}
      {focusTrail && (
        <nav className="sw-rc-tree-breadcrumb" data-slot="tree-focus-breadcrumb" aria-label="聚焦路径">
          <button type="button" className="sw-rc-tree-breadcrumb-item" onClick={() => handleFocusChange(null)}>根</button>
          {focusTrail.map((branch, index) => {
            const isCurrent = index === focusTrail.length - 1
            const title = branch.data.node?.title ?? branch.id
            return (
              <React.Fragment key={branch.id}>
                <span className="sw-rc-tree-breadcrumb-sep" aria-hidden="true">&gt;</span>
                {isCurrent ? (
                  <span className="sw-rc-tree-breadcrumb-current" aria-current="page">{title}</span>
                ) : (
                  <button
                    type="button"
                    className="sw-rc-tree-breadcrumb-item"
                    onClick={() => handleFocusChange(branch.id)}
                  >
                    {title}
                  </button>
                )}
              </React.Fragment>
            )
          })}
          <button type="button" className="sw-rc-tree-breadcrumb-reset" onClick={() => handleFocusChange(null)}>
            返回全树
          </button>
        </nav>
      )}
      {flatRows.length === 0 ? (
        <EmptyState title={emptyTitle} />
      ) : (
        <WorkbenchDataGrid<FlatGridTreeRow<GridTreePayload<T>>>
          label={tree['aria-label'] ?? label}
          height={height ?? 'auto'}
          domLayout={height != null ? 'normal' : 'autoHeight'}
          rowData={flatRows}
          pinnedBottomRowData={pinnedBottomRowData}
          columnDefs={columnDefs}
          defaultColDef={defaultColDef}
          quickFilterText={quickFilterText || undefined}
          includeHiddenColumnsInQuickFilter
          rowHeight={density === 'compact' ? 32 : 38}
          headerHeight={density === 'compact' ? 32 : 36}
          getRowId={getFlatGridTreeRowId}
          rowClassRules={rowClassRules}
          rowSelection={rowSelection}
          animateRows={false}
          onGridReady={handleGridReady}
          onFilterChanged={handleFilterChanged}
          onSelectionChanged={selectable ? handleSelectionChanged : undefined}
          onRowClicked={handleRowClicked}
          onCellKeyDown={handleCellKeyDown}
        />
      )}
    </div>
  )
}
