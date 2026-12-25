// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Lab } from '../lab/Lab'
import { groups, pageDef } from '../lab/navigation'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  const community = { AllCommunityModule: {}, themeQuartz: { withParams: (params: object) => params } }
  const AgGridReact = (props: { rowData?: any[] }) => (
    <div role="grid" data-row-count={props.rowData?.length ?? 0} />
  )
  vi.stubGlobal('requirejs', ([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact } : community))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
  const root = document.documentElement
  root.classList.remove('dark')
  delete root.dataset.theme
  delete root.dataset.density
})

function openLab(query: string) {
  history.replaceState(null, '', '/kit-lab/?' + query)
  render(<Lab />)
}

const nav = () => within(screen.getByRole('navigation', { name: '设计系统' }))
const current = () => nav().getAllByRole('link', { current: 'page' }).map(link => link.textContent)
const params = () => Object.fromEntries(new URLSearchParams(location.search))
const go = (name: string) => {
  const existing = nav().queryByRole('link', { name })
  if (existing) {
    fireEvent.click(existing)
    return
  }
  const targetGroup = groups.find(g => g.pages.some(key => pageDef(key).label === name))!
  fireEvent.click(nav().getByRole('tab', { name: targetGroup.label }))
  const link = nav().getByRole('link', { name })
  if (link.getAttribute('aria-current') !== 'page') fireEvent.click(link)
}
const scene = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))

it.each([
  ['foundation', '基础控件'],
  ['standards', '规范与能力'],
  ['collection', '数据视图'],
  ['feed', '信息流'],
  ['metrics', '指标与对比'],
  ['triage', '分栏分诊'],
  ['lines', '明细录入'],
  ['record', '高温炉红外监测'],
  ['relations', '关系与蓝图'],
])('renders %s from a dark compact deep link', (page, title) => {
  openLab(`page=${page}&theme=dark&density=compact`)
  expect(screen.getAllByRole('heading', { name: title }).length).toBeGreaterThan(0)
  expect(current()).toHaveLength(1)
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(document.documentElement.dataset.density).toBe('compact')
})

it.each([
  ['page=sample-a', { page: 'collection' }],
  ['page=sample-b', { page: 'collection', view: 'board' }],
  ['page=sample-c', { page: 'metrics' }],
  ['page=sample-a&view=tree', { page: 'collection', view: 'tree' }],
  ['view=tree', { page: 'collection', view: 'tree' }],
  ['page=tree', { page: 'collection', view: 'tree' }],
  ['page=board', { page: 'collection', view: 'board' }],
  ['page=gantt', { page: 'collection', view: 'gantt' }],
  ['page=sample-c&focus=gantt', { page: 'collection', view: 'gantt' }],
  ['page=quote', { page: 'lines' }],
  ['detail=3col', { page: 'record' }],
  ['page=board&detail=3col', { page: 'record' }],
  ['page=guidelines', { page: 'standards' }],
  ['page=capabilities', { page: 'standards' }],
  ['page=compare', { page: 'metrics' }],
  ['page=graph', { page: 'relations' }],
  ['page=blueprint', { page: 'relations' }],
  ['section=samples', { page: 'collection' }],
  ['section=samples&view=metrics', { page: 'metrics' }],
  ['section=samples&view=quote', { page: 'lines' }],
  ['section=samples&view=tree', { page: 'collection', view: 'tree' }],
  ['section=guidelines&view=collection', { page: 'standards' }],
])('turns the former link %s into canonical params', (query, expected) => {
  openLab(query)
  expect(params()).toEqual({ ...expected, theme: 'light', density: 'comfortable' })
  expect(current()).toHaveLength(1)
})

it.each([
  ['page=catalog', 'collection'],
  ['section=catalog', 'collection'],
  ['section=samples&view=catalog', 'collection'],
])('maps legacy catalog link %s to collection with sidebar view', (query, page) => {
  openLab(query)
  expect(params()).toEqual({ page, view: 'catalog', theme: 'light', density: 'comfortable' })
  expect(current()).toEqual(['数据视图'])
  expect(screen.getByRole<HTMLInputElement>('radio', { name: '带左侧目录' }).checked).toBe(true)
  expect(screen.getByRole('tree', { name: '分类目录' })).toBeTruthy()
})

