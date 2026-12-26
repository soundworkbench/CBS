// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BatchActionBar,
  BulkActionBar,
  Button,
  ConfirmDangerDialog,
  DetailDrawer,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EntityLink,
  RecordCollectionView,
  StatusPill,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchTreeCell,
  useIsInsideDetailDrawer,
} from '../src'
import * as patterns from '../src/patterns'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('exports all L2 interaction pattern components identically from root and patterns entrypoints', () => {
  expect(patterns.EntityLink).toBe(EntityLink)
  expect(patterns.DetailDrawer).toBe(DetailDrawer)
  expect(patterns.useIsInsideDetailDrawer).toBe(useIsInsideDetailDrawer)
  expect(patterns.BatchActionBar).toBe(BatchActionBar)
  expect(patterns.ConfirmDangerDialog).toBe(ConfirmDangerDialog)
  expect(patterns.WorkbenchTreeCell).toBe(WorkbenchTreeCell)
})

it('renders EntityLink as a native anchor with ArrowUpRight icon and stops propagation to row click by default', async () => {
  const user = userEvent.setup()
  const onRowClick = vi.fn()
  const onLinkClick = vi.fn((event: React.MouseEvent<HTMLAnchorElement>) => event.preventDefault())

  render(
    <table>
      <tbody>
        <tr onClick={onRowClick}>
          <td>
            <EntityLink href="/items/42" onClick={onLinkClick}>
              主装配体 BOM-042
            </EntityLink>
          </td>
        </tr>
      </tbody>
    </table>,
  )

  const link = screen.getByRole('link', { name: '主装配体 BOM-042' })
  expect(link.tagName).toBe('A')
  expect(link.getAttribute('href')).toBe('/items/42')
  expect(link.dataset.slot).toBe('entity-link')
  expect(link.classList.contains('sw-entity-link')).toBe(true)
  expect(link.querySelector('svg.sw-entity-link-icon')).toBeTruthy()

  await user.click(link)
  expect(onLinkClick).toHaveBeenCalledOnce()
  expect(onRowClick).not.toHaveBeenCalled()
})

it('renders DetailDrawer Plan A floating chrome (without header step buttons), independent full-width title, width tiers and keyboard navigation', async () => {
  const user = userEvent.setup()
  const onOpenChange = vi.fn()
  const onOpenFullDetail = vi.fn((event: React.MouseEvent<HTMLElement>) => event.preventDefault())
  const onPrev = vi.fn()
  const onNext = vi.fn()

  render(
    <DetailDrawer
      open
      onOpenChange={onOpenChange}
      size="lg"
      code="ECO-2026-018"
      status={<StatusPill tone="info">评审中</StatusPill>}
      fullDetailHref="/eco/2026-018"
      onOpenFullDetail={onOpenFullDetail}
      title="电源管理模块热设计变更评审单（超长标题独占通栏行）"
      description="工程变更单快速预览"
      onPrev={onPrev}
      onNext={onNext}
      position={{ current: 1, total: 10 }}
      footer={<Button size="sm">保存</Button>}
    >
      <input aria-label="评审意见" defaultValue="" />
    </DetailDrawer>,
  )

  const overlay = document.querySelector('[data-slot="sheet-overlay"]') as HTMLElement
  expect(overlay).toBeTruthy()
  expect(overlay.classList.contains('sw-detail-drawer-overlay')).toBe(true)

  const drawer = document.querySelector('[data-slot="detail-drawer"]') as HTMLElement
  expect(drawer).toBeTruthy()
  expect(drawer.dataset.size).toBe('lg')

  const chrome = drawer.querySelector('[data-slot="detail-drawer-chrome"]')!
  const header = drawer.querySelector('[data-slot="detail-drawer-header"]')!
  const title = drawer.querySelector('[data-slot="detail-drawer-title"]')!
  expect(chrome).toBeTruthy()
  expect(header).toBeTruthy()
  expect(chrome.contains(title)).toBe(false)
  expect(header.contains(title)).toBe(true)
  expect(chrome.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe('ECO-2026-018')
  expect(chrome.querySelector('[data-slot="detail-drawer-status"]')?.textContent).toContain('评审中')

  // Header step buttons (^ 1 / 10 v) are intentionally omitted by default
  expect(chrome.querySelector('[data-slot="detail-drawer-steps"]')).toBeNull()
  expect(chrome.querySelector('.sw-detail-drawer-steps')).toBeNull()
  expect(chrome.textContent).not.toContain('1 / 10')
  expect(screen.queryByRole('button', { name: '上一条' })).toBeNull()
  expect(screen.queryByRole('button', { name: '下一条' })).toBeNull()

  const fullDetailLink = chrome.querySelector('[data-slot="detail-drawer-full-link"]') as HTMLAnchorElement
  expect(fullDetailLink.tagName).toBe('A')
  expect(fullDetailLink.getAttribute('href')).toBe('/eco/2026-018')
  expect(fullDetailLink.textContent).toContain('完整详情')
  expect(fullDetailLink.querySelector('svg')).toBeTruthy()
  expect(chrome.querySelector('[data-slot="detail-drawer-divider"]')).toBeTruthy()
  expect(chrome.querySelector('[data-slot="detail-drawer-close"]')).toBeTruthy()

  await user.click(fullDetailLink)
  expect(onOpenFullDetail).toHaveBeenCalledOnce()

  // ArrowUp / ArrowDown trigger onPrev / onNext when not focused in an input
  fireEvent.keyDown(window, { key: 'ArrowUp' })
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(onPrev).toHaveBeenCalledOnce()
  expect(onNext).toHaveBeenCalledOnce()

  // Focusing an input skips ArrowUp / ArrowDown navigation
  const input = screen.getByLabelText('评审意见')
  input.focus()
  fireEvent.keyDown(input, { key: 'ArrowUp', bubbles: true })
  fireEvent.keyDown(input, { key: 'ArrowDown', bubbles: true })
  expect(onPrev).toHaveBeenCalledOnce()
  expect(onNext).toHaveBeenCalledOnce()
})

it('intercepts Escape and close button when DetailDrawer is dirty and only closes after confirmation', async () => {
  const user = userEvent.setup()
  const onOpenChange = vi.fn()

  function DirtyHarness() {
    const [open, setOpen] = React.useState(true)
    return (
      <DetailDrawer
        open={open}
        onOpenChange={next => {
          setOpen(next)
          onOpenChange(next)
        }}
        title="未保存的变更单"
        dirty
      >
        <p>正在编辑内容</p>
      </DetailDrawer>
    )
  }

  render(<DirtyHarness />)
  expect(screen.getByText('正在编辑内容')).toBeTruthy()

  // Pressing Escape opens confirmation dialog instead of closing drawer
  await user.keyboard('{Escape}')
  expect(onOpenChange).not.toHaveBeenCalledWith(false)
  expect(screen.getByText('放弃未保存的更改？')).toBeTruthy()

  // Cancel keeps drawer open
  await user.click(screen.getByRole('button', { name: '继续编辑' }))
  expect(onOpenChange).not.toHaveBeenCalledWith(false)
  expect(screen.getByText('正在编辑内容')).toBeTruthy()

  // Clicking close button also intercepts and closes only on confirmation
  await user.click(screen.getByRole('button', { name: '关闭' }))
  expect(screen.getByText('放弃未保存的更改？')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '放弃并关闭' }))
  expect(onOpenChange).toHaveBeenCalledWith(false)
  expect(screen.queryByText('正在编辑内容')).toBeNull()
})

