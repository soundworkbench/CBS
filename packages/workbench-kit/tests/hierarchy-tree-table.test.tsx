// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  HierarchyTreeTable,
  type HierarchyTreeAttachedRow,
  type HierarchyTreeColumn,
  type HierarchyTreeNode,
} from '../src/records'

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

it('supports 30px single-row compact mode with outline, 16px icon, ellipsis title and 0px parent stem', () => {
  const richNodes: Node[] = [
    {
      id: 'root',
      outline: '0',
      icon: <svg data-testid="root-icon" />,
      title: '整机总成',
      subtitle: '不应在单行模式折行显示',
      data: { quantity: 1 },
      children: [
        {
          id: 'sub',
          outline: '1.1',
          icon: <svg data-testid="sub-icon" />,
          title: '非常长的主控组件名称用于验证单行省略号截断行为',
          subtitle: '副标题',
          data: { quantity: 2, cost: 120 },
        },
      ],
    },
  ]

  const { container } = render(
    <HierarchyTreeTable nodes={richNodes} columns={columns} density="compact" singleRow />,
  )
  const rootEl = container.querySelector<HTMLElement>('[data-slot="hierarchy-tree-table"]')!
  expect(rootEl.dataset.density).toBe('compact')
  expect(rootEl.dataset.singleRow).toBe('true')

  expect(within(row('整机总成')).getByText('0').dataset.slot).toBe('tree-outline')
  expect(within(row('整机总成')).getByTestId('root-icon')).toBeTruthy()
  expect(within(row('整机总成')).queryByText('不应在单行模式折行显示')).toBeNull()

  const childTitle = within(row('非常长的主控组件名称用于验证单行省略号截断行为')).getByText(
    '非常长的主控组件名称用于验证单行省略号截断行为',
  )
  expect(childTitle.getAttribute('title')).toBe('非常长的主控组件名称用于验证单行省略号截断行为')
  expect(within(row('非常长的主控组件名称用于验证单行省略号截断行为')).getByText('1.1')).toBeTruthy()

  // Expanded parent emits a downward vertical stem at its own depth level (x = 8px).
  const stem = row('整机总成').querySelector('[data-slot="tree-guide-stem"]')
  expect(stem).toBeTruthy()
  expect(stem?.getAttribute('data-level')).toBe('0')

  // Child emits vertical guide line at level 0 and stops at mid-row because it is the last child.
  const childGuides = row('非常长的主控组件名称用于验证单行省略号截断行为').querySelectorAll('[data-slot="tree-guide-line"]')
  expect(childGuides).toHaveLength(1)
  expect(childGuides[0]?.getAttribute('data-level')).toBe('0')
  expect(childGuides[0]?.getAttribute('data-last')).toBe('true')

  // CSS rules define 30px/28px heights, 18px indent, 8px offset and no hardcoded hex colors.
  const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
  const treeSection = css.slice(css.indexOf('/* HierarchyTreeTable */'), css.indexOf('/* CollectionView */'))
  expect(treeSection).toContain('--sw-tree-indent: 18px;')
  expect(treeSection).toContain('--sw-tree-guide-offset: 8px;')
  expect(treeSection).toContain('--sw-tree-row-height: 30px;')
  expect(treeSection).toContain('--sw-tree-attached-row-height: 28px;')
  expect(treeSection).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
})

it('freezes the first column alongside stickyHeader with proper corner z-index layering', () => {
  const { container } = render(
    <HierarchyTreeTable nodes={nodes} columns={columns} stickyHeader stickyFirstColumn singleRow />,
  )
  const rootEl = container.querySelector<HTMLElement>('[data-slot="hierarchy-tree-table"]')!
  const frame = container.querySelector<HTMLElement>('[data-slot="table-container"]')!
  expect(rootEl.dataset.stickyFirstColumn).toBe('true')
  expect(frame.dataset.stickyHeader).toBe('true')
  expect(frame.dataset.stickyFirstColumn).toBe('true')

  const firstHead = screen.getAllByRole('columnheader')[0]!
  expect(firstHead.className).toContain('sw-tree-sticky-col')
  expect(row('主线').cells[0]?.className).toContain('sw-tree-sticky-col')
  expect(row('主线').cells[1]?.className).not.toContain('sw-tree-sticky-col')

  const css = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
  expect(css).toMatch(/\.sw-table-frame\[data-sticky-first-column="true"\] thead th:first-child \{[^}]*z-index: 4;/s)
  expect(css).toMatch(/\.sw-table-frame\[data-sticky-first-column="true"\] tbody td:first-child \{[^}]*z-index: 1;/s)
})

