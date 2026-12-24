import * as React from 'react'
import { Button, Switch } from './controls'
import { EmptyState } from './feedback'
import { CellEmpty, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, WorkbenchTreeCell } from './table'
import { cn } from './utils'

export type HierarchyTreeBadgeTone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral' | 'quiet'

export type HierarchyTreeViewMode = 'tree' | 'flat' | 'single' | 'rollup'

export interface HierarchyTreeColumnPreset {
  id: string
  label: string
  columnKeys: readonly string[]
}

export type HierarchyTreeQuickFilterTone = 'neutral' | 'info' | 'warning' | 'danger' | 'success'

export interface HierarchyTreeQuickFilter<T> {
  id: string
  label: string
  count?: number
  tone?: HierarchyTreeQuickFilterTone
  match: (node: HierarchyTreeNode<T>) => boolean
}

export interface HierarchyTreeAttachedRow<T> {
  id: string
  badge: React.ReactNode
  badgeTone?: HierarchyTreeBadgeTone
  title: string
  data: T
  renderCells?:
    | Readonly<Record<string, React.ReactNode>>
    | ((column: HierarchyTreeColumn<T>, data: T) => React.ReactNode)
}

export interface HierarchyTreeNode<T> {
  /** Stable and unique across the whole tree. */
  id: string
  title: string
  subtitle?: React.ReactNode
  /** Fixed-width outline number slot, e.g. 0 / 1 / 1.1 / 1.1.2. */
  outline?: string
  /** Compact 16px leading icon. */
  icon?: React.ReactNode
  /** Decorative image or icon, displayed in a 32px square. */
  thumbnail?: React.ReactNode
  data: T
  /** Omit for a record. An empty array denotes an empty group. */
  children?: readonly HierarchyTreeNode<T>[]
  /** Sibling-level attached sub-rows (e.g. substitutes or split details). */
  attachedRows?: readonly HierarchyTreeAttachedRow<T>[]
  /** Controlled expanded state for attached rows. */
  attachedExpanded?: boolean
  diffStatus?: 'added' | 'removed' | 'changed'
}

export type HierarchyTreeColumn<T> = { key: string; label: string } & (
  | { align?: 'left' | 'center' | 'right'; render: (data: T) => React.ReactNode }
  | {
    value: (data: T) => number | null | undefined
    /** Sum leaf values only, ignoring intermediate subtotals. */
    aggregate?: 'sum'
    format?: (value: number) => React.ReactNode
  }
)

export interface HierarchyTreeSummaryRow {
  label?: string
  values?: Readonly<Record<string, React.ReactNode | number | null | undefined>>
}

export interface HierarchyTreeTableProps<T> {
  nodes: readonly HierarchyTreeNode<T>[]
  columns: readonly HierarchyTreeColumn<T>[]
  'aria-label'?: string
  firstColumnLabel?: string
  density?: 'comfortable' | 'compact'
  /** Single-row high-density mode (30px main rows, 28px attached rows, ellipsis titles). */
  singleRow?: boolean
  /** Show continuous 1px vertical tree guide lines. Defaults to true when singleRow or attachedRows are used. */
  showGuides?: boolean
  /** Freeze the first column on horizontal scroll, compatible with stickyHeader. */
  stickyFirstColumn?: boolean
  /** Auto-generate hierarchical outline numbers (e.g. 1 / 1.1 / 1.2.1) when node.outline is omitted. */
  showOutline?: boolean
  /** Optional pinned bottom summary row (auto-totals numeric columns when true). */
  summaryRow?: boolean | HierarchyTreeSummaryRow
  /** Controlled expanded node IDs. */
  expandedIds?: readonly string[] | ReadonlySet<string>
  /** Called when expanded node IDs change. */
  onExpandedIdsChange?: (ids: readonly string[]) => void
  /** Node IDs whose attachedRows are expanded when node.attachedExpanded is omitted. */
  expandedAttachedIds?: readonly string[]
  /** Allow hovering a parent row to focus-drill into its subtree with a breadcrumb bar. */
  focusable?: boolean
  /** Controlled focused root node ID. */
  focusRootId?: string | null
  /** Called when the focused root node changes. */
  onFocusChange?: (id: string | null) => void
  showCounts?: boolean
  /** Flat mode lists just the records, retaining their parent paths. */
  showModeToggle?: boolean
  /** Controlled structure view mode. */
  viewMode?: HierarchyTreeViewMode
  /** Initial uncontrolled structure view mode. */
  defaultViewMode?: HierarchyTreeViewMode
  /** Called when the structure view mode changes. */
  onViewModeChange?: (mode: HierarchyTreeViewMode) => void
  /** Modes shown in the compact segmented view switcher. */
  viewModes?: readonly HierarchyTreeViewMode[]
  /** Rollup grouping key selector for `rollup` mode. Returning null/undefined skips the node. */
  rollupBy?: (node: HierarchyTreeNode<T>) => string | null | undefined
  /** Column keys to sum across rolled-up occurrences. Other numeric columns keep the representative value. */
  rollupSumKeys?: readonly string[]
  /** One-click column visibility & order presets. */
  columnPresets?: readonly HierarchyTreeColumnPreset[]
  /** Controlled active column preset ID. */
  activePresetId?: string | null
  /** Called when a column preset is selected. */
  onPresetChange?: (presetId: string) => void
  /** Compact diagnostic/status quick filter chips above the table. */
  quickFilters?: readonly HierarchyTreeQuickFilter<T>[]
  /** Controlled active quick filter ID. */
  activeQuickFilterId?: string | null
  /** Called when the active quick filter toggles or changes. */
  onQuickFilterChange?: (filterId: string | null) => void
  showEmptyFilter?: boolean
  defaultExpandedLevel?: number
  selectedId?: string | null
  onSelect?: (node: HierarchyTreeNode<T>) => void
  /**
   * Search hits. Their ancestors open for as long as this is set. Branches folded meanwhile
   * stay so until the hits change, and the previous disclosure returns afterwards.
   */
  revealIds?: readonly string[]
  /** Reports the rows on display, in order, whenever they change. */
  onVisibleIdsChange?: (ids: readonly string[]) => void
  stickyHeader?: boolean
}

