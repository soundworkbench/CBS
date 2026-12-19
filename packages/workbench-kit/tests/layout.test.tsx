// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  Button,
  DataCard,
  FacetFilterBar,
  PageHeader,
  PageTabs,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  WorkbenchDataCard,
  WorkbenchFacetFilterBar,
  WorkbenchPage,
  WorkbenchPageHeader,
  WorkbenchPageTabs,
  WorkbenchPagination,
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

it('exports all 5 canonical layout primitives and aliases identically across public entrypoints', () => {
  expect(patterns.WorkbenchPage).toBe(WorkbenchPage)
  expect(patterns.WorkbenchPageHeader).toBe(WorkbenchPageHeader)
  expect(patterns.PageHeader).toBe(WorkbenchPageHeader)
  expect(PageHeader).toBe(WorkbenchPageHeader)
  expect(patterns.WorkbenchPageTabs).toBe(WorkbenchPageTabs)
  expect(patterns.PageTabs).toBe(WorkbenchPageTabs)
  expect(PageTabs).toBe(WorkbenchPageTabs)
  expect(patterns.WorkbenchDataCard).toBe(WorkbenchDataCard)
  expect(patterns.DataCard).toBe(WorkbenchDataCard)
  expect(DataCard).toBe(WorkbenchDataCard)
  expect(patterns.WorkbenchFacetFilterBar).toBe(WorkbenchFacetFilterBar)
  expect(patterns.FacetFilterBar).toBe(WorkbenchFacetFilterBar)
  expect(FacetFilterBar).toBe(WorkbenchFacetFilterBar)
})

it('declares mandatory layout spacing tokens and primitive rules in composites.css', () => {
  const cssPath = path.resolve(__dirname, '../src/composites.css')
  const css = readFileSync(cssPath, 'utf8')
  expect(css).toContain('--sw-page-pad-y: 20px;')
  expect(css).toContain('--sw-page-pad-x: 24px;')
  expect(css).toContain('--sw-section-gap: 16px;')
  expect(css).toContain('--sw-tabs-gap: 14px;')
  expect(css).toContain('--sw-card-toolbar-pad-y: 14px;')
  expect(css).toContain('--sw-card-toolbar-pad-x: 16px;')
  expect(css).toContain('.sw-page')
  expect(css).toContain('.sw-page-tabs')
  expect(css).toContain('.sw-data-card')
  expect(css).toContain('.sw-data-card-toolbar')
  expect(css).toContain('.sw-facet-filter-bar')
})

it('removes double border and inner radius for tables nested inside WorkbenchDataCard while preserving standalone tables', () => {
  const compositesCss = readFileSync(path.resolve(__dirname, '../src/composites.css'), 'utf8')
  const contentCss = readFileSync(path.resolve(__dirname, '../src/content.css'), 'utf8')

  expect(compositesCss).toMatch(/&\s*\.sw-data-card\s*\{[^}]*overflow:\s*hidden;/s)
  expect(compositesCss).toMatch(
    /&\s*\.sw-data-card\s+\.sw-data-card-body\s+\.sw-table-frame\s*\{\s*border:\s*0;\s*border-radius:\s*0;\s*\}/s,
  )
  expect(contentCss).toMatch(/\.sw-table-frame\s*\{[^}]*overflow-x:\s*auto;/s)
  expect(contentCss).toMatch(/\.sw-table-frame\s*\{[^}]*border:\s*1px solid/s)
  expect(contentCss).toMatch(/\.sw-table-frame\s*\{[^}]*border-radius:/s)

  const { container } = render(
    <WorkbenchDataCard title="工程台账">
      <Table aria-label="工程台账表">
        <TableHeader>
          <TableRow>
            <TableHead>编号</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>ENG-001</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </WorkbenchDataCard>,
  )

  const nestedFrame = container.querySelector('.sw-data-card > .sw-data-card-body .sw-table-frame')
  expect(nestedFrame).toBeTruthy()
  expect(nestedFrame?.querySelector('table[aria-label="工程台账表"]')).toBeTruthy()
})

it('renders WorkbenchPage with sw-page outer wrapper, semantic tag and ref forwarding', () => {
  const ref = React.createRef<HTMLDivElement>()
  const { rerender } = render(
    <WorkbenchPage ref={ref} className="custom-page">
      <div>Section A</div>
    </WorkbenchPage>,
  )
  expect(ref.current).toBeInstanceOf(HTMLDivElement)
  expect(ref.current?.dataset.slot).toBe('workbench-page')
  expect(ref.current?.classList.contains('sw-page')).toBe(true)
  expect(ref.current?.classList.contains('custom-page')).toBe(true)

  rerender(
    <WorkbenchPage as="section" aria-label="主工作区">
      <div>Section B</div>
    </WorkbenchPage>,
  )
  const region = screen.getByRole('region', { name: '主工作区' })
  expect(region.tagName).toBe('SECTION')
  expect(region.classList.contains('sw-page')).toBe(true)
})