it('renders sibling attached rows with continuous ancestor guides, horizontal dashed connector only, and double 0px slots', () => {
  const attached: HierarchyTreeAttachedRow<Item>[] = [
    {
      id: 'alt-1',
      badge: '优先替代',
      badgeTone: 'ok',
      title: '电容 10uF (备选A)',
      data: { quantity: 2, cost: 8 },
      renderCells: { action: <span>选用</span> },
    },
    {
      id: 'alt-2',
      badge: '备选替代',
      badgeTone: 'warn',
      title: '电容 10uF (备选B)',
      data: { quantity: 2, cost: 9.5 },
      renderCells: (col, d) => (col.key === 'cost' ? <span>¥{d.cost}</span> : undefined),
    },
  ]

  const treeWithAttached: Node[] = [
    {
      id: 'root',
      outline: '0',
      title: '主装',
      data: {},
      children: [
        {
          id: 'group-1',
          outline: '1',
          title: '电源板',
          data: {},
          children: [
            {
              id: 'part-1',
              outline: '1.1',
              icon: <svg />,
              title: '电容 10uF (主料)',
              data: { quantity: 2, cost: 10 },
              attachedRows: attached,
            },
          ],
        },
        {
          id: 'group-2',
          outline: '2',
          title: '机壳',
          data: { quantity: 1, cost: 30 },
        },
      ],
    },
  ]

  const { rerender } = render(
    <HierarchyTreeTable nodes={treeWithAttached} columns={columns} singleRow />,
  )

  const mainRow = row('电容 10uF (主料)')
  const alt1Row = row('电容 10uF (备选A)')
  const alt2Row = row('电容 10uF (备选B)')

  // Main row has outline + icon slots; parent trunk continues (not last) because attached rows follow.
  expect(mainRow.querySelector('[data-slot="tree-outline"]')?.textContent).toBe('1.1')
  expect(mainRow.querySelector('[data-slot="tree-icon"]')).toBeTruthy()
  const mainLines = mainRow.querySelectorAll('[data-slot="tree-guide-line"]')
  expect(mainLines).toHaveLength(2)
  expect(mainLines[0]?.getAttribute('data-last')).toBeNull()
  expect(mainLines[1]?.getAttribute('data-last')).toBeNull()

  // Attached row 1: ancestor level 0 continuous (group-2 follows group-1), level 1 continuous (alt-2 follows),
  // horizontal dashed connector present, NO vertical stem.
  expect(alt1Row.dataset.attached).toBe('true')
  const alt1Lines = alt1Row.querySelectorAll('[data-slot="tree-guide-line"]')
  expect(alt1Lines).toHaveLength(2)
  expect(alt1Lines[0]?.getAttribute('data-level')).toBe('0')
  expect(alt1Lines[0]?.getAttribute('data-last')).toBeNull()
  expect(alt1Lines[1]?.getAttribute('data-level')).toBe('1')
  expect(alt1Lines[1]?.getAttribute('data-last')).toBeNull()
  expect(alt1Row.querySelector('[data-slot="tree-attached-connector"]')?.getAttribute('data-level')).toBe('1')
  expect(alt1Row.querySelector('[data-slot="tree-guide-stem"]')).toBeNull()

  // Attached row 2: ancestor level 0 STILL continuous, level 1 stops at mid-row (last attached of last child).
  const alt2Lines = alt2Row.querySelectorAll('[data-slot="tree-guide-line"]')
  expect(alt2Lines).toHaveLength(2)
  expect(alt2Lines[0]?.getAttribute('data-last')).toBeNull()
  expect(alt2Lines[1]?.getAttribute('data-last')).toBe('true')
  expect(alt2Row.querySelector('[data-slot="tree-attached-connector"]')?.getAttribute('data-level')).toBe('1')

  // Double 0px alignment slot & badges without redundant prefixes, plus custom renderCells.
  const badge1 = alt1Row.querySelector('[data-slot="tree-attached-badge"]')!
  expect(badge1.textContent).toBe('优先替代')
  expect(badge1.getAttribute('data-tone')).toBe('ok')
  expect(alt1Row.querySelector('[data-slot="tree-attached-badge-slot"]')).toBeTruthy()
  expect(within(alt1Row).getByText('选用')).toBeTruthy()
  expect(within(alt2Row).getByText('¥9.5')).toBeTruthy()

  // Controlled expandedAttachedIds collapses attached rows when omitted from list.
  rerender(
    <HierarchyTreeTable nodes={treeWithAttached} columns={columns} singleRow expandedAttachedIds={[]} />,
  )
  expect(screen.queryByText('电容 10uF (备选A)')).toBeNull()
  expect(row('电容 10uF (主料)').querySelectorAll('[data-slot="tree-guide-line"]')[1]?.getAttribute('data-last')).toBe('true')
})