it('guards against nested DetailDrawer rendering via Context and emits a warning', () => {
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

  function Probe() {
    const inside = useIsInsideDetailDrawer()
    return (
      <div>
        <span data-testid="inside-flag">{String(inside)}</span>
        <DetailDrawer open onOpenChange={() => {}} title="非法嵌套抽屉">
          <p>不应渲染的内容</p>
        </DetailDrawer>
      </div>
    )
  }

  render(
    <DetailDrawer open onOpenChange={() => {}} title="外层抽屉">
      <Probe />
    </DetailDrawer>,
  )

  expect(screen.getByTestId('inside-flag').textContent).toBe('true')
  expect(screen.getByText('外层抽屉')).toBeTruthy()
  expect(screen.queryByText('非法嵌套抽屉')).toBeNull()
  expect(screen.queryByText('不应渲染的内容')).toBeNull()
  expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Nested DetailDrawer'))
})

it('renders BatchActionBar only when selectedCount > 0, supports drawer avoidance and clears selection', async () => {
  const user = userEvent.setup()
  const onClear = vi.fn()

  const { rerender } = render(
    <BatchActionBar selectedCount={0} onClear={onClear}>
      <Button size="sm">批量导出</Button>
    </BatchActionBar>,
  )
  expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()

  rerender(
    <BatchActionBar selectedCount={5} onClear={onClear} drawerOpen drawerWidth="lg">
      <Button size="sm">批量导出</Button>
    </BatchActionBar>,
  )
  const bar = screen.getByRole('region', { name: '批量操作' })
  expect(bar.dataset.slot).toBe('batch-action-bar')
  expect(bar.dataset.drawerOpen).toBe('true')
  expect(bar.style.getPropertyValue('--sw-batch-drawer-offset')).toBe('var(--sw-drawer-width-lg)')
  expect(bar.querySelector('[data-slot="batch-action-count"]')?.textContent).toBe('5')
  expect(screen.getByRole('button', { name: '批量导出' })).toBeTruthy()

  await user.click(screen.getByRole('button', { name: '清空选择' }))
  expect(onClear).toHaveBeenCalledOnce()
})