it('renders concise PageHeader with single primary CTA and zero inline pills by default', () => {
  render(
    <PageHeader
      title="交付项目"
      description="统一查看所有项目进度"
      primaryAction={<Button>新建项目</Button>}
    />,
  )
  const header = screen.getByRole('banner')
  expect(header.classList.contains('sw-page-header')).toBe(true)
  expect(screen.getByRole('heading', { name: '交付项目' })).toBeTruthy()
  expect(screen.getByText('统一查看所有项目进度')).toBeTruthy()
  expect(screen.getByRole('button', { name: '新建项目' })).toBeTruthy()
  expect(header.querySelector('[data-slot="badge"], [data-slot="status-pill"]')).toBeNull()
})

it('renders text-only zero-icon PageTabs with switching, optional counts, disabled state and content wrapper', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()
  function Harness() {
    const [tab, setTab] = React.useState<'active' | 'archived' | 'locked'>('active')
    return (
      <PageTabs
        label="视图切换"
        value={tab}
        onChange={next => {
          setTab(next)
          onChange(next)
        }}
        items={[
          { key: 'active', label: '进行中', count: 12 },
          { key: 'archived', label: '已归档' },
          { key: 'locked', label: '已锁定', disabled: true },
        ]}
      >
        <div>当前内容: {tab}</div>
      </PageTabs>
    )
  }

  const { container } = render(<Harness />)
  const root = container.querySelector('[data-slot="page-tabs"]')!
  expect(root.getAttribute('data-has-content')).toBe('true')

  const tablist = screen.getByRole('tablist', { name: '视图切换' })
  expect(tablist.querySelectorAll('svg')).toHaveLength(0)

  const activeTab = screen.getByRole('tab', { name: /进行中/ })
  const archivedTab = screen.getByRole('tab', { name: '已归档' })
  const lockedTab = screen.getByRole('tab', { name: '已锁定' })
  expect(activeTab.getAttribute('aria-selected')).toBe('true')
  expect(lockedTab.hasAttribute('disabled')).toBe(true)

  await user.click(archivedTab)
  expect(onChange).toHaveBeenCalledWith('archived')
  expect(archivedTab.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByText('当前内容: archived')).toBeTruthy()
})

it('renders DataCard with toolbar slot, body and bottom-right pagination footer slot', () => {
  const onPage = vi.fn()
  const { container } = render(
    <DataCard
      title="台账列表"
      actions={<Button size="sm" variant="outline">导出</Button>}
      toolbar={<div>筛选条</div>}
      footerSummary={<span>共 48 条</span>}
      pagination={
        <WorkbenchPagination
          label="分页"
          previous="上一页"
          next="下一页"
          offset={0}
          nextOffset={20}
          pageSize={20}
          total={48}
          onChange={onPage}
        />
      }
    >
      <div>表格主体</div>
    </DataCard>,
  )

  const card = container.querySelector('[data-slot="data-card"]')!
  expect(card.tagName).toBe('SECTION')
  expect(card.classList.contains('sw-data-card')).toBe(true)
  expect(container.querySelector('[data-slot="data-card-header"]')).toBeTruthy()
  expect(container.querySelector('[data-slot="data-card-toolbar"]')?.textContent).toBe('筛选条')
  expect(container.querySelector('[data-slot="data-card-body"]')?.textContent).toBe('表格主体')
  expect(container.querySelector('[data-slot="data-card-footer"]')?.textContent).toContain('共 48 条')
  const paginationSlot = container.querySelector('[data-slot="data-card-pagination"]')!
  expect(paginationSlot.querySelector('nav[aria-label="分页"]')).toBeTruthy()
})

it('renders FacetFilterBar with search, solid-1px multi-select facets, auto-reset and right-aligned actions', async () => {
  const user = userEvent.setup()
  const onReset = vi.fn()
  function FilterHarness() {
    const [search, setSearch] = React.useState('')
    const [status, setStatus] = React.useState<string[]>([])
    return (
      <FacetFilterBar
        aria-label="项目筛选"
        search={{
          'aria-label': '搜索项目',
          placeholder: '搜索名称…',
          value: search,
          onChange: event => setSearch(event.target.value),
        }}
        facets={[
          {
            key: 'status',
            title: '状态',
            value: status,
            onChange: setStatus,
            options: [
              { value: 'open', label: '进行中' },
              { value: 'done', label: '已完成' },
            ],
          },
        ]}
        onReset={() => {
          setSearch('')
          setStatus([])
          onReset()
        }}
        actions={<Button size="sm" variant="outline">显示列</Button>}
      />
    )
  }

  render(<FilterHarness />)
  const toolbar = screen.getByRole('toolbar', { name: '项目筛选' })
  expect(toolbar.dataset.slot).toBe('facet-filter-bar')
  expect(toolbar.querySelector('select')).toBeNull()
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()

  const statusTrigger = screen.getByRole('button', { name: '状态' })
  expect(statusTrigger.classList.contains('sw-facet-trigger')).toBe(true)

  await user.click(statusTrigger)
  await user.click(screen.getByRole('option', { name: '进行中' }))
  expect(statusTrigger.dataset.active).toBe('true')
  await user.keyboard('{Escape}')

  const resetBtn = screen.getByRole('button', { name: '重置' })
  await user.click(resetBtn)
  expect(onReset).toHaveBeenCalledOnce()
  expect(statusTrigger.dataset.active).toBe('false')
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  expect(screen.getByRole('button', { name: '显示列' })).toBeTruthy()
})