it('supports subtree focus drill-down with breadcrumb navigation and one-click return to full tree', () => {
  const onFocusChange = vi.fn()
  render(<HierarchyTreeTable nodes={nodes} columns={columns} focusable onFocusChange={onFocusChange} />)

  // Breadcrumb is hidden until a subtree is focused.
  expect(screen.queryByRole('navigation', { name: '聚焦路径' })).toBeNull()

  // Leaf nodes do not show focus button; parent nodes do.
  expect(within(row('探头')).queryByRole('button', { name: '聚焦探头' })).toBeNull()
  const focusSeries = within(row('系列')).getByRole('button', { name: '聚焦系列' })
  fireEvent.click(focusSeries)

  expect(onFocusChange).toHaveBeenCalledWith('c')
  // Only focused subtree is rendered; siblings outside it are hidden.
  const grid = screen.getByRole('treegrid')
  expect(within(grid).queryByText('底板')).toBeNull()
  expect(within(grid).queryByText('备用')).toBeNull()
  const seriesRow = within(grid).getByText('系列').closest('tr')!
  expect(seriesRow).toBeTruthy()
  expect(within(grid).getByText('探头')).toBeTruthy()
  expect(within(grid).getByText('电缆')).toBeTruthy()
  // Focused root itself no longer shows its own focus button.
  expect(within(seriesRow).queryByRole('button', { name: '聚焦系列' })).toBeNull()

  // Breadcrumb renders: 根 > 主线 > 采集 > 系列 + 返回全树
  const nav = screen.getByRole('navigation', { name: '聚焦路径' })
  expect(nav.textContent).toContain('根')
  expect(nav.textContent).toContain('主线')
  expect(nav.textContent).toContain('采集')
  expect(nav.textContent).toContain('系列')
  expect(within(nav).getByText('系列').getAttribute('aria-current')).toBe('page')

  // Clicking an ancestor in breadcrumb drills up to that ancestor.
  fireEvent.click(within(nav).getByRole('button', { name: '采集' }))
  expect(onFocusChange).toHaveBeenLastCalledWith('b')
  expect(row('底板')).toBeTruthy()
  expect(screen.queryByText('备用')).toBeNull()

  // Clicking 返回全树 restores the full tree and removes breadcrumb.
  fireEvent.click(within(screen.getByRole('navigation', { name: '聚焦路径' })).getByRole('button', { name: '返回全树' }))
  expect(onFocusChange).toHaveBeenLastCalledWith(null)
  expect(screen.queryByRole('navigation', { name: '聚焦路径' })).toBeNull()
  expect(row('备用')).toBeTruthy()
})

