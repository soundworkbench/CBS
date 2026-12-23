// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { groups, pageDef } from '../lab/navigation'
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

const nav = () => within(screen.getByRole('navigation', { name: '设计组件' }))
const current = () => nav().getAllByRole('link', { current: 'page' }).map(link => link.textContent)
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
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))

it('renders the lazy entry and every component without errors', async () => {
  const errors = vi.spyOn(console, 'error')
  const Showcase = React.lazy(() => import('../src/showcase'))
  render(<React.Suspense fallback={null}><Showcase /></React.Suspense>)
  expect(await screen.findByRole('heading', { name: '设计组件' })).toBeTruthy()
  expect(screen.queryByText('共享组件实验室')).toBeNull()
  // The host page already has a main landmark.
  expect(screen.queryByRole('main')).toBeNull()
  expect(current()).toEqual(['基础控件'])
  expect(screen.getByRole('button', { name: '打开弹窗' })).toBeTruthy()

  go('数据集合')
  expect(within(screen.getByRole('group', { name: '项目视图' })).getAllByRole('button').map(view => view.textContent))
    .toEqual(['全部10', '我负责的3', '逾期与风险2'])
  expect(screen.queryByRole('img', { name: '锁定' })).toBeNull()
  expect(screen.queryByRole('button', { name: /BOM|产品目录/ })).toBeNull()
  go('目录集合')
  expect(screen.getByRole('tree', { name: '分类目录' })).toBeTruthy()
  go('信息流与卡片')
  expect(screen.getByRole('region', { name: '行业动态' })).toBeTruthy()
  go('层级树表')
  expect(screen.getByRole('treegrid', { name: '层级物料' })).toBeTruthy()
  expect(screen.getByRole('searchbox', { name: '搜索物料' })).toBeTruthy()
  go('状态看板')
  expect(screen.getByRole('region', { name: '评审签核' })).toBeTruthy()
  go('对比矩阵')
  expect(screen.getByRole('table', { name: '方案参数对比' })).toBeTruthy()
  go('分栏分诊')
  expect(screen.getByRole('region', { name: '待处理事项' })).toBeTruthy()
  go('明细录入')
  expect(screen.getByRole('table', { name: '报价明细' })).toBeTruthy()
  go('关系图谱')
  expect(screen.getByRole('region', { name: '产品与模组关系' })).toBeTruthy()
  go('系统蓝图')
  expect(screen.getByRole('treegrid')).toBeTruthy()
  go('记录详情')
  expect(screen.getByRole('article', { name: '高温炉红外监测' })).toBeTruthy()
  go('指标与图表')
  expect(screen.getByRole('table', { name: '各产品线交付量' })).toBeTruthy()
  go('甘特时间轴')
  const roadmap = screen.getByRole('region', { name: '项目排期' })
  expect(roadmap.querySelectorAll('[data-slot="gantt-dependency"]')).toHaveLength(7)
  fireEvent.click(within(roadmap).getByRole('switch', { name: '关键路径' }))
  expect(roadmap.querySelectorAll('.sw-rc-gantt-lane [data-critical="true"]')).toHaveLength(5)
  expect(roadmap.querySelectorAll('path[data-critical="true"]')).toHaveLength(4)
  for (const title of ['首台样机装调', '关键器件备料']) {
    const row = within(roadmap).getByRole('button', { name: new RegExp(title) })
    expect(row.querySelector('[data-critical="false"]')).toBeTruthy()
  }

  go('交互规范')
  expect(screen.getByText('体验红线')).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(13)
  go('共享能力')
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(7)
  expect(screen.getAllByText('复用入口')).toHaveLength(7)
  expect(screen.getAllByText('适用范围')).toHaveLength(7)
  expect(errors).not.toHaveBeenCalled()
})

it('leaves the address of the host alone until a component is chosen', () => {
  history.replaceState({ key: 'host', idx: 3 }, '', '/workspace?page=host&drawer=open&modal=open&view=card&tab=1#current')
  const url = location.href
  const { container } = render(<div data-theme="dark" data-density="comfortable">
    <DesignShowcaseView initialTab="samples" locale="zh-CN" />
  </div>)
  const page = container.querySelector('[data-slot="workbench-page"]')!
  expect(current()).toEqual(['数据集合'])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('radio', { name: '列表视图', checked: true })).toBeTruthy()
  expect(location.href).toBe(url)

  const length = history.length
  choose('紧凑')
  expect(page.getAttribute('data-density')).toBe('compact')
  expect(page.parentElement?.dataset.density).toBe('comfortable')
  expect(page.parentElement?.dataset.theme).toBe('dark')
  expect(page.hasAttribute('data-theme')).toBe(false)
  expect(history.length).toBe(length)

  go('状态看板')
  expect(history.length).toBe(length + 1)
  expect(location.pathname + location.search + location.hash).toBe('/workspace?page=board&tab=1&density=compact')
  // The router of the host reads its own position from this state.
  expect(history.state).toEqual({ key: 'host', idx: 3 })
  expect(screen.queryByRole('dialog')).toBeNull()
  choose('常规')
  expect(location.search).toBe('?page=board&tab=1')
})

it('opens shared links, follows the back button and reacts to navigation by the host', async () => {
  history.replaceState(null, '', '/workspace?section=samples&view=quote&density=compact')
  const { container, rerender } = render(<DesignShowcaseView />)
  expect(current()).toEqual(['明细录入'])
  expect(location.search).toBe('?density=compact&page=lines')
  expect(container.querySelector('.sw-showcase')?.getAttribute('data-density')).toBe('compact')
  go('基础控件')
  fireEvent.click(screen.getByRole('link', { name: /待复核的测距报告/ }))
  expect(current()).toEqual(['数据集合'])
  expect(screen.getByRole('list', { name: '项目卡片' })).toBeTruthy()
  history.back()
  await waitFor(() => expect(current()).toEqual(['基础控件']))
  history.back()
  await waitFor(() => expect(current()).toEqual(['明细录入']))
  // The menu of the host pushes an address and renders again, without a popstate event.
  history.pushState(null, '', '/workspace')
  rerender(<DesignShowcaseView />)
  expect(current()).toEqual(['基础控件'])
})
