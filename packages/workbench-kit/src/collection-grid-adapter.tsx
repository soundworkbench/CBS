import * as React from 'react'
import { RotateCcw, X } from 'lucide-react'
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
  ValueParserParams,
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
  CollectionCellValueChangeEvent,
  CollectionColumnFilterType,
  CollectionColumnOption,
  CollectionExportConfig,
  CollectionSort,
  CollectionSummaryRowConfig,
  CollectionValue,
} from './collection-view'

const INTERACTIVE_SELECTOR =
  'button, a, input, select, textarea, label, [role="button"], [role^="menu"], [contenteditable], .ag-selection-checkbox, .ag-checkbox'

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

interface ListSummaryRow {
  readonly __swSummary: true
  readonly __label: string
  readonly __values: Readonly<Record<string, React.ReactNode>>
}

function isListSummaryRow(data: unknown): data is ListSummaryRow {
  return Boolean(data && typeof data === 'object' && '__swSummary' in data && (data as ListSummaryRow).__swSummary === true)
}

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

function formatSingleFilterCondition(cond: Record<string, unknown>): string {
  const type = String(cond.type ?? '')
  const op = FILTER_OP_LABELS[type] ?? type
  if (type === 'blank' || type === 'notBlank') return op
  const rawFrom = cond.dateFrom ?? cond.filter
  const rawTo = cond.dateTo ?? cond.filterTo
  const from = typeof rawFrom === 'string' && cond.filterType === 'date' ? rawFrom.slice(0, 10) : rawFrom
  const to = typeof rawTo === 'string' && cond.filterType === 'date' ? rawTo.slice(0, 10) : rawTo
  if (type === 'inRange' && from != null && to != null) return `${op} ${from} 至 ${to}`
  return from != null && from !== '' ? `${op} ${from}` : op
}

function describeAgGridFilterModel(model: Record<string, unknown>): string {
  if (Array.isArray(model.conditions) && model.conditions.length > 0) {
    const joiner = model.operator === 'OR' ? ' 或 ' : ' 且 '
    return model.conditions
      .map(cond => formatSingleFilterCondition(cond as Record<string, unknown>))
      .join(joiner)
  }
  if (model.condition1 && model.condition2) {
    const joiner = model.operator === 'OR' ? ' 或 ' : ' 且 '
    return `${formatSingleFilterCondition(model.condition1 as Record<string, unknown>)}${joiner}${formatSingleFilterCondition(model.condition2 as Record<string, unknown>)}`
  }
  return formatSingleFilterCondition(model)
}

function compareIsoDateFilter(filterLocalDateAtMidnight: Date, cellValue: unknown): number {
  if (cellValue == null || cellValue === '') return -1
  const text = cellValue instanceof Date ? cellValue.toISOString().slice(0, 10) : String(cellValue).slice(0, 10)
  const parts = text.split('-').map(Number)
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return -1
  const cellDate = new Date(parts[0]!, parts[1]! - 1, parts[2]!)
  if (cellDate < filterLocalDateAtMidnight) return -1
  if (cellDate > filterLocalDateAtMidnight) return 1
  return 0
}

function resolveAgGridFilter(filter?: boolean | CollectionColumnFilterType): string | undefined {
  if (!filter) return undefined
  if (filter === 'number') return 'agNumberColumnFilter'
  if (filter === 'date') return 'agDateColumnFilter'
  return 'agTextColumnFilter'
}

function parseNumberCellValue<T>(params: ValueParserParams<T>): unknown {
  const raw = params.newValue
  if (raw === '' || raw == null) return params.oldValue
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : params.oldValue
}

function parseTextCellValue<T>(params: ValueParserParams<T>): unknown {
  return typeof params.newValue === 'string' ? params.newValue.trim() : params.newValue
}

