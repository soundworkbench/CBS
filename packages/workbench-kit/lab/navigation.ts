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
    keywords: ['按钮', '输入框', '徽标', '标签', '弹窗', '抽屉', '表单', '下拉', '提示', 'button', 'input', 'badge', 'dialog', 'drawer', 'form', 'statuspill'],
  },
  guidelines: {
    label: '交互规范',
    keywords: ['红线', '规范', '无障碍', '键盘', '间距', '焦点', 'a11y', 'standards', 'rules'],
  },
  capabilities: {
    label: '共享能力',
    keywords: ['能力', '导出', '复用', '权限', '共享', 'capabilities', 'shared'],
  },
  collection: {
    label: '数据集合',
    keywords: ['表格', '列表', '筛选', '批量', '台账', '分页', '卡片', '目录', '分类', '树', '零件', '侧栏', 'table', 'list', 'grid', 'ledger', 'category', 'tree'],
    scenes: statesWithDraft,
  },
  feed: {
    label: '信息流与卡片',
    keywords: ['动态', '卡片', '图片', '媒体', '画廊', '信息流', 'card', 'media'],
    scenes: ['normal', 'empty', 'loading', 'broken'],
  },
  tree: {
    label: '层级树表',
    keywords: ['树', '树表', '层级', '物料', 'bom', 'treegrid', 'hierarchy'],
    scenes: states,
  },
  board: {
    label: '状态看板',
    keywords: ['看板', '签核', '评审', '泳道', '拖拽', '状态', 'kanban', 'stage'],
    scenes: states,
  },
  gantt: {
    label: '甘特时间轴',
    keywords: ['甘特', '甘特图', '排期', '时间轴', '关键路径', '里程碑', '依赖', 'timeline', 'roadmap', 'cpm'],
    scenes: states,
  },
  metrics: {
    label: '指标与图表',
    keywords: ['指标', '图表', '趋势', '统计', 'kpi', '柱状图', '折线图', 'chart', 'analytics', 'stat'],
    scenes: states,
  },
  compare: {
    label: '对比矩阵',
    keywords: ['对比', '矩阵', '差异', '参数', 'diff', 'matrix'],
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
  graph: {
    label: '关系图谱',
    keywords: ['关系', '图谱', '拓扑', '连线', '节点', '模组', 'relation', 'network'],
    scenes: states,
  },
  blueprint: {
    label: '系统蓝图',
    keywords: ['蓝图', '架构', '系统', '全景', '树表', 'architecture'],
    scenes: states,
  },
  record: {
    label: '记录详情',
    keywords: ['详情', '记录', '三栏', '跟进', '活动', '评论', '附件', 'detail', 'activity'],
    scenes: statesWithDraft,
  },
} satisfies Record<string, PageDef>
export type PageKey = keyof typeof pages

export interface GroupDef {
  label: string
  pages: readonly PageKey[]
}

export const groups: readonly GroupDef[] = [
  { label: '基础与规范', pages: ['foundation', 'guidelines', 'capabilities'] },
  { label: '浏览视图', pages: ['collection', 'feed', 'tree', 'board'] },
  { label: '计划与分析', pages: ['gantt', 'metrics', 'compare'] },
  { label: '处理与录入', pages: ['triage', 'lines'] },
  { label: '关系与详情', pages: ['graph', 'blueprint', 'record'] },
]

export const pageDef = (page: PageKey): PageDef => pages[page]
export const groupOfPage = (page: PageKey): GroupDef => groups.find(entry => entry.pages.includes(page))!

export interface SearchMatch {
  page: PageKey
  label: string
  groupLabel: string
}

/** Matches components across all five groups by label, key, group name, or keywords. */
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

// Links shared before each component had its own entry.
const formerPages: Record<string, PageKey> = {
  'sample-a': 'collection', 'sample-b': 'board', 'sample-c': 'metrics', samples: 'collection', quote: 'lines', catalog: 'collection',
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
const pageParams = ['section', 'view', 'drawer', 'modal', 'detail', 'record', 'focus', 'scene', 'category', 'mode']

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
    const legacyCatalog = searchParams.get('page') === 'catalog'
      || searchParams.get('section') === 'catalog'
      || (searchParams.get('section') === 'samples' && searchParams.get('view') === 'catalog')
    searchParams.set('page', named)
    searchParams.delete('section')
    if (legacyCatalog && named === 'collection') searchParams.set('mode', 'catalog')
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
