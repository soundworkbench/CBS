import * as React from 'react'
import { ArrowLeft, Search, X } from 'lucide-react'
import { Badge, Button, Input } from './controls'
import { EmptyState } from './feedback'
import { StatusPill } from './status-pill'

export interface SplitTriageItem {
  id: string
  title: string
  summary?: string
  unread?: boolean
  priority?: 'high' | 'normal' | 'low'
}

export interface SplitTriageFilter<T> {
  id: string
  label: string
  matches: (item: T) => boolean
}

export interface SplitTriageInboxProps<T extends SplitTriageItem> {
  title?: string
  items: readonly T[]
  filters?: readonly SplitTriageFilter<T>[]
  renderDetail: (item: T) => React.ReactNode
  renderActions?: (item: T) => React.ReactNode
  /** Also reports the item that follows on when the current one leaves the list. */
  onSelect?: (item: T) => void
  /** Puts a handled item back. Adds an undo button to the notice shown once it has left the list. */
  onUndo?: (item: T) => void
  onBack?: () => void
  emptyText?: string
}

const priorities = {
  high: { tone: 'danger', label: '高优先' },
  normal: { tone: 'neutral', label: '常规' },
  low: { tone: 'quiet', label: '低优先' },
} as const

/** Below this width of the host, the list and the detail take turns. */
const splitWidth = 640

/** Text fields, open menus and dialogs have their own use for letters. */
const ownsLetters = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), '
  + ['textbox', 'combobox', 'listbox', 'menu', 'dialog', 'alertdialog'].map(role => `[role="${role}"]`).join(', ')

function isTyping(root: Element, target: EventTarget) {
  if (!(target instanceof Element) || !root.contains(target)) return true
  const owner = target.closest(ownsLetters)
  return !!owner && root.contains(owner)
}

/** The entry after `id`, or else the one before it, among those still on display. */
function neighbour<T extends SplitTriageItem>(order: readonly string[], id: string | undefined, visible: readonly T[]) {
  const index = id === undefined ? -1 : order.indexOf(id)
  if (index < 0) return visible[0]
  const candidates = [...order.slice(index + 1), ...order.slice(0, index).reverse()]
  for (const candidate of candidates) {
    const item = visible.find(entry => entry.id === candidate)
    if (item) return item
  }
  return visible[0]
}

