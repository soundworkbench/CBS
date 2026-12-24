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

const nav = () => within(screen.getByRole('navigation', { name: '设计系统' }))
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

it('renders the lazy entry and all nine consolidated components without errors', async () => {
  const errors = vi.spyOn(console, 'error')
  const Showcase = React.lazy(() => import('../src/showcase'))
  render(<React.Suspense fallback={null}><Showcase /></React.Suspense>)
  expect(await screen.findByRole('heading', { name: '设计系统' })).toBeTruthy()
  expect(screen.getByText(/CBS 全司统一设计系统：开源技术底座、单点设计令牌、交互规范与活组件库/)).toBeTruthy()
  expect(screen.queryByText('共享组件实验室')).toBeNull()
  // The host page already has a main landmark.
  expect(screen.queryByRole('main')).toBeNull()
  expect(current()).toEqual(['基础控件'])
  expect(screen.getByRole('button', { name: '打开弹窗' })).toBeTruthy()
  expect(screen.getByRole('navigation', { name: '项目阶段' })).toBeTruthy()
  expect(screen.getByRole('list', { name: '里程碑记录' })).toBeTruthy()

  go('设计总览与规范')
  expect(screen.getByRole('heading', { name: '开源技术底座与选型' })).toBeTruthy()
  expect(screen.getByText('Untitled UI React')).toBeTruthy()
  expect(screen.getByText(/AG Grid Community/)).toBeTruthy()
  expect(screen.getByRole('heading', { name: '四层表面去套框法则（L0–L3）' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '单点设计令牌' })).toBeTruthy()
  const writeText = vi.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  fireEvent.click(screen.getByRole('button', { name: '复制 --sw-accent' }))
  expect(writeText).toHaveBeenCalledWith('--sw-accent')
  expect(screen.getByRole('status').textContent).toContain('已复制 --sw-accent')
  expect(screen.getByRole('heading', { name: '8 条用户体验铁律' })).toBeTruthy()
  expect(screen.getByText('体验红线')).toBeTruthy()
  expect(document.querySelectorAll('.lab-rules > li')).toHaveLength(12)
  expect(screen.getAllByText('复用入口')).toHaveLength(7)
  expect(screen.getAllByText('适用范围')).toHaveLength(7)
  expect(screen.getByRole('heading', { name: '跨项目接入指南' })).toBeTruthy()
  expect(screen.getAllByText(/@soundworkbench\/workbench-kit\/showcase\.css/).length).toBeGreaterThanOrEqual(2)

  go('数据视图')
  expect(within(screen.getByRole('group', { name: '项目视图' })).getAllByRole('button').map(view => view.textContent))
    .toEqual(['全部10', '我负责的3', '逾期与风险2'])
  expect(screen.queryByRole('img', { name: '锁定' })).toBeNull()
  expect(screen.queryByRole('button', { name: /BOM|产品目录/ })).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: '树表视图' }))
  expect(screen.getByRole('treegrid', { name: '研发项目树表' })).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: '看板视图' }))
  expect(screen.getByRole('region', { name: '待评审' })).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: '甘特图视图' }))
  const roadmap = await screen.findByRole('region', { name: '研发项目排期' })
  fireEvent.click(within(roadmap).getByRole('switch', { name: '关键路径' }))
  expect(roadmap.querySelectorAll('[data-critical="true"]').length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('radio', { name: '带左侧目录' }))
  expect(screen.getByRole('tree', { name: '分类目录' })).toBeTruthy()
  fireEvent.click(screen.getByRole('radio', { name: '常规台账' }))

  go('信息流')
  expect(screen.getByRole('region', { name: '行业动态' })).toBeTruthy()
  go('指标与对比')
  expect(screen.getByRole('table', { name: '各产品线交付量' })).toBeTruthy()
  expect(screen.getByRole('table', { name: '方案参数对比' })).toBeTruthy()
  go('分栏分诊')
  expect(screen.getByRole('region', { name: '待处理事项' })).toBeTruthy()
  go('明细录入')
  expect(screen.getByRole('table', { name: '报价明细' })).toBeTruthy()
  go('记录详情')
  expect(screen.getByRole('article', { name: '高温炉红外监测' })).toBeTruthy()
  go('关系与蓝图')
  expect(screen.getByRole('region', { name: '产品与模组关系' })).toBeTruthy()
  expect(screen.getByRole('treegrid')).toBeTruthy()

  expect(errors).not.toHaveBeenCalled()
})

it('leaves the address of the host alone until a component is chosen', () => {
  history.replaceState({ key: 'host', idx: 3 }, '', '/workspace?page=host&drawer=open&modal=open&view=card&tab=1#current')
  const url = location.href
  const { container } = render(<div data-theme="dark">
    <DesignShowcaseView initialTab="samples" locale="zh-CN" />
  </div>)
  const page = container.querySelector('[data-slot="workbench-page"]')!
  expect(current()).toEqual(['数据视图'])
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('radio', { name: '列表视图', checked: true })).toBeTruthy()
  expect(screen.queryByRole('radio', { name: '紧凑' })).toBeNull()
  expect(screen.queryByRole('radio', { name: '常规' })).toBeNull()
  expect(page.hasAttribute('data-density')).toBe(false)
  expect(page.parentElement?.dataset.theme).toBe('dark')
  expect(page.hasAttribute('data-theme')).toBe(false)
  expect(location.href).toBe(url)

  const length = history.length
  go('指标与对比')
  expect(history.length).toBe(length + 1)
  expect(location.pathname + location.search + location.hash).toBe('/workspace?page=metrics&tab=1')
  expect(history.state).toEqual({ key: 'host', idx: 3 })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens shared links, follows the back button and reacts to navigation by the host', async () => {
  history.replaceState(null, '', '/workspace?section=samples&view=quote')
  const { container, rerender } = render(<DesignShowcaseView />)
  expect(current()).toEqual(['明细录入'])
  expect(location.search).toBe('?page=lines')
  expect(container.querySelector('.sw-showcase')?.hasAttribute('data-density')).toBe(false)
  go('基础控件')
  fireEvent.click(screen.getByRole('link', { name: /待复核的测距报告/ }))
  expect(current()).toEqual(['数据视图'])
  expect(screen.getByRole('list', { name: '项目卡片' })).toBeTruthy()
  history.back()
  await waitFor(() => expect(current()).toEqual(['基础控件']))
  history.back()
  await waitFor(() => expect(current()).toEqual(['明细录入']))
  history.pushState(null, '', '/workspace')
  rerender(<DesignShowcaseView />)
  expect(current()).toEqual(['基础控件'])
})
