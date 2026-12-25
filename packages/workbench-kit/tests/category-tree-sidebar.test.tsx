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
  await press('{Enter}')
  expect(item('archive').getAttribute('aria-expanded')).toBe('false')
  await press('{Enter} ')
  expect(item('archive').getAttribute('aria-expanded')).toBe('true')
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
  update({ selectedId: 'manual', showHitCounts: true })
  // The numbers are told apart when read out as well, down to zero.
  expect(['docs', 'record', 'due', 'inbox'].map(id => item(id).getAttribute('aria-label')))
    .toEqual(['体系文件，3 项匹配，共 1,240 项', '记录表单，新，3 项匹配，共 1,200 项', '待复审，0 项匹配，共 4 项', 'Inbox'])
  update({ selectedId: 'manual' })
  expect(screen.getByRole('treeitem', { name: '体系文件，共 1,240 项' })).toBe(item('docs'))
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
  // A failed refresh is noted above the previous categories.
  update({ nodes, loading: false, error: '目录读取失败', onRetry })
  expect(ids()).toContain('docs')
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain('目录读取失败')
  expect(notice.compareDocumentPosition(screen.getByRole('tree'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  await user.click(within(notice).getByRole('button', { name: '重试' }))
  expect(onRetry).toHaveBeenCalledTimes(2)
})

it('reports loading and errors of an empty tree during a search too', async () => {
  const { user, update } = setup({ shortcuts: undefined, nodes: [] })
  await user.type(field(), 'x')
  expect(screen.getByText('没有匹配的分类')).toBeTruthy()
  update({ loading: true })
  expect(screen.getByRole('status', { name: '正在加载文件目录' })).toBeTruthy()
  update({ error: '目录读取失败' })
  expect(screen.getByRole('alert').textContent).toContain('目录读取失败')
  update({ nodes })
  expect(screen.getByText('找到 1 个分类')).toBeTruthy()
  await user.type(field(), 'yz')
  expect(screen.getByText('找到 0 个分类')).toBeTruthy()
})

it('owns the groups below the branches', () => {
  render(<><CategoryTreeSidebar title="甲" nodes={nodes} selectedId={null} onSelect={() => {}} />
    <CategoryTreeSidebar title="乙" nodes={nodes} selectedId={null} onSelect={() => {}} /></>)
  const groups = screen.getAllByRole('group')
  expect(new Set(groups.map(group => group.id)).size).toBe(4)
  for (const tree of screen.getAllByRole('tree')) {
    const docs = within(tree).getByRole('treeitem', { name: /^体系文件/ })
    const group = document.getElementById(docs.getAttribute('aria-owns')!)!
    expect(tree.contains(group)).toBe(true)
    expect(within(group).getAllByRole('treeitem').map(entry => entry.dataset.id)).toEqual(['manual', 'record'])
    expect(within(group).getByRole('treeitem', { name: /^手册/ }).hasAttribute('aria-owns')).toBe(false)
  }
})

it('does the same for Enter as for a press on the label, while Space only selects', async () => {
  const { user, onSelect } = setup()
  act(() => item('manual').focus())
  await user.keyboard(' ')
  expect(onSelect).toHaveBeenLastCalledWith('manual', expect.anything())
  expect(item('manual').getAttribute('aria-expanded')).toBe('false')
  await user.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledTimes(2)
  expect(item('manual').getAttribute('aria-expanded')).toBe('true')
  await user.keyboard('{Enter}')
  expect(item('manual').getAttribute('aria-expanded')).toBe('true')
})

it('treats a category that cannot be selected as a folder, not as a disabled one', async () => {
  const { user, onSelect } = setup({ nodes: [{ id: 'folder', label: '文件夹', selectable: false, children: [{ id: 'leaf', label: '叶' }] }] })
  expect(['aria-selected', 'aria-disabled'].map(name => item('folder').getAttribute(name))).toEqual([null, null])
  await user.click(label('folder'))
  expect(ids()).not.toContain('leaf')
  await user.keyboard('{Enter}')
  expect(ids()).toContain('leaf')
  expect(onSelect).not.toHaveBeenCalled()
})

it('enters the tree at the selection, or at the branch it is folded into', async () => {
  const { user, update } = setup({ selectedId: 'record' })
  const enter = async () => {
    act(() => field().focus())
    await user.tab()
    return focused()
  }
  expect(await enter()).toBe('record')
  await user.keyboard('{Home}')
  expect(focused()).toBe('all')
  update({ selectedId: 'safety' })
  // Moving about in the tree is not interrupted.
  expect(focused()).toBe('all')
  expect(item('all').tabIndex).toBe(0)
  expect(await enter()).toBe('safety')
  await user.click(chevron('docs'))
  expect(await enter()).toBe('docs')
})

it('starts every search anew', async () => {
  const { user, update } = setup()
  const find = (value: string) => fireEvent.change(field(), { target: { value } })
  const all = ['docs', 'manual', 'quality', 'safety', 'archive', 'old']
  for (const between of ['', '   ', '质量']) {
    find('手册')
    expect(ids()).toEqual(all)
    await user.click(chevron('docs'))
    expect(ids()).toEqual(['docs', 'archive', 'old'])
    // The same words, so still the same search.
    find(' 手册 ')
    expect(ids()).toEqual(['docs', 'archive', 'old'])
    find(between)
  }
  find('手册')
  expect(ids()).toEqual(all)
  // A field that is gone does not go on narrowing the tree down.
  update({ searchable: false })
  expect(ids()).toContain('inbox')
})

it('finds categories by words that do not show', async () => {
  const { user, onSelect } = setup({ nodes: [{ id: 'a', label: '电阻', keywords: ['RES-01'], children: [{ id: 'b', label: '贴片' }] }] })
  await user.type(field(), 'res-01')
  expect(ids()).toEqual(['a'])
  expect(item('a').textContent).toBe('电阻')
  expect(item('a').querySelector('mark')).toBeNull()
  await user.keyboard('{Enter}')
  expect(onSelect).toHaveBeenLastCalledWith('a', expect.anything())
})

it('takes the open branches from the host', async () => {
  const onExpandedIdsChange = vi.fn()
  const { user, update } = setup({ defaultExpandedIds: ['docs', 'manual'], onExpandedIdsChange })
  expect(ids()).toEqual(['all', 'due', 'docs', 'manual', 'quality', 'safety', 'record', 'archive', 'inbox'])
  await user.click(chevron('archive'))
  expect(onExpandedIdsChange).toHaveBeenLastCalledWith(['docs', 'manual', 'archive'])
  // Folding during a search is temporary.
  fireEvent.change(field(), { target: { value: '手册' } })
  await user.click(chevron('manual'))
  expect(onExpandedIdsChange).toHaveBeenCalledTimes(1)
  fireEvent.change(field(), { target: { value: '' } })

  update({ expandedIds: ['archive'] })
  expect(ids()).toEqual(['all', 'due', 'docs', 'archive', 'old', 'inbox'])
  await user.click(chevron('docs'))
  expect(onExpandedIdsChange).toHaveBeenLastCalledWith(['archive', 'docs'])
  expect(ids()).not.toContain('manual')
  update({ expandedIds: ['archive'], selectedId: 'safety' })
  expect(onExpandedIdsChange).toHaveBeenLastCalledWith(['archive', 'docs', 'manual'])
})

it('leaves taking back a choice to the host', async () => {
  const { user, onSelect, update } = setup({ allowDeselect: true })
  await user.click(label('inbox'))
  await user.click(label('inbox'))
  expect(onSelect).toHaveBeenLastCalledWith(null, undefined)
  update({ allowDeselect: false, shortcuts: undefined, selectedId: 'inbox' })
  await user.click(label('inbox'))
  expect(onSelect).toHaveBeenLastCalledWith('inbox', expect.anything())
})

it('puts a branch out of reach the moment it starts to close', async () => {
  const moves: { finish(): void; cancel(): void }[] = []
  HTMLElement.prototype.getAnimations = () => [{
    finished: new Promise<void>((resolve, reject) => moves.push({ finish: resolve, cancel: () => reject(new Error('cancelled')) })),
  } as unknown as Animation]
  try {
    const { update } = setup({ expandedIds: ['docs', 'manual'] })
    act(() => item('safety').focus())
    // Closed by the host. The focus goes to the nearest row that stays.
    update({ expandedIds: ['docs'] })
    expect(focused()).toBe('manual')
    act(() => item('record').focus())
    update({ expandedIds: [] })
    expect(focused()).toBe('docs')

    cleanup()
    moves.length = 0
    const own = setup()
    const ownFold = () => own.container.querySelector<HTMLElement>('.sw-ct-row[data-id="docs"] + .sw-ct-fold')
    fireEvent.click(chevron('docs'))
    expect(ownFold()!.hasAttribute('inert')).toBe(true)
    expect(ownFold()!.querySelector('[data-id="record"]')).toBeTruthy()
    // Opened again on the way. The first move is interrupted, which must not end the second.
    fireEvent.click(chevron('docs'))
    expect(ownFold()!.hasAttribute('inert')).toBe(false)
    await act(async () => moves[0]!.cancel())
    expect(ownFold()!.hasAttribute('data-moving')).toBe(true)
    await act(async () => moves[1]!.finish())
    expect(ownFold()!.hasAttribute('data-moving')).toBe(false)
    fireEvent.click(chevron('docs'))
    await act(async () => moves[2]!.finish())
    expect(ownFold()).toBeNull()
    expect(own.onSelect).not.toHaveBeenCalled()
  } finally {
    delete (HTMLElement.prototype as Partial<HTMLElement>).getAnimations
  }
})

it('folds into a rail on its own', async () => {
  const onCollapsedChange = vi.fn()
  const { user, update } = setup({ collapsible: true, onCollapsedChange })
  await user.click(screen.getByRole('button', { name: '收起文件目录' }))
  expect(onCollapsedChange).toHaveBeenLastCalledWith(true)
  expect(screen.queryByRole('tree')).toBeNull()
  expect(screen.getByRole('button', { name: '展开文件目录' }).getAttribute('aria-expanded')).toBe('false')
  const body = document.querySelector('.sw-ct-body')!
  expect(body.hasAttribute('inert')).toBe(true)
  update({ collapsed: false })
  expect(body.hasAttribute('inert')).toBe(false)
  act(() => item('docs').focus())
  update({ collapsed: true })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '展开文件目录' }))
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

