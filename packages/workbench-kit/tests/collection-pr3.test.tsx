// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AllFiltersPanel,
  CollectionFilterRail,
  CollectionView,
  StageKanbanBoard,
  type CollectionColumnOption,
  type CollectionFilterDef,
  type CollectionFilterValues,
} from '../src'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

interface Deal {
  id: string
  name: string
  stage: '线索' | '方案' | '谈判' | '赢单'
  owner: string
  amount: number
  closeDate: string
}

const deals: Deal[] = [
  { id: 'D1', name: '光学平台采购', stage: '线索', owner: '林清', amount: 100, closeDate: '2026-06-05' },
  { id: 'D2', name: '微压传感集群', stage: '方案', owner: '陈默', amount: 200, closeDate: '2026-06-12' },
  { id: 'D3', name: '振动分析系统', stage: '谈判', owner: '林清', amount: 300, closeDate: '2026-06-20' },
  { id: 'D4', name: '红外标定整机', stage: '赢单', owner: '工艺甲', amount: 400, closeDate: '2026-06-28' },
]

const dealColumns: CollectionColumnOption<Deal>[] = [
  { key: 'name', label: '商机名称', primary: true },
  { key: 'stage', label: '阶段' },
  { key: 'owner', label: '负责人' },
  { key: 'amount', label: '金额', align: 'right' },
]

const dealFilters: CollectionFilterDef<Deal>[] = [
  { key: 'stage', label: '阶段' },
  { key: 'owner', label: '负责人', searchable: true },
  { key: 'amount', label: '金额', type: 'number' },
  { key: 'closeDate', label: '结单日期', type: 'date' },
]

const dealBoardColumns = [
  { id: '线索', title: '线索', tone: 'neutral' as const, weight: 20 },
  { id: '方案', title: '方案', tone: 'info' as const, weight: 50 },
  { id: '谈判', title: '谈判', tone: 'warn' as const, weight: 80 },
  { id: '赢单', title: '赢单', tone: 'ok' as const, weight: 100 },
]

