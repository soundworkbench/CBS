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

it('shows all six months for four lines and updates the selected delivery note in sample C', () => {
  openLab('page=sample-c&theme=dark&density=compact')
  const matrix = screen.getByRole('table', { name: '各产线月度交付与良率热力矩阵' })
  const table = within(matrix)
  expect(screen.getByRole('table', { name: '各产品线交付量' }).compareDocumentPosition(matrix)
    & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(matrix.compareDocumentPosition(screen.getByRole('treegrid')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(table.getAllByRole('rowheader')).toHaveLength(4)
  expect(table.getAllByRole('columnheader')).toHaveLength(6)
  expect(table.getAllByRole('button')).toHaveLength(24)
  const note = within(matrix.closest('section')!).getByRole('status')
  fireEvent.click(table.getByRole('button', { name: /温度校准.*3月/ }))
  expect(table.getByRole('button', { pressed: true }).textContent).toBe('20 台 · 95.5%')
  expect(note.textContent).toBe('温度校准 3月交付 20 台，占当月交付量的 21.3%，良率 95.5%。')
  fireEvent.click(table.getByRole('button', { name: /光学测量.*6月/ }))
  expect(table.getByRole('button', { pressed: true }).textContent).toBe('40 台 · 99.2%')
  expect(note.textContent).toBe('光学测量 6月交付 40 台，占当月交付量的 35.1%，良率 99.2%。')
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

it('limits ledger bulk actions to matching rows and clears selection on Escape or filter changes', () => {
  openLab('page=sample-a')
  const all = screen.getByRole('checkbox', { name: '全选当前项目' })
  fireEvent.click(screen.getByRole('checkbox', { name: '选择激光测距模块' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(all.getAttribute('aria-checked')).toBe('mixed')
  fireEvent.click(screen.getByRole('checkbox', { name: '选择微压差变送器' }))
  expect(screen.getByText('已选 2 项')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(all.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(all)
  expect(screen.getByText('已选 10 项')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /进行中/ }))
  expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()
  expect(screen.getAllByRole('row')).toHaveLength(5)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '传感组' } })
  expect(screen.getByRole('button', { name: /进行中.*2/, pressed: true })).toBeTruthy()
  fireEvent.click(all)
  fireEvent.click(screen.getByRole('button', { name: '关注' }))
  fireEvent.click(screen.getByRole('button', { name: '重置' }))
  expect(screen.getAllByRole('img', { name: '已关注' })).toHaveLength(2)
  fireEvent.click(all)
  fireEvent.click(screen.getByRole('button', { name: '取消关注' }))
  expect(screen.queryByRole('img', { name: '已关注' })).toBeNull()
})

it('opens a review opportunity from a deep link and keeps stage, history and documents in sync', () => {
  openLab('page=sample-b&drawer=open&theme=dark')
  const drawer = within(screen.getByRole('dialog', { name: '高温炉红外监测' }))
  const steps = drawer.getByRole('navigation', { name: '阶段进度' })
  const timeline = within(drawer.getByRole('list', { name: '审批与跟进记录' }))
  expect(drawer.getByText('关联单据')).toBeTruthy()
  expect(drawer.getByText('OP-205-02')).toBeTruthy()
  expect(timeline.getByText('待审批')).toBeTruthy()
  fireEvent.click(within(steps).getByText('已签约'))
  expect(timeline.queryByText('待审批')).toBeNull()
  expect(drawer.getByText('已归档')).toBeTruthy()
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  expect(location.search).not.toContain('drawer=')
  expect(location.search).toContain('theme=dark')
  expect(within(screen.getByRole('region', { name: '已签约' })).getByText('高温炉红外监测')).toBeTruthy()
})

it('uses the same delivery scale in both charts and aligns the totals with all numeric columns', () => {
  openLab('page=sample-c')
  const chart = screen.getByRole('img', { name: '月度交付量' })
  const ticks = () => Array.from(chart.querySelectorAll('[data-slot="chart-grid"] text'), el => el.textContent)
  expect(ticks()).toEqual(['0', '40', '80', '120'])
  fireEvent.click(screen.getByRole('tab', { name: '折线' }))
  expect(chart.querySelectorAll('polyline')).toHaveLength(2)
  expect(ticks()).toEqual(['0', '40', '80', '120'])
  const table = screen.getByRole<HTMLTableElement>('table', { name: '各产品线交付量' })
  expect(table.rows.length).toBe(6)
  for (const row of Array.from(table.rows)) {
    expect(Array.from(row.cells).slice(1, 4).map(cell => cell.align)).toEqual(['right', 'right', 'right'])
  }
  expect(Array.from(table.tFoot!.rows[0]!.cells, cell => cell.textContent)).toEqual(['合计', '120', '114', '95.0%', '差 6 台'])
})

it('opens the sample modal with one actionable error and two editable attachments', () => {
  openLab('page=sample-b&modal=open&theme=dark&density=compact')
  const dialog = within(screen.getByRole('dialog', { name: '新建商机' }))
  const summary = within(dialog.getByRole('alert'))
  expect(summary.getAllByRole('listitem')).toHaveLength(1)
  const amount = dialog.getByRole('spinbutton', { name: '预计金额（万元）' })
  expect(amount.getAttribute('aria-invalid')).toBe('true')
  fireEvent.click(summary.getByRole('button', { name: /预计金额/ }))
  expect(document.activeElement).toBe(amount)
  const files = within(dialog.getByRole('list', { name: '附件列表' }))
  expect(files.getAllByRole('listitem')).toHaveLength(2)
  fireEvent.click(files.getByRole('button', { name: '移除 设备报价明细.xlsx' }))
  expect(files.getAllByRole('listitem')).toHaveLength(1)
  fireEvent.change(amount, { target: { value: '28' } })
  expect(dialog.queryByRole('alert')).toBeNull()
  fireEvent.click(dialog.getByRole('button', { name: '创建商机' }))
  expect(location.search).not.toContain('modal=')
  expect(location.search).toContain('theme=dark')
  expect(location.search).toContain('density=compact')
  fireEvent.click(screen.getByText('光学测量系统升级'))
  const drawer = within(screen.getByRole('dialog'))
  expect(drawer.getByText('测量系统需求书.pdf')).toBeTruthy()
  expect(drawer.queryByText('设备报价明细.xlsx')).toBeNull()
  expect(drawer.queryByRole('button', { name: /移除/ })).toBeNull()
})

it('discards the sample on cancel, then blocks blank titles and fractional amounts', () => {
  openLab('page=sample-b&modal=open')
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(location.search).not.toContain('modal=')
  fireEvent.click(screen.getByRole('button', { name: '新建商机' }))
  expect(screen.queryByRole('list', { name: '附件列表' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  const title = screen.getByLabelText<HTMLInputElement>('商机名称')
  expect(title.value).toBe('')
  fireEvent.change(title, { target: { value: '   ' } })
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '1.5' } })
  fireEvent.click(screen.getByRole('button', { name: '创建商机' }))
  expect(document.activeElement).toBe(title)
  expect(within(screen.getByRole('alert')).getAllByRole('listitem')).toHaveLength(2)
})

it('adds and removes local files in the foundation example', () => {
  openLab('page=foundation')
  const file = new File(['report'], '验证说明.pdf')
  fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [file] } })
  expect(screen.getByText(file.name)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '移除 验证说明.pdf' }))
  expect(screen.queryByText(file.name)).toBeNull()
  expect(screen.getByText('精度验证报告.pdf')).toBeTruthy()
})

