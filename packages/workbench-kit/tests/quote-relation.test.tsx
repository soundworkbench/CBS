// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { QuoteLineEditor, RelationGraph, type QuoteLine, type RelationGraphNode } from '../src'

afterEach(cleanup)

const lines: QuoteLine[] = [
  { id: 'line-1', name: '测头', specification: '标准型', quantity: 2, unitPrice: 100, discountRate: 10 },
]

function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it('updates the discounted amounts, tax and total while adding, reordering and deleting lines', () => {
  const save = vi.fn()
  render(<QuoteLineEditor initialLines={lines} taxRate={13} onSave={save} />)
  expect(screen.getByText('¥ 203.40')).toBeTruthy()
  edit('第 1 行数量', '3')
  expect(screen.getByText('¥ 305.10')).toBeTruthy()
  click('新增明细')
  edit('第 2 行品名', '支架')
  edit('第 2 行规格', '加长型')
  edit('第 2 行未税单价', '50')
  edit('第 2 行折扣率 (%)', '20')
  expect(screen.getByText('40.00')).toBeTruthy()
  expect(screen.getByText('310.00')).toBeTruthy()
  expect(screen.getByText('40.30')).toBeTruthy()
  expect(screen.getByText('¥ 350.30')).toBeTruthy()
  fireEvent.click(screen.getByRole('switch', { name: '含税总计' }))
  expect(screen.getByText('¥ 310.00')).toBeTruthy()
  click('上移第 2 行')
  expect(screen.getByLabelText<HTMLInputElement>('第 1 行品名').value).toBe('支架')
  click('下移第 1 行')
  click('删除第 1 行')
  expect(screen.getByText('¥ 40.00')).toBeTruthy()
  click('撤销删除')
  click('保存报价')
  expect(save).toHaveBeenCalledWith([
    { ...lines[0], quantity: 3 },
    { id: expect.any(String), name: '支架', specification: '加长型', quantity: 1, unitPrice: 50, discountRate: 20 },
  ])
  expect(save.mock.calls[0]![0][1].id).not.toBe('line-1')
  expect(lines[0]!.quantity).toBe(2)
})