it('renders ConfirmDangerDialog with mandatory impactSummary callout and destructive confirm button', async () => {
  const user = userEvent.setup()
  const onConfirm = vi.fn()
  const onOpenChange = vi.fn()

  render(
    <ConfirmDangerDialog
      open
      onOpenChange={onOpenChange}
      title="删除已发布基线"
      description="删除操作不可撤销。"
      impactSummary="将永久移除 3 个子装配体及 14 条关联评审记录。"
      confirmLabel="确认删除"
      onConfirm={onConfirm}
    />,
  )

  expect(screen.getByText('删除已发布基线')).toBeTruthy()
  const impact = document.querySelector('[data-slot="confirm-danger-impact"]')!
  expect(impact.textContent).toBe('将永久移除 3 个子装配体及 14 条关联评审记录。')

  const confirmBtn = screen.getByRole('button', { name: '确认删除' })
  expect(confirmBtn.dataset.variant).toBe('destructive')
  await user.click(confirmBtn)
  expect(onConfirm).toHaveBeenCalledOnce()
})

it('indents tree cells without guides by default, even with legacy ancestor flags', async () => {
  const user = userEvent.setup()
  const onToggle = vi.fn()
  const css = readFileSync(path.resolve(__dirname, '../src/composites.css'), 'utf8')

  expect(css).toContain('--sw-tree-indent: 20px;')
  expect(css).toContain('padding-inline-start: calc(var(--sw-tree-depth, 0) * var(--sw-tree-indent, 20px));')
  expect(css).toContain('--sw-tree-toggle-size: 20px;')
  expect(css).toContain('--sw-tree-guide-offset: 10px;')
  expect(css).toMatch(/\.sw-tree-outline-col\s*\{[^}]*width:\s*64px;[^}]*font-variant-numeric:\s*tabular-nums;/s)
  expect(css).toMatch(/\.sw-tree-guide-line\s*\{[^}]*width:\s*1px;/s)
  expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  expect(css).toMatch(/\.sw-detail-drawer-full-link\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/s)
  expect(css).toMatch(/\.sw-detail-drawer-close\s*\{[^}]*width:\s*28px;[^}]*height:\s*28px;[^}]*border:\s*0;[^}]*background:\s*transparent;/s)

  const { container } = render(
    <Table aria-label="工程结构树">
      <TableHeader>
        <TableRow>
          <TableHead className="sw-tree-outline-col">大纲号</TableHead>
          <TableHead>节点名称</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell className="sw-tree-outline-col">1.1</TableCell>
          <TableCell className="sw-tree-td">
            <WorkbenchTreeCell depth={1} hasChildren expanded onToggle={onToggle}>
              电源子系统
            </WorkbenchTreeCell>
          </TableCell>
        </TableRow>
        <TableRow>
          <TableCell className="sw-tree-outline-col">1.1.2</TableCell>
          <TableCell className="sw-tree-td">
            <WorkbenchTreeCell depth={2} ancestorGuides={[true, true]} isLast>
              DC-DC 转换模块
            </WorkbenchTreeCell>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  )

  const toggleBtn = screen.getByRole('button', { name: '收起子节点' })
  expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')
  await user.click(toggleBtn)
  expect(onToggle).toHaveBeenCalledOnce()

  expect(container.querySelector('.sw-tree-guides, .sw-tree-guide-line, [data-slot="tree-guide-line"]')).toBeNull()
  const leafCell = container.querySelector<HTMLElement>('[data-slot="tree-cell"][data-depth="2"]')!
  expect(leafCell.style.getPropertyValue('--sw-tree-depth')).toBe('2')
  expect(leafCell.querySelector('[data-slot="tree-leaf-spacer"]')).toBeTruthy()
})

it('renders ancestor guides and stops the last branch only when explicitly enabled', () => {
  const { container: leafCell } = render(
    <WorkbenchTreeCell depth={2} showGuides ancestorGuides={[true, true]} isLast>
      DC-DC 转换模块
    </WorkbenchTreeCell>,
  )
  const guideLines = leafCell.querySelectorAll('[data-slot="tree-guide-line"]')
  expect(guideLines).toHaveLength(2)
  expect(guideLines[0]?.getAttribute('data-level')).toBe('0')
  expect(guideLines[0]?.getAttribute('data-last')).toBeNull()
  expect(guideLines[1]?.getAttribute('data-level')).toBe('1')
  expect(guideLines[1]?.getAttribute('data-last')).toBe('true')
  expect(leafCell.querySelector('[data-slot="tree-leaf-spacer"]')).toBeTruthy()
})

const discard = () => screen.queryByRole('alertdialog')
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))

function Records({ onSave = () => {}, busy = false, initial = null }: {
  onSave?: (id: string, text: string) => void; busy?: boolean; initial?: string | null
}) {
  const [active, setActive] = React.useState<string | null>(initial)
  const [draft, setDraft] = React.useState('')
  const open = (id: string | null) => { setActive(id); setDraft('') }
  return <RecordCollectionView items={['A', 'B', 'C']} getItemId={id => id} selectedId={active} onSelectedIdChange={open}
    getCardProps={id => ({ title: `记录 ${id}` })}
    getDetailProps={id => ({ title: `记录 ${id}`, dirty: draft !== '', busy, onOpenFullDetail: () => onSave(id, '完整详情') })}
    renderDetail={(id, { close }) => <>
      {/* Uncontrolled on purpose: it carries over unless the drawer keeps records apart. */}
      <input aria-label="备注" defaultValue="" onChange={event => setDraft(event.target.value)} />
      <button onClick={() => onSave(id, screen.getByLabelText<HTMLInputElement>('备注').value)}>保存</button>
      <button onClick={close}>返回</button>
    </>} />
}
const note = () => screen.getByLabelText<HTMLInputElement>('备注')
const title = () => screen.getByRole('dialog', { hidden: true }).querySelector('[data-slot="detail-drawer-title"]')!.textContent

