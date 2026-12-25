// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Lab } from '../lab/Lab'
import { groups, pageDef } from '../lab/navigation'

let lastLabGridProps: any = null

function installLabAgGridMock() {
  lastLabGridProps = null

  const AgGridReact = (props: any) => {
    lastLabGridProps = props
    const [selectedSet, setSelectedSet] = React.useState<Set<string>>(() => new Set())
    const selectedSetRef = React.useRef(selectedSet)
    selectedSetRef.current = selectedSet
    const rowDataRef = React.useRef<any[]>(props.rowData ?? [])
    rowDataRef.current = props.rowData ?? []

    const getId = (row: any, index: number) => (props.getRowId ? props.getRowId({ data: row }) : String(index))

    const apiRef = React.useRef<any>(null)
    if (!apiRef.current) {
      apiRef.current = {
        isDestroyed: () => false,
        redrawRows: () => {},
        setFocusedCell: () => {},
        ensureIndexVisible: () => {},
        exportDataAsCsv: () => {},
        setColumnsVisible: () => {},
        setColumnsPinned: () => {},
        resetColumnState: () => {},
        getFilterModel: () => ({}),
        setFilterModel: () => {},
        onFilterChanged: () => {},
        forEachNode: (cb: (node: any) => void) => {
          rowDataRef.current.forEach((row, idx) => {
            const id = getId(row, idx)
            cb({
              data: row,
              rowPinned: null,
              isSelected: () => selectedSetRef.current.has(id),
              setSelected: (next: boolean) => {
                setSelectedSet(prev => {
                  const copy = new Set(prev)
                  if (next) copy.add(id)
                  else copy.delete(id)
                  selectedSetRef.current = copy
                  return copy
                })
              },
            })
          })
        },
        forEachNodeAfterFilterAndSort: (cb: (node: any) => void) => {
          rowDataRef.current.forEach(row => cb({ data: row, rowPinned: null }))
        },
        getSelectedRows: () =>
          rowDataRef.current.filter((row, idx) => selectedSetRef.current.has(getId(row, idx))),
        getColumnState: () => [],
      }
    }

    const readyCalled = React.useRef(false)
    React.useEffect(() => {
      if (!readyCalled.current) {
        readyCalled.current = true
        props.onGridReady?.({ api: apiRef.current })
      }
    }, [])

    const selectable = Boolean(props.rowSelection)
    const rows: any[] = props.rowData ?? []
    const pinnedBottom: any[] = props.pinnedBottomRowData ?? []
    const selectableIds = rows.map((row, idx) => getId(row, idx))
    const allChecked = selectableIds.length > 0 && selectableIds.every(id => selectedSet.has(id))
    const someChecked = selectableIds.some(id => selectedSet.has(id))

    const toggleRow = (id: string) => {
      const next = new Set(selectedSetRef.current)
      if (!next.delete(id)) next.add(id)
      selectedSetRef.current = next
      setSelectedSet(next)
      props.onSelectionChanged?.({ api: apiRef.current })
    }

    const toggleAll = () => {
      const next = allChecked ? new Set<string>() : new Set(selectableIds)
      selectedSetRef.current = next
      setSelectedSet(next)
      props.onSelectionChanged?.({ api: apiRef.current })
    }

    const renderRow = (row: any, idx: number, pinned: 'bottom' | null) => {
      const id = getId(row, idx)
      const rowNode = { rowPinned: pinned }
      const isTreeRow = typeof row?.depth === 'number'
      return (
        <div
          key={`${pinned ?? 'body'}-${id}`}
          role="row"
          aria-level={isTreeRow ? row.depth + 1 : undefined}
          data-row-id={id}
          data-pinned={pinned ?? undefined}
          onClick={event => props.onRowClicked?.({ data: row, node: rowNode, event: { target: event.target } })}
        >
          {selectable && !pinned && (
            <div role="gridcell">
              <input
                type="checkbox"
                aria-label={`选择${row.title ?? row.name ?? id}`}
                checked={selectedSet.has(id)}
                onChange={() => toggleRow(id)}
              />
            </div>
          )}
          {(props.columnDefs ?? []).map((col: any) => (
            <div key={col.colId} role="gridcell" col-id={col.colId}>
              {col.cellRenderer
                ? col.cellRenderer({ data: row, value: row?.[col.colId], node: rowNode })
                : String(row?.[col.colId] ?? '')}
            </div>
          ))}
        </div>
      )
    }

    return (
      <div role="grid" data-testid="lab-ag-grid">
        <div role="row">
          {selectable && (
            <div role="columnheader">
              <input
                type="checkbox"
                aria-label="全选本页"
                checked={allChecked}
                aria-checked={allChecked ? 'true' : someChecked ? 'mixed' : 'false'}
                onChange={toggleAll}
              />
            </div>
          )}
          {(props.columnDefs ?? []).map((col: any) => (
            <div key={col.colId} role="columnheader">{col.headerName}</div>
          ))}
        </div>
        {rows.map((row, idx) => renderRow(row, idx, null))}
        {pinnedBottom.map((row, idx) => renderRow(row, idx, 'bottom'))}
      </div>
    )
  }

  const community = {
    AllCommunityModule: {},
    themeQuartz: { withParams: (params: object) => params },
  }
  vi.stubGlobal('requirejs', ([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact } : community))
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  installLabAgGridMock()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
  const root = document.documentElement
  root.classList.remove('dark')
  delete root.dataset.theme
  delete root.dataset.density
})