it('opens schedule details from task bars and milestones in the sample C roadmap', () => {
  openLab('page=sample-c&focus=gantt&theme=dark')
  const region = screen.getByRole('region', { name: '2026 上半年产品研发与交付路线图' })
  expect(region.closest('[data-lab-section="gantt"]')).toBeTruthy()
  const chart = within(region)
  expect(region.querySelectorAll('[data-slot="gantt-bar"]')).toHaveLength(7)
  expect(region.querySelectorAll('[data-slot="gantt-milestone"]')).toHaveLength(3)
  expect(chart.getByText('今日').getAttribute('datetime')).toBe('2026-06-08')
  fireEvent.click(chart.getByRole('tab', { name: '季' }))
  expect(chart.getByText('Q2')).toBeTruthy()
  const group = chart.getByRole('button', { name: /方案设计/ })
  fireEvent.click(group)
  expect(chart.queryByRole('button', { name: /方案冻结/ })).toBeNull()
  fireEvent.click(group)
  expect(chart.getByRole('button', { name: /方案冻结/ })).toBeTruthy()
  fireEvent.click(chart.getByRole('tab', { name: '月' }))
  expect(chart.getByText('6月')).toBeTruthy()
  const task = chart.getByRole('button', { name: /关键器件备料/ })
  fireEvent.click(task.querySelector('[data-slot="gantt-bar"]')!)
  const drawer = within(screen.getByRole('dialog', { name: '关键器件备料' }))
  expect(drawer.getByText(/进度 83%/)).toBeTruthy()
  expect(drawer.getByRole('navigation', { name: '所属阶段' })
    .querySelector('[aria-current="step"]')?.textContent).toContain('试产交付')
  expect(drawer.getByRole('list', { name: '排期详情' }).textContent).toContain('试产评审')
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  expect(task.getAttribute('aria-pressed')).toBe('false')
  const node = chart.getByRole('button', { name: /样机验证/ })
  fireEvent.click(node.querySelector('[data-slot="gantt-milestone"]')!)
  expect(screen.getByRole('dialog', { name: '样机验证' }).textContent).toContain('批准首批试产')
})
