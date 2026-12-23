// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

it('keeps header period vertical dividers unbroken down to the body grid when today is shown', () => {
  const css = readFileSync(resolve(__dirname, '../src/records.css'), 'utf8')
  expect(css).not.toMatch(/\.sw-rc-gantt-board\[data-today\]\s+\.sw-rc-gantt-axis\s*\{[^}]*padding-bottom/)
  expect(css).toMatch(/\.sw-rc-gantt-axis\s*>\s*span\s*\{[^}]*align-self:\s*stretch;/)
  expect(css).toMatch(/\.sw-rc-gantt-board\[data-today\]\s+\.sw-rc-gantt-axis\s*>\s*span\s*\{[^}]*padding-bottom:\s*24px;/)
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
  const left = 20 + 59.5 * 16 - 300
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
const link = (from: string) => links().find(path => path.dataset.from === from)!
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
  expect(link(task.id).dataset.critical).toBe('true')
  expect(link(parallel.id).dataset.critical).toBe('false')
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
  expect(link(task.id).dataset.critical).toBe('false')
  expect(link(parallel.id).dataset.critical).toBe('true')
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

describe('viewport', () => {
  const lanes = 600
  // Every element reports the same sizes, as jsdom has no layout.
  function stubSize(width = 900) {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(300)
  }
  afterEach(() => { vi.restoreAllMocks() })
  const centered = (dayIndex: number, density: number) => 20 + dayIndex * density - lanes / 2
  const zoom = (name: string) => fireEvent.click(screen.getByRole('tab', { name }))

  it('opens on today without animation when today is in range', () => {
    stubSize()
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    try {
      render(<GanttTimeline {...props} scale="week" />)
      expect(viewport().scrollLeft).toBeCloseTo(centered(59.5, 16))
      expect(scrollTo).not.toHaveBeenCalled()
      cleanup()
      render(<GanttTimeline {...props} scale="week" today="2027-01-01" />)
      expect(viewport().scrollLeft).toBe(0)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('keeps the date in the middle when the scale changes', () => {
    stubSize()
    render(<GanttTimeline {...props} />)
    zoom('周')
    const view = viewport()
    // The user moves on to 1 May, 120 days into the calendar.
    view.scrollLeft = centered(120, 16)
    zoom('月')
    expect(view.scrollLeft).toBeCloseTo(centered(120, 5.2))
    // Out of reach in the quarter scale, but not forgotten.
    zoom('季')
    expect(view.scrollLeft).toBe(0)
    zoom('周')
    expect(view.scrollLeft).toBeCloseTo(centered(120, 16))
  })

  it('does not move when unrelated props change, and waits for a size before it starts', () => {
    stubSize(0)
    const { rerender } = render(<GanttTimeline {...props} scale="week" />)
    const view = viewport()
    expect(view.scrollLeft).toBe(0)
    vi.restoreAllMocks()
    stubSize()
    rerender(<GanttTimeline {...props} scale="month" />)
    rerender(<GanttTimeline {...props} scale="week" />)
    expect(view.scrollLeft).toBeCloseTo(centered(59.5, 16))
    view.scrollLeft = 40
    rerender(<GanttTimeline {...props} scale="week" selectedItemId={task.id} today="2026-04-01" />)
    expect(view.scrollLeft).toBe(40)
  })

  it('scrolls inside its own height under a pinned header', () => {
    const css = readFileSync(resolve(__dirname, '../src/interaction.css'), 'utf8')
    expect(css).toMatch(/\.sw-rc-gantt-scroll \{[^}]*max-height: var\(--sw-gantt-max-height[^}]*overflow-y: auto;/)
    expect(css).toMatch(/> \.sw-rc-gantt-header \{[^}]*position: sticky;[^}]*top: 0;[^}]*z-index: 4;/)
    // The corner cell is the header's own fixed cell, so it is pinned on both axes.
    render(<GanttTimeline {...props} />)
    expect(viewport().querySelector('.sw-rc-gantt-board > .sw-rc-gantt-header > .sw-rc-gantt-fixed')).toBeTruthy()
  })
})

it('describes each relation by name, type and lag, and highlights links on focus', () => {
  const items = [task, milestone, parallel]
  render(<GanttTimeline {...props} items={items} dependencies={[
    { fromId: task.id, toId: milestone.id, lagDays: 2 },
    { fromId: parallel.id, toId: milestone.id, type: 'SS', lagDays: -1 },
  ]} />)
  const describedBy = (name: RegExp) => {
    const id = screen.getByRole('button', { name }).getAttribute('aria-describedby')
    return id && document.getElementById(id)!.textContent
  }
  expect(describedBy(/图纸评审/)).toBe(
    '前置任务：绘制图纸（完成后，本任务开始，间隔 2 天）、核对清单（开始后，本任务开始，提前 1 天）')
  expect(describedBy(/绘制图纸/)).toBe('后续任务：图纸评审（在本任务完成后开始，间隔 2 天）')
  const active = () => links().filter(node => node.dataset.active).map(node => node.dataset.from)
  act(() => screen.getByRole('button', { name: /绘制图纸/ }).focus())
  expect(active()).toEqual([task.id])
  act(() => (document.activeElement as HTMLElement).blur())
  expect(active()).toEqual([])
})

it('labels the automatic critical path as an estimate and counts links it left out', () => {
  const { rerender } = render(<GanttTimeline {...linked} dependencies={[
    { fromId: task.id, toId: milestone.id }, { fromId: task.id, toId: 'unknown' },
  ]} />)
  const note = () => document.getElementById(togglePath().getAttribute('aria-describedby')!)!
  expect(note().textContent).toBe('按自然日与依赖估算，1 条无效依赖未计入')
  expect(note().hidden).toBe(true)
  fireEvent.click(togglePath())
  expect(note().hidden).toBe(false)
  // A path from the caller is not an estimate. It has its own switch even without any link.
  rerender(<GanttTimeline {...props} criticalPathIds={[task.id]} showCriticalPath />)
  expect(screen.queryByText(/估算/)).toBeNull()
  expect(screen.getAllByRole('switch')).toEqual([togglePath()])
  expect(slot('bar').dataset.critical).toBe('true')
})

it('shows only the statuses on the chart in the legend', () => {
  const legend = () => Array.from(screen.getByRole('list', { name: '排期图例' }).children, node => node.textContent)
  const { rerender } = render(<GanttTimeline {...props} />)
  expect(legend()).toEqual(['进行中', '里程碑'])
  rerender(<GanttTimeline {...props} items={[
    task, { ...task, id: 'b', statusLabel: '待开始' }, { ...task, id: 'c', tone: 'danger', statusLabel: '已逾期' },
  ]} />)
  expect(legend()).toEqual(['正常推进', '已逾期'])
  fireEvent.click(screen.getByRole('button', { name: /工程图/ }))
  expect(legend()).toEqual(['正常推进', '已逾期'])
})

it('sums a collapsed group up from its first start to its last finish', () => {
  const late: GanttItem = { ...task, id: 'late', title: '复核', start: '2026-02-10', end: '2026-03-05', tone: 'warning' }
  render(<GanttTimeline {...props} items={[late, task, milestone]} />)
  const group = screen.getByRole('button', { name: /工程图/ })
  expect(slot('summary')).toBeNull()
  fireEvent.click(group)
  const bar = slot('summary')
  expect(parseFloat(bar.style.left)).toBe(0)
  expect(parseFloat(bar.style.width)).toBeCloseTo(6400 / 273)
  expect(bar.dataset.tone).toBe('warning')
  expect(group.textContent).toContain('01/01 – 03/05')
  expect(document.getElementById(group.getAttribute('aria-describedby')!)!.textContent)
    .toBe('最早开始 2026-01-01，最晚结束 2026-03-05，其中有任务存在风险')
  fireEvent.click(group)
  expect(slot('summary')).toBeNull()
  expect(group.hasAttribute('aria-describedby')).toBe(false)
})

describe('link geometry', () => {
  type Point = [x: number, y: number]
  // 16px per day from 2026-01-01, so day 11 starts at x = 160.
  const bar = (id: string, from: number, to: number, extra: Partial<GanttItem> = {}): GanttItem => ({
    id, title: id, start: `2026-01-${String(from).padStart(2, '0')}`, end: `2026-01-${String(to).padStart(2, '0')}`, ...extra,
  })
  const node = (id: string, at: number) => bar(id, at, at, { kind: 'milestone' })
  // Uneven heights stand in for wrapped titles and group headings.
  const rows = [[100, 160], [160, 204], [240, 284], [284, 328]] as const
  const center = (row: number) => (rows[row]![0] + rows[row]![1]) / 2

  function draw(items: GanttItem[], dependencies: GanttTimelineProps['dependencies'], extra: Partial<GanttTimelineProps> = {}) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const row = rows[items.findIndex(item => item.id === this.dataset.ganttId)]
      return row ? new DOMRect(0, row[0], 1000, row[1] - row[0]) : new DOMRect()
    })
    return render(<GanttTimeline {...props} groups={[]} today={undefined} scale="week"
      items={items} dependencies={dependencies} {...extra} />)
  }
  afterEach(() => { vi.restoreAllMocks() })

  /** Bend points of a rounded path, with the arrow tip in place of the line end. */
  function trace(index = 0): Point[] {
    const path = links()[index]!.getAttribute('d')!
    const head = document.querySelectorAll('[data-slot="gantt-dependency-arrow"]')[index]!.getAttribute('d')!
    expect(path).toMatch(/^M [\d.-]+ [\d.-]+ [HV] [\d.-]+(?: .* [HV] [\d.-]+)?$/)
    const number = '(-?[\\d.]+)'
    const start = path.match(new RegExp(`^M ${number} ${number}`))!
    const tip = head.match(new RegExp(`^M ${number} ${number}`))!
    const bends = Array.from(path.matchAll(new RegExp(`Q ${number} ${number}`, 'g')))
    return [start, ...bends, tip].map(match => [Number(match[1]), Number(match[2])])
  }
  const enters = (index = 0) => {
    const [, x, y] = document.querySelectorAll('[data-slot="gantt-dependency-arrow"]')[index]!.getAttribute('d')!
      .match(/ l (-?[\d.]+) (-?[\d.]+) /)!.map(Number)
    return Math.abs(y!) === 6 ? y! < 0 ? 'downward' : 'upward' : x! < 0 ? 'rightward' : 'leftward'
  }

  it('runs FS in three segments from the right edge to the left edge', () => {
    draw([bar('a', 1, 5), bar('b', 11, 15)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[80, center(0)], [88, center(0)], [88, center(1)], [160, center(1)]])
    expect(links()[0]!.getAttribute('d')).toBe('M 80 130 H 83 Q 88 130 88 135 V 177 Q 88 182 93 182 H 154')
    expect(enters()).toBe('rightward')
  })

  it('drops into the top of an adjacent task with one bend', () => {
    draw([bar('a', 1, 5), bar('b', 6, 15)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[80, 130], [88, 130], [88, center(1) - 8]])
    expect(enters()).toBe('downward')
    // The line stops where the arrow begins, and the tip touches the bar.
    expect(links()[0]!.getAttribute('d')).toBe('M 80 130 H 83 Q 88 130 88 135 V 168')
    expect(document.querySelector('[data-slot="gantt-dependency-arrow"]')!.getAttribute('d')).toBe('M 88 174 l -3.5 -6 h 7 Z')
  })

  it('drops into the bottom of an adjacent task above', () => {
    draw([bar('b', 6, 15), bar('a', 1, 5)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[80, center(1)], [88, center(1)], [88, center(0) + 8]])
    expect(enters()).toBe('upward')
  })

  it('keeps the drop 8px inside the task and centers it on narrow ones', () => {
    // A one-day gap puts the left edge of the successor at x = 96.
    draw([bar('a', 1, 5), bar('b', 7, 15)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[80, 130], [104, 130], [104, 174]])
    cleanup()
    draw([bar('a', 1, 5), bar('b', 6, 6)], [{ fromId: 'a', toId: 'b' }], { scale: 'month' })
    const [x, width] = [5 * 5.2, 5.2]
    expect(trace()[2]![0]).toBeCloseTo(x + width / 2)
  })

  it.each(['week', 'month', 'quarter'] as const)('treats back-to-back tasks and milestones as sequential in the %s scale', scale => {
    // Milestones exit vertically from their bottom tip and drop into the next bar's top edge.
    draw([bar('test', 1, 15), node('gate', 16), bar('ship', 17, 31)],
      [{ fromId: 'test', toId: 'gate' }, { fromId: 'gate', toId: 'ship' }], { scale })
    const day = { week: 16, month: 5.2, quarter: 2.2 }[scale]
    const [into, onward] = [trace(0), trace(1)]
    expect(into).toHaveLength(3)
    expect(into[2]![0]).toBeCloseTo(15.5 * day)
    expect(into[2]![1]).toBe(center(1) - 8)
    expect(onward[0]![0]).toBeCloseTo(15.5 * day)
    expect(onward[0]![1]).toBe(center(1) + 8)
    expect(onward[onward.length - 1]![0]).toBeCloseTo(16 * day + 8)
    expect(onward[onward.length - 1]![1]).toBe(center(2) - 8)
    expect([enters(0), enters(1)]).toEqual(['downward', 'downward'])
  })

  it('drops onto a milestone at any distance, past a bar that ends just before it', () => {
    draw([bar('assembly', 1, 5), bar('test', 4, 12), node('verify', 13)],
      ['assembly', 'test'].map(fromId => ({ fromId, toId: 'verify' })))
    expect(trace(0)).toEqual([[80, 130], [200, 130], [200, 254]])
    expect(trace(1)).toEqual([[192, 182], [200, 182], [200, 254]])
  })

  it('enters from the left once the gap reaches 20px', () => {
    // At 5.2px per day, three idle days leave 15.6px and four leave 20.8px.
    draw([bar('a', 1, 12), bar('b', 16, 28)], [{ fromId: 'a', toId: 'b' }], { scale: 'month' })
    expect(enters()).toBe('downward')
    expect(trace()).toHaveLength(3)
    cleanup()
    draw([bar('a', 1, 12), bar('b', 17, 28)], [{ fromId: 'a', toId: 'b' }], { scale: 'month' })
    expect(enters()).toBe('rightward')
    expect(trace()).toHaveLength(4)
  })

  it('runs around to the left of a task that overlaps in time', () => {
    draw([bar('a', 1, 5), bar('b', 3, 15)], [{ fromId: 'a', toId: 'b' }])
    const gap = rows[0][1] - 4
    expect(trace()).toEqual([[80, 130], [88, 130], [88, gap], [20, gap], [20, 182], [32, 182]])
    expect(enters()).toBe('rightward')
    cleanup()
    draw([bar('a', 1, 5), node('b', 4)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toHaveLength(6)
  })

  it('falls back to the side when a bar or a label blocks the drop', () => {
    draw([bar('a', 1, 5), bar('wall', 4, 10), bar('b', 6, 15)], [{ fromId: 'a', toId: 'b' }])
    expect(enters()).toBe('rightward')
    cleanup()
    // The label of a one-day bar sits outside it, across the way to the milestone.
    draw([bar('a', 5, 5, { progress: 50 }), node('b', 13)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[80, 130], [88, 130], [88, 182], [192, 182]])
  })

  it('sets the arrows of several predecessors apart, nearest first', () => {
    draw([bar('far', 1, 5, { progress: 50 }), bar('near', 1, 5, { progress: 50 }), bar('next', 6, 15)],
      ['far', 'near'].map(fromId => ({ fromId, toId: 'next' })))
    expect(trace(1)).toEqual([[80, 182], [88, 182], [88, 254]])
    expect(trace(0)).toEqual([[80, 130], [95, 130], [95, 254]])
  })

  it('shares the vertical exit stem from a milestone between a close drop and a far successor', () => {
    draw([node('gate', 6), bar('next', 9, 25), bar('later', 16, 28)],
      ['next', 'later'].map(toId => ({ fromId: 'gate', toId })), { scale: 'month' })
    const stemX = 5.5 * 5.2
    expect(trace(0)[0]![0]).toBeCloseTo(stemX)
    expect(trace(0)[0]![1]).toBe(center(0) + 8)
    expect(enters(0)).toBe('downward')
    expect(trace(1)[0]![0]).toBeCloseTo(stemX)
    expect(trace(1)[1]![0]).toBeCloseTo(stemX)
    expect(enters(1)).toBe('rightward')
  })

  it('exits vertically from milestone top vertex into upward targets', () => {
    draw([bar('b', 11, 15), node('a', 3)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[40, center(1) - 8], [40, center(0)], [160, center(0)]])
    expect(enters()).toBe('rightward')
    cleanup()
    draw([bar('b', 2, 15), node('a', 3)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[40, center(1) - 8], [40, center(0) + 8]])
    expect(enters()).toBe('upward')
  })

  it('drops straight from milestone bottom vertex into a same-day lower task without disturbing the label', () => {
    draw([node('gate', 6), bar('next', 6, 15)], [{ fromId: 'gate', toId: 'next' }])
    const gateCenter = 5.5 * 16
    expect(trace()).toEqual([[gateCenter, center(0) + 8], [gateCenter, center(1) - 8]])
    expect(enters()).toBe('downward')
    expect(links()[0]!.getAttribute('d')).toBe(`M ${gateCenter} ${center(0) + 8} V ${center(1) - 14}`)
    // Label stays flush next to the diamond's right tip instead of shifting for an unused right exit.
    expect(label('gate').dataset.position).toBe('after')
    expect(parseFloat(label('gate').style.left)).toBe(gateCenter + 8 + 2)
  })

  it('routes milestone to a far-right lower task in two segments and detours around intermediate bars', () => {
    draw([node('gate', 3), bar('far', 15, 20)], [{ fromId: 'gate', toId: 'far' }])
    expect(trace()).toEqual([[40, center(0) + 8], [40, center(1)], [224, center(1)]])
    expect(enters()).toBe('rightward')
    cleanup()
    draw([node('gate', 3), bar('wall', 1, 10), bar('far', 15, 20)], [{ fromId: 'gate', toId: 'far' }])
    const points = trace()
    expect(points[0]).toEqual([40, center(0) + 8])
    expect(points[points.length - 1]).toEqual([224, center(2)])
    expect(enters()).toBe('rightward')
    for (let index = 1; index < points.length; index++) {
      const [ax, ay] = points[index - 1]!
      const [bx, by] = points[index]!
      expect(ax === bx || ay === by).toBe(true)
      const hitsWall = Math.max(ax, bx) > 0 && Math.min(ax, bx) < 160 &&
        Math.max(ay, by) > center(1) - 8 && Math.min(ay, by) < center(1) + 8
      expect(hitsWall).toBe(false)
    }
  })

  it.each([
    ['SS', [[48, 130], [40, 130], [40, 182], [160, 182]], 'rightward'],
    ['FF', [[128, 130], [252, 130], [252, 182], [240, 182]], 'leftward'],
    ['SF', [[48, 130], [40, 130], [40, 156], [252, 156], [252, 182], [240, 182]], 'leftward'],
  ] as const)('leaves and enters %s on the matching sides', (type, points, direction) => {
    draw([bar('a', 4, 8), bar('b', 11, 15)], [{ fromId: 'a', toId: 'b', type }])
    expect(trace()).toEqual(points)
    expect(enters()).toBe(direction)
  })

  it('runs SF in three segments when the successor finishes well before', () => {
    draw([bar('a', 11, 15), bar('b', 1, 5)], [{ fromId: 'a', toId: 'b', type: 'SF' }])
    expect(trace()).toEqual([[160, 130], [152, 130], [152, 182], [80, 182]])
  })

  it.each([
    ['partly', 4, 8], ['entirely', 1, 25],
  ])('detours around an unrelated bar that %s fills the way', (_, from, to) => {
    draw([bar('a', 1, 5), bar('wall', from, to), bar('b', 21, 28)], [{ fromId: 'a', toId: 'b' }])
    const points = trace()
    expect(points[0]).toEqual([80, center(0)])
    expect(points[points.length - 1]).toEqual([320, center(2)])
    const wall = [(from - 1) * 16, to * 16] as const
    for (let index = 1; index < points.length; index++) {
      const [ax, ay] = points[index - 1]!
      const [bx, by] = points[index]!
      expect(ax === bx || ay === by).toBe(true)
      const meets = Math.max(ax, bx) > wall[0] && Math.min(ax, bx) < wall[1] &&
        Math.max(ay, by) > center(1) - 8 && Math.min(ay, by) < center(1) + 8
      expect(meets).toBe(false)
    }
  })

  it('stays level with the source until it has passed the bar in the way', () => {
    draw([bar('a', 17, 20), bar('wall', 1, 21), bar('b', 19, 28)],
      ['a', 'wall'].map(fromId => ({ fromId, toId: 'b' })))
    // One bend past the blocking bar, without first dropping into the gap at x = 328.
    expect(trace()).toEqual([[320, 130], [344, 130], [344, 200], [276, 200], [276, 262], [288, 262]])
  })

  it('still uses both gaps when a label occupies the source row', () => {
    draw([bar('a', 20, 20, { progress: 50 }), bar('wall', 1, 21), bar('b', 19, 28)],
      ['a', 'wall'].map(fromId => ({ fromId, toId: 'b' })))
    expect(trace()).toEqual([
      [320, 130], [328, 130], [328, 156], [344, 156], [344, 200], [276, 200], [276, 262], [288, 262],
    ])
  })

  it('stays level with the target when only its row is clear on the way', () => {
    draw([bar('a', 10, 12), bar('wall', 5, 20), bar('b', 9, 25)], [{ fromId: 'a', toId: 'b' }])
    expect(trace()).toEqual([[192, 130], [200, 130], [200, 156], [52, 156], [52, 262], [128, 262]])
  })

  it('mirrors the direct detour for links that leave on the left', () => {
    draw([bar('a', 21, 25), bar('wall', 11, 22), bar('b', 9, 11)], [{ fromId: 'a', toId: 'b', type: 'SF' }])
    expect(trace()).toEqual([[320, 130], [148, 130], [148, 200], [188, 200], [188, 262], [176, 262]])
  })

  it('moves an outside label past the drop of a short task followed by a weekend', () => {
    draw([bar('a', 5, 9, { progress: 50 }), bar('b', 12, 25)], [{ fromId: 'a', toId: 'b' }], { scale: 'month' })
    const points = trace()
    expect(points).toHaveLength(3)
    expect(label('a').dataset.position).toBe('after')
    expect(parseFloat(label('a').style.left)).toBeGreaterThan(points[2]![0])
  })

  const label = (id: string) => document.querySelector<HTMLElement>(`[data-gantt-id="${id}"] .sw-rc-gantt-label`)!

  it('keeps labels off the outgoing link and restores them when links are hidden', () => {
    draw([bar('wide', 1, 10, { progress: 50 }), bar('full', 1, 10, { progress: 100 }), bar('tiny', 1, 1, { progress: 50 }),
      node('gate', 20)], ['wide', 'full', 'tiny'].map(fromId => ({ fromId, toId: 'gate' })))
    // Inside, against whichever part of the bar has one solid color.
    expect(label('wide').dataset).toMatchObject({ position: 'inside', surface: 'track' })
    expect(label('full').dataset).toMatchObject({ position: 'inside', surface: 'fill' })
    // Too narrow: clear the 12px stub and its bend.
    expect(label('tiny').dataset.position).toBe('after')
    expect(parseFloat(label('tiny').style.left)).toBeGreaterThan(16 + 12)
    // An incoming link leaves the right side free.
    expect(label('gate').dataset.position).toBe('after')
    expect(parseFloat(label('gate').style.left)).toBe(19.5 * 16 + 8 + 2)
    fireEvent.click(toggleLinks())
    expect(label('wide').dataset.position).toBe('after')
    expect(label('wide').style.left).toBe('162px')
    expect(label('tiny').style.left).toBe('18px')
  })

  it('paints ordinary, active and critical links in order, with halos under the last two', () => {
    draw([bar('a', 1, 5), bar('b', 11, 15), bar('c', 11, 12), node('d', 25)], [
      { fromId: 'b', toId: 'd' }, { fromId: 'a', toId: 'c' }, { fromId: 'c', toId: 'd' }, { fromId: 'a', toId: 'b' },
    ], { showCriticalPath: true, criticalPathIds: ['b', 'd'] })
    fireEvent.mouseEnter(screen.getByRole('button', { name: /^a，/ }))
    const layers = Array.from(document.querySelectorAll('[data-layer]'))
    expect(layers.map(layer => layer.getAttribute('data-layer'))).toEqual(['base', 'active', 'critical'])
    const count = (name: string) => layers.map(layer => layer.querySelectorAll(`[data-slot="gantt-dependency${name}"]`).length)
    expect(count('')).toEqual([1, 2, 1])
    expect(count('-arrow')).toEqual([1, 2, 1])
    expect(count('-halo')).toEqual([0, 2, 1])
    expect(links().map(path => path.dataset.from)).toEqual(['c', 'a', 'a', 'b'])
    const css = readFileSync(resolve(__dirname, '../src/records.css'), 'utf8')
    expect(css).toMatch(/dependency-halo"\] \{ stroke: var\(--sw-surface\)/)
    expect(css).toMatch(/dependency-arrow"\] \{ fill: currentColor/)
  })

  it('drops links and frees the label when the other end is collapsed', () => {
    draw([bar('a', 1, 10, { progress: 50 }), bar('b', 15, 20, { groupId: 'review' })], [{ fromId: 'a', toId: 'b' }], { groups })
    expect(links()).toHaveLength(1)
    expect(label('a').dataset.position).toBe('inside')
    fireEvent.click(screen.getByRole('button', { name: /审核/ }))
    expect(links()).toHaveLength(0)
    expect(label('a').dataset.position).toBe('after')
  })
})
