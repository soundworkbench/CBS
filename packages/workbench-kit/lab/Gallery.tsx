import * as React from 'react'
import { Search, X } from '../src/shared-icons'
import { AnnotationCanvasOverlay, useAnnotations } from './Annotations'
import { CollectionSample } from './Collection'
import { FeedSample } from './Feed'
import { Foundation } from './Foundation'
import { LineItemsSample } from './LineItems'
import { MetricsSample } from './Metrics'
import { groupOfPage, groups, pageDef, pageHref, searchPages, useNavigation, type GroupDef, type PageKey } from './navigation'
import { RecordDetailSample } from './RecordDetail'
import { RelationSample } from './Relations'
import { PageLink, ShowcaseContext, useShowcase, type Showcase } from './Sample'
import { Standards } from './Standards'
import { TriageSample } from './Triage'

const content: Record<PageKey, React.ComponentType> = {
  foundation: Foundation,
  standards: Standards,
  collection: CollectionSample,
  feed: FeedSample,
  metrics: MetricsSample,
  triage: TriageSample,
  lines: LineItemsSample,
  record: RecordDetailSample,
  relations: RelationSample,
}

function Navigation({ page }: { page: PageKey }) {
  const { open } = useShowcase()
  const group = groupOfPage(page)
  const lastPageByGroup = React.useRef<Partial<Record<string, PageKey>>>({ [group.label]: page })
  const tabRefs = React.useRef<(HTMLButtonElement | null)[]>([])

  const [query, setQuery] = React.useState('')
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const searchRef = React.useRef<HTMLDivElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listboxId = React.useId()

  lastPageByGroup.current[group.label] = page

  const matches = React.useMemo(() => searchPages(query), [query])
  const trimmed = query.trim()
  const isOpen = menuOpen && trimmed.length > 0
  const boundedIndex = matches.length > 0 ? Math.min(activeIndex, matches.length - 1) : 0
  const activeOptionId = isOpen && matches[boundedIndex] ? `${listboxId}-${matches[boundedIndex].page}` : undefined

  React.useEffect(() => {
    if (!isOpen) return
    const handlePointerDown = (event: MouseEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => document.removeEventListener('mousedown', handlePointerDown)
  }, [isOpen])

  function selectGroup(entry: GroupDef) {
    if (entry.label === group.label) return
    const remembered = lastPageByGroup.current[entry.label]
    const target = remembered && entry.pages.includes(remembered) ? remembered : entry.pages[0]
    if (target) open(target)
  }

  function handleTabKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? groups.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + groups.length) % groups.length
    tabRefs.current[nextIndex]?.focus()
    const nextGroup = groups[nextIndex]
    if (nextGroup) selectGroup(nextGroup)
  }

  function selectResult(target: PageKey) {
    setQuery('')
    setMenuOpen(false)
    setActiveIndex(0)
    open(target)
  }

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape') {
      if (query || menuOpen) {
        event.preventDefault()
        setQuery('')
        setMenuOpen(false)
        setActiveIndex(0)
      }
      return
    }
    if (!isOpen) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (matches.length > 0) setActiveIndex(current => (current + 1) % matches.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (matches.length > 0) setActiveIndex(current => (current - 1 + matches.length) % matches.length)
    } else if (event.key === 'Enter') {
      const picked = matches[boundedIndex]
      if (picked) {
        event.preventDefault()
        selectResult(picked.page)
      }
    }
  }

  return <nav className="lab-topnav" aria-label="设计系统">
    <div className="lab-topnav-primary">
      <div className="lab-tabs" role="tablist" aria-label="组件分类">
        {groups.map((entry, index) => {
          const active = entry.label === group.label
          return <button
            key={entry.label}
            ref={node => { tabRefs.current[index] = node }}
            type="button"
            role="tab"
            className="lab-tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={() => selectGroup(entry)}
            onKeyDown={event => handleTabKeyDown(event, index)}
          >
            {entry.label}
          </button>
        })}
      </div>
      <div className="lab-search" ref={searchRef}>
        <Search className="lab-search-icon" size={14} aria-hidden />
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          className="lab-search-input"
          aria-label="筛选组件"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          placeholder="筛选组件…"
          value={query}
          onChange={event => {
            setQuery(event.target.value)
            setMenuOpen(true)
            setActiveIndex(0)
          }}
          onFocus={() => { if (trimmed.length > 0) setMenuOpen(true) }}
          onKeyDown={handleSearchKeyDown}
        />
        {query && <button
          type="button"
          className="lab-search-clear"
          aria-label="清空筛选"
          onClick={() => {
            setQuery('')
            setMenuOpen(false)
            setActiveIndex(0)
            inputRef.current?.focus()
          }}
        >
          <X size={13} aria-hidden />
        </button>}
        {isOpen && <div id={listboxId} role="listbox" aria-label="匹配组件" className="lab-search-results">
          {matches.length > 0 ? matches.map((item, index) => <button
            key={item.page}
            id={`${listboxId}-${item.page}`}
            type="button"
            role="option"
            aria-selected={index === boundedIndex}
            className="lab-search-option"
            data-active={index === boundedIndex || undefined}
            onMouseEnter={() => setActiveIndex(index)}
            onMouseDown={event => event.preventDefault()}
            onClick={() => selectResult(item.page)}
          >
            <span className="lab-search-option-label">{item.label}</span>
            <span className="lab-search-option-group">{item.groupLabel}</span>
          </button>) : <div className="lab-search-empty" role="status">未找到匹配组件</div>}
        </div>}
      </div>
    </div>
    <div className="lab-topnav-secondary">
      <ul className="lab-subnav" aria-label={group.label}>
        {group.pages.map(key => <li key={key}>
          <PageLink page={key} aria-current={key === page ? 'page' : undefined}>
            {pageDef(key).label}
          </PageLink>
        </li>)}
      </ul>
    </div>
  </nav>
}

