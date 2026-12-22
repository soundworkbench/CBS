import * as React from 'react'
import { ArrowLeft, Search } from 'lucide-react'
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
  onSelect?: (item: T) => void
  onBack?: () => void
  emptyText?: string
}

const priorities = {
  high: { tone: 'danger', label: '高优先' },
  normal: { tone: 'neutral', label: '常规' },
  low: { tone: 'quiet', label: '低优先' },
} as const

const narrowQuery = '(width < 900px)'

export function SplitTriageInbox<T extends SplitTriageItem>({
  title = '分诊收件箱', items, filters = [], renderDetail, renderActions, onSelect, onBack,
  emptyText = '暂无待处理事项',
}: SplitTriageInboxProps<T>) {
  const [query, setQuery] = React.useState('')
  const [filterId, setFilterId] = React.useState<string | null>(null)
  const [selectedId, setSelectedId] = React.useState<string>()
  const [narrow, setNarrow] = React.useState(() =>
    typeof window !== 'undefined' && !!window.matchMedia?.(narrowQuery).matches)
  const [detailOpen, setDetailOpen] = React.useState(false)
  const selectedButton = React.useRef<HTMLButtonElement>(null)
  const backButton = React.useRef<HTMLButtonElement>(null)
  const search = React.useRef<HTMLInputElement>(null)
  const headingId = React.useId()
  const filter = filters.find(option => option.id === filterId)
  const term = query.trim().toLowerCase()
  const visible = items.filter(item => (!filter || filter.matches(item))
    && [item.title, item.summary, item.id].some(value => value?.toLowerCase().includes(term)))
  const selected = visible.find(item => item.id === selectedId) ?? visible[0]
  const reading = narrow && detailOpen && selectedId === selected?.id && !!selected

  React.useEffect(() => {
    const media = window.matchMedia?.(narrowQuery)
    if (!media) return
    const update = () => {
      setNarrow(media.matches)
      setDetailOpen(false)
    }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  const wasReading = React.useRef(false)
  React.useEffect(() => {
    if (reading) backButton.current?.focus()
    else if (wasReading.current) {
      setDetailOpen(false)
      const target = selectedButton.current ?? search.current
      target?.focus()
    }
    wasReading.current = reading
  }, [reading])

  function select(item: T, open: boolean) {
    setSelectedId(item.id)
    setDetailOpen(narrow && open)
    onSelect?.(item)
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

  return <section className="sw-rc-triage" data-slot="split-triage-inbox" aria-label={title}
    data-narrow={narrow || undefined}>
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
      {visible.length ? <div className="sw-rc-triage-items" role="group" aria-label="事项列表">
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
  </section>
}
