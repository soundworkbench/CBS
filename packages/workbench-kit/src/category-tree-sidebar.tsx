import * as React from 'react'
import { ChevronRight, PanelLeft, Search, X } from 'lucide-react'
import { Button, Input } from './controls'
import { matchesTerms, searchTerms } from './search-terms'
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
  /** Further words to find it by, such as a business code. They never show. */
  keywords?: readonly string[]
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
  /** Not available at the moment. A branch still opens and closes. */
  disabled?: boolean
  /** Set to false for a mere folder. Choosing it opens and closes it. */
  selectable?: boolean
}

export interface CategoryTreeSidebarProps {
  /** Names the sidebar and the tree. */
  title?: string
  shortcuts?: readonly CategoryTreeShortcut[]
  nodes: readonly CategoryTreeNode[]
  selectedId: string | null
  onSelect: (id: string | null, node?: CategoryTreeNode | CategoryTreeShortcut) => void
  /** Pressing the selected category again reports null. On by default where no shortcut can stand for all records. */
  allowDeselect?: boolean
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
  /** The branches on display at first, in place of a level. */
  defaultExpandedIds?: readonly string[]
  /** Folding during a search is temporary and stays out of these two. */
  expandedIds?: readonly string[]
  onExpandedIdsChange?: (ids: string[]) => void
  /** In a CollectionView the next three are up to its own sidebar props. */
  collapsible?: boolean
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  /** Width in pixels while open. */
  width?: number
  /** Both stand in for an empty tree. A refresh leaves the categories in place, with a failure noted above them. */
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
  /** Open branches. They outlive the move between the column and the drawer. */
  expanded: React.MutableRefObject<ReadonlySet<string> | undefined>
} | null>(null)

/** Takes a part out of reach the moment it starts to leave. Focus inside it moves on first. */
export function setInert(part: HTMLElement | null, inert: boolean, moveFocus: () => void) {
  if (inert && part?.contains(document.activeElement)) moveFocus()
  // React 18 does not know the property yet.
  part?.toggleAttribute('inert', inert)
}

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

interface Row {
  node: CategoryTreeNode
  depth: number
  parent?: string
  children: Row[]
  /** Set for a shortcut. */
  tone?: CategoryTreeShortcut['tone']
  /** Undefined for a category without children. */
  open?: boolean
  /** Matches the search itself. */
  hit: boolean
  /** Has a match further down. */
  below?: boolean
}

/** Ids from the root down to the parent of a category. */
function ancestorsOf(nodes: readonly CategoryTreeNode[], id: string | null | undefined): string[] | undefined {
  for (const node of nodes) {
    if (node.id === id) return []
    const below = node.children && ancestorsOf(node.children, id)
    if (below) return [node.id, ...below]
  }
  return undefined
}

/** Branches that are open while so many levels are on display. */
function branchesAbove(level: number, nodes: readonly CategoryTreeNode[]): string[] {
  return level < 2 ? [] : nodes.flatMap(({ id, children }) => children?.length ? [id, ...branchesAbove(level - 1, children)] : [])
}

const visible = (rows: readonly Row[]): Row[] => rows.flatMap(row => row.open ? [row, ...visible(row.children)] : [row])

const format = (count: number) => count.toLocaleString('zh-CN')

/** Digits of the largest number, so that switching to hits never moves the labels. */
function widestCount(entries: readonly CategoryTreeNode[]): number {
  return Math.max(0, ...entries.flatMap(({ count, hitCount, children = [] }) =>
    [...[count, hitCount].map(value => value === undefined ? 0 : format(value).length), widestCount(children)]))
}