function openLab(query: string) {
  history.replaceState(null, '', '/kit-lab/?' + query)
  render(<Lab />)
}

const nav = () => within(screen.getByRole('navigation', { name: '设计系统' }))
const params = () => Object.fromEntries(new URLSearchParams(location.search))
const go = (name: string) => {
  const existing = nav().queryByRole('link', { name })
  if (existing) {
    fireEvent.click(existing)
    return
  }
  const targetGroup = groups.find(g => g.pages.some(key => pageDef(key).label === name))!
  fireEvent.click(nav().getByRole('tab', { name: targetGroup.label }))
  const link = nav().getByRole('link', { name })
  if (link.getAttribute('aria-current') !== 'page') fireEvent.click(link)
}

it('opens and dismisses the foundation overlays and updates StageStepper and TimelineList', () => {
  render(<Lab />)
  expect(location.pathname).toBe('/')
  for (const [trigger, role, close] of [
    ['打开弹窗', 'dialog', '知道了'], ['重置表单', 'alertdialog', '取消'], ['打开右侧抽屉', 'dialog', '关闭'],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: trigger }))
    fireEvent.click(within(screen.getByRole(role)).getByRole('button', { name: close }))
    expect(screen.queryByRole(role)).toBeNull()
  }
  const stepper = screen.getByRole('navigation', { name: '项目阶段' })
  expect(stepper.querySelector('[aria-current="step"]')?.textContent).toContain('试产交付')
  fireEvent.click(within(stepper).getByText('批量验收'))
  expect(stepper.querySelector('[aria-current="step"]')?.textContent).toContain('批量验收')
  const timeline = within(screen.getByRole('list', { name: '里程碑记录' }))
  expect(timeline.getAllByRole('listitem')).toHaveLength(3)
  expect(timeline.getByText(/样机达到精度要求/)).toBeTruthy()
})

it('navigates the filtered ledger in the drawer and keeps results in card mode', async () => {
  openLab('page=sample-a')
  const grid = await screen.findByRole('grid')
  // 1 header + 8 page rows + 1 pinned bottom summary row = 10
  expect(within(grid).getAllByRole('row')).toHaveLength(10)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '光学组' } })
  // 1 header + 3 matched rows + 1 pinned bottom summary row = 5
  expect(within(grid).getAllByRole('row')).toHaveLength(5)
  fireEvent.click(screen.getByText('激光测距模块'))
  const drawer = within(screen.getByRole('dialog'))
  expect(drawer.getByText('RD-101')).toBeTruthy()
  expect(drawer.getByText('关联单据')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(drawer.getByText('RD-104')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowUp' })
  expect(drawer.getByText('RD-101')).toBeTruthy()
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(screen.getAllByRole('button', { name: /RD-/ })).toHaveLength(3)
  fireEvent.click(screen.getByText('光谱采集终端'))
  expect(within(screen.getByRole('dialog')).getByText('RD-110')).toBeTruthy()
})