it('renders three top category tabs with nine total items and remembers last visited sub-item per group', () => {
  openLab('page=collection')
  expect(document.querySelector('.lab-columns')).toBeNull()
  expect(document.querySelector('.lab-nav')).toBeNull()
  expect(document.querySelector('.lab-nav-toggle')).toBeNull()

  expect(groups.flatMap(g => g.pages)).toHaveLength(9)

  const tabs = nav().getAllByRole('tab')
  expect(tabs.map(tab => tab.textContent)).toEqual([
    '基础与规范', '浏览与分析', '操作与详情',
  ])
  expect(nav().getByRole('tab', { name: '浏览与分析' }).getAttribute('aria-selected')).toBe('true')
  expect(nav().getAllByRole('link').map(link => link.textContent)).toEqual([
    '数据视图', '信息流', '指标与对比',
  ])
  expect(current()).toEqual(['数据视图'])

  // Switch sub-item within 浏览与分析 to 指标与对比.
  fireEvent.click(nav().getByRole('link', { name: '指标与对比' }))
  expect(current()).toEqual(['指标与对比'])

  // Switch to an unvisited category -> lands on its first item (分栏分诊).
  fireEvent.click(nav().getByRole('tab', { name: '操作与详情' }))
  expect(current()).toEqual(['分栏分诊'])
  expect(nav().getAllByRole('link').map(link => link.textContent)).toEqual(['分栏分诊', '明细录入', '记录详情', '关系与蓝图'])
  expect(nav().getByRole('link', { name: '关系与蓝图' }).getAttribute('href'))
    .toBe('?page=relations&theme=light&density=comfortable')

  // Switch sub-item to 关系与蓝图.
  fireEvent.click(nav().getByRole('link', { name: '关系与蓝图' }))
  expect(current()).toEqual(['关系与蓝图'])
  expect(screen.getByRole('region', { name: '产品与模组关系' })).toBeTruthy()
  expect(screen.getByRole('treegrid')).toBeTruthy()

  // Returning to 浏览与分析 restores 指标与对比 instead of resetting to 数据视图.
  fireEvent.click(nav().getByRole('tab', { name: '浏览与分析' }))
  expect(current()).toEqual(['指标与对比'])

  // Keyboard ArrowLeft on tabs moves to 基础与规范.
  fireEvent.keyDown(nav().getByRole('tab', { name: '浏览与分析' }), { key: 'ArrowLeft' })
  expect(current()).toEqual(['基础控件'])
})