function setupView(props: Partial<CollectionViewProps<File>> = {}, initial: string | null = 'record',
  tree: Partial<CategoryTreeSidebarProps> = {}) {
  function Host(extra: Partial<CollectionViewProps<File>>) {
    const [selectedId, setSelectedId] = React.useState(initial)
    return <CollectionView<File> label="文件" items={files} getItemId={file => file.id}
      tableEngine="native"
      columns={[{ key: 'name', label: '名称' }]}
      sidebar={<CategoryTreeSidebar title="文件目录" nodes={nodes} selectedId={selectedId} onSelect={setSelectedId} {...tree} />}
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
  expect(entry()?.dataset.active).toBe('true')
  expect(view.querySelector('.sw-cv-sidebar')?.hasAttribute('inert')).toBe(true)
  expect(screen.getByRole('search', { name: '查询文件' }).querySelector('button')).toBe(entry())
  expect(document.activeElement).toBe(entry())
  await user.click(entry()!)
  expect(onSidebarCollapsedChange).toHaveBeenLastCalledWith(false)
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '收起文件目录' }))
  expect(view.querySelector('.sw-cv-sidebar')?.hasAttribute('inert')).toBe(false)
  expect(ids()).toContain('safety')

  // Folded by the host while the focus is inside.
  act(() => item('safety').focus())
  update({ sidebarCollapsed: true, sidebarTitle: '知识库', sidebarActive: false })
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '知识库 · 记录表单' }))
  expect((document.activeElement as HTMLElement).dataset.active).toBe('false')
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
  const { user, view } = setupView({ onSidebarCollapsedChange }, 'record', { shortcuts })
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
  expect(focused()).toBe('safety')
  await user.keyboard('{Enter}')
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(button)
  })
  expect(button.textContent).toBe('文件目录 · safety')
  await user.click(button)
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭文件目录' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

  await user.click(button)
  resize(1200)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(view.dataset.sidebar).toBe('open')
  expect(ids()).toContain('quality')
  // The entry went away with the drawer.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '收起文件目录' })))
  resize(960)
  expect(view.dataset.sidebar).toBe('drawer')
  expect(document.activeElement).toBe(entry())
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(onSidebarCollapsedChange).not.toHaveBeenCalled()
})

