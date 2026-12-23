// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Lab } from '../lab/Lab'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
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

const nav = () => within(screen.getByRole('navigation', { name: '设计组件' }))
const current = () => nav().getAllByRole('link', { current: 'page' }).map(link => link.textContent)
const params = () => Object.fromEntries(new URLSearchParams(location.search))
const go = (name: string) => fireEvent.click(nav().getByRole('link', { name }))
const scene = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))

it.each([
  ['foundation', '基础控件'],
  ['collection', '数据集合'],
  ['catalog', '目录集合'],
  ['feed', '信息流与卡片'],
  ['tree', '层级树表'],
  ['board', '状态看板'],
  ['guidelines', '交互规范'],
  ['capabilities', '共享能力'],
  ['gantt', '甘特时间轴'],
  ['metrics', '指标与图表'],
  ['compare', '对比矩阵'],
  ['triage', '分栏分诊'],
  ['lines', '明细录入'],
  ['graph', '关系图谱'],
  ['blueprint', '系统蓝图'],
  ['record', '高温炉红外监测'],
])('renders %s from a dark compact deep link', (page, title) => {
  openLab(`page=${page}&theme=dark&density=compact`)
  expect(screen.getAllByRole('heading', { name: title }).length).toBeGreaterThan(0)
  expect(current()).toHaveLength(1)
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(document.documentElement.dataset.density).toBe('compact')
})

it.each([
  ['page=sample-a', 'collection'], ['page=sample-b', 'board'], ['page=sample-c', 'metrics'],
  ['page=sample-a&view=tree', 'tree'], ['view=tree', 'tree'], ['page=quote', 'lines'],
  ['page=sample-c&focus=gantt', 'gantt'], ['detail=3col', 'record'], ['page=board&detail=3col', 'record'],
  ['section=samples', 'collection'], ['section=samples&view=metrics', 'metrics'],
  ['section=samples&view=quote', 'lines'], ['section=samples&view=tree', 'tree'],
  ['section=guidelines&view=collection', 'guidelines'],
])('turns the former link %s into page=%s', (query, page) => {
  openLab(query)
  expect(params()).toEqual({ page, theme: 'light', density: 'comfortable' })
  expect(current()).toHaveLength(1)
})

it('gives every component its own entry in five groups', () => {
  openLab('page=collection')
  expect(nav().getAllByRole('list').map(list => [
    document.getElementById(list.getAttribute('aria-labelledby')!)!.textContent,
    ...within(list).getAllByRole('link').map(link => link.textContent),
  ])).toEqual([
    ['基础与规范', '基础控件', '交互规范', '共享能力'],
    ['浏览视图', '数据集合', '目录集合', '信息流与卡片', '层级树表', '状态看板'],
    ['计划与分析', '甘特时间轴', '指标与图表', '对比矩阵'],
    ['处理与录入', '分栏分诊', '明细录入'],
    ['关系与详情', '关系图谱', '系统蓝图', '记录详情'],
  ])
  expect(current()).toEqual(['数据集合'])
  go('系统蓝图')
  expect(current()).toEqual(['系统蓝图'])
  expect(screen.getByRole('treegrid')).toBeTruthy()
  expect(screen.queryByRole('region', { name: '项目排期' })).toBeNull()
  expect(nav().getByRole('link', { name: '关系图谱' }).getAttribute('href'))
    .toBe('?page=graph&theme=light&density=comfortable')
})

it('folds the navigation and closes it on Escape or once a component is chosen', () => {
  openLab('page=gantt')
  const toggle = nav().getByRole('button', { name: /甘特时间轴/ })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(nav().getByRole('link', { name: '数据集合' }), { key: 'Escape' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(toggle)
  fireEvent.click(toggle)
  go('对比矩阵')
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(toggle.textContent).toBe('计划与分析 对比矩阵')
})

it('leaves clicks for a new tab to the browser', () => {
  openLab('page=collection')
  const length = history.length
  const link = nav().getByRole('link', { name: '对比矩阵' })
  // jsdom cannot open tabs. Stop the event once React has seen it.
  const seen = vi.fn((event: Event) => { event.preventDefault() })
  window.addEventListener('click', seen, { once: true })
  fireEvent.click(link, { ctrlKey: true })
  expect(seen).toHaveBeenCalledOnce()
  expect(current()).toEqual(['数据集合'])
  expect(history.length).toBe(length)
})

it('adds history for components only, and keeps settings when going back', async () => {
  openLab('page=unknown&theme=other&density=wide&run=1')
  const root = document.documentElement
  expect(current()).toEqual(['基础控件'])
  expect(root.dataset.theme).toBe('light')
  expect(root.dataset.density).toBe('comfortable')
  const length = history.length
  go('数据集合')
  go('甘特时间轴')
  expect(history.length).toBe(length + 2)
  go('甘特时间轴')
  scene('深色')
  scene('紧凑')
  scene('空态')
  expect(history.length).toBe(length + 2)
  expect(location.pathname).toBe('/kit-lab/')
  expect(params()).toEqual({ page: 'gantt', theme: 'dark', density: 'compact', scene: 'empty', run: '1' })

  history.back()
  await waitFor(() => expect(current()).toEqual(['数据集合']))
  expect(root.classList.contains('dark')).toBe(true)
  expect(params()).toEqual({ page: 'collection', theme: 'dark', density: 'compact', run: '1' })
  history.forward()
  await waitFor(() => expect(current()).toEqual(['甘特时间轴']))
  expect(screen.getByText('暂无排期数据')).toBeTruthy()
  history.go(-2)
  await waitFor(() => expect(current()).toEqual(['基础控件']))
})

it.each(['collection', 'catalog', 'tree', 'board', 'gantt', 'metrics', 'compare', 'triage', 'lines', 'graph', 'blueprint', 'record'])(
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
  // Nothing has changed here yet, so closing does not ask.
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

it('links every rule to itself and to examples that open in the right state', async () => {
  openLab('page=guidelines')
  const rules = Array.from(document.querySelectorAll<HTMLElement>('.lab-rules > li'))
  expect(rules).toHaveLength(12)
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
  await waitFor(() => expect(current()).toEqual(['交互规范']))
  cleanup()
  for (const link of links) {
    openLab(link.slice(1))
    if (location.hash) expect(document.activeElement?.id, link).toBe(location.hash.slice(1))
    if (link.includes('modal=open')) expect(screen.getByRole('dialog', { name: '新建记录' })).toBeTruthy()
    cleanup()
  }
})
