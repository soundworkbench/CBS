import * as React from 'react'
import { Button, Switch } from './controls'
import { EmptyState } from './feedback'
import { CellEmpty, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, WorkbenchTreeCell } from './table'
import { cn } from './utils'

export type HierarchyTreeBadgeTone = 'ok' | 'warn' | 'danger' | 'info' | 'neutral' | 'quiet'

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

type VisibleRow<T> = VisibleNodeRow<T> | VisibleAttachedRow<T>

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

function visibleRows<T>(
  roots: Branch<T>[],
  flat: boolean,
  { level, exceptions }: Disclosure,
  revealed: ReadonlySet<string>,
  expandedAttachedIds?: ReadonlySet<string>,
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

export function HierarchyTreeTable<T>({
  nodes, columns, 'aria-label': label = '层级树表', firstColumnLabel = '名称', density,
  singleRow, showGuides, stickyFirstColumn, expandedAttachedIds,
  focusable, focusRootId, onFocusChange,
  showCounts, showModeToggle, showEmptyFilter, defaultExpandedLevel = Infinity, selectedId, onSelect,
  revealIds, onVisibleIdsChange, stickyHeader,
}: HierarchyTreeTableProps<T>) {
  const [flatMode, setFlat] = React.useState(false)
  const [hideEmpty, setHideEmpty] = React.useState(false)
  const [own, setOwn] = React.useState<Disclosure>({ level: defaultExpandedLevel, exceptions: new Set() })
  // Folding during a search belongs to that search.
  const search = revealIds && JSON.stringify(revealIds)
  const [searched, setSearched] = React.useState<Disclosure & { search?: string }>({ exceptions: new Set() })
  const [selection, setSelection] = React.useState<string | null>(null)
  const [active, setActive] = React.useState<string>()
  const [ownFocusId, setOwnFocusId] = React.useState<string | null>(null)
  const table = React.useRef<HTMLTableElement>(null)
  const flat = !!showModeToggle && flatMode
  const filtered = !!showEmptyFilter && hideEmpty
  const { roots, depth, hasOutline, hasIcon, hasAttached } = React.useMemo(
    () => prepareTree(nodes, columns, filtered),
    [nodes, columns, filtered],
  )
  const activeFocusId = focusRootId !== undefined ? focusRootId : ownFocusId
  const focusTrail = React.useMemo(
    () => (activeFocusId ? findBranchTrail(roots, activeFocusId) : null),
    [roots, activeFocusId],
  )
  const focusedBranch = focusTrail ? focusTrail[focusTrail.length - 1] : null
  const activeRoots = React.useMemo(() => (focusedBranch ? [focusedBranch] : roots), [focusedBranch, roots])
  const activeDepth = React.useMemo(
    () => (focusedBranch ? measureDepth(activeRoots) : depth),
    [focusedBranch, activeRoots, depth],
  )
  const revealed = React.useMemo(
    () => ancestorsOf(activeRoots, new Set(search ? JSON.parse(search) as string[] : [])),
    [activeRoots, search],
  )
  const disclosure = React.useMemo<Disclosure>(() => search === undefined ? own
    : searched.search === search ? searched : { exceptions: new Set() }, [own, search, searched])
  const setDisclosure = (next: Disclosure) => search === undefined ? setOwn(next) : setSearched({ ...next, search })
  const expandedAttachedSet = React.useMemo(
    () => (expandedAttachedIds !== undefined ? new Set(expandedAttachedIds) : undefined),
    [expandedAttachedIds],
  )
  const rows = React.useMemo(
    () => visibleRows(activeRoots, flat, disclosure, revealed, expandedAttachedSet),
    [activeRoots, flat, disclosure, revealed, expandedAttachedSet],
  )
  const tabStop = rows.some(row => row.rowId === active) ? active : rows[0]?.rowId

  const guidesEnabled = !flat && (showGuides ?? Boolean(singleRow || hasAttached))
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
        }
        break
      case 'ArrowLeft':
        if (row.kind === 'node' && row.expanded) toggle(row.node.id)
        else if (row.parent != null) focusRow(row.parent)
        break
      case 'Enter':
      case ' ':
        if (row.kind === 'node') select(row.node)
        break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const showLevels = !flat && activeDepth > 1
  const filterId = React.useId()
  const stickyColClass = stickyFirstColumn ? 'sw-tree-sticky-col' : undefined

  return <div className="sw-rc-tree" data-slot="hierarchy-tree-table" data-density={density}
    data-single-row={singleRow ? 'true' : undefined}
    data-sticky-first-column={stickyFirstColumn ? 'true' : undefined}>
    {(showLevels || showModeToggle || showEmptyFilter) && <div className="sw-rc-tree-tools">
      {showModeToggle && <div role="group" aria-label="展示方式" className="sw-rc-tree-modes">
        <Button size="sm" variant="ghost" aria-pressed={!flat} onClick={() => setFlat(false)}>层级</Button>
        <Button size="sm" variant="ghost" aria-pressed={flat} onClick={() => setFlat(true)}>平铺</Button>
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
      {showEmptyFilter && !flat && <label htmlFor={filterId}>
        <Switch id={filterId} checked={hideEmpty} onCheckedChange={setHideEmpty} />隐藏空分组
      </label>}
    </div>}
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
    {!rows.length ? <EmptyState title={flat ? '暂无明细' : filtered && nodes.length ? '已隐藏全部空分组' : '暂无数据'} /> :
      <Table ref={table} role={flat ? 'grid' : 'treegrid'} aria-label={label}
        stickyHeader={stickyHeader} stickyFirstColumn={stickyFirstColumn}>
        <TableHeader><TableRow>
          <TableHead scope="col" className={stickyColClass}>{firstColumnLabel}</TableHead>
          {columns.map(column => <TableHead key={column.key} scope="col"
            align={'value' in column ? 'right' : column.align}>{column.label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          {rows.map((row, index) => {
            if (row.kind === 'attached') {
              const { attached, depth: rowDepth, ancestorGuides, isLast } = row
              return <TableRow key={row.rowId} aria-level={flat ? undefined : rowDepth + 1}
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
                {columns.map(column => <TableCell key={column.key} role="gridcell"
                  align={'value' in column ? 'right' : column.align}>
                  {renderAttachedCell(column, attached)}
                </TableCell>)}
              </TableRow>
            }

            const { node, depth: rowDepth, expanded, ancestorGuides, isLast } = row
            const selected = (selectedId === undefined ? selection : selectedId) === node.id
            const canFocus = Boolean(focusable && !flat && row.children.length > 0 && node.id !== focusedBranch?.node.id)
            return <TableRow key={node.id} aria-level={flat ? undefined : rowDepth + 1}
              aria-expanded={expanded} aria-selected={selected} data-diff={node.diffStatus}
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
              {columns.map((column, i) => {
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
