// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import {
  GanttTimeline, type GanttGroup, type GanttItem, type GanttScale, type GanttTimelineProps,
} from '@soundworkbench/workbench-kit'
import { GanttTimeline as RecordsTimeline } from '../src/records'

afterEach(cleanup)

const task: GanttItem = {
  id: 'task', groupId: 'design', title: '绘制图纸', code: 'T-01', owner: '设计组', statusLabel: '进行中',
  start: '2026-01-01', end: '2026-01-30', progress: 60,
}
const milestone: GanttItem = {
  id: 'gate', groupId: 'review', title: '图纸评审', kind: 'milestone',
  start: '2026-02-01', end: '2026-02-01',
}
const groups: GanttGroup[] = [
  { id: 'design', title: '设计', subtitle: '工程图' }, { id: 'review', title: '审核' },
]
const props = {
  rangeStart: '2026-01-01', rangeEnd: '2026-06-30', today: '2026-03-01',
  items: [task, milestone], groups,
} satisfies GanttTimelineProps
const slot = (name: string) => document.querySelector<HTMLElement>(`[data-slot="gantt-${name}"]`)!
const periods = () => Array.from(document.querySelectorAll('[data-slot="gantt-period"]'), node => node.textContent)
const quarters = ['2026 Q1', '2026 Q2', '2026 Q3', '2026 Q4']
const viewport = () => screen.getByRole('group', { name: '排期时间轴' })
function trackWidth() {
  const board = viewport().querySelector<HTMLElement>('.sw-rc-gantt-board')!
  return Number(board.style.width.match(/([\d.]+)px/)?.[1])
}

it('exports both entry points and changes calendar density without moving the data', async () => {
  expect(RecordsTimeline).toBe(GanttTimeline)
  const user = userEvent.setup()
  const onScaleChange = vi.fn<(scale: GanttScale) => void>()
  render(<GanttTimeline {...props} onScaleChange={onScaleChange} />)
  expect(periods()).toEqual(['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月'])
  const month = trackWidth()
  expect(month).toBeCloseTo(273 * 5.2)
  expect(slot('today').getAttribute('datetime')).toBe(props.today)
  expect(slot('today').textContent).toBe('今日')
  expect(parseFloat(slot('bar').style.width)).toBeCloseTo(3000 / 273)
  expect(slot('progress').style.width).toBe('60%')
  expect(parseFloat(slot('milestone').style.getPropertyValue('--sw-gantt-date'))).toBeCloseTo(3150 / 273)
  expect(parseFloat(slot('today').closest<HTMLElement>('[data-today]')!.style
    .getPropertyValue('--sw-gantt-today'))).toBeCloseTo(5950 / 273)
  expect(screen.getByText('60%')).toBeTruthy()
  await user.click(screen.getByRole('tab', { name: '季' }))
  expect(onScaleChange).toHaveBeenCalledWith('quarter')
  expect(periods()).toEqual(quarters)
  const quarter = trackWidth()
  expect(quarter).toBeCloseTo(365 * 2.2)
  expect(quarter).toBeLessThan(month)
  expect(parseFloat(slot('bar').style.width)).toBeCloseTo(3000 / 365)
  await user.click(screen.getByRole('tab', { name: '周' }))
  expect(trackWidth()).toBe(181 * 16)
  expect(trackWidth()).toBeGreaterThan(month)
  expect(periods().slice(0, 3)).toEqual(['1/1', '1/5', '1/12'])
  expect(parseFloat(slot('bar').style.width)).toBeCloseTo(3000 / 181)
  await user.click(screen.getByRole('tab', { name: '月' }))
  expect(periods()).toHaveLength(9)
})

