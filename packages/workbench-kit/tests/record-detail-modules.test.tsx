// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { CollapsibleModuleCard, RecordDetailLayout, type RecordDetailModule } from '../src/records'

afterEach(cleanup)

const base = { title: '模块样例', code: 'R-01', onBack: () => {}, tabs: [] }
const modules: RecordDetailModule[] = [
  { id: 'a', title: '属性', content: <input aria-label="备注" /> },
  { id: 'b', title: '预算', content: '预算明细', defaultCollapsed: true },
  { id: 'c', title: '团队', content: '成员列表' },
]

function order(column: string) {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-column="${column}"] [data-module-id]`),
    card => card.dataset.moduleId)
}

it('renders a leftmost six-dot grip and a separate disclosure with an open chevron', async () => {
  const user = userEvent.setup()
  render(<RecordDetailLayout {...base} leftModules={modules} />)
  const grip = screen.getByRole('button', { name: '移动属性' })
  expect(grip.parentElement?.firstElementChild).toBe(grip)
  expect(grip.draggable).toBe(true)
  const dots = grip.querySelector('svg')!
  expect([dots.getAttribute('width'), dots.getAttribute('height')]).toEqual(['12', '16'])
  expect(dots.querySelectorAll('circle')).toHaveLength(6)
  const toggle = screen.getByRole('button', { name: '属性', expanded: true })
  const arrow = toggle.querySelector('svg')!
  expect(['width', 'height', 'stroke-width', 'fill'].map(key => arrow.getAttribute(key)))
    .toEqual(['14', '14', '1.7', 'none'])
  expect(arrow.querySelector('path')!.getAttribute('d')).not.toMatch(/z/i)
  const body = document.getElementById(toggle.getAttribute('aria-controls')!)!
  await user.type(within(body).getByRole('textbox'), '草稿')
  await user.click(toggle)
  expect(body.hidden).toBe(true)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  await user.click(toggle)
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('草稿')
  expect(screen.getByRole('button', { name: '预算', expanded: false })).toBeTruthy()
})

it('keeps standalone card actions separate and honors a controlled collapse', async () => {
  const user = userEvent.setup()
  const onCollapsedChange = vi.fn()
  const card = { ...modules[0]!, actions: <button>保存</button>, onCollapsedChange }
  const { rerender } = render(<CollapsibleModuleCard {...card} collapsed />)
  await user.click(screen.getByRole('button', { name: '保存' }))
  expect(onCollapsedChange).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '属性', expanded: false }))
  expect(onCollapsedChange).toHaveBeenCalledWith(false)
  expect(screen.queryByRole('textbox')).toBeNull()
  rerender(<CollapsibleModuleCard {...card} collapsed={false} />)
  expect(screen.getByRole('textbox')).toBeTruthy()
})

it('moves in both directions by keyboard, keeps focus and ignores boundaries', async () => {
  const user = userEvent.setup()
  const changed = vi.fn()
  render(<RecordDetailLayout {...base} centerModules={modules} onModuleOrderChange={changed} />)
  const grip = screen.getByRole('button', { name: '移动预算' })
  grip.focus()
  await user.keyboard('{ArrowUp}{ArrowUp}')
  expect(document.activeElement).toBe(grip)
  expect(order('center')).toEqual(['b', 'a', 'c'])
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}')
  expect(document.activeElement).toBe(grip)
  expect(order('center')).toEqual(['a', 'c', 'b'])
  expect(changed).toHaveBeenCalledTimes(3)
  expect(changed).toHaveBeenLastCalledWith('center', ['a', 'c', 'b'])
  expect(screen.getByRole('button', { name: '预算', expanded: false })).toBeTruthy()
  expect(modules.map(item => item.id)).toEqual(['a', 'b', 'c'])
})

it('limits native drops to the originating column, including when IDs match, and clears cancelled drags', () => {
  const changed = vi.fn()
  render(<RecordDetailLayout {...base} leftModules={modules} rightModules={modules} onModuleOrderChange={changed} />)
  const left = within(screen.getByRole('region', { name: '对象摘要' }))
  const right = within(screen.getByRole('complementary'))
  const grip = right.getByRole('button', { name: '移动属性' })
  const end = right.getByText('团队')
  const dataTransfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' }
  fireEvent.dragStart(grip, { dataTransfer })
  expect(dataTransfer.effectAllowed).toBe('move')
  fireEvent.drop(left.getByText('团队'), { dataTransfer })
  fireEvent.dragEnd(grip, { dataTransfer })
  fireEvent.drop(end, { dataTransfer })
  expect(changed).not.toHaveBeenCalled()
  fireEvent.dragStart(grip, { dataTransfer })
  expect(fireEvent.dragOver(end, { dataTransfer })).toBe(false)
  expect(dataTransfer.dropEffect).toBe('move')
  fireEvent.drop(end, { dataTransfer })
  expect(changed).toHaveBeenCalledWith('right', ['b', 'c', 'a'])
  expect(order('right')).toEqual(['b', 'c', 'a'])
  expect(order('left')).toEqual(['a', 'b', 'c'])
  fireEvent.dragStart(grip, { dataTransfer })
  fireEvent.drop(right.getByText('预算'), { dataTransfer })
  expect(order('right')).toEqual(['a', 'b', 'c'])
})

it('reconciles stale preferences and waits for the host to apply controlled order changes', () => {
  const changed = vi.fn()
  const props = { ...base, leftModules: modules, onModuleOrderChange: changed }
  const { rerender } = render(<RecordDetailLayout {...props} moduleOrder={{ left: ['gone', 'c', 'c'] }} />)
  const grip = screen.getByRole('button', { name: '移动团队' })
  fireEvent.keyDown(grip, { key: 'ArrowDown' })
  expect(changed).toHaveBeenCalledWith('left', ['a', 'c', 'b'])
  expect(order('left')).toEqual(['c', 'a', 'b'])
  rerender(<RecordDetailLayout {...props} moduleOrder={{ left: ['a', 'c', 'b'] }} />)
  expect(order('left')).toEqual(['a', 'c', 'b'])
})

it('gives the center full width without losing drafts, the rail preference, or legacy slots', async () => {
  const user = userEvent.setup()
  const rightChange = vi.fn()
  const back = vi.fn()
  render(<RecordDetailLayout {...base} onBack={back} leftModules={modules} topBar="项目"
    tabs={[{ id: 'overview', label: '概览', content: '工作区' }]}
    centerModules={[{ id: 'intro', title: '简介', content: '概览内容' }]}
    related="更多关联" defaultRightCollapsed onRightCollapsedChange={rightChange}
    properties={[{ id: 'old', title: '旧属性', content: '旧属性内容' }]} />)
  const summary = screen.getByRole('region', { name: '对象摘要' })
  expect(within(summary).getByText('旧属性内容')).toBeTruthy()
  expect(within(summary).getByText(base.title).closest('[data-slot="record-detail-identity"]')).toBeTruthy()
  await user.type(screen.getByRole('textbox'), '未保存')
  const toggle = screen.getByRole('button', { name: '宽屏视图', pressed: false })
  expect(toggle.closest('[data-slot="record-detail-topbar"]')?.textContent).toContain('项目')
  await user.click(toggle)
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  expect(summary.hidden).toBe(true)
  expect(screen.queryByRole('complementary')).toBeNull()
  const panel = screen.getByRole('tabpanel')
  expect(panel.closest('.sw-rc-columns')?.getAttribute('data-wide-view')).toBe('true')
  expect(panel.textContent).toContain('概览内容')
  expect(panel.textContent).toContain('工作区')
  await user.click(screen.getByRole('button', { name: '返回' }))
  expect(back).toHaveBeenCalledOnce()
  await user.click(toggle)
  expect(screen.getByRole<HTMLInputElement>('textbox').value).toBe('未保存')
  expect(rightChange).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: '展开关联对象' }))
  expect(screen.getByText('更多关联')).toBeTruthy()
})

it('uses theme tokens even for fallbacks and collapses the desktop grid to one track', () => {
  const css = readFileSync(join(__dirname, '../src/records.css'), 'utf8')
  const theme = readFileSync(join(__dirname, '../src/theme.css'), 'utf8')
  expect(css).not.toMatch(/#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8})\b/i)
  expect(theme).toContain('--sw-detail-card: #ffffff;')
  expect(css).toMatch(/\.sw-rc-identity-card,[^{]*\{[^}]*background: var\(--sw-detail-card\)/)
  expect(css).toMatch(/\.sw-rc-module-grip,[^{]*\{[^}]*padding: 0;/)
  expect(css).toMatch(/\.sw-rc-columns\[data-wide-view\]\s*\{\s*grid-template-columns: minmax\(0, 1fr\);/)
})
