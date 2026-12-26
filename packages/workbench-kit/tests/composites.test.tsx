// @vitest-environment jsdom
import * as React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Layers } from 'lucide-react'
import {
  StatusPill, WorkbenchColumnToggle, WorkbenchDataTableToolbar, WorkbenchFacetedFilter, WorkbenchHoverCard,
} from '../src'
import * as patterns from '../src/patterns'
import * as table from '../src/table'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shares the same components across the public entry points', () => {
  expect(patterns.StatusPill).toBe(StatusPill)
  expect(patterns.WorkbenchFacetedFilter).toBe(WorkbenchFacetedFilter)
  expect(patterns.WorkbenchHoverCard).toBe(WorkbenchHoverCard)
  expect(patterns.WorkbenchColumnToggle).toBe(WorkbenchColumnToggle)
  expect(table.WorkbenchColumnToggle).toBe(WorkbenchColumnToggle)
})

const options = [
  { value: '', label: '未分组', count: 0, icon: Layers },
  { value: 'a', label: '甲组', count: 3, icon: <Layers aria-hidden /> },
  { value: 'b', label: '乙组' }, { value: 'c', label: '丙组' },
  { value: 'd', label: '丁组' }, { value: 'e', label: '戊组' }, { value: 'f', label: '己组' },
] as const