it('switches seamlessly across all five modes on the same dataset in 数据视图', async () => {
  openLab('page=collection')
  // 1. List mode (default AG Grid v37, no dual-engine toggle)
  expect(screen.getByRole('radio', { name: '列表视图', checked: true })).toBeTruthy()
  expect(screen.queryByRole('radio', { name: '原生表格' })).toBeNull()
  expect(screen.getByRole('button', { name: '列筛选行' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '导出 CSV' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '列设置' })).toBeTruthy()
  const listGrid = await screen.findByRole('grid')
  expect(within(listGrid).getAllByRole('row')).toHaveLength(10)

  // 2. Tree mode: AG Grid tree hierarchy, aggregation, diff badges, empty group filter
  fireEvent.click(screen.getByRole('radio', { name: '树表视图' }))
  expect(params().view).toBe('tree')
  const treeRegion = await screen.findByRole('region', { name: '研发项目树表' })
  const tree = await within(treeRegion).findByRole('grid')
  expect(tree.querySelectorAll('[data-diff]')).toHaveLength(2)
  const opticsRow = within(tree).getByText('光学组').closest('[role="row"]') as HTMLElement
  expect(within(opticsRow).getByText('106.0')).toBeTruthy()
  expect(within(opticsRow).getByText('16')).toBeTruthy()
  expect(within(tree).getByText('声学组')).toBeTruthy()
  fireEvent.click(screen.getByRole('switch', { name: '隐藏空分组' }))
  expect(within(tree).queryByText('声学组')).toBeNull()

  // 3. Board mode: move a project to another column and recalculate budget summary
  fireEvent.click(screen.getByRole('radio', { name: '看板视图' }))
  expect(params().view).toBe('board')
  const reviewCol = () => within(screen.getByRole('region', { name: '待评审' }))
  const activeCol = () => within(screen.getByRole('region', { name: '进行中' }))
  expect(reviewCol().getByText('微压差变送器')).toBeTruthy()
  fireEvent.click(reviewCol().getAllByText('推进状态')[0]!)
  expect(reviewCol().queryByText('微压差变送器')).toBeNull()
  expect(activeCol().getByText('微压差变送器')).toBeTruthy()

  // 4. Gantt mode: lazy-loaded GanttTimeline with critical path and drawer
  fireEvent.click(screen.getByRole('radio', { name: '甘特图视图' }))
  expect(params().view).toBe('gantt')
  const gantt = await screen.findByRole('region', { name: '研发项目排期' })
  expect(gantt.querySelectorAll('[data-slot="gantt-bar"]')).toHaveLength(10)
  expect(gantt.querySelectorAll('[data-slot="gantt-dependency"]').length).toBeGreaterThan(0)
  fireEvent.click(within(gantt).getByRole('switch', { name: '关键路径' }))
  expect(gantt.querySelectorAll('[data-critical="true"]').length).toBeGreaterThan(0)
  const task = within(gantt).getByRole('button', { name: /激光测距模块/ })
  fireEvent.click(task.querySelector('[data-slot="gantt-bar"]')!)
  expect(screen.getByRole('dialog', { name: '激光测距模块' })).toBeTruthy()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))

  // 5. Card mode
  fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(params().view).toBe('card')
  expect(screen.getByRole('list', { name: '项目卡片' })).toBeTruthy()
})

it('renders a collapsible four-level blueprint alongside RelationGraph in 关系与蓝图', () => {
  openLab('page=blueprint')
  expect(params().page).toBe('relations')
  expect(screen.getByRole('region', { name: '产品与模组关系' })).toBeTruthy()
  expect(screen.getByText('订单拆分').closest('[aria-level]')?.getAttribute('aria-level')).toBe('4')
  fireEvent.click(screen.getByRole('button', { name: '收起 批次排期' }))
  expect(screen.queryByText('订单拆分')).toBeNull()
})

