// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import {
  ComparisonMatrix, SplitTriageInbox, StatusPill, type ComparisonMatrixRow, type SplitTriageItem,
} from '../src/index'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const columns = [{ id: 'a', label: 'A', badge: <StatusPill>基准</StatusPill> }, { id: 'b', label: 'B' }]
const rows: ComparisonMatrixRow[] = [
  { id: 'approved', group: '进度', label: '校准', cells: {
    a: { value: 'ok', display: <StatusPill>完成</StatusPill> },
    b: { value: 'ok', display: <strong>完成</strong> },
  } },
  { id: 'gain', group: '输入', label: '增益', align: 'right', cells: { b: 6, a: 0 } },
  { id: 'monitor', group: '输入', label: '监听', cells: { a: true, b: false } },
]

it('compares source values in column order and hides groups with no differences', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  render(<ComparisonMatrix columns={columns} rows={rows} onDifferencesOnlyChange={change} />)
  const table = within(screen.getByRole('table', { name: '参数对比' }))
  expect(table.getByRole('columnheader', { name: /A.*基准/ })).toBeTruthy()
  expect(table.getByRole('img', { name: '支持' })).toBeTruthy()
  expect(table.getByRole('img', { name: '不支持' })).toBeTruthy()
  expect(table.getAllByText('完成')).toHaveLength(2)
  const toggle = screen.getByRole('switch', { name: '仅看差异项' })
  await user.click(toggle)
  expect(change).toHaveBeenCalledWith(true)
  expect(table.queryByText('进度')).toBeNull()
  const headers = table.getAllByRole('rowheader')
  expect(headers.map(cell => cell.getAttribute('scope'))).toEqual(['rowgroup', 'row', 'row'])
  expect(headers[0]?.textContent).toBe('输入')
  expect(headers.slice(1).map(cell => cell.textContent)).toEqual(['增益', '监听'])
  expect(table.getByText('0').getAttribute('align')).toBe('right')
  expect(table.getAllByRole('cell').slice(0, 2).map(cell => cell.textContent)).toEqual(['0', '6'])
  expect(table.getByText('增益').closest('tr')?.dataset.different).toBe('true')
  await user.click(toggle)
  expect(change).toHaveBeenLastCalledWith(false)
  expect(table.getByText('进度')).toBeTruthy()
})

it('distinguishes equal rows from missing data and keeps the filter reversible', () => {
  const { rerender } = render(<ComparisonMatrix columns={columns} rows={rows.slice(0, 1)} />)
  fireEvent.click(screen.getByRole('switch'))
  expect(screen.getByRole('status').textContent).toContain('各项参数均相同')
  fireEvent.click(screen.getByRole('switch'))
  expect(screen.getByRole('table')).toBeTruthy()
  rerender(<ComparisonMatrix columns={[]} rows={rows} />)
  expect(screen.getByRole('status').textContent).toContain('暂无对比数据')
  expect(screen.queryByRole('switch')).toBeNull()
})

it('shows edge hints only for remaining scroll distance', () => {
  render(<ComparisonMatrix columns={columns} rows={rows} />)
  const frame = screen.getByRole('table').parentElement!
  Object.defineProperties(frame, { scrollWidth: { value: 560 }, clientWidth: { value: 320 } })
  fireEvent.scroll(frame)
  expect(frame.hasAttribute('data-before')).toBe(false)
  expect(frame.hasAttribute('data-after')).toBe(true)
  fireEvent.scroll(frame, { target: { scrollLeft: 240 } })
  expect(frame.hasAttribute('data-before')).toBe(true)
  expect(frame.hasAttribute('data-after')).toBe(false)
})

const items: SplitTriageItem[] = [
  { id: 'AA', title: '输入异常', unread: true, priority: 'high' },
  { id: 'BB', title: '规格冲突' },
  { id: 'CC', title: '输出异常', summary: '复核' },
]
const props = {
  items,
  filters: [{ id: 'errors', label: '异常', matches: (item: SplitTriageItem) => item.title.includes('异常') }],
  renderDetail: (item: SplitTriageItem) => <p>详情 {item.id}</p>,
}

it('moves focus and actions together in the filtered list and restores results after an empty search', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  const action = vi.fn()
  render(<SplitTriageInbox {...props} onSelect={onSelect}
    renderActions={item => <button onClick={() => action(item.id)}>通过</button>} />)
  expect(screen.getByRole('img', { name: '未读' })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '异常' }))
  const first = screen.getByRole('button', { name: /输入异常/ })
  const last = screen.getByRole('button', { name: /输出异常/ })
  await user.click(first)
  await user.keyboard('{ArrowDown}{ArrowDown}')
  expect(document.activeElement).toBe(last)
  expect(last.getAttribute('aria-current')).toBe('true')
  expect(onSelect).toHaveBeenLastCalledWith(items[2])
  expect(screen.getByRole('article').textContent).toContain('详情 CC')
  await user.keyboard('{ArrowUp}')
  expect(document.activeElement).toBe(first)
  expect(screen.getByRole('article').textContent).toContain('详情 AA')
  await user.type(screen.getByRole('searchbox'), 'cc')
  await user.click(screen.getByRole('button', { name: '通过' }))
  expect(action).toHaveBeenCalledWith('CC')
  await user.type(screen.getByRole('searchbox'), 'x')
  expect(screen.getByText('没有匹配的事项')).toBeTruthy()
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.queryByText('通过')).toBeNull()
  await user.click(screen.getByRole('button', { name: '清除筛选' }))
  expect(screen.getByRole('button', { name: '规格冲突' })).toBeTruthy()
})

it('leaves no stale actions on an empty queue', () => {
  const actions = vi.fn()
  render(<SplitTriageInbox {...props} items={[]} renderActions={actions} emptyText="已处理完毕" />)
  expect(screen.getByText('已处理完毕')).toBeTruthy()
  expect(actions).not.toHaveBeenCalled()
})

it('navigates the narrow list before opening detail, then restores focus and search on return', async () => {
  const user = userEvent.setup()
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(width < 900px)', addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const onSelect = vi.fn()
  const onBack = vi.fn()
  render(<SplitTriageInbox {...props} onSelect={onSelect} onBack={onBack} />)
  await user.type(screen.getByRole('searchbox'), '异常')
  const current = screen.getByRole('button', { name: /输出异常/ })
  screen.getByRole('button', { name: /输入异常/ }).focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.queryByRole('article')).toBeNull()
  await user.keyboard('{Enter}')
  expect(onSelect).toHaveBeenLastCalledWith(items[2])
  expect(screen.getByRole('article').textContent).toContain('详情 CC')
  expect(screen.queryByRole('searchbox')).toBeNull()
  const back = screen.getByRole('button', { name: '返回列表' })
  expect(document.activeElement).toBe(back)
  await user.click(back)
  expect(document.activeElement).toBe(current)
  expect(onBack).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('article')).toBeNull()
  expect(screen.queryByText('规格冲突')).toBeNull()
  await user.click(current)
  await user.keyboard('{Escape}')
  expect(onBack).toHaveBeenCalledTimes(2)
})