it('rounds lines to cents before adding tax and hides editing actions in read-only mode', () => {
  const fractional = { name: '配件', quantity: 3, unitPrice: 0.05, discountRate: 10 }
  render(<QuoteLineEditor readOnly initialLines={[{ id: 'a', ...fractional }, { id: 'b', ...fractional }]}
    taxRate={13} onSave={vi.fn()} />)
  expect(screen.getAllByText('0.14')).toHaveLength(2)
  expect(screen.getByText('0.28')).toBeTruthy()
  expect(screen.getByText('¥ 0.32')).toBeTruthy()
  expect(screen.queryByRole('spinbutton')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

it('links errors to invalid inputs, withholds totals and blocks saving until corrected', () => {
  const save = vi.fn()
  render(<QuoteLineEditor onSave={save} />)
  expect(screen.getByText('暂无报价明细')).toBeTruthy()
  click('新增明细')
  edit('第 1 行数量', '0')
  edit('第 1 行未税单价', '-1')
  edit('第 1 行折扣率 (%)', '101')
  expect(screen.getAllByRole('alert')).toHaveLength(4)
  const input = screen.getByLabelText('第 1 行数量')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('数量须大于 0')
  expect(screen.getByText('¥ —')).toBeTruthy()
  click('保存报价')
  expect(save).not.toHaveBeenCalled()
  edit('第 1 行品名', '模组')
  edit('第 1 行数量', '2')
  edit('第 1 行未税单价', '18.5')
  edit('第 1 行折扣率 (%)', '0')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('¥ 37.00')).toBeTruthy()
  click('保存报价')
  expect(save).toHaveBeenCalledOnce()
})

it('retains the full draft across false and rejected saves and submits it again unchanged', async () => {
  const save = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error()).mockResolvedValueOnce(undefined)
  render(<QuoteLineEditor initialLines={lines} onSave={save} />)
  click('新增明细')
  edit('第 2 行品名', '转接头')
  edit('第 2 行规格', '长 5 mm')
  edit('第 2 行数量', '3')
  edit('第 2 行未税单价', '12.5')
  edit('第 2 行折扣率 (%)', '4')
  click('上移第 2 行')
  for (let i = 0; i < 2; i++) {
    click('保存报价')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存中…' }).disabled).toBe(true)
    expect(screen.getByLabelText<HTMLInputElement>('第 1 行数量').readOnly).toBe(true)
    expect((await screen.findByRole('alert')).textContent).toContain('保存失败')
    expect(screen.getByLabelText<HTMLInputElement>('第 1 行品名').value).toBe('转接头')
    expect(screen.getByText('¥ 216.00')).toBeTruthy()
  }
  click('保存报价')
  expect(await screen.findByText('报价已保存')).toBeTruthy()
  expect(save).toHaveBeenCalledTimes(3)
  expect(save.mock.calls[2]).toEqual(save.mock.calls[0])
  expect(save.mock.calls[2]![0][0]).toMatchObject({
    name: '转接头', specification: '长 5 mm', quantity: 3, unitPrice: 12.5, discountRate: 4,
  })
})

const nodes: RelationGraphNode[] = [
  { id: 'a', group: '型号', title: '主机' },
  { id: 'b', group: '模块', title: '采集卡', subtitle: 'M-01', count: 2, status: { label: '在用', tone: 'ok' } },
  { id: 'c', group: '模块', title: '调理卡' },
  { id: 'd', group: '器件', title: '芯片' },
  { id: 'e', group: '材料', title: '晶片' },
]
const edges = [
  { source: 'a', target: 'b' }, { source: 'a', target: 'c' },
  { source: 'b', target: 'd' }, { source: 'd', target: 'e' },
]

function node(title: string) {
  return screen.getByText(title).closest('button')!
}

it('previews directed paths, selects by keyboard and filters only the committed branch', async () => {
  const user = userEvent.setup()
  const select = vi.fn()
  const { container } = render(<RelationGraph nodes={nodes} edges={edges} onSelectNode={select} />)
  const filter = screen.getByRole('switch', { name: '仅看关联' })
  expect(filter.hasAttribute('disabled')).toBe(true)
  expect(node('采集卡').textContent).toContain('M-01')
  expect(node('采集卡').textContent).toContain('在用')
  expect(node('采集卡').style.top).not.toBe(node('调理卡').style.top)
  fireEvent.mouseEnter(node('芯片'))
  for (const title of ['主机', '采集卡', '芯片', '晶片']) expect(node(title).dataset.highlighted).toBe('true')
  expect(node('调理卡').dataset.highlighted).toBe('false')
  expect(container.querySelectorAll('path[data-highlighted="true"]')).toHaveLength(3)
  fireEvent.mouseLeave(node('芯片'))
  expect(node('主机').dataset.highlighted).toBeUndefined()
  expect(select).not.toHaveBeenCalled()
  node('主机').focus()
  await user.tab()
  expect(document.activeElement).toBe(node('采集卡'))
  await user.keyboard('{Enter}')
  expect(select).toHaveBeenCalledWith(nodes[1])
  expect(node('采集卡').getAttribute('aria-pressed')).toBe('true')
  expect(node('晶片').dataset.highlighted).toBe('true')
  fireEvent.mouseEnter(node('调理卡'))
  expect(node('晶片').dataset.highlighted).toBe('false')
  fireEvent.mouseLeave(node('调理卡'))
  expect(node('晶片').dataset.highlighted).toBe('true')
  fireEvent.click(filter)
  expect(screen.queryByText('调理卡')).toBeNull()
  click('重置视图')
  expect(node('调理卡').dataset.highlighted).toBeUndefined()
  expect(node('采集卡').getAttribute('aria-pressed')).toBe('false')
})

it('ignores dangling edges, handles cycles on click and shows the empty state', () => {
  const select = vi.fn()
  const view = render(<RelationGraph nodes={nodes} edges={[...edges,
    { source: 'e', target: 'd' }, { source: 'b', target: 'missing' },
  ]} onSelectNode={select} />)
  fireEvent.click(node('芯片'))
  expect(select).toHaveBeenCalledOnce()
  expect(select).toHaveBeenCalledWith(nodes[3])
  expect(node('主机').dataset.highlighted).toBe('true')
  expect(node('调理卡').dataset.highlighted).toBe('false')
  view.rerender(<RelationGraph nodes={[]} edges={edges} />)
  expect(screen.getByRole('status').textContent).toContain('暂无关联节点')
  expect(screen.queryByText('芯片')).toBeNull()
})