it('asks before leaving an unsaved record by key, button, link or helper, and keeps the draft on cancel', async () => {
  const user = userEvent.setup()
  const save = vi.fn()
  render(<Records onSave={save} initial="A" />)
  await user.type(note(), '草稿 A')
  const leave: [string, () => Promise<unknown> | void, string][] = [
    ['arrow key', () => { screen.getByRole('button', { name: '关闭' }).focus(); return user.keyboard('{ArrowDown}') }, '放弃并切换'],
    ['full detail', () => press('完整详情'), '放弃并离开'],
    ['close button', () => press('关闭'), '放弃并关闭'],
    ['close helper', () => press('返回'), '放弃并关闭'],
    ['Escape', () => { note().focus(); return user.keyboard('{Escape}') }, '放弃并关闭'],
    ['outside', () => {
      note().focus()
      return user.pointer({ keys: '[MouseLeft]', target: document.querySelector('[data-slot="sheet-overlay"]')! })
    }, '放弃并关闭'],
  ]
  for (const [way, go, action] of leave) {
    await go()
    expect(screen.queryByRole('button', { name: action }), way).toBeTruthy()
    expect(title(), way).toBe('记录 A')
    await press('继续编辑')
    expect(discard(), way).toBeNull()
    expect(note().value, way).toBe('草稿 A')
  }
  // Typing goes on where it stopped.
  await waitFor(() => expect(document.activeElement).toBe(note()))
  expect(save).not.toHaveBeenCalled()
})

it('switches only once confirmed and never hands the draft of one record to the next', async () => {
  const user = userEvent.setup()
  const save = vi.fn()
  render(<Records onSave={save} initial="A" />)
  await user.type(note(), '草稿 A')
  screen.getByRole('button', { name: '关闭' }).focus()
  await user.keyboard('{ArrowDown}')
  await press('放弃并切换')
  expect(title()).toBe('记录 B')
  expect(note().value).toBe('')
  await press('保存')
  expect(save.mock.calls).toEqual([['B', '']])
  await user.type(note(), '草稿 B')
  await press('完整详情')
  await press('放弃并离开')
  expect(save).toHaveBeenLastCalledWith('B', '完整详情')
})

it('keeps the record in place while it is being submitted', async () => {
  const user = userEvent.setup()
  render(<Records busy initial="B" />)
  await press('关闭')
  await user.keyboard('{ArrowUp}{ArrowDown}{Escape}')
  expect(title()).toBe('记录 B')
  expect(discard()).toBeNull()
})

it('ignores the helpers of a record that is no longer open', async () => {
  const late: Record<string, () => void> = {}
  render(<RecordCollectionView items={['A', 'B']} getItemId={id => id} renderCard={(id, { onSelect }) => <button onClick={onSelect}>打开 {id}</button>}
    renderDetail={(id, { forceClose }) => { late[id] ??= forceClose; return <p>详情 {id}</p> }} />)
  await press('打开 A')
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  act(() => late.A!())
  expect(screen.getByText('详情 B')).toBeTruthy()
  act(() => late.B!())
  expect(screen.queryByText('详情 B')).toBeNull()
})

