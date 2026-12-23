import * as React from 'react'

const states = ['normal', 'empty', 'loading', 'error'] as const
const statesWithDraft = [...states, 'draft'] as const

export const scenes = {
  normal: '正常数据', empty: '空态', loading: '加载中', error: '报错重试', draft: '未保存草稿', broken: '图片失败兜底',
} as const
export type SceneKey = keyof typeof scenes

interface PageDef {
  label: string
  /** States offered above the example. The first one is the default. */
  scenes?: readonly SceneKey[]
}

/** One entry per component. Both the standalone lab and the in-app showcase list these. */
const pages = {
  foundation: { label: '基础控件' },
  guidelines: { label: '交互规范' },
  capabilities: { label: '共享能力' },
  collection: { label: '数据集合', scenes: statesWithDraft },
  catalog: { label: '目录集合', scenes: states },
  feed: { label: '信息流与卡片', scenes: ['normal', 'empty', 'loading', 'broken'] },
  tree: { label: '层级树表', scenes: states },
  board: { label: '状态看板', scenes: states },
  gantt: { label: '甘特时间轴', scenes: states },
  metrics: { label: '指标与图表', scenes: states },
  compare: { label: '对比矩阵', scenes: states },
  triage: { label: '分栏分诊', scenes: states },
  lines: { label: '明细录入', scenes: statesWithDraft },
  graph: { label: '关系图谱', scenes: states },
  blueprint: { label: '系统蓝图', scenes: states },
  record: { label: '记录详情', scenes: statesWithDraft },
} satisfies Record<string, PageDef>
export type PageKey = keyof typeof pages

export const groups: readonly { label: string; pages: readonly PageKey[] }[] = [
  { label: '基础与规范', pages: ['foundation', 'guidelines', 'capabilities'] },
  { label: '浏览视图', pages: ['collection', 'catalog', 'feed', 'tree', 'board'] },
  { label: '计划与分析', pages: ['gantt', 'metrics', 'compare'] },
  { label: '处理与录入', pages: ['triage', 'lines'] },
  { label: '关系与详情', pages: ['graph', 'blueprint', 'record'] },
]

export const pageDef = (page: PageKey): PageDef => pages[page]
const isPage = (key: string): key is PageKey => Object.hasOwn(pages, key)

// Links shared before each component had its own entry.
const formerPages: Record<string, PageKey> = {
  'sample-a': 'collection', 'sample-b': 'board', 'sample-c': 'metrics', samples: 'collection', quote: 'lines',
}

/** The component an address names, or undefined when it names none. */
export function resolvePage(params: URLSearchParams): PageKey | undefined {
  const section = params.get('section') ?? ''
  const view = params.get('view') ?? ''
  const name = params.get('page') ?? (section === 'samples' ? view || section : section)
  const page = isPage(name) ? name : formerPages[name]
  if (view === 'tree' && (!name || page === 'collection')) return 'tree'
  if (params.get('detail') === '3col' && (!name || page === 'board')) return 'record'
  if (params.get('focus') === 'gantt' && page === 'metrics') return 'gantt'
  return page ?? (section === 'samples' ? 'collection' : undefined)
}

function resolveScene(page: PageKey, params: URLSearchParams): SceneKey {
  return pageDef(page).scenes?.find(scene => scene === params.get('scene')) ?? 'normal'
}

/* -------------------------------------------------------------------------- */
/*  Address bar                                                               */
/* -------------------------------------------------------------------------- */

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

// Passing the state on keeps the entry valid for the router of the host.
function write(method: 'pushState' | 'replaceState', url: URL) {
  if (url.href === location.href) return
  history[method](history.state, '', url)
  listeners.forEach(listener => listener())
}

function setParam(url: URL, key: string, value: string | null) {
  if (value === null) url.searchParams.delete(key)
  else url.searchParams.set(key, value)
}

function useAddress() {
  return React.useSyncExternalStore(subscribe, () => location.search + location.hash)
}

/** Parameters that describe the inside of a page. They are dropped on the way to another one. */
const pageParams = ['section', 'view', 'drawer', 'modal', 'detail', 'record', 'focus', 'scene', 'category']

export interface LinkOptions {
  scene?: SceneKey
  /** Id of an element to bring into view. */
  target?: string
  params?: Record<string, string>
}

function pageUrl(page: PageKey, { scene = 'normal', target = '', params }: LinkOptions = {}) {
  const url = new URL(location.href)
  for (const key of pageParams) url.searchParams.delete(key)
  for (const [key, value] of Object.entries({ page, ...params })) url.searchParams.set(key, value)
  if (scene !== 'normal') url.searchParams.set('scene', scene)
  url.hash = target
  return url
}

export function pageHref(page: PageKey, link?: LinkOptions) {
  const { search, hash } = pageUrl(page, link)
  return search + hash
}

/**
 * The address decides which component and scene are shown. Opening another component adds a history
 * entry. Everything else replaces the current one.
 */
export function useNavigation(fallback: PageKey) {
  const address = useAddress()
  const { page, scene, named } = React.useMemo(() => {
    const params = new URLSearchParams(location.search)
    const named = resolvePage(params)
    const page = named ?? fallback
    return { page, named, scene: named ? resolveScene(page, params) : 'normal' as const }
  }, [address, fallback])

  // Former links turn into their current form. An address that names no component is left alone.
  React.useLayoutEffect(() => {
    if (!named) return
    const url = new URL(location.href)
    const { searchParams } = url
    searchParams.set('page', named)
    searchParams.delete('section')
    if (searchParams.get('view') !== 'card') searchParams.delete('view')
    if (searchParams.get('detail') === '3col') searchParams.delete('detail')
    if (searchParams.get('focus') === 'gantt') searchParams.delete('focus')
    if (scene === 'normal') searchParams.delete('scene')
    write('replaceState', url)
  }, [address, named, scene])

  return {
    page, scene,
    open: (next: PageKey, link?: LinkOptions) => write('pushState', pageUrl(next, link)),
    setScene(next: SceneKey) {
      const url = new URL(location.href)
      for (const key of ['drawer', 'modal']) url.searchParams.delete(key)
      url.searchParams.set('page', page)
      setParam(url, 'scene', next === 'normal' ? null : next)
      write('replaceState', url)
    },
    /** State inside a page, such as an open drawer. Ignored until the address names a component. */
    getParam: (key: string) => named ? new URLSearchParams(location.search).get(key) : null,
    setParam(key: string, value: string | null) {
      if (!named && value === null) return
      const url = new URL(location.href)
      url.searchParams.set('page', page)
      setParam(url, key, value)
      write('replaceState', url)
    },
  }
}

export const densities = [{ key: 'comfortable', label: '常规' }, { key: 'compact', label: '紧凑' }] as const

/** A setting that stays the same when going back, and is written to whichever entry is current. */
export function usePreference<Key extends string>(
  name: string, items: readonly [{ key: Key }, ...{ key: Key }[]], always = false,
) {
  const read = () => items.find(item => item.key === new URLSearchParams(location.search).get(name))?.key
  const [value, setValue] = React.useState(() => read() ?? items[0].key)
  const address = useAddress()
  React.useLayoutEffect(() => {
    if (!always && value === (read() ?? items[0].key)) return
    const url = new URL(location.href)
    setParam(url, name, always || value !== items[0].key ? value : null)
    write('replaceState', url)
  }, [address, value])
  return [value, (next: Key) => setValue(next)] as const
}
