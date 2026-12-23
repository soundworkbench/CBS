import * as React from 'react'
import { ChevronRight, Loader2 } from 'lucide-react'
import { Button } from './controls'
import { AdjacentText, isCoverSize, MediaThumbnail, slotText, useMediaScope, type MediaSource } from './media-primitives'
import { useCardOpen } from './use-card-open'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Text                                                                      */
/* -------------------------------------------------------------------------- */

/** Tints what a search looked for. Takes the result of `searchTerms`. */
export function HighlightTerms({ text, terms }: { text: string; terms?: readonly string[] }) {
  const sought = (terms ?? []).filter(Boolean).sort((a, b) => b.length - a.length)
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  if (!sought.length) return <>{text}</>
  // Splitting by a group leaves the matches at the odd places.
  return <>{text.split(new RegExp(`(${sought.join('|')})`, 'giu')).map((part, index) =>
    index % 2 ? <mark key={index} className="sw-feed-mark">{part}</mark> : part)}</>
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** What a summary adds to the title. Empty when it only repeats it. */
export function distinctSummary(title: string, summary: string) {
  const text = summary.trim()
  const heading = title.trim()
  if (plain(heading).includes(plain(text))) return ''
  return heading && text.startsWith(heading) ? text.slice(heading.length).replace(/^[^\p{L}\p{N}“「《（(]+/u, '') : text
}

/* -------------------------------------------------------------------------- */
/*  FeedCard                                                                  */
/* -------------------------------------------------------------------------- */

export interface FeedRelatedItem {
  key: string
  title: string
  /** Source and time. */
  meta?: React.ReactNode
  /** Opens this very report. Without a place of its own to go to, leave it out and the title stays plain text. */
  onOpen?(): void
}

export interface FeedCardProps {
  /** Who it is about. The avatar next to it stays silent when it carries the same name. */
  identity: React.ReactNode
  avatar?: React.ReactNode
  time?: React.ReactNode
  category?: React.ReactNode
  channel?: React.ReactNode
  title: string
  /** Text is dropped or shortened where it repeats the title. */
  summary?: React.ReactNode
  summaryLines?: 1 | 2 | 3 | 4
  /** Tinted in the title and in a textual summary. */
  terms?: readonly string[]
  /** Usually a `FeedCover`. Its place closes up when it renders nothing. */
  media?: React.ReactNode
  /** One line of judgement, kept apart from what the source says. */
  annotation?: React.ReactNode
  annotationLabel?: string
  /** Reports on the same event, unfolded in place. */
  related?: readonly FeedRelatedItem[]
  /** Independent of opening the card. Usually `FeedAction` buttons. */
  actions?: React.ReactNode
  read?: boolean
  /** The record in the drawer. */
  active?: boolean
  onOpen(): void
  /** Lets a `CollectionView` return the focus here once its drawer closes. */
  recordId?: string
  headingLevel?: 2 | 3 | 4
  className?: string
}

export function FeedCard({
  identity, avatar, time, category, channel, title, summary, summaryLines = 3, terms, media, annotation,
  annotationLabel = '洞察', related = [], actions, read, active, onOpen, recordId, headingLevel = 3, className,
}: FeedCardProps) {
  const id = React.useId()
  const { opener, onClick } = useCardOpen(onOpen)
  const [expanded, setExpanded] = React.useState(false)
  const Heading = `h${headingLevel}` as 'h3'
  const text = typeof summary === 'string' ? distinctSummary(title, summary) : summary

  return <article className={cn('sw-feed-card', className)} data-slot="feed-card" aria-labelledby={id + 'title'}
    data-read={read || undefined} data-active={active || undefined} onClick={onClick}>
    {avatar && <div className="sw-feed-avatar"><AdjacentText.Provider value={slotText(identity)}>{avatar}</AdjacentText.Provider></div>}
    <div className="sw-feed-main">
      <div className="sw-feed-meta">
        <span className="sw-feed-identity">{identity}</span>
        {time && <span className="sw-feed-time">{time}</span>}
        {read && <span className="sw-feed-hidden">已读</span>}
        {(category || channel) && <span className="sw-feed-tags">
          {category && <span className="sw-feed-category">{category}</span>}
          {channel && <span className="sw-feed-channel">{channel}</span>}
        </span>}
      </div>
      <div className="sw-feed-body">
        <div className="sw-feed-text">
          <Heading className="sw-feed-title">
            <button ref={opener} id={id + 'title'} type="button" data-feed-title="" data-record-id={recordId} onClick={onOpen}>
              <HighlightTerms text={title} terms={terms} />
            </button>
          </Heading>
          {text && <div className="sw-feed-summary" style={{ WebkitLineClamp: summaryLines }}>
            {typeof text === 'string' ? <HighlightTerms text={text} terms={terms} /> : text}
          </div>}
        </div>
        {media && <div className="sw-feed-media">{media}</div>}
        <div className="sw-feed-extra">
          {annotation && <p className="sw-feed-note"><span>{annotationLabel}</span>{annotation}</p>}
          {related.length > 0 && <div className="sw-feed-related">
            <button type="button" className="sw-feed-toggle" aria-expanded={expanded} aria-controls={id + 'related'}
              onClick={() => setExpanded(!expanded)}>
              另 {related.length} 条相关<ChevronRight size={14} aria-hidden />
            </button>
            <ul id={id + 'related'} hidden={!expanded}>
              {related.map(item => <li key={item.key}>
                {item.onOpen ? <button type="button" onClick={item.onOpen}>{item.title}</button> : <span>{item.title}</span>}
                {item.meta && <span className="sw-feed-time">{item.meta}</span>}
              </li>)}
            </ul>
          </div>}
          {actions && <div className="sw-feed-actions" role="group" aria-label="操作">{actions}</div>}
        </div>
      </div>
    </div>
  </article>
}

/** The first usable cover and the number of others. One that fails gives way to the next. */
export function FeedCover({ covers, onOpen }: {
  covers: readonly MediaSource[]
  onOpen?(cover: MediaSource): void
}) {
  const nameOf = ({ media, src }: MediaSource) => media ? `media:${media.key}` : src ? `src:${src}` : ''
  const scope = useMediaScope()
  const versions = JSON.stringify(covers.map(nameOf))
  const [tried, setTried] = React.useState<{ scope: unknown; versions: string; failed: readonly string[] }>({ scope, versions, failed: [] })
  // Another login may see what this one could not, and a new version may work. Both get a fresh start.
  const current = tried.scope === scope && tried.versions === versions
  if (!current) setTried({ scope, versions, failed: [] })
  const failed = current ? tried.failed : []
  const usable = covers.filter(cover => nameOf(cover) && !failed.includes(nameOf(cover)))
  const cover = usable[0]
  if (!cover) return null
  const name = nameOf(cover)
  const others = usable.length - 1
  return <MediaThumbnail key={name} {...cover} ratio="16/10" accept={isCoverSize}
    onOpen={onOpen && (() => onOpen(cover))}
    onStatusChange={status => {
      if (status === 'failed') setTried(now => now.scope === scope && now.versions === versions ? { ...now, failed: [...now.failed, name] } : now)
    }}
    overlay={others > 0 && <span className="sw-media-more">
      <span aria-hidden>+{others}</span><span className="sw-feed-hidden">另有 {others} 张图片</span>
    </span>} />
}

export interface FeedActionProps {
  label: string
  icon: React.ReactNode
  /** Makes it a toggle. */
  pressed?: boolean
  onClick?(): void
  /** Opens in a new tab. Pass addresses the host has checked. */
  href?: string
  /** Also takes away the address, since a link cannot be disabled. */
  disabled?: boolean
}

export function FeedAction({ label, icon, pressed, onClick, href, disabled }: FeedActionProps) {
  const content = <><span className="sw-feed-icon" aria-hidden>{icon}</span><span>{label}</span></>
  return href && !disabled
    ? <a className="sw-feed-action" href={href} target="_blank" rel="noreferrer" onClick={onClick}>{content}</a>
    : <button type="button" className="sw-feed-action" aria-pressed={pressed} disabled={disabled} onClick={onClick}>{content}</button>
}

/* -------------------------------------------------------------------------- */
/*  FeedStream                                                                */
/* -------------------------------------------------------------------------- */

export type FeedMore = 'idle' | 'loading' | 'error' | 'end'
export type FeedStreamVariant = 'card' | 'flat'

/** The entry at the top of the view, and how far its upper edge is from there. */
export interface FeedAnchor {
  key: string
  offset: number
}

export interface FeedStreamProps<T> {
  /** Names the list. */
  label: string
  items: readonly T[]
  getKey(item: T): string
  renderItem(item: T): React.ReactNode
  /** The host owns the cursor, merging and retries. The stream only shows how the next batch is doing. */
  more: FeedMore
  /**
   * Called once per batch, by the button and by `autoLoad` alike. The next call follows a change of `more`, `items`
   * or `queryKey`, or the end of the promise if it returns one.
   */
  onLoadMore(): void | Promise<unknown>
  /** Names the search and filters behind `items`. A change of it starts over, even if the first entries are the same. */
  queryKey?: string
  /** Asks for the next batch a screen ahead. The button stays for the keyboard and for failures. */
  autoLoad?: boolean
  /** Where to continue after coming back. Applied once, as soon as the entry is there. */
  restore?: FeedAnchor
  /** Reports the place while scrolling. Keep it outside of the render state. */
  onAnchor?(anchor: FeedAnchor): void
  endMessage?: React.ReactNode
  errorMessage?: React.ReactNode
  /** `'card'` (default) renders independent rounded cards; `'flat'` preserves the divider-line style. */
  variant?: FeedStreamVariant
  /** Optional group label (e.g. date like "12月21日"). Consecutive items sharing a label are grouped under one header. */
  getGroupLabel?(item: T): string | null | undefined
  className?: string
}

/** The box that scrolls the list, or null for the page. */
function scrollerOf(element: Element) {
  for (let box = element.parentElement; box && box !== document.body && box !== document.documentElement; box = box.parentElement) {
    if (/^(?:auto|scroll|overlay)$/.test(getComputedStyle(box).overflowY)) return box
  }
  return null
}
const topOf = (scroller: Element | null) => scroller?.getBoundingClientRect().top ?? 0

export function FeedStream<T>({
  label, items, getKey, renderItem, more, onLoadMore, queryKey, autoLoad = false, restore, onAnchor,
  endMessage = '已显示全部', errorMessage = '没能加载更多，已有内容不受影响', variant = 'card', getGroupLabel, className,
}: FeedStreamProps<T>) {
  const list = React.useRef<HTMLOListElement>(null)
  const foot = React.useRef<HTMLDivElement>(null)
  const keys = items.map(getKey)
  const batch = JSON.stringify([queryKey, keys.length, keys[0], keys[keys.length - 1]])

  /** The batch that was asked for. Hosts may take a moment to report that they are loading. */
  const asked = React.useRef<string>()
  function requestMore() {
    if (more === 'loading' || more === 'end' || asked.current === batch) return
    asked.current = batch
    const release = () => { if (asked.current === batch) asked.current = undefined }
    try {
      const request = onLoadMore()
      if (request instanceof Promise) request.then(release, release)
    } catch (error) {
      release()
      throw error
    }
  }
  const latest = React.useRef({ requestMore, onAnchor })
  latest.current = { requestMore, onAnchor }

  /* Appending -------------------------------------------------------------- */

  const [news, setNews] = React.useState('')
  // Read before the commit, which may remove the button.
  const heldFocus = !!foot.current?.contains(document.activeElement)
  const previous = React.useRef({ more, keys, queryKey })
  React.useLayoutEffect(() => {
    const last = previous.current
    previous.current = { more, keys, queryKey }
    if (asked.current !== batch || more !== last.more && more !== 'loading') asked.current = undefined
    const settled = last.more === 'loading' && more !== 'loading' && last.queryKey === queryKey
    if (more === last.more && keys.length === last.keys.length) return
    const added = settled && more !== 'error' && last.keys.every((key, index) => key === keys[index])
      ? keys.length - last.keys.length : 0
    setNews(more === 'loading' ? '正在加载更多' : more === 'error' ? slotText(errorMessage) || '加载失败'
      // A changed query is announced by the count in the toolbar.
      : !settled ? '' : [added > 0 && `新增 ${added} 条，共 ${keys.length} 条`, more === 'end' && slotText(endMessage)].filter(Boolean).join('，'))
    // The button moves below the new entries or disappears. Reading goes on at the first of them.
    if (settled && more !== 'error' && heldFocus) {
      const row = added > 0 ? list.current?.children[last.keys.length] : undefined
      // Its title, rather than whatever comes first in the markup.
      const next = row?.querySelector<HTMLElement>('[data-feed-title], [data-record-id]') ?? row?.querySelector<HTMLElement>('button:enabled, a[href]')
      if (next) next.focus({ preventScroll: true })
      else if (more === 'end') foot.current?.focus({ preventScroll: true })
    }
  })

  React.useEffect(() => {
    if (!autoLoad || more !== 'idle' || !foot.current || typeof IntersectionObserver === 'undefined') return
    let live = true
    const observer = new IntersectionObserver(entries => {
      // A callback may already be on its way when the list moves on.
      if (!live || !entries.some(entry => entry.isIntersecting)) return
      stop()
      latest.current.requestMore()
    }, { root: scrollerOf(foot.current), rootMargin: '0px 0px 100% 0px' })
    function stop() {
      live = false
      observer.disconnect()
    }
    observer.observe(foot.current)
    return stop
  }, [autoLoad, more, batch])

  /* Place ------------------------------------------------------------------ */

  const target = React.useRef(restore)
  const wanted = target.current ? keys.indexOf(target.current.key) : -1
  React.useLayoutEffect(() => {
    const item = list.current?.children[wanted]
    if (!item || !target.current) return
    function place() {
      if (!target.current) return
      const scroller = scrollerOf(item!)
      const distance = item!.getBoundingClientRect().top - topOf(scroller) - target.current.offset
      if (Math.abs(distance) >= 1) (scroller ?? window).scrollBy({ top: distance, behavior: 'instant' })
    }
    place()
    // Others on the page scroll as they mount too, such as the views bar and the router of the host.
    let left = 2
    let frame = requestAnimationFrame(function settle() {
      place()
      if (--left) frame = requestAnimationFrame(settle)
      else target.current = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [wanted])

  React.useEffect(() => {
    // Someone who has started reading is not pulled away by an entry that turns up late.
    const settle = () => { target.current = undefined }
    const inputs = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const
    for (const input of inputs) window.addEventListener(input, settle, { once: true, passive: true })

    const box = list.current && scrollerOf(list.current)
    const source = box ?? window
    // Browsers send this once per frame at most.
    function report() {
      const rows = list.current?.children
      if (!rows?.length || !latest.current.onAnchor) return
      const edge = topOf(box)
      // The first row that reaches below the edge.
      let from = 0
      let to = rows.length - 1
      while (from < to) {
        const middle = (from + to) >> 1
        if (rows[middle]!.getBoundingClientRect().bottom > edge) to = middle
        else from = middle + 1
      }
      const key = previous.current.keys[from]
      if (key !== undefined) latest.current.onAnchor({ key, offset: rows[from]!.getBoundingClientRect().top - edge })
    }
    source.addEventListener('scroll', report, { passive: true })
    return () => {
      for (const input of inputs) window.removeEventListener(input, settle)
      source.removeEventListener('scroll', report)
    }
  }, [])

  const busy = more === 'loading'
  return <section className={cn('sw-feed', className)} data-slot="feed-stream" data-variant={variant} aria-label={label}>
    {/* Busy is the list alone. Screen readers hold back what is announced inside. */}
    <ol ref={list} role="list" aria-busy={busy}>
      {items.map((item, index) => {
        const groupLabel = getGroupLabel?.(item)
        const prevLabel = index > 0 ? getGroupLabel?.(items[index - 1]!) : undefined
        const showGroup = !!groupLabel && groupLabel !== prevLabel
        return <li key={keys[index]} data-grouped={showGroup ? 'true' : undefined}>
          {showGroup && <div className="sw-feed-date-group" data-slot="feed-date-group">{groupLabel}</div>}
          {renderItem(item)}
        </li>
      })}
    </ol>
    <div ref={foot} className="sw-feed-foot" data-more={more} tabIndex={-1}>
      {more === 'end' ? <span>{endMessage}</span> : <>
        {more === 'error' && <span>{errorMessage}</span>}
        {/* Stays the same element, so the focus survives loading and failing. */}
        <Button size="sm" variant={more === 'error' ? 'outline' : 'ghost'} aria-disabled={busy || undefined}
          onClick={requestMore}>
          {busy && <Loader2 size={14} aria-hidden />}{busy ? '正在加载…' : more === 'error' ? '重试' : '加载更多'}
        </Button>
      </>}
    </div>
    <p className="sw-feed-hidden" role="status">{news}</p>
  </section>
}
