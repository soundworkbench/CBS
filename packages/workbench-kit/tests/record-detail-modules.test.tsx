// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DetailDrawer } from '../src/interaction-patterns'
import { RecordDetailLayout, RecordDetailModule, RecordDetailModules, RecordQuickActions } from '../src/records'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const items = [
  { id: 'info', title: '基本信息', content: <input aria-label="备注" /> },
  { id: 'tasks', title: '任务', content: '待处理', defaultCollapsed: true },
  { id: 'links', title: '关联记录', content: '关联内容' },
]
const base = {
  title: '示例记录',
  code: 'REC-1',
  onBack: vi.fn(),
  properties: items,
  tabs: [{ id: 'overview', label: '概览', content: <RecordDetailModule title="进度">完成</RecordDetailModule> }],
  related: <RecordDetailModule title="关联项目">项目 A</RecordDetailModule>,
}
const order = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>('[data-module-id]'), node => node.dataset.moduleId)

it('preserves a draft across disclosure and keeps header actions independent', async () => {
  const user = userEvent.setup()
  const onCollapseChange = vi.fn()
  const edit = vi.fn()
  render(
    <RecordDetailModule title="进度" onCollapseChange={onCollapseChange} actions={<button onClick={edit}>编辑</button>}>
      <input aria-label="编辑进度" />
    </RecordDetailModule>,
  )
  const toggle = screen.getByRole('button', { name: '进度', expanded: true })
  const body = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(toggle.querySelector('svg')?.getAttribute('stroke-width')).toBe('1.7')
  expect(toggle.querySelector('svg')?.getAttribute('width')).toBe('14')
  await user.type(within(body).getByRole('textbox'), '草稿')
  await user.click(screen.getByRole('button', { name: '编辑' }))
  expect(edit).toHaveBeenCalledOnce()
  expect(onCollapseChange).not.toHaveBeenCalled()
  await user.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(body.hidden).toBe(true)
  await user.keyboard('{Enter}')
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(body.hidden).toBe(false)
  expect(screen.getByDisplayValue('草稿')).toBeTruthy()
  expect(onCollapseChange.mock.calls).toEqual([[true], [false]])
})

it('moves layout properties both ways and restores the original order and disclosure defaults', async () => {
  const user = userEvent.setup()
  const onOrderChange = vi.fn()
  const onCollapseChange = vi.fn()
  const { container } = render(<RecordDetailLayout {...base} onOrderChange={onOrderChange} onCollapseChange={onCollapseChange} />)
  const first = screen.getByRole<HTMLButtonElement>('button', { name: '上移基本信息' })
  expect(first.disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: '任务', expanded: false }))
  await user.click(screen.getByRole('button', { name: '下移基本信息' }))
  expect(order(container)).toEqual(['tasks', 'info', 'links'])
  await user.click(screen.getByRole('button', { name: '上移关联记录' }))
  expect(order(container)).toEqual(['tasks', 'links', 'info'])
  expect(screen.getByRole('button', { name: '任务', expanded: true })).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '恢复默认布局' }))
  expect(order(container)).toEqual(['info', 'tasks', 'links'])
  expect(screen.getByRole('button', { name: '任务', expanded: false })).toBeTruthy()
  expect(onCollapseChange.mock.calls).toEqual([['tasks', false], ['tasks', true]])
  expect(onOrderChange.mock.calls).toEqual([
    [['tasks', 'info', 'links']], [['tasks', 'links', 'info']], [['info', 'tasks', 'links']],
  ])
})

it('consumes grip arrow keys inside DetailDrawer without switching records', async () => {
  const user = userEvent.setup()
  const onNext = vi.fn()
  const onOrderChange = vi.fn()
  render(
    <DetailDrawer open title="记录" onOpenChange={vi.fn()} onNext={onNext}>
      <RecordDetailModules items={items} onOrderChange={onOrderChange} />
    </DetailDrawer>,
  )
  const grip = screen.getByRole('button', { name: /移动基本信息/ })
  grip.focus()
  await user.keyboard('{ArrowUp}{ArrowDown}{ArrowUp}')
  expect(onOrderChange.mock.calls).toEqual([[['tasks', 'info', 'links']], [['info', 'tasks', 'links']]])
  expect(document.activeElement).toBe(grip)
  expect(onNext).not.toHaveBeenCalled()
})

