import * as React from 'react'
import { ComparisonMatrix } from '../src/comparison-matrix'
import {
  distinctSummary, FeedAction, FeedCard, FeedCover, FeedFilterRail, FeedLayout, FeedStream, formatSpec, MediaCacheProvider, MediaCardGrid, MediaThumbnail,
  QuickFilterStrip, settleQuickFilters, SourceAvatar, VisualEntityCard,
  type FeedActiveFilter, type FeedAnchor, type FeedFilterGroup, type FeedMore, type MediaCardAppearance, type MediaSource, type QuickFilterGroup,
} from '../src/media'
import { Alert, AlertDescription, Button, DetailDrawer, Input, StatusPill, WorkbenchEmpty, WorkbenchLoading } from '../src/patterns'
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
import { channels, products, productStatus, shotOf, stories, type Channel, type Product, type Report, type Story } from './feed-data'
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

/** The record named in the address does not exist, or no longer. */
function MissingRecord({ id, noun, onDismiss }: { id: string; noun: string; onDismiss(): void }) {
  return <Alert className="lab-missing" role="status">
    <AlertDescription>没有找到编号为 {id} 的{noun}，它可能已被移除。</AlertDescription>
    <Button size="sm" variant="outline" onClick={onDismiss}>查看全部{noun}</Button>
  </Alert>
}

/** For pages without access to the clipboard. */
function CopyByHand({ address, onClose }: { address?: string; onClose(): void }) {
  const last = React.useRef(address)
  const field = React.useRef<HTMLInputElement>(null)
  const opener = useOpener()
  if (address) last.current = address
  return <Dialog open={!!address} onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="lab-copy" {...opener} onOpenAutoFocus={(event: Event) => {
      opener.onOpenAutoFocus()
      event.preventDefault()
      field.current?.select()
    }}>
      <DialogHeader>
        <DialogTitle>复制链接</DialogTitle>
        <DialogDescription>浏览器没有开放剪贴板，请手动复制下面的地址。</DialogDescription>
      </DialogHeader>
      <Input ref={field} readOnly aria-label="链接地址" value={last.current ?? ''} onFocus={event => event.currentTarget.select()} />
    </DialogContent>
  </Dialog>
}

function RelatedReport({ report, onClose }: { report?: Report; onClose(): void }) {
  const last = React.useRef(report)
  const opener = useOpener()
  if (report) last.current = report
  const shown = last.current
  return <Dialog open={!!report} onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="lab-report" {...opener}>
      <DialogHeader>
        <DialogTitle>{shown?.title}</DialogTitle>
        <DialogDescription>{shown?.source} · {shown?.time}</DialogDescription>
      </DialogHeader>
      <p>{shown?.body}</p>
    </DialogContent>
  </Dialog>
}

/* -------------------------------------------------------------------------- */
/*  Industry feed                                                             */
/* -------------------------------------------------------------------------- */

const batch = 5
const storyFilterKeys = ['kind', 'channel', 'company'] as const
const storyCompanies = [...new Set(stories.map(story => story.company))]
const storyKindSections = [
  { label: '产品与技术', values: ['新品', '应用'] as const },
  { label: '市场与规范', values: ['标准', '招标', '经营'] as const },
] as const
const channelKeys = Object.keys(channels) as Channel[]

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
const queryOf = ({ search, filters, scope }: Pick<FeedState, 'search' | 'filters' | 'scope'>) =>
  JSON.stringify([search.trim(), filters, scope])

/** A shared address may name an entry of a later batch. Everything up to it is loaded, and it counts as read. */
function initialFeed(record: string | null): FeedState {
  const blank = { search: '', filters: {}, scope: 'all' }
  const index = stories.findIndex(story => story.id === record)
  return {
    ...blank, query: queryOf(blank), count: Math.max(1, Math.ceil((index + 1) / batch)) * batch, status: 'ready', failed: false,
    read: ['S-03', ...(record && index >= 0 ? [record] : [])], starred: ['S-02'],
  }
}

const toggle = (list: readonly string[], id: string) => list.includes(id) ? list.filter(entry => entry !== id) : [...list, id]