it('aligns partial quarters and labels padded months across the new year', () => {
  const span = { rangeStart: '2025-11-18', rangeEnd: '2026-02-10', items: [task] }
  const { rerender } = render(<GanttTimeline {...span} scale="quarter" />)
  expect(periods()).toEqual(['2025 Q4', '2026 Q1', '2026 Q2', '2026 Q3'])
  expect(parseFloat(slot('bar').style.left)).toBeCloseTo(9200 / 365)
  rerender(<GanttTimeline {...span} scale="month" />)
  expect(periods()).toHaveLength(9)
  expect(periods().slice(0, 3)).toEqual(['2025年11月', '2025年12月', '2026年1月'])
  rerender(<GanttTimeline {...span} rangeEnd="2027-01-01" scale="quarter" />)
  expect(periods()).toEqual(['2025 Q4', ...quarters, '2027 Q1'])
})

it('keeps task names sticky over the horizontally scrollable calendar', () => {
  render(<GanttTimeline {...props} />)
  expect(screen.getByText(task.title).closest('.sw-rc-gantt-fixed')).toBeTruthy()
  const css = readFileSync(resolve(__dirname, '../src/records.css'), 'utf8')
  expect(css).toMatch(/\.sw-rc-gantt-fixed\s*\{[^}]*position: sticky;[^}]*left: 0;[^}]*box-shadow:/)
  expect(css).toMatch(/\.sw-rc-gantt-scroll\s*\{[^}]*overflow-x: auto;[^}]*scrollbar-width: thin;/)
  expect(css).toContain('.sw-rc-gantt-scroll::-webkit-scrollbar-thumb')
})

it('starts rows with names by default and keeps codes in tooltips, accessible names and selection', () => {
  const items = [task, { ...milestone, code: 'M-01', summary: '确认图纸' }]
  const onSelectItem = vi.fn()
  render(<GanttTimeline {...props} items={items} onSelectItem={onSelectItem} />)
  for (const item of items) {
    const row = screen.getByRole('button', { name: new RegExp(item.title) })
    expect(row.querySelector('code')).toBeNull()
    expect(row.textContent?.startsWith(item.title)).toBe(true)
    expect(row.textContent).not.toContain(item.code)
    expect(row.title).toContain(item.code)
    expect(row.getAttribute('aria-label')).toContain(item.code)
    fireEvent.click(row)
    expect(onSelectItem).toHaveBeenLastCalledWith(item)
  }
})

it('prefixes task and milestone names with available codes when showCode is enabled', () => {
  const items = [task, { ...milestone, code: 'M-01' }, { ...task, id: 'extra', title: '核对', code: undefined }]
  render(<GanttTimeline {...props} items={items} showCode={true} />)
  for (const item of items) {
    const row = screen.getByRole('button', { name: new RegExp(item.title) })
    expect(row.querySelector('code')?.textContent).toBe(item.code)
    expect(row.textContent?.startsWith((item.code ?? '') + item.title)).toBe(true)
  }
})