interface Branch<T> {
  node: HierarchyTreeNode<T>
  children: Branch<T>[]
  numbers: (number | undefined)[]
}

function prepareTree<T>(nodes: readonly HierarchyTreeNode<T>[], columns: readonly HierarchyTreeColumn<T>[], hideEmpty: boolean) {
  let depth = 0
  let hasOutline = false
  let hasIcon = false
  let hasAttached = false
  function visit(items: readonly HierarchyTreeNode<T>[], level: number): Branch<T>[] {
    const branches: Branch<T>[] = []
    for (const node of items) {
      const children = node.children ? visit(node.children, level + 1) : []
      if (hideEmpty && node.children && !children.length) continue
      depth = Math.max(depth, level)
      if (node.outline != null) hasOutline = true
      if (node.icon != null) hasIcon = true
      if (node.attachedRows?.length) hasAttached = true
      const numbers = columns.map((column, index) => {
        if (!('value' in column)) return undefined
        if (column.aggregate === 'sum' && node.children) {
          let sum: number | undefined
          for (const child of children) {
            const value = child.numbers[index]
            if (value != null) sum = (sum ?? 0) + value
          }
          return sum
        }
        const value = column.value(node.data)
        return value != null && Number.isFinite(value) ? value : undefined
      })
      branches.push({ node, children, numbers })
    }
    return branches
  }
  const roots = visit(nodes, 1)
  return { roots, depth, hasOutline, hasIcon, hasAttached }
}

interface VisibleNodeRow<T> extends Branch<T> {
  kind: 'node'
  rowId: string
  expanded?: boolean
  parent?: number
  depth: number
  path: string
  ancestorGuides: readonly boolean[]
  isLast: boolean
  contextAncestor?: boolean
}

interface VisibleAttachedRow<T> {
  kind: 'attached'
  rowId: string
  parentNode: HierarchyTreeNode<T>
  attached: HierarchyTreeAttachedRow<T>
  parent?: number
  depth: number
  ancestorGuides: readonly boolean[]
  isLast: boolean
}

interface RollupOccurrence<T> {
  branch: Branch<T>
  path: string
}

interface VisibleRollupRow<T> {
  kind: 'rollup'
  rowId: string
  rollupKey: string
  node: HierarchyTreeNode<T>
  numbers: (number | undefined)[]
  occurrences: readonly RollupOccurrence<T>[]
  expanded: boolean
}

interface VisibleRollupDetailRow<T> {
  kind: 'rollup-detail'
  rowId: string
  rollupKey: string
  parent: number
  branch: Branch<T>
  path: string
  isLast: boolean
}

type VisibleRow<T> =
  | VisibleNodeRow<T>
  | VisibleAttachedRow<T>
  | VisibleRollupRow<T>
  | VisibleRollupDetailRow<T>

interface Disclosure {
  /** Undefined opens just the ancestors of the search hits. */
  level?: number
  /** Branches set by hand, against the level. */
  exceptions: ReadonlySet<string>
}

/** Every branch with a hit somewhere below it. */
function ancestorsOf<T>(roots: Branch<T>[], ids: ReadonlySet<string>) {
  const result = new Set<string>()
  const visit = (branches: Branch<T>[]): boolean => branches.reduce((found, { node, children }) => {
    const below = visit(children)
    if (below) result.add(node.id)
    return found || below || ids.has(node.id)
  }, false)
  visit(roots)
  return result
}

function findBranchTrail<T>(roots: Branch<T>[], targetId: string): Branch<T>[] | null {
  for (const branch of roots) {
    if (branch.node.id === targetId) return [branch]
    const sub = findBranchTrail(branch.children, targetId)
    if (sub) return [branch, ...sub]
  }
  return null
}

function measureDepth<T>(branches: Branch<T>[], level = 1): number {
  let max = 0
  for (const branch of branches) {
    max = Math.max(max, level, measureDepth(branch.children, level + 1))
  }
  return max
}

function countTreeMatches<T>(branches: Branch<T>[], match: (node: HierarchyTreeNode<T>) => boolean): number {
  let total = 0
  for (const branch of branches) {
    if (match(branch.node)) total += 1
    total += countTreeMatches(branch.children, match)
  }
  return total
}