it('leaves a drawer for the tree where the column has no button', async () => {
  window.innerWidth = 900
  const { user } = setupView({ sidebarCollapsible: false })
  await user.click(entry()!)
  resize(1200)
  await waitFor(() => expect(focused()).toBe('record'))
})

it('empties the search of a drawer before Escape closes it', async () => {
  window.innerWidth = 900
  const { user } = setupView()
  await user.click(entry()!)
  await user.click(field())
  await user.keyboard('手册')
  fireEvent.keyDown(field(), { key: 'Escape', isComposing: true })
  expect(field().value).toBe('手册')
  await user.keyboard('{Escape}')
  expect(field().value).toBe('')
  expect(document.activeElement).toBe(field())
  await user.keyboard('{Escape}')
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(entry())
  })
})

it('goes by its own width too', () => {
  const observers: (() => void)[] = []
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { observers.push(callback) }
    observe() {} unobserve() {} disconnect() {}
  })
  window.innerWidth = 1400
  const { view } = setupView()
  const grow = (width: number) => {
    Object.defineProperty(view, 'clientWidth', { configurable: true, value: width })
    act(() => observers.forEach(callback => callback()))
  }
  act(() => item('record').focus())
  grow(719)
  expect(view.dataset.sidebar).toBe('drawer')
  expect(document.activeElement).toBe(entry())
  grow(720)
  expect(view.dataset.sidebar).toBe('open')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '收起文件目录' }))
})

