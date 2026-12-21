// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BulkActionBar,
  FilterBar,
  TimelineList,
  RecordCard,
  RecordCollectionView,
  RelatedRecordsSection,
  StageKanbanBoard,
  StageStepper,
  type StageKanbanColumn,
  type StageStep,
} from '../src'
import * as recordsEntry from '../src/records'

interface SampleOpportunity {
  id: string
  code: string
  title: string
  account: string
  amountText: string
  stage: 'lead' | 'proposal' | 'negotiation' | 'won'
  owner: string
  probability: string
}

const SAMPLE_ITEMS: SampleOpportunity[] = [
  {
    id: 'opp-1',
    code: 'OPP-2026-001',
    title: '华东区年度设备框架合作',
    account: '示例制造有限公司',
    amountText: '¥420,000',
    stage: 'lead',
    owner: '成员A',
    probability: '30%',
  },
  {
    id: 'opp-2',
    code: 'OPP-2026-002',
    title: '产线自动化升级方案',
    account: '示例精密科技',
    amountText: '¥860,000',
    stage: 'proposal',
    owner: '成员B',
    probability: '60%',
  },
  {
    id: 'opp-3',
    code: 'OPP-2026-003',
    title: '备件年度维保服务包',
    account: '示例工业集团',
    amountText: '¥180,000',
    stage: 'negotiation',
    owner: '成员C',
    probability: '85%',
  },
]

const KANBAN_COLUMNS: StageKanbanColumn[] = [
  { id: 'lead', title: '初步接触', tone: 'neutral', summaryText: '¥420,000' },
  { id: 'proposal', title: '方案报价', tone: 'info', summaryText: '¥860,000' },
  { id: 'negotiation', title: '商务谈判', tone: 'warn', summaryText: '¥180,000' },
  { id: 'won', title: '已赢单', tone: 'ok', count: 0, emptyText: '本阶段暂无赢单' },
]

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

it('exports record components identically from root and ./records entrypoints and keeps records.css isolated', () => {
  expect(recordsEntry.BulkActionBar).toBe(BulkActionBar)
  expect(recordsEntry.FilterBar).toBe(FilterBar)
  expect(recordsEntry.TimelineList).toBe(TimelineList)
  expect(recordsEntry.RecordCard).toBe(RecordCard)
  expect(recordsEntry.RecordCollectionView).toBe(RecordCollectionView)
  expect(recordsEntry.StageKanbanBoard).toBe(StageKanbanBoard)
  expect(recordsEntry.StageStepper).toBe(StageStepper)
  expect(recordsEntry.RelatedRecordsSection).toBe(RelatedRecordsSection)

  const css = readFileSync(path.resolve(__dirname, '../src/records.css'), 'utf8')
  expect(css).toContain('var(--sw-surface)')
  expect(css).toContain('var(--sw-accent)')
  expect(css).toContain('prefers-reduced-motion: reduce')

  const patternsCss = readFileSync(path.resolve(__dirname, '../src/patterns.css'), 'utf8')
  expect(patternsCss).not.toContain('records.css')
})

it('renders RecordCard fields, status, selection, keyboard activation and stops action click bubbling', async () => {
  const user = userEvent.setup()
  const onCardClick = vi.fn()
  const onActionClick = vi.fn()

  render(
    <RecordCard
      code="OPP-2026-001"
      title="华东区年度设备框架合作"
      subtitle="示例制造有限公司"
      metric="¥420,000"
      metricLabel="预计金额"
      status={{ label: '方案报价', tone: 'info' }}
      owner="成员A"
      fields={[
        { label: '赢率', value: '60%', mono: true },
        { label: '预计成交', value: '2026-09-30', mono: true },
        { label: '来源', value: '展会线索' },
        { label: '区域', value: '华东' },
        { label: '产品线', value: '标准系列' },
        { label: '行业', value: '装备制造' },
        { label: '超出上限字段', value: '不应渲染' },
      ]}
      tags={['重点客户', '年度框架']}
      selected
      onClick={onCardClick}
      actions={
        <button type="button" onClick={onActionClick}>
          快速跟进
        </button>
      }
    />,
  )

  const card = screen.getByRole('button', { name: /华东区年度设备框架合作/ })
  expect(card.dataset.slot).toBe('record-card')
  expect(card.dataset.selected).toBe('true')
  expect(card.getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('OPP-2026-001')).toBeTruthy()
  expect(screen.getByText('¥420,000')).toBeTruthy()
  expect(screen.getByText('方案报价').getAttribute('data-tone')).toBe('info')
  expect(screen.getByText('成员A')).toBeTruthy()
  expect(screen.getByText('重点客户')).toBeTruthy()
  expect(screen.getAllByText(/赢率|预计成交|来源|区域|产品线|行业/)).toHaveLength(6)
  expect(screen.queryByText('超出上限字段')).toBeNull()

  await user.click(screen.getByRole('button', { name: '快速跟进' }))
  expect(onActionClick).toHaveBeenCalledOnce()
  expect(onCardClick).not.toHaveBeenCalled()

  await user.click(card)
  expect(onCardClick).toHaveBeenCalledOnce()

  card.focus()
  await user.keyboard('{Enter}')
  expect(onCardClick).toHaveBeenCalledTimes(2)
})