it('supports single-level viewMode showing direct first-level children of root or focusRootId', () => {
  const onViewModeChange = vi.fn()
  const { rerender } = render(
    <HierarchyTreeTable
      nodes={nodes}
      columns={columns}
      viewModes={['tree', 'single', 'flat']}
      onViewModeChange={onViewModeChange}
    />,
  )

  const modeGroup = screen.getByRole('group', { name: '展示方式' })
  expect(within(modeGroup).getByRole('button', { name: '层级' }).getAttribute('aria-pressed')).toBe('true')
  expect(within(modeGroup).getByRole('button', { name: '单层' })).toBeTruthy()
  expect(within(modeGroup).getByRole('button', { name: '平铺' })).toBeTruthy()

  // Switch to single-level view: shows only direct children of root ('采集', '备用').
  fireEvent.click(within(modeGroup).getByRole('button', { name: '单层' }))
  expect(onViewModeChange).toHaveBeenCalledWith('single')
  const grid = screen.getByRole('grid')
  const bodyRows = Array.from(grid.querySelectorAll('tbody tr'))
  expect(bodyRows).toHaveLength(2)
  expect(within(grid).getByText('采集')).toBeTruthy()
  expect(within(grid).getByText('备用')).toBeTruthy()
  expect(within(grid).queryByText('系列')).toBeNull()
  expect(within(grid).queryByText('探头')).toBeNull()

  // With focusRootId='b' ('采集'), single mode shows direct children of '采集' ('系列', '底板').
  rerender(
    <HierarchyTreeTable
      nodes={nodes}
      columns={columns}
      viewMode="single"
      focusRootId="b"
      viewModes={['tree', 'single', 'flat']}
    />,
  )
  const focusedGrid = screen.getByRole('grid')
  expect(Array.from(focusedGrid.querySelectorAll('tbody tr'))).toHaveLength(2)
  expect(within(focusedGrid).getByText('系列')).toBeTruthy()
  expect(within(focusedGrid).getByText('底板')).toBeTruthy()
  expect(within(focusedGrid).queryByText('探头')).toBeNull()
})