it('toggles multiple facets in place with 2-pill echo, 3+ collapse, and 清空已选 reset', async () => {
  const user = userEvent.setup()
  function Filter() {
    const [value, setValue] = React.useState<string[]>([])
    return <WorkbenchFacetedFilter title="分组" options={options.slice(0, 6)}
      className="custom" value={value} onChange={setValue} />
  }
  render(<Filter />)
  const trigger = screen.getByRole('button', { name: '分组' })
  expect(trigger.classList.contains('custom')).toBe(true)
  expect(trigger.querySelector('.sw-facet-chevron')).toBeTruthy()
  await user.click(trigger)
  expect(screen.queryByRole('combobox')).toBeNull()
  const first = screen.getByRole('option', { name: /未分组/ })
  const textNodes = Array.from(first.childNodes).filter(node => node.nodeType === Node.TEXT_NODE)
  expect(textNodes.map(node => node.textContent)).toEqual(['未分组'])
  expect(first.querySelector('svg')).toBeTruthy()
  expect(within(first).getByText('0')).toBeTruthy()
  await user.click(first)
  expect(first.getAttribute('aria-checked')).toBe('true')
  expect(trigger.querySelector('.sw-facet-sep')).toBeTruthy()
  expect(Array.from(trigger.querySelectorAll('.sw-facet-pill'), n => n.textContent)).toEqual(['未分组'])
  const second = screen.getByRole('option', { name: /甲组/ })
  expect(second.querySelector('svg')).toBeTruthy()
  await user.click(second)
  expect(Array.from(trigger.querySelectorAll('.sw-facet-pill'), n => n.textContent)).toEqual(['未分组', '甲组'])
  expect(trigger.dataset.active).toBe('true')
  const third = screen.getByRole('option', { name: /乙组/ })
  await user.click(third)
  expect(Array.from(trigger.querySelectorAll('.sw-facet-pill'), n => n.textContent)).toEqual(['已选 3 项'])
  await user.click(first)
  expect(Array.from(trigger.querySelectorAll('.sw-facet-pill'), n => n.textContent)).toEqual(['甲组', '乙组'])
  expect(first.getAttribute('aria-checked')).toBe('false')
  await user.click(screen.getByRole('button', { name: '清空已选' }))
  expect(trigger.textContent).toBe('分组')
  expect(trigger.querySelector('.sw-facet-sep')).toBeNull()
  expect(trigger.dataset.active).toBe('false')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('renders WorkbenchDataTableToolbar reset button only when hasActiveFilters and onReset are set', async () => {
  const user = userEvent.setup()
  const onReset = vi.fn()
  const view = render(
    <WorkbenchDataTableToolbar
      filters={<button type="button">筛选</button>}
      hasActiveFilters={false}
      onReset={onReset}
    />
  )
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  view.rerender(
    <WorkbenchDataTableToolbar
      filters={<button type="button">筛选</button>}
      hasActiveFilters
    />
  )
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  view.rerender(
    <WorkbenchDataTableToolbar
      filters={<button type="button">筛选</button>}
      hasActiveFilters
      onReset={onReset}
    />
  )
  const reset = screen.getByRole('button', { name: '重置' })
  expect(reset.dataset.variant).toBe('ghost')
  expect(reset.querySelector('svg')).toBeTruthy()
  await user.click(reset)
  expect(onReset).toHaveBeenCalledOnce()
  view.rerender(
    <WorkbenchDataTableToolbar
      filters={<button type="button">筛选</button>}
      hasActiveFilters
      onReset={onReset}
      resetLabel="清空条件"
    />
  )
  expect(screen.getByRole('button', { name: '清空条件' })).toBeTruthy()
})

it('searches seven options by label, handles empty results and emits controlled changes', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const props = { title: '分类', options, value: ['old'] as const, onChange,
    searchPlaceholder: '查找分类', emptyLabel: '无结果', clearLabel: '重置' }
  const view = render(<WorkbenchFacetedFilter {...props} />)
  const trigger = screen.getByRole('button')
  await user.click(trigger)
  const input = screen.getByPlaceholderText('查找分类')
  await user.type(input, '未知')
  expect(screen.getByText('无结果')).toBeTruthy()
  await user.clear(input)
  await user.type(input, '己组')
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await user.keyboard('{Enter}')
  expect(onChange).toHaveBeenLastCalledWith(['old', 'f'])
  expect(trigger.textContent).toContain('old')
  await user.click(screen.getByRole('button', { name: '重置' }))
  expect(onChange).toHaveBeenLastCalledWith([])
  view.rerender(<WorkbenchFacetedFilter {...props} disabled />)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(trigger.matches(':disabled')).toBe(true)
  view.rerender(<WorkbenchFacetedFilter {...props} searchable={false} />)
  await user.click(trigger)
  expect(screen.queryByRole('combobox')).toBeNull()
  view.rerender(<WorkbenchFacetedFilter {...props} searchable options={[]} />)
  expect(screen.getByPlaceholderText('查找分类')).toBeTruthy()
  expect(screen.getByText('无结果')).toBeTruthy()
})

const columns = [
  { key: 'id', label: '编号', locked: true },
  { key: 'group', label: '组别' },
  { key: 'state', label: '状态' },
] as const

it('keeps the column menu open for toggles and enforces locked visibility on every change', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  const visibility = Object.freeze({ id: false, state: false })
  const preset = Object.freeze({ id: false, group: false })
  function Toggle() {
    const [current, setCurrent] = React.useState<Record<string, boolean>>(visibility)
    return <WorkbenchColumnToggle columns={columns} visibility={current}
      presets={[{ id: 'compact', label: '精简', visibility: preset }]}
      onChange={next => { onChange(next); setCurrent(next) }} />
  }
  render(<Toggle />)
  const trigger = screen.getByRole('button', { name: '显示列' })
  await user.click(trigger)
  const menu = screen.getByRole('menu')
  const locked = within(menu).getByRole('menuitemcheckbox', { name: '编号' })
  const group = within(menu).getByRole('menuitemcheckbox', { name: '组别' })
  const state = within(menu).getByRole('menuitemcheckbox', { name: '状态' })
  expect(locked.getAttribute('aria-disabled')).toBe('true')
  expect(locked.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(locked)
  expect(onChange).not.toHaveBeenCalled()
  expect(group.getAttribute('aria-checked')).toBe('true')
  expect(state.getAttribute('aria-checked')).toBe('false')
  await user.click(group)
  expect(group.getAttribute('aria-checked')).toBe('false')
  expect(onChange).toHaveBeenLastCalledWith({ id: true, group: false, state: false })
  await user.click(group)
  expect(onChange).toHaveBeenLastCalledWith({ id: true, group: true, state: false })
  const choice = screen.getByRole('menuitem', { name: '精简' })
  expect(choice.compareDocumentPosition(locked) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await user.click(choice)
  expect(onChange).toHaveBeenLastCalledWith({ id: true, group: false })
  expect(screen.queryByRole('menu')).toBeNull()
  await user.click(trigger)
  expect(screen.getByRole('menuitemcheckbox', { name: '状态', checked: true })).toBeTruthy()
})

it('supports a custom column trigger, no presets, keyboard use and live disabling', async () => {
  const user = userEvent.setup()
  const props = { columns, visibility: {}, onChange: vi.fn(), label: '选择列', className: 'custom' }
  const view = render(<WorkbenchColumnToggle {...props} align="start" />)
  const trigger = screen.getByRole('button', { name: '选择列' })
  expect(trigger.classList.contains('custom')).toBe(true)
  await user.tab()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('menu').getAttribute('data-align')).toBe('start')
  expect(screen.queryByRole('separator')).toBeNull()
  view.rerender(<WorkbenchColumnToggle {...props} disabled />)
  expect(screen.queryByRole('menu')).toBeNull()
  await user.click(trigger)
  expect(screen.queryByRole('menu')).toBeNull()
  expect(props.onChange).not.toHaveBeenCalled()
})

it('renders each static tone across the 3-tier restrained status hierarchy with clean CSS-dot DOM', () => {
  const view = render(<StatusPill>默认</StatusPill>)
  expect(screen.getByText('默认').dataset.tone).toBe('neutral')
  expect(screen.getByText('默认').dataset.tier).toBe('l1')
  const cases: readonly [Parameters<typeof StatusPill>[0]['tone'], 'l1' | 'l2' | 'l3'][] = [
    ['neutral', 'l1'],
    ['default', 'l1'],
    ['quiet', 'l1'],
    ['ok', 'l2'],
    ['success', 'l2'],
    ['active', 'l2'],
    ['brand', 'l2'],
    ['info', 'l2'],
    ['warn', 'l3'],
    ['warning', 'l3'],
    ['danger', 'l3'],
  ]
  for (const [tone, tier] of cases) {
    view.rerender(<StatusPill tone={tone} title="详情" minWidth={72} dot className="custom">状态</StatusPill>)
    const pill = screen.getByTitle('详情')
    expect(pill.tagName).toBe('SPAN')
    expect(pill.dataset.slot).toBe('status-pill')
    expect(pill.dataset.tone).toBe(tone)
    expect(pill.dataset.tier).toBe(tier)
    expect(pill.classList.contains('custom')).toBe(true)
    expect(pill.style.minWidth).toBe('72px')
    expect(pill.querySelector('.sw-status-dot, [aria-hidden="true"]')).toBeNull()
    expect(pill.childElementCount).toBe(0)
    expect(pill.querySelector('button, [data-slot="badge"]')).toBeNull()
  }
})

it('uses one non-submitting native pill button with pressed, keyboard and disabled behavior', async () => {
  const user = userEvent.setup()
  const onClick = vi.fn()
  const view = render(<StatusPill tone="quiet" minWidth="4em" onClick={onClick} aria-pressed={false}>待选</StatusPill>)
  const button = screen.getByRole('button', { name: '待选', pressed: false })
  expect(button.getAttribute('type')).toBe('button')
  expect(button.dataset.slot).toBe('status-pill')
  expect(button.dataset.tone).toBe('quiet')
  expect(button.style.minWidth).toBe('4em')
  expect(button.childElementCount).toBe(0)
  await user.click(button)
  await user.keyboard('{Enter}')
  expect(onClick).toHaveBeenCalledTimes(2)
  view.rerender(<StatusPill onClick={onClick} aria-pressed disabled>待选</StatusPill>)
  expect(button.getAttribute('aria-pressed')).toBe('true')
  await user.click(button)
  expect(onClick).toHaveBeenCalledTimes(2)
})

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms) })
}

