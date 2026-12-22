import * as React from 'react'
import { ChevronRight, PanelLeft, Search, X } from 'lucide-react'
import { Button, Input } from './controls'
import type { StatusPillProps } from './status-pill'
import { useControlled } from './use-controlled'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Declarations                                                              */
/* -------------------------------------------------------------------------- */

interface CategoryTreeEntry {
  /** Stable, and unique across the shortcuts and the whole tree. */
  id: string
  label: string
  icon?: React.ReactNode
  /** Records in the category. */
  count?: number
  /** Records in the category that match the current query. Shown while `showHitCounts` is set. */
  hitCount?: number
}

/** A frequent entry pinned above the tree, such as all records. */
export interface CategoryTreeShortcut extends CategoryTreeEntry {
  /** Tints the icon. */
  tone?: StatusPillProps['tone']
}

export interface CategoryTreeNode extends CategoryTreeEntry {
  /** A short remark in front of the count. */
  badge?: React.ReactNode
  children?: readonly CategoryTreeNode[]
  /** Cannot be selected. A branch still opens and closes. */
  disabled?: boolean
}

export interface CategoryTreeSidebarProps {
  /** Names the sidebar and the tree. */
  title?: string
  shortcuts?: readonly CategoryTreeShortcut[]
  nodes: readonly CategoryTreeNode[]
  selectedId: string | null
  /** Without shortcuts there is no entry for all records, so pressing the selected one again reports null. */
  onSelect: (id: string | null, node?: CategoryTreeNode | CategoryTreeShortcut) => void
  /** Offers a field that narrows down the categories. */
  searchable?: boolean
  searchPlaceholder?: string
  /**
   * Shows `hitCount` in place of `count`, in the same space. Keep the previous numbers until new ones
   * arrive. An entry without a `hitCount` goes on showing its `count`.
   */
  showHitCounts?: boolean
  /** Leaves out categories without a hit while hits are shown. The selected one always stays. */
  hideEmpty?: boolean
  /** Levels on display at first. The ancestors of the selected category open in any case. */
  defaultExpandedLevel?: number
  /** In a CollectionView the next three are up to its own sidebar props. */
  collapsible?: boolean
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  /** Width in pixels while open. */
  width?: number
  /** Placeholders and messages stand in for an empty tree only. A refresh leaves the categories in place. */
  loading?: boolean
  error?: React.ReactNode
  onRetry?: () => void
  emptyMessage?: React.ReactNode
  className?: string
}

/* -------------------------------------------------------------------------- */
/*  Frame shared with CollectionView                                          */
/* -------------------------------------------------------------------------- */

export const defaultSidebarWidth = 236

/** Provided by a CollectionView, which frames the sidebar and moves it into a drawer on narrow screens. */
export const SidebarSlot = React.createContext<{
  onChoose(): void
  /** Branches toggled by hand. They outlive the move between the column and the drawer. */
  toggled: React.MutableRefObject<ReadonlySet<string>>
} | null>(null)

export const SidebarHead = React.forwardRef<HTMLButtonElement, {
  title: React.ReactNode
  /** Names the button. Omit both to leave it out. */
  action?: string
  onAction?: () => void
  expanded?: boolean
  icon?: React.ReactNode
}>(({ title, action, onAction, expanded, icon = <PanelLeft size={16} aria-hidden /> }, ref) =>
  <div className="sw-ct-head">
    <span className="sw-ct-title">{title}</span>
    {action && <button ref={ref} type="button" className="sw-ct-action" aria-label={action} title={action}
      aria-expanded={expanded} onClick={onAction}>{icon}</button>}
  </div>)
SidebarHead.displayName = 'SidebarHead'

/* -------------------------------------------------------------------------- */
/*  Tree                                                                      */
/* -------------------------------------------------------------------------- */

interface Branch {
  node: CategoryTreeNode
  children: Branch[]
  /** Matches the search itself. */
  hit: boolean
  /** Has a match further down. */
  below: boolean
}

interface Row {
  node: CategoryTreeNode
  depth: number
  parent?: string
  /** Undefined for a category without children. */
  open?: boolean
  hit: boolean
}

/** What is left of the tree. Every word has to occur in the path, and at least one in the label itself. */
function arrange(nodes: readonly CategoryTreeNode[], terms: readonly string[], keeps: (node: CategoryTreeNode) => boolean,
  path = '', inherited = false): Branch[] {
  const result: Branch[] = []
  for (const node of nodes) {
    const label = node.label.toLowerCase()
    const text = path + ' ' + label
    const hit = terms.length > 0 && terms.every(term => text.includes(term)) && terms.some(term => label.includes(term))
    const children = arrange(node.children ?? [], terms, keeps, text, inherited || hit)
    const below = children.some(child => child.hit || child.below)
    if (terms.length && !hit && !below && !inherited) continue
    if (children.length || keeps(node)) result.push({ node, children, hit, below })
  }
  return result
}