/* -------------------------------------------------------------------------- */
/*  Search and context                                                        */
/* -------------------------------------------------------------------------- */

const cells = () => screen.queryAllByRole('cell').map(cell => cell.textContent)
const search = (value: string) => fireEvent.change(screen.getByRole('searchbox', { name: '搜索文件' }), { target: { value } })

it('finds the text as typed, or every word of it once asked to', () => {
  const [first] = files
  const found = (mode: CollectionViewProps<File>['searchMode'], value: string) => {
    update({ searchMode: mode })
    search(value)
    return cells().includes(first!.name)
  }
  const { update } = setupView()
  const typed = ['采购 控制', '  采购 控制 ', '2026 采购', '采购  控制', '采购 质量', 'F1']
  expect(typed.map(value => found(undefined, value))).toEqual([true, true, false, false, false, true])
  expect(typed.map(value => found('phrase', value))).toEqual([true, true, false, false, false, true])
  expect(typed.map(value => found('allWords', value))).toEqual([true, true, true, true, false, true])
  expect(found('allWords', '   ')).toBe(true)
})

it('counts saved views and options by the same words, and reads only records in the view', () => {
  const getSearchText = vi.fn((file: File) => file.name)
  const views = [{ id: 'all', label: '全部' }, { id: 'quality', label: '质量', matches: (file: File) => file.category === 'quality' }]
  const savedViews = [{ id: 'mine', label: '我的', value: { search: '2026 采购' } }]
  const { update } = setupView({ views, savedViews, getSearchText, sidebar: undefined })
  const tab = () => screen.getByRole('button', { name: /^我的/ }).textContent
  expect(tab()).toContain('0')
  update({ searchMode: 'allWords' })
  expect(tab()).toContain('1')
  update({ savedViews: [] })
  fireEvent.click(screen.getByRole('button', { name: /^质量/ }))
  getSearchText.mockClear()
  expect(cells()).toEqual(['质量方针'])
  search('质量')
  expect(getSearchText.mock.calls.every(([file]) => file.category === 'quality')).toBe(true)
})

it('hands the search to the server as typed', () => {
  const onSearchChange = vi.fn()
  setupView({ manual: true, searchMode: 'allWords', onSearchChange })
  search(' 2026  采购 ')
  expect(onSearchChange).toHaveBeenLastCalledWith(' 2026  采购 ')
  expect(cells()).toEqual(files.map(file => file.name))
})