it('delays hover, cancels brief entries, crosses the gap and leaves the card after 120ms', () => {
  vi.useFakeTimers()
  render(<WorkbenchHoverCard trigger={<button>预览</button>} contentClassName="custom" side="right" align="end">
    说明
  </WorkbenchHoverCard>)
  const trigger = screen.getByRole('button')
  fireEvent.mouseEnter(trigger)
  advance(179)
  expect(screen.queryByText('说明')).toBeNull()
  fireEvent.mouseLeave(trigger)
  advance(180)
  expect(screen.queryByText('说明')).toBeNull()
  fireEvent.mouseEnter(trigger)
  advance(180)
  const card = screen.getByRole('dialog', { name: '预览' })
  expect(card.classList.contains('custom')).toBe(true)
  expect(card.dataset.side).toBe('right')
  expect(card.dataset.align).toBe('end')
  expect(document.activeElement).toBe(document.body)
  fireEvent.mouseLeave(trigger)
  advance(100)
  fireEvent.mouseEnter(card)
  advance(120)
  expect(screen.getByText('说明')).toBe(card)
  fireEvent.mouseLeave(card)
  advance(119)
  expect(screen.getByText('说明')).toBe(card)
  advance(1)
  expect(screen.queryByText('说明')).toBeNull()
})

