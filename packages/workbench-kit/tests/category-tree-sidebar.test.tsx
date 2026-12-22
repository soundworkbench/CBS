// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  CategoryTreeSidebar, CollectionView, type CategoryTreeNode, type CategoryTreeShortcut, type CategoryTreeSidebarProps,
  type CollectionViewProps,
} from '../src'

const viewport = window.innerWidth
function resize(width: number) {
  window.innerWidth = width
  fireEvent(window, new Event('resize'))
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  window.innerWidth = viewport
  vi.unstubAllGlobals()
})

const nodes: CategoryTreeNode[] = [
  { id: 'docs', label: '体系文件', count: 1240, hitCount: 3, children: [
    { id: 'manual', label: '手册', count: 40, hitCount: 0, children: [
      { id: 'quality', label: '质量手册', count: 25, hitCount: 0 },
      { id: 'safety', label: '安全手册', count: 15, hitCount: 0 },
    ] },
    { id: 'record', label: '记录表单', count: 1200, hitCount: 3, badge: '新' },
  ] },
  { id: 'archive', label: 'Archive', count: 7, hitCount: 0, disabled: true, children: [
    { id: 'old', label: '旧版手册', count: 7, hitCount: 0 },
  ] },
  { id: 'inbox', label: 'Inbox' },
]
const shortcuts: CategoryTreeShortcut[] = [
  { id: 'all', label: '全部文件', count: 1247, hitCount: 3 },
  { id: 'due', label: '待复审', count: 4, hitCount: 0, tone: 'warn' },
]

function setup(props: Partial<CategoryTreeSidebarProps> = {}) {
  const onSelect = vi.fn()
  function Host(extra: Partial<CategoryTreeSidebarProps>) {
    const [selectedId, setSelectedId] = React.useState<string | null>(props.selectedId ?? null)
    return <CategoryTreeSidebar title="文件目录" shortcuts={shortcuts} nodes={nodes} {...props} selectedId={selectedId}
      onSelect={(id, node) => { onSelect(id, node); setSelectedId(id) }} {...extra} />
  }
  const result = render(<Host />)
  return { ...result, onSelect, user: userEvent.setup(),
    update: (next: Partial<CategoryTreeSidebarProps>) => result.rerender(<Host {...next} />) }
}

const items = () => screen.queryAllByRole('treeitem')
const ids = () => items().map(item => item.dataset.id)
const item = (id: string) => items().find(entry => entry.dataset.id === id)!
const label = (id: string) => item(id).querySelector('.sw-ct-label')!
const chevron = (id: string) => item(id).querySelector('.sw-ct-chevron')!
const count = (id: string) => item(id).querySelector('.sw-ct-count')?.textContent
const field = () => screen.getByRole<HTMLInputElement>('searchbox', { name: '查找文件目录' })
const focused = () => (document.activeElement as HTMLElement).dataset.id

it('describes shortcuts and categories as one tree with a single tab stop', async () => {
  const { user } = setup({ selectedId: 'manual' })
  expect(screen.getByRole('tree', { name: '文件目录' })).toBeTruthy()
  expect(ids()).toEqual(['all', 'due', 'docs', 'manual', 'record', 'archive', 'old', 'inbox'])
  expect(items().filter(entry => entry.tabIndex === 0).map(entry => entry.dataset.id)).toEqual(['manual'])
  const attributes = (id: string) => ['level', 'posinset', 'setsize', 'expanded', 'selected', 'disabled']
    .map(name => item(id).getAttribute('aria-' + name))
  expect(attributes('all')).toEqual(['1', '1', '5', null, 'false', null])
  expect(attributes('docs')).toEqual(['1', '3', '5', 'true', 'false', null])
  expect(attributes('manual')).toEqual(['2', '1', '2', 'false', 'true', null])
  expect(attributes('archive')).toEqual(['1', '4', '5', 'true', null, 'true'])
  await user.tab()
  expect(document.activeElement).toBe(field())
  await user.tab()
  expect(focused()).toBe('manual')
})