it('omits header step controls by default while arrow keys step and stop at either end, and enforces clean hierarchy + r3 CSS contract', () => {
  const css = readFileSync(path.resolve(__dirname, '../src/composites.css'), 'utf8')
  const interactionCss = readFileSync(path.resolve(__dirname, '../src/interaction.css'), 'utf8')
  const samplesCss = readFileSync(path.resolve(__dirname, '../lab/samples.css'), 'utf8')

  // Unified 480px standard width token (--wb-drawer-width), split 760px, fullscreen expansion, floating desktop card, mobile flush fallback and 12% light / 28% dark veil
  expect(css).toContain('--wb-drawer-width: 480px;')
  expect(css).toContain('--sw-drawer-width-sm: var(--wb-drawer-width, 480px);')
  expect(css).toContain('--sw-drawer-width-md: var(--wb-drawer-width, 480px);')
  expect(css).toContain('--sw-drawer-width-lg: var(--wb-drawer-width, 480px);')
  expect(css).toContain('--sw-drawer-width-split: 760px;')
  expect(css).toMatch(/\.sw-modal\.sw-drawer\.sw-detail-drawer\[data-fullscreen="true"\]\s*\{[^}]*width:\s*calc\(100vw - 20px\);/s)
  expect(css).toMatch(/\.sw-detail-drawer-fullscreen,\s*&\s*\.sw-detail-drawer-close\s*\{[^}]*width:\s*28px;[^}]*height:\s*28px;/s)
  expect(css).toContain('--sw-drawer-pad-x: 24px;')
  expect(css).toContain('--sw-drawer-indent: 14px;')
  expect(css).toContain('--sw-detail-drawer-backdrop: color-mix(in srgb, var(--sw-text) 12%, transparent);')
  expect(css).toContain('--sw-detail-drawer-backdrop: hsl(0 0% 0% / 28%);')
  expect(interactionCss).toContain('color-mix(in srgb, var(--sw-text) 12%, transparent)')
  expect(css).toMatch(/@media\s*\(min-width:\s*768px\)\s*\{[\s\S]*\.sw-modal\.sw-drawer\.sw-detail-drawer\s*\{[^}]*top:\s*10px;[^}]*right:\s*10px;[^}]*bottom:\s*10px;[^}]*left:\s*auto;[^}]*height:\s*auto;[^}]*border-radius:\s*12px;/s)
  expect(css).toMatch(/\.sw-modal\.sw-drawer\.sw-detail-drawer\s*\{[^}]*inset:\s*0;[^}]*border-radius:\s*0;/s)

  // 42px chrome, 20px/650 sticky title, 18px first-section top spacing, 14px section titles & content indent, no PropertyGrid box, 40px pinned footer composer
  expect(css).toMatch(/\.sw-detail-drawer-chrome\s*\{[^}]*height:\s*42px;[^}]*border-bottom:\s*1px solid color-mix\(in srgb, var\(--sw-border\) 65%, transparent\);/s)
  expect(css).toMatch(/\.sw-detail-drawer-header\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;/s)
  expect(css).toMatch(/\.sw-detail-drawer-title\s*\{[^}]*font-size:\s*20px;[^}]*font-weight:\s*650;/s)
  expect(css).toMatch(/\.sw-detail-drawer-description\s*\{[^}]*font-size:\s*12px;/s)
  expect(css).toMatch(/\.sw-detail-drawer-body\s*\{[^}]*padding:\s*18px\s+max\(8px,\s*calc\(var\(--sw-drawer-pad-x,\s*24px\)\s*-\s*var\(--sw-drawer-scrollbar-w,\s*0px\)\)\)\s+24px\s+var\(--sw-drawer-pad-x,\s*24px\);[^}]*background:\s*var\(--sw-surface\);/s)
  expect(css).toMatch(/\.sw-detail-drawer-body\s+:is\(\[data-slot="property-grid"\],\s*\.sw-prop-grid\)\s*\{[^}]*background:\s*transparent;[^}]*border:\s*0;[^}]*border-radius:\s*0;/s)
  expect(css).toMatch(/\.sw-detail-drawer-body\s+\.sw-comment-avatar\s*\{[^}]*display:\s*none;/s)
  expect(css).toMatch(/\.sw-detail-drawer-body\s+\.sw-comment-card\[data-reply\]\s*\{[^}]*padding-inline-start:\s*16px;[^}]*border-inline-start:\s*1\.5px solid/s)
  expect(css).toMatch(/\.sw-detail-drawer-footer\s+\.sw-mention-composer\s*\{[^}]*height:\s*40px;[^}]*min-height:\s*40px;/s)

  // r3 #1: narrow viewport keeps shell fixed flex column and main independently scrollable
  expect(css).toMatch(/@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*\.sw-detail-drawer-shell\s*\{[^}]*height:\s*100%;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*overflow:\s*hidden;[\s\S]*\.sw-detail-drawer-main\s*\{[^}]*flex:\s*1 1 auto;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;/s)
  // r3 #2: split aside uses border-box at 288px desktop and full width on narrow viewports
  expect(css).toMatch(/\.sw-detail-drawer-aside\s*\{[^}]*box-sizing:\s*border-box;[^}]*flex:\s*0 0 288px;[^}]*width:\s*288px;/s)
  expect(css).toMatch(/@media\s*\(max-width:\s*767px\)\s*\{[\s\S]*\.sw-detail-drawer-aside\s*\{[^}]*box-sizing:\s*border-box;[^}]*width:\s*100%;/s)
  // r3 #3: de-noised comment role, reply quote, minimalist text filter tabs, right-aligned order button
  expect(css).toMatch(/\.sw-comment-role[\s\S]*?background:\s*transparent;/s)
  expect(css).toMatch(/\.sw-comment-reply-quote\s*\{[^}]*background:\s*transparent;/s)
  expect(css).toMatch(/\.sw-comment-thread\s+\.sw-collab-chip\s*\{[^}]*border-radius:\s*0;[^}]*background:\s*transparent;/s)
  expect(css).toMatch(/\.sw-comment-thread\s+\[data-slot="comment-order-toggle"\]\s*\{[^}]*padding:\s*2px 0;/s)
  // Lab samples.css must not draw 2px focus outline on dialog/drawer containers
  expect(samplesCss).toContain(':not([role="dialog"]):not([role="alertdialog"]):not(.sw-modal):focus')

  render(<Records initial="A" />)
  const drawer = screen.getByRole('dialog')
  expect(drawer.getAttribute('data-size')).toBe('sm')
  expect(drawer.getAttribute('data-layout')).toBe('single')
  expect(drawer.getAttribute('data-modal')).toBe('true')
  expect(drawer.querySelector('[data-slot="detail-drawer-steps"]')).toBeNull()
  expect(drawer.querySelector('.sw-detail-drawer-steps')).toBeNull()
  expect(drawer.textContent).not.toContain('1 / 3')
  expect(screen.queryByRole('button', { name: '上一条' })).toBeNull()
  expect(screen.queryByRole('button', { name: '下一条' })).toBeNull()

  fireEvent.keyDown(window, { key: 'ArrowUp' })
  expect(title()).toBe('记录 A')
  for (const id of ['B', 'C', 'C']) {
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(title()).toBe(`记录 ${id}`)
  }
})

