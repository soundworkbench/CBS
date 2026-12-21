// @vitest-environment jsdom
import * as React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast as sonner } from 'sonner'
import { Layers } from 'lucide-react'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogTitle, AlertDialogTrigger, Badge, Button, Checkbox, Collapsible, CollapsibleContent, CollapsibleTrigger,
  Combobox, Dialog, DialogContent, DialogDescription,
  DialogTitle, DialogTrigger, ScrollArea, Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
  Separator, Sheet, SheetContent, SidebarMenuButton, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Textarea,
  WorkbenchDataTable, WorkbenchDataTableToolbar, WorkbenchPageHeader, WorkbenchPagination, WorkbenchStatCard, toast,
} from '../src'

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

it('round trips an empty filter and keeps the original form value without a native select', async () => {
  const user = userEvent.setup()
  function Filter() {
    const [value, setValue] = React.useState(':')
    return <form aria-label="筛选">
      <Select label="范围" name="scope" value={value} onValueChange={setValue}
        options={[{ value: '', label: '全部' }, { value: ':', label: '部分' }, { value: 'x', label: '不可用', disabled: true }]} />
    </form>
  }
  render(<Filter />)
  const trigger = screen.getByRole('combobox', { name: '范围' })
  await user.click(trigger)
  expect(screen.getByRole('option', { name: '不可用' }).getAttribute('aria-disabled')).toBe('true')
  await user.click(screen.getByRole('option', { name: '全部' }))
  expect(trigger.textContent).toBe('全部')
  expect(new FormData(document.forms[0]).get('scope')).toBe('')
  expect(document.querySelector('select')).toBeNull()
})

it('exposes compound selection, tabs and accessible form controls', async () => {
  const user = userEvent.setup()
  const check = vi.fn()
  render(<>
    <Select defaultValue="b">
      <SelectTrigger aria-label="项目"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="b">乙</SelectItem></SelectContent>
    </Select>
    <Tabs defaultValue="a">
      <TabsList aria-label="分类"><TabsTrigger value="a">甲</TabsTrigger></TabsList>
      <TabsContent value="a">明细</TabsContent>
    </Tabs>
    <Checkbox aria-label="选择" checked="indeterminate" onCheckedChange={check} />
    <Switch aria-label="开启" /><Textarea aria-label="详情" />
    <Separator decorative={false} /><ScrollArea>说明</ScrollArea>
  </>)
  expect(screen.getByRole('combobox').textContent).toBe('乙')
  expect(screen.getByRole('tab').getAttribute('aria-controls')).toBe(screen.getByRole('tabpanel').id)
  const checkbox = screen.getByRole('checkbox')
  expect(checkbox.getAttribute('aria-checked')).toBe('mixed')
  await user.click(checkbox)
  expect(check).toHaveBeenCalledWith(true)
  await user.click(screen.getByRole('switch'))
  expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('textbox', { name: '详情' }).tagName).toBe('TEXTAREA')
  expect(screen.getByRole('separator')).toBeTruthy()
  expect(screen.getByText('说明').closest('[data-slot="scroll-area"]')).toBeTruthy()
})