it('covers the keys of the tree pattern', async () => {
  const { user, onSelect } = setup()
  act(() => item('all').focus())
  const press = async (keys: string) => { await user.keyboard(keys); return focused() }
  expect(await press('{ArrowUp}')).toBe('all')
  expect(await press('{ArrowDown}{ArrowDown}{ArrowDown}')).toBe('manual')
  expect(await press('{ArrowRight}')).toBe('manual')
  expect(item('manual').getAttribute('aria-expanded')).toBe('true')
  expect(await press('{ArrowRight}')).toBe('quality')
  expect(await press('{ArrowRight}')).toBe('quality')
  expect(await press('{Enter}')).toBe('quality')
  expect(onSelect).toHaveBeenLastCalledWith('quality', expect.objectContaining({ label: '质量手册' }))
  expect(await press('{ArrowDown} ')).toBe('safety')
  expect(onSelect).toHaveBeenLastCalledWith('safety', expect.objectContaining({ id: 'safety' }))
  expect(await press('{ArrowLeft}')).toBe('manual')
  expect(await press('{ArrowLeft}')).toBe('manual')
  expect(ids()).not.toContain('safety')
  expect(await press('{End}')).toBe('inbox')
  expect(await press('{ArrowDown}')).toBe('inbox')
  expect(await press('a')).toBe('archive')
  onSelect.mockClear()
  await press('{Enter} ')
  expect(onSelect).not.toHaveBeenCalled()
  expect(await press('{Home}')).toBe('all')
  // Shortcuts of the browser stay with the browser.
  expect(await press('{Control>}{End}{/Control}')).toBe('all')
})

it('opens a branch on its own from the arrow, and along with a choice from the label', async () => {
  const { user, onSelect } = setup()
  await user.click(chevron('docs'))
  expect(onSelect).not.toHaveBeenCalled()
  expect(ids()).toEqual(['all', 'due', 'docs', 'archive', 'old', 'inbox'])
  await user.click(label('docs'))
  expect(onSelect).toHaveBeenLastCalledWith('docs', expect.anything())
  await user.click(label('manual'))
  expect(ids()).toContain('safety')
  await user.click(label('manual'))
  expect(onSelect).toHaveBeenLastCalledWith('manual', expect.anything())
  expect(ids()).toContain('safety')
  onSelect.mockClear()
  // A branch that cannot be chosen is a folder.
  await user.click(label('archive'))
  expect(item('archive').getAttribute('aria-expanded')).toBe('false')
  await user.click(label('archive'))
  expect(ids()).toContain('old')
  expect(onSelect).not.toHaveBeenCalled()
})

it('takes a choice back on a second press where no shortcut stands for all records', async () => {
  const { user, onSelect } = setup({ shortcuts: undefined })
  await user.click(label('inbox'))
  await user.click(label('inbox'))
  expect(onSelect.mock.calls.map(([id]) => id)).toEqual(['inbox', null])
  expect(items().every(entry => entry.getAttribute('aria-selected') !== 'true')).toBe(true)
})

it('opens the way to a category selected elsewhere, once', async () => {
  const { user, update } = setup({ defaultExpandedLevel: 1 })
  expect(ids()).toEqual(['all', 'due', 'docs', 'archive', 'inbox'])
  update({ selectedId: 'safety' })
  expect(ids()).toEqual(['all', 'due', 'docs', 'manual', 'quality', 'safety', 'record', 'archive', 'inbox'])
  await user.click(chevron('docs'))
  expect(ids()).not.toContain('safety')
  expect(item('docs').hasAttribute('data-within')).toBe(true)
  update({ selectedId: 'safety', nodes: [...nodes] })
  expect(ids()).not.toContain('safety')
  // The selection may be known before the categories are.
  update({ selectedId: 'quality', nodes: [] })
  update({ selectedId: 'quality' })
  expect(ids()).toContain('quality')
})