it('retains keyboard focus, cancels pending and open previews with Escape and respects clicks', () => {
  vi.useFakeTimers()
  const onClick = vi.fn()
  render(<WorkbenchHoverCard trigger={<button onClick={onClick}>预览</button>} openDelay={10} closeDelay={20}>
    <button>查看</button>
  </WorkbenchHoverCard>)
  const trigger = screen.getByText('预览')
  fireEvent.click(trigger)
  expect(onClick).toHaveBeenCalledOnce()
  advance(10)
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => trigger.focus())
  fireEvent.keyDown(trigger, { key: 'Escape' })
  advance(10)
  expect(screen.queryByRole('dialog')).toBeNull()
  act(() => trigger.blur())
  act(() => trigger.focus())
  advance(10)
  expect(document.activeElement).toBe(trigger)
  fireEvent.click(trigger)
  expect(onClick).toHaveBeenCalledTimes(2)
  const action = screen.getByText('查看')
  act(() => action.focus())
  advance(20)
  expect(document.activeElement).toBe(action)
  fireEvent.keyDown(action, { key: 'Escape' })
  advance(30)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
  act(() => trigger.blur())
  act(() => trigger.focus())
  advance(10)
  act(() => trigger.blur())
  advance(19)
  expect(screen.getByRole('dialog')).toBeTruthy()
  advance(1)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('cleans pending timers on disable and unmount, and allows a plain trigger to receive focus', () => {
  vi.useFakeTimers()
  const card = <WorkbenchHoverCard trigger="摘要">详情</WorkbenchHoverCard>
  const view = render(card)
  const trigger = screen.getByText('摘要')
  expect(trigger.tabIndex).toBe(0)
  fireEvent.pointerEnter(trigger)
  view.rerender(<WorkbenchHoverCard trigger="摘要" disabled>详情</WorkbenchHoverCard>)
  fireEvent.mouseEnter(trigger)
  advance(200)
  expect(screen.queryByText('详情')).toBeNull()
  view.rerender(card)
  advance(200)
  expect(screen.queryByText('详情')).toBeNull()
  const before = vi.getTimerCount()
  fireEvent.pointerEnter(trigger)
  expect(vi.getTimerCount()).toBe(before + 1)
  view.unmount()
  expect(vi.getTimerCount()).toBeLessThanOrEqual(before)
})