function Marked({ label, terms }: { label: string; terms: readonly string[] }) {
  if (!terms.length) return <>{label}</>
  const parts = label.split(new RegExp(`(${terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi'))
  return <>{parts.map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>
}

const wordsOf = ({ label, keywords = [] }: CategoryTreeEntry) => [label, ...keywords].join(' ').toLowerCase()
const isFolder = ({ disabled, selectable }: CategoryTreeNode) => !!disabled || selectable === false
const none: ReadonlySet<string> = new Set()

/** Browsable categories beside a collection: shortcuts, a tree of any depth and a quick search. */
export function CategoryTreeSidebar({
  title = '分类目录', shortcuts = [], nodes, selectedId, onSelect, allowDeselect = !shortcuts.length, searchable = true,
  searchPlaceholder = '查找分类…', showHitCounts = false, hideEmpty = false, defaultExpandedLevel = 2, defaultExpandedIds,
  expandedIds, onExpandedIdsChange, collapsible = false, collapsed: controlled, onCollapsedChange,
  width = defaultSidebarWidth, loading, error, onRetry, emptyMessage = '暂无分类', className,
}: CategoryTreeSidebarProps) {
  const slot = React.useContext(SidebarSlot)
  const [requested, setCollapsed] = useControlled(controlled, false, onCollapsedChange)
  const collapsed = !slot && requested
  const [query, setQuery] = React.useState('')
  const [stored, setStored] = React.useState(() => slot?.expanded.current ?? (defaultExpandedIds && new Set(defaultExpandedIds)))
  /** Branches folded or opened against what the current search shows. They end with it. */
  const [exceptions, setExceptions] = React.useState(none)
  const [active, setActive] = React.useState<string>()
  /** Whether the focus is on a row. */
  const [within, setWithin] = React.useState(false)
  /** The branch last toggled with a pointer. Only that one moves, and only until it has arrived. */
  const [moving, setMoving] = React.useState<{ id: string }>()
  const uid = React.useId()
  const input = React.useRef<HTMLInputElement>(null)
  const action = React.useRef<HTMLButtonElement>(null)
  const body = React.useRef<HTMLDivElement>(null)
  const tree = React.useRef<HTMLDivElement>(null)
  const scroller = React.useRef<HTMLDivElement>(null)

  const terms = searchable ? searchTerms(query, 'allWords') : []
  const searching = terms.length > 0
  const expanded = React.useMemo<ReadonlySet<string>>(() => expandedIds ? new Set(expandedIds)
    : stored ?? new Set(branchesAbove(defaultExpandedLevel, nodes)), [expandedIds, stored, defaultExpandedLevel, nodes])
  function expand(next: ReadonlySet<string>) {
    setStored(next)
    onExpandedIdsChange?.([...next])
  }
  React.useEffect(() => { if (slot) slot.expanded.current = stored }, [stored, slot])

  let hits = 0
  /** What is left of the tree. Every word has to occur in the path, and at least one in the category itself. */
  function arrange(entries: readonly CategoryTreeNode[], depth = 0, parent?: string, path = '', inherited = false): Row[] {
    return entries.flatMap(node => {
      const words = wordsOf(node)
      const text = path + ' ' + words
      const hit = searching && matchesTerms(text, terms) && terms.some(term => words.includes(term))
      const children = arrange(node.children ?? [], depth + 1, node.id, text, inherited || hit)
      const below = children.some(child => child.hit || child.below)
      if (searching && !hit && !below && !inherited) return []
      if (!children.length && showHitCounts && hideEmpty && node.hitCount === 0 && node.id !== selectedId) return []
      hits += Number(hit)
      const open = searching ? below !== exceptions.has(node.id) : expanded.has(node.id)
      return [{ node, depth, parent, children, hit, below, open: children.length ? open : undefined }]
    })
  }
  const branches = arrange(nodes)
  const pinned = shortcuts.filter(entry => matchesTerms(wordsOf(entry), terms))
    .map((node): Row => ({ node, tone: node.tone ?? 'neutral', depth: 0, children: [], hit: searching }))
  hits += searching ? pinned.length : 0
  const rows = [...pinned, ...visible(branches)]

  const trail = React.useMemo(() => ancestorsOf(nodes, selectedId) ?? [], [nodes, selectedId])
  /** A category or, while that is folded away, the branch it is in. */
  const landing = (id?: string | null) => id == null ? undefined : [id, ...(ancestorsOf(nodes, id) ?? []).reverse()]
    .find(entry => rows.some(({ node }) => node.id === entry))
  // Entering the tree leads to the selection, moving about in it to the row last visited.
  const tabStop = (within && landing(active)) || landing(selectedId) || landing(active) || rows[0]?.node.id
  const digits = React.useMemo(() => Math.max(widestCount(shortcuts), widestCount(nodes)), [shortcuts, nodes])

  function elementOf(id?: string | null) {
    return Array.from(tree.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])
      .find(element => element.dataset.id === id)
  }
  const focusRow = (id?: string) => elementOf(id)?.focus({ preventScroll: true })

  React.useLayoutEffect(() => {
    const land = () => focusRow(tabStop)
    for (const fold of tree.current?.querySelectorAll<HTMLElement>('.sw-ct-fold') ?? []) setInert(fold, !fold.dataset.open, land)
    // The row in focus went away with its branch.
    if (within && document.activeElement === document.body) land()
    setInert(body.current, collapsed, () => action.current?.focus())
  })

  React.useLayoutEffect(() => {
    if (!moving) return
    let current = true
    const settle = () => { if (current) setMoving(undefined) }
    const animations = tree.current?.querySelector<HTMLElement>('.sw-ct-fold[data-moving]')?.getAnimations?.()
    // Nothing moves with reduced motion. An interrupted move ends as well, unless another one follows.
    if (animations?.length) void Promise.allSettled(animations.map(animation => animation.finished)).then(settle)
    else settle()
    return () => { current = false }
  }, [moving])

  // A new selection opens the way to itself and comes into view, without moving the page. Folding it away
  // afterwards is up to the user.
  const trailKey = JSON.stringify([selectedId, trail])
  const revealed = React.useRef<string>()
  const shown = React.useRef<string>()
  React.useLayoutEffect(() => {
    if (shown.current === trailKey) return
    if (revealed.current !== trailKey) {
      revealed.current = trailKey
      if (trail.some(id => !expanded.has(id))) return expand(new Set([...expanded, ...trail]))
    }
    shown.current = trailKey
    const frame = scroller.current
    const row = elementOf(selectedId)
    if (!frame || !row || !frame.contains(row)) return
    const { top, bottom } = frame.getBoundingClientRect()
    const box = row.getBoundingClientRect()
    if (box.top < top) frame.scrollTop -= top - box.top + 8
    else if (box.bottom > bottom) frame.scrollTop += box.bottom - bottom + 8
  })

  function toggle(id: string, byPointer = false) {
    const next = new Set(searching ? exceptions : expanded)
    if (!next.delete(id)) next.add(id)
    if (searching) setExceptions(next)
    else expand(next)
    setMoving(byPointer ? { id } : undefined)
  }

  function search(next: string) {
    setQuery(next)
    if (searchTerms(next, 'allWords').join(' ') !== terms.join(' ')) setExceptions(none)
  }

  function choose({ node }: Row) {
    if (isFolder(node)) return
    if (node.id === selectedId && allowDeselect) onSelect(null)
    else onSelect(node.id, node)
    slot?.onChoose()
  }

  /** Choosing a branch shows what it can be narrowed down to. A folder opens and closes. */
  function activate(row: Row, byPointer = false) {
    if (row.open === false || (row.open && isFolder(row.node))) toggle(row.node.id, byPointer)
    choose(row)
  }

  function press(event: React.MouseEvent, row: Row) {
    focusRow(row.node.id)
    if (row.open !== undefined && (event.target as Element).closest('.sw-ct-chevron')) toggle(row.node.id, true)
    else activate(row, true)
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
      // The same as a press on the label. Space selects and leaves the branches alone.
      case 'Enter': activate(row); break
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
      search('')
      event.stopPropagation()
    } else if (event.key === 'ArrowDown' && rows[0]) {
      elementOf(tabStop)?.focus()
    } else if (event.key === 'Enter' && searching) {
      const first = rows.find(row => row.hit && !isFolder(row.node))
      if (first) choose(first)
    } else return
    event.preventDefault()
  }

  function renderRows(items: readonly Row[], offset: number, size: number): React.ReactNode {
    return items.map((row, index) => {
      const { node, tone, depth, open, children } = row
      const { id, label, icon, badge, count: all, hitCount, disabled } = node
      const byHits = showHitCounts && hitCount !== undefined
      const count = byHits ? hitCount : all
      const total = all === undefined ? '' : `共 ${format(all)} 项`
      const numbers = byHits ? `${format(hitCount)} 项匹配${total && '，' + total}` : total
      const moves = moving?.id === id || undefined
      const group = `${uid}-${encodeURIComponent(id)}`
      return <React.Fragment key={id}>
        <div role="treeitem" className="sw-ct-row" data-id={id} tabIndex={id === tabStop ? 0 : -1}
          aria-label={[label, typeof badge === 'string' && badge, numbers].filter(Boolean).join('，')}
          aria-level={depth + 1} aria-posinset={offset + index + 1} aria-setsize={size}
          aria-expanded={open} aria-owns={open ? group : undefined}
          aria-selected={isFolder(node) ? undefined : id === selectedId} aria-disabled={disabled}
          // A folded branch still tells that the selection is inside.
          data-within={(open === false && trail.includes(id)) || undefined}
          data-hits={byHits ? count ? 'some' : 'none' : undefined} data-moving={moves}
          style={{ '--sw-ct-depth': depth } as React.CSSProperties}
          onFocus={() => { setActive(id); setWithin(true) }} onClick={event => press(event, row)}
          onPointerEnter={event => {
            // Only a label that is cut off needs repeating.
            const text = event.currentTarget.querySelector('.sw-ct-label')!
            if (text.scrollWidth > text.clientWidth) event.currentTarget.title = label
            else event.currentTarget.removeAttribute('title')
          }}>
          {!tone && <span className="sw-ct-chevron" aria-hidden>{open !== undefined && <ChevronRight size={14} />}</span>}
          {(icon || tone) && <span className="sw-ct-icon" data-tone={tone} aria-hidden>{icon}</span>}
          <span className="sw-ct-label"><Marked label={label} terms={row.hit ? terms : []} /></span>
          {badge != null && <span className="sw-ct-badge">{badge}</span>}
          {count !== undefined && <span className="sw-ct-count" title={byHits ? numbers : undefined}>{format(count)}</span>}
        </div>
        {(open || (open === false && moves)) && <div role="group" id={group} className="sw-ct-fold" data-open={open || undefined}
          data-moving={moves} aria-hidden={!open || undefined}>
          <div role="none">{renderRows(children, 0, children.length)}</div>
        </div>}
      </React.Fragment>
    })
  }

  const size = pinned.length + branches.length
  const retry = onRetry && <Button size="sm" variant="outline" onClick={onRetry}>重试</Button>
  return <nav className={cn('sw-ct', className)} data-slot="category-tree-sidebar" aria-label={title}
    data-embedded={slot ? true : undefined} data-collapsed={collapsed || undefined}
    style={{ '--sw-ct-width': slot ? '100%' : `${width}px`, '--sw-ct-digits': digits } as React.CSSProperties}>
    {!slot && <SidebarHead ref={action} title={title} action={collapsible ? (collapsed ? '展开' : '收起') + title : undefined}
      expanded={!collapsed} onAction={() => setCollapsed(!collapsed)} />}
    <div ref={body} className="sw-ct-body" aria-hidden={collapsed || undefined}>
      {searchable && <div className="sw-rc-search sw-ct-search">
        <Search size={14} aria-hidden />
        <Input ref={input} type="search" aria-label={`查找${title}`} placeholder={searchPlaceholder} autoComplete="off"
          spellCheck={false} value={query} onChange={event => search(event.target.value)} onKeyDown={searchKeys} />
        {query && <button type="button" className="sw-cv-clear" aria-label={`清空查找${title}`} onClick={() => {
          search('')
          input.current?.focus()
        }}><X size={14} aria-hidden /></button>}
      </div>}
      {nodes.length > 0 && error && !loading && <div className="sw-ct-notice" role="alert"><span>{error}</span>{retry}</div>}
      {rows.length > 0 && <div ref={tree} role="tree" aria-label={title} aria-busy={loading || undefined}
        className="sw-ct-tree" onKeyDown={navigate}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setWithin(false) }}>
        {pinned.length > 0 && <div role="none" className="sw-ct-shortcuts">{renderRows(pinned, 0, size)}</div>}
        <div ref={scroller} role="none" className="sw-ct-nodes">{renderRows(branches, pinned.length, size)}</div>
      </div>}
      {!nodes.length && loading ? <div className="sw-ct-skeleton" role="status" aria-label={`正在加载${title}`}>
        {[62, 78, 54, 70, 46, 66].map(size => <span key={size} aria-hidden style={{ width: `${size}%` }} />)}
      </div> : !nodes.length && error ? <div className="sw-ct-state" role="alert"><span>{error}</span>{retry}</div>
        : !branches.length && !(searching && pinned.length) && <div className="sw-ct-state">
          {searching ? '没有匹配的分类' : nodes.length ? '没有命中的分类' : emptyMessage}
        </div>}
      <span className="sw-ct-sr" role="status">{searching && nodes.length > 0 ? `找到 ${hits} 个分类` : ''}</span>
    </div>
  </nav>
}
