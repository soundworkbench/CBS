import * as React from 'react'
import { Button, Switch } from './controls'
import { EmptyState } from './feedback'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, WorkbenchTreeCell } from './table'

export interface HierarchyTreeNode<T> {
  /** Stable and unique across the whole tree. */
  id: string
  title: string
  subtitle?: React.ReactNode
  /** Decorative image or icon, displayed in a 32px square. */
  thumbnail?: React.ReactNode
  data: T
  /** Omit for a record. An empty array denotes an empty group. */
  children?: readonly HierarchyTreeNode<T>[]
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
  showCounts?: boolean
  /** Flat mode lists just the records, retaining their parent paths. */
  showModeToggle?: boolean
  showEmptyFilter?: boolean
  defaultExpandedLevel?: number
  selectedId?: string | null
  onSelect?: (node: HierarchyTreeNode<T>) => void
}

interface Branch<T> {
  node: HierarchyTreeNode<T>
  children: Branch<T>[]
  numbers: (number | undefined)[]
}

function prepareTree<T>(nodes: readonly HierarchyTreeNode<T>[], columns: readonly HierarchyTreeColumn<T>[], hideEmpty: boolean) {
  let depth = 0
  function visit(items: readonly HierarchyTreeNode<T>[], level: number): Branch<T>[] {
    const branches: Branch<T>[] = []
    for (const node of items) {
      const children = node.children ? visit(node.children, level + 1) : []
      if (hideEmpty && node.children && !children.length) continue
      depth = Math.max(depth, level)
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
  return { roots, depth }
}

interface VisibleRow<T> extends Branch<T> {
  expanded?: boolean
  parent?: number
  guides: boolean[]
  last: boolean
  path: string
}

function visibleRows<T>(roots: Branch<T>[], flat: boolean, level: number, exceptions: Set<string>) {
  const rows: VisibleRow<T>[] = []
  function visit(branches: Branch<T>[], guides: boolean[], path: string, parent?: number) {
    branches.forEach((branch, i) => {
      const { node, children } = branch
      if (flat && node.children) {
        visit(children, [], path ? path + ' / ' + node.title : node.title)
        return
      }
      const expanded = children.length ? (guides.length + 1 < level) !== exceptions.has(node.id) : undefined
      const last = i === branches.length - 1
      const index = rows.length
      rows.push({ ...branch, expanded, parent, guides, last, path })
      if (expanded) {
        // End the current parent's guide here if this is its last child.
        const ancestors = guides.slice()
        if (last && ancestors.length) ancestors[ancestors.length - 1] = false
        visit(children, [...ancestors, true], '', index)
      }
    })
  }
  visit(roots, [], '')
  return rows
}

const levels = ['一', '二', '三', '四', '五', '六']
const differences = { added: '新增', removed: '移除', changed: '变更' }

export function HierarchyTreeTable<T>({
  nodes, columns, 'aria-label': label = '层级树表', firstColumnLabel = '名称', density,
  showCounts, showModeToggle, showEmptyFilter, defaultExpandedLevel = Infinity, selectedId, onSelect,
}: HierarchyTreeTableProps<T>) {
  const [flatMode, setFlat] = React.useState(false)
  const [hideEmpty, setHideEmpty] = React.useState(false)
  const [level, setLevel] = React.useState(defaultExpandedLevel)
  const [exceptions, setExceptions] = React.useState(new Set<string>())
  const [selection, setSelection] = React.useState<string | null>(null)
  const [active, setActive] = React.useState<string>()
  const table = React.useRef<HTMLTableElement>(null)
  const flat = !!showModeToggle && flatMode
  const filtered = !!showEmptyFilter && hideEmpty
  const { roots, depth } = React.useMemo(() => prepareTree(nodes, columns, filtered), [nodes, columns, filtered])
  const rows = React.useMemo(() => visibleRows(roots, flat, level, exceptions), [roots, flat, level, exceptions])
  const tabStop = rows.some(row => row.node.id === active) ? active : rows[0]?.node.id

  function focusRow(index: number) {
    table.current?.tBodies[0]?.rows[index]?.focus()
  }

  function toggle(id: string) {
    setExceptions(previous => {
      const next = new Set(previous)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function select(node: HierarchyTreeNode<T>) {
    if (selectedId === undefined) setSelection(node.id)
    onSelect?.(node)
  }

  function navigate(event: React.KeyboardEvent<HTMLTableRowElement>, row: VisibleRow<T>, index: number) {
    if (event.target !== event.currentTarget || event.defaultPrevented) return
    switch (event.key) {
      case 'Home': focusRow(0); break
      case 'End': focusRow(rows.length - 1); break
      case 'ArrowDown': focusRow(index + 1); break
      case 'ArrowUp': focusRow(index - 1); break
      case 'ArrowRight':
        if (row.expanded) focusRow(index + 1)
        else if (row.expanded === false) toggle(row.node.id)
        break
      case 'ArrowLeft':
        if (row.expanded) toggle(row.node.id)
        else if (row.parent != null) focusRow(row.parent)
        break
      case 'Enter':
      case ' ': select(row.node); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const showLevels = !flat && depth > 1
  const filterId = React.useId()
  return <div className="sw-rc-tree" data-slot="hierarchy-tree-table" data-density={density}>
    {(showLevels || showModeToggle || showEmptyFilter) && <div className="sw-rc-tree-tools">
      {showModeToggle && <div role="group" aria-label="展示方式" className="sw-rc-tree-modes">
        <Button size="sm" variant="ghost" aria-pressed={!flat} onClick={() => setFlat(false)}>层级</Button>
        <Button size="sm" variant="ghost" aria-pressed={flat} onClick={() => setFlat(true)}>平铺</Button>
      </div>}
      {showLevels && <div role="group" aria-label="按级收展">
        {Array.from({ length: depth }, (_, index) => {
          const target = index + 1
          const all = target === depth
          return <Button key={target} size="sm" variant="ghost"
            aria-pressed={!exceptions.size && Math.min(level, depth) === target}
            onClick={() => { setLevel(all ? Infinity : target); setExceptions(new Set()) }}>
            {all ? '展开全部' : `收至${levels[index] ?? target}级`}
          </Button>
        })}
      </div>}
      {showEmptyFilter && !flat && <label htmlFor={filterId}>
        <Switch id={filterId} checked={hideEmpty} onCheckedChange={setHideEmpty} />隐藏空分组
      </label>}
    </div>}
    {!rows.length ? <EmptyState title={flat ? '暂无明细' : filtered && nodes.length ? '已隐藏全部空分组' : '暂无数据'} /> :
      <Table ref={table} role={flat ? 'grid' : 'treegrid'} aria-label={label}>
        <TableHeader><TableRow>
          <TableHead scope="col">{firstColumnLabel}</TableHead>
          {columns.map(column => <TableHead key={column.key} scope="col"
            align={'value' in column ? 'right' : column.align}>{column.label}</TableHead>)}
        </TableRow></TableHeader>
        <TableBody>
          {rows.map((row, index) => {
            const { node, guides, expanded } = row
            const selected = (selectedId === undefined ? selection : selectedId) === node.id
            return <TableRow key={node.id} aria-level={flat ? undefined : guides.length + 1}
              aria-expanded={expanded} aria-selected={selected} data-diff={node.diffStatus}
              tabIndex={tabStop === node.id ? 0 : -1} onFocus={() => setActive(node.id)}
              onKeyDown={event => navigate(event, row, index)}
              onClick={event => {
                if (event.defaultPrevented || (event.target as Element).closest('button,a,input,select,textarea,[role="button"],[contenteditable]')) return
                event.currentTarget.focus()
                select(node)
              }}>
              <TableCell role="gridcell" className="sw-tree-td">
                <WorkbenchTreeCell depth={guides.length} ancestorGuides={guides} isLast={row.last}
                  hasChildren={expanded != null} expanded={expanded} toggleTabIndex={-1}
                  toggleLabel={(expanded ? '收起' : '展开') + node.title}
                  onToggle={() => { focusRow(index); toggle(node.id) }}>
                  {node.thumbnail && <span className="sw-rc-tree-thumb" aria-hidden>{node.thumbnail}</span>}
                  <span className="sw-rc-tree-caption">
                    <span className="sw-rc-tree-name">{node.title}</span>
                    {node.subtitle != null && <span className="sw-rc-tree-sub">{node.subtitle}</span>}
                    {row.path && <span className="sw-rc-tree-path">{row.path}</span>}
                  </span>
                  {showCounts && node.children && <span className="sw-rc-tree-count"
                    aria-label={`${row.children.length} 个子节点`}>{row.children.length}</span>}
                  {node.diffStatus && <span className="sw-rc-tree-diff">{differences[node.diffStatus]}</span>}
                </WorkbenchTreeCell>
              </TableCell>
              {columns.map((column, i) => {
                const value = row.numbers[i]
                return <TableCell key={column.key} role="gridcell" align={'value' in column ? 'right' : column.align}>
                  {'render' in column ? column.render(node.data) :
                    value == null ? '—' : column.format ? column.format(value) : value}
                </TableCell>
              })}
            </TableRow>
          })}
        </TableBody>
      </Table>}
  </div>
}