function hasDescendantMatch<T>(branches: Branch<T>[], match: (node: HierarchyTreeNode<T>) => boolean): boolean {
  for (const branch of branches) {
    if (match(branch.node) || hasDescendantMatch(branch.children, match)) return true
  }
  return false
}

function filterTreeWithAncestors<T>(
  branches: Branch<T>[],
  match: (node: HierarchyTreeNode<T>) => boolean,
) {
  const contextAncestorIds = new Set<string>()
  function visit(items: Branch<T>[]): Branch<T>[] {
    const kept: Branch<T>[] = []
    for (const branch of items) {
      const isHit = match(branch.node)
      const nextChildren = visit(branch.children)
      if (isHit || nextChildren.length > 0) {
        if (!isHit) contextAncestorIds.add(branch.node.id)
        kept.push({ ...branch, children: nextChildren })
      }
    }
    return kept
  }
  return { roots: visit(branches), contextAncestorIds }
}

function visibleRows<T>(
  roots: Branch<T>[],
  flat: boolean,
  { level, exceptions }: Disclosure,
  revealed: ReadonlySet<string>,
  expandedAttachedIds?: ReadonlySet<string>,
  contextAncestorIds?: ReadonlySet<string>,
  flatMatch?: (node: HierarchyTreeNode<T>) => boolean,
) {
  const rows: VisibleRow<T>[] = []
  function visit(
    branches: Branch<T>[],
    depth: number,
    path: string,
    parent?: number,
    ancestorContinuation: readonly boolean[] = [],
  ) {
    branches.forEach((branch, branchIndex) => {
      const { node, children } = branch
      if (flat && node.children) {
        visit(children, 0, path ? path + ' / ' + node.title : node.title)
        return
      }
      if (flat && flatMatch && !flatMatch(node)) return
      const isLastSibling = branchIndex === branches.length - 1
      const rawAttached = !flat ? node.attachedRows : undefined
      const isAttachedExpanded = rawAttached && rawAttached.length > 0
        ? (node.attachedExpanded !== undefined
            ? node.attachedExpanded
            : expandedAttachedIds !== undefined
              ? expandedAttachedIds.has(node.id)
              : true)
        : false
      const visibleAttached = isAttachedExpanded ? rawAttached! : []
      const hasMoreAtDepth = !isLastSibling || visibleAttached.length > 0
      const ancestorGuides = depth > 0 ? [...ancestorContinuation, true] : []
      const open = level === undefined ? revealed.has(node.id) : depth + 1 < level
      const expanded = children.length ? open !== exceptions.has(node.id) : undefined
      const index = rows.length
      rows.push({
        ...branch,
        kind: 'node',
        rowId: node.id,
        expanded,
        parent,
        depth,
        path,
        ancestorGuides,
        isLast: !hasMoreAtDepth,
        contextAncestor: !flat && Boolean(contextAncestorIds?.has(node.id)),
      })
      if (expanded) {
        const nextAncestors = depth > 0 ? [...ancestorContinuation, hasMoreAtDepth] : []
        visit(children, depth + 1, '', index, nextAncestors)
      }
      if (visibleAttached.length > 0) {
        visibleAttached.forEach((attached, attachedIndex) => {
          const isLastAttached = isLastSibling && attachedIndex === visibleAttached.length - 1
          rows.push({
            kind: 'attached',
            rowId: attached.id,
            parentNode: node,
            attached,
            parent: index,
            depth,
            ancestorGuides,
            isLast: isLastAttached,
          })
        })
      }
    })
  }
  visit(roots, 0, '')
  return rows
}

function buildSingleLevelRows<T>(
  roots: Branch<T>[],
  focusedBranch: Branch<T> | null,
  matchFilter?: (node: HierarchyTreeNode<T>) => boolean,
): VisibleNodeRow<T>[] {
  const directChildren = focusedBranch
    ? focusedBranch.children
    : roots.length === 1 && roots[0]!.node.children !== undefined
      ? roots[0]!.children
      : roots

  const filtered = matchFilter
    ? directChildren
        .map(branch => {
          const isHit = matchFilter(branch.node)
          const hasChildHit = !isHit && hasDescendantMatch(branch.children, matchFilter)
          if (!isHit && !hasChildHit) return null
          return { branch, contextAncestor: !isHit }
        })
        .filter((entry): entry is { branch: Branch<T>; contextAncestor: boolean } => entry !== null)
    : directChildren.map(branch => ({ branch, contextAncestor: false }))

  return filtered.map(({ branch, contextAncestor }, index) => ({
    ...branch,
    kind: 'node',
    rowId: branch.node.id,
    expanded: undefined,
    parent: undefined,
    depth: 0,
    path: '',
    ancestorGuides: [],
    isLast: index === filtered.length - 1,
    contextAncestor,
  }))
}

