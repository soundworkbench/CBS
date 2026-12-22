// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DesignShowcaseView } from '../src/showcase'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

function tabs(name: string) {
  return within(screen.getByRole('tablist', { name }))
}

function choose(group: string, name: string) {
  const tab = tabs(group).getByRole('tab', { name })
  fireEvent.click(tab)
  expect(tab.getAttribute('aria-selected')).toBe('true')
}

it('renders the lazy entry and all four pages without errors', async () => {
  const errors = vi.spyOn(console, 'error')
  const Showcase = React.lazy(() => import('../src/showcase'))
  render(<React.Suspense fallback={null}><Showcase /></React.Suspense>)
  expect(await screen.findByRole('heading', { name: '设计组件' })).toBeTruthy()
  expect(screen.queryByText('共享组件实验室')).toBeNull()
  expect(tabs('设计组件').getAllByRole('tab').map(tab => tab.textContent))
    .toEqual(['基础控件', '通用视图', '交互规范', '共享能力'])
  expect(screen.getByRole('heading', { name: '基础控件' })).toBeTruthy()

  choose('设计组件', '通用视图')
  expect(tabs('通用视图').getAllByRole('tab').map(tab => tab.textContent))
    .toEqual(['数据集合', '层级树表', '状态看板', '甘特与指标', '对比与分诊', '报价与图谱'])
  expect(screen.getByRole('heading', { name: '数据集合' })).toBeTruthy()
  expect(within(screen.getByRole('group', { name: '项目视图' })).getAllByRole('button').map(view => view.textContent))
    .toEqual(['全部10', '我负责的3', '逾期与风险2'])
  expect(screen.queryByRole('img', { name: '锁定' })).toBeNull()
  expect(screen.queryByRole('button', { name: /BOM|产品目录/ })).toBeNull()
  choose('通用视图', '层级树表')
  expect(screen.getByRole('treegrid', { name: '层级物料' })).toBeTruthy()
  expect(screen.getByRole('searchbox', { name: '搜索物料' })).toBeTruthy()
  choose('通用视图', '状态看板')
  expect(screen.getByRole('region', { name: '评审签核' })).toBeTruthy()
  choose('通用视图', '对比与分诊')
  expect(screen.getByRole('table', { name: '横向对比矩阵' })).toBeTruthy()
  expect(screen.getByRole('region', { name: '分栏收件箱' })).toBeTruthy()
  choose('通用视图', '报价与图谱')
  expect(screen.getByRole('table', { name: '行内报价明细' })).toBeTruthy()
  expect(screen.getByRole('region', { name: '关系图谱' })).toBeTruthy()
  choose('通用视图', '甘特与指标')
  const roadmap = screen.getByRole('region', { name: '甘特时间轴' })
  expect(roadmap.querySelectorAll('[data-slot="gantt-dependency"]')).toHaveLength(7)
  fireEvent.click(within(roadmap).getByRole('switch', { name: '关键路径' }))
  expect(roadmap.querySelectorAll('.sw-rc-gantt-lane [data-critical="true"]')).toHaveLength(5)
  expect(roadmap.querySelectorAll('path[data-critical="true"]')).toHaveLength(4)
  for (const title of ['首台样机装调', '关键器件备料']) {
    const row = within(roadmap).getByRole('button', { name: new RegExp(title) })
    expect(row.querySelector('[data-critical="false"]')).toBeTruthy()
  }
  choose('通用视图', '数据集合')
  expect(screen.getByRole('searchbox', { name: '搜索项目' })).toBeTruthy()

  choose('设计组件', '交互规范')
  expect(screen.getByText('体验红线')).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(12)
  choose('设计组件', '共享能力')
  expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(7)
  expect(screen.getAllByText('复用入口')).toHaveLength(7)
  expect(screen.getAllByText('适用范围')).toHaveLength(7)
  choose('设计组件', '基础控件')
  expect(screen.getByRole('button', { name: '打开弹窗' })).toBeTruthy()
  expect(errors).not.toHaveBeenCalled()
})

it('keeps density, view changes and dialogs isolated from the host', () => {
  history.replaceState({ host: true }, '', '/workspace?page=host&drawer=open&modal=open&view=card&focus=gantt#current')
  const url = location.href
  const replace = vi.spyOn(history, 'replaceState')
  const { container } = render(<div data-theme="dark" data-density="comfortable">
    <DesignShowcaseView initialTab="samples" locale="zh-CN" />
  </div>)
  const page = container.querySelector('[data-slot="workbench-page"]')!
  expect(tabs('设计组件').getByRole('tab', { selected: true }).textContent).toBe('通用视图')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('radio', { name: '列表视图', checked: true })).toBeTruthy()
  choose('密度', '紧凑')
  expect(page.getAttribute('data-density')).toBe('compact')
  expect(page.parentElement?.dataset.density).toBe('comfortable')
  expect(page.parentElement?.dataset.theme).toBe('dark')
  expect(page.hasAttribute('data-theme')).toBe(false)
  fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }))
  fireEvent.click(screen.getByRole('button', { name: /打开 RD-101/ }))
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  choose('通用视图', '状态看板')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '新建记录' }))
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  choose('设计组件', '基础控件')
  fireEvent.click(screen.getByRole('link', { name: /待复核的测距报告/ }))
  expect(screen.getByRole('list', { name: '项目卡片' })).toBeTruthy()
  expect(page.getAttribute('data-density')).toBe('compact')
  choose('密度', '常规')
  expect(page.getAttribute('data-density')).toBe('comfortable')
  expect(location.href).toBe(url)
  expect(replace).not.toHaveBeenCalled()
})