it('narrows the tree down at once and restores the folding afterwards', async () => {
  const { user, onSelect } = setup()
  await user.click(chevron('archive'))
  const before = ids()
  await user.type(field(), '手册')
  expect(ids()).toEqual(['docs', 'manual', 'quality', 'safety', 'archive', 'old'])
  expect(label('quality').querySelector('mark')?.textContent).toBe('手册')
  expect(label('quality').textContent).toBe('质量手册')
  expect(label('docs').querySelector('mark')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('找到 4 个分类')
  // Folding during a search ends with it.
  await user.click(chevron('manual'))
  expect(ids()).toEqual(['docs', 'manual', 'archive', 'old'])
  await user.click(screen.getByRole('button', { name: '清空查找文件目录' }))
  expect(document.activeElement).toBe(field())
  expect(field().value).toBe('')
  expect(ids()).toEqual(before)

  // Words also match the categories above.
  await user.type(field(), '体系 安全')
  expect(ids()).toEqual(['docs', 'manual', 'safety'])
  await user.keyboard('{Enter}')
  expect(onSelect).toHaveBeenLastCalledWith('safety', expect.anything())
  await user.keyboard('{Escape}')
  expect(field().value).toBe('')
  expect(ids()).toEqual(['all', 'due', 'docs', 'manual', 'quality', 'safety', 'record', 'archive', 'inbox'])

  await user.type(field(), '(')
  expect(screen.getByText('没有匹配的分类')).toBeTruthy()
  await user.clear(field())
  await user.type(field(), '待')
  expect(ids()).toEqual(['due'])
  await user.keyboard('{ArrowDown}')
  expect(focused()).toBe('due')
})

it('leaves the keys to an input method while it composes', () => {
  const { onSelect } = setup()
  fireEvent.change(field(), { target: { value: '手册' } })
  fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
  fireEvent.keyDown(field(), { key: 'Escape', isComposing: true })
  expect(onSelect).not.toHaveBeenCalled()
  expect(field().value).toBe('手册')
})

it('swaps counts for hits in the same space and can leave out empty categories', () => {
  const { container, update } = setup({ selectedId: 'manual' })
  const digits = () => container.querySelector<HTMLElement>('.sw-ct')!.style.getPropertyValue('--sw-ct-digits')
  expect(count('docs')).toBe('1,240')
  expect(count('inbox')).toBeUndefined()
  expect(digits()).toBe('5')
  update({ selectedId: 'manual', showHitCounts: true })
  expect(digits()).toBe('5')
  expect(count('docs')).toBe('3')
  expect(item('docs').querySelector('.sw-ct-count')?.getAttribute('title')).toBe('3 项匹配，共 1,240 项')
  expect(item('docs').dataset.hits).toBe('some')
  expect(item('due').dataset.hits).toBe('none')
  expect(item('inbox').dataset.hits).toBeUndefined()
  expect(ids()).toHaveLength(8)
  update({ selectedId: 'manual', showHitCounts: true, hideEmpty: true })
  expect(ids()).toEqual(['all', 'due', 'docs', 'manual', 'record', 'inbox'])
  update({ selectedId: 'manual', hideEmpty: true })
  expect(ids()).toHaveLength(8)
  // Hits still on their way show the regular count.
  update({ showHitCounts: true, shortcuts: [], nodes: [{ id: 'a', label: 'A', count: 12 }] })
  expect(count('a')).toBe('12')
})

it('never changes the weight of a selected category', () => {
  const css = readFileSync(join(__dirname, '../src/collection-view.css'), 'utf8')
  const rules = Array.from(css.matchAll(/([^{}]*\.sw-ct-row[^{}]*)\{([^{}]*)\}/g))
  expect(rules.length).toBeGreaterThan(5)
  expect(rules.filter(([, , body]) => /font|letter-spacing/.test(body!)).map(([, selector]) => selector!.trim())).toEqual([])
})

it('shows loading, errors and an empty tree, but keeps categories through a refresh', async () => {
  const onRetry = vi.fn()
  const { user, update } = setup({ shortcuts: undefined, nodes: [], loading: true })
  expect(screen.getByRole('status', { name: '正在加载文件目录' })).toBeTruthy()
  update({ loading: false, error: '目录读取失败', onRetry })
  expect(screen.getByRole('alert').textContent).toContain('目录读取失败')
  await user.click(screen.getByRole('button', { name: '重试' }))
  expect(onRetry).toHaveBeenCalledOnce()
  update({ loading: false })
  expect(screen.getByText('暂无分类')).toBeTruthy()
  update({ nodes, loading: true, error: '目录读取失败' })
  expect(ids()).toContain('docs')
  expect(screen.getByRole('tree').getAttribute('aria-busy')).toBe('true')
  expect(screen.queryByRole('alert')).toBeNull()
})

it('folds into a rail on its own', async () => {
  const onCollapsedChange = vi.fn()
  const { user, update } = setup({ collapsible: true, onCollapsedChange })
  await user.click(screen.getByRole('button', { name: '收起文件目录' }))
  expect(onCollapsedChange).toHaveBeenLastCalledWith(true)
  expect(screen.queryByRole('tree')).toBeNull()
  expect(screen.getByRole('button', { name: '展开文件目录' }).getAttribute('aria-expanded')).toBe('false')
  update({ collapsed: false })
  expect(screen.getByRole('tree')).toBeTruthy()
  update({ collapsible: false })
  expect(screen.queryByRole('button', { name: /文件目录$/ })).toBeNull()
})

/* -------------------------------------------------------------------------- */
/*  Inside a CollectionView                                                   */
/* -------------------------------------------------------------------------- */

interface File { id: string; name: string; category: string }
const files: File[] = [
  { id: 'F1', name: '采购 控制程序 2026', category: 'record' }, { id: 'F2', name: '质量方针', category: 'quality' },
]

function setupView(props: Partial<CollectionViewProps<File>> = {}, initial: string | null = 'record') {
  function Host(extra: Partial<CollectionViewProps<File>>) {
    const [selectedId, setSelectedId] = React.useState(initial)
    return <CollectionView<File> label="文件" items={files} getItemId={file => file.id}
      columns={[{ key: 'name', label: '名称' }]}
      sidebar={<CategoryTreeSidebar title="文件目录" nodes={nodes} selectedId={selectedId} onSelect={setSelectedId} />}
      sidebarActiveLabel={selectedId === 'record' ? '记录表单' : selectedId ?? undefined} {...props} {...extra} />
  }
  const result = render(<Host />)
  return { ...result, user: userEvent.setup(), view: result.container.querySelector<HTMLElement>('.sw-cv')!,
    update: (next: Partial<CollectionViewProps<File>>) => result.rerender(<Host {...next} />) }
}
const entry = () => screen.queryByRole('button', { name: /^文件目录/ })

it('shares one frame with a sidebar and leaves a view without one as it was', () => {
  const { view, update } = setupView()
  expect(view.dataset.sidebar).toBe('open')
  expect(view.querySelectorAll('.sw-ct-head')).toHaveLength(1)
  expect(entry()).toBeNull()
  expect(view.querySelector('.sw-cv-context')).toBeNull()
  update({ contextBar: <p>参数</p> })
  expect(view.querySelector('.sw-cv-context')?.textContent).toBe('参数')
  update({ sidebar: undefined, contextBar: false })
  expect(view.hasAttribute('data-sidebar')).toBe(false)
  expect(view.style).toHaveLength(0)
  expect(view.querySelector('.sw-cv-context')).toBeNull()
})

it('folds the column, names the category in the toolbar and hands the focus over', async () => {
  const onSidebarCollapsedChange = vi.fn()
  const { user, view, update } = setupView({ onSidebarCollapsedChange })
  await user.click(chevron('manual'))
  await user.click(screen.getByRole('button', { name: '收起文件目录' }))
  expect(onSidebarCollapsedChange).toHaveBeenLastCalledWith(true)
  expect(view.dataset.sidebar).toBe('collapsed')
  expect(screen.queryByRole('tree')).toBeNull()
  expect(entry()?.textContent).toBe('文件目录 · 记录表单')
  expect(screen.getByRole('search', { name: '查询文件' }).querySelector('button')).toBe(entry())
  expect(document.activeElement).toBe(entry())
  await user.click(entry()!)
  expect(onSidebarCollapsedChange).toHaveBeenLastCalledWith(false)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '收起文件目录' }))
  expect(ids()).toContain('safety')

  update({ sidebarCollapsed: true, sidebarTitle: '知识库' })
  expect(screen.getByRole('button', { name: '知识库 · 记录表单' })).toBeTruthy()
  // Without built-in buttons, folding is up to the host.
  update({ sidebarCollapsed: true, sidebarCollapsible: false })
  expect(entry()).toBeNull()
  update({ sidebarCollapsed: false, sidebarCollapsible: false })
  expect(screen.queryByRole('button', { name: '收起文件目录' })).toBeNull()
  expect(screen.getByRole('tree')).toBeTruthy()
})