function buildRollupRows<T>(
  roots: Branch<T>[],
  columns: readonly HierarchyTreeColumn<T>[],
  rollupBy: ((node: HierarchyTreeNode<T>) => string | null | undefined) | undefined,
  rollupSumKeys: readonly string[] | undefined,
  expandedRollups: ReadonlySet<string>,
  matchFilter?: (node: HierarchyTreeNode<T>) => boolean,
): VisibleRow<T>[] {
  const groups = new Map<string, RollupOccurrence<T>[]>()
  const sumKeySet = rollupSumKeys ? new Set(rollupSumKeys) : null

  function collect(branches: Branch<T>[], path: string) {
    for (const branch of branches) {
      const { node, children } = branch
      if (!matchFilter || matchFilter(node)) {
        const key = rollupBy ? rollupBy(node) : (!node.children ? node.title : null)
        if (key != null && key !== '') {
          const list = groups.get(key)
          if (list) list.push({ branch, path })
          else groups.set(key, [{ branch, path }])
        }
      }
      if (children.length > 0) {
        const nextPath = path ? `${path} / ${node.title}` : node.title
        collect(children, nextPath)
      }
    }
  }
  collect(roots, '')

  const rows: VisibleRow<T>[] = []
  for (const [key, occurrences] of groups.entries()) {
    const first = occurrences[0]!
    const numbers = columns.map((column, index) => {
      if (!('value' in column)) return undefined
      const shouldSum = sumKeySet ? sumKeySet.has(column.key) : true
      if (!shouldSum) return first.branch.numbers[index]
      let sum: number | undefined
      for (const occ of occurrences) {
        const value = occ.branch.numbers[index]
        if (value != null) sum = (sum ?? 0) + value
      }
      return sum
    })
    const expanded = occurrences.length > 1 && expandedRollups.has(key)
    const parentIndex = rows.length
    rows.push({
      kind: 'rollup',
      rowId: first.branch.node.id,
      rollupKey: key,
      node: first.branch.node,
      numbers,
      occurrences,
      expanded,
    })
    if (expanded) {
      occurrences.forEach((occ, occIndex) => {
        rows.push({
          kind: 'rollup-detail',
          rowId: `rollup:${key}:${occ.branch.node.id}:${occIndex}`,
          rollupKey: key,
          parent: parentIndex,
          branch: occ.branch,
          path: occ.path,
          isLast: occIndex === occurrences.length - 1,
        })
      })
    }
  }
  return rows
}

function renderAttachedCell<T>(column: HierarchyTreeColumn<T>, attached: HierarchyTreeAttachedRow<T>) {
  if (attached.renderCells) {
    const custom = typeof attached.renderCells === 'function'
      ? attached.renderCells(column, attached.data)
      : attached.renderCells[column.key]
    if (custom !== undefined) return custom
  }
  if ('render' in column) return column.render(attached.data)
  const value = column.value(attached.data)
  return value != null && Number.isFinite(value)
    ? (column.format ? column.format(value) : value)
    : <CellEmpty />
}

const levels = ['一', '二', '三', '四', '五', '六']
const differences = { added: '新增', removed: '移除', changed: '变更' }
const modeLabels: Record<HierarchyTreeViewMode, string> = {
  tree: '层级',
  flat: '平铺',
  single: '单层',
  rollup: '汇总',
}

