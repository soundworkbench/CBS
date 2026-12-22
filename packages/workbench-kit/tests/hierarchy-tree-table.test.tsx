// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { HierarchyTreeTable, type HierarchyTreeColumn, type HierarchyTreeNode } from '../src/records'

afterEach(cleanup)

interface Item { quantity?: number; cost?: number }
type Node = HierarchyTreeNode<Item>
const columns: HierarchyTreeColumn<Item>[] = [
  { key: 'quantity', label: '数量', value: item => item.quantity, aggregate: 'sum' },
  { key: 'cost', label: '金额', value: item => item.cost, aggregate: 'sum', format: n => n.toFixed(2) },
  { key: 'action', label: '操作', align: 'center', render: () => <button type="button">比较</button> },
]
const nodes: Node[] = [
  { id: 'a', title: '主线', data: { quantity: 90 }, children: [
    { id: 'b', title: '采集', data: { cost: 800 }, children: [
      { id: 'c', title: '系列', data: {}, children: [
        { id: 'd', title: '探头', subtitle: 'S1', thumbnail: <img src="probe.svg" alt="" width={32} height={32} />,
          data: { quantity: 2, cost: 10.5 }, diffStatus: 'added' },
        { id: 'e', title: '电缆', data: { quantity: 0, cost: 0 }, diffStatus: 'removed' },
      ] },
      { id: 'f', title: '底板', data: { quantity: 4, cost: 14 }, diffStatus: 'changed' },
    ] },
    { id: 'g', title: '备用', data: {}, children: [{ id: 'h', title: '空组', data: {}, children: [] }] },
  ] },
]

function row(title: string) {
  return screen.getByText(title).closest('tr')!
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}
function key(title: string, key: string) {
  fireEvent.keyDown(row(title), { key })
}
function depth(title: string) {
  return row(title).querySelector<HTMLElement>('[data-slot="tree-cell"]')!.style.getPropertyValue('--sw-tree-depth')
}

it('keeps indentation and disclosure arrows without connectors across level changes', () => {
  const { container } = render(<HierarchyTreeTable nodes={nodes} columns={columns} />)
  const guides = () => container.querySelector('.sw-tree-guides, .sw-tree-guide-line, [data-slot="tree-guide-line"]')
  expect(guides()).toBeNull()
  expect(['主线', '采集', '系列', '探头'].map(depth)).toEqual(['0', '1', '2', '3'])
  click('收至三级')
  expect(screen.queryByText('探头')).toBeNull()
  expect(screen.getByRole('button', { name: '展开系列' }).querySelector('.lucide-chevron-right')).toBeTruthy()
  click('展开系列')
  expect(screen.getByRole('button', { name: '收起系列' }).querySelector('.lucide-chevron-down')).toBeTruthy()
  expect(depth('探头')).toBe('3')
  expect(guides()).toBeNull()
})

it('preserves per-branch disclosure until a level command resets it', () => {
  const onSelect = vi.fn()
  render(<HierarchyTreeTable nodes={nodes} columns={columns} onSelect={onSelect} />)
  expect(row('探头').getAttribute('aria-level')).toBe('4')
  click('收起系列')
  click('收起主线')
  expect(screen.getAllByRole('row')).toHaveLength(2)
  click('展开主线')
  expect(row('系列').getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText('探头')).toBeNull()
  click('收至二级')
  expect(screen.getAllByRole('row')).toHaveLength(4)
  expect(row('采集').getAttribute('aria-expanded')).toBe('false')
  click('展开采集')
  expect(row('系列').getAttribute('aria-expanded')).toBe('false')
  click('展开全部')
  expect(screen.getAllByRole('row')).toHaveLength(9)
  expect(onSelect).not.toHaveBeenCalled()
})

it('generates commands up to the actual sixth level', () => {
  let root: Node = { id: '6', title: '末级', data: {} }
  for (let i = 5; i > 0; i--) root = { id: String(i), title: '分组' + i, data: {}, children: [root] }
  render(<HierarchyTreeTable nodes={[root]} columns={[]} defaultExpandedLevel={1} />)
  expect(screen.getAllByRole('row')).toHaveLength(2)
  click('收至五级')
  expect(row('分组5').getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByText('末级')).toBeNull()
  click('展开全部')
  expect(row('末级').getAttribute('aria-level')).toBe('6')
  click('收至一级')
  expect(screen.getAllByRole('row')).toHaveLength(2)
})

it('lists only records in flat mode and restores tree depth, selection and filter on return', () => {
  render(<HierarchyTreeTable nodes={nodes} columns={columns} showModeToggle showEmptyFilter showCounts />)
  const filter = () => screen.getByRole('switch', { name: '隐藏空分组' })
  expect(within(row('主线')).getByLabelText('2 个子节点')).toBeTruthy()
  fireEvent.click(filter())
  expect(screen.queryByText('空组')).toBeNull()
  expect(screen.queryByText('备用')).toBeNull()
  expect(within(row('主线')).getByLabelText('1 个子节点')).toBeTruthy()
  click('收至二级')
  click('平铺')
  expect(within(screen.getByRole('grid')).getAllByRole('row')).toHaveLength(4)
  expect(within(row('探头')).getByText('主线 / 采集 / 系列')).toBeTruthy()
  expect(row('探头').hasAttribute('aria-level')).toBe(false)
  expect(depth('探头')).toBe('0')
  expect(screen.queryByRole('group', { name: '按级收展' })).toBeNull()
  fireEvent.click(screen.getByText('探头'))
  click('层级')
  expect(screen.queryByText('探头')).toBeNull()
  expect(filter().getAttribute('aria-checked')).toBe('true')
  click('展开全部')
  expect(row('探头').getAttribute('aria-selected')).toBe('true')
  expect(depth('探头')).toBe('3')
  fireEvent.click(filter())
  expect(row('空组').hasAttribute('aria-expanded')).toBe(false)
})