it('filters command options by label and commits with Enter', async () => {
  const user = userEvent.setup()
  const choose = vi.fn()
  render(<Combobox label="选择项目" onValueChange={choose}
    options={[{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Bravo' }]} />)
  await user.click(screen.getByRole('combobox'))
  const input = document.querySelector<HTMLInputElement>('[cmdk-input]')!
  await user.type(input, 'Bravo')
  expect(screen.queryByText('Alpha')).toBeNull()
  await user.keyboard('{Enter}')
  expect(choose).toHaveBeenCalledWith('b')
  expect(screen.queryByRole('listbox')).toBeNull()
})

it('names modal surfaces, restores focus and focuses the safe action in confirmations', async () => {
  const user = userEvent.setup()
  const commit = vi.fn()
  const view = render(<>
    <Dialog><DialogTrigger>打开</DialogTrigger><DialogContent>
      <DialogTitle>编辑</DialogTitle><DialogDescription>编辑详情</DialogDescription>
    </DialogContent></Dialog>
    <AlertDialog><AlertDialogTrigger>确认</AlertDialogTrigger><AlertDialogContent>
      <AlertDialogTitle>继续操作</AlertDialogTitle><AlertDialogDescription>确认保存</AlertDialogDescription>
      <AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction onClick={commit}>保存</AlertDialogAction>
    </AlertDialogContent></AlertDialog>
  </>)
  const opener = screen.getByText('打开')
  await user.click(opener)
  expect(screen.getByRole('dialog', { name: '编辑' })).toBeTruthy()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(document.activeElement).toBe(opener))
  await user.click(screen.getByText('确认'))
  expect(screen.getByRole('alertdialog', { name: '继续操作' })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByText('取消'))
  await user.keyboard('{Enter}')
  expect(commit).not.toHaveBeenCalled()
  view.rerender(<Sheet defaultOpen><SheetContent title="详情">内容</SheetContent></Sheet>)
  expect(screen.getByRole('dialog', { name: '详情' })).toBeTruthy()
})

it('drops routine cancellations while preserving failed responses and explicit feedback', () => {
  const report = vi.spyOn(sonner, 'error').mockReturnValue('notice')
  toast.error(new DOMException('aborted', 'AbortError'))
  toast.error('canceled')
  toast.error({ code: 'ERR_CANCELED' })
  expect(report).not.toHaveBeenCalled()
  toast.error({ message: 'canceled', response: { status: 500 } })
  toast.error('canceled', { showCanceled: true })
  expect(report).toHaveBeenCalledTimes(2)
  expect(report.mock.calls[0]?.[0]).toBe('操作失败，请稍后重试')
})

const data = [{ title: 'Beta', state: '关闭' }, { title: 'Alpha', state: '开启' }, { title: 'Gamma', state: '开启' }]
const columns = [{ accessorKey: 'title', header: '标题' }, { accessorKey: 'state', header: '状态' }]

it('searches, sorts, pages, facets and hides columns in the same table', async () => {
  const user = userEvent.setup()
  render(<WorkbenchDataTable label="列表" data={data} columns={columns} pageSize={1} facets={[{ key: 'state', label: '筛选状态' }]} />)
  const table = within(screen.getByRole('table', { name: '列表' }))
  expect(table.getByText('Beta')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '下一页' }))
  expect(table.getByText('Alpha')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'gamma' } })
  await waitFor(() => expect(table.getByText('Gamma')).toBeTruthy())
  await user.clear(screen.getByRole('searchbox'))
  await user.click(table.getByRole('button', { name: '标题' }))
  expect(table.getByText('Alpha')).toBeTruthy()
  expect(table.getByRole('columnheader', { name: '标题' }).getAttribute('aria-sort')).toBe('ascending')
  await user.click(screen.getByRole('button', { name: '筛选状态' }))
  await user.click(screen.getByRole('checkbox', { name: /关闭/ }))
  expect(table.getByText('Beta')).toBeTruthy()
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('button', { name: '显示列' }))
  await user.click(screen.getByRole('checkbox', { name: '状态' }))
  expect(table.getAllByRole('columnheader')).toHaveLength(1)
})

it('keeps server pages intact and replaces stale rows during loading, errors and empty results', () => {
  const retry = vi.fn()
  const props = { label: '列表', rows: data, rowKey: (row: typeof data[number]) => row.title,
    columns: [{ key: 'title', header: '标题', cell: (row: typeof data[number]) => row.title }],
    pagination: <span>外部分页</span>, pageSize: 1 }
  const view = render(<WorkbenchDataTable {...props} />)
  expect(screen.getAllByRole('cell')).toHaveLength(3)
  expect(screen.queryByRole('searchbox')).toBeNull()
  view.rerender(<WorkbenchDataTable {...props} loading />)
  expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('true')
  expect(screen.queryByText('Alpha')).toBeNull()
  view.rerender(<WorkbenchDataTable {...props} error="读取失败" onRetry={retry} />)
  fireEvent.click(within(screen.getByRole('alert')).getByText('重试'))
  expect(retry).toHaveBeenCalledOnce()
  view.rerender(<WorkbenchDataTable {...props} rows={[]} />)
  expect(screen.getByRole('status').textContent).toBe('暂无数据')
})

