// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import * as kit from '../src'
import {
  InlineEditableTable, SignoffChecklist, type InlineEditableColumn, type SignoffChecklistItem,
} from '../src/records'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('publishes both record components at the root entry', () => {
  expect(kit.SignoffChecklist).toBe(SignoffChecklist)
  expect(kit.InlineEditableTable).toBe(InlineEditableTable)
})

const items: SignoffChecklistItem[] = [
  { id: 'range', code: 'TR-01', label: '范围', requirement: '核对量程', owner: '技术组',
    status: 'passed', signedAt: '06-01 09:00' },
  { id: 'delivery', label: '交付', status: 'rejected', note: '缺少排期' },
  { id: 'terms', label: '条款', status: 'pending', note: '等待确认' },
  { id: 'sample', label: '样品', status: 'na' },
]

it('counts applicable checks and keeps rejection details accessible in read-only mode', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  render(<SignoffChecklist title="评审" description="核对签核结果" items={items} readOnly onStatusChange={change} />)
  const check = within(screen.getByRole('region', { name: '评审' }))
  expect(check.getByText('核对签核结果')).toBeTruthy()
  expect(check.getByText('已通过 1/3')).toBeTruthy()
  expect(check.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1')
  expect(check.getByRole('progressbar').getAttribute('aria-valuemax')).toBe('3')
  expect(check.queryByRole('combobox')).toBeNull()
  const first = within(check.getAllByRole('listitem')[0]!)
  for (const text of ['TR-01', '核对量程', '技术组', '06-01 09:00', '已通过']) {
    expect(first.getByText(text)).toBeTruthy()
  }
  expect(check.getByText('等待确认')).toBeTruthy()
  expect(check.getByText('不适用')).toBeTruthy()
  const reason = check.getByText('缺少排期').closest('details')!
  expect(reason.closest('li')?.dataset.status).toBe('rejected')
  expect(reason.open).toBe(true)
  await user.click(check.getByText('驳回原因'))
  expect(reason.open).toBe(false)
  await user.click(check.getByText('驳回原因'))
  expect(reason.open).toBe(true)
  expect(change).not.toHaveBeenCalled()
})

it('requests a single controlled status change and supports hidden or empty progress', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
  const user = userEvent.setup()
  const change = vi.fn()
  const view = render(<SignoffChecklist items={items} showProgress={false} onStatusChange={change} />)
  expect(screen.queryByRole('progressbar')).toBeNull()
  const trigger = screen.getByRole('combobox', { name: '条款签核状态' })
  await user.click(trigger)
  await user.click(screen.getByRole('option', { name: '已通过' }))
  expect(change).toHaveBeenCalledOnce()
  expect(change).toHaveBeenCalledWith('terms', 'passed')
  expect(trigger.textContent).toBe('待审')
  view.rerender(<SignoffChecklist items={items.slice(3)} />)
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByRole('progressbar')).toBeNull()
  view.rerender(<SignoffChecklist items={[]} />)
  expect(screen.getByText('暂无检查项')).toBeTruthy()
})

const columns: InlineEditableColumn[] = [
  { key: 'label', label: '工序' },
  { key: 'hours', label: '工时', align: 'left', inputType: 'number', editable: true, unit: '小时',
    validate: value => Number(value) < 0 ? '不能为负数' : null },
  { key: 'note', label: '说明', editable: true, align: 'center' },
]
const rows = [
  { id: 'A', values: { label: '组装', hours: 0, note: '单件' } },
  { id: 'B', values: { label: '调试', hours: 2, note: '批次' } },
]

it('validates the draft before a numeric commit and marks only the changed cell across row reordering', () => {
  const commit = vi.fn()
  const view = render(<InlineEditableTable columns={columns} rows={rows} onCommitCell={commit} />)
  expect(screen.getByRole('columnheader', { name: /工时.*小时/ }).getAttribute('align')).toBe('right')
  expect(screen.getByText('0').closest('td')?.getAttribute('align')).toBe('right')
  fireEvent.click(screen.getByText('2'))
  const input = screen.getByRole('spinbutton', { name: 'B 工时 小时' })
  expect(document.activeElement).toBe(input)
  for (const [value, message] of [['', '请输入有效数字'], ['-1', '不能为负数']]) {
    fireEvent.change(input, { target: { value } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
    expect(commit).not.toHaveBeenCalled()
  }
  fireEvent.change(input, { target: { value: '3.5' } })
  expect(screen.queryByRole('alert')).toBeNull()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(commit).toHaveBeenCalledOnce()
  expect(commit).toHaveBeenCalledWith('B', 'hours', 3.5)
  expect(document.activeElement).toBe(screen.getByText('2'))
  view.rerender(<InlineEditableTable columns={columns} rows={[
    { id: 'B', values: { ...rows[1]!.values, hours: 3.5 } }, rows[0]!,
  ]} onCommitCell={commit} />)
  expect(screen.getByText('3.5').closest('td')?.dataset.modified).toBe('true')
  expect(document.querySelectorAll('[data-modified]')).toHaveLength(1)
})

it('cancels on Escape or blur and commits composed text only after composition ends', async () => {
  const commit = vi.fn()
  const user = userEvent.setup()
  render(<InlineEditableTable columns={columns} rows={rows} onCommitCell={commit} />)
  await user.click(screen.getByText('单件'))
  await user.keyboard('abc{Escape}')
  expect(document.activeElement).toBe(screen.getByText('单件'))
  await user.keyboard('{Enter}')
  await user.tab()
  expect(screen.queryByRole('textbox')).toBeNull()
  await user.click(screen.getByText('批次'))
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: '整批' } })
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(commit).not.toHaveBeenCalled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(commit).toHaveBeenCalledOnce()
  expect(commit).toHaveBeenCalledWith('B', 'note', '整批')
})