it('opens a drawer on a narrow screen, which closes on a choice and returns the focus', async () => {
  window.innerWidth = 900
  const onSidebarCollapsedChange = vi.fn()
  const { user, view } = setupView({ onSidebarCollapsedChange })
  expect(view.dataset.sidebar).toBe('drawer')
  expect(screen.queryByRole('tree')).toBeNull()
  const button = entry()!
  await user.click(button)
  const sheet = screen.getByRole('dialog', { name: '文件目录' })
  expect(focused()).toBe('record')
  // Opening a branch is not a choice yet.
  await user.click(chevron('manual'))
  expect(sheet.isConnected).toBe(true)
  await user.click(label('safety'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(button)
  expect(button.textContent).toBe('文件目录 · safety')

  await user.click(button)
  expect(ids()).toContain('quality')
  // Choosing the same category again closes the drawer too.
  await user.keyboard('{ArrowUp}{Enter}')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await user.click(button)
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭文件目录' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  await user.click(button)
  resize(1200)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(view.dataset.sidebar).toBe('open')
  expect(ids()).toContain('quality')
  resize(960)
  expect(view.dataset.sidebar).toBe('drawer')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onSidebarCollapsedChange).not.toHaveBeenCalled()
})

it('finds records by several words in any order', async () => {
  const { user } = setupView()
  await user.type(screen.getByRole('searchbox', { name: '搜索文件' }), '2026  采购')
  expect(screen.getByRole('cell', { name: '采购 控制程序 2026' })).toBeTruthy()
  expect(screen.queryByRole('cell', { name: '质量方针' })).toBeNull()
})
