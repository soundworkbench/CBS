// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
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

it.each([
  ['foundation', '基础控件'],
  ['collection', '数据视图'],
  ['feed', '信息流'],
  ['metrics', '指标与对比'],
  ['standards', '规范与能力'],
])('opens embedded %s with only the section header above the content', (page, title) => {
  history.replaceState(null, '', '/design?page=' + page)
  const { container } = render(<DesignShowcaseView />)
  expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
  expect(screen.getAllByRole('heading', { name: title })).toHaveLength(1)
  expect(screen.queryByRole('heading', { name: '设计系统' })).toBeNull()
  expect(screen.queryByText(/CBS 全司统一设计系统/)).toBeNull()
  expect(screen.queryByRole('tab', { name: /基础与规范|浏览与分析|操作与详情/ })).toBeNull()
  expect(screen.queryByRole('combobox', { name: '筛选组件' })).toBeNull()
  expect(container.querySelector('.lab-topnav, .lab-subnav, .lab-frame > [role="tablist"]')).toBeNull()
  expect(container.querySelector('.lab-frame')?.firstElementChild?.classList.contains('sw-ann-stage')).toBe(true)
})

const templates = ['record', 'triage', 'lines', 'relations']
const labels = ['记录详情', '分栏分诊', '明细录入', '关系与蓝图']

it.each(templates)('opens embedded %s with one row of template links and working annotations', page => {
  history.replaceState(null, '', '/design?page=' + page)
  const { container } = render(<DesignShowcaseView />)
  expect(screen.getByRole('heading', { level: 1, name: '页面样板' })).toBeTruthy()
  expect(container.querySelector('.lab-topnav, .lab-subnav')).toBeNull()
  expect(container.querySelectorAll('.lab-frame > [role="tablist"]')).toHaveLength(1)
  const list = screen.getByRole('tablist', { name: '页面样板' })
  expect(list.classList.contains('sw-tabs')).toBe(true)
  const tabs = within(list).getAllByRole('tab')
  expect(tabs.map(tab => tab.textContent)).toEqual(labels)
  expect(tabs.map(tab => tab.getAttribute('href'))).toEqual(templates.map(key => '?page=' + key))
  expect(within(list).getByRole('tab', { selected: true }).textContent).toBe(labels[templates.indexOf(page)])
  expect(container.querySelector('.lab-scenes[data-embedded]')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '开启批注 (C)' }))
  expect(screen.getByTestId('annotation-overlay').dataset.annotating).toBe('true')
  expect(screen.getByText(/批注模式已开启/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '退出批注 (Esc)' }))
  fireEvent.click(screen.getByRole('button', { name: '批注清单' }))
  expect(screen.getByRole('dialog', { name: '批注清单' })).toBeTruthy()
})

it('keeps template tab focus, content and host history in sync', async () => {
  history.replaceState({ idx: 3 }, '', '/design?page=record&scene=empty&tab=1')
  render(<DesignShowcaseView />)
  const tabs = within(screen.getByRole('tablist', { name: '页面样板' }))
  const selected = () => tabs.getByRole('tab', { selected: true })
  expect(selected().textContent).toBe('记录详情')
  fireEvent.keyDown(selected(), { key: 'ArrowLeft' })
  expect(selected().textContent).toBe('关系与蓝图')
  expect(document.activeElement).toBe(selected())
  expect(location.search).toBe('?page=relations&tab=1')
  fireEvent.keyDown(selected(), { key: 'ArrowRight' })
  expect(document.activeElement).toBe(selected())
  expect(screen.getByRole('article', { name: '互易校准仪' })).toBeTruthy()
  fireEvent.click(tabs.getByRole('tab', { name: '分栏分诊' }))
  expect(screen.getByRole('region', { name: '待处理事项' })).toBeTruthy()
  fireEvent.keyDown(selected(), { key: 'ArrowRight' })
  expect(location.pathname + location.search).toBe('/design?page=lines&tab=1')
  expect(history.state).toEqual({ idx: 3 })
  expect(screen.getByRole('table', { name: '报价明细' })).toBeTruthy()
  history.back()
  await waitFor(() => expect(selected().textContent).toBe('分栏分诊'))
})