it('filters components across all three groups and supports Arrow/Enter/Escape keyboard navigation', () => {
  openLab('page=foundation&theme=dark&density=compact')
  const search = nav().getByRole<HTMLInputElement>('combobox', { name: '筛选组件' })
  expect(screen.queryByRole('listbox', { name: '匹配组件' })).toBeNull()

  // Legacy & mode keywords map to 数据视图 (浏览与分析)
  for (const keyword of ['数据集合', '列表', '卡片', '树表', '看板', '甘特', '目录']) {
    fireEvent.change(search, { target: { value: keyword } })
    const options = within(screen.getByRole('listbox', { name: '匹配组件' })).getAllByRole('option')
    expect(options.some(opt => opt.textContent?.includes('数据视图')), keyword).toBe(true)
  }

  // Enter navigates to 数据视图
  fireEvent.change(search, { target: { value: '甘特' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(current()).toEqual(['数据视图'])
  expect(search.value).toBe('')
  expect(screen.queryByRole('listbox', { name: '匹配组件' })).toBeNull()
  expect(params()).toEqual({ page: 'collection', theme: 'dark', density: 'compact' })

  // Cross-group keyword: 对比 -> 指标与对比 (浏览与分析)
  fireEvent.change(search, { target: { value: '对比' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(current()).toEqual(['指标与对比'])

  // Cross-group keyword: 徽标 -> 基础控件, Escape clears and closes without navigating.
  fireEvent.change(search, { target: { value: '徽标' } })
  expect(within(screen.getByRole('listbox', { name: '匹配组件' })).getAllByRole('option')[0]?.textContent)
    .toContain('基础控件')
  fireEvent.keyDown(search, { key: 'Escape' })
  expect(search.value).toBe('')
  expect(screen.queryByRole('listbox', { name: '匹配组件' })).toBeNull()
  expect(current()).toEqual(['指标与对比'])

  // Cross-group keyword: 蓝图 -> 关系与蓝图
  fireEvent.change(search, { target: { value: '蓝图' } })
  fireEvent.click(within(screen.getByRole('listbox', { name: '匹配组件' })).getByRole('option', { name: /关系与蓝图/ }))
  expect(current()).toEqual(['关系与蓝图'])

  // Cross-group keyword: 共享能力 -> 规范与能力
  fireEvent.change(search, { target: { value: '共享能力' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(current()).toEqual(['规范与能力'])
})

it('leaves clicks for a new tab to the browser', () => {
  openLab('page=collection')
  const length = history.length
  const link = nav().getByRole('link', { name: '信息流' })
  // jsdom cannot open tabs. Stop the event once React has seen it.
  const seen = vi.fn((event: Event) => { event.preventDefault() })
  window.addEventListener('click', seen, { once: true })
  fireEvent.click(link, { ctrlKey: true })
  expect(seen).toHaveBeenCalledOnce()
  expect(current()).toEqual(['数据视图'])
  expect(history.length).toBe(length)
})

it('adds history for components only, and keeps settings when going back', async () => {
  openLab('page=unknown&theme=other&density=wide&run=1')
  const root = document.documentElement
  expect(current()).toEqual(['基础控件'])
  expect(root.dataset.theme).toBe('light')
  expect(root.dataset.density).toBe('comfortable')
  const length = history.length
  go('数据视图')
  go('指标与对比')
  expect(history.length).toBe(length + 2)
  go('指标与对比')
  scene('深色')
  scene('紧凑')
  scene('空态')
  expect(history.length).toBe(length + 2)
  expect(location.pathname).toBe('/kit-lab/')
  expect(params()).toEqual({ page: 'metrics', theme: 'dark', density: 'compact', scene: 'empty', run: '1' })

  history.back()
  await waitFor(() => expect(current()).toEqual(['数据视图']))
  expect(root.classList.contains('dark')).toBe(true)
  expect(params()).toEqual({ page: 'collection', theme: 'dark', density: 'compact', run: '1' })
  history.forward()
  await waitFor(() => expect(current()).toEqual(['指标与对比']))
  expect(screen.getAllByText('本月暂无数据')).toHaveLength(4)
  history.go(-2)
  await waitFor(() => expect(current()).toEqual(['基础控件']))
})

it.each(['collection', 'metrics', 'triage', 'lines', 'record', 'relations'])(
  'switches %s between data, empty, loading and an error that recovers', page => {
    vi.useFakeTimers()
    openLab(`page=${page}`)
    const regular = screen.getByRole('main').textContent
    cleanup()
    openLab(`page=${page}&scene=error`)
    const content = () => within(screen.getByRole('main'))
    fireEvent.click(content().getByRole('button', { name: '重试' }))
    expect(content().getAllByText(/^正在读取/).length).toBeGreaterThan(0)
    act(() => { vi.advanceTimersByTime(800) })
    expect(screen.getByRole('main').textContent).toBe(regular)
    expect(params().scene).toBeUndefined()
    expect(screen.getByRole<HTMLInputElement>('radio', { name: '正常数据' }).checked).toBe(true)
    scene('空态')
    expect(content().getAllByText(/暂无/).length).toBeGreaterThan(0)
    expect(params().scene).toBe('empty')
    scene('加载中')
    expect(content().getAllByText(/^正在读取/).length).toBeGreaterThan(0)
    scene('正常数据')
    expect(screen.getByRole('main').textContent).toBe(regular)
    expect(params().scene).toBeUndefined()
  })

it('clears activeId when switching between ledger and catalog layouts and handles catalog scenes', () => {
  vi.useFakeTimers()
  openLab('page=collection&drawer=open')
  expect(screen.getByRole('dialog', { name: '激光测距模块' })).toBeTruthy()

  // Switching to catalog layout clears activeId so no stale drawer remains.
  fireEvent.click(screen.getByRole('radio', { name: '带左侧目录', hidden: true }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(params().view).toBe('catalog')
  expect(params().drawer).toBeUndefined()

  const main = () => within(screen.getByRole('main'))
  expect(main().getByRole('tree', { name: '分类目录' })).toBeTruthy()
  const regular = screen.getByRole('main').textContent

  // Empty state
  scene('空态')
  expect(main().getByText('暂无零件')).toBeTruthy()
  expect(params()).toMatchObject({ page: 'collection', view: 'catalog', scene: 'empty' })

  // Loading state
  scene('加载中')
  expect(main().getByText('正在读取零件…')).toBeTruthy()

  // Error state and retry recovery
  scene('报错重试')
  expect(main().getByText('零件读取失败，请重试。')).toBeTruthy()
  expect(main().getByText('计数读取失败')).toBeTruthy()
  fireEvent.click(main().getByRole('button', { name: '重试' }))
  expect(main().getByText('正在读取零件…')).toBeTruthy()
  act(() => { vi.advanceTimersByTime(800) })
  expect(screen.getByRole('main').textContent).toBe(regular)
  expect(params().scene).toBeUndefined()
  expect(params().view).toBe('catalog')

  // Collapse sidebar in catalog mode -> focus moves to the expand toggle button
  fireEvent.click(screen.getByRole('button', { name: '收起分类目录' }))
  const cv = document.querySelector<HTMLElement>('.sw-cv[data-sidebar]')!
  expect(cv.dataset.sidebar).toBe('collapsed')
  const expandBtn = screen.getByRole('button', { name: /^分类目录/ })
  expect(document.activeElement).toBe(expandBtn)
  expect(expandBtn.classList.contains('sw-cv-entry')).toBe(true)

  // Draft scene in catalog mode must not show the misleading ledger drawer hint
  scene('未保存草稿')
  expect(screen.queryByText(/抽屉里已有未保存的指标/)).toBeNull()
  expect(screen.getByText(/带左侧目录形态以只读目录检索为主/)).toBeTruthy()
  expect(main().getByRole('region', { name: '零件' })).toBeTruthy()

  // Switching back to regular ledger clears activeId cleanly
  fireEvent.click(screen.getByRole('radio', { name: '常规台账' }))
  expect(screen.getByText(/抽屉里已有未保存的指标/)).toBeTruthy()
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('asks before an unsaved project draft is lost by switching or closing', async () => {
  openLab('page=collection')
  scene('未保存草稿')
  const drawer = () => within(screen.getByRole('dialog'))
  const metric = () => drawer().getByRole<HTMLInputElement>('textbox', { name: '关键指标' })
  expect(metric().value).toBe('量程 80 m')
  fireEvent.keyDown(document.body, { key: 'ArrowDown' })
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '继续编辑' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(metric().value).toBe('量程 80 m')
  fireEvent.keyDown(document.body, { key: 'ArrowDown' })
  fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: '放弃并切换' }))
  await waitFor(() => expect(metric().value).toBe('分辨率 1 Pa'))
  fireEvent.click(drawer().getByRole('button', { name: '关闭' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(screen.queryByText('量程 80 m')).toBeNull()
})

it('keeps lines and activities after a failed save and stores them on the second attempt', async () => {
  openLab('page=lines&scene=draft')
  fireEvent.change(screen.getByLabelText('第 2 行数量'), { target: { value: '4' } })
  const save = () => fireEvent.click(screen.getByRole('button', { name: /保存|重试/ }))
  save()
  expect((await screen.findByRole('alert')).textContent).toContain('失败')
  expect(screen.getByLabelText<HTMLInputElement>('第 2 行数量').value).toBe('4')
  save()
  expect(await screen.findByText(/本次保存了 3 项明细/)).toBeTruthy()

  go('记录详情')
  scene('未保存草稿')
  fireEvent.click(screen.getByRole('button', { name: '记跟进' }))
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '跟进记录' })
  fireEvent.change(editor, { target: { value: '已约定复核时间' } })
  fireEvent.click(screen.getByRole('button', { name: '保存跟进记录' }))
  expect(await screen.findByText(/草稿已保留/)).toBeTruthy()
  expect(editor.value).toBe('已约定复核时间')
  fireEvent.click(screen.getByRole('button', { name: '保存跟进记录' }))
  await waitFor(() => expect(screen.getByRole('list', { name: '全部活动' }).firstElementChild?.textContent).toContain('已约定复核时间'))
})

it('links every rule on standards to itself and to examples that open in the right state', async () => {
  openLab('page=standards')
  expect(screen.getByText('体验红线')).toBeTruthy()
  expect(screen.getByRole('heading', { name: '共享能力' })).toBeTruthy()
  expect(screen.getAllByText('复用入口')).toHaveLength(7)

  const rules = Array.from(document.querySelectorAll<HTMLElement>('.lab-rules > li'))
  expect(rules).toHaveLength(13)
  for (const rule of rules) {
    const [self, ...examples] = within(rule).getAllByRole('link')
    expect(self!.getAttribute('href')).toContain('#' + rule.id)
    expect(examples.length).toBeGreaterThan(0)
  }
  const links = rules.flatMap(rule => within(rule).getAllByRole('link').slice(1).map(link => link.getAttribute('href')!))
  fireEvent.click(screen.getByRole('link', { name: '清除提醒' }))
  expect(current()).toEqual(['基础控件'])
  expect(location.hash).toBe('#lab-pending')
  expect(document.activeElement?.id).toBe('lab-pending')
  history.back()
  await waitFor(() => expect(current()).toEqual(['规范与能力']))
  cleanup()
  for (const link of links) {
    openLab(link.slice(1))
    if (location.hash) expect(document.activeElement?.id, link).toBe(location.hash.slice(1))
    cleanup()
  }
})
