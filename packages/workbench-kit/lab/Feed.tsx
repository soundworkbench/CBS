import * as React from 'react'
import { ComparisonMatrix } from '../src/comparison-matrix'
import {
  distinctSummary, FeedAction, FeedCard, FeedCover, FeedStream, MediaCacheProvider, MediaCardGrid, MediaThumbnail,
  QuickFilterStrip, SourceAvatar, VisualEntityCard,
  type FeedAnchor, type FeedMore, type MediaCardAppearance, type MediaSource, type QuickFilterGroup,
} from '../src/media'
import { Button, StatusPill } from '../src/patterns'
import {
  CollectionView, PropertyGrid, RelatedRecordsSection,
  type CollectionFilterDef, type CollectionFilterValues, type CollectionSortOption,
} from '../src/records'
import {
  Gavel, Globe, Link2, MessageSquare, Newspaper, Play, ShieldCheck, Star,
} from '../src/shared-icons'
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, matchesTerms, searchTerms,
} from '../src/shared-kit'
import { channels, kinds, products, productStatus, shotOf, stories, type Channel, type Product, type Story } from './feed-data'
import { brokenImage, controlledImage } from './media-art'
import { pageHref } from './navigation'
import { Choice, SampleHeader, useShowcase } from './Sample'

const channelIcons: Record<Channel, React.ReactNode> = {
  official: <Globe />, wechat: <MessageSquare />, media: <Newspaper />, video: <Play />, tender: <Gavel />, standard: <ShieldCheck />,
}

/** Number of records behind each choice, given the conditions of the other filters. */
function withCounts<T extends object>(groups: readonly QuickFilterGroup[], records: readonly T[], passes: (item: T, except: string) => boolean) {
  return groups.map((group): QuickFilterGroup => ({ ...group, options: group.options.map(option => {
    const count = records.filter(item => passes(item, group.key) && item[group.key as keyof T] === option.value).length
    return { ...option, count, disabled: count === 0 }
  }) }))
}

/** Returns the focus to whatever opened a dialog that has no trigger of its own. */
function useOpener() {
  const opener = React.useRef<Element | null>(null)
  return {
    onOpenAutoFocus: () => { opener.current = document.activeElement },
    onCloseAutoFocus(event: Event) {
      event.preventDefault()
      if (opener.current instanceof HTMLElement) opener.current.focus({ preventScroll: true })
    },
  }
}

function FullImage({ image, onClose }: { image?: MediaSource; onClose(): void }) {
  // Keeps the picture while the dialog closes.
  const last = React.useRef(image)
  const opener = useOpener()
  if (image) last.current = image
  const shown = last.current
  return <Dialog open={!!image} onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="lab-zoom" aria-describedby={undefined} {...opener}>
      <DialogHeader><DialogTitle>{shown?.media?.alt ?? shown?.alt}</DialogTitle></DialogHeader>
      {shown && <MediaThumbnail {...shown} alt="" ratio={shown.media ? '4/3' : '16/10'}
        fit={shown.media ? 'contain' : 'cover'} priority="eager" fallback="placeholder" />}
    </DialogContent>
  </Dialog>
}

/* -------------------------------------------------------------------------- */
/*  Industry feed                                                             */
/* -------------------------------------------------------------------------- */

const batch = 5
const storyFilters: CollectionFilterDef<Story>[] = [
  { key: 'kind', label: '类型', options: kinds.map(value => ({ value, label: value })) },
  { key: 'channel', label: '渠道', options: Object.entries(channels).map(([value, label]) => ({ value, label })) },
  { key: 'company', label: '主体', options: [...new Set(stories.map(story => story.company))].map(value => ({ value, label: value })) },
]
const storyChoices: QuickFilterGroup[] = [
  { key: 'kind', label: '类型', selection: 'many', options: ['新品', '标准', '招标'].map(value => ({ value, label: value })) },
  { key: 'channel', label: '渠道', selection: 'one', options: (['official', 'wechat', 'video'] as const)
    .map(value => ({ value, label: channels[value], icon: channelIcons[value] })) },
]

interface FeedState {
  search: string
  filters: CollectionFilterValues
  scope: string
  /** The query the loaded entries belong to. */
  query: string
  count: number
  status: 'ready' | 'loading' | 'error'
  /** The second batch fails once, to show the way out. */
  failed: boolean
  read: readonly string[]
  starred: readonly string[]
}
const initialFeed: FeedState = {
  search: '', filters: {}, scope: 'all', query: '', count: batch, status: 'ready', failed: false,
  read: ['S-03'], starred: ['S-02'],
}

const toggle = (list: readonly string[], id: string) => list.includes(id) ? list.filter(entry => entry !== id) : [...list, id]