it('renders the non-embedded lazy entry and all nine consolidated components without errors', async () => {
  const errors = vi.spyOn(console, 'error')
  const Showcase = React.lazy(() => import('../src/showcase'))
  render(<React.Suspense fallback={null}><Showcase embedded={false} /></React.Suspense>)
  expect(await screen.findByRole('heading', { name: '设计系统' })).toBeTruthy()
  expect(screen.queryByText('共享组件实验室')).toBeNull()
  // The host page already has a main landmark.
  expect(screen.queryByRole('main')).toBeNull()
  expect(current()).toEqual(['基础控件'])
  expect(screen.getByRole('button', { name: '打开弹窗' })).toBeTruthy()
  expect(screen.getByRole('navigation', { name: '项目阶段' })).toBeTruthy()
  expect(screen.getByRole('list', { name: '里程碑记录' })).toBeTruthy()

  go('规范与能力')
  expect(screen.getByRole('heading', { name: '开源技术底座与选型' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '四层表面去套框法则（L0–L3）' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '单点设计令牌（实时生效 · 一键复制）' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: '8 条用户体验铁律' })).toBeTruthy()
  expect(document.querySelectorAll('.lab-ds-iron-rules > li')).toHaveLength(8)
  expect(screen.getByText('体验红线')).toBeTruthy()
  expect(document.querySelectorAll('.lab-rules > li')).toHaveLength(13)
  expect(screen.getAllByText('复用入口')).toHaveLength(7)
  expect(screen.getAllByText('适用范围')).toHaveLength(7)
  expect(screen.getByRole('heading', { name: '跨项目接入指南' })).toBeTruthy()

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
  expect(screen.getByRole('article', { name: '互易校准仪' })).toBeTruthy()
  go('关系与蓝图')
  expect(screen.getByRole('region', { name: '产品与模组关系' })).toBeTruthy()
  expect(screen.getByRole('treegrid')).toBeTruthy()

  expect(errors).not.toHaveBeenCalled()
})

it('leaves the address of the host alone until a component is chosen', () => {
  history.replaceState({ key: 'host', idx: 3 }, '', '/workspace?page=host&drawer=open&modal=open&view=card&tab=1#current')
  const url = location.href
  const { container } = render(<div data-theme="dark">
    <DesignShowcaseView initialTab="samples" locale="zh-CN" embedded={false} />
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
  const { container, rerender } = render(<DesignShowcaseView embedded={false} />)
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
  rerender(<DesignShowcaseView embedded={false} />)
  expect(current()).toEqual(['基础控件'])
})

it('reads live color tokens via getComputedStyle and reports clipboard success or failure honestly', async () => {
  document.documentElement.style.setProperty('--sw-accent', 'rgb(18, 52, 86)')
  try {
    render(<DesignShowcaseView initialTab="standards" />)
    await waitFor(() => {
      expect(document.querySelector('[data-token-var="--sw-accent"]')?.textContent).toBe('rgb(18, 52, 86)')
    })

    const copyBtn = screen.getByRole('button', { name: '复制 --sw-accent' })

    // Clipboard unavailable -> must report failure, never false-positive copied
    const originalClipboard = navigator.clipboard
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    fireEvent.click(copyBtn)
    await waitFor(() => expect(copyBtn.textContent).toContain('复制失败'))
    expect(copyBtn.textContent).not.toContain('已复制')

    // Clipboard rejects -> must report failure
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    })
    fireEvent.click(copyBtn)
    await waitFor(() => expect(copyBtn.textContent).toContain('复制失败'))
    expect(copyBtn.textContent).not.toContain('已复制')

    // Clipboard resolves -> reports copied
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    fireEvent.click(copyBtn)
    await waitFor(() => expect(copyBtn.textContent).toContain('已复制'))
    expect(writeText).toHaveBeenCalledWith('var(--sw-accent)')

    Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true })
  } finally {
    document.documentElement.style.removeProperty('--sw-accent')
  }
})

