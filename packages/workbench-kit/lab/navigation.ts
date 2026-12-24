import * as React from 'react'

const states = ['normal', 'empty', 'loading', 'error'] as const
const statesWithDraft = [...states, 'draft'] as const

export const scenes = {
  normal: '正常数据', empty: '空态', loading: '加载中', error: '报错重试', draft: '未保存草稿', broken: '图片失败兜底',
} as const
export type SceneKey = keyof typeof scenes

interface PageDef {
  label: string
  /** Keywords for quick cross-group filtering in the top navigation bar. */
  keywords?: readonly string[]
  /** States offered above the example. The first one is the default. */
  scenes?: readonly SceneKey[]
}

/** One entry per component. Both the standalone lab and the in-app showcase list these. */
const pages = {
  foundation: {
    label: '基础控件',
    keywords: [
      '按钮', '输入框', '徽标', '标签', '弹窗', '抽屉', '表单', '下拉', '提示',
      '步骤条', '阶段', '时间线', 'button', 'input', 'badge', 'dialog', 'drawer', 'form', 'statuspill', 'stepper', 'timeline',
    ],
  },
  standards: {
    label: '设计总览与规范',
    keywords: [
      '设计系统', '设计总览', '规范与能力', '开源', '技术底座', '四层表面', '去套框',
      '设计令牌', '令牌', '字号', '密度', '动效', '圆角', '跨项目', '接入指南', '独立应用',
      '体验铁律', '交互规范', '共享能力', '红线', '规范', '无障碍', '键盘', '间距', '焦点',
      '能力', '导出', '复用', '权限', '共享', 'cbs', 'token', 'tokens', 'a11y',
      'standards', 'overview', 'rules', 'guidelines', 'capabilities', 'shared',
    ],
  },
  collection: {
    label: '数据视图',
    keywords: [
      '数据集合', '列表', '卡片', '树表', '看板', '甘特', '目录',
      '表格', '筛选', '批量', '台账', '分页', '分类', '树', '层级', '物料', 'bom',
      '状态看板', '签核', '评审', '泳道', '拖拽', '状态', '甘特图', '排期', '时间轴', '关键路径', '里程碑', '依赖',
      '零件', '侧栏', 'table', 'list', 'grid', 'ledger', 'catalog', 'category', 'tree', 'treegrid', 'hierarchy',
      'kanban', 'stage', 'gantt', 'timeline', 'roadmap', 'cpm',
    ],
    scenes: statesWithDraft,
  },
  feed: {
    label: '信息流',
    keywords: ['动态', '图片', '媒体', '画廊', '信息流', '阅读流', '筛选栏', 'feed', 'media', 'gallery'],
    scenes: ['normal', 'empty', 'loading', 'broken'],
  },
  metrics: {
    label: '指标与对比',
    keywords: [
      '指标', '图表', '趋势', '统计', '热力图', '对比', '矩阵', '差异', '参数', '横评',
      'kpi', '柱状图', '折线图', 'chart', 'analytics', 'stat', 'diff', 'matrix', 'compare',
    ],
    scenes: states,
  },
  triage: {
    label: '分栏分诊',
    keywords: ['分诊', '待办', '收件箱', '分栏', '审批', '处理', 'inbox', 'split'],
    scenes: states,
  },
  lines: {
    label: '明细录入',
    keywords: ['明细', '报价', '录入', '行项目', '计算', '草稿', 'quote', 'lineitems', 'editable'],
    scenes: statesWithDraft,
  },
  record: {
    label: '记录详情',
    keywords: ['详情', '记录', '三栏', '跟进', '活动', '评论', '附件', 'detail', 'activity'],
    scenes: statesWithDraft,
  },
  relations: {
    label: '关系与蓝图',
    keywords: [
      '关系', '图谱', '拓扑', '连线', '节点', '模组', '蓝图', '架构', '系统', '全景',
      'relation', 'network', 'graph', 'blueprint', 'architecture',
    ],
    scenes: states,
  },
} satisfies Record<string, PageDef>
export type PageKey = keyof typeof pages

