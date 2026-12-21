// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Lab } from '../lab/Lab'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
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

it.each([
  ['foundation', '基础组件矩阵'],
  ['sample-a', '仪器研发台账'],
  ['sample-b', '销售商机看板'],
  ['sample-c', '经营驾驶舱'],
])('renders %s from a dark compact deep link', (page, title) => {
  openLab(`page=${page}&theme=dark&density=compact`)
  expect(screen.getByRole('heading', { name: title })).toBeTruthy()
  expect(document.documentElement.dataset.theme).toBe('dark')
  expect(document.documentElement.classList.contains('dark')).toBe(true)
  expect(document.documentElement.dataset.density).toBe('compact')
})

it('normalizes unknown values and replaces settings without changing the mount point or other parameters', async () => {
  const user = userEvent.setup()
  openLab('page=unknown&theme=other&density=wide&run=1')
  const root = document.documentElement
  expect(screen.getByText('基础组件矩阵')).toBeTruthy()
  expect(root.dataset.theme).toBe('light')
  expect(root.dataset.density).toBe('comfortable')
  const length = history.length
  for (const name of ['深色', '紧凑', 'A · 项目台账']) {
    await user.click(screen.getByRole('tab', { name }))
  }
  expect(history.length).toBe(length)
  expect(location.pathname).toBe('/kit-lab/')
  expect(Object.fromEntries(new URLSearchParams(location.search))).toEqual({
    page: 'sample-a', theme: 'dark', density: 'compact', run: '1',
  })
  expect(root.classList.contains('dark')).toBe(true)
  expect(screen.getByText('仪器研发台账')).toBeTruthy()
  await user.click(screen.getByRole('tab', { name: '浅色' }))
  expect(root.dataset.theme).toBe('light')
  expect(root.classList.contains('dark')).toBe(false)
  expect(location.search).toContain('theme=light')
})

it('opens and dismisses the foundation overlays at the root path', () => {
  render(<Lab />)
  expect(location.pathname).toBe('/')
  for (const [trigger, role, close] of [
    ['打开弹窗', 'dialog', '知道了'], ['重置表单', 'alertdialog', '取消'], ['打开右侧抽屉', 'dialog', '关闭'],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: trigger }))
    fireEvent.click(within(screen.getByRole(role)).getByRole('button', { name: close }))
    expect(screen.queryByRole(role)).toBeNull()
  }
})

it('navigates the filtered ledger in the drawer and keeps results in card mode', () => {
  openLab('page=sample-a')
  expect(screen.getAllByRole('row')).toHaveLength(11)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '光学组' } })
  expect(screen.getAllByRole('row')).toHaveLength(4)
  fireEvent.click(screen.getByText('激光测距模块'))
  const drawer = within(screen.getByRole('dialog'))
  expect(drawer.getByText('RD-101')).toBeTruthy()
  expect(drawer.getByText('关联单据')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(drawer.getByText('RD-104')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowUp' })
  expect(drawer.getByText('RD-101')).toBeTruthy()
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(screen.getAllByRole('button', { name: /RD-/ })).toHaveLength(3)
  fireEvent.click(screen.getByText('光谱采集终端'))
  expect(within(screen.getByRole('dialog')).getByText('RD-110')).toBeTruthy()
})

it('moves opportunities through both board and drawer callbacks and recalculates totals', () => {
  openLab('page=sample-b')
  const column = (name: string) => within(screen.getByRole('region', { name }))
  const title = '光学检测线扩容'
  fireEvent.click(column('需求确认').getAllByText('推进阶段')[0]!)
  expect(column('需求确认').queryByText(title)).toBeNull()
  expect(column('方案报价').getByText('162 万元')).toBeTruthy()
  fireEvent.click(column('方案报价').getByText(title))
  const steps = screen.getByRole('navigation', { name: '阶段进度' })
  expect(steps.querySelector('[aria-current="step"]')?.textContent).toContain('方案报价')
  fireEvent.click(within(steps).getByText('商务评审'))
  expect(steps.querySelector('[aria-current="step"]')?.textContent).toContain('商务评审')
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  expect(column('商务评审').getByText(title)).toBeTruthy()
  expect(column('商务评审').getByText('122 万元')).toBeTruthy()
})

it('creates a local opportunity in the first column', () => {
  openLab('page=sample-b')
  fireEvent.click(screen.getByRole('button', { name: '新建商机' }))
  fireEvent.change(screen.getByLabelText('商机名称'), { target: { value: '压力检测台' } })
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '36' } })
  fireEvent.click(screen.getByRole('button', { name: '创建商机' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(within(screen.getByRole('region', { name: '需求确认' })).getByText('压力检测台')).toBeTruthy()
})

it('renders the dashboard chart, table and a collapsible four-level blueprint', () => {
  openLab('page=sample-c')
  expect(screen.getByRole('img', { name: '月度交付量' })).toBeTruthy()
  expect(screen.getByRole('table', { name: '各产品线交付量' })).toBeTruthy()
  expect(screen.getByText('订单拆分').closest('[aria-level]')?.getAttribute('aria-level')).toBe('4')
  fireEvent.click(screen.getByRole('button', { name: '收起 批次排期' }))
  expect(screen.queryByText('订单拆分')).toBeNull()
})

it('announces ledger counts and keeps the project drawer reachable from the keyboard after filtering', async () => {
  const user = userEvent.setup()
  openLab('page=sample-a&theme=dark&density=compact')
  const count = screen.getByRole('status')
  const reset = screen.getByRole<HTMLButtonElement>('button', { name: '重置' })
  expect(count.textContent).toBe('10 / 10 项')
  expect(reset.disabled).toBe(true)
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: 'rd-101' } })
  expect(count.textContent).toBe('1 / 10 项')
  expect(reset.disabled).toBe(false)
  const project = screen.getByRole('button', { name: '激光测距模块' })
  expect(project.getAttribute('aria-haspopup')).toBe('dialog')
  project.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('dialog', { name: '激光测距模块' })).toBeTruthy()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(reset)
  expect(count.textContent).toBe('10 / 10 项')
  fireEvent.click(screen.getByText('RD-102'))
  expect(screen.getByRole('dialog', { name: '微压差变送器' })).toBeTruthy()
})

it('keeps the live field description connected when the project code becomes valid', () => {
  openLab('page=foundation')
  const field = screen.getByRole('textbox', { name: '项目编号' })
  const help = document.getElementById(field.getAttribute('aria-describedby')!)
  expect(field.getAttribute('aria-invalid')).toBe('true')
  expect(help?.textContent).toContain('RD-101')
  fireEvent.change(field, { target: { value: 'RD-101' } })
  expect(field.getAttribute('aria-invalid')).toBe('false')
  expect(help?.textContent).toBe('编号格式正确')
})