/** Ids from the root down to the parent of a category. */
function ancestorsOf(nodes: readonly CategoryTreeNode[], id: string | null): string[] | undefined {
  for (const node of nodes) {
    if (node.id === id) return []
    const below = node.children && ancestorsOf(node.children, id)
    if (below) return [node.id, ...below]
  }
  return undefined
}

const format = (count: number) => count.toLocaleString('zh-CN')

/** Digits of the largest number, so that switching to hits never moves the labels. */
function widestCount(entries: readonly CategoryTreeNode[]): number {
  return entries.reduce((width, { count, hitCount, children }) => Math.max(width,
    count === undefined ? 0 : format(count).length, hitCount === undefined ? 0 : format(hitCount).length,
    children ? widestCount(children) : 0), 0)
}

function Marked({ label, terms }: { label: string; terms: readonly string[] }) {
  if (!terms.length) return <>{label}</>
  const parts = label.split(new RegExp(`(${terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'))
  return <>{parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}

const none: ReadonlySet<string> = new Set()

/** Browsable categories beside a collection: shortcuts, a tree of any depth and a quick search. */
export function CategoryTreeSidebar({
  title = '分类目录', shortcuts = [], nodes, selectedId, onSelect, searchable = true, searchPlaceholder = '查找分类…',
  showHitCounts = false, hideEmpty = false, defaultExpandedLevel = 2, collapsible = false, collapsed: controlled,
  onCollapsedChange, width = defaultSidebarWidth, loading, error, onRetry, emptyMessage = '暂无分类', className,
}: CategoryTreeSidebarProps) {
  const slot = React.useContext(SidebarSlot)
  const [requested, setCollapsed] = useControlled(controlled, false, onCollapsedChange)
  const collapsed = !slot && requested
  const [query, setQuery] = React.useState('')
  // Exceptions to the level that is open by default. Those made during a search belong to that search.
  const [own, setOwn] = React.useState(() => slot?.toggled.current ?? none)
  const [searched, setSearched] = React.useState({ query: '', toggled: none })
  const [active, setActive] = React.useState<string>()
  /** The branch last toggled with a pointer. Only that one moves. */
  const [moving, setMoving] = React.useState<string>()
  const input = React.useRef<HTMLInputElement>(null)
  const tree = React.useRef<HTMLDivElement>(null)
  const scroller = React.useRef<HTMLDivElement>(null)

  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const searching = terms.length > 0
  const toggled = !searching ? own : searched.query === query ? searched.toggled : none

  // A new selection opens the way to itself. Folding it away afterwards is up to the user.
  const trail = React.useMemo(() => ancestorsOf(nodes, selectedId) ?? [], [nodes, selectedId])
  const trailKey = JSON.stringify([selectedId, trail])
  const [revealed, setRevealed] = React.useState<string>()
  const opensAtFirst = (depth: number) => depth + 1 < defaultExpandedLevel
  if (revealed !== trailKey) {
    setRevealed(trailKey)
    const folded = trail.filter((id, depth) => opensAtFirst(depth) === own.has(id))
    if (folded.length) {
      const next = new Set(own)
      for (const id of folded) if (!next.delete(id)) next.add(id)
      setOwn(next)
    }
  }
  React.useEffect(() => { if (slot) slot.toggled.current = own }, [own, slot])

  const branches = arrange(nodes, terms, node =>
    !(showHitCounts && hideEmpty && node.hitCount === 0) || node.id === selectedId)
  const pinned = shortcuts.filter(({ label }) => terms.every(term => label.toLowerCase().includes(term)))
  const isOpen = ({ node, below }: Branch, depth: number) =>
    (searching ? below : opensAtFirst(depth)) !== toggled.has(node.id)

  const rows: Row[] = pinned.map(node => ({ node, depth: 0, hit: searching }))
  function collect(items: readonly Branch[], depth: number, parent?: string) {
    for (const branch of items) {
      const open = branch.children.length ? isOpen(branch, depth) : undefined
      rows.push({ node: branch.node, depth, parent, open, hit: branch.hit })
      if (open) collect(branch.children, depth + 1, branch.node.id)
    }
  }
  collect(branches, 0)
  const tabStop = (rows.find(row => row.node.id === active) ?? rows.find(row => row.node.id === selectedId) ?? rows[0])?.node.id
  const hits = searching ? pinned.length + countHits(branches) : 0
  const digits = React.useMemo(() => Math.max(widestCount(shortcuts), widestCount(nodes)), [shortcuts, nodes])

  function elementOf(id: string | null | undefined) {
    return Array.from(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])
      .find(element => element.dataset.id === id)
  }

  // Bring a category selected elsewhere into view, without moving the page.
  React.useLayoutEffect(() => {
    const frame = scroller.current
    const row = elementOf(selectedId)
    if (!frame || !row || !frame.contains(row)) return
    const { top, bottom } = frame.getBoundingClientRect()
    const box = row.getBoundingClientRect()
    if (box.top < top) frame.scrollTop -= top - box.top + 8
    else if (box.bottom > bottom) frame.scrollTop += box.bottom - bottom + 8
  }, [trailKey])

  function toggle(id: string, byPointer = false) {
    const next = new Set(toggled)
    if (!next.delete(id)) next.add(id)
    if (searching) setSearched({ query, toggled: next })
    else setOwn(next)
    setMoving(byPointer ? id : undefined)
  }

  function choose({ node }: Row) {
    if (node.disabled) return
    if (node.id === selectedId && !shortcuts.length) onSelect(null)
    else onSelect(node.id, node)
    slot?.onChoose()
  }

  function press(event: React.MouseEvent, row: Row) {
    const { node, open } = row
    elementOf(node.id)?.focus({ preventScroll: true })
    if ((event.target as Element).closest('.sw-ct-chevron') && open !== undefined) return toggle(node.id, true)
    // Choosing a branch shows what it can be narrowed down to. One that cannot be chosen is a mere folder.
    if (open === false || (open && node.disabled)) toggle(node.id, true)
    choose(row)
  }

  function navigate(event: React.KeyboardEvent) {
    const index = rows.findIndex(row => row.node.id === (event.target as HTMLElement).dataset.id)
    const row = rows[index]
    if (!row || event.altKey || event.ctrlKey || event.metaKey) return
    const go = (next?: Row) => next && elementOf(next.node.id)?.focus()
    switch (event.key) {
      case 'ArrowDown': go(rows[index + 1]); break
      case 'ArrowUp': go(rows[index - 1]); break
      case 'Home': go(rows[0]); break
      case 'End': go(rows[rows.length - 1]); break
      case 'ArrowRight':
        if (row.open) go(rows[index + 1])
        else if (row.open === false) toggle(row.node.id)
        break
      case 'ArrowLeft':
        if (row.open) toggle(row.node.id)
        else go(rows.find(entry => entry.node.id === row.parent))
        break
      case 'Enter':
      case ' ': choose(row); break
      default: {
        if (event.key.length !== 1) return
        const key = event.key.toLowerCase()
        go([...rows.slice(index + 1), ...rows.slice(0, index)].find(entry => entry.node.label.toLowerCase().startsWith(key)))
      }
    }
    event.preventDefault()
    event.stopPropagation()
  }

  function searchKeys(event: React.KeyboardEvent) {
    // Enter and the arrows belong to the input method while it composes.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && query) {
      setQuery('')
      event.stopPropagation()
    } else if (event.key === 'ArrowDown' && rows[0]) {
      elementOf(tabStop)?.focus()
    } else if (event.key === 'Enter' && searching) {
      const first = rows.find(row => row.hit && !row.node.disabled)
      if (first) choose(first)
    } else return
    event.preventDefault()
  }

  function renderRow(row: Row, position: number, size: number, tone?: CategoryTreeShortcut['tone']) {
    const { node, depth, open } = row
    const selected = node.id === selectedId
    const byHits = showHitCounts && node.hitCount !== undefined
    const count = byHits ? node.hitCount : node.count
    return <div role="treeitem" className="sw-ct-row" data-id={node.id} tabIndex={node.id === tabStop ? 0 : -1}
      aria-level={depth + 1} aria-posinset={position} aria-setsize={size} aria-expanded={open}
      aria-selected={node.disabled ? undefined : selected} aria-disabled={node.disabled}
      // A folded branch still tells that the selection is inside.
      data-within={(open === false && trail.includes(node.id)) || undefined}
      data-hits={byHits ? count ? 'some' : 'none' : undefined}
      data-moving={moving === node.id || undefined}
      style={{ '--sw-ct-depth': depth } as React.CSSProperties}
      onFocus={() => setActive(node.id)} onClick={event => press(event, row)}
      onPointerEnter={event => {
        // Only a label that is cut off needs repeating.
        const label = event.currentTarget.querySelector('.sw-ct-label')!
        if (label.scrollWidth > label.clientWidth) event.currentTarget.title = node.label
        else event.currentTarget.removeAttribute('title')
      }}>
      {tone === undefined && <span className="sw-ct-chevron" aria-hidden>
        {open !== undefined && <ChevronRight size={14} />}
      </span>}
      {(node.icon || tone) && <span className="sw-ct-icon" data-tone={tone} aria-hidden>{node.icon}</span>}
      <span className="sw-ct-label"><Marked label={node.label} terms={row.hit ? terms : []} /></span>
      {node.badge != null && <span className="sw-ct-badge">{node.badge}</span>}
      {count !== undefined && <span className="sw-ct-count"
        title={byHits && node.count !== undefined ? `${format(count)} 项匹配，共 ${format(node.count)} 项` : undefined}>
        {format(count)}
      </span>}
    </div>
  }

  function renderBranches(items: readonly Branch[], depth: number, parent?: string): React.ReactNode {
    const offset = depth ? 0 : pinned.length
    return items.map((branch, index) => {
      const { node, children, hit } = branch
      const open = children.length ? isOpen(branch, depth) : undefined
      return <React.Fragment key={node.id}>
        {renderRow({ node, depth, parent, open, hit }, offset + index + 1, offset + items.length)}
        {(open || (open === false && moving === node.id)) && <div role="none" className="sw-ct-fold"
          data-open={open || undefined} data-moving={moving === node.id || undefined} aria-hidden={!open || undefined}>
          <div role="none">{renderBranches(children, depth + 1, node.id)}</div>
        </div>}
      </React.Fragment>
    })
  }

  const missing = !nodes.length && !searching
  const label = (collapsed ? '展开' : '收起') + title
  return <nav className={cn('sw-ct', className)} data-slot="category-tree-sidebar" aria-label={title}
    data-embedded={slot ? true : undefined} data-collapsed={collapsed || undefined}
    style={{ '--sw-ct-width': `${width}px`, '--sw-ct-digits': digits } as React.CSSProperties}>
    {!slot && <SidebarHead title={title} action={collapsible ? label : undefined} expanded={!collapsed}
      onAction={() => setCollapsed(!collapsed)} />}
    <div className="sw-ct-body" aria-hidden={collapsed || undefined}>
      {searchable && <div className="sw-rc-search sw-ct-search">
        <Search size={14} aria-hidden />
        <Input ref={input} type="search" aria-label={`查找${title}`} placeholder={searchPlaceholder} autoComplete="off"
          spellCheck={false} value={query} onChange={event => setQuery(event.target.value)} onKeyDown={searchKeys} />
        {query && <button type="button" className="sw-cv-clear" aria-label={`清空查找${title}`} onClick={() => {
          setQuery('')
          input.current?.focus()
        }}><X size={14} aria-hidden /></button>}
      </div>}
      {rows.length > 0 && <div ref={tree} role="tree" aria-label={title} aria-busy={loading || undefined}
        className="sw-ct-tree" onKeyDown={navigate}>
        {pinned.length > 0 && <div role="none" className="sw-ct-shortcuts">
          {pinned.map((node, index) => <React.Fragment key={node.id}>
            {renderRow({ node, depth: 0, hit: searching }, index + 1, pinned.length + branches.length, node.tone ?? 'neutral')}
          </React.Fragment>)}
        </div>}
        <div ref={scroller} role="none" className="sw-ct-nodes">{renderBranches(branches, 0)}</div>
      </div>}
      {missing ? loading ? <div className="sw-ct-skeleton" role="status" aria-label={`正在加载${title}`}>
        {[62, 78, 54, 70, 46, 66].map(size => <span key={size} aria-hidden style={{ width: `${size}%` }} />)}
      </div> : error ? <div className="sw-ct-state" role="alert">
        <span>{error}</span>
        {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>重试</Button>}
      </div> : <div className="sw-ct-state">{emptyMessage}</div>
        : !branches.length && !(searching && pinned.length) && <div className="sw-ct-state">{searching ? '没有匹配的分类' : '没有命中的分类'}</div>}
      <span className="sw-ct-sr" role="status">{searching && rows.length > 0 ? `找到 ${hits} 个分类` : ''}</span>
    </div>
  </nav>
}

function countHits(branches: readonly Branch[]): number {
  return branches.reduce((sum, { hit, children }) => sum + Number(hit) + countHits(children), 0)
}
