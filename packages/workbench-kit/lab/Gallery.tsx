import * as React from 'react'
import { ChevronDown } from '../src/shared-icons'
import { BlueprintSample } from './Blueprint'
import { BoardSample } from './Board'
import { CatalogSample } from './Catalog'
import { CollectionSample } from './Collection'
import { ComparisonSample } from './Comparison'
import { FeedSample } from './Feed'
import { Foundation } from './Foundation'
import { HierarchySample } from './Hierarchy'
import { LineItemsSample } from './LineItems'
import { MetricsSample } from './Metrics'
import { groups, pageDef, pageHref, useNavigation, type PageKey } from './navigation'
import { RelationSample } from './Relations'
import { PageLink, ShowcaseContext, type Showcase } from './Sample'
import { Capabilities, Guidelines } from './Standards'
import { TimelineSample } from './Timeline'
import { TriageSample } from './Triage'

const content: Record<PageKey, React.ComponentType> = {
  foundation: Foundation, guidelines: Guidelines, capabilities: Capabilities,
  collection: CollectionSample, catalog: CatalogSample, feed: FeedSample, tree: HierarchySample, board: BoardSample,
  gantt: TimelineSample, metrics: MetricsSample, compare: ComparisonSample,
  triage: TriageSample, lines: LineItemsSample,
  graph: RelationSample, blueprint: BlueprintSample,
  // The detail belongs to a record on the board, so both share its records.
  record: BoardSample,
}

function Navigation({ page }: { page: PageKey }) {
  const [open, setOpen] = React.useState(false)
  const listId = React.useId()
  const toggle = React.useRef<HTMLButtonElement>(null)
  const group = groups.find(entry => entry.pages.includes(page))!

  return <nav className="lab-nav" aria-label="设计组件" data-open={open || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return
      setOpen(false)
      toggle.current?.focus()
    }}>
    {/* Shown only where the list does not fit beside the content. */}
    <button ref={toggle} type="button" className="lab-nav-toggle" aria-expanded={open} aria-controls={listId}
      onClick={() => setOpen(!open)}>
      <span><span className="lab-note">{group.label}</span> {pageDef(page).label}</span>
      <ChevronDown size={16} aria-hidden />
    </button>
    <div id={listId} className="lab-nav-list">
      {groups.map(({ label, pages }, index) => <div key={label}>
        <p id={listId + index}>{label}</p>
        <ul aria-labelledby={listId + index}>
          {pages.map(key => <li key={key}>
            <PageLink page={key} aria-current={key === page ? 'page' : undefined} onClick={() => setOpen(false)}>
              {pageDef(key).label}
            </PageLink>
          </li>)}
        </ul>
      </div>)}
    </div>
  </nav>
}

/** Navigation and examples, shared by the standalone lab and the in-app showcase. */
export function Gallery({ initialPage = 'foundation', standalone = false }: {
  initialPage?: PageKey
  standalone?: boolean
}) {
  const { page, scene: chosen, open, setScene, getParam, setParam } = useNavigation(initialPage)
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

  const showcase: Showcase = {
    page, standalone, scene, setScene, getParam, setParam,
    retry: () => setRetrying(true),
    open(next, link) {
      if (next === page && !link) return
      opened.current = pageHref(next, link) !== location.search + location.hash
      open(next, link)
    },
  }
  const Main = standalone ? 'main' : 'div'

  return <ShowcaseContext.Provider value={showcase}>
    <div className="lab-frame" ref={frame}>
      <div className="lab-columns">
        <Navigation page={page} />
        <Main className="lab-content" id="lab-content" tabIndex={-1} ref={main as React.Ref<never>}>
          {/* Each scene starts afresh, so an example can take its data from the scene it mounts with. */}
          <Content key={(page === 'record' ? 'board' : page) + ':' + scene} />
        </Main>
      </div>
    </div>
  </ShowcaseContext.Provider>
}
