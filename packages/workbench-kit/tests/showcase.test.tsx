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
    .toEqual(['基础组件', '业务样板', '交互规范', '共享能力'])
  expect(screen.getByRole('heading', { name: '基础组件矩阵' })).toBeTruthy()
  expect(screen.getByRole('table', { name: '麦克风声学参数对比' })).toBeTruthy()
  expect(screen.getByRole('region', { name: '样机异常与冲突' })).toBeTruthy()
  expect(screen.getByRole('table', { name: '多通道声学测试系统报价明细' })).toBeTruthy()
  expect(screen.getByRole('region', { name: '产品型号与传感器 CBB 关系图谱' })).toBeTruthy()

  choose('设计组件', '业务样板')
  expect(tabs('业务样板').getAllByRole('tab')).toHaveLength(3)
  expect(screen.getByRole('heading', { name: '仪器研发台账' })).toBeTruthy()
  choose('业务样板', '商机看板与签核')
  expect(screen.getByRole('region', { name: '商务与技术评审签核' })).toBeTruthy()
  choose('业务样板', '驾驶舱与甘特图')
  expect(screen.getByRole('region', { name: /产品研发与交付路线图/ })).toBeTruthy()
  const roadmap = screen.getByRole('region', { name: /产品研发与交付路线图/ })
  expect(roadmap.querySelectorAll('[data-slot="gantt-dependency"]')).toHaveLength(7)
  fireEvent.click(within(roadmap).getByRole('switch', { name: '关键路径' }))
  expect(roadmap.querySelectorAll('.sw-rc-gantt-lane [data-critical="true"]')).toHaveLength(5)
  expect(roadmap.querySelectorAll('path[data-critical="true"]')).toHaveLength(4)
  for (const title of ['首台样机装调', '关键器件备料']) {
    const row = within(roadmap).getByRole('button', { name: new RegExp(title) })
    expect(row.querySelector('[data-critical="false"]')).toBeTruthy()
  }
  choose('业务样板', '项目台账与卡片')
  expect(screen.getByRole('searchbox', { name: '搜索项目' })).toBeTruthy()

  choose('设计组件', '交互规范')
  expect(screen.getByText('体验红线')).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(12)
  choose('设计组件', '共享能力')
  expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(7)
  expect(screen.getAllByText('复用入口')).toHaveLength(7)
  expect(screen.getAllByText('适用范围')).toHaveLength(7)
  choose('设计组件', '基础组件')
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
  expect(tabs('设计组件').getByRole('tab', { selected: true }).textContent).toBe('业务样板')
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
  choose('业务样板', '商机看板与签核')
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '新建商机' }))
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  choose('设计组件', '基础组件')
  fireEvent.click(screen.getByRole('link', { name: /待复核的测距报告/ }))
  expect(screen.getByRole('list', { name: '仪器目录' })).toBeTruthy()
  expect(page.getAttribute('data-density')).toBe('compact')
  choose('密度', '常规')
  expect(page.getAttribute('data-density')).toBe('comfortable')
  expect(location.href).toBe(url)
  expect(replace).not.toHaveBeenCalled()
})