function IndustryFeed({ state, setState, anchor }: {
  state: FeedState
  setState: React.Dispatch<React.SetStateAction<FeedState>>
  anchor: React.MutableRefObject<FeedAnchor | undefined>
}) {
  const { scene, getParam, setParam } = useShowcase()
  const [activeId, setActiveId] = React.useState(() => getParam('record'))
  const [image, setImage] = React.useState<MediaSource>()
  const [notice, setNotice] = React.useState('')
  const [copied, setCopied] = React.useState('')
  const { search, filters, scope, read, starred } = state
  const broken = scene === 'broken'
  const records = scene === 'normal' || broken ? stories : []

  const terms = searchTerms(search, 'allWords')
  const inScope = (story: Story, view: string) =>
    view === 'picked' ? !!story.picked : view === 'starred' ? starred.includes(story.id) : true
  const passes = (story: Story, except?: string, view = scope) => inScope(story, view)
    && matchesTerms([story.title, story.summary, story.company].join(' '), terms)
    && storyFilters.every(({ key }) => key === except || !filters[key]?.length
      || filters[key]!.includes(story[key as 'kind' | 'channel' | 'company']))
  const matched = records.filter(story => passes(story))

  // Entries loaded for another query do not count.
  const query = JSON.stringify([search.trim(), filters, scope])
  const own = state.query === query
  const count = own ? state.count : batch
  const more: FeedMore = own && state.status !== 'ready' ? state.status : count < matched.length ? 'idle' : 'end'
  const loaded = matched.slice(0, count)

  const timer = React.useRef<ReturnType<typeof setTimeout>>()
  React.useEffect(() => () => {
    clearTimeout(timer.current)
    setState(current => current.status === 'loading' ? { ...current, status: 'ready' } : current)
  }, [])
  function loadMore() {
    setState(current => ({ ...current, query, count, status: 'loading' }))
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState(current => {
      if (current.query !== query) return current
      return count > batch && !current.failed ? { ...current, status: 'error', failed: true }
        : { ...current, status: 'ready', count: count + batch }
    }), 700)
  }

  function open(id: string | null) {
    setActiveId(id)
    setParam('record', id)
    if (id) setState(current => current.read.includes(id) ? current : { ...current, read: [...current.read, id] })
  }
  const coversOf = (story: Story) => broken ? story.covers?.map(cover => ({ ...cover, src: brokenImage })) : story.covers

  return <>
    <CollectionView<Story> className="lab-feed" label="动态" manual items={loaded} totalCount={matched.length} getItemId={story => story.id}
      loading={scene === 'loading'} loadingMessage="正在读取动态…" emptyTitle="暂无动态" emptyDescription="关注公司或渠道后，新的动态会出现在这里。"
      views={[{ id: 'all', label: '全部' }, { id: 'picked', label: '精选' }, { id: 'starred', label: '收藏' }].map(view =>
        ({ ...view, count: records.filter(story => inScope(story, view.id)).length }))}
      defaultViewId={scope} savedViews={[]} onViewChange={view => setState(current => ({ ...current, scope: view.id }))}
      searchPlaceholder="搜索标题、摘要或主体，如 成像" search={search} onSearchChange={next => setState(current => ({ ...current, search: next }))}
      filters={storyFilters} filterValues={filters} onFilterValuesChange={next => setState(current => ({ ...current, filters: next }))}
      contextBar={records.length > 0 && <QuickFilterStrip groups={withCounts(storyChoices, records, passes)} value={filters}
        onChange={next => setState(current => ({ ...current, filters: next }))} />}
      modes={['cards']} activeId={activeId} onActiveIdChange={open}
      renderers={{ cards: (items, context) => <FeedStream<Story> key={query} label="行业动态" items={items} getKey={story => story.id}
        more={more} onLoadMore={loadMore} restore={anchor.current} onAnchor={next => { anchor.current = next }}
        renderItem={story => <FeedCard recordId={story.id} onOpen={() => context.onOpen(story)}
          read={read.includes(story.id)} active={context.activeId === story.id}
          avatar={<SourceAvatar name={story.company} src={story.mark && (broken ? brokenImage : story.mark)} />}
          identity={story.company} time={<time>{story.time}</time>} category={story.kind}
          channel={<span role="img" aria-label={`来自${channels[story.channel]}`} title={channels[story.channel]}>{channelIcons[story.channel]}</span>}
          title={story.title} summary={story.summary} terms={terms}
          media={story.covers && <FeedCover covers={coversOf(story)!} onOpen={setImage} />}
          annotation={story.insight}
          related={story.related?.map(entry => ({ ...entry, onOpen: () => context.onOpen(story) }))}
          actions={<>
            <FeedAction label="收藏" icon={<Star />} pressed={starred.includes(story.id)}
              onClick={() => {
                setState(current => ({ ...current, starred: toggle(current.starred, story.id) }))
                setNotice(starred.includes(story.id) ? '已取消收藏' : '已收藏')
              }} />
            <FeedAction label={copied === story.id ? '已复制' : '复制链接'} icon={<Link2 />} onClick={() => {
              const url = new URL(pageHref('feed', { params: { record: story.id } }), location.href)
              navigator.clipboard?.writeText(url.href).then(() => {
                setCopied(story.id)
                setNotice('已复制链接')
              }, () => setNotice('没能复制链接'))
            }} />
          </>} />} /> }}
      getDetailProps={story => ({ title: story.title, status: <StatusPill>{story.kind}</StatusPill> })}
      renderDetail={story => <div className="lab-stack lab-story">
        {story.covers && <div className="lab-covers">
          {coversOf(story)!.map((cover, index) => <MediaThumbnail key={index} {...cover} ratio="16/10" onOpen={() => setImage(cover)} />)}
        </div>}
        <p>{distinctSummary(story.title, story.summary)}</p>
        <p>{story.body}</p>
        <PropertyGrid title="来源" items={[
          { label: '主体', value: story.company }, { label: '渠道', value: channels[story.channel] },
          { label: '发布日期', value: story.time, tabular: true }, { label: '编号', value: story.id, mono: true },
        ]} />
        {story.related && <RelatedRecordsSection title="同一事件"
          items={story.related.map(entry => ({ id: entry.key, title: entry.title, meta: entry.meta }))} />}
      </div>} />
    <p className="sw-feed-hidden" role="status">{notice}</p>
    <FullImage image={image} onClose={() => setImage(undefined)} />
  </>
}

