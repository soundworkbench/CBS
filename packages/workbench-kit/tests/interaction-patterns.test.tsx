// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BatchActionBar,
  Button,
  ConfirmDangerDialog,
  DetailDrawer,
  EntityLink,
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

it('renders DetailDrawer Plan B ultra-light 40px chrome, independent full-width title, width tiers and keyboard navigation', async () => {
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
      footer={<Button size="sm">保存</Button>}
    >
      <input aria-label="评审意见" defaultValue="" />
    </DetailDrawer>,
  )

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