describe('PR3: CollectionView interactive menu, column reorder, 320px filter rail, kanban weighted footer & bulk actions', () => {
  it('reorders columns via up/down buttons without bubbling to visibility checkbox toggle and restores default order', async () => {
    const user = userEvent.setup()
    const onOrderChange = vi.fn()
    const onVisibleChange = vi.fn()

    render(
      <CollectionView<Deal>
        label="商机"
        items={deals}
        getItemId={deal => deal.id}
        columns={dealColumns}
        onColumnOrderChange={onOrderChange}
        onVisibleColumnsChange={onVisibleChange}
      />,
    )

    const headers = () => screen.getAllByRole('columnheader').map(h => h.textContent)
    expect(headers()).toEqual(['商机名称', '阶段', '负责人', '金额'])

    await user.click(screen.getByRole('button', { name: '显示' }))

    const ownerCheckbox = screen.getByRole('menuitemcheckbox', { name: '负责人' })
    expect(ownerCheckbox.getAttribute('aria-checked')).toBe('true')

    // Click move-up on 负责人: must reorder WITHOUT toggling visibility
    const moveUpOwner = screen.getByRole('button', { name: '上移负责人' })
    await user.click(moveUpOwner)

    expect(onOrderChange).toHaveBeenLastCalledWith(['name', 'owner', 'stage', 'amount'])
    expect(onVisibleChange).not.toHaveBeenCalled()
    expect(screen.getByRole('menuitemcheckbox', { name: '负责人' }).getAttribute('aria-checked')).toBe('true')

    await user.keyboard('{Escape}')
    expect(headers()).toEqual(['商机名称', '负责人', '阶段', '金额'])

    // Move 负责人 back down and restore default
    await user.click(screen.getByRole('button', { name: '显示' }))
    await user.click(screen.getByRole('menuitem', { name: '恢复默认列' }))
    expect(headers()).toEqual(['商机名称', '阶段', '负责人', '金额'])
  })

  it('opens a 320px right-docked non-modal CollectionFilterRail without backdrop and filters records live', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <CollectionView<Deal>
        label="商机"
        items={deals}
        getItemId={deal => deal.id}
        columns={dealColumns}
        filters={dealFilters}
        filterRail
      />,
    )

    expect(container.querySelector('[data-slot="collection-filter-rail"]')).toBeNull()

    const trigger = screen.getByRole('button', { name: /全部筛选/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await user.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    const rail = screen.getByRole('complementary', { name: '全部筛选' })
    expect(rail.getAttribute('data-slot')).toBe('collection-filter-rail')
    expect(rail.getAttribute('data-modal')).toBe('false')
    // Non-modal: no backdrop overlay
    expect(document.querySelector('[data-slot="sheet-overlay"]')).toBeNull()

    // Filter by 阶段 = 谈判 inside the rail
    const stageGroup = within(rail).getByRole('group', { name: '阶段' })
    await user.click(within(stageGroup).getByLabelText(/谈判/))

    // Main table remains interactive and updated live
    const rows = within(screen.getByRole('table', { name: '商机' })).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.textContent).toContain('振动分析系统')

    // Reversed range validation inside rail
    const minInput = within(rail).getByLabelText('金额最小值')
    const maxInput = within(rail).getByLabelText('金额最大值')
    fireEvent.change(minInput, { target: { value: '500' } })
    fireEvent.change(maxInput, { target: { value: '100' } })
    expect(within(rail).getByRole('alert').textContent).toBe('最小值不能大于最大值')

    // Reset all from rail footer
    await user.click(within(rail).getByRole('button', { name: '清空全部' }))
    expect(within(screen.getByRole('table', { name: '商机' })).getAllByRole('row').slice(1)).toHaveLength(4)

    // Close rail with 完成 button
    await user.click(within(rail).getByRole('button', { name: '完成' }))
    expect(container.querySelector('[data-slot="collection-filter-rail"]')).toBeNull()
  })

  it('supports standalone AllFiltersPanel alias with controlled filterValues', async () => {
    const user = userEvent.setup()
    function Host() {
      const [open, setOpen] = React.useState(true)
      const [values, setValues] = React.useState<CollectionFilterValues>({})
      return (
        <>
          <output data-testid="val">{JSON.stringify(values)}</output>
          <AllFiltersPanel
            open={open}
            onOpenChange={setOpen}
            filters={[{ key: 'stage', label: '阶段', options: [{ value: '方案', label: '方案' }, { value: '赢单', label: '赢单' }] }]}
            filterValues={values}
            onFilterValuesChange={setValues}
          />
        </>
      )
    }

    render(<Host />)
    expect(AllFiltersPanel).toBe(CollectionFilterRail)
    await user.click(screen.getByLabelText('方案'))
    expect(screen.getByTestId('val').textContent).toBe(JSON.stringify({ stage: ['方案'] }))
  })

  it('renders weighted column footers and board-level weighted summary footer in StageKanbanBoard', () => {
    const { container } = render(
      <StageKanbanBoard<Deal>
        columns={dealBoardColumns}
        items={deals}
        getItemId={deal => deal.id}
        getColumnId={deal => deal.stage}
        getCardProps={deal => ({ title: deal.name, metric: `¥${deal.amount}` })}
        getItemWeightValue={deal => deal.amount}
        formatWeightedValue={val => `¥${val}`}
      />,
    )

    // Column weighted values: 100*0.2=20, 200*0.5=100, 300*0.8=240, 400*1.0=400
    const colWeightedValues = Array.from(
      container.querySelectorAll('[data-slot="stage-kanban-column-weighted-value"]'),
    ).map(node => node.textContent)
    expect(colWeightedValues).toEqual(['¥20', '¥100', '¥240', '¥400'])

    // Board weighted footer: total raw = 1000, weighted = 760
    const boardFooter = container.querySelector('[data-slot="stage-kanban-weighted-footer"]')!
    expect(boardFooter).toBeTruthy()
    expect(boardFooter.textContent).toContain('1000')
    expect(boardFooter.textContent).toContain('¥760')
  })

  it('keeps cards mode free of checkboxes/BulkActionBar by default and supports opt-in cards & board bulk selection', async () => {
    const user = userEvent.setup()
    const onBatch = vi.fn()

    const { rerender } = render(
      <CollectionView<Deal>
        label="商机"
        items={deals}
        getItemId={deal => deal.id}
        columns={dealColumns}
        modes={['list', 'cards', 'board']}
        defaultDisplayMode="cards"
        board={{
          columns: dealBoardColumns,
          getColumnId: deal => deal.stage,
          getItemWeightValue: deal => deal.amount,
        }}
        bulkActions={(selected, clear) => (
          <button type="button" onClick={() => { onBatch(selected.map(d => d.id)); clear() }}>
            批量推进
          </button>
        )}
      />,
    )

    // Default cards mode: 0 checkboxes and no BulkActionBar
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()

    // Explicit opt-in for cards and board selection
    rerender(
      <CollectionView<Deal>
        label="商机"
        items={deals}
        getItemId={deal => deal.id}
        columns={dealColumns}
        modes={['list', 'cards', 'board']}
        defaultDisplayMode="cards"
        selectableModes={['list', 'cards', 'board']}
        board={{
          columns: dealBoardColumns,
          getColumnId: deal => deal.stage,
          getItemWeightValue: deal => deal.amount,
        }}
        bulkActions={(selected, clear) => (
          <button type="button" onClick={() => { onBatch(selected.map(d => d.id)); clear() }}>
            批量推进
          </button>
        )}
      />,
    )

    expect(screen.getAllByRole('checkbox')).toHaveLength(4)
    await user.click(screen.getByRole('checkbox', { name: '选择光学平台采购' }))
    expect(screen.getByRole('region', { name: '批量操作' }).textContent).toContain('已选 1 项')

    // Switch to board mode: selection persists and BulkActionBar stays active
    await user.click(screen.getByRole('radio', { name: '看板视图' }))
    expect(screen.getByRole('region', { name: '批量操作' }).textContent).toContain('已选 1 项')
    await user.click(screen.getByRole('checkbox', { name: '选择微压传感集群' }))
    expect(screen.getByRole('region', { name: '批量操作' }).textContent).toContain('已选 2 项')

    await user.click(screen.getByRole('button', { name: '批量推进' }))
    expect(onBatch).toHaveBeenCalledWith(['D1', 'D2'])
    expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()
  })

  it('uses inline SVG icons across PR3 collection sources and keeps business CSS free of bare hex colors', () => {
    const srcDir = join(__dirname, '../src')
    for (const file of [
      'collection-view.tsx',
      'collection-filter-rail.tsx',
      'collection-primitives.tsx',
      'record-controls.tsx',
      'collection-grid-adapter.tsx',
    ]) {
      const code = readFileSync(join(srcDir, file), 'utf8')
      expect(code, file).not.toMatch(/from\s+['"]lucide-react['"]/)
    }

    const themeCss = readFileSync(join(srcDir, 'theme.css'), 'utf8')
    expect(themeCss).toContain('--sw-filter-rail-width: 320px;')
    expect(themeCss).toContain('--sw-filter-rail-bg:')
    expect(themeCss).toContain('--sw-kanban-footer-bg:')
    expect(themeCss).toContain('--sw-bulk-bar-bg:')

    const collectionCss = readFileSync(join(srcDir, 'collection-view.css'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
    expect(collectionCss).not.toMatch(/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i)
  })
})