it('shows delivery matrix and comparison matrix together in 指标与对比', () => {
  openLab('page=sample-c&theme=dark&density=compact')
  const matrix = screen.getByRole('table', { name: '交付与良率' })
  const table = within(matrix)
  expect(screen.getByRole('table', { name: '各产品线交付量' }).compareDocumentPosition(matrix)
    & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(table.getAllByRole('rowheader')).toHaveLength(4)
  expect(table.getAllByRole('columnheader')).toHaveLength(6)
  expect(table.getAllByRole('button')).toHaveLength(24)
  const note = within(matrix.closest('section')!).getByRole('status')
  fireEvent.click(table.getByRole('button', { name: /温度校准.*3月/ }))
  expect(table.getByRole('button', { pressed: true }).textContent).toBe('20 台 · 95.5%')
  expect(note.textContent).toBe('温度校准 3月交付 20 台，占当月交付量的 21.3%，良率 95.5%。')
  fireEvent.click(table.getByRole('button', { name: /光学测量.*6月/ }))
  expect(table.getByRole('button', { pressed: true }).textContent).toBe('40 台 · 99.2%')
  expect(note.textContent).toBe('光学测量 6月交付 40 台，占当月交付量的 35.1%，良率 99.2%。')

  // ComparisonMatrix is integrated on the same page.
  const comparison = within(screen.getByRole('table', { name: '方案参数对比' }))
  expect(comparison.getByText('连接方式')).toBeTruthy()
  fireEvent.click(screen.getByRole('switch', { name: '仅看差异项' }))
  expect(comparison.queryByText('连接方式')).toBeNull()
})

it('announces ledger counts and keeps the project drawer reachable from the keyboard after filtering', async () => {
  const user = userEvent.setup()
  openLab('page=sample-a&theme=dark&density=compact')
  await screen.findByRole('grid')
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: 'rd-101' } })
  expect(screen.getByRole('status').textContent).toBe('筛选出 1 / 10 条')
  const project = screen.getByRole('button', { name: '激光测距模块' })
  expect(project.getAttribute('aria-haspopup')).toBe('dialog')
  project.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('dialog', { name: '激光测距模块' })).toBeTruthy()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).toBeNull()
  await user.click(screen.getByRole('button', { name: '重置' }))
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(screen.getByText('RD-102'))
  expect(screen.getByRole('dialog', { name: '微压差变送器' })).toBeTruthy()
})

it('keeps the live field description connected when the project code becomes valid', () => {
  openLab('page=foundation')
  const field = screen.getByRole('textbox', { name: '项目编号' })
  const help = document.getElementById(field.getAttribute('aria-describedby')!)
  expect(field.getAttribute('aria-invalid')).toBe('true')
  expect(help?.textContent).toContain('RD-101')
  fireEvent.change(field, { target: { value: 'RD-101' } })
  expect(field.getAttribute('aria-invalid')).toBe('false')
  expect(help?.textContent).toBe('编号格式正确')
})