it('forwards refs on Collapsible and merges refs, styles and event handlers on SidebarMenuButton asChild', () => {
  const outerRef = React.createRef<HTMLButtonElement>()
  const innerRef = React.createRef<HTMLAnchorElement>()
  const collapsibleRef = React.createRef<HTMLDivElement>()
  const triggerRef = React.createRef<HTMLButtonElement>()
  const events: string[] = []
  render(<>
    <Collapsible ref={collapsibleRef} defaultOpen>
      <CollapsibleTrigger ref={triggerRef}>展开</CollapsibleTrigger>
      <CollapsibleContent>内容</CollapsibleContent>
    </Collapsible>
    <SidebarMenuButton
      ref={outerRef}
      asChild
      style={{ color: 'red' }}
      onFocus={() => events.push('outer:focus')}
      onMouseEnter={() => events.push('outer:enter')}
    >
      <a
        ref={innerRef}
        href="/demo"
        style={{ fontWeight: 600 }}
        onFocus={() => events.push('inner:focus')}
        onMouseEnter={() => events.push('inner:enter')}
      >
        入口
      </a>
    </SidebarMenuButton>
  </>)
  expect(collapsibleRef.current).toBeInstanceOf(HTMLDivElement)
  expect(triggerRef.current).toBeInstanceOf(HTMLButtonElement)
  expect(outerRef.current).toBe(innerRef.current)
  expect(innerRef.current?.style.color).toBe('red')
  expect(innerRef.current?.style.fontWeight).toBe('600')
  fireEvent.focus(innerRef.current!)
  fireEvent.mouseEnter(innerRef.current!)
  expect(events).toEqual(['inner:focus', 'outer:focus', 'inner:enter', 'outer:enter'])
})

it('renders standardized WorkbenchPageHeader and WorkbenchDataTableToolbar with optional footer summary and pagination', () => {
  const onSearch = vi.fn()
  render(<>
    <WorkbenchPageHeader
      eyebrow="经营概览"
      title="项目列表"
      badge={<Badge variant="secondary">进行中</Badge>}
      description="统一页头规范"
      actions={<Button>新建项目</Button>}
    />
    <WorkbenchDataTableToolbar
      search={{ 'aria-label': '搜索项目', placeholder: '搜索名称…', value: '', onChange: onSearch }}
      filters={<Button variant="outline">状态筛选</Button>}
      actions={<Button>导出</Button>}
      summary={<span>共 42 条</span>}
      pagination={<span>第 1 / 5 页</span>}
    />
  </>)
  expect(screen.getByText('经营概览')).toBeTruthy()
  expect(screen.getByRole('heading', { name: '项目列表' })).toBeTruthy()
  expect(screen.getByText('进行中')).toBeTruthy()
  expect(screen.getByRole('button', { name: '新建项目' })).toBeTruthy()
  expect(screen.getByRole('searchbox', { name: '搜索项目' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '状态筛选' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '导出' })).toBeTruthy()
  expect(screen.getByText('共 42 条')).toBeTruthy()
  expect(screen.getByText('第 1 / 5 页')).toBeTruthy()
})

it('supports official Button 5-step sizes, 6 semantic variants, and unified rounded-md micro-Badge', () => {
  const sizes = [
    ['sm', 'h-8'],
    ['default', 'h-9'],
    ['lg', 'h-10'],
    ['icon', 'size-9'],
    ['icon-sm', 'size-8'],
  ] as const
  const variants = ['default', 'secondary', 'outline', 'ghost', 'destructive', 'link'] as const

  render(<>
    {sizes.map(([size]) => <Button key={size} size={size}>size-{size}</Button>)}
    {variants.map((variant) => <Button key={variant} variant={variant}>variant-{variant}</Button>)}
    <Badge data-testid="std-badge">标签</Badge>
  </>)

  for (const [size, expectedClass] of sizes) {
    const btn = screen.getByRole('button', { name: `size-${size}` })
    expect(btn.getAttribute('data-size')).toBe(size)
    expect(btn.className).toContain(expectedClass)
    expect(btn.className).toContain('rounded-md')
  }
  for (const variant of variants) {
    const btn = screen.getByRole('button', { name: `variant-${variant}` })
    expect(btn.getAttribute('data-variant')).toBe(variant)
    expect(btn.className).toContain('rounded-md')
  }

  const badge = screen.getByTestId('std-badge')
  expect(badge.className).toContain('h-5')
  expect(badge.className).toContain('px-2')
  expect(badge.className).toContain('rounded-md')
  expect(badge.className).toContain('text-xs')
  expect(badge.className).toContain('whitespace-nowrap')
})