const TEMPLATE_PAGES: readonly { key: PageKey; label: string }[] = [
  { key: 'record', label: '记录详情' },
  { key: 'triage', label: '分栏分诊' },
  { key: 'lines', label: '明细录入' },
  { key: 'relations', label: '关系与蓝图' },
]
const TEMPLATE_PAGE_SET = new Set<PageKey>(TEMPLATE_PAGES.map(item => item.key))

function TemplateTabs({ page }: { page: PageKey }) {
  const { open } = useShowcase()
  const tabRefs = React.useRef<(HTMLButtonElement | null)[]>([])

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? TEMPLATE_PAGES.length - 1
        : (index + (event.key === 'ArrowRight' ? 1 : -1) + TEMPLATE_PAGES.length) % TEMPLATE_PAGES.length
    tabRefs.current[nextIndex]?.focus()
    const nextItem = TEMPLATE_PAGES[nextIndex]
    if (nextItem) open(nextItem.key)
  }

  return <div className="sw-showcase-template-tabs" role="tablist" aria-label="页面样板">
    {TEMPLATE_PAGES.map((item, index) => {
      const active = item.key === page
      return <button
        key={item.key}
        ref={node => { tabRefs.current[index] = node }}
        type="button"
        role="tab"
        className="sw-showcase-template-tab"
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        onClick={() => open(item.key)}
        onKeyDown={event => handleKeyDown(event, index)}
      >
        {item.label}
      </button>
    })}
  </div>
}

/** Navigation and examples, shared by the standalone lab and the in-app showcase. */
export function Gallery({ initialPage = 'foundation', standalone = false, embedded = false }: {
  initialPage?: PageKey
  standalone?: boolean
  embedded?: boolean
}) {
  const { page, scene: chosen, open, setScene, getParam, setParam } = useNavigation(initialPage)
  const annotations = useAnnotations()
  const [retrying, setRetrying] = React.useState(false)
  const scene = retrying ? 'loading' : chosen
  const frame = React.useRef<HTMLDivElement>(null)
  const main = React.useRef<HTMLElement>(null)
  const opened = React.useRef(false)
  const Content = content[page]
  const target = location.hash

  React.useEffect(() => {
    if (!retrying) return
    const timer = setTimeout(() => {
      setRetrying(false)
      setScene('normal')
    }, 800)
    return () => clearTimeout(timer)
  }, [retrying])
  React.useEffect(() => setRetrying(false), [page, chosen])

  React.useEffect(() => {
    const element = target && document.getElementById(target.slice(1))
    if (element && main.current?.contains(element)) {
      element.scrollIntoView({ block: 'start' })
      element.focus({ preventScroll: true })
    } else if (opened.current) {
      // Start a page opened from far down at its top. Going back is up to the browser.
      if (frame.current!.getBoundingClientRect().top < 0) frame.current!.scrollIntoView({ block: 'start' })
      // A link inside the previous page has gone, and the focus with it.
      if (document.activeElement === document.body) main.current?.focus({ preventScroll: true })
    }
    opened.current = false
  }, [page, target])

  const openPage = React.useCallback((next: PageKey, link?: Parameters<typeof open>[1]) => {
    if (next === page && !link) return
    opened.current = pageHref(next, link) !== location.search + location.hash
    open(next, link)
  }, [open, page])

  React.useEffect(() => {
    annotations?.syncNavigation(page, openPage)
  }, [annotations, page, openPage])

  const showcase: Showcase = {
    page, standalone, embedded, scene, setScene, getParam, setParam,
    retry: () => setRetrying(true),
    open: openPage,
  }
  const Main = standalone ? 'main' : 'div'

  return <ShowcaseContext.Provider value={showcase}>
    <div className="lab-frame" ref={frame}>
      {embedded ? (TEMPLATE_PAGE_SET.has(page) ? <TemplateTabs page={page} /> : null) : <Navigation page={page} />}
      <div className="sw-ann-stage">
        <Main className="lab-content" id="lab-content" tabIndex={-1} ref={main as React.Ref<never>}>
          {/* Each scene starts afresh, so an example can take its data from the scene it mounts with. */}
          <Content key={page + ':' + scene} />
        </Main>
        <AnnotationCanvasOverlay page={page} canvasRef={main} />
      </div>
    </div>
  </ShowcaseContext.Provider>
}