it('toggles DetailDrawer fullscreen expansion from the top-right chrome button, supports allowFullscreen and resets on reopen', async () => {
  const user = userEvent.setup()
  const onFullscreenChange = vi.fn()

  const { rerender } = render(
    <DetailDrawer
      open
      onOpenChange={() => {}}
      width={600}
      title="标准 480px 抽屉"
      onFullscreenChange={onFullscreenChange}
    >
      <p>正文内容</p>
    </DetailDrawer>,
  )

  const drawer = document.querySelector('[data-slot="detail-drawer"]') as HTMLElement
  const controls = drawer.querySelector('[data-slot="detail-drawer-controls"]') as HTMLElement
  const fullscreenBtn = controls.querySelector('[data-slot="detail-drawer-fullscreen"]') as HTMLButtonElement
  const closeBtn = controls.querySelector('[data-slot="detail-drawer-close"]') as HTMLButtonElement

  expect(drawer.dataset.size).toBe('sm')
  expect(drawer.dataset.fullscreen).toBeUndefined()
  expect(fullscreenBtn).toBeTruthy()
  expect(fullscreenBtn.getAttribute('aria-label')).toBe('全屏展开')
  expect(fullscreenBtn.getAttribute('aria-pressed')).toBe('false')
  // Fullscreen toggle sits directly to the left of the close button
  expect(fullscreenBtn.nextElementSibling).toBe(closeBtn)

  await user.click(fullscreenBtn)
  expect(drawer.dataset.fullscreen).toBe('true')
  expect(fullscreenBtn.getAttribute('aria-label')).toBe('收起全屏')
  expect(fullscreenBtn.getAttribute('aria-pressed')).toBe('true')
  expect(onFullscreenChange).toHaveBeenCalledWith(true)

  await user.click(fullscreenBtn)
  expect(drawer.dataset.fullscreen).toBeUndefined()
  expect(fullscreenBtn.getAttribute('aria-label')).toBe('全屏展开')
  expect(fullscreenBtn.getAttribute('aria-pressed')).toBe('false')
  expect(onFullscreenChange).toHaveBeenCalledWith(false)

  // Expand again, close, then reopen: uncontrolled fullscreen resets to false (480px)
  await user.click(fullscreenBtn)
  expect(drawer.dataset.fullscreen).toBe('true')
  rerender(
    <DetailDrawer open={false} onOpenChange={() => {}} title="标准 480px 抽屉">
      <p>正文内容</p>
    </DetailDrawer>,
  )
  rerender(
    <DetailDrawer open onOpenChange={() => {}} title="标准 480px 抽屉">
      <p>正文内容</p>
    </DetailDrawer>,
  )
  const reopenedDrawer = document.querySelector('[data-slot="detail-drawer"]') as HTMLElement
  expect(reopenedDrawer.dataset.fullscreen).toBeUndefined()

  // allowFullscreen={false} hides the toggle button
  rerender(
    <DetailDrawer open onOpenChange={() => {}} allowFullscreen={false} title="禁用全屏抽屉">
      <p>正文内容</p>
    </DetailDrawer>,
  )
  expect(document.querySelector('[data-slot="detail-drawer-fullscreen"]')).toBeNull()
})

it('supports 760px split two-column layout, nonModal backdrop-free review, and sticky header scroll fusion', () => {
  const onOpenChange = vi.fn()
  const { rerender } = render(
    <DetailDrawer
      open
      onOpenChange={onOpenChange}
      title="双栏评审抽屉"
      layout="split"
      aside={<div>右侧属性栏</div>}
      footer={<div>固定底栏</div>}
    >
      <p>正文内容</p>
    </DetailDrawer>,
  )

  const drawer = document.querySelector('[data-slot="detail-drawer"]') as HTMLElement
  expect(drawer.dataset.layout).toBe('split')
  expect(drawer.dataset.size).toBe('xl')
  expect(drawer.dataset.modal).toBe('true')
  expect(drawer.querySelector('[data-slot="detail-drawer-aside"]')?.textContent).toBe('右侧属性栏')
  expect(drawer.querySelector('[data-slot="detail-drawer-footer"]')?.textContent).toBe('固定底栏')
  expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeTruthy()

  // Scrolling main activates sticky header fusion state
  const main = drawer.querySelector('[data-slot="detail-drawer-main"]') as HTMLElement
  const header = drawer.querySelector('[data-slot="detail-drawer-header"]') as HTMLElement
  expect(header.dataset.scrolled).toBeUndefined()
  Object.defineProperty(main, 'scrollTop', { value: 48, configurable: true })
  fireEvent.scroll(main)
  expect(header.dataset.scrolled).toBe('true')

  // Switching to nonModal removes backdrop overlay
  rerender(
    <DetailDrawer
      open
      onOpenChange={onOpenChange}
      title="无遮罩审阅抽屉"
      nonModal
    >
      <p>正文内容</p>
    </DetailDrawer>,
  )
  const nonModalDrawer = document.querySelector('[data-slot="detail-drawer"]') as HTMLElement
  expect(nonModalDrawer.dataset.modal).toBe('false')
  expect(nonModalDrawer.dataset.layout).toBe('single')
  expect(nonModalDrawer.dataset.size).toBe('sm')
  expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeNull()
})