/* -------------------------------------------------------------------------- */
/*  Product gallery                                                           */
/* -------------------------------------------------------------------------- */

const productFilters: CollectionFilterDef<Product>[] = [
  { key: 'category', label: '品类' }, { key: 'vendor', label: '厂商' }, { key: 'status', label: '状态' },
]
const productChoices: QuickFilterGroup[] = [
  { key: 'category', label: '品类', selection: 'many', options: ['声级计', '传声器', '成像仪', '声源', '振动'].map(value => ({ value, label: value })) },
  { key: 'status', label: '状态', selection: 'one', options: [{ value: '试产', label: '试产中' }] },
]
const productSorts: CollectionSortOption<Product>[] = [{ key: 'name', label: '名称' }, { key: 'vendor', label: '厂商' }, { key: 'id', label: '型号' }]
const appearances = [{ key: 'outlined', label: '描边' }, { key: 'flat', label: '无框' }] as const
const productText = (item: Product) => [item.id, item.name, item.vendor, item.category].join(' ')
const compareLimit = 4

function ProductGallery() {
  const { scene, getParam, setParam } = useShowcase()
  const [activeId, setActiveId] = React.useState(() => getParam('record'))
  const [search, setSearch] = React.useState('')
  const [filters, setFilters] = React.useState<CollectionFilterValues>({})
  const [appearance, setAppearance] = React.useState<MediaCardAppearance>('outlined')
  const [image, setImage] = React.useState<MediaSource>()
  const [compared, setCompared] = React.useState<readonly Product[]>([])
  const compareOpener = useOpener()
  const broken = scene === 'broken'
  const records = scene === 'normal' || broken ? products : []
  const passes = (item: Product, except: string) => matchesTerms(productText(item), searchTerms(search))
    && productFilters.every(({ key }) => key === except || !filters[key]?.length
      || filters[key]!.includes(item[key as 'category' | 'vendor' | 'status']))

  const mediaOf = (item: Product) => {
    const shot = shotOf(item)
    return shot ? controlledImage(`product:${item.id}:front:${broken ? 'broken' : 'v1'}`, `${item.name} ${item.id}`, broken ? null : shot) : undefined
  }
  const pictureOf = (item: Product, zoom = true) => {
    const media = mediaOf(item)
    return <MediaThumbnail media={media} ratio="4/3" fit="contain" fallback="placeholder"
      onOpen={zoom ? () => setImage({ media }) : undefined} />
  }
  const labels = [...new Set(compared.flatMap(item => item.specs.map(spec => spec.label)))]

  return <MediaCacheProvider session="lab">
    <CollectionView<Product> label="产品" items={records} getItemId={item => item.id}
      loading={scene === 'loading'} loadingMessage="正在读取产品…" emptyTitle="暂无产品" emptyDescription="录入机型后，图片和参数会出现在这里。"
      searchPlaceholder="搜索名称、型号或厂商" getSearchText={productText} search={search} onSearchChange={setSearch}
      filters={productFilters} filterValues={filters} onFilterValuesChange={setFilters} sortOptions={productSorts}
      contextBar={records.length > 0 && <QuickFilterStrip groups={withCounts(productChoices, records, passes)} value={filters} onChange={setFilters} />}
      actions={<Choice label="卡片外观" items={appearances} value={appearance} onChange={next => setAppearance(next)} />}
      modes={['cards']} activeId={activeId} onActiveIdChange={id => { setActiveId(id); setParam('record', id) }}
      renderers={{ cards: (items, { selectedIds, onSelectedIdsChange, onOpen, activeId: current }) =>
        <MediaCardGrid<Product> label="产品图库" appearance={appearance} items={items} getKey={item => item.id}
          renderItem={item => <VisualEntityCard recordId={item.id} title={item.name} code={item.id}
            vendor={item.vendor} avatar={<SourceAvatar size={16} name={item.vendor} src={item.mark && (broken ? brokenImage : item.mark)} />}
            media={pictureOf(item)} specs={item.specs}
            status={item.status !== '在售' && <StatusPill tone={productStatus[item.status]}>{item.status}</StatusPill>}
            active={current === item.id} onOpen={() => onOpen(item)}
            selected={selectedIds.includes(item.id)} selectLabel="对比" selectDisabled={selectedIds.length >= compareLimit}
            onSelectedChange={() => onSelectedIdsChange(toggle(selectedIds, item.id))} />} /> }}
      bulkActions={items => <Button size="sm" variant="ghost" disabled={items.length < 2} onClick={() => setCompared(items)}>
        {items.length < 2 ? '再选 1 款即可对比' : '对比参数'}
      </Button>}
      getDetailProps={item => ({ title: item.name, code: item.id,
        status: <StatusPill tone={productStatus[item.status]}>{item.status}</StatusPill> })}
      renderDetail={item => <div className="lab-stack lab-story">
        {pictureOf(item, false)}
        <PropertyGrid title="产品信息" items={[{ label: '厂商', value: item.vendor }, { label: '品类', value: item.category }]} />
        <PropertyGrid title="核心参数" items={item.specs.map(({ label, value, unit }) =>
          ({ label, value: value == null || value === '—' ? null : [value, unit].filter(Boolean).join(' '), tabular: true }))} />
      </div>} />
    <Dialog open={compared.length > 0} onOpenChange={next => { if (!next) setCompared([]) }}>
      <DialogContent className="lab-compare" {...compareOpener}>
        <DialogHeader>
          <DialogTitle>对比参数</DialogTitle>
          <DialogDescription>已选 {compared.length} 款产品，最多同时对比 {compareLimit} 款。</DialogDescription>
        </DialogHeader>
        <ComparisonMatrix title="核心参数" columns={compared.map(item => ({ id: item.id, label: item.name }))}
          rows={[
            { id: 'code', label: '型号', cells: Object.fromEntries(compared.map(item => [item.id, item.id])) },
            { id: 'vendor', label: '厂商', cells: Object.fromEntries(compared.map(item => [item.id, item.vendor])) },
            ...labels.map(label => ({ id: label, label, cells: Object.fromEntries(compared.map(item => {
              const spec = item.specs.find(entry => entry.label === label)
              return [item.id, spec?.value == null || spec.value === '—' ? null : [spec.value, spec.unit].filter(Boolean).join(' ')]
            })) })),
          ]} />
      </DialogContent>
    </Dialog>
    <FullImage image={image} onClose={() => setImage(undefined)} />
  </MediaCacheProvider>
}

/* -------------------------------------------------------------------------- */

const samples = [{ key: 'feed', label: '行业动态' }, { key: 'card', label: '产品图库' }] as const

export function FeedSample() {
  const { getParam, setParam } = useShowcase()
  const [sample, setSample] = React.useState<typeof samples[number]['key']>(getParam('view') === 'card' ? 'card' : 'feed')
  // Survives a look at the gallery, so the feed comes back at the same place.
  const [feed, setFeed] = React.useState(initialFeed)
  const anchor = React.useRef<FeedAnchor>()

  return <>
    <SampleHeader title="信息流与卡片"
      description="连续阅读用信息流，看图选型用卡片。两者共用筛选、详情抽屉和可信图片。公司、机型与数据均为虚构。"
      actions={<Choice label="样例" items={samples} value={sample} onChange={next => {
        setSample(next)
        setParam('view', next === 'card' ? 'card' : null)
        setParam('record', null)
      }} />} />
    {sample === 'card' ? <ProductGallery /> : <IndustryFeed state={feed} setState={setFeed} anchor={anchor} />}
  </>
}