function IndustryFeed({ state, setState, anchor }: {
  state: FeedState
  setState: React.Dispatch<React.SetStateAction<FeedState>>
  anchor: React.MutableRefObject<FeedAnchor & { query: string } | undefined>
}) {
  const { scene, getParam, setParam } = useShowcase()
  const [activeId, setActiveId] = React.useState(() => getParam('record'))
  const [image, setImage] = React.useState<MediaSource>()
  const [notice, setNotice] = React.useState('')
  const [copied, setCopied] = React.useState('')
  const [address, setAddress] = React.useState<string>()
  const [report, setReport] = React.useState<Report>()
  const { search, filters, scope, read, starred } = state
  const broken = scene === 'broken'
  const records = scene === 'normal' || broken ? stories : []

  const terms = searchTerms(search, 'allWords')
  const inScope = (story: Story, view: string) =>
    view === 'picked' ? !!story.picked : view === 'starred' ? starred.includes(story.id) : true
  const passes = (story: Story, except?: string, view = scope) => inScope(story, view)
    && matchesTerms([story.title, story.summary, story.company].join(' '), terms)
    && storyFilterKeys.every(key => key === except || !filters[key]?.length
      || filters[key]!.includes(story[key]))
  const matched = records.filter(story => passes(story))

  // Entries loaded for another query do not count.
  const query = queryOf(state)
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
  const setFilters = (next: CollectionFilterValues) =>
    setState(current => ({ ...current, filters: next }))
  const resetFilters = () =>
    setState(current => ({ ...current, search: '', filters: {} }))
  function copy(id: string) {
    const { href } = new URL(pageHref('feed', { scene, params: { record: id } }), location.href)
    const byHand = () => setAddress(href)
    if (!navigator.clipboard) return byHand()
    navigator.clipboard.writeText(href).then(() => {
      setCopied(id)
      setNotice('已复制链接')
    }, byHand)
  }
  const missing = scene !== 'loading' && activeId && !records.some(story => story.id === activeId) ? activeId : undefined
  const coversOf = (story: Story) => broken ? story.covers?.map(cover => ({ ...cover, src: brokenImage })) : story.covers

  const railGroups: FeedFilterGroup[] = [
    {
      key: 'channel',
      label: '来源渠道',
      selection: 'many',
      collapseAt: 0,
      options: channelKeys.map(value => ({
        value,
        label: channels[value],
        icon: channelIcons[value],
        count: records.filter(story => passes(story, 'channel') && story.channel === value).length,
      })),
    },
    {
      key: 'kind',
      label: '资讯类型',
      selection: 'many',
      collapseAt: 0,
      sections: storyKindSections.map(section => ({
        label: section.label,
        options: section.values.map(value => ({
          value,
          label: value,
          count: records.filter(story => passes(story, 'kind') && story.kind === value).length,
        })),
      })),
    },
    {
      key: 'company',
      label: '关联主体',
      selection: 'many',
      collapseAt: 6,
      options: storyCompanies.map(value => ({
        value,
        label: value,
        count: records.filter(story => passes(story, 'company') && story.company === value).length,
      })),
    },
  ]

  const activeFilters: FeedActiveFilter[] = []
  if (search.trim()) {
    activeFilters.push({
      key: 'search',
      label: `搜索：${search.trim()}`,
      onRemove: () => setState(current => ({ ...current, search: '' })),
    })
  }
  const groupLabels: Record<typeof storyFilterKeys[number], string> = { kind: '类型', channel: '渠道', company: '主体' }
  for (const key of storyFilterKeys) {
    for (const val of filters[key] ?? []) {
      const display = key === 'channel' ? channels[val as Channel] ?? val : val
      activeFilters.push({
        key: `${key}:${val}`,
        label: `${groupLabels[key]}：${display}`,
        onRemove: () => {
          const nextValues = (filters[key] ?? []).filter(entry => entry !== val)
          const { [key]: _removed, ...rest } = filters
          setFilters(nextValues.length ? { ...rest, [key]: nextValues } : rest)
        },
      })
    }
  }

  const activeIndex = activeId ? matched.findIndex(story => story.id === activeId) : -1
  const activeStory = activeId ? (matched[activeIndex] ?? records.find(story => story.id === activeId)) : undefined
  const pickedCount = records.filter(story => story.picked).length
  const insightCount = records.filter(story => !!story.insight).length

  const feedViews = [
    { id: 'all', label: '全部', count: records.filter(story => inScope(story, 'all')).length },
    { id: 'picked', label: '精选', count: records.filter(story => inScope(story, 'picked')).length },
    { id: 'starred', label: '收藏', count: records.filter(story => inScope(story, 'starred')).length },
  ]

  const digestCard = records.length > 0 ? <section className="lab-feed-digest" aria-label="今日要点">
    <h3>今日要点</h3>
    <p>本期收录 {records.length} 条行业动态，其中精选 {pickedCount} 条、含研判洞察 {insightCount} 条。</p>
    <ul>
      <li>声学成像仪向工业巡检与变电站带电检测加速渗透</li>
      <li>声级计低频检定与职业噪声测量标准进入修订窗口</li>
    </ul>
  </section> : undefined

  return <>
    {missing && <MissingRecord id={missing} noun="动态" onDismiss={() => open(null)} />}
    <FeedLayout
      className="lab-feed-layout"
      views={feedViews}
      activeView={scope}
      onViewChange={viewId => setState(current => ({ ...current, scope: viewId }))}
      activeFilters={activeFilters}
      onClearAllFilters={resetFilters}
      rail={<FeedFilterRail
        totalCount={matched.length}
        search={search}
        onSearchChange={next => setState(current => ({ ...current, search: next }))}
        searchPlaceholder="搜索标题、摘要或主体，如 成像"
        groups={railGroups}
        value={filters}
        onChange={setFilters}
        onReset={resetFilters}
        railBottom={digestCard}
      />}
    >
      {scene === 'loading' ? <WorkbenchLoading message="正在读取动态…" />
        : loaded.length === 0 ? <WorkbenchEmpty message={<div className="lab-feed-empty">
          <strong>{activeFilters.length > 0 ? '没有匹配的记录' : '暂无动态'}</strong>
          <p>{activeFilters.length > 0 ? '尝试放宽右侧筛选条件或清空搜索关键词。' : '关注公司或渠道后，新的动态会出现在这里。'}</p>
          {activeFilters.length > 0 && <Button size="sm" variant="outline" onClick={resetFilters}>重置筛选</Button>}
        </div>} />
          : <FeedStream<Story> key={query} label="行业动态" variant="card" items={loaded} getKey={story => story.id}
            getGroupLabel={story => story.time}
            more={more} onLoadMore={loadMore} queryKey={query}
            restore={anchor.current?.query === query ? anchor.current : undefined} onAnchor={next => { anchor.current = { ...next, query } }}
            renderItem={story => <FeedCard recordId={story.id} onOpen={() => open(story.id)}
              read={read.includes(story.id)} active={activeId === story.id}
              avatar={<SourceAvatar name={story.company} src={story.mark && (broken ? brokenImage : story.mark)} />}
              identity={story.company} time={<time>{story.time}</time>} category={story.kind}
              channel={<span role="img" aria-label={`来自${channels[story.channel]}`} title={channels[story.channel]}>{channelIcons[story.channel]}</span>}
              title={story.title} summary={story.summary} terms={terms}
              media={story.covers && <FeedCover covers={coversOf(story)!} onOpen={setImage} />}
              annotation={story.insight}
              related={story.related?.map(entry => ({ key: entry.key, title: entry.title, meta: `${entry.source} · ${entry.time}`, onOpen: () => setReport(entry) }))}
              actions={<>
                <FeedAction label="收藏" icon={<Star />} pressed={starred.includes(story.id)}
                  onClick={() => {
                    setState(current => ({ ...current, starred: toggle(current.starred, story.id) }))
                    setNotice(starred.includes(story.id) ? '已取消收藏' : '已收藏')
                  }} />
                <FeedAction label={copied === story.id ? '已复制' : '复制链接'} icon={<Link2 />} onClick={() => copy(story.id)} />
              </>} />} />}
    </FeedLayout>
    <DetailDrawer
      open={!!activeStory}
      onOpenChange={next => { if (!next) open(null) }}
      title={activeStory?.title ?? ''}
      status={activeStory ? <StatusPill>{activeStory.kind}</StatusPill> : undefined}
      recordKey={activeStory?.id}
      position={activeIndex >= 0 ? { current: activeIndex + 1, total: matched.length } : undefined}
      onPrev={activeIndex > 0 ? () => open(matched[activeIndex - 1]!.id) : undefined}
      onNext={activeIndex >= 0 && activeIndex < matched.length - 1 ? () => open(matched[activeIndex + 1]!.id) : undefined}
      returnFocus={() => activeId ? document.querySelector<HTMLElement>(`[data-record-id="${CSS.escape(activeId)}"]`) : null}
    >
      {activeStory && <div className="lab-stack lab-story">
        {activeStory.covers && <div className="lab-covers">
          {coversOf(activeStory)!.map((cover, index) => <MediaThumbnail key={index} {...cover} ratio="16/10" onOpen={() => setImage(cover)} />)}
        </div>}
        <p>{distinctSummary(activeStory.title, activeStory.summary)}</p>
        <p>{activeStory.body}</p>
        <PropertyGrid title="来源" items={[
          { label: '主体', value: activeStory.company }, { label: '渠道', value: channels[activeStory.channel] },
          { label: '发布日期', value: activeStory.time, tabular: true }, { label: '编号', value: activeStory.id, mono: true },
        ]} />
        {activeStory.related && <RelatedRecordsSection title="同一事件"
          items={activeStory.related.map(entry => ({ id: entry.key, title: entry.title, meta: `${entry.source} · ${entry.time}`, onClick: () => setReport(entry) }))} />}
      </div>}
    </DetailDrawer>
    <p className="sw-feed-hidden" role="status">{notice}</p>
    <RelatedReport report={report} onClose={() => setReport(undefined)} />
    <CopyByHand address={address} onClose={() => setAddress(undefined)} />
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
  const setSettledFilters = (next: CollectionFilterValues) => setFilters(current => settleQuickFilters(productChoices, current, next))
  const show = (id: string | null) => {
    setActiveId(id)
    setParam('record', id)
  }
  const missing = scene !== 'loading' && activeId && !records.some(item => item.id === activeId) ? activeId : undefined
  const figures = new Map(compared.flatMap(item => item.specs.map(spec => [spec.id, spec.label])))

  return <MediaCacheProvider session="lab">
    {missing && <MissingRecord id={missing} noun="产品" onDismiss={() => show(null)} />}
    <CollectionView<Product> label="产品" items={records} getItemId={item => item.id}
      loading={scene === 'loading'} loadingMessage="正在读取产品…" emptyTitle="暂无产品" emptyDescription="录入机型后，图片和参数会出现在这里。"
      searchPlaceholder="搜索名称、型号或厂商" getSearchText={productText} search={search} onSearchChange={setSearch}
      filters={productFilters} filterValues={filters} onFilterValuesChange={setSettledFilters} sortOptions={productSorts}
      contextBar={records.length > 0 && <QuickFilterStrip groups={withCounts(productChoices, records, passes)} value={filters}
        onChange={setSettledFilters} />}
      actions={<Choice label="卡片外观" items={appearances} value={appearance} onChange={next => setAppearance(next)} />}
      modes={['cards']} activeId={activeId} onActiveIdChange={show}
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
        <PropertyGrid title="核心参数" items={item.specs.map(spec => ({ label: spec.label, value: formatSpec(spec), tabular: true }))} />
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
            ...[...figures].map(([id, label]) => ({ id, label, cells: Object.fromEntries(compared.map(item => {
              const spec = item.specs.find(entry => entry.id === id)
              return [item.id, spec ? formatSpec(spec) : null]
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
  const [feed, setFeed] = React.useState(() => initialFeed(sample === 'feed' ? getParam('record') : null))
  const anchor = React.useRef<FeedAnchor & { query: string }>()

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