it('moves a dragged module to the target index only in its own list and clears cancelled drags', () => {
  const local = vi.fn()
  const other = vi.fn()
  const { container } = render(<>
    <RecordDetailModules items={items} onOrderChange={local} />
    <RecordDetailModules items={items} onOrderChange={other} />
  </>)
  const [source, foreign] = container.querySelectorAll<HTMLElement>('[data-slot="record-detail-modules"]')
  const handle = within(source!).getByRole('button', { name: /移动基本信息/ })
  expect(handle.draggable).toBe(true)
  expect(handle.querySelectorAll('circle[r="1.35"]')).toHaveLength(6)
  const target = within(source!).getByText('关联记录')
  const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' }
  fireEvent.dragStart(handle, { dataTransfer })
  fireEvent.drop(within(foreign!).getByText('任务'), { dataTransfer })
  fireEvent.dragEnd(handle)
  fireEvent.drop(target, { dataTransfer })
  expect(other).not.toHaveBeenCalled()
  expect(local).not.toHaveBeenCalled()
  fireEvent.dragStart(handle, { dataTransfer })
  expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false)
  expect(dataTransfer.dropEffect).toBe('move')
  fireEvent.drop(target, { dataTransfer })
  expect(local.mock.calls).toEqual([[['tasks', 'links', 'info']]])
  expect(order(source!)).toEqual(['tasks', 'links', 'info'])
  expect(order(foreign!)).toEqual(['info', 'tasks', 'links'])
})

it('temporarily hides both rails without losing edits, tab content or controlled right-rail state', async () => {
  const user = userEvent.setup()
  const onRightCollapsedChange = vi.fn()
  const { rerender } = render(<RecordDetailLayout {...base} rightCollapsed onRightCollapsedChange={onRightCollapsedChange} />)
  const toggle = screen.getByRole('button', { name: '宽屏视图', pressed: false })
  await user.type(screen.getByRole('textbox', { name: '备注' }), '保留')
  await user.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(toggle.closest('.sw-rc-columns')?.getAttribute('data-wide')).toBe('true')
  expect(screen.queryByRole('region', { name: '对象摘要' })).toBeNull()
  expect(screen.queryByRole('complementary')).toBeNull()
  expect(screen.getByRole('tabpanel').textContent).toContain('完成')
  await user.click(toggle)
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '备注' }).value).toBe('保留')
  expect(screen.getByRole('button', { name: '展开关联对象', expanded: false })).toBeTruthy()
  expect(onRightCollapsedChange).not.toHaveBeenCalled()
  rerender(<RecordDetailLayout {...base} showWideViewToggle={false} rightCollapsible={false} />)
  expect(screen.queryByRole('button', { name: '宽屏视图' })).toBeNull()
  expect(screen.getByRole('button', { name: '关联项目', expanded: true })).toBeTruthy()
})

it('supports custom identity slots, a keyboard menu and labelled SVG quick actions', async () => {
  const user = userEvent.setup()
  const edit = vi.fn()
  render(<RecordDetailLayout {...base} leftHeader={<a href="#list">回到列表</a>} identity={<span>自定义信息</span>}
    identityActions={[{ id: 'edit', label: '编辑记录', onSelect: edit }]}
    actions={<RecordQuickActions items={[{ id: 'add', label: '新建', icon: '新' }]} />} />)
  const summary = within(screen.getByRole('region', { name: '对象摘要' }))
  expect(summary.getByRole('link', { name: '回到列表' })).toBeTruthy()
  expect(summary.getByText('自定义信息')).toBeTruthy()
  expect(summary.getByRole('button', { name: '新建' }).querySelector('svg')).toBeTruthy()
  summary.getByRole('button', { name: '操作' }).focus()
  await user.keyboard('{Enter}')
  const item = await screen.findByRole('menuitem', { name: '编辑记录' })
  await user.click(item)
  expect(edit).toHaveBeenCalledOnce()
})

it('keeps the module gutter, single surface and neutral amount styling in records.css', () => {
  const css = readFileSync(join(__dirname, '../src/records.css'), 'utf8')
  expect(css).toContain('var(--wb-surface-canvas, #f5f7fa)')
  expect(css).toMatch(/\.sw-rc-identity, \.sw-rc-module,[^{]+\{[^}]*border: 1px solid #e4e7ef;[^}]*border-radius: 10px;/)
  expect(css).toMatch(/\.sw-rc-module-grip\s*\{[^}]*left: -17px;[^}]*padding: 0;[^}]*margin: 0;[^}]*opacity: 0.62;/)
  expect(css).toContain('.sw-rc-module-toggle[aria-expanded="false"] svg { transform: rotate(-90deg); }')
  expect(css).toMatch(/\.sw-rc-columns\[data-preset\]\[data-wide="true"\]\s*\{ grid-template-columns: minmax\(0, 1fr\);/)
  expect(css).not.toMatch(/\.sw-rc-(?:mini-metric|identity-fields|quote)[^{]*dd\s*\{[^}]*color:\s*var\(--(?:primary|sw-accent)/)
})