it('limits ledger bulk actions to matching rows and clears selection on Escape or filter changes', async () => {
  openLab('page=sample-a')
  const grid = await screen.findByRole('grid')
  const all = within(grid).getByRole('checkbox', { name: '全选本页' })
  fireEvent.click(within(grid).getByRole('checkbox', { name: '选择激光测距模块' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(all.getAttribute('aria-checked')).toBe('mixed')
  fireEvent.click(within(grid).getByRole('checkbox', { name: '选择微压差变送器' }))
  expect(screen.getByText('已选 2 项')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(all.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(all)
  expect(screen.getByText('已选 8 项')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '传感组' } })
  expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('筛选出 3 / 10 条')
  fireEvent.click(within(grid).getByRole('checkbox', { name: '全选本页' }))
  fireEvent.click(screen.getByRole('button', { name: '关注' }))
  fireEvent.click(screen.getByRole('button', { name: '重置' }))
  expect(screen.getAllByRole('img', { name: '已关注' })).toHaveLength(2)
  fireEvent.click(within(grid).getByRole('checkbox', { name: '全选本页' }))
  fireEvent.click(screen.getByRole('button', { name: '取消关注' }))
  expect(screen.queryByRole('img', { name: '已关注' })).toBeNull()
})

it('uses the same delivery scale in both charts and aligns the totals with all numeric columns', () => {
  openLab('page=sample-c')
  const chart = screen.getByRole('img', { name: '月度交付量' })
  const ticks = () => Array.from(chart.querySelectorAll('[data-slot="chart-grid"] text'), el => el.textContent)
  expect(ticks()).toEqual(['0', '40', '80', '120'])
  fireEvent.click(screen.getByRole('tab', { name: '折线' }))
  expect(chart.querySelectorAll('polyline')).toHaveLength(2)
  expect(ticks()).toEqual(['0', '40', '80', '120'])
  const table = screen.getByRole<HTMLTableElement>('table', { name: '各产品线交付量' })
  expect(table.rows.length).toBe(6)
  for (const row of Array.from(table.rows)) {
    expect(Array.from(row.cells).slice(1, 4).map(cell => cell.align)).toEqual(['right', 'right', 'right'])
  }
  expect(Array.from(table.tFoot!.rows[0]!.cells, cell => cell.textContent)).toEqual(['合计', '120', '114', '95.0%', '差 6 台'])
})

it('adds and removes local files in the foundation example', () => {
  openLab('page=foundation')
  const file = new File(['report'], '验证说明.pdf')
  fireEvent.change(screen.getByLabelText('选择附件'), { target: { files: [file] } })
  expect(screen.getByText(file.name)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '移除 验证说明.pdf' }))
  expect(screen.queryByText(file.name)).toBeNull()
  expect(screen.getByText('精度验证报告.pdf')).toBeTruthy()
})

it('opens the ledger detail link and keeps changes, mentions and drafts scoped to each project', async () => {
  const user = userEvent.setup()
  openLab('page=sample-a&drawer=open&theme=dark&density=compact')
  const drawer = within(screen.getByRole('dialog', { name: '激光测距模块' }))
  const properties = within(drawer.getByRole('region', { name: '项目属性' }))
  expect(properties.getByText('RD-101')).toBeTruthy()
  await user.click(properties.getByRole('button', { name: '复制项目编号' }))
  expect(await navigator.clipboard.readText()).toBe('RD-101')
  expect(properties.getByText('已复制')).toBeTruthy()
  expect(drawer.getByText('RD-101-02')).toBeTruthy()
  const changes = within(drawer.getByRole('region', { name: '字段变更' }))
  expect(changes.getByText('量程 30 m')).toBeTruthy()
  expect(changes.getByText('量程 50 m')).toBeTruthy()
  expect(changes.getByText('2026-06-03')).toBeTruthy()
  expect(drawer.getByText('回复 @林清')).toBeTruthy()
  const input = drawer.getByRole<HTMLTextAreaElement>('textbox', { name: '评论输入框' })
  await user.type(input, '@')
  await user.keyboard('{ArrowDown}')
  expect(drawer.getByRole('option', { selected: true }).textContent).toContain('陈默')
  await user.keyboard('{ArrowUp}{Enter}')
  expect(input.value).toBe('@林清 ')
  await user.type(input, '已复核')
  await user.click(drawer.getByRole('button', { name: '发送评论' }))
  expect(input.value).toBe('')
  expect(drawer.getByText('已复核').textContent).toBe('@林清 已复核')
  fireEvent.change(input, { target: { value: '待补充' } })
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(drawer.getByText('RD-102')).toBeTruthy()
  expect(drawer.queryByText('已复核')).toBeNull()
  expect(drawer.getByRole<HTMLTextAreaElement>('textbox').value).toBe('')
  fireEvent.keyDown(window, { key: 'ArrowUp' })
  expect(drawer.getByText('已复核')).toBeTruthy()
  expect(drawer.getByRole<HTMLTextAreaElement>('textbox').value).toBe('待补充')
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  expect(location.search).not.toContain('drawer=')
  expect(location.search).toContain('theme=dark')
  expect(location.search).toContain('density=compact')
})

it('opens eight illustrated instruments from the card link and preserves the full filtered ledger', async () => {
  openLab('page=sample-a&view=card&theme=dark&density=compact')
  expect(screen.getByRole('radio', { name: '卡片视图', checked: true })).toBeTruthy()
  const catalog = screen.getByRole('list', { name: '项目卡片' })
  const cards = within(catalog).getAllByRole('article')
  expect(cards).toHaveLength(8)
  const images = cards.map(card => {
    expect(card.querySelector('[data-slot="visual-thumbnail-media"] [data-slot="status-pill"]')?.textContent)
      .toMatch(/^(进行中|待评审|已完成|已暂停)$/)
    expect(card.querySelector('[data-slot="visual-thumbnail-subtitle"]')).toBeNull()
    expect(card.querySelector('[data-slot="visual-thumbnail-summary"]')).toBeNull()
    expect(card.textContent?.match(/RD-\d+/g)).toHaveLength(1)
    const src = within(card).getByRole('img').getAttribute('src')!
    expect(src.startsWith('data:image/svg+xml,')).toBe(true)
    const svg = new DOMParser().parseFromString(decodeURIComponent(src.split(',')[1]!), 'image/svg+xml')
    expect(svg.documentElement.localName).toBe('svg')
    expect(svg.querySelector('image, script, [href]')).toBeNull()
    return src
  })
  expect(new Set(images).size).toBe(8)
  fireEvent.click(within(cards[0]!).getByRole('button', { name: /打开 RD-101/ }))
  const drawer = within(screen.getByRole('dialog', { name: '激光测距模块' }))
  expect(drawer.getByRole('region', { name: '项目属性' })).toBeTruthy()
  expect(drawer.getByRole('region', { name: '字段变更' })).toBeTruthy()
  expect(drawer.getByRole('textbox', { name: '评论输入框' })).toBeTruthy()
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(within(catalog).getAllByRole('article')).toHaveLength(2)
  expect(screen.getByText('光谱采集终端')).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '光学组' } })
  expect(within(catalog).getAllByRole('article')).toHaveLength(3)
  expect(screen.queryByRole('navigation', { name: '项目分页' })).toBeNull()
  fireEvent.click(screen.getByRole('radio', { name: '列表视图' }))
  expect(location.search).not.toContain('view=')
  const listGrid = await screen.findByRole('grid')
  // 1 header + 3 optical rows + 1 pinned bottom summary row = 5
  expect(within(listGrid).getAllByRole('row')).toHaveLength(5)
  fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(location.search).toContain('view=card')
  expect(location.search).toContain('theme=dark')
})