export function HierarchyTreeTable<T>({
  nodes, columns, 'aria-label': label = '层级树表', firstColumnLabel = '名称', density,
  singleRow, showGuides, stickyFirstColumn, expandedAttachedIds,
  focusable, focusRootId, onFocusChange,
  showCounts, showModeToggle, viewMode, defaultViewMode, onViewModeChange, viewModes,
  rollupBy, rollupSumKeys,
  columnPresets, activePresetId, onPresetChange,
  quickFilters, activeQuickFilterId, onQuickFilterChange,
  showEmptyFilter, defaultExpandedLevel = Infinity, selectedId, onSelect,
  revealIds, onVisibleIdsChange, stickyHeader,
}: HierarchyTreeTableProps<T>) {
  const [ownViewMode, setOwnViewMode] = React.useState<HierarchyTreeViewMode>(defaultViewMode ?? 'tree')
  const [ownPresetId, setOwnPresetId] = React.useState<string | null>(() => columnPresets?.[0]?.id ?? null)
  const [ownQuickFilterId, setOwnQuickFilterId] = React.useState<string | null>(null)
  const [expandedRollups, setExpandedRollups] = React.useState<ReadonlySet<string>>(() => new Set())
  const [hideEmpty, setHideEmpty] = React.useState(false)
  const [own, setOwn] = React.useState<Disclosure>({ level: defaultExpandedLevel, exceptions: new Set() })
  // Folding during a search belongs to that search.
  const search = revealIds && JSON.stringify(revealIds)
  const [searched, setSearched] = React.useState<Disclosure & { search?: string }>({ exceptions: new Set() })
  const [qfDisclosure, setQfDisclosure] = React.useState<Disclosure & { filterId?: string | null }>({ exceptions: new Set() })
  const [selection, setSelection] = React.useState<string | null>(null)
  const [active, setActive] = React.useState<string>()
  const [ownFocusId, setOwnFocusId] = React.useState<string | null>(null)
  const table = React.useRef<HTMLTableElement>(null)

  const modeList: readonly HierarchyTreeViewMode[] | undefined = viewModes?.length
    ? viewModes
    : showModeToggle
      ? ['tree', 'flat']
      : undefined
  const mode: HierarchyTreeViewMode = viewMode !== undefined
    ? viewMode
    : (modeList || defaultViewMode) ? ownViewMode : 'tree'
  const isTreeMode = mode === 'tree'
  const filtered = !!showEmptyFilter && hideEmpty

  const currentPresetId = activePresetId !== undefined ? activePresetId : ownPresetId
  const activePreset = React.useMemo(
    () => (columnPresets?.length && currentPresetId != null
      ? columnPresets.find(preset => preset.id === currentPresetId)
      : undefined),
    [columnPresets, currentPresetId],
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

  const { roots, depth, hasOutline, hasIcon, hasAttached } = React.useMemo(
    () => prepareTree(nodes, displayedColumns, filtered),
    [nodes, displayedColumns, filtered],
  )
  const activeFocusId = focusRootId !== undefined ? focusRootId : ownFocusId
  const focusTrail = React.useMemo(
    () => (activeFocusId ? findBranchTrail(roots, activeFocusId) : null),
    [roots, activeFocusId],
  )
  const focusedBranch = focusTrail ? focusTrail[focusTrail.length - 1] : null
  const activeRoots = React.useMemo(() => (focusedBranch ? [focusedBranch] : roots), [focusedBranch, roots])

  const currentQuickFilterId = activeQuickFilterId !== undefined ? activeQuickFilterId : ownQuickFilterId
  const activeQuickFilter = React.useMemo(
    () => (quickFilters?.length && currentQuickFilterId != null
      ? quickFilters.find(filter => filter.id === currentQuickFilterId) ?? null
      : null),
    [quickFilters, currentQuickFilterId],
  )

  const quickFilterCounts = React.useMemo(() => {
    if (!quickFilters?.length) return []
    return quickFilters.map(filter =>
      filter.count !== undefined ? filter.count : countTreeMatches(activeRoots, filter.match),
    )
  }, [quickFilters, activeRoots])

  const { treeRoots, contextAncestorIds } = React.useMemo(() => {
    if (!activeQuickFilter || !isTreeMode) {
      return { treeRoots: activeRoots, contextAncestorIds: undefined as ReadonlySet<string> | undefined }
    }
    const result = filterTreeWithAncestors(activeRoots, activeQuickFilter.match)
    return { treeRoots: result.roots, contextAncestorIds: result.contextAncestorIds }
  }, [activeRoots, activeQuickFilter, isTreeMode])

  const activeDepth = React.useMemo(
    () => (focusedBranch || activeQuickFilter ? measureDepth(treeRoots) : depth),
    [focusedBranch, activeQuickFilter, treeRoots, depth],
  )
  const revealed = React.useMemo(() => {
    const searchAncestors = ancestorsOf(treeRoots, new Set(search ? JSON.parse(search) as string[] : []))
    if (!contextAncestorIds?.size) return searchAncestors
    const merged = new Set(searchAncestors)
    for (const id of contextAncestorIds) merged.add(id)
    return merged
  }, [treeRoots, search, contextAncestorIds])

  const disclosure = React.useMemo<Disclosure>(() => {
    if (search !== undefined) return searched.search === search ? searched : { exceptions: new Set() }
    if (activeQuickFilter) return qfDisclosure.filterId === activeQuickFilter.id ? qfDisclosure : { exceptions: new Set() }
    return own
  }, [own, search, searched, activeQuickFilter, qfDisclosure])

  const setDisclosure = (next: Disclosure) => {
    if (search !== undefined) setSearched({ ...next, search })
    else if (activeQuickFilter) setQfDisclosure({ ...next, filterId: activeQuickFilter.id })
    else setOwn(next)
  }

  const expandedAttachedSet = React.useMemo(
    () => (expandedAttachedIds !== undefined ? new Set(expandedAttachedIds) : undefined),
    [expandedAttachedIds],
  )

  const rows = React.useMemo<VisibleRow<T>[]>(() => {
    if (mode === 'single') {
      return buildSingleLevelRows(roots, focusedBranch ?? null, activeQuickFilter?.match)
    }
    if (mode === 'rollup') {
      return buildRollupRows(
        activeRoots,
        displayedColumns,
        rollupBy,
        rollupSumKeys,
        expandedRollups,
        activeQuickFilter?.match,
      )
    }
    return visibleRows(
      treeRoots,
      mode === 'flat',
      disclosure,
      revealed,
      expandedAttachedSet,
      contextAncestorIds,
      mode === 'flat' ? activeQuickFilter?.match : undefined,
    )
  }, [
    mode, roots, focusedBranch, activeRoots, treeRoots, displayedColumns,
    rollupBy, rollupSumKeys, expandedRollups, activeQuickFilter,
    disclosure, revealed, expandedAttachedSet, contextAncestorIds,
  ])

  const tabStop = rows.some(row => row.rowId === active) ? active : rows[0]?.rowId

  const guidesEnabled = isTreeMode && (showGuides ?? Boolean(singleRow || hasAttached))
  const reserveOutline = hasOutline || hasAttached
  const reserveIcon = hasIcon || hasAttached

  const visibleIds = JSON.stringify(rows.map(row => row.rowId))
  const report = React.useRef(onVisibleIdsChange)
  React.useLayoutEffect(() => { report.current = onVisibleIdsChange })
  React.useLayoutEffect(() => { report.current?.(JSON.parse(visibleIds)) }, [visibleIds])

  function focusRow(index: number) {
    table.current?.tBodies[0]?.rows[index]?.focus()
  }

  function toggle(id: string) {
    const exceptions = new Set(disclosure.exceptions)
    if (!exceptions.delete(id)) exceptions.add(id)
    setDisclosure({ ...disclosure, exceptions })
  }

  function toggleRollup(key: string) {
    setExpandedRollups(prev => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  function handleModeChange(next: HierarchyTreeViewMode) {
    if (viewMode === undefined) setOwnViewMode(next)
    onViewModeChange?.(next)
  }

  function handlePresetChange(presetId: string) {
    if (activePresetId === undefined) setOwnPresetId(presetId)
    onPresetChange?.(presetId)
  }

  function handleQuickFilterToggle(filterId: string) {
    const nextId = currentQuickFilterId === filterId ? null : filterId
    if (activeQuickFilterId === undefined) setOwnQuickFilterId(nextId)
    onQuickFilterChange?.(nextId)
  }

  function select(node: HierarchyTreeNode<T>) {
    if (selectedId === undefined) setSelection(node.id)
    onSelect?.(node)
  }

  function setFocus(nextId: string | null) {
    if (focusRootId === undefined) setOwnFocusId(nextId)
    if (nextId != null) {
      const collapsedByLevel = disclosure.level !== undefined && disclosure.level <= 1
      const inExceptions = disclosure.exceptions.has(nextId)
      if (collapsedByLevel && !inExceptions) {
        const exceptions = new Set(disclosure.exceptions)
        exceptions.add(nextId)
        setDisclosure({ ...disclosure, exceptions })
      } else if (!collapsedByLevel && inExceptions) {
        const exceptions = new Set(disclosure.exceptions)
        exceptions.delete(nextId)
        setDisclosure({ ...disclosure, exceptions })
      }
    }
    onFocusChange?.(nextId)
  }

  function navigate(event: React.KeyboardEvent<HTMLTableRowElement>, row: VisibleRow<T>, index: number) {
    if (event.target !== event.currentTarget || event.defaultPrevented) return
    switch (event.key) {
      case 'Home': focusRow(0); break
      case 'End': focusRow(rows.length - 1); break
      case 'ArrowDown': focusRow(index + 1); break
      case 'ArrowUp': focusRow(index - 1); break
      case 'ArrowRight':
        if (row.kind === 'node') {
          if (row.expanded) focusRow(index + 1)
          else if (row.expanded === false) toggle(row.node.id)
        } else if (row.kind === 'rollup' && row.occurrences.length > 1) {
          if (row.expanded) focusRow(index + 1)
          else toggleRollup(row.rollupKey)
        }
        break
      case 'ArrowLeft':
        if (row.kind === 'node' && row.expanded) toggle(row.node.id)
        else if (row.kind === 'rollup' && row.expanded) toggleRollup(row.rollupKey)
        else if (row.kind !== 'rollup' && row.parent != null) focusRow(row.parent)
        break
      case 'Enter':
      case ' ':
        if (row.kind === 'node' || row.kind === 'rollup') select(row.node)
        else if (row.kind === 'rollup-detail') select(row.branch.node)
        break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const showLevels = isTreeMode && activeDepth > 1
  const showToolbar = Boolean(showLevels || modeList?.length || showEmptyFilter || columnPresets?.length)
  const filterId = React.useId()
  const stickyColClass = stickyFirstColumn ? 'sw-tree-sticky-col' : undefined

  const emptyTitle = activeQuickFilter
    ? '暂无匹配项'
    : mode === 'flat' || mode === 'rollup' || mode === 'single'
      ? '暂无明细'
      : filtered && nodes.length
        ? '已隐藏全部空分组'
        : '暂无数据'

  return <div className="sw-rc-tree" data-slot="hierarchy-tree-table" data-density={density}
    data-view-mode={mode}
    data-single-row={singleRow ? 'true' : undefined}
    data-sticky-first-column={stickyFirstColumn ? 'true' : undefined}>
    {showToolbar && <div className="sw-rc-tree-tools">
      {modeList && modeList.length > 0 && <div role="group" aria-label="展示方式" className="sw-rc-tree-modes" data-slot="tree-view-modes">
        {modeList.map(m => (
          <Button key={m} size="sm" variant="ghost" aria-pressed={mode === m} onClick={() => handleModeChange(m)}>
            {modeLabels[m]}
          </Button>
        ))}
      </div>}
      {columnPresets && columnPresets.length > 0 && <div role="group" aria-label="列视图预设" className="sw-rc-tree-presets" data-slot="tree-column-presets">
        {columnPresets.map(preset => (
          <Button key={preset.id} size="sm" variant="ghost"
            aria-pressed={currentPresetId === preset.id}
            onClick={() => handlePresetChange(preset.id)}>
            {preset.label}
          </Button>
        ))}
      </div>}
      {showLevels && <div role="group" aria-label="按级收展">
        {Array.from({ length: activeDepth }, (_, index) => {
          const target = index + 1
          const all = target === activeDepth
          return <Button key={target} size="sm" variant="ghost"
            aria-pressed={disclosure.level === undefined
              ? all && rows.every(row => row.kind !== 'node' || row.expanded !== false)
              : !disclosure.exceptions.size && Math.min(disclosure.level, activeDepth) === target}
            onClick={() => setDisclosure({ level: all ? Infinity : target, exceptions: new Set() })}>
            {all ? '展开全部' : `收至${levels[index] ?? target}级`}
          </Button>
        })}
      </div>}
      {showEmptyFilter && isTreeMode && <label htmlFor={filterId}>
        <Switch id={filterId} checked={hideEmpty} onCheckedChange={setHideEmpty} />隐藏空分组
      </label>}
    </div>}
    {quickFilters && quickFilters.length > 0 && (
      <div role="group" aria-label="快速筛选" className="sw-rc-tree-quick-filters" data-slot="tree-quick-filters">
        {quickFilters.map((qf, idx) => {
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
    {focusTrail && <nav className="sw-rc-tree-breadcrumb" data-slot="tree-focus-breadcrumb" aria-label="聚焦路径">
      <button type="button" className="sw-rc-tree-breadcrumb-item" onClick={() => setFocus(null)}>根</button>
      {focusTrail.map((branch, index) => {
        const isCurrent = index === focusTrail.length - 1
        return <React.Fragment key={branch.node.id}>
          <span className="sw-rc-tree-breadcrumb-sep" aria-hidden="true">&gt;</span>
          {isCurrent
            ? <span className="sw-rc-tree-breadcrumb-current" aria-current="page">{branch.node.title}</span>
            : <button type="button" className="sw-rc-tree-breadcrumb-item"
              onClick={() => setFocus(branch.node.id)}>{branch.node.title}</button>}
        </React.Fragment>
      })}
      <button type="button" className="sw-rc-tree-breadcrumb-reset" onClick={() => setFocus(null)}>返回全树</button>
    </nav>}
    {!rows.length ? <EmptyState title={emptyTitle} /> :
      <Table ref={table} role={isTreeMode ? 'treegrid' : 'grid'} aria-label={label}
        stickyHeader={stickyHeader} stickyFirstColumn={stickyFirstColumn}>
        <TableHeader><TableRow>
          <TableHead scope="col" className={stickyColClass}>{firstColumnLabel}</TableHead>
          {displayedColumns.map(column => <TableHead key={column.key} scope="col"
            align={'value' in column ? 'right' : column.align}>{column.label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          {rows.map((row, index) => {
            if (row.kind === 'attached') {
              const { attached, depth: rowDepth, ancestorGuides, isLast } = row
              return <TableRow key={row.rowId} aria-level={isTreeMode ? rowDepth + 1 : undefined}
                data-attached="true"
                tabIndex={tabStop === row.rowId ? 0 : -1} onFocus={() => setActive(row.rowId)}
                onKeyDown={event => navigate(event, row, index)}>
                <TableCell role="gridcell" className={cn('sw-tree-td', stickyColClass)}>
                  <WorkbenchTreeCell depth={rowDepth} showGuides={guidesEnabled}
                    ancestorGuides={ancestorGuides} isLast={isLast} attached>
                    <span className="sw-rc-tree-attached-badge-slot" data-slot="tree-attached-badge-slot">
                      <span className="sw-rc-tree-attached-badge" data-slot="tree-attached-badge"
                        data-tone={attached.badgeTone}>{attached.badge}</span>
                    </span>
                    <span className="sw-rc-tree-caption">
                      <span className="sw-rc-tree-name" title={singleRow ? attached.title : undefined}>{attached.title}</span>
                    </span>
                  </WorkbenchTreeCell>
                </TableCell>
                {displayedColumns.map(column => <TableCell key={column.key} role="gridcell"
                  align={'value' in column ? 'right' : column.align}>
                  {renderAttachedCell(column, attached)}
                </TableCell>)}
              </TableRow>
            }

            if (row.kind === 'rollup') {
              const { node, occurrences, expanded } = row
              const selected = (selectedId === undefined ? selection : selectedId) === node.id
              return <TableRow key={row.rowId} aria-selected={selected} data-rollup="true"
                tabIndex={tabStop === row.rowId ? 0 : -1} onFocus={() => setActive(row.rowId)}
                onKeyDown={event => navigate(event, row, index)}
                onClick={event => {
                  if (event.defaultPrevented || (event.target as Element).closest('button,a,input,select,textarea,[role="button"],[contenteditable]')) return
                  event.currentTarget.focus()
                  select(node)
                }}>
                <TableCell role="gridcell" className={cn('sw-tree-td', stickyColClass)}>
                  <WorkbenchTreeCell depth={0} showGuides={false}>
                    {reserveIcon && <span className="sw-rc-tree-icon" data-slot="tree-icon" aria-hidden>{node.icon}</span>}
                    {node.thumbnail && <span className="sw-rc-tree-thumb" aria-hidden>{node.thumbnail}</span>}
                    <span className="sw-rc-tree-caption">
                      <span className="sw-rc-tree-name" title={singleRow ? node.title : undefined}>{node.title}</span>
                      {!singleRow && node.subtitle != null && <span className="sw-rc-tree-sub">{node.subtitle}</span>}
                    </span>
                    {occurrences.length > 1 && (
                      <button
                        type="button"
                        className="sw-rc-tree-rollup-btn"
                        data-slot="tree-rollup-toggle"
                        aria-expanded={expanded}
                        onClick={event => {
                          event.stopPropagation()
                          toggleRollup(row.rollupKey)
                        }}
                      >
                        {`跨 ${occurrences.length} 处合并`}
                      </button>
                    )}
                  </WorkbenchTreeCell>
                </TableCell>
                {displayedColumns.map((column, i) => {
                  const value = row.numbers[i]
                  return <TableCell key={column.key} role="gridcell" align={'value' in column ? 'right' : column.align}>
                    {'render' in column ? column.render(node.data) :
                      value == null ? <CellEmpty /> : column.format ? column.format(value) : value}
                  </TableCell>
                })}
              </TableRow>
            }

            if (row.kind === 'rollup-detail') {
              const { branch, path } = row
              const { node } = branch
              return <TableRow key={row.rowId} data-rollup-detail="true"
                tabIndex={tabStop === row.rowId ? 0 : -1} onFocus={() => setActive(row.rowId)}
                onKeyDown={event => navigate(event, row, index)}
                onClick={event => {
                  if (event.defaultPrevented || (event.target as Element).closest('button,a,input,select,textarea,[role="button"],[contenteditable]')) return
                  event.currentTarget.focus()
                  select(node)
                }}>
                <TableCell role="gridcell" className={cn('sw-tree-td', stickyColClass)}>
                  <WorkbenchTreeCell depth={1} showGuides={false}>
                    {node.outline != null && <span className="sw-rc-tree-outline" data-slot="tree-outline">{node.outline}</span>}
                    <span className="sw-rc-tree-rollup-path" data-slot="tree-rollup-path" title={path || node.title}>
                      {path || node.title}
                    </span>
                  </WorkbenchTreeCell>
                </TableCell>
                {displayedColumns.map((column, i) => {
                  const value = branch.numbers[i]
                  return <TableCell key={column.key} role="gridcell" align={'value' in column ? 'right' : column.align}>
                    {'render' in column ? column.render(node.data) :
                      value == null ? <CellEmpty /> : column.format ? column.format(value) : value}
                  </TableCell>
                })}
              </TableRow>
            }

            const { node, depth: rowDepth, expanded, ancestorGuides, isLast, contextAncestor } = row
            const selected = (selectedId === undefined ? selection : selectedId) === node.id
            const canFocus = Boolean(focusable && (isTreeMode || mode === 'single') && row.children.length > 0 && node.id !== focusedBranch?.node.id)
            return <TableRow key={node.id} aria-level={isTreeMode ? rowDepth + 1 : undefined}
              aria-expanded={expanded} aria-selected={selected} data-diff={node.diffStatus}
              data-context-ancestor={contextAncestor ? 'true' : undefined}
              tabIndex={tabStop === node.id ? 0 : -1} onFocus={() => setActive(node.id)}
              onKeyDown={event => navigate(event, row, index)}
              onClick={event => {
                if (event.defaultPrevented || (event.target as Element).closest('button,a,input,select,textarea,[role="button"],[contenteditable]')) return
                event.currentTarget.focus()
                select(node)
              }}>
              <TableCell role="gridcell" className={cn('sw-tree-td', stickyColClass)}>
                <WorkbenchTreeCell depth={rowDepth}
                  hasChildren={expanded != null} expanded={expanded} toggleTabIndex={-1}
                  showGuides={guidesEnabled} ancestorGuides={ancestorGuides} isLast={isLast}
                  toggleLabel={(expanded ? '收起' : '展开') + node.title}
                  onToggle={() => { focusRow(index); toggle(node.id) }}>
                  {reserveOutline && <span className="sw-rc-tree-outline" data-slot="tree-outline">{node.outline ?? ''}</span>}
                  {reserveIcon && <span className="sw-rc-tree-icon" data-slot="tree-icon" aria-hidden>{node.icon}</span>}
                  {node.thumbnail && <span className="sw-rc-tree-thumb" aria-hidden>{node.thumbnail}</span>}
                  <span className="sw-rc-tree-caption">
                    <span className="sw-rc-tree-name" title={singleRow ? node.title : undefined}>{node.title}</span>
                    {!singleRow && node.subtitle != null && <span className="sw-rc-tree-sub">{node.subtitle}</span>}
                    {row.path && <span className="sw-rc-tree-path">{row.path}</span>}
                  </span>
                  {showCounts && node.children && <span className="sw-rc-tree-count"
                    aria-label={`${row.children.length} 个子节点`}>{row.children.length}</span>}
                  {node.diffStatus && <span className="sw-rc-tree-diff">{differences[node.diffStatus]}</span>}
                  {canFocus && <button type="button" className="sw-rc-tree-focus-btn"
                    data-slot="tree-focus-button" aria-label={`聚焦${node.title}`}
                    onClick={event => { event.stopPropagation(); setFocus(node.id) }}>聚焦</button>}
                </WorkbenchTreeCell>
              </TableCell>
              {displayedColumns.map((column, i) => {
                const value = row.numbers[i]
                return <TableCell key={column.key} role="gridcell" align={'value' in column ? 'right' : column.align}>
                  {'render' in column ? column.render(node.data) :
                    value == null ? <CellEmpty /> : column.format ? column.format(value) : value}
                </TableCell>
              })}
            </TableRow>
          })}
        </TableBody>
      </Table>}
  </div>
}
