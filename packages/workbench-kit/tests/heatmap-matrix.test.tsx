// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { HeatmapMatrix, type HeatmapRow } from '../src/index'
import { HeatmapMatrix as RecordsMatrix } from '../src/records'

afterEach(cleanup)

const columns = [
  { id: 'jan', label: '1月', subtitle: '实际' },
  { id: 'feb', label: '2月' },
]
const rows: HeatmapRow[] = [{
  id: 'assembly', label: '组装', subtitle: '负荷率', group: '一车间',
  cells: {
    feb: { value: 0.94, display: '94%', level: 4, tone: 'warning', note: '剩余 6% 产能' },
    jan: { value: 0, level: 0 },
  },
}, {
  id: 'test', label: '测试', cells: { feb: { value: '满载', level: 4, tone: 'danger' } },
}]

it('exports the same matrix at both entry points and renders sparse read-only data in column order', () => {
  expect(HeatmapMatrix).toBe(RecordsMatrix)
  render(<HeatmapMatrix title="月度负荷" description="按工序统计" columns={columns} rows={rows}
    legend={[{ level: 0, label: '空闲' }, { tone: 'warning', level: 4, label: '高负荷' }]} />)
  expect(screen.getByRole('heading', { name: '月度负荷' })).toBeTruthy()
  expect(screen.getByText('按工序统计')).toBeTruthy()
  const table = within(screen.getByRole('table', { name: '月度负荷' }))
  expect(table.getByRole('columnheader', { name: /1月.*实际/ })).toBeTruthy()
  expect(table.getByRole('rowheader', { name: /一车间.*组装.*负荷率/ })).toBeTruthy()
  expect(table.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '94%', '—', '满载'])
  expect(table.queryByRole('button')).toBeNull()
  const value = table.getByTitle('剩余 6% 产能')
  const legend = within(screen.getByRole('list', { name: '图例' }))
  expect(legend.getAllByRole('listitem')).toHaveLength(2)
  expect(value.dataset.level).toBe('4')
  expect(value.dataset.tone).toBe('warning')
  expect(legend.getByText('高负荷').querySelector('[data-level="4"][data-tone="warning"]')).toBeTruthy()
})

it('supports native keyboard and pointer activation and only moves selection when the caller updates it', async () => {
  const user = userEvent.setup()
  const onCellClick = vi.fn()
  const props = { columns, rows, onCellClick }
  const first = { rowId: 'assembly', columnId: 'jan' }
  const second = { rowId: 'assembly', columnId: 'feb' }
  const { rerender } = render(<HeatmapMatrix {...props} selectedCell={first} />)
  expect(screen.getAllByRole('button')).toHaveLength(3)
  const selected = () => screen.getByRole('button', { pressed: true })
  expect(selected().textContent).toBe('0')
  await user.tab()
  expect(document.activeElement).toBe(selected())
  await user.tab()
  await user.keyboard('{Enter}')
  expect(onCellClick).toHaveBeenCalledTimes(1)
  expect(onCellClick).toHaveBeenCalledWith({ ...second, cell: rows[0]!.cells.feb })
  expect(selected().textContent).toBe('0')
  rerender(<HeatmapMatrix {...props} selectedCell={second} />)
  expect(selected().textContent).toBe('94%')
  expect(selected().dataset.selected).toBe('true')
  await user.click(screen.getByRole('button', { name: /测试.*2月.*满载/ }))
  expect(onCellClick).toHaveBeenLastCalledWith({ rowId: 'test', columnId: 'feb', cell: rows[1]!.cells.feb })
})

it.each([{ columns: [], rows }, { columns, rows: [] }])('shows an empty state when either axis is empty', props => {
  render(<HeatmapMatrix {...props} onCellClick={vi.fn()} />)
  expect(screen.getByRole('status').textContent).toContain('暂无矩阵数据')
  expect(screen.queryByRole('table')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})