it('loads .lab-ds- styles through the showcase.css -> lab/samples.css chain', () => {
  const showcaseCss = readFileSync(join(__dirname, '../src/showcase.css'), 'utf8')
  const samplesCss = readFileSync(join(__dirname, '../lab/samples.css'), 'utf8')
  expect(showcaseCss).toContain('@import "../lab/samples.css";')
  expect(samplesCss).toContain('.lab-ds-')
  expect(samplesCss).toContain('.lab-ds-copy-btn')
  expect(samplesCss).toContain('.lab-ds-iron-rules')
  expect(samplesCss).toContain('flex: 1 1 12rem;')
  expect(samplesCss).toContain('max-width: 50%;')
  expect(samplesCss).toContain('.lab-ds-kv-value')
  expect(samplesCss).toContain('text-overflow: ellipsis;')
  expect(samplesCss).toContain('flex-shrink: 0;')
})

it('renders L3 popover shadow summary with full value tooltip and valid integration snippet', async () => {
  const longShadow = '0 4px 12px rgb(15 23 42 / 0.08), 0 18px 48px -12px rgb(15 23 42 / 0.2)'
  document.documentElement.style.setProperty('--sw-shadow-popover', longShadow)
  try {
    render(<DesignShowcaseView initialTab="standards" />)
    await waitFor(() => {
      const shadowVal = screen.getByTitle(longShadow)
      expect(shadowVal.textContent).toBe('分层柔和投影')
      expect(shadowVal.className).toContain('lab-ds-kv-value')
    })

    const integration = document.getElementById('standards-integration')!
    expect(integration.textContent).toContain('仓内私有共享包')
    expect(integration.textContent).toContain('workspace:*')
    expect(integration.textContent).toContain('<Button>新建记录</Button>')
    expect(integration.textContent).toContain('<StatusPill tone="ok">已就绪</StatusPill>')
    expect(integration.textContent).not.toContain('variant="primary"')
    expect(integration.textContent).not.toContain('tone="success"')
  } finally {
    document.documentElement.style.removeProperty('--sw-shadow-popover')
  }
})

it('presents all four record detail forms (A/B/C/D) interactively in the record showcase', () => {
  render(<DesignShowcaseView initialTab="record" />)

  // B 型: 工程宽画布 (MEMS BOM) with zero-jump right inspector linkage
  fireEvent.click(screen.getByRole('radio', { name: 'B 型 · 工程宽画布 (MEMS BOM)' }))
  const bomArticle = screen.getByRole('article', { name: '128 阵元 MEMS 声学阵列模组 BOM' })
  expect(bomArticle.dataset.preset).toBe('engineering-wide')
  fireEvent.click(within(bomArticle).getByText('并行波束成形 FPGA 处理器'))
  expect(within(bomArticle).getByRole('complementary', { name: '器件检查器' }).textContent).toContain('IC-FPGA-XC7')

  // C 型: 合规阶段流 (QMS 8D) with gate unlock
  fireEvent.click(screen.getByRole('radio', { name: 'C 型 · 合规阶段流 (QMS 8D)' }))
  const capaArticle = screen.getByRole('article', { name: '8D 质量纠正与预防 · 低温频响漂移' })
  expect(capaArticle.dataset.preset).toBe('workflow-2col')
  expect(within(capaArticle).getByRole<HTMLButtonElement>('button', { name: '流转至下一阶段 (2/3)' }).disabled).toBe(true)
  fireEvent.click(within(capaArticle).getByRole('checkbox', { name: '声学实验室签核根因验证报告' }))
  expect(within(capaArticle).getByRole<HTMLButtonElement>('button', { name: '流转至下一阶段 (3/3)' }).disabled).toBe(false)

  // D 型: 悬浮抽屉分拣 (缺陷队列)
  fireEvent.click(screen.getByRole('radio', { name: 'D 型 · 悬浮抽屉分拣 (缺陷队列)' }))
  fireEvent.click(screen.getByRole('button', { name: '开始连续分拣' }))
  const dialog = screen.getByRole('dialog')
  expect(dialog.textContent).toContain('BUG-2026-312')
  fireEvent.click(within(dialog).getByRole('button', { name: '下一条' }))
  expect(screen.getByRole('dialog').textContent).toContain('BUG-2026-315')
})