it('edits a single instrument locally and reflects the change on its card and list row', async () => {
  openLab('page=sample-a&view=card')
  fireEvent.click(screen.getByRole('button', { name: '编辑激光测距模块' }))
  const drawer = within(screen.getByRole('dialog'))
  fireEvent.change(drawer.getByRole('textbox', { name: '关键指标' }), { target: { value: '量程 80 m' } })
  fireEvent.click(drawer.getByRole('button', { name: '保存指标' }))
  expect(drawer.getByRole('region', { name: '字段变更' }).textContent).toContain('量程 80 m')
  fireEvent.click(drawer.getByRole('button', { name: '关闭' }))
  expect(screen.getByText('量程 80 m').closest('article')?.dataset.assetId).toBe('RD-101')
  fireEvent.click(screen.getByRole('radio', { name: '列表视图' }))
  await screen.findByRole('grid')
  expect(screen.getByText('量程 80 m').closest('[role="row"]')?.textContent).toContain('RD-101')
})

it('pages through pending groups and confirms only the quantified group', () => {
  openLab('page=foundation&theme=dark')
  const pendingNav = within(screen.getByRole('navigation', { name: '待办分页' }))
  fireEvent.click(pendingNav.getByRole('button', { name: '2' }))
  expect(pendingNav.getByRole('button', { current: 'page' }).textContent).toBe('2')
  expect(screen.getByRole('link', { name: /待确认的样机参数.*09:20/ })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '清除提醒' }))
  const dialog = within(screen.getByRole('alertdialog'))
  expect(dialog.getByRole('note').textContent).toContain('2 项提醒')
  fireEvent.click(dialog.getByRole('button', { name: '清除 2 项' }))
  expect(screen.queryByRole('alertdialog')).toBeNull()
  fireEvent.click(pendingNav.getByRole('button', { name: '下一页' }))
  expect(screen.getByRole('link', { name: /待补充的试产记录/ })).toBeTruthy()
})