it('sums leaves once regardless of disclosure and preserves numeric zero and missing values', () => {
  render(<HierarchyTreeTable nodes={nodes} columns={columns} />)
  const values = (name: string) => Array.from(row(name).cells).slice(1, 3).map(cell => cell.textContent)
  expect(values('主线')).toEqual(['6', '24.50'])
  expect(values('系列')).toEqual(['2', '10.50'])
  expect(values('电缆')).toEqual(['0', '0.00'])
  expect(values('备用')).toEqual(['—', '—'])
  expect(row('探头').cells[1]?.align).toBe('right')
  expect(row('探头').cells[3]?.align).toBe('center')
  click('收至一级')
  expect(values('主线')).toEqual(['6', '24.50'])
})

it('labels changes in text and displays secondary information', () => {
  render(<HierarchyTreeTable nodes={nodes} columns={columns} />)
  for (const [title, status, label] of [
    ['探头', 'added', '新增'], ['电缆', 'removed', '移除'], ['底板', 'changed', '变更'],
  ] as const) {
    expect(row(title).dataset.diff).toBe(status)
    expect(within(row(title)).getByText(label)).toBeTruthy()
  }
  expect(row('探头').querySelector('img')?.width).toBe(32)
  expect(within(row('探头')).getByText('S1')).toBeTruthy()
})

it('moves a single tab stop, toggles with arrows and selects without stealing nested actions', () => {
  const onSelect = vi.fn()
  render(<HierarchyTreeTable nodes={nodes} columns={columns} defaultExpandedLevel={1} onSelect={onSelect} />)
  key('主线', 'ArrowRight')
  key('主线', 'ArrowRight')
  expect(document.activeElement).toBe(row('采集'))
  key('采集', 'ArrowDown')
  expect(document.activeElement).toBe(row('备用'))
  key('备用', 'ArrowUp')
  key('采集', 'ArrowLeft')
  expect(document.activeElement).toBe(row('主线'))
  key('主线', 'ArrowLeft')
  expect(row('主线').getAttribute('aria-expanded')).toBe('false')
  key('主线', 'ArrowRight')
  key('主线', 'End')
  expect(document.activeElement).toBe(row('备用'))
  key('备用', 'Home')
  expect(document.activeElement).toBe(row('主线'))
  expect(screen.getByRole('treegrid').querySelectorAll('[tabindex="0"]')).toHaveLength(1)
  const action = within(row('主线')).getByRole('button', { name: '比较' })
  fireEvent.keyDown(action, { key: 'Enter' })
  fireEvent.click(action)
  expect(onSelect).not.toHaveBeenCalled()
  key('主线', 'Enter')
  expect(onSelect).toHaveBeenCalledWith(nodes[0])
  expect(row('主线').getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getByText('采集'))
  expect(onSelect).toHaveBeenLastCalledWith(nodes[0]!.children![0])
  expect(row('主线').getAttribute('aria-selected')).toBe('false')
})

it('can reverse a filter that removes all groups', () => {
  render(<HierarchyTreeTable nodes={[{ id: 'empty', title: '空系列', data: {}, children: [] }]}
    columns={[]} showEmptyFilter />)
  fireEvent.click(screen.getByRole('switch'))
  expect(screen.getByRole('status').textContent).toContain('已隐藏全部空分组')
  fireEvent.click(screen.getByRole('switch'))
  expect(row('空系列')).toBeTruthy()
})

it('reveals hits without touching the disclosure, and reports the rows on display', () => {
  const visible = vi.fn<(ids: readonly string[]) => void>()
  const tree = (revealIds?: string[]) => <HierarchyTreeTable nodes={nodes} columns={[]} showModeToggle
    defaultExpandedLevel={1} revealIds={revealIds} onVisibleIdsChange={visible} />
  const { rerender } = render(tree())
  click('展开主线')
  expect(visible).toHaveBeenLastCalledWith(['a', 'b', 'g'])
  rerender(tree(['d']))
  expect(visible).toHaveBeenLastCalledWith(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
  expect(row('备用').getAttribute('aria-expanded')).toBe('false')
  click('收起系列')
  expect(visible).toHaveBeenLastCalledWith(['a', 'b', 'c', 'f', 'g'])
  // A new hit opens the branch again.
  rerender(tree(['e']))
  expect(screen.getByText('电缆')).toBeTruthy()
  rerender(tree())
  expect(visible).toHaveBeenLastCalledWith(['a', 'b', 'g'])
  click('平铺')
  expect(visible).toHaveBeenLastCalledWith(['d', 'e', 'f'])
})