it('centers today within the visible lane and respects reduced motion', () => {
  render(<GanttTimeline {...props} scale="week" />)
  const view = viewport()
  Object.defineProperty(view, 'clientWidth', { value: 900 })
  Object.defineProperty(view.querySelector('.sw-rc-gantt-fixed'), 'offsetWidth', { value: 300 })
  view.scrollTo = vi.fn()
  const button = screen.getByRole('button', { name: '回到今日' })
  const left = 59.5 * 16 - 300
  fireEvent.click(button, { detail: 1 })
  expect(view.scrollTo).toHaveBeenLastCalledWith({ left, behavior: 'smooth' })
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  try {
    fireEvent.click(button, { detail: 1 })
    expect(view.scrollTo).toHaveBeenLastCalledWith({ left, behavior: 'auto' })
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(['week', 'month', 'quarter'] as const)('pans %s without activating the task and preserves ordinary presses', async scale => {
  const user = userEvent.setup()
  const onSelectItem = vi.fn()
  render(<GanttTimeline {...props} scale={scale} onSelectItem={onSelectItem} />)
  const view = viewport()
  Object.defineProperties(view, { clientWidth: { value: 600 }, scrollWidth: { value: trackWidth() + 300 } })
  const target = slot('bar')
  await user.pointer([
    { target, keys: '[MouseLeft>]', coords: { x: 500 } },
    { target, coords: { x: 410 } },
  ])
  expect(view.scrollLeft).toBe(90)
  expect(view.dataset.panning).toBe('true')
  await user.pointer({ target, keys: '[/MouseLeft]' })
  expect(view.dataset.panning).toBeUndefined()
  expect(onSelectItem).not.toHaveBeenCalled()
  expect(screen.queryByRole('button', { pressed: true })).toBeNull()
  await user.pointer([
    { target, keys: '[MouseLeft>]', coords: { x: 410 } },
    { target, coords: { x: 412 } },
    { target, keys: '[/MouseLeft]' },
  ])
  expect(onSelectItem).toHaveBeenCalledTimes(1)
  expect(onSelectItem).toHaveBeenCalledWith(task)
  expect(view.scrollLeft).toBe(90)
  const fixed = screen.getByText(task.title)
  await user.pointer([
    { target: fixed, keys: '[MouseLeft>]', coords: { x: 100 } },
    { target: fixed, coords: { x: 160 } },
    { target: fixed, keys: '[/MouseLeft]' },
  ])
  expect(view.scrollLeft).toBe(90)
})

it('collapses only the chosen group and keeps items without matching groups reachable', async () => {
  const user = userEvent.setup()
  render(<GanttTimeline {...props} items={[...props.items, { ...task, id: 'spare', groupId: 'other', title: '核价' }]} />)
  const design = screen.getByRole('button', { name: /设计.*工程图/, expanded: true })
  await user.click(design)
  expect(design.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText(task.title)).toBeNull()
  expect(screen.getByText('核价')).toBeTruthy()
  expect(slot('milestone')).toBeTruthy()
  await user.keyboard('{Enter}')
  expect(screen.getByText(task.title)).toBeTruthy()
})

it('uses one keyboard stop per item and selects from either side of a row', async () => {
  const user = userEvent.setup()
  const onSelectItem = vi.fn()
  render(<GanttTimeline {...props} showCode={true} onSelectItem={onSelectItem} />)
  const selected = () => screen.getByRole('button', { pressed: true })
  await user.click(slot('bar'))
  expect(onSelectItem).toHaveBeenLastCalledWith(task)
  expect(selected().textContent).toContain('T-01')
  await user.click(slot('milestone'))
  expect(onSelectItem).toHaveBeenLastCalledWith(milestone)
  expect(selected().getAttribute('aria-label')).toContain('里程碑')
  await user.keyboard(' ')
  expect(onSelectItem).toHaveBeenLastCalledWith(milestone)
  await user.click(screen.getByText(task.title))
  expect(selected().textContent).toContain('设计组')
  await user.keyboard('{Enter}')
  expect(onSelectItem).toHaveBeenLastCalledWith(task)
  expect(onSelectItem).toHaveBeenCalledTimes(5)
})

it('leaves controlled selection and scale to the caller', () => {
  const controlled = { ...props, onScaleChange: vi.fn(), onSelectItem: vi.fn() }
  const { rerender } = render(<GanttTimeline {...controlled} scale="month" selectedItemId={task.id} />)
  fireEvent.click(screen.getByRole('tab', { name: '季' }))
  fireEvent.click(slot('milestone'))
  expect(controlled.onScaleChange).toHaveBeenCalledWith('quarter')
  expect(controlled.onSelectItem).toHaveBeenCalledWith(milestone)
  expect(periods()).toHaveLength(9)
  expect(screen.getByRole('button', { pressed: true }).textContent).toContain(task.title)
  rerender(<GanttTimeline {...controlled} scale="quarter" selectedItemId={milestone.id} />)
  expect(periods()).toEqual(quarters)
  expect(screen.getByRole('button', { pressed: true }).textContent).toContain(milestone.title)
})

it('clips by inclusive calendar days across leap day and preserves progress against the full task', () => {
  render(<GanttTimeline rangeStart="2024-02-28" rangeEnd="2024-03-02" today="2024-03-03" items={[
    { ...task, start: '2024-02-27', end: '2024-03-01', progress: 50 },
    { id: 'single', title: '复核', start: '2024-03-02', end: '2024-03-02' },
    milestone,
  ]} />)
  expect(slot('today')).toBeNull()
  expect(screen.queryByRole('button', { name: '回到今日' })).toBeNull()
  expect(slot('milestone')).toBeNull()
  // The four requested days occupy part of the February–October calendar.
  expect(parseFloat(slot('bar').style.left)).toBeCloseTo(2700 / 274)
  expect(parseFloat(slot('bar').style.width)).toBeCloseTo(300 / 274)
  expect(parseFloat(slot('progress').style.width)).toBeCloseTo(100 / 3)
  const single = screen.getByRole('button', { name: /复核/ }).querySelector<HTMLElement>('[data-slot="gantt-bar"]')!
  expect(parseFloat(single.style.left)).toBeCloseTo(3000 / 274)
  expect(parseFloat(single.style.width)).toBeCloseTo(100 / 274)
})

it.each([
  { items: [] }, { rangeStart: '2026-02-30' }, { rangeEnd: '2025-12-31' }, { rangeStart: '2026-06-01' },
])('shows an empty state when no schedule can be drawn', overrides => {
  render(<GanttTimeline {...props} {...overrides} />)
  expect(screen.getByRole('status').textContent).toContain('暂无排期数据')
  expect(screen.queryByRole('button')).toBeNull()
  expect(slot('today')).toBeNull()
})

const parallel = { ...task, id: 'parallel', title: '核对清单', end: '2026-01-04' }
const linked = {
  ...props,
  items: [task, parallel, { ...milestone, dependsOn: [task.id, parallel.id] }],
  dependencies: [{ fromId: task.id, toId: milestone.id }],
}
const links = () => Array.from(document.querySelectorAll<SVGPathElement>('[data-slot="gantt-dependency"]'))
const toggleLinks = () => screen.getByRole('switch', { name: '依赖线' })
const togglePath = () => screen.getByRole('switch', { name: '关键路径' })

it('omits both controls and SVG until at least one dependency resolves', () => {
  const { rerender } = render(<GanttTimeline {...props} />)
  expect(screen.queryByRole('switch')).toBeNull()
  rerender(<GanttTimeline {...props} dependencies={[{ fromId: task.id, toId: 'unknown' }]} />)
  expect(screen.queryByRole('switch')).toBeNull()
  expect(slot('dependencies')).toBeNull()
})

it('toggles links independently of critical bars, milestones and legend', async () => {
  const user = userEvent.setup()
  render(<GanttTimeline {...linked} />)
  expect(toggleLinks().getAttribute('aria-checked')).toBe('true')
  expect(togglePath().getAttribute('aria-checked')).toBe('false')
  expect(slot('dependencies').getAttribute('aria-hidden')).toBe('true')
  expect(slot('dependencies').getAttribute('pointer-events')).toBe('none')
  expect(links()).toHaveLength(2)
  expect(slot('bar').dataset.critical).toBeUndefined()
  await user.click(togglePath())
  expect(togglePath().getAttribute('aria-checked')).toBe('true')
  expect(slot('bar').dataset.critical).toBe('true')
  expect(slot('milestone').dataset.critical).toBe('true')
  expect(screen.getByRole('button', { name: /核对清单/ }).querySelector('[data-critical="false"]')).toBeTruthy()
  expect(links().map(link => link.dataset.critical)).toEqual(['true', 'false'])
  const legend = screen.getByRole('list', { name: '排期图例' })
  expect(legend.textContent).toContain('关键路径')
  await user.click(toggleLinks())
  expect(slot('dependencies')).toBeNull()
  expect(slot('bar').dataset.critical).toBe('true')
  await user.click(toggleLinks())
  await user.click(togglePath())
  expect(links()).toHaveLength(2)
  expect(slot('milestone').dataset.critical).toBeUndefined()
  expect(legend.textContent).not.toContain('关键路径')
})

it('leaves controlled switches to the caller and honors an external path', () => {
  const changes = { onShowDependenciesChange: vi.fn(), onShowCriticalPathChange: vi.fn() }
  const { rerender } = render(<GanttTimeline {...linked} {...changes} showDependencies={false} showCriticalPath={false} />)
  fireEvent.click(toggleLinks())
  fireEvent.click(togglePath())
  expect(changes.onShowDependenciesChange).toHaveBeenCalledWith(true)
  expect(changes.onShowCriticalPathChange).toHaveBeenCalledWith(true)
  expect(links()).toHaveLength(0)
  expect(slot('bar').dataset.critical).toBeUndefined()
  rerender(<GanttTimeline {...linked} showDependencies showCriticalPath criticalPathIds={[parallel.id, milestone.id]} />)
  expect(links().map(link => link.dataset.critical)).toEqual(['false', 'true'])
  expect(slot('bar').dataset.critical).toBe('false')
  expect(slot('milestone').dataset.critical).toBe('true')
})

it('emphasizes adjacent links on hover and keeps the selected task highlighted', () => {
  render(<GanttTimeline {...linked} />)
  const row = screen.getByRole('button', { name: /绘制图纸/ })
  const active = () => links().filter(link => link.dataset.active)
  fireEvent.mouseEnter(row)
  expect(active().map(link => link.dataset.from)).toEqual([task.id])
  fireEvent.mouseLeave(row)
  expect(active()).toHaveLength(0)
  fireEvent.click(slot('milestone'))
  expect(active()).toHaveLength(2)
})

it('recomputes link geometry on zoom and removes links with either endpoint hidden', () => {
  const { rerender } = render(<GanttTimeline {...linked} />)
  const geometry = () => links()[0]!.getAttribute('d')
  const month = geometry()
  fireEvent.click(screen.getByRole('tab', { name: '季' }))
  const quarter = geometry()
  fireEvent.click(screen.getByRole('tab', { name: '周' }))
  expect(new Set([month, quarter, geometry()]).size).toBe(3)
  const design = screen.getByRole('button', { name: /工程图/ })
  const review = screen.getByRole('button', { name: /审核/ })
  for (const group of [design, review]) {
    fireEvent.click(group)
    expect(links()).toHaveLength(0)
    fireEvent.click(group)
    expect(links()).toHaveLength(2)
  }
  rerender(<GanttTimeline {...linked} rangeEnd="2026-01-31" />)
  expect(links()).toHaveLength(0)
})

it('keeps cyclic links inspectable and explains why automatic highlighting is unavailable', () => {
  render(<GanttTimeline {...linked} showCriticalPath dependencies={[{ fromId: milestone.id, toId: task.id }]} />)
  expect(links()).toHaveLength(3)
  expect(togglePath().hasAttribute('disabled')).toBe(true)
  expect(screen.getByRole('status').textContent).toContain('循环依赖')
  expect(slot('bar').dataset.critical).toBeUndefined()
})

it('aligns arrow tips to measured row centers including responsive row heights', () => {
  const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.dataset.ganttId === task.id) return new DOMRect(0, 70, 1000, 60)
    if (this.dataset.ganttId === milestone.id) return new DOMRect(0, 160, 1000, 44)
    return new DOMRect()
  })
  try {
    render(<GanttTimeline {...props} scale="week" dependencies={[
      { fromId: task.id, toId: milestone.id },
      { fromId: milestone.id, toId: task.id, type: 'SS' },
    ]} />)
    const [down, up] = links().map(link => link.getAttribute('d'))
    expect(down).toMatch(/^M 475 109 .*Q .* V 171 m /)
    expect(up).toMatch(/^M 504 173 .*Q .* V 111 m /)
  } finally {
    measure.mockRestore()
  }
})