it('validates monthly targets and recalculates the quarter in 明细录入', () => {
  openLab('page=lines')
  const table = screen.getByRole('table', { name: '月度交付目标' })
  const row = within(within(table).getByText('光学测量').closest('tr')!)
  expect(row.getByText('126')).toBeTruthy()
  fireEvent.click(row.getByText('40'))
  const input = row.getByRole('spinbutton')
  fireEvent.change(input, { target: { value: '-3' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(row.getByRole('alert').textContent).toBe('请输入非负整数')
  expect(row.getByText('126')).toBeTruthy()
  fireEvent.change(input, { target: { value: '45' } })
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(row.getByText('45').closest('td')?.dataset.modified).toBe('true')
  expect(row.getByText('131')).toBeTruthy()
  expect(row.queryByRole('alert')).toBeNull()
})

it('edits the project status and budget inline via AG Grid and recalculates the pinned summary row', async () => {
  openLab('page=sample-a')
  const grid = await screen.findByRole('grid')
  const summaryRow = () => grid.querySelector('[data-pinned="bottom"]') as HTMLElement
  expect(summaryRow().textContent).toContain('合计（8 项）')
  expect(summaryRow().textContent).toContain('352.0')
  expect(summaryRow().textContent).not.toContain('__summary__')
  expect(screen.getByText('逾期 1 天')).toBeTruthy()

  // Inline edit status of RD-101 to 已完成 via AG Grid onCellValueChanged
  const rd101 = lastLabGridProps.rowData.find((row: any) => row.code === 'RD-101')
  lastLabGridProps.onCellValueChanged({
    data: { ...rd101, status: '已完成' },
    colDef: { colId: 'status' },
    oldValue: '进行中',
    newValue: '已完成',
    node: { rowPinned: null },
  })
  await waitFor(() => {
    expect(screen.queryByText('逾期 1 天')).toBeNull()
  })

  // Inline edit budget of RD-101 from 42 to 62 -> summary row increases by 20 (352.0 -> 372.0)
  lastLabGridProps.onCellValueChanged({
    data: { ...rd101, budget: 62 },
    colDef: { colId: 'budget' },
    oldValue: 42,
    newValue: 62,
    node: { rowPinned: null },
  })
  await waitFor(() => {
    expect(summaryRow().textContent).toContain('372.0')
  })
})

it('opens OP-205 directly in decoupled 记录详情, filters history and returns to 数据视图 board mode', async () => {
  const user = userEvent.setup()
  openLab('detail=3col&theme=dark&density=compact')
  const page = within(screen.getByRole('article', { name: '高温炉红外监测' }))
  const summary = within(page.getByRole('region', { name: '对象摘要' }))
  const related = within(page.getByRole('complementary', { name: '关联对象' }))
  expect(summary.getByText('焰谱戊号热工仪器厂')).toBeTruthy()
  expect(related.getByText('焰谱戊号热工仪器厂')).toBeTruthy()
  expect(page.getByText('OP-205-02')).toBeTruthy()
  const reminder = page.getByText(/逾期回款提醒/)
  await user.click(reminder)
  expect(reminder.closest('details')?.open).toBe(false)
  await user.click(page.getByRole('tab', { name: /通话纪要/ }))
  expect(page.getAllByRole('listitem')).toHaveLength(1)
  expect(page.getByText(/现场预计/)).toBeTruthy()
  await user.click(page.getByRole('button', { name: '提卡点' }))
  const editor = page.getByRole('textbox', { name: '跨部门卡点' })
  expect(document.activeElement).toBe(editor)
  await user.type(editor, '核对供电时间')
  await user.click(page.getByRole('button', { name: '保存跨部门卡点' }))
  expect(await page.findByText('核对供电时间')).toBeTruthy()
  await user.click(page.getByRole('button', { name: '返回数据视图' }))
  expect(params()).toMatchObject({ page: 'collection', view: 'board', theme: 'dark', density: 'compact' })
})

it('keeps checked call actions across filters and prepends new follow-ups in the three-column view', async () => {
  const user = userEvent.setup()
  openLab('detail=3col')
  const page = within(screen.getByRole('article', { name: '高温炉红外监测' }))
  await user.click(page.getByRole('checkbox', { name: '发送探头接口图' }))
  await user.click(page.getByRole('tab', { name: /通话纪要/ }))
  expect(page.getByRole('checkbox', { name: '发送探头接口图', checked: true })).toBeTruthy()
  await user.click(page.getByRole('button', { name: '记跟进' }))
  await user.type(page.getByRole('textbox', { name: '跟进记录' }), '客户已确认冷却水接口')
  await user.click(page.getByRole('button', { name: '保存跟进记录' }))
  const timeline = await page.findByRole('list', { name: '全部活动' })
  expect(timeline.firstElementChild?.textContent).toContain('客户已确认冷却水接口')
  expect(within(timeline).getByRole('region', { name: '通话 AI 纪要' })).toBeTruthy()
})

it('opens the tree mode via legacy view=tree link and filters without losing ancestors', async () => {
  openLab('view=tree&density=compact')
  expect(params()).toMatchObject({ page: 'collection', view: 'tree' })
  const treeRegion = await screen.findByRole('region', { name: '研发项目树表' })
  const tree = await within(treeRegion).findByRole('grid')
  expect(tree.querySelectorAll('[data-diff]')).toHaveLength(2)
  fireEvent.click(screen.getByText('多通道振动分析仪'))
  expect(within(screen.getByRole('dialog')).getByText('RD-103')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  fireEvent.change(screen.getByRole('searchbox', { name: '搜索项目' }), { target: { value: 'RD-110' } })
  const dataRows = within(tree).getAllByRole('row').slice(1).filter(row => !row.dataset.pinned)
  expect(dataRows.map(row => row.getAttribute('aria-level'))).toEqual(['1', '2'])
  expect(within(tree).getByText('光学组')).toBeTruthy()
})

it('scopes each simulated triage action to the selected review', () => {
  openLab('page=triage&theme=dark&density=compact')
  const inbox = within(screen.getByRole('region', { name: '待处理事项' }))
  fireEvent.click(inbox.getByRole('button', { name: '转交' }))
  expect(inbox.getByRole('status').textContent).toContain('QA-041 已转交')
  fireEvent.click(inbox.getByRole('button', { name: /A30 指向性标注冲突/ }))
  expect(inbox.getByRole('status').textContent).not.toContain('已转交')
  fireEvent.click(inbox.getByRole('button', { name: '退回' }))
  expect(inbox.getByRole('status').textContent).toContain('QA-040 已退回')
})

it('recalculates the acoustic quote and highlights the selected module in 关系与蓝图', () => {
  openLab('page=quote&theme=dark&density=compact')
  const quote = within(screen.getByRole('region', { name: '报价明细' }))
  expect(quote.getByText('¥ 33,900.00')).toBeTruthy()
  fireEvent.change(quote.getByLabelText('第 2 行数量'), { target: { value: '4' } })
  expect(quote.getByText('¥ 28,815.00')).toBeTruthy()
  go('关系与蓝图')
  const graph = within(screen.getByRole('region', { name: '产品与模组关系' }))
  fireEvent.click(graph.getByRole('button', { name: /同步采集模组/ }))
  expect(graph.getByRole('button', { name: /多通道声学测试系统/ }).dataset.highlighted).toBe('true')
  expect(graph.getByRole('button', { name: /电容式拾音单元/ }).dataset.highlighted).toBe('true')
  expect(graph.getByRole('button', { name: /信号调理模组/ }).dataset.highlighted).toBe('false')
})

it('spreads the hits of a search over the catalogue and narrows a category by its own parameters', async () => {
  history.replaceState(null, '', '/kit-lab/?page=catalog')
  render(<Lab />)
  expect(new URLSearchParams(location.search).get('page')).toBe('collection')
  expect(new URLSearchParams(location.search).get('view')).toBe('catalog')
  const tree = screen.getByRole('tree', { name: '分类目录' })
  const row = (id: string) => tree.querySelector<HTMLElement>(`[data-id="${id}"]`)!
  const count = (id: string) => row(id).querySelector('.sw-ct-count')!.textContent
  await screen.findByRole('grid')
  const rows = () => within(screen.getByRole('grid')).getAllByRole('row').slice(1)
  expect(count('all')).toBe('98')
  expect(['electronic', 'fastener', 'motion'].map(count)).toEqual(['49', '38', '11'])
  expect(screen.queryByRole('group', { name: '贴片电阻参数' })).toBeNull()

  fireEvent.change(screen.getByRole('searchbox', { name: '搜索零件' }), { target: { value: 'm4 不锈钢' } })
  expect(['all', 'electronic', 'fastener', 'nut'].map(count)).toEqual(['1', '0', '1', '1'])
  expect(row('electronic').dataset.hits).toBe('none')
  expect(rows()).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '清空搜索' }))
  expect(count('all')).toBe('98')

  fireEvent.click(row('resistor'))
  fireEvent.click(row('chip-resistor'))
  expect(new URLSearchParams(location.search).get('category')).toBe('chip-resistor')
  const paramGroup = within(screen.getByRole('group', { name: '贴片电阻参数' }))
  fireEvent.change(paramGroup.getByRole('spinbutton', { name: '阻值最小值' }), { target: { value: '5' } })
  fireEvent.change(paramGroup.getByRole('spinbutton', { name: '阻值最大值' }), { target: { value: '50' } })
  fireEvent.click(paramGroup.getByRole('button', { name: '0402' }))
  expect(rows().map(entry => entry.textContent)).toEqual([
    expect.stringContaining('10kΩ · 0402 · 1%'), expect.stringContaining('10kΩ · 0402 · 5%'),
  ])
  fireEvent.change(paramGroup.getByRole('spinbutton', { name: '阻值最小值' }), { target: { value: '49' } })
  fireEvent.click(screen.getByRole('button', { name: '清除全部筛选' }))
  expect(row('all').getAttribute('aria-selected')).toBe('true')
  expect(new URLSearchParams(location.search).has('category')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(rows()[0]!.textContent).toContain('P-1013')
  fireEvent.click(row('electronic'))
  expect(rows()[0]!.textContent).toContain('P-1001')

  fireEvent.click(row('chip-resistor'))
  fireEvent.click(rows()[0]!)
  expect(screen.getByRole('dialog', { name: /贴片电阻/ })).toBeTruthy()
  cleanup()

  render(<Lab />)
  expect(screen.getByRole('dialog', { name: /贴片电阻/ })).toBeTruthy()
  expect(document.querySelector('[data-id="chip-resistor"]')?.getAttribute('aria-selected')).toBe('true')
})