it('keeps account, alerts, metadata and follow-up distinct from the legacy card fields', () => {
  const { container, rerender } = render(
    <RecordCard title="光学检测" code="OP-10" status="评审" owner="光学组" metric="16 万元"
      account={<strong>示例仪器厂</strong>} accountBadge={<b>KA</b>} starred
      alerts={[
        { label: '滞留', tone: 'warn' }, { label: '卡点', tone: 'danger' },
        { label: <b>已回复</b>, tone: 'info' }, { label: '待核对' },
      ]}
      metaStrip={[
        { icon: 'contact', label: '联系人甲' }, { icon: 'calendar', label: '06/21', tone: 'danger' },
        { icon: 'clock', label: '18 天', tone: 'warn' }, { icon: 'tag', label: '仪器' }, { label: <b>加急</b> },
      ]}
      nextActivity={{ label: <strong>回访</strong>, tone: 'danger' }} />
  )
  const card = screen.getByRole('article')
  const slots = (name: string) => Array.from(card.querySelectorAll<HTMLElement>(`[data-slot="record-card-${name}"]`))
  expect(slots('account')[0]?.textContent).toBe('示例仪器厂')
  expect(slots('account')[0]?.querySelector('svg')?.getAttribute('width')).toBe('13')
  expect(slots('account-badge')[0]?.textContent).toBe('KA')
  expect(screen.getByRole('img', { name: '重点' })).toBeTruthy()
  expect(slots('alert').map(el => [el.textContent, el.dataset.tone])).toEqual([
    ['滞留', 'warn'], ['卡点', 'danger'], ['已回复', 'info'], ['待核对', 'neutral'],
  ])
  expect(slots('meta').map(el => [el.textContent, el.dataset.tone, !!el.querySelector('svg')])).toEqual([
    ['联系人甲', 'neutral', true], ['06/21', 'danger', true], ['18 天', 'warn', true],
    ['仪器', 'neutral', true], ['加急', 'neutral', false],
  ])
  expect(slots('next-activity')[0]?.dataset.tone).toBe('danger')
  expect(slots('next-activity')[0]?.textContent).toBe('回访')
  for (const label of ['OP-10', '评审', '光学组', '16 万元']) expect(screen.getByText(label)).toBeTruthy()

  rerender(<RecordCard title="光学检测" nextActivity={{ label: '过期事项', missing: true }} />)
  expect(screen.queryByText('过期事项')).toBeNull()
  expect(screen.getByText('未安排跟进').dataset.tone).toBe('warn')
  rerender(<RecordCard title="光学检测" alerts={[]} metaStrip={[]} starred={false} />)
  expect(container.querySelector('[data-detailed]')).toBeNull()
  expect(card.children).toHaveLength(1)
  expect(card.textContent).toBe('光学检测')
})

it('keeps actions visible by default and keyboard accessible when reveal is enabled', async () => {
  const user = userEvent.setup()
  const open = vi.fn()
  const follow = vi.fn()
  const props = { title: '检测', onClick: open, actions: <button onClick={follow}>跟进</button> }
  const { rerender } = render(<RecordCard {...props} />)
  const card = screen.getByRole('button', { name: /检测/ })
  expect(card.hasAttribute('data-reveal-actions')).toBe(false)
  rerender(<RecordCard {...props} revealActionsOnHover />)
  expect(card.dataset.revealActions).toBe('true')
  await user.tab()
  expect(document.activeElement).toBe(card)
  await user.tab()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '跟进' }))
  await user.keyboard('{Enter}')
  expect(follow).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
  rerender(<RecordCard {...props} revealActionsOnHover selected />)
  expect(card.dataset.selected).toBe('true')
})