it('starts over with a new context', async () => {
  const many = Array.from({ length: 5 }, (_, index) => ({ id: `N${index}`, name: `文件 ${index}`, category: 'record' }))
  const onPageChange = vi.fn()
  const base = { items: many, pageSize: 2, bulkActions: () => null, contextKey: 'a' }
  const { user, update } = setupView(base)
  const names = () => cells().filter(Boolean)
  await user.click(screen.getByRole('button', { name: '下一页' }))
  await user.click(screen.getAllByRole('checkbox')[1]!)
  expect(names()).toEqual(['文件 2', '文件 3'])
  expect(screen.getAllByRole('checkbox', { checked: true })).toHaveLength(1)
  update({ contextKey: 'a', items: [...many] })
  expect(names()).toEqual(['文件 2', '文件 3'])
  update({ contextKey: 'b' })
  expect(names()).toEqual(['文件 0', '文件 1'])
  update({ contextKey: 'a' })
  await user.click(screen.getByRole('button', { name: '下一页' }))
  expect(screen.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)

  // A host in charge of the page moves it along with the context.
  update({ offset: 2, onPageChange, contextKey: 'c' })
  expect(onPageChange).not.toHaveBeenCalled()
})

it('clears the conditions of the host along with its own, or says what it leaves', () => {
  const onClearAllFilters = vi.fn()
  const { update } = setupView({ contextBar: <p>参数</p> })
  search('没有这个')
  expect(screen.getByRole('button', { name: '清除搜索与通用筛选' })).toBeTruthy()
  update({ onClearAllFilters })
  fireEvent.click(screen.getByRole('button', { name: '清除全部筛选' }))
  expect(onClearAllFilters).toHaveBeenCalledOnce()
  expect(cells()).toHaveLength(2)
})

it('does not cap .sw-cv-sidebar-frame at 760px and lets the tree flex with a visible thin scrollbar', () => {
  const css = readFileSync(join(__dirname, '../src/collection-view.css'), 'utf8')
  const frameBlock = css.match(/\.sw-cv-sidebar-frame\s*\{[^}]*\}/)?.[0] ?? ''
  expect(frameBlock).toContain('max-height: calc(100dvh - var(--sw-cv-sidebar-top, 0px) - 64px);')
  expect(frameBlock).not.toContain('760px')

  const treeBlock = css.match(/\.sw-ct-tree\s*\{[^}]*\}/)?.[0] ?? ''
  expect(treeBlock).toContain('flex: 1 1 auto;')
  expect(treeBlock).toContain('min-height: 0;')

  const nodesBlock = css.match(/\.sw-ct-nodes\s*\{[^}]*\}/)?.[0] ?? ''
  expect(nodesBlock).toContain('flex: 1 1 auto;')
  expect(nodesBlock).toContain('min-height: 0;')
  expect(nodesBlock).toContain('scrollbar-width: thin;')
})

it('renders de-boxed sidebar layout with a 1px divider and never clips the collapsed toggle focus ring', async () => {
  const css = readFileSync(join(__dirname, '../src/collection-view.css'), 'utf8')
  const cvSidebarBlock = css.match(/\.sw-cv\[data-sidebar\]\s*\{[^}]*\}/)?.[0] ?? ''
  expect(cvSidebarBlock).toContain('border: 0;')
  expect(cvSidebarBlock).toContain('border-radius: 0;')
  expect(cvSidebarBlock).toContain('background: transparent;')
  expect(cvSidebarBlock).not.toMatch(/\boverflow\s*:\s*(clip|hidden)\b/)

  const sidebarColBlock = css.match(/\.sw-cv-sidebar\s*\{[^}]*\}/)?.[0] ?? ''
  expect(sidebarColBlock).toContain('background: transparent;')
  expect(sidebarColBlock).not.toContain('--sw-muted-surface')

  const dividerBlock = css.match(/\.sw-cv-sidebar::after\s*\{[^}]*\}/)?.[0] ?? ''
  expect(dividerBlock).toContain('width: 1px;')
  expect(dividerBlock).toContain('--sw-hairline')

  const { user, view } = setupView()
  await user.click(screen.getByRole('button', { name: '收起文件目录' }))
  expect(view.dataset.sidebar).toBe('collapsed')
  const toggle = entry()!
  expect(toggle).toBeTruthy()
  expect(toggle.classList.contains('sw-cv-entry')).toBe(true)
  expect(document.activeElement).toBe(toggle)
  expect(view.contains(toggle)).toBe(true)
})
