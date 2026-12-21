// @vitest-environment jsdom
import * as React from 'react'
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

it('exports both entry points and changes calendar density without moving the data', async () => {
  expect(RecordsTimeline).toBe(GanttTimeline)
  const user = userEvent.setup()
  const onScaleChange = vi.fn<(scale: GanttScale) => void>()
  render(<GanttTimeline {...props} onScaleChange={onScaleChange} />)
  expect(periods()).toEqual(['1月', '2月', '3月', '4月', '5月', '6月'])
  expect(slot('today').getAttribute('datetime')).toBe(props.today)
  expect(slot('today').textContent).toBe('今日')
  expect(parseFloat(slot('bar').style.width)).toBeCloseTo(3000 / 181)
  expect(slot('progress').style.width).toBe('60%')
  expect(parseFloat(slot('milestone').style.getPropertyValue('--sw-gantt-date'))).toBeCloseTo(3150 / 181)
  expect(parseFloat(slot('today').closest<HTMLElement>('[data-today]')!.style
    .getPropertyValue('--sw-gantt-today'))).toBeCloseTo(5950 / 181)
  expect(screen.getByText('60%')).toBeTruthy()
  await user.click(screen.getByRole('tab', { name: '季' }))
  expect(onScaleChange).toHaveBeenCalledWith('quarter')
  expect(periods()).toEqual(['Q1', 'Q2'])
  await user.click(screen.getByRole('tab', { name: '周' }))
  expect(periods().slice(0, 3)).toEqual(['1/1', '1/5', '1/12'])
  expect(parseFloat(slot('bar').style.width)).toBeCloseTo(3000 / 181)
  await user.click(screen.getByRole('tab', { name: '月' }))
  expect(periods()).toHaveLength(6)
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
  render(<GanttTimeline {...props} onSelectItem={onSelectItem} />)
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
  expect(periods()).toHaveLength(6)
  expect(screen.getByRole('button', { pressed: true }).textContent).toContain(task.title)
  rerender(<GanttTimeline {...controlled} scale="quarter" selectedItemId={milestone.id} />)
  expect(periods()).toEqual(['Q1', 'Q2'])
  expect(screen.getByRole('button', { pressed: true }).textContent).toContain(milestone.title)
})

it('clips by inclusive calendar days across leap day and preserves progress against the full task', () => {
  render(<GanttTimeline rangeStart="2024-02-28" rangeEnd="2024-03-02" today="2024-03-03" items={[
    { ...task, start: '2024-02-27', end: '2024-03-01', progress: 50 },
    { id: 'single', title: '复核', start: '2024-03-02', end: '2024-03-02' },
    milestone,
  ]} />)
  expect(slot('today')).toBeNull()
  expect(slot('milestone')).toBeNull()
  expect(slot('bar').style.width).toBe('75%')
  expect(parseFloat(slot('progress').style.width)).toBeCloseTo(100 / 3)
  const single = screen.getByRole('button', { name: /复核/ }).querySelector<HTMLElement>('[data-slot="gantt-bar"]')!
  expect(single.style.left).toBe('75%')
  expect(single.style.width).toBe('25%')
})

it.each([
  { items: [] }, { rangeStart: '2026-02-30' }, { rangeEnd: '2025-12-31' }, { rangeStart: '2026-06-01' },
])('shows an empty state when no schedule can be drawn', overrides => {
  render(<GanttTimeline {...props} {...overrides} />)
  expect(screen.getByRole('status').textContent).toContain('暂无排期数据')
  expect(screen.queryByRole('button')).toBeNull()
  expect(slot('today')).toBeNull()
})