it('rolls up duplicate entries across levels with summed numeric columns and in-place occurrence expansion', () => {
  interface PartItem {
    partCode?: string
    unitPrice?: number
    quantity?: number
    cost?: number
  }
  const partCols: HierarchyTreeColumn<PartItem>[] = [
    { key: 'unitPrice', label: '单价', value: item => item.unitPrice, format: n => n.toFixed(2) },
    { key: 'quantity', label: '数量', value: item => item.quantity, aggregate: 'sum' },
    { key: 'cost', label: '金额', value: item => item.cost, aggregate: 'sum', format: n => n.toFixed(2) },
  ]
  const bomNodes: HierarchyTreeNode<PartItem>[] = [
    {
      id: 'root',
      outline: '0',
      title: '整机',
      data: {},
      children: [
        {
          id: 'mod-a',
          outline: '1',
          title: '电源模块',
          data: {},
          children: [
            { id: 'c1', outline: '1.1', title: '电阻 10K', data: { partCode: 'R-10K', unitPrice: 0.5, quantity: 4, cost: 2 } },
            { id: 'u1', outline: '1.2', title: '稳压芯片', data: { partCode: 'IC-01', unitPrice: 12, quantity: 1, cost: 12 } },
          ],
        },
        {
          id: 'mod-b',
          outline: '2',
          title: '控制模块',
          data: {},
          children: [
            { id: 'c2', outline: '2.1', title: '电阻 10K', data: { partCode: 'R-10K', unitPrice: 0.5, quantity: 6, cost: 3 } },
          ],
        },
      ],
    },
  ]

  render(
    <HierarchyTreeTable
      nodes={bomNodes}
      columns={partCols}
      viewModes={['tree', 'single', 'rollup']}
      defaultViewMode="rollup"
      rollupBy={node => node.data.partCode}
      rollupSumKeys={['quantity', 'cost']}
    />,
  )

  const grid = screen.getByRole('grid')
  // Two rolled-up entries: R-10K (merged from 2 places) and IC-01 (single occurrence).
  expect(Array.from(grid.querySelectorAll('tbody tr'))).toHaveLength(2)

  const resistorRow = row('电阻 10K')
  const resistorValues = Array.from(resistorRow.cells).slice(1).map(c => c.textContent)
  // unitPrice is NOT in rollupSumKeys (keeps 0.50); quantity (4+6=10) and cost (2+3=5.00) ARE summed.
  expect(resistorValues).toEqual(['0.50', '10', '5.00'])

  // Single occurrence item does not show merge button.
  expect(within(row('稳压芯片')).queryByRole('button', { name: /跨 .* 处合并/ })).toBeNull()

  // Click '跨 2 处合并' to expand occurrence paths and per-location quantities in-place.
  const mergeBtn = within(resistorRow).getByRole('button', { name: '跨 2 处合并' })
  expect(mergeBtn.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(mergeBtn)
  expect(mergeBtn.getAttribute('aria-expanded')).toBe('true')

  const detailRows = Array.from(grid.querySelectorAll<HTMLTableRowElement>('tbody tr[data-rollup-detail="true"]'))
  expect(detailRows).toHaveLength(2)
  expect(detailRows[0]?.textContent).toContain('整机 / 电源模块')
  expect(detailRows[0]?.cells[2]?.textContent).toBe('4')
  expect(detailRows[0]?.cells[3]?.textContent).toBe('2.00')
  expect(detailRows[1]?.textContent).toContain('整机 / 控制模块')
  expect(detailRows[1]?.cells[2]?.textContent).toBe('6')
  expect(detailRows[1]?.cells[3]?.textContent).toBe('3.00')

  // Clicking again collapses the detail sub-rows.
  fireEvent.click(mergeBtn)
  expect(grid.querySelectorAll('tbody tr[data-rollup-detail="true"]')).toHaveLength(0)
})

it('switches visible columns and column order with columnPresets', () => {
  const onPresetChange = vi.fn()
  render(
    <HierarchyTreeTable
      nodes={nodes}
      columns={columns}
      columnPresets={[
        { id: 'all', label: '完整视图', columnKeys: ['quantity', 'cost', 'action'] },
        { id: 'finance', label: '成本优先', columnKeys: ['cost', 'quantity'] },
      ]}
      onPresetChange={onPresetChange}
    />,
  )

  const headers = () => screen.getAllByRole('columnheader').map(th => th.textContent)
  expect(headers()).toEqual(['名称', '数量', '金额', '操作'])

  const presetGroup = screen.getByRole('group', { name: '列视图预设' })
  fireEvent.click(within(presetGroup).getByRole('button', { name: '成本优先' }))
  expect(onPresetChange).toHaveBeenCalledWith('finance')
  expect(headers()).toEqual(['名称', '金额', '数量'])
  expect(Array.from(row('主线').cells).slice(1).map(c => c.textContent)).toEqual(['24.50', '6'])
})

it('filters tree with quickFilters while preserving full ancestor chain and dimming context ancestors', () => {
  const onQuickFilterChange = vi.fn()
  render(
    <HierarchyTreeTable
      nodes={nodes}
      columns={columns}
      defaultExpandedLevel={1}
      quickFilters={[
        { id: 'added', label: '仅新增', tone: 'success', match: node => node.diffStatus === 'added' },
        { id: 'zero', label: '零数量', tone: 'warning', match: node => node.data.quantity === 0 },
      ]}
      onQuickFilterChange={onQuickFilterChange}
    />,
  )

  // Initially collapsed to level 1; quick filter counts are auto-computed across the tree.
  const qfGroup = screen.getByRole('group', { name: '快速筛选' })
  const addedChip = within(qfGroup).getByRole('button', { name: /仅新增/ })
  expect(addedChip.textContent).toContain('1')
  expect(addedChip.getAttribute('data-tone')).toBe('success')

  // Activating '仅新增' auto-expands ancestors ('主线' -> '采集' -> '系列') to reveal '探头'
  // and marks non-matching context ancestors with data-context-ancestor="true".
  fireEvent.click(addedChip)
  expect(onQuickFilterChange).toHaveBeenCalledWith('added')
  expect(addedChip.getAttribute('aria-pressed')).toBe('true')
  expect(row('探头').dataset.contextAncestor).toBeUndefined()
  expect(row('主线').dataset.contextAncestor).toBe('true')
  expect(row('采集').dataset.contextAncestor).toBe('true')
  expect(row('系列').dataset.contextAncestor).toBe('true')
  // Unrelated branches ('底板', '电缆', '备用') are excluded.
  expect(screen.queryByText('底板')).toBeNull()
  expect(screen.queryByText('电缆')).toBeNull()
  expect(screen.queryByText('备用')).toBeNull()

  // Clicking the active chip again clears the filter and restores the original level-1 disclosure.
  fireEvent.click(addedChip)
  expect(onQuickFilterChange).toHaveBeenLastCalledWith(null)
  expect(screen.queryByText('探头')).toBeNull()
  expect(row('主线').dataset.contextAncestor).toBeUndefined()
})