export interface GroupDef {
  label: string
  pages: readonly PageKey[]
}

export const groups: readonly GroupDef[] = [
  { label: '基础与规范', pages: ['foundation', 'standards'] },
  { label: '浏览与分析', pages: ['collection', 'feed', 'metrics'] },
  { label: '操作与详情', pages: ['triage', 'lines', 'record', 'relations'] },
]

export const pageDef = (page: PageKey): PageDef => pages[page]
export const groupOfPage = (page: PageKey): GroupDef => groups.find(entry => entry.pages.includes(page))!

export interface SearchMatch {
  page: PageKey
  label: string
  groupLabel: string
}

/** Matches components across all groups by label, key, group name, or keywords. */
export function searchPages(query: string): SearchMatch[] {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []
  const results: SearchMatch[] = []
  for (const group of groups) {
    for (const page of group.pages) {
      const def = pages[page]
      const haystack = [page, def.label, group.label, ...(def.keywords ?? [])].join(' ').toLowerCase()
      if (tokens.every(token => haystack.includes(token))) {
        results.push({ page, label: def.label, groupLabel: group.label })
      }
    }
  }
  return results
}
const isPage = (key: string): key is PageKey => Object.hasOwn(pages, key)

// Links shared before the 3-group / 9-item consolidation.
const formerPages: Record<string, PageKey> = {
  'sample-a': 'collection',
  'sample-b': 'collection',
  'sample-c': 'metrics',
  samples: 'collection',
  quote: 'lines',
  catalog: 'collection',
  tree: 'collection',
  board: 'collection',
  gantt: 'collection',
  guidelines: 'standards',
  capabilities: 'standards',
  compare: 'metrics',
  graph: 'relations',
  blueprint: 'relations',
}

export type CollectionRouteView = 'list' | 'card' | 'tree' | 'board' | 'gantt' | 'catalog'

/** Derives the collection mode or catalog layout implied by current or legacy URL params. */
export function resolveCollectionView(params: URLSearchParams): CollectionRouteView {
  const rawPage = params.get('page') ?? ''
  const rawSection = params.get('section') ?? ''
  const rawView = params.get('view') ?? ''
  const rawFocus = params.get('focus') ?? ''
  if (rawPage === 'catalog' || rawSection === 'catalog' || rawView === 'catalog') return 'catalog'
  if (rawPage === 'tree' || rawSection === 'tree' || rawView === 'tree') return 'tree'
  if (rawPage === 'board' || rawSection === 'board' || rawPage === 'sample-b' || rawView === 'board') return 'board'
  if (rawPage === 'gantt' || rawSection === 'gantt' || rawFocus === 'gantt' || rawView === 'gantt') return 'gantt'
  if (rawView === 'card') return 'card'
  return 'list'
}

/** The component an address names, or undefined when it names none. */
export function resolvePage(params: URLSearchParams): PageKey | undefined {
  const section = params.get('section') ?? ''
  const view = params.get('view') ?? ''
  const name = params.get('page') ?? (section === 'samples' ? view || section : section)
  if (params.get('detail') === '3col' && (!name || name === 'board' || name === 'sample-b')) return 'record'
  if (params.get('focus') === 'gantt' && (!name || name === 'metrics' || name === 'sample-c')) return 'collection'
  const page = isPage(name) ? name : formerPages[name]
  if (view === 'tree' && (!name || page === 'collection')) return 'collection'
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
    const collectionView = named === 'collection' ? resolveCollectionView(searchParams) : null
    searchParams.set('page', named)
    searchParams.delete('section')
    if (named === 'collection' && collectionView && collectionView !== 'list') {
      searchParams.set('view', collectionView)
    } else {
      searchParams.delete('view')
    }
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