export function SplitTriageInbox<T extends SplitTriageItem>({
  title = '分诊收件箱', items, filters = [], renderDetail, renderActions, onSelect, onUndo, onBack,
  emptyText = '暂无待处理事项',
}: SplitTriageInboxProps<T>) {
  const [query, setQuery] = React.useState('')
  const [filterId, setFilterId] = React.useState<string | null>(null)
  const [selectedId, setSelectedId] = React.useState<string>()
  const [narrow, setNarrow] = React.useState(false)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const [handled, setHandled] = React.useState<T>()
  const [restoring, setRestoring] = React.useState<string>()
  const root = React.useRef<HTMLElement>(null)
  const selectedButton = React.useRef<HTMLButtonElement>(null)
  const backButton = React.useRef<HTMLButtonElement>(null)
  const search = React.useRef<HTMLInputElement>(null)
  const headingId = React.useId()
  const filter = filters.find(option => option.id === filterId)
  const term = query.trim().toLowerCase()
  const visible = items.filter(item => (!filter || filter.matches(item))
    && [item.title, item.summary, item.id].some(value => value?.toLowerCase().includes(term)))
  /** What the previous render showed, to carry on from there. */
  const shown = React.useRef<{ item?: T; order: readonly string[]; view: string }>({ order: [], view: '' })
  const view = JSON.stringify([term, filterId])
  const selected = visible.find(item => item.id === restoring) ?? visible.find(item => item.id === selectedId)
    ?? neighbour(shown.current.order, selectedId, visible)
  const reading = narrow && detailOpen && !!selected

  React.useLayoutEffect(() => {
    const element = root.current
    if (!element) return
    const measure = () => {
      // A hidden host has no width yet.
      const width = element.clientWidth
      if (width) setNarrow(width < splitWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  React.useEffect(() => { setDetailOpen(false) }, [narrow])

  // Handling the last item leaves nothing to read.
  React.useEffect(() => { if (!selected) setDetailOpen(false) }, [selected])

  const wasReading = React.useRef(false)
  React.useEffect(() => {
    if (reading) backButton.current?.focus()
    else if (wasReading.current) {
      const target = selectedButton.current ?? search.current
      target?.focus()
    }
    wasReading.current = reading
  }, [reading])

  const focusInside = React.useRef(false)
  const focusSelected = React.useRef(false)
  React.useLayoutEffect(() => {
    const last = shown.current
    shown.current = { item: selected, order: selected ? visible.map(item => item.id) : last.order, view }
    if (selected && restoring === selected.id) setRestoring(undefined)
    if (selected?.id !== last.item?.id) {
      if (selected) {
        setSelectedId(selected.id)
        // Opening the page is not a choice, and select() has already reported its own.
        if (selectedId !== undefined && selected.id !== selectedId) onSelect?.(selected)
      }
      const left = last.item && !visible.some(item => item.id === last.item!.id)
      if (left) setHandled(last.view === view ? last.item : undefined)
      // The focused button left along with its item.
      if (focusInside.current && document.activeElement === document.body) focusSelected.current = true
    }
    if (!focusSelected.current) return
    focusSelected.current = false
    const target = reading ? backButton.current : selectedButton.current ?? search.current
    target?.focus()
  })

  function select(item: T, open: boolean) {
    setSelectedId(item.id)
    setDetailOpen(narrow && open)
    setRestoring(undefined)
    onSelect?.(item)
  }

  function step(event: React.KeyboardEvent) {
    const offset = { j: 1, k: -1 }[event.key.toLowerCase()]
    if (!offset || event.defaultPrevented || event.nativeEvent.isComposing || isTyping(event.currentTarget, event.target)
      || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    const item = selected && visible[visible.indexOf(selected) + offset]
    event.preventDefault()
    if (!item) return
    focusSelected.current = true
    select(item, reading)
  }

  function back() {
    setDetailOpen(false)
    onBack?.()
  }

  function move(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const target = index + (event.key === 'ArrowDown' ? 1 : -1)
    const item = visible[target]
    if (!item) return
    const sibling = target > index ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling
    if (sibling instanceof HTMLElement) sibling.focus()
    select(item, false)
  }

  return <section ref={root} className="sw-rc-triage" data-slot="split-triage-inbox" aria-label={title}
    data-narrow={narrow || undefined} onKeyDown={step} onFocus={() => { focusInside.current = true }}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focusInside.current = false
    }}>
    <div className="sw-rc-triage-list" hidden={reading}>
      <div className="sw-rc-triage-tools">
        <div className="sw-rc-triage-title">
          <h2>{title}</h2><Badge variant="secondary" aria-live="polite">{visible.length}</Badge>
        </div>
        <label>
          <Search size={16} aria-hidden />
          <Input type="search" ref={search} name="triage-search" aria-label="搜索事项" autoComplete="off"
            placeholder="搜索标题、摘要或编号…" value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        {filters.length > 0 && <div className="sw-rc-triage-filters" role="group" aria-label="筛选事项">
          <Button variant="ghost" size="sm" aria-pressed={!filter} onClick={() => setFilterId(null)}>全部</Button>
          {filters.map(option => <Button key={option.id} variant="ghost" size="sm"
            aria-pressed={filter === option} onClick={() => setFilterId(option.id)}>{option.label}</Button>)}
        </div>}
      </div>
      {visible.length ? <div className="sw-rc-triage-items" role="group" aria-label="事项列表" aria-keyshortcuts="J K">
        {visible.map((item, index) => {
          const current = selected?.id === item.id
          const priority = item.priority && priorities[item.priority]
          return <button key={item.id} type="button" ref={current ? selectedButton : undefined}
            tabIndex={current ? 0 : -1} aria-current={current} onClick={() => select(item, true)}
            onKeyDown={event => move(event, index)}>
            <span className="sw-rc-triage-title">
              {item.unread && <span className="sw-rc-triage-unread" role="img" aria-label="未读" />}
              <span title={item.title}>{item.title}</span>
              {priority && <StatusPill tone={priority.tone}>{priority.label}</StatusPill>}
            </span>
            {item.summary && <span className="sw-rc-triage-summary">{item.summary}</span>}
          </button>
        })}
      </div> : <EmptyState title={items.length ? '没有匹配的事项' : emptyText}
        action={items.length ? <Button variant="link" onClick={() => {
          setFilterId(null)
          setQuery('')
          search.current?.focus()
        }}>清除筛选</Button> : null} />}
    </div>
    {(!narrow || reading) && (selected ?
      <article key={selected.id} aria-labelledby={headingId} onKeyDown={event => {
        if (reading && event.key === 'Escape' && !event.defaultPrevented) back()
      }}>
        <div className="sw-rc-triage-bar">
          {reading && <Button variant="ghost" size="sm" ref={backButton} onClick={back} aria-label="返回列表">
            <ArrowLeft size={16} aria-hidden />返回
          </Button>}
          {renderActions?.(selected)}
        </div>
        <div className="sw-rc-triage-body">
          <h3 id={headingId}>{selected.title}</h3>
          {renderDetail(selected)}
        </div>
      </article> : <EmptyState title="选择一条事项查看详情" />)}
    {handled && <div className="sw-rc-triage-notice">
      <span role="status">「{handled.title}」已移出列表</span>
      {onUndo && <Button variant="ghost" size="sm" onClick={() => {
        setHandled(undefined)
        setRestoring(handled.id)
        onUndo(handled)
        focusSelected.current = true
      }}>撤销</Button>}
      <Button variant="ghost" size="icon-sm" aria-label="关闭提示" onClick={() => {
        setHandled(undefined)
        focusSelected.current = true
      }}><X size={14} aria-hidden /></Button>
    </div>}
  </section>
}