it('never exposes an editor without a writable column, a callback and write mode', () => {
  const commit = vi.fn()
  const view = render(<InlineEditableTable columns={columns} rows={rows} onCommitCell={commit} />)
  fireEvent.click(screen.getByText('组装'))
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByText('0'))
  expect(screen.getByRole('spinbutton')).toBeTruthy()
  view.rerender(<InlineEditableTable columns={columns} rows={rows} onCommitCell={commit} readOnly />)
  expect(screen.queryByRole('spinbutton')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  view.rerender(<InlineEditableTable columns={columns} rows={rows} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(commit).not.toHaveBeenCalled()
  view.rerender(<InlineEditableTable columns={columns} rows={[]} />)
  expect(screen.getByText('暂无表格数据')).toBeTruthy()
})

it('supports per-cell editability via isCellEditable', () => {
  const commit = vi.fn()
  render(
    <InlineEditableTable
      columns={columns}
      rows={rows}
      onCommitCell={commit}
      isCellEditable={(row, column) => !(row.id === 'A' && column.key === 'note')}
    />,
  )
  // Row A note is read-only
  expect(screen.getByText('单件').closest('td')?.hasAttribute('data-editable')).toBe(false)
  fireEvent.click(screen.getByText('单件'))
  expect(screen.queryByRole('textbox')).toBeNull()
  // Row B note remains editable
  expect(screen.getByText('批次').closest('td')?.hasAttribute('data-editable')).toBe(true)
  fireEvent.click(screen.getByText('批次'))
  expect(screen.getByRole('textbox')).toBeTruthy()
})

it('supports select inputType with shared Select, validation, failure retry and Escape cancel', async () => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
  const user = userEvent.setup()
  const selectColumns: InlineEditableColumn[] = [
    { key: 'label', label: '工序' },
    {
      key: 'status',
      label: '状态',
      editable: true,
      inputType: 'select',
      options: [
        { value: 'todo', label: '待办' },
        { value: 'doing', label: '进行中' },
        { value: 'blocked' },
      ],
      validate: value => value === 'blocked' ? '暂不可设为阻塞' : null,
    },
  ]
  const selectRows = [
    { id: 'R1', values: { label: '测试', status: 'todo' } },
    { id: 'R2', values: { label: '验收', status: 'blocked' } },
  ]
  let shouldFail = true
  const commit = vi.fn(async () => {
    if (shouldFail) return false
    return true
  })

  render(
    <InlineEditableTable
      columns={selectColumns}
      rows={selectRows}
      onCommitCell={commit}
      isCellEditable={row => row.id === 'R1'}
    />,
  )

  // Display mode maps option.label ?? value for both editable and read-only cells
  expect(screen.getByRole('button', { name: 'R1 状态，待办' }).textContent).toBe('待办')
  expect(screen.getByText('blocked').closest('td')?.hasAttribute('data-editable')).toBe(false)

  // Enter edit mode: uses shared Select (combobox), never native <select>
  await user.click(screen.getByRole('button', { name: 'R1 状态，待办' }))
  expect(document.querySelector('select')).toBeNull()
  const trigger = screen.getByRole('combobox', { name: 'R1 状态' })
  expect(document.activeElement).toBe(trigger)

  // Validation failure retains draft and alerts without committing
  await user.click(trigger)
  await user.click(screen.getByRole('option', { name: 'blocked' }))
  expect(screen.getByRole('alert').textContent).toBe('暂不可设为阻塞')
  expect(commit).not.toHaveBeenCalled()

  // Submission failure retains draft and shows error; clicking save button retries and succeeds
  await user.click(trigger)
  await user.click(screen.getByRole('option', { name: '进行中' }))
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenLastCalledWith('R1', 'status', 'doing')
  expect(screen.getByRole('alert').textContent).toBe('保存失败，请重试')

  shouldFail = false
  await user.click(screen.getByRole('button', { name: '保存R1 状态' }))
  expect(commit).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'R1 状态，待办' }))

  // Escape cancels and restores focus
  await user.click(screen.getByRole('button', { name: 'R1 状态，待办' }))
  expect(screen.getByRole('combobox', { name: 'R1 状态' })).toBeTruthy()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'R1 状态，待办' }))
})

it('renders optional row actions column only when renderRowActions is provided', async () => {
  const user = userEvent.setup()
  const onDelete = vi.fn()
  const view = render(<InlineEditableTable columns={columns} rows={rows} />)
  expect(screen.queryByRole('columnheader', { name: '操作' })).toBeNull()
  expect(document.querySelectorAll('[data-row-actions]')).toHaveLength(0)

  view.rerender(
    <InlineEditableTable
      columns={columns}
      rows={rows}
      renderRowActions={row => <button type="button" onClick={() => onDelete(row.id)}>删除{row.id}</button>}
    />,
  )
  expect(screen.getByRole('columnheader', { name: '操作' }).getAttribute('align')).toBe('right')
  const actionCells = document.querySelectorAll('td[data-row-actions]')
  expect(actionCells).toHaveLength(2)
  expect(actionCells[0]?.getAttribute('align')).toBe('right')
  await user.click(screen.getByRole('button', { name: '删除A' }))
  expect(onDelete).toHaveBeenCalledWith('A')

  view.rerender(
    <InlineEditableTable
      columns={columns}
      rows={rows}
      rowActionsLabel="更多"
      renderRowActions={row => <span>{row.id}</span>}
    />,
  )
  expect(screen.getByRole('columnheader', { name: '更多' })).toBeTruthy()
})