it('returns to the element that opened it each time, including the trigger of a menu', async () => {
  const user = userEvent.setup()
  function Host() {
    const [open, setOpen] = React.useState(false)
    return <>
      {['第一', '第二'].map(name => <button key={name} onClick={() => setOpen(true)}>{name}</button>)}
      <DropdownMenu><DropdownMenuTrigger>更多</DropdownMenuTrigger><DropdownMenuContent>
        <DropdownMenuItem onSelect={() => setOpen(true)}>查看</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
      <DetailDrawer open={open} onOpenChange={setOpen} title="详情"><input aria-label="首字段" autoFocus /></DetailDrawer>
    </>
  }
  render(<Host />)
  for (const name of ['第一', '第二']) {
    await user.click(screen.getByRole('button', { name }))
    expect(document.activeElement).toBe(screen.getByLabelText('首字段'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name })))
  }
  await user.click(screen.getByRole('button', { name: '更多' }))
  await user.click(screen.getByRole('menuitem', { name: '查看' }))
  await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
  await user.keyboard('{Escape}')
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: '更多' })))
})

/** Gives the drawer a closing animation, which Radix waits for before it unmounts. */
function animateDrawer() {
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  const original = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
    const style = original(element, pseudo)
    const slot = (element as HTMLElement).dataset?.slot
    if (slot !== 'detail-drawer') return style
    // The style object is live, as in a browser.
    return new Proxy(style, { get: (target, key) => key !== 'animationName' ? Reflect.get(target, key)
      : element.getAttribute('data-state') === 'closed' ? 'leave' : 'enter' })
  })
}

it('goes on showing the last record while a closing animation runs', async () => {
  animateDrawer()
  render(<Records initial="B" />)
  await press('关闭')
  const drawer = document.querySelector<HTMLElement>('[data-slot="detail-drawer"]')!
  expect(drawer.dataset.state).toBe('closed')
  expect(drawer.querySelector('[data-slot="detail-drawer-title"]')!.textContent).toBe('记录 B')
  expect(drawer.querySelector('input')).toBeTruthy()
  fireEvent(drawer, Object.assign(new Event('animationend', { bubbles: true }), { animationName: 'leave' }))
  expect(document.querySelector('[data-slot="detail-drawer"]')).toBeNull()
})

it('leaves the arrow keys to scrolled content and to layers above it', () => {
  const next = vi.fn()
  const { rerender } = render(<DetailDrawer open onOpenChange={() => {}} title="详情" onNext={next}><p>正文</p></DetailDrawer>)
  const body = document.querySelector<HTMLElement>('[data-slot="detail-drawer-body"]')!
  body.style.overflowY = 'auto'
  body.focus()
  fireEvent.keyDown(body, { key: 'ArrowDown' })
  expect(next).toHaveBeenCalledTimes(1)
  Object.defineProperty(body, 'scrollHeight', { value: 900 })
  fireEvent.keyDown(body, { key: 'ArrowDown' })
  expect(next).toHaveBeenCalledTimes(1)
  screen.getByRole('button', { name: '关闭' }).focus()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  expect(next).toHaveBeenCalledTimes(2)
  rerender(<DetailDrawer open onOpenChange={() => {}} title="详情" onNext={next}>
    <ConfirmDangerDialog open onOpenChange={() => {}} title="删除？" impactSummary="1 项" onConfirm={() => {}} />
  </DetailDrawer>)
  fireEvent.keyDown(within(screen.getByRole('alertdialog')).getByRole('button', { name: '取消' }), { key: 'ArrowDown' })
  expect(next).toHaveBeenCalledTimes(2)
})