it('supports list/card toggle, DetailDrawer open, ArrowDown/ArrowUp navigation and close in RecordCollectionView', async () => {
  const user = userEvent.setup()

  render(
    <RecordCollectionView
      items={SAMPLE_ITEMS}
      getItemId={item => item.id}
      filters={<input aria-label="关键词筛选" placeholder="搜索商机" />}
      actions={<button type="button">新建商机</button>}
      renderList={(items, { selectedId, onSelect }) => (
        <table data-testid="opp-table">
          <tbody>
            {items.map(item => (
              <tr
                key={item.id}
                data-selected={selectedId === item.id ? 'true' : undefined}
                onClick={() => onSelect(item)}
              >
                <td>{item.code}</td>
                <td>{item.title}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      getCardProps={item => ({
        code: item.code,
        title: item.title,
        subtitle: item.account,
        metric: item.amountText,
        owner: item.owner,
        status: { label: item.stage, tone: 'info' },
      })}
      getDetailProps={item => ({
        code: item.code,
        title: item.title,
        description: item.account,
      })}
      renderDetail={item => <div data-testid="drawer-detail-body">金额：{item.amountText}</div>}
    />,
  )

  expect(screen.getByLabelText('关键词筛选')).toBeTruthy()
  expect(screen.getByRole('button', { name: '新建商机' })).toBeTruthy()
  expect(screen.getByTestId('opp-table')).toBeTruthy()

  // Switch to card grid view
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(screen.queryByTestId('opp-table')).toBeNull()
  const cards = screen.getAllByRole('button', { name: /OPP-2026-/ })
  expect(cards).toHaveLength(3)

  // Click first card to open DetailDrawer
  await user.click(cards[0]!)
  const drawer = screen.getByRole('dialog')
  expect(within(drawer).getByText('华东区年度设备框架合作')).toBeTruthy()
  expect(within(drawer).getByTestId('drawer-detail-body').textContent).toContain('¥420,000')

  // Keyboard ArrowDown switches to second item, ArrowUp switches back
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(within(screen.getByRole('dialog')).getByText('产线自动化升级方案')).toBeTruthy()

  fireEvent.keyDown(window, { key: 'ArrowUp' })
  expect(within(screen.getByRole('dialog')).getByText('华东区年度设备框架合作')).toBeTruthy()

  // Close drawer
  await user.click(screen.getByRole('button', { name: '关闭' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('renders loading, error with retry, and empty fallback states in RecordCollectionView', async () => {
  const user = userEvent.setup()
  const onRetry = vi.fn()

  const { rerender } = render(
    <RecordCollectionView
      items={[]}
      getItemId={(item: SampleOpportunity) => item.id}
      loading
      loadingMessage="正在拉取商机..."
    />,
  )
  expect(screen.getByRole('status').getAttribute('aria-busy')).toBe('true')
  expect(screen.getByText('正在拉取商机...')).toBeTruthy()

  rerender(
    <RecordCollectionView
      items={[]}
      getItemId={(item: SampleOpportunity) => item.id}
      error="服务暂时不可用"
      onRetry={onRetry}
    />,
  )
  expect(screen.getByRole('alert').textContent).toContain('服务暂时不可用')
  await user.click(screen.getByRole('button', { name: '重试' }))
  expect(onRetry).toHaveBeenCalledOnce()

  rerender(
    <RecordCollectionView
      items={[]}
      getItemId={(item: SampleOpportunity) => item.id}
      emptyTitle="暂无匹配商机"
      emptyDescription="请调整筛选条件后重试"
    />,
  )
  expect(screen.getByText('暂无匹配商机')).toBeTruthy()
  expect(screen.getByText('请调整筛选条件后重试')).toBeTruthy()
})

it('renders StageKanbanBoard column counts, summaries, empty placeholder, and controlled move callbacks', async () => {
  const user = userEvent.setup()
  const onMoveItem = vi.fn()
  const onSelectItem = vi.fn()

  const { rerender } = render(
    <StageKanbanBoard
      columns={KANBAN_COLUMNS}
      items={SAMPLE_ITEMS}
      getItemId={item => item.id}
      getColumnId={item => item.stage}
      getCardProps={item => ({
        code: item.code,
        title: item.title,
        metric: item.amountText,
        owner: item.owner,
      })}
      onSelectItem={onSelectItem}
      onMoveItem={onMoveItem}
    />,
  )

  const leadCol = screen.getByRole('region', { name: '初步接触' })
  expect(leadCol.querySelector('[data-slot="stage-kanban-column-count"]')?.textContent).toBe('1')
  expect(leadCol.querySelector('[data-slot="stage-kanban-column-summary"]')?.textContent).toBe('¥420,000')

  const wonCol = screen.getByRole('region', { name: '已赢单' })
  expect(within(wonCol).getByText('本阶段暂无赢单')).toBeTruthy()

  // Move via "移至下一阶段" button
  await user.click(within(leadCol).getByRole('button', { name: '移至下一阶段' }))
  expect(onMoveItem).toHaveBeenCalledWith(SAMPLE_ITEMS[0], 'proposal')
  expect(onSelectItem).not.toHaveBeenCalled()

  // Move via controlled stage dropdown menu
  await user.click(within(leadCol).getByRole('button', { name: '移动至阶段' }))
  const wonOption = await screen.findByRole('menuitem', { name: '已赢单' })
  await user.click(wonOption)
  expect(onMoveItem).toHaveBeenCalledWith(SAMPLE_ITEMS[0], 'won')

  // Move via HTML5 drag-and-drop (decoupled from prior menu move)
  onMoveItem.mockClear()
  const negotiationCol = screen.getByRole('region', { name: '商务谈判' })
  const draggedItem = leadCol.querySelector('[data-slot="stage-kanban-item"]') as HTMLElement
  const dataTransfer = {
    data: {} as Record<string, string>,
    setData(type: string, value: string) { this.data[type] = value },
    getData(type: string) { return this.data[type] ?? '' },
    effectAllowed: 'move',
  }
  fireEvent.dragStart(draggedItem, { dataTransfer })
  fireEvent.dragOver(negotiationCol, { dataTransfer })
  expect(negotiationCol.getAttribute('data-drop-target')).toBe('true')
  fireEvent.drop(negotiationCol, { dataTransfer })
  expect(onMoveItem).toHaveBeenCalledTimes(1)
  expect(onMoveItem).toHaveBeenCalledWith(SAMPLE_ITEMS[0], 'negotiation')

  // Read-only mode when onMoveItem is omitted
  rerender(
    <StageKanbanBoard
      columns={KANBAN_COLUMNS}
      items={SAMPLE_ITEMS}
      getItemId={item => item.id}
      getColumnId={item => item.stage}
      getCardProps={item => ({ code: item.code, title: item.title })}
    />,
  )
  const board = screen.getByRole('region', { name: '分阶段看板' })
  expect(board.getAttribute('data-readonly')).toBe('true')
  expect(screen.queryByRole('button', { name: '移至下一阶段' })).toBeNull()
  const readonlyItem = board.querySelector('[data-slot="stage-kanban-item"]') as HTMLElement
  expect(readonlyItem.getAttribute('draggable')).toBeNull()
})

it('renders independent column summaries and bounded progress, including zero and omitted values', () => {
  const columns = [
    { id: 'a', title: '初步接触', summaryText: '60 万', secondarySummaryText: <b>加权 12 万</b>, progressPercent: 20 },
    { id: 'b', title: '方案', secondarySummaryText: '待报价', progressPercent: 0 },
    { id: 'c', title: '评审', progressPercent: -1 },
    { id: 'd', title: '签约', progressPercent: 110 },
    { id: 'e', title: '未知', progressPercent: NaN },
    { id: 'f', title: '归档', summaryText: '原汇总' },
  ]
  render(<StageKanbanBoard columns={columns} items={[]} getItemId={String} getColumnId={String} />)
  const lead = within(screen.getByRole('region', { name: '初步接触' }))
  expect(lead.getByText('60 万')).toBeTruthy()
  expect(lead.getByText('加权 12 万')).toBeTruthy()
  expect(screen.getByText('待报价')).toBeTruthy()
  expect(screen.getAllByRole('progressbar').map(el => el.getAttribute('aria-valuenow'))).toEqual(['20', '0', '0', '100'])
  expect(lead.getByRole('progressbar', { name: '初步接触' }).querySelector('span')?.style.width).toBe('20%')
  const legacy = screen.getByRole('region', { name: '归档' })
  expect(within(legacy).getByText('原汇总')).toBeTruthy()
  expect(legacy.querySelector('[data-slot="stage-kanban-column-secondary-summary"]')).toBeNull()
  expect(within(legacy).queryByRole('progressbar')).toBeNull()
})

it('applies the board reveal default to cards and custom move controls without changing selection', () => {
  const props = {
    columns: KANBAN_COLUMNS, items: SAMPLE_ITEMS.slice(0, 1),
    getItemId: (item: SampleOpportunity) => item.id, getColumnId: (item: SampleOpportunity) => item.stage,
    onMoveItem: vi.fn(), onSelectItem: vi.fn(), selectedId: 'opp-1',
  }
  const { rerender } = render(<StageKanbanBoard {...props} />)
  const card = screen.getByRole('button', { name: /opp-1/ })
  expect(card.hasAttribute('data-reveal-actions')).toBe(false)
  rerender(<StageKanbanBoard {...props} revealCardActionsOnHover />)
  expect(card.dataset.revealActions).toBe('true')
  expect(card.dataset.selected).toBe('true')
  fireEvent.click(within(card).getByText('移至下一阶段'))
  expect(props.onMoveItem).toHaveBeenCalledWith(SAMPLE_ITEMS[0], 'proposal')
  expect(props.onSelectItem).not.toHaveBeenCalled()
  rerender(<StageKanbanBoard {...props} revealCardActionsOnHover
    getCardProps={item => ({ title: item.title, revealActionsOnHover: false })} />)
  expect(card.hasAttribute('data-reveal-actions')).toBe(false)
  rerender(<StageKanbanBoard {...props} revealCardActionsOnHover renderCard={item => <b>{item.title}</b>} />)
  const wrapper = screen.getByText('移至下一阶段').closest('[data-slot="stage-kanban-item"]')
  expect(wrapper?.getAttribute('data-reveal-actions')).toBe('true')
  expect(wrapper?.getAttribute('data-selected')).toBe('true')
  expect(wrapper?.textContent).toContain(SAMPLE_ITEMS[0]!.title)
})

it('renders StageStepper completed/current/upcoming/failed states and respects readonly vs interactive', async () => {
  const user = userEvent.setup()
  const onSelectStep = vi.fn()
  const steps: StageStep[] = [
    { id: 's1', label: '线索确认', description: '已完成资质初审' },
    { id: 's2', label: '方案评审' },
    { id: 's3', label: '合同签署' },
    { id: 's4', label: '异常终止', status: 'failed' },
  ]

  const { rerender } = render(
    <StageStepper steps={steps} currentStepId="s2" onSelectStep={onSelectStep} />,
  )

  const items = screen.getAllByRole('listitem')
  expect(items[0]!.getAttribute('data-status')).toBe('completed')
  expect(items[1]!.getAttribute('data-status')).toBe('current')
  expect(items[1]!.getAttribute('aria-current')).toBe('step')
  expect(items[2]!.getAttribute('data-status')).toBe('upcoming')
  expect(items[3]!.getAttribute('data-status')).toBe('failed')

  await user.click(screen.getByRole('button', { name: /合同签署/ }))
  expect(onSelectStep).toHaveBeenCalledWith('s3', steps[2])

  onSelectStep.mockClear()
  rerender(
    <StageStepper steps={steps} currentStepId="s2" onSelectStep={onSelectStep} readonly />,
  )
  expect(screen.queryByRole('button', { name: /合同签署/ })).toBeNull()
  await user.click(screen.getByText('合同签署'))
  expect(onSelectStep).not.toHaveBeenCalled()
})

it('renders RelatedRecordsSection items, shortcut action, item click and empty state', async () => {
  const user = userEvent.setup()
  const onAction = vi.fn()
  const onItemClick = vi.fn()

  const { rerender } = render(
    <RelatedRecordsSection
      title="关联报价单"
      actionLabel="新建报价"
      onAction={onAction}
      items={[
        {
          id: 'qt-1',
          code: 'QT-2026-019',
          title: '标准版报价单 V2',
          meta: '¥420,000 · 有效期至 2026-10-15',
          status: { label: '审批中', tone: 'warn' },
          onClick: onItemClick,
        },
        {
          id: 'qt-2',
          code: 'QT-2026-011',
          title: '初版方案报价',
          meta: '¥390,000',
          status: { label: '已归档', tone: 'quiet' },
        },
      ]}
    />,
  )

  expect(screen.getByText('关联报价单')).toBeTruthy()
  expect(screen.getByText('2')).toBeTruthy()
  expect(screen.getByText('QT-2026-019')).toBeTruthy()
  expect(screen.getByText('审批中').getAttribute('data-tone')).toBe('warn')

  await user.click(screen.getByRole('button', { name: '新建报价' }))
  expect(onAction).toHaveBeenCalledOnce()

  await user.click(screen.getByRole('button', { name: /标准版报价单 V2/ }))
  expect(onItemClick).toHaveBeenCalledOnce()

  rerender(
    <RelatedRecordsSection
      title="关联合同"
      emptyText="当前客户暂无关联生效合同"
      items={[]}
    />,
  )
  expect(screen.getByText('0')).toBeTruthy()
  expect(screen.getByText('当前客户暂无关联生效合同')).toBeTruthy()
})

it('keeps search, quick filters and reset controlled, including a zero count', () => {
  const onSearchChange = vi.fn()
  const onClick = vi.fn()
  const onReset = vi.fn()
  const props = { search: '', activeCount: 0, onSearchChange, onReset }
  const view = render(<FilterBar {...props} />)
  const reset = screen.getByRole<HTMLButtonElement>('button', { name: '重置' })
  expect(reset.disabled).toBe(true)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '模块' } })
  expect(onSearchChange).toHaveBeenCalledWith('模块')
  view.rerender(<FilterBar {...props} search="模块" activeCount={2} filters={<button>负责人</button>}
    quickFilters={[{ id: 'pending', label: '待审批', count: 0, selected: true, onClick }]} />)
  expect(screen.getByRole('button', { name: '负责人' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /待审批.*0/, pressed: true }))
  expect(onClick).toHaveBeenCalledOnce()
  expect(reset.textContent).toContain('(2)')
  fireEvent.click(reset)
  expect(onReset).toHaveBeenCalledOnce()
})

it('shows bulk actions only with selection and releases Escape when hidden', () => {
  const onClear = vi.fn()
  const onAction = vi.fn()
  const bar = (count: number) => <BulkActionBar selectedCount={count} onClear={onClear}>
    <button onClick={onAction}>批量关注</button>
  </BulkActionBar>
  const view = render(bar(0))
  expect(screen.queryByRole('region')).toBeNull()
  view.rerender(bar(2))
  const actions = within(screen.getByRole('region', { name: '批量操作' }))
  expect(actions.getByText('已选 2 项')).toBeTruthy()
  fireEvent.click(actions.getByRole('button', { name: '批量关注' }))
  expect(onAction).toHaveBeenCalledOnce()
  fireEvent.keyDown(window, { key: 'Escape', isComposing: true })
  expect(onClear).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(onClear).toHaveBeenCalledOnce()
  fireEvent.click(actions.getByRole('button', { name: '清除选择' }))
  view.rerender(bar(0))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(onClear).toHaveBeenCalledTimes(2)
})

it('exposes timeline status, actor, role, timestamp and detail in source order', () => {
  const statuses = ['approved', 'pending', 'rejected', 'comment', 'info'] as const
  render(<TimelineList items={statuses.map(status => ({
    id: status, actor: '项目组', role: '审核', status, time: '06-02 09:00',
    dateTime: '2026-06-02T09:00', detail: '核对项目范围',
  }))} />)
  const rows = within(screen.getByRole('list', { name: '活动记录' })).getAllByRole('listitem')
  expect(rows.map(row => row.dataset.status)).toEqual(statuses)
  for (const [index, label] of ['已通过', '待审批', '已驳回', '跟进', '动态'].entries()) {
    const row = within(rows[index]!)
    expect(row.getByText(label)).toBeTruthy()
    expect(row.getByText('项目组')).toBeTruthy()
    expect(row.getByText('审核')).toBeTruthy()
    expect(row.getByText('06-02 09:00').getAttribute('datetime')).toBe('2026-06-02T09:00')
    expect(row.getByText('核对项目范围')).toBeTruthy()
  }
})