export function buildListRowClassRules<T>(
  activeId: string | null,
  getItemId: (item: T) => string,
): RowClassRules<T> {
  return {
    'sw-grid-row-active': params =>
      Boolean(activeId && params.data != null && !isListSummaryRow(params.data) && getItemId(params.data) === activeId),
    'sw-grid-row-summary': params => isListSummaryRow(params.data),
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
  quickFilterMatch?: (node: HierarchyTreeNode<T>) => boolean,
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
      if (quickFilterMatch && !quickFilterMatch(hNode)) continue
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
  quickFilterMatch?: (node: HierarchyTreeNode<T>) => boolean,
): FlatGridTreeRow<GridTreePayload<T>>[] {
  const rawDirectChildren = focusedNode
    ? (focusedNode.children ?? [])
    : allNodes.length === 1 && allNodes[0]!.data.node?.children !== undefined
      ? (allNodes[0]!.children ?? [])
      : allNodes
  const directChildren = quickFilterMatch
    ? rawDirectChildren.filter(gridNode => Boolean(gridNode.data.node && quickFilterMatch(gridNode.data.node)))
    : rawDirectChildren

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
  quickFilterMatch?: (node: HierarchyTreeNode<T>) => boolean,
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
      const matchesFilter = !quickFilterMatch || quickFilterMatch(hNode)
      const key = matchesFilter
        ? (rollupBy ? rollupBy(hNode) : (hNode.children === undefined ? hNode.title : null))
        : null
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
  onFloatingFilterChange?: (enabled: boolean) => void
  exportable?: boolean | CollectionExportConfig
  exportRef?: React.MutableRefObject<(() => void) | null>
  onCellValueChanged?: (event: CollectionCellValueChangeEvent<T>) => void
  summaryRow?: boolean | CollectionSummaryRowConfig
  quickFilterText?: string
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
  floatingFilter: propFloatingFilter,
  exportable,
  exportRef,
  onCellValueChanged,
  summaryRow,
  quickFilterText,
}: CollectionGridListProps<T>) {
  const gridApiRef = React.useRef<GridApi<T> | null>(null)
  const syncingSelectionRef = React.useRef(false)
  const sortRef = React.useRef(sort)
  sortRef.current = sort
  const selectedIdsRef = React.useRef(selectedIds)
  selectedIdsRef.current = selectedIds

  const effectiveFloatingFilter = propFloatingFilter ?? false

  const [filterModel, setFilterModel] = React.useState<Record<string, Record<string, unknown>>>({})
  const [filteredItems, setFilteredItems] = React.useState<readonly T[] | null>(null)

  React.useEffect(() => {
    setFilteredItems(null)
  }, [items])

  const hasFilterableColumns = React.useMemo(() => columns.some(col => Boolean(col.filter)), [columns])
  const hasEditableColumns = React.useMemo(() => columns.some(col => Boolean(col.editable)), [columns])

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
    ...(hasFilterableColumns ? { floatingFilter: effectiveFloatingFilter } : {}),
  }), [hasFilterableColumns, effectiveFloatingFilter])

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

    const agFilter = resolveAgGridFilter(column.filter)
    const filterParams = agFilter === 'agDateColumnFilter'
      ? { comparator: compareIsoDateFilter, buttons: ['reset'] }
      : agFilter
        ? { buttons: ['reset'] }
        : undefined

    const isEditable = Boolean(column.editable)
    const editorConfig: Partial<ColDef<T>> = isEditable
      ? {
          editable: params => Boolean(
            params.data != null
            && !isListSummaryRow(params.data)
            && (typeof column.editable === 'function' ? column.editable(params.data) : true),
          ),
          cellEditor: column.editor === 'select'
            ? 'agSelectCellEditor'
            : column.editor === 'number'
              ? 'agNumberCellEditor'
              : 'agTextCellEditor',
          ...(column.editor === 'select' ? { cellEditorParams: { values: [...(column.editorOptions ?? [])] } } : {}),
          ...(column.editor === 'number'
            ? { valueParser: parseNumberCellValue }
            : column.editor !== 'select'
              ? { valueParser: parseTextCellValue }
              : {}),
        }
      : {}

    const valueBinding: Partial<ColDef<T>> = column.filterValueGetter
      ? {
          valueGetter: params => (params.data != null && !isListSummaryRow(params.data)
            ? column.filterValueGetter!(params.data)
            : undefined),
        }
      : {
          field: column.key as never,
        }

    return {
      colId: column.key,
      headerName: column.label,
      ...valueBinding,
      autoHeight: true,
      sortable: isSortable,
      sort: isSortable && sort?.key === sortKey ? sort.direction : null,
      // Sorting is controlled by CollectionView so manual and client modes stay consistent.
      comparator: isSortable ? () => 0 : undefined,
      ...(agFilter ? { filter: agFilter, filterParams, floatingFilter: effectiveFloatingFilter } : {}),
      ...editorConfig,
      type: column.align === 'right' ? 'rightAligned' : undefined,
      cellClass: alignClass,
      headerClass: headerAlignClass,
      minWidth: column.minWidth ?? (hasFixedWidth ? Math.min(column.width!, defaultMinWidth) : defaultMinWidth),
      ...(hasFixedWidth ? { width: column.width } : { flex: isPrimary ? 1.4 : 1 }),
      ...(column.maxWidth != null ? { maxWidth: column.maxWidth } : {}),
      ...(column.pinned != null ? { pinned: column.pinned } : {}),
      cellRenderer: (params: { data?: T }) => {
        if (params.data == null) return null
        if (isListSummaryRow(params.data)) {
          const val = params.data.__values[column.key]
          if (val === undefined || val === null) return null
          return (
            <span className="sw-cv-grid-summary-label" data-slot="grid-list-summary-cell">
              {val}
            </span>
          )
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
  }), [columns, primaryKey, sortKeys, sort?.key, sort?.direction, canOpen, getItemId, onOpen, effectiveFloatingFilter])

  const pinnedBottomRowData = React.useMemo<ListSummaryRow[] | undefined>(() => {
    const hasColumnSummary = columns.some(col => col.summary != null)
    const enabled = summaryRow === true || (typeof summaryRow === 'object' && summaryRow !== null) || (summaryRow !== false && hasColumnSummary)
    if (!enabled) return undefined
    const activeItems = filteredItems ?? items
    if (activeItems.length === 0) return undefined
    const config = typeof summaryRow === 'object' && summaryRow !== null ? summaryRow : {}
    const labelText = config.label ?? '合计'
    const values: Record<string, React.ReactNode> = {}
    const primaryColKey = primaryKey ?? columns[0]?.key

    for (const column of columns) {
      if (config.values && column.key in config.values) {
        const custom = config.values[column.key]
        values[column.key] = typeof custom === 'number' && column.summaryFormat ? column.summaryFormat(custom) : custom
        continue
      }
      if (column.summary) {
        if (typeof column.summary === 'function') {
          const custom = column.summary(activeItems)
          values[column.key] = typeof custom === 'number' && column.summaryFormat ? column.summaryFormat(custom) : custom
        } else if (column.summary === 'count') {
          values[column.key] = column.summaryFormat ? column.summaryFormat(activeItems.length) : activeItems.length
        } else {
          const nums: number[] = []
          for (const item of activeItems) {
            const raw = column.filterValueGetter
              ? column.filterValueGetter(item)
              : (item as Record<string, unknown>)[column.key]
            const num = typeof raw === 'number' ? raw : Number(raw)
            if (raw != null && raw !== '' && Number.isFinite(num)) nums.push(num)
          }
          if (nums.length > 0) {
            const agg = column.summary === 'avg'
              ? nums.reduce((acc, n) => acc + n, 0) / nums.length
              : nums.reduce((acc, n) => acc + n, 0)
            values[column.key] = column.summaryFormat ? column.summaryFormat(agg) : agg
          }
        }
        continue
      }
      if (column.key === primaryColKey) {
        values[column.key] = `${labelText}（${activeItems.length} 项）`
      }
    }

    return [{ __swSummary: true, __label: labelText, __values: values }]
  }, [summaryRow, columns, filteredItems, items, primaryKey])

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
        if (node.data == null || isListSummaryRow(node.data)) return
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
    const nextIds = event.api.getSelectedRows().filter(row => !isListSummaryRow(row)).map(getItemId)
    const prevIds = selectedIdsRef.current
    if (nextIds.length === prevIds.length && nextIds.every((id, index) => id === prevIds[index])) return
    onSelectedIdsChange(nextIds)
  }, [selectable, getItemId, onSelectedIdsChange])

  const handleRowClicked = React.useCallback((event: RowClickedEvent<T>) => {
    if (!canOpen || event.data == null || isListSummaryRow(event.data)) return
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

  const handleFilterChanged = React.useCallback((event: FilterChangedEvent<T>) => {
    const nextModel = (event.api.getFilterModel?.() ?? {}) as Record<string, Record<string, unknown>>
    setFilterModel({ ...nextModel })
    if (typeof event.api.forEachNodeAfterFilter === 'function') {
      const nextRows: T[] = []
      event.api.forEachNodeAfterFilter(node => {
        if (node.data != null && !isListSummaryRow(node.data)) nextRows.push(node.data)
      })
      setFilteredItems(nextRows)
    }
  }, [])

  const handleCellValueChanged = React.useCallback((event: CellValueChangedEvent<T>) => {
    if (!onCellValueChanged || event.data == null || isListSummaryRow(event.data)) return
    const columnKey = event.colDef.colId ?? event.column?.getColId?.() ?? ''
    if (!columnKey || Object.is(event.oldValue, event.newValue)) return
    onCellValueChanged({
      item: event.data,
      id: getItemId(event.data),
      columnKey,
      oldValue: event.oldValue,
      newValue: event.newValue,
    })
  }, [onCellValueChanged, getItemId])

  const clearColumnFilter = React.useCallback((colId: string) => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    const current = { ...((api.getFilterModel?.() ?? {}) as Record<string, Record<string, unknown>>) }
    delete current[colId]
    api.setFilterModel?.(Object.keys(current).length ? current : null)
    setFilterModel(current)
  }, [])

  const resetAllColumnFilters = React.useCallback(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    api.setFilterModel?.(null)
    setFilterModel({})
    setFilteredItems(null)
  }, [])

  const handleExportCsv = React.useCallback(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    const config = typeof exportable === 'object' && exportable !== null ? exportable : {}
    api.exportDataAsCsv?.({
      fileName: config.fileName ?? `${label}.csv`,
      columnKeys: columns.map(col => col.key),
      ...(selectedIdsRef.current.length > 0 ? { onlySelected: true } : {}),
    })
  }, [exportable, label, columns])

  React.useEffect(() => {
    if (!exportRef) return
    exportRef.current = handleExportCsv
    return () => {
      if (exportRef.current === handleExportCsv) exportRef.current = null
    }
  }, [exportRef, handleExportCsv])

  const activeFilterPills = React.useMemo(() => {
    return Object.entries(filterModel).map(([colId, model]) => {
      const col = columns.find(entry => entry.key === colId)
      return {
        colId,
        label: col?.label ?? colId,
        summary: describeAgGridFilterModel(model),
      }
    })
  }, [filterModel, columns])

  const isCompact = density === 'compact'
  const rowHeight = isCompact ? 32 : 38
  const headerHeight = isCompact ? 32 : 36

  const rowSelection = React.useMemo(() => selectable
    ? {
        mode: 'multiRow' as const,
        checkboxes: true,
        headerCheckbox: true,
        enableClickSelection: false,
        isRowSelectable: (node: { data?: T }) => !isListSummaryRow(node.data),
      }
    : undefined, [selectable])

  const selectionColumnDef = React.useMemo(() => selectable
    ? {
        pinned: 'left' as const,
        lockPinned: true,
      }
    : undefined, [selectable])

  return (
    <div
      className={isCompact ? 'sw-cv-grid sw-cv-grid-compact' : 'sw-cv-grid'}
      data-slot="collection-grid-list"
      data-density={density}
    >
      {activeFilterPills.length > 0 && (
        <div className="sw-cv-grid-bar" data-slot="collection-grid-bar">
          <div className="sw-cv-grid-filter-pills" role="group" aria-label="生效列筛选">
            {activeFilterPills.map(pill => (
              <span
                key={pill.colId}
                className="sw-cv-pill sw-cv-grid-filter-pill"
                data-slot="grid-filter-pill"
                data-filter-col={pill.colId}
              >
                <span>{pill.label}：<strong>{pill.summary}</strong></span>
                <button
                  type="button"
                  aria-label={`清除${pill.label}筛选`}
                  onClick={() => clearColumnFilter(pill.colId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            ))}
            <Button size="sm" variant="ghost" onClick={resetAllColumnFilters}>
              <RotateCcw size={13} aria-hidden />
              清除筛选
            </Button>
          </div>
        </div>
      )}
      <WorkbenchDataGrid<T>
        label={label}
        height={height ?? 'auto'}
        domLayout={height != null ? 'normal' : 'autoHeight'}
        rowData={items as T[]}
        pinnedBottomRowData={pinnedBottomRowData as unknown as T[] | undefined}
        columnDefs={columnDefs}
        defaultColDef={defaultColDef}
        rowHeight={rowHeight}
        headerHeight={headerHeight}
        getRowId={params => (isListSummaryRow(params.data) ? '__sw_summary__' : getItemId(params.data))}
        rowClassRules={rowClassRules}
        rowSelection={rowSelection}
        selectionColumnDef={selectionColumnDef}
        quickFilterText={quickFilterText}
        singleClickEdit={false}
        suppressCellFocus={!hasEditableColumns}
        animateRows={false}
        onGridReady={handleGridReady}
        onSortChanged={handleSortChanged}
        onSelectionChanged={handleSelectionChanged}
        onRowClicked={handleRowClicked}
        onColumnResized={onColumnResized ? handleColumnResized : undefined}
        onFilterChanged={hasFilterableColumns ? handleFilterChanged : undefined}
        onCellValueChanged={onCellValueChanged ? handleCellValueChanged : undefined}
      />
    </div>
  )
}

function countGridTreeMatches<T>(
  list: readonly GridTreeNode<GridTreePayload<T>>[],
  match: (node: HierarchyTreeNode<T>) => boolean,
): number {
  let count = 0
  for (const item of list) {
    if (item.data.node && match(item.data.node)) count += 1
    if (item.children?.length) count += countGridTreeMatches(item.children, match)
  }
  return count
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
  onFloatingFilterChange?: (enabled: boolean) => void
  exportable?: boolean | CollectionExportConfig
  exportRef?: React.MutableRefObject<(() => void) | null>
  quickFilterText?: string
}

function toExpandedSet(ids: readonly string[] | ReadonlySet<string>): Set<string> {
  return ids instanceof Set ? new Set(ids) : new Set(ids)
}

function mergeHeaderClass<Row>(
  existing: ColDef<Row>['headerClass'],
  extra: string,
): ColDef<Row>['headerClass'] {
  if (!existing) return extra
  if (typeof existing === 'string') {
    const tokens = existing.split(/\s+/).filter(Boolean)
    return tokens.includes(extra) ? existing : `${existing} ${extra}`
  }
  if (Array.isArray(existing)) {
    return existing.includes(extra) ? existing : [...existing, extra]
  }
  return params => {
    const resolved = existing(params)
    if (!resolved) return extra
    if (typeof resolved === 'string') {
      const tokens = resolved.split(/\s+/).filter(Boolean)
      return tokens.includes(extra) ? resolved : `${resolved} ${extra}`
    }
    return resolved.includes(extra) ? resolved : [...resolved, extra]
  }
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
  floatingFilter: propFloatingFilter,
  exportable,
  exportRef,
  quickFilterText,
}: CollectionGridTreeProps<T>) {
  const gridApiRef = React.useRef<GridApi<FlatGridTreeRow<GridTreePayload<T>>> | null>(null)
  const syncingSelectionRef = React.useRef(false)
  const selectedIdsRef = React.useRef(selectedIds)
  selectedIdsRef.current = selectedIds

  const effectiveFloatingFilter = propFloatingFilter ?? false

  const [hideEmpty, setHideEmpty] = React.useState(false)
  const [ownViewMode, setOwnViewMode] = React.useState<HierarchyTreeViewMode>(tree.defaultViewMode ?? 'tree')
  const [ownPresetId, setOwnPresetId] = React.useState<string | null>(() => tree.columnPresets?.[0]?.id ?? null)
  const [ownQuickFilterId, setOwnQuickFilterId] = React.useState<string | null>(null)
  const [ownFocusId, setOwnFocusId] = React.useState<string | null>(null)
  const [expandedRollups, setExpandedRollups] = React.useState<ReadonlySet<string>>(() => new Set())
  const [filterModel, setFilterModel] = React.useState<Record<string, Record<string, unknown>>>({})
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

  const currentPresetId = tree.activePresetId !== undefined ? tree.activePresetId : ownPresetId
  const activePreset = React.useMemo(
    () => (tree.columnPresets?.length && currentPresetId != null
      ? tree.columnPresets.find(preset => preset.id === currentPresetId)
      : undefined),
    [tree.columnPresets, currentPresetId],
  )
  const displayedColumns = React.useMemo(() => {
    if (!activePreset) return columns
    const byKey = new Map(columns.map(col => [col.key, col]))
    const ordered: HierarchyTreeColumn<T>[] = []
    for (const key of activePreset.columnKeys) {
      const col = byKey.get(key)
      if (col) ordered.push(col)
    }
    return ordered
  }, [columns, activePreset])

  const rawGridNodes = React.useMemo(
    () => toGridTreeNodes(nodes, displayedColumns, hideEmpty),
    [nodes, displayedColumns, hideEmpty],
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

  const currentQuickFilterId = tree.activeQuickFilterId !== undefined ? tree.activeQuickFilterId : ownQuickFilterId
  const activeQuickFilter = React.useMemo(
    () => (tree.quickFilters?.length && currentQuickFilterId != null
      ? tree.quickFilters.find(filter => filter.id === currentQuickFilterId) ?? null
      : null),
    [tree.quickFilters, currentQuickFilterId],
  )

  const quickFilterCounts = React.useMemo(() => {
    if (!tree.quickFilters?.length) return []
    return tree.quickFilters.map(filter =>
      filter.count !== undefined ? filter.count : countGridTreeMatches(scopedGridNodes, filter.match),
    )
  }, [tree.quickFilters, scopedGridNodes])

  const revealKey = revealIds !== undefined ? JSON.stringify(revealIds) : undefined
  const quickFilterKey = activeQuickFilter?.id

  const effectiveGridNodes = React.useMemo(() => {
    let base = scopedGridNodes
    if (revealKey !== undefined) {
      const hitSet = new Set<string>(JSON.parse(revealKey) as string[])
      base = filterGridTree(base, node => hitSet.has(node.id))
    }
    if (activeQuickFilter && isTreeMode) {
      base = filterGridTree(base, node => Boolean(node.data.node && activeQuickFilter.match(node.data.node)))
    }
    return base
  }, [scopedGridNodes, revealKey, activeQuickFilter, isTreeMode])

  const allExpandableIds = React.useMemo(
    () => collectGridTreeExpandableIds(effectiveGridNodes),
    [effectiveGridNodes],
  )
  const hasExpandable = isTreeMode && allExpandableIds.length > 0

  const [ownExpandedIds, setOwnExpandedIds] = React.useState<Set<string>>(() =>
    collectDefaultExpandedIds(rawGridNodes, defaultExpandedLevel),
  )
  const [searchOverride, setSearchOverride] = React.useState<{ key: string; ids: Set<string> } | null>(null)
  const [qfExpandOverride, setQfExpandOverride] = React.useState<{ key: string; ids: Set<string> } | null>(null)

  const activeExpandedIds = React.useMemo(() => {
    if (controlledExpanded !== undefined) {
      return toExpandedSet(controlledExpanded)
    }
    if (revealKey !== undefined) {
      if (searchOverride?.key === revealKey) return searchOverride.ids
      return new Set(allExpandableIds)
    }
    if (quickFilterKey !== undefined) {
      if (qfExpandOverride?.key === quickFilterKey) return qfExpandOverride.ids
      return new Set(allExpandableIds)
    }
    return ownExpandedIds
  }, [controlledExpanded, revealKey, searchOverride, quickFilterKey, qfExpandOverride, allExpandableIds, ownExpandedIds])

  const setActiveExpandedIds = React.useCallback((next: Set<string>) => {
    if (controlledExpanded === undefined) {
      if (revealKey !== undefined) {
        setSearchOverride({ key: revealKey, ids: next })
      } else if (quickFilterKey !== undefined) {
        setQfExpandOverride({ key: quickFilterKey, ids: next })
      } else {
        setOwnExpandedIds(next)
      }
    }
    onExpandedChange?.(Array.from(next))
  }, [controlledExpanded, revealKey, quickFilterKey, onExpandedChange])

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

  const handlePresetChange = React.useCallback((presetId: string) => {
    if (tree.activePresetId === undefined) setOwnPresetId(presetId)
    tree.onPresetChange?.(presetId)
  }, [tree.activePresetId, tree.onPresetChange])

  const handleQuickFilterToggle = React.useCallback((filterId: string) => {
    const nextId = currentQuickFilterId === filterId ? null : filterId
    if (tree.activeQuickFilterId === undefined) setOwnQuickFilterId(nextId)
    tree.onQuickFilterChange?.(nextId)
  }, [currentQuickFilterId, tree.activeQuickFilterId, tree.onQuickFilterChange])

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
      return buildFlatLeafRows(effectiveGridNodes, autoOutlines, activeQuickFilter?.match)
    }
    if (mode === 'single') {
      return buildSingleLevelGridRows(rawGridNodes, focusedNode, autoOutlines, activeQuickFilter?.match)
    }
    if (mode === 'rollup') {
      return buildRollupGridRows(
        effectiveGridNodes,
        displayedColumns,
        tree.rollupBy,
        tree.rollupSumKeys,
        expandedRollups,
        autoOutlines,
        activeQuickFilter?.match,
      )
    }
    return buildTreeFlatRows(effectiveGridNodes, activeExpandedIds, autoOutlines, expandedAttachedSet)
  }, [
    mode,
    effectiveGridNodes,
    rawGridNodes,
    focusedNode,
    displayedColumns,
    tree.rollupBy,
    tree.rollupSumKeys,
    expandedRollups,
    activeQuickFilter,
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
    const numbers = displayedColumns.map((column, index) => {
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
  }, [propPinnedBottomRowData, tree.summaryRow, flatRows, displayedColumns, mode, effectiveGridNodes])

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
      reserveToggleSlot: isTreeMode ? hasExpandable : mode === 'rollup',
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
    [handleRowToggle, handleToggleRollup, handleFocusChange, showCounts, showOutline, tree.focusable, isTreeMode, hasExpandable, mode, focusedNode?.id],
  )

  const defaultColDef = React.useMemo<ColDef<FlatGridTreeRow<GridTreePayload<T>>>>(() => ({
    autoHeight: true,
    resizable: true,
    sortable: false,
    suppressMovable: true,
    flex: 1,
    minWidth: 110,
    floatingFilter: effectiveFloatingFilter,
  }), [effectiveFloatingFilter])

  const columnDefs = React.useMemo<ColDef<FlatGridTreeRow<GridTreePayload<T>>>[]>(() => {
    const firstCol: ColDef<FlatGridTreeRow<GridTreePayload<T>>> = {
      colId: '__tree__',
      headerName: tree.firstColumnLabel ?? '名称',
      autoHeight: true,
      flex: 1.8,
      minWidth: 240,
      ...(tree.stickyFirstColumn ? { pinned: 'left' as const } : {}),
      valueGetter: params => {
        const payload = params.data?.data
        if (!payload) return ''
        if (payload.kind === 'summary') return payload.summaryLabel ?? '合计'
        if (payload.kind === 'attached') return payload.attached?.title ?? ''
        return payload.node?.title ?? ''
      },
      filter: 'agTextColumnFilter',
      filterParams: { buttons: ['reset'] },
      floatingFilter: effectiveFloatingFilter,
      cellRenderer: treeCellRenderer,
    }
    if (isTreeMode && hasExpandable) {
      firstCol.headerClass = mergeHeaderClass(firstCol.headerClass, 'sw-cv-grid-tree-header')
    }
    const dataCols: ColDef<FlatGridTreeRow<GridTreePayload<T>>>[] = displayedColumns.map((column, index) => {
      const isNumeric = 'value' in column
      const align = isNumeric ? 'right' : column.align
      return {
        colId: column.key,
        headerName: column.label,
        autoHeight: true,
        valueGetter: params => {
          const payload = params.data?.data
          if (!payload) return undefined
          if (isNumeric) {
            if (payload.kind === 'attached' && payload.attached) {
              const val = column.value(payload.attached.data)
              return val != null && Number.isFinite(val) ? val : undefined
            }
            return payload.numbers[index]
          }
          const data = payload.kind === 'attached' ? payload.attached?.data : payload.node?.data
          if (data == null) return undefined
          const raw = (data as Record<string, unknown>)[column.key]
          if (raw != null && raw !== '' && typeof raw !== 'object') return String(raw)
          const rendered = column.render(data)
          return typeof rendered === 'string' || typeof rendered === 'number' ? String(rendered) : undefined
        },
        filter: isNumeric ? 'agNumberColumnFilter' : 'agTextColumnFilter',
        filterParams: { buttons: ['reset'] },
        floatingFilter: effectiveFloatingFilter,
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
  }, [tree.firstColumnLabel, tree.stickyFirstColumn, treeCellRenderer, displayedColumns, isTreeMode, hasExpandable, effectiveFloatingFilter])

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

  const handleGridReady = React.useCallback((event: GridReadyEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    gridApiRef.current = event.api
    syncGridSelection(event.api, selectedIdsRef.current)
  }, [syncGridSelection])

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

  const selectionColumnDef = React.useMemo(() => selectable
    ? {
        pinned: 'left' as const,
        lockPinned: true,
      }
    : undefined, [selectable])

  const handleFilterChanged = React.useCallback((event: FilterChangedEvent<FlatGridTreeRow<GridTreePayload<T>>>) => {
    const nextModel = (event.api.getFilterModel?.() ?? {}) as Record<string, Record<string, unknown>>
    setFilterModel({ ...nextModel })
  }, [])

  const clearColumnFilter = React.useCallback((colId: string) => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    const current = { ...((api.getFilterModel?.() ?? {}) as Record<string, Record<string, unknown>>) }
    delete current[colId]
    api.setFilterModel?.(Object.keys(current).length ? current : null)
    setFilterModel(current)
  }, [])

  const resetAllColumnFilters = React.useCallback(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    api.setFilterModel?.(null)
    setFilterModel({})
  }, [])

  const handleExportCsv = React.useCallback(() => {
    const api = gridApiRef.current
    if (!api || api.isDestroyed?.()) return
    const config = typeof exportable === 'object' && exportable !== null ? exportable : {}
    api.exportDataAsCsv?.({
      fileName: config.fileName ?? `${label}.csv`,
      columnKeys: ['__tree__', ...displayedColumns.map(col => col.key)],
      ...(selectedIdsRef.current.length > 0 ? { onlySelected: true } : {}),
    })
  }, [exportable, label, displayedColumns])

  React.useEffect(() => {
    if (!exportRef) return
    exportRef.current = handleExportCsv
    return () => {
      if (exportRef.current === handleExportCsv) exportRef.current = null
    }
  }, [exportRef, handleExportCsv])

  const activeFilterPills = React.useMemo(() => {
    return Object.entries(filterModel).map(([colId, model]) => {
      const colLabel = colId === '__tree__'
        ? (tree.firstColumnLabel ?? '名称')
        : (displayedColumns.find(entry => entry.key === colId)?.label ?? colId)
      return {
        colId,
        label: colLabel,
        summary: describeAgGridFilterModel(model),
      }
    })
  }, [filterModel, displayedColumns, tree.firstColumnLabel])

  const isAllExpanded = hasExpandable && allExpandableIds.every(id => activeExpandedIds.has(id))
  const isCollapsedToLevel1 = hasExpandable && activeExpandedIds.size === 0
  const showToolbar = Boolean(
    hasExpandable
    || modeList?.length
    || (isTreeMode && tree.showEmptyFilter)
    || tree.columnPresets?.length,
  )

  const emptyTitle = activeQuickFilter
    ? '暂无匹配项'
    : mode === 'flat' || mode === 'rollup' || mode === 'single'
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
          {tree.columnPresets && tree.columnPresets.length > 0 && (
            <div role="group" aria-label="列视图预设" className="sw-rc-tree-presets" data-slot="tree-column-presets">
              {tree.columnPresets.map(preset => (
                <Button
                  key={preset.id}
                  size="sm"
                  variant="ghost"
                  aria-pressed={currentPresetId === preset.id}
                  onClick={() => handlePresetChange(preset.id)}
                >
                  {preset.label}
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
      {tree.quickFilters && tree.quickFilters.length > 0 && (
        <div role="group" aria-label="快速筛选" className="sw-rc-tree-quick-filters" data-slot="tree-quick-filters">
          {tree.quickFilters.map((qf, idx) => {
            const isActive = currentQuickFilterId === qf.id
            return (
              <button
                key={qf.id}
                type="button"
                className="sw-rc-tree-qf-chip"
                data-slot="tree-quick-filter"
                data-tone={qf.tone ?? 'neutral'}
                aria-pressed={isActive}
                onClick={() => handleQuickFilterToggle(qf.id)}
              >
                <span className="sw-rc-tree-qf-dot" aria-hidden="true" />
                <span>{qf.label}</span>
                <span className="sw-rc-tree-qf-count">{quickFilterCounts[idx] ?? 0}</span>
              </button>
            )
          })}
        </div>
      )}
      {activeFilterPills.length > 0 && (
        <div className="sw-cv-grid-bar" data-slot="collection-grid-bar">
          <div className="sw-cv-grid-filter-pills" role="group" aria-label="生效列筛选">
            {activeFilterPills.map(pill => (
              <span
                key={pill.colId}
                className="sw-cv-pill sw-cv-grid-filter-pill"
                data-slot="grid-filter-pill"
                data-filter-col={pill.colId}
              >
                <span>{pill.label}：<strong>{pill.summary}</strong></span>
                <button
                  type="button"
                  aria-label={`清除${pill.label}筛选`}
                  onClick={() => clearColumnFilter(pill.colId)}
                >
                  <X size={13} aria-hidden />
                </button>
              </span>
            ))}
            <Button size="sm" variant="ghost" onClick={resetAllColumnFilters}>
              <RotateCcw size={13} aria-hidden />
              清除筛选
            </Button>
          </div>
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
          rowHeight={density === 'compact' ? 32 : 38}
          headerHeight={density === 'compact' ? 32 : 36}
          getRowId={getFlatGridTreeRowId}
          rowClassRules={rowClassRules}
          rowSelection={rowSelection}
          selectionColumnDef={selectionColumnDef}
          quickFilterText={quickFilterText}
          animateRows={false}
          onGridReady={handleGridReady}
          onSelectionChanged={selectable ? handleSelectionChanged : undefined}
          onRowClicked={handleRowClicked}
          onCellKeyDown={handleCellKeyDown}
          onFilterChanged={handleFilterChanged}
        />
      )}
    </div>
  )
}