it('keeps an unsaved record open when a refresh drops it', () => {
  const view = (items: string[], dirty: boolean) => <RecordCollectionView items={items} getItemId={id => id} selectedId="A"
    getDetailProps={id => ({ title: `记录 ${id}`, dirty })} renderDetail={() => <input aria-label="备注" defaultValue="草稿" />} />
  const { rerender } = render(view(['A', 'B'], true))
  rerender(view(['B'], true))
  expect(title()).toBe('记录 A')
  expect(note().value).toBe('草稿')
  rerender(view(['B'], false))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('lets the batch bar leave for 120 ms without offering its actions', () => {
  vi.useFakeTimers()
  const original = window.getComputedStyle
  let animation = 'sw-batch-out'
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => new Proxy(original(element, pseudo), {
    get: (target, key) => key === 'animationName' ? animation : Reflect.get(target, key),
  }))
  try {
    const archive = vi.fn()
    const bar = (count: number) => <BatchActionBar selectedCount={count} onClear={() => {}}
      actions={count > 0 && <button onClick={archive}>归档</button>} />
    const element = () => document.querySelector<HTMLElement>('[data-slot="batch-action-bar"]')
    const { rerender } = render(bar(0))
    expect(element()).toBeNull()
    rerender(bar(2))
    expect(element()!.dataset.state).toBe('open')
    rerender(bar(0))
    expect(element()!.dataset.state).toBe('closed')
    expect(element()!.textContent).toContain('已选 2 项')
    expect(element()!.hasAttribute('inert')).toBe(true)
    expect(element()!.style.pointerEvents).toBe('none')
    expect(screen.queryByRole('button', { name: '归档' })).toBeNull()
    act(() => { vi.advanceTimersByTime(119) })
    // Selecting again turns it around, and the old timer must not remove it.
    rerender(bar(1))
    expect(element()!.dataset.state).toBe('open')
    expect(element()!.hasAttribute('inert')).toBe(false)
    act(() => { vi.advanceTimersByTime(500) })
    expect(screen.getByRole('button', { name: '归档' })).toBeTruthy()
    rerender(bar(0))
    act(() => { vi.advanceTimersByTime(120) })
    expect(element()).toBeNull()
    // Nothing to wait for where no animation applies.
    rerender(bar(1))
    animation = 'none'
    rerender(bar(0))
    expect(element()).toBeNull()
  } finally {
    vi.useRealTimers()
  }
})

it('clears with Escape whatever the bar says about the selection', () => {
  const clear = vi.fn()
  render(<BulkActionBar selectedCount={2} onClear={clear} selectedLabel={count => <b>{count} 条</b>} />)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(clear).toHaveBeenCalledOnce()
})

it('stays open when the press that reopens it falls into the closing animation', async () => {
  animateDrawer()
  const user = userEvent.setup()
  function Host() {
    const [open, setOpen] = React.useState(false)
    return <>
      {['第一', '第二'].map(name => <button key={name} onClick={() => setOpen(true)}>{name}</button>)}
      <DetailDrawer open={open} onOpenChange={setOpen} title="详情"><p>正文</p></DetailDrawer>
    </>
  }
  render(<Host />)
  const [first, second] = screen.getAllByRole('button')
  const drawer = () => document.querySelector<HTMLElement>('[data-slot="detail-drawer"]')
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 30)) })
  const finish = () => fireEvent(drawer()!, Object.assign(new Event('animationend', { bubbles: true }), { animationName: 'leave' }))
  await user.click(first!)
  await settle()
  await user.keyboard('{Escape}')
  expect(drawer()!.dataset.state).toBe('closed')
  await user.click(second!)
  await settle()
  expect(drawer()!.dataset.state).toBe('open')
  expect(drawer()!.contains(document.activeElement)).toBe(true)
  // A press from after the opening still closes it, and the focus goes to the latest opener.
  await user.click(document.querySelector('[data-slot="sheet-overlay"]')!)
  await settle()
  expect(drawer()!.dataset.state).toBe('closed')
  finish()
  await waitFor(() => expect(document.activeElement).toBe(second))
})

it('measures --sw-drawer-scrollbar-w immediately on first open (open: false -> true) with Portal mount and updates on resize/content changes', async () => {
  let clientWidth = 514
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset?.slot === 'detail-drawer-main' ? 520 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset?.slot === 'detail-drawer-main' ? clientWidth : 0
  })

  const { rerender } = render(
    <DetailDrawer open={false} onOpenChange={() => {}} title="首次打开抽屉" recordKey="rec-1">
      <p>初始正文</p>
    </DetailDrawer>,
  )
  expect(document.querySelector('[data-slot="detail-drawer-main"]')).toBeNull()

  rerender(
    <DetailDrawer open onOpenChange={() => {}} title="首次打开抽屉" recordKey="rec-1">
      <p>初始正文</p>
    </DetailDrawer>,
  )

  const main = document.querySelector<HTMLElement>('[data-slot="detail-drawer-main"]')!
  expect(main).toBeTruthy()
  expect(main.style.getPropertyValue('--sw-drawer-scrollbar-w')).toBe('6px')

  // Window resize recalculates scrollbar width
  clientWidth = 520
  fireEvent(window, new Event('resize'))
  expect(main.style.getPropertyValue('--sw-drawer-scrollbar-w')).toBe('0px')

  // Dynamic content mutation causing scrollbar to reappear recalculates scrollbar width
  clientWidth = 514
  rerender(
    <DetailDrawer open onOpenChange={() => {}} title="首次打开抽屉" recordKey="rec-1">
      <p>初始正文</p>
      <p>异步加载的评论列表</p>
    </DetailDrawer>,
  )
  await waitFor(() => {
    expect(main.style.getPropertyValue('--sw-drawer-scrollbar-w')).toBe('6px')
  })
})