it('auto-hides WorkbenchPagination when totalPages <= 1 and !hasNext, while allowing alwaysShow', () => {
  const onChange = vi.fn()
  const view = render(
    <WorkbenchPagination
      label="单页分页"
      previous="上一页"
      next="下一页"
      offset={0}
      nextOffset={null}
      pageSize={10}
      total={3}
      onChange={onChange}
    />,
  )
  expect(screen.queryByRole('navigation', { name: '单页分页' })).toBeNull()

  // Explicit alwaysShow renders even on single page.
  view.rerender(
    <WorkbenchPagination
      label="单页分页"
      previous="上一页"
      next="下一页"
      offset={0}
      nextOffset={null}
      pageSize={10}
      total={3}
      alwaysShow
      onChange={onChange}
    />,
  )
  expect(screen.getByRole('navigation', { name: '单页分页' })).toBeTruthy()

  // Multi-page (hasNext = true) renders automatically.
  view.rerender(
    <WorkbenchPagination
      label="多页分页"
      previous="上一页"
      next="下一页"
      offset={0}
      nextOffset={10}
      pageSize={10}
      onChange={onChange}
    />,
  )
  expect(screen.getByRole('navigation', { name: '多页分页' })).toBeTruthy()

  // WorkbenchDataTable with <= pageSize rows hides pagination automatically.
  view.rerender(<WorkbenchDataTable label="小表" data={data} columns={columns} pageSize={10} />)
  expect(screen.queryByRole('navigation', { name: '分页' })).toBeNull()
})

it('supports interactive and active states on WorkbenchStatCard with click and keyboard access', async () => {
  const user = userEvent.setup()
  const onSelect = vi.fn()
  const view = render(<>
    <WorkbenchStatCard label="静态指标" value={12} icon={Layers} />
    <WorkbenchStatCard label="可筛选指标" value={48} icon={Layers} interactive active onClick={onSelect} />
  </>)

  const staticCard = screen.getByText('静态指标').closest('[data-slot="card"]')!
  expect(staticCard.tagName).toBe('DIV')
  expect(staticCard.getAttribute('data-interactive')).toBeNull()

  const interactiveCard = screen.getByRole('button', { name: /可筛选指标/ })
  expect(interactiveCard.getAttribute('data-interactive')).toBe('true')
  expect(interactiveCard.getAttribute('data-active')).toBe('true')
  expect(interactiveCard.getAttribute('aria-pressed')).toBe('true')

  await user.click(interactiveCard)
  expect(onSelect).toHaveBeenCalledTimes(1)

  interactiveCard.focus()
  await user.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledTimes(2)

  view.rerender(<WorkbenchStatCard label="可筛选指标" value={48} icon={Layers} interactive active={false} onClick={onSelect} />)
  expect(screen.getByRole('button', { name: /可筛选指标/ }).getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByRole('button', { name: /可筛选指标/ }).getAttribute('data-active')).toBeNull()
})

it('associates select validation feedback with the visible trigger', () => {
  render(<>
    <Select label="类别" name="kind" value="" onValueChange={vi.fn()} options={[]}
      aria-invalid aria-describedby="kind-help" />
    <span id="kind-help">请选择类别</span>
  </>)
  const trigger = screen.getByRole('combobox', { name: '类别' })
  expect(trigger.getAttribute('aria-invalid')).toBe('true')
  expect(trigger.getAttribute('aria-describedby')).toBe('kind-help')
})
