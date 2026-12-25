// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  InlineStatusSelect,
  PropertyGrid,
  RecordDetailLayout,
  RecordDetailStepper,
  RecordFocusBanner,
  RecordMiniMetrics,
  RecordPropertyGroup,
  RecordQuickActions,
  RecordRelatedGroup,
  RecordWorkflowAccordion,
  RelatedRecordsSection,
  RelativeAgeIndicator,
  TimelineList,
  type RecordWorkflowStep,
} from '../src/records'
import { StatusPill } from '../src/status-pill'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function detail() {
  const back = vi.fn()
  const action = vi.fn()
  const change = vi.fn()
  render(<RecordDetailLayout title="红外监测" code="OP-205" subtitle="热工仪器厂" metric="52 万元"
    onBack={back} status={<StatusPill tone="warn">评审</StatusPill>}
    actions={<button onClick={action}>跟进</button>}
    properties={[{ id: 'team', title: '基础属性', content: <PropertyGrid items={[{ label: '负责组', value: '热工组' }]} /> }]}
    tabs={[
      { id: 'all', label: '全部', count: 1, content: <TimelineList items={[
        { id: 'one', actor: '交付组', status: 'comment', time: '09:30', detail: '安装日期已确认' },
      ]} /> },
      { id: 'calls', label: '通话纪要', count: 0, content: '暂无通话' },
    ]} onTabChange={change} composer={<input aria-label="跟进内容" />}
    related={<RelatedRecordsSection title="关联报价" items={[{ id: 'quote', title: '探头报价单' }]} />}
    alertCount={2} />)
  return { back, action, change }
}

it('renders the summary, activity and linked records and allows independent disclosure', async () => {
  const user = userEvent.setup()
  const { back, action } = detail()
  const summary = screen.getByRole('region', { name: '对象摘要' })
  expect(summary.classList).toContain('sw-rc-detail-summary')
  expect(summary.classList).not.toContain('sw-rc-summary')
  const left = within(summary)
  for (const text of ['OP-205', '红外监测', '热工仪器厂', '评审', '52 万元', '热工组']) {
    expect(left.getByText(text)).toBeTruthy()
  }
  await user.click(left.getByText('基础属性'))
  expect(left.getByText('热工组').closest('details')?.open).toBe(false)
  await user.click(left.getByRole('button', { name: '跟进' }))
  expect(action).toHaveBeenCalledOnce()
  const right = within(screen.getByRole('complementary', { name: '关联对象' }))
  expect(right.getByLabelText('2 项异常').textContent).toBe('2')
  const toggle = right.getByRole('button', { name: '收起关联对象' })
  const panel = document.getElementById(toggle.getAttribute('aria-controls')!)!
  expect(within(panel).getByText('探头报价单')).toBeTruthy()
  await user.click(toggle)
  expect(panel.hidden).toBe(true)
  expect(screen.getByRole('tabpanel').textContent).toContain('安装日期已确认')
  await user.click(right.getByRole('button', { name: '展开关联对象', expanded: false }))
  expect(panel.hidden).toBe(false)
  await user.click(left.getByRole('button', { name: '返回' }))
  expect(back).toHaveBeenCalledOnce()
})

it('filters via pointer and keyboard without losing a composer draft', async () => {
  const user = userEvent.setup()
  const { change } = detail()
  const input = screen.getByRole<HTMLInputElement>('textbox')
  await user.type(input, '待复核')
  await user.click(screen.getByRole('tab', { name: /通话纪要.*0/ }))
  expect(change).toHaveBeenCalledWith('calls')
  expect(screen.getByRole('tabpanel').textContent).toBe('暂无通话')
  expect(screen.queryByText('安装日期已确认')).toBeNull()
  await user.keyboard('{ArrowLeft}')
  await waitFor(() => expect(screen.getByRole('tab', { selected: true }).textContent).toContain('全部'))
  expect(screen.getByText('安装日期已确认')).toBeTruthy()
  expect(input.value).toBe('待复核')
})

const options = [
  { value: 'active', label: '进行中', tone: 'info' },
  { value: 'done', label: '已完成', tone: 'ok' },
] as const

it('checks the active status and applies one selection without opening the row', async () => {
  const user = userEvent.setup()
  const row = vi.fn()
  const change = vi.fn()
  render(<div onClick={row}><InlineStatusSelect value="active" options={options} onValueChange={change} /></div>)
  await user.click(screen.getByRole('button', { name: '修改状态' }))
  expect(screen.getByRole('menuitemradio', { checked: true }).textContent).toBe('进行中')
  await user.click(screen.getByRole('menuitemradio', { name: '已完成' }))
  expect(change).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenCalledWith('done')
  expect(row).not.toHaveBeenCalled()
  expect(screen.queryByRole('menu')).toBeNull()
})

it('navigates by keyboard, dismisses without writing, and confirms with Enter', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  render(<InlineStatusSelect value="active" options={options} onValueChange={change} />)
  const trigger = screen.getByRole('button')
  trigger.focus()
  await user.keyboard('{Enter}{Escape}')
  expect(change).not.toHaveBeenCalled()
  await waitFor(() => expect(document.activeElement).toBe(trigger))
  await user.keyboard('{ArrowDown}{End}')
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('menuitemradio', { name: '已完成' })))
  await user.keyboard('{Enter}')
  expect(change).toHaveBeenCalledWith('done')
})

it.each([{ readOnly: true }, { disabled: true }])('renders just the original pill when %o', props => {
  render(<InlineStatusSelect {...props} value="active" options={options} onValueChange={vi.fn()} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.getByText('进行中').dataset).toMatchObject({ slot: 'status-pill', tone: 'info' })
})

it.each([
  [8, '剩余 8 天', 'neutral'], [3, '剩余 3 天', 'warn'], [0, '今天到期', 'warn'], [-1, '逾期 1 天', 'danger'],
] as const)('renders the due interval for %i days', (days, label, tone) => {
  render(<RelativeAgeIndicator mode="due" days={days} />)
  expect(screen.getByText(label).dataset.tone).toBe(tone)
})

it('allows the caller to flag an elapsed duration', () => {
  render(<RelativeAgeIndicator days={14} tone="warn" />)
  expect(screen.getByText('已停留 14 天').dataset.tone).toBe('warn')
})

it('defines 256px/272px desktop columns with independent vertical scrolling and sticky headers', () => {
  const css = readFileSync(join(__dirname, '../src/records.css'), 'utf8')
  expect(css).toMatch(/\.sw-rc-detail-summary,\s*\.sw-rc-activity,\s*\.sw-rc-associations > div:not\(\[hidden\], \.sw-rc-panel-head\)\s*\{[^}]*display:\s*grid;[^}]*grid-auto-rows:\s*max-content;/s)
  const desktopBlock = css.match(/@media \(min-width: 1180px\) \{[\s\S]*?@container sw-record \(min-width: 940px\) \{([\s\S]*?)\n  \}\n\}/)?.[1] ?? ''
  expect(desktopBlock).toContain('grid-template-columns: var(--sw-detail-left-w, 256px) minmax(0, 1fr) var(--sw-detail-right-w, 272px);')
  expect(desktopBlock).toContain('grid-template-columns: var(--sw-detail-left-w, 256px) minmax(0, 1fr) var(--sw-sidebar-width-icon, 52px);')
  expect(desktopBlock).toContain('height: var(--sw-record-detail-height, calc(100dvh - 104px));')
  expect(desktopBlock).toContain('min-height: 480px;')
  expect(desktopBlock).toContain('align-items: stretch;')
  expect(desktopBlock).toMatch(/\.sw-rc-detail-summary,\s*\.sw-rc-activity,\s*\.sw-rc-associations\s*\{[^}]*min-height:\s*0;[^}]*height:\s*100%;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;[^}]*scrollbar-gutter:\s*stable;/s)
  expect(desktopBlock).toMatch(/\.sw-rc-activity,\s*\.sw-rc-associations\s*\{[^}]*padding-block-start:\s*0;/s)
  expect(desktopBlock).toMatch(/\.sw-rc-activity > \.sw-tabs,\s*\.sw-rc-associations > \.sw-rc-panel-head\s*\{[^}]*position:\s*sticky;[^}]*top:\s*0;[^}]*z-index:\s*2;[^}]*flex-shrink:\s*0;[^}]*min-height:\s*max-content;[^}]*margin:\s*0;[^}]*padding-block-start:\s*var\(--sw-card-toolbar-pad-y, 14px\);[^}]*background:\s*var\(--sw-surface\);/s)
  expect(desktopBlock).toMatch(/\.sw-rc-activity > \.sw-tabs\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*stretch;[^}]*height:\s*auto;/s)
})

it('wraps quick-action buttons naturally without zero-basis flex compression', () => {
  const css = readFileSync(join(__dirname, '../src/records.css'), 'utf8')
  const quickActionRule = css.match(/\.sw-rc-quick-actions \[data-slot="button"\]\s*\{([^}]*)\}/)?.[1] ?? ''
  expect(quickActionRule).toContain('flex: 1 1 auto;')
  expect(quickActionRule).toContain('min-width: fit-content;')
  expect(quickActionRule).not.toContain('flex: 1;')
})

it('supports v2 slots, copyable code, controlled right-rail collapse, and all 6 sub-primitives', async () => {
  const user = userEvent.setup()
  const onCopyCode = vi.fn()
  const onEditOwner = vi.fn()
  const onBannerAction = vi.fn()
  const onSelectStep = vi.fn()
  const onQuickClick = vi.fn()
  const onEmptyAdd = vi.fn()
  const onRightCollapsedChange = vi.fn()

  function ControlledHarness() {
    const [collapsed, setCollapsed] = React.useState(false)
    return (
      <RecordDetailLayout
        code="PRJ-2026-041"
        copyableCode
        onCopyCode={onCopyCode}
        title="互易校准仪"
        subtitle="声学计量产线"
        status={<StatusPill tone="warn">方案设计</StatusPill>}
        metric="38%"
        onBack={vi.fn()}
        rightCollapsed={collapsed}
        onRightCollapsedChange={next => {
          setCollapsed(next)
          onRightCollapsedChange(next)
        }}
        actions={(
          <RecordQuickActions
            items={[
              { id: 'a1', label: '记推进', icon: <span>+</span>, onClick: onQuickClick },
              { id: 'a2', label: '提卡点', icon: <span>!</span> },
              { id: 'a3', label: '发评审', icon: <span>R</span> },
              { id: 'a4', label: '导出', icon: <span>E</span> },
            ]}
          />
        )}
        miniMetrics={[
          { id: 'm1', label: '交付完成', value: '2/4', tone: 'accent' },
          { id: 'm2', label: '阻断项', value: '2 项', tone: 'danger' },
        ]}
        properties={[{
          id: 'p1',
          title: '基础属性',
          content: (
            <RecordPropertyGroup
              items={[
                { label: '负责人', value: '张工', editable: true, onEdit: onEditOwner },
                { label: '只读项', value: '声学计量仪器' },
              ]}
            />
          ),
        }]}
        lifecycleBar={(
          <RecordDetailStepper
            steps={[
              { id: 's1', label: '概念立项' },
              { id: 's2', label: '方案设计' },
              { id: 's3', label: '样机验证' },
            ]}
            currentStepId="s2"
            onSelectStep={onSelectStep}
          />
        )}
        focusBanner={(
          <RecordFocusBanner
            tone="danger"
            title="2 项一票否决卡点"
            description="解除后方可进入样机验证"
            actionLabel="查看卡点"
            onAction={onBannerAction}
          />
        )}
        tabs={[{ id: 'overview', label: '概览', content: <div>概览主体</div> }]}
        related={(
          <>
            <RecordRelatedGroup
              title="关联产品"
              items={[{ id: 'prd', code: 'PRD-CRY2623', title: 'CRY2623 工业声学成像仪', meta: 'MP' }]}
            />
            <RecordRelatedGroup
              title="关联变更单"
              items={[]}
              emptyActionLabel="添加变更单"
              onEmptyAction={onEmptyAdd}
            />
          </>
        )}
      />
    )
  }

  render(<ControlledHarness />)

  // Copyable code
  await user.click(screen.getByRole('button', { name: '复制编号 PRJ-2026-041' }))
  expect(onCopyCode).toHaveBeenCalledWith('PRJ-2026-041')

  // Single-source lifecycle stepper
  const stepper = screen.getByRole('navigation', { name: '生命周期阶段' })
  expect(stepper.querySelector('[aria-current="step"]')?.textContent).toContain('方案设计')
  await user.click(within(stepper).getByRole('button', { name: /样机验证/ }))
  expect(onSelectStep).toHaveBeenCalledWith('s3', expect.objectContaining({ id: 's3', label: '样机验证' }))

  // Quick actions + mini metrics + editable/readonly property group
  await user.click(screen.getByRole('button', { name: '记推进' }))
  expect(onQuickClick).toHaveBeenCalledOnce()
  expect(screen.getByText('2/4')).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '编辑负责人' }))
  expect(onEditOwner).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', { name: '编辑只读项' })).toBeNull()

  // Focus banner CTA
  await user.click(screen.getByRole('button', { name: '查看卡点' }))
  expect(onBannerAction).toHaveBeenCalledOnce()

  // Empty related group collapses to quiet single-line button
  await user.click(screen.getByRole('button', { name: '添加变更单' }))
  expect(onEmptyAdd).toHaveBeenCalledOnce()

  // Controlled right-rail collapse
  const toggle = screen.getByRole('button', { name: '收起关联对象' })
  const columns = toggle.closest('.sw-rc-columns')!
  expect(columns.getAttribute('data-expanded')).toBe('true')
  await user.click(toggle)
  expect(onRightCollapsedChange).toHaveBeenCalledWith(true)
  expect(columns.getAttribute('data-expanded')).toBe('false')
  expect(columns.getAttribute('data-right-collapsed')).toBe('true')
})

it('supports rightCollapsible=false and defaultRightCollapsed=true', () => {
  const { rerender } = render(
    <RecordDetailLayout
      code="T-1"
      title="默认收起"
      onBack={vi.fn()}
      defaultRightCollapsed
      tabs={[{ id: 'a', label: '概览', content: '内容' }]}
      related={<div>关联</div>}
    />,
  )
  const toggle = screen.getByRole('button', { name: '展开关联对象' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(document.getElementById(toggle.getAttribute('aria-controls')!)?.hidden).toBe(true)

  rerender(
    <RecordDetailLayout
      code="T-2"
      title="固定右栏"
      onBack={vi.fn()}
      rightCollapsible={false}
      tabs={[{ id: 'a', label: '概览', content: '内容' }]}
      related={<div>常驻关联</div>}
    />,
  )
  expect(screen.queryByRole('button', { name: /关联对象/ })).toBeNull()
  expect(screen.getByText('常驻关联')).toBeTruthy()
})

it('renders engineering-wide and workflow-2col presets with expected slots and structure', () => {
  const { rerender } = render(
    <RecordDetailLayout
      preset="engineering-wide"
      code="MOD-128"
      title="128 阵元模组"
      headerSummary={<span>总子件 7 项</span>}
      onBack={vi.fn()}
      rightTitle="器件检查器"
      tabs={[{ id: 'bom', label: '多级 BOM', content: <div>BOM 树表</div> }]}
      related={<div>子件参数</div>}
    />,
  )

  const article = screen.getByRole('article', { name: '128 阵元模组' })
  expect(article.dataset.preset).toBe('engineering-wide')
  expect(screen.queryByRole('region', { name: '对象摘要' })).toBeNull()
  expect(article.querySelector('[data-slot="record-detail-header-summary"]')?.textContent).toContain('总子件 7 项')
  expect(screen.getByRole('complementary', { name: '器件检查器' }).textContent).toContain('子件参数')

  rerender(
    <RecordDetailLayout
      preset="workflow-2col"
      code="CAPA-019"
      title="8D 质量流程"
      onBack={vi.fn()}
      rightTitle="合规追溯"
      lifecycleBar={<RecordDetailStepper steps={[{ id: 'd1', label: 'D1' }, { id: 'd2', label: 'D2' }]} currentStepId="d2" />}
      properties={[{ id: 'meta', title: '合规元信息', content: <div>严重等级 Major</div> }]}
      tabs={[{ id: 'steps', label: '顺序推进', content: <div>步骤区</div> }]}
      related={<div>追溯链</div>}
    />,
  )

  const wfArticle = screen.getByRole('article', { name: '8D 质量流程' })
  expect(wfArticle.dataset.preset).toBe('workflow-2col')
  expect(wfArticle.querySelector('[data-slot="record-detail-workflow-header"]')).toBeTruthy()
  expect(within(wfArticle).getByRole('navigation', { name: '生命周期阶段' })).toBeTruthy()
  const rightRail = within(wfArticle).getByRole('complementary', { name: '合规追溯' })
  expect(rightRail.textContent).toContain('严重等级 Major')
  expect(rightRail.textContent).toContain('追溯链')
})

it('auto-collapses right rail on preferWideCanvas tabs, restores on return, and respects manual override', async () => {
  const user = userEvent.setup()
  render(
    <RecordDetailLayout
      code="OPP-205"
      title="宽表让宽测试"
      onBack={vi.fn()}
      tabs={[
        { id: 'timeline', label: '推进记录', content: <div>记录区</div> },
        { id: 'quote', label: '报价明细', preferWideCanvas: true, content: <div>宽表区</div> },
      ]}
      related={<div>关联对象内容</div>}
    />,
  )

  const columns = document.querySelector('.sw-rc-columns')!
  expect(columns.getAttribute('data-expanded')).toBe('true')

  // Switch to wide tab -> auto collapse to 40px slim rail
  await user.click(screen.getByRole('tab', { name: '报价明细' }))
  expect(columns.getAttribute('data-expanded')).toBe('false')
  expect(columns.getAttribute('data-smart-collapsed')).toBe('true')

  // Switch back to normal tab -> auto restore expanded
  await user.click(screen.getByRole('tab', { name: '推进记录' }))
  expect(columns.getAttribute('data-expanded')).toBe('true')
  expect(columns.getAttribute('data-smart-collapsed')).toBeNull()

  // Switch to wide tab again, then manually expand -> manual override respected on return
  await user.click(screen.getByRole('tab', { name: '报价明细' }))
  expect(columns.getAttribute('data-expanded')).toBe('false')
  await user.click(screen.getByRole('button', { name: '展开关联对象' }))
  expect(columns.getAttribute('data-expanded')).toBe('true')
  await user.click(screen.getByRole('tab', { name: '推进记录' }))
  expect(columns.getAttribute('data-expanded')).toBe('true')
})

it('supports accessible keyboard resizing with clamping and localStorage persistence', async () => {
  const user = userEvent.setup()
  const storageKey = 'test-detail-layout-widths'
  window.localStorage.removeItem(storageKey)

  render(
    <RecordDetailLayout
      code="OPP-RESIZE"
      title="可拖拽分栏测试"
      resizable
      storageKey={storageKey}
      onBack={vi.fn()}
      tabs={[{ id: 'main', label: '主区', content: <div>内容</div> }]}
      related={<div>关联</div>}
    />,
  )

  const leftResizer = screen.getByRole('separator', { name: '调整左栏宽度' })
  const rightResizer = screen.getByRole('separator', { name: '调整关联对象宽度' })
  expect(leftResizer.getAttribute('aria-valuenow')).toBe('256')
  expect(rightResizer.getAttribute('aria-valuenow')).toBe('272')

  leftResizer.focus()
  await user.keyboard('{ArrowRight}')
  expect(leftResizer.getAttribute('aria-valuenow')).toBe('272')
  await user.keyboard('{End}')
  expect(leftResizer.getAttribute('aria-valuenow')).toBe('380')
  await user.keyboard('{Home}')
  expect(leftResizer.getAttribute('aria-valuenow')).toBe('200')

  rightResizer.focus()
  await user.keyboard('{ArrowLeft}')
  expect(rightResizer.getAttribute('aria-valuenow')).toBe('288')

  const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
  expect(saved).toEqual({ left: 200, right: 288 })
  window.localStorage.removeItem(storageKey)
})

it('supports inline click-to-edit (Enter submit, Esc cancel, select without native <select>, disabled silent)', async () => {
  const user = userEvent.setup()
  const onSaveText = vi.fn()
  const onSaveSelect = vi.fn()
  const onSaveDisabled = vi.fn()

  function EditableHarness() {
    const [text, setText] = React.useState('初始计划')
    const [team, setTeam] = React.useState('east')
    return (
      <RecordPropertyGroup
        title="商机属性"
        items={[
          {
            label: '下次跟进',
            editable: {
              value: text,
              type: 'text',
              onSave: next => {
                setText(next)
                onSaveText(next)
              },
            },
          },
          {
            label: '负责小组',
            editable: {
              value: team,
              type: 'select',
              options: [
                { value: 'east', label: '华东销售组' },
                { value: 'south', label: '华南销售组' },
              ],
              onSave: next => {
                setTeam(next)
                onSaveSelect(next)
              },
            },
          },
          {
            label: '只读大区',
            editable: {
              value: '华东大区',
              disabled: true,
              onSave: onSaveDisabled,
            },
          },
        ]}
      />
    )
  }

  render(<EditableHarness />)

  // Disabled item degrades silently with no edit button
  expect(screen.getByText('华东大区')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '编辑只读大区' })).toBeNull()

  // Escape cancels without calling onSave
  await user.click(screen.getByRole('button', { name: '编辑下次跟进' }))
  const input = screen.getByRole<HTMLInputElement>('textbox', { name: '编辑下次跟进' })
  await user.clear(input)
  await user.type(input, '临时草稿{Escape}')
  expect(onSaveText).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: '编辑下次跟进' }).textContent).toContain('初始计划')

  // Enter commits new value
  await user.click(screen.getByRole('button', { name: '编辑下次跟进' }))
  const input2 = screen.getByRole<HTMLInputElement>('textbox', { name: '编辑下次跟进' })
  await user.clear(input2)
  await user.type(input2, '周五复核合同{Enter}')
  expect(onSaveText).toHaveBeenCalledWith('周五复核合同')
  expect(screen.getByRole('button', { name: '编辑下次跟进' }).textContent).toContain('周五复核合同')

  // Select mode uses custom listbox (zero native <select>)
  await user.click(screen.getByRole('button', { name: '编辑负责小组' }))
  expect(document.querySelector('select')).toBeNull()
  const listbox = screen.getByRole('listbox', { name: '编辑负责小组' })
  await user.click(within(listbox).getByRole('option', { name: '华南销售组' }))
  expect(onSaveSelect).toHaveBeenCalledWith('south')
  expect(screen.getByRole('button', { name: '编辑负责小组' }).textContent).toContain('华南销售组')
})

it('collapses completed steps, unlocks advance when required gate checklist items are checked, and advances workflow', async () => {
  const user = userEvent.setup()
  const onAdvance = vi.fn()

  function WorkflowHarness() {
    const [checked, setChecked] = React.useState(false)
    const [advanced, setAdvanced] = React.useState(false)
    const steps: RecordWorkflowStep[] = [
      {
        id: 'd1',
        code: 'D1',
        title: '成立小组',
        status: 'completed',
        summary: '已组建 5 人小组',
        content: <div>D1 复核正文</div>,
      },
      {
        id: 'd4',
        code: 'D4',
        title: '根因分析',
        status: advanced ? 'completed' : 'current',
        summary: advanced ? '根因已归档' : undefined,
        gateChecklist: [
          { id: 'g1', label: '完成 5-Why 分析', checked: true, required: true },
          { id: 'g2', label: '声学实验室签核', checked, required: true },
        ],
        onToggleGateItem: (id, next) => {
          if (id === 'g2') setChecked(next)
        },
      },
      {
        id: 'd5',
        code: 'D5',
        title: '永久纠正',
        status: advanced ? 'current' : 'upcoming',
        content: <div>D5 纠正方案正文</div>,
      },
    ]
    return (
      <RecordWorkflowAccordion
        steps={steps}
        advanceLabel="流转至下一阶段"
        onAdvance={step => {
          onAdvance(step.id)
          setAdvanced(true)
        }}
      />
    )
  }

  render(<WorkflowHarness />)

  // Completed D1 is collapsed by default and shows 1-line summary
  expect(screen.getByText('已组建 5 人小组')).toBeTruthy()
  expect(screen.queryByText('D1 复核正文')).toBeNull()

  // Clicking D1 expands for review
  await user.click(screen.getByRole('button', { name: /D1.*成立小组/ }))
  expect(screen.getByText('D1 复核正文')).toBeTruthy()

  // Current D4 is open by default and advance button is disabled with progress (1/2)
  const advanceBtn = screen.getByRole<HTMLButtonElement>('button', { name: '流转至下一阶段 (1/2)' })
  expect(advanceBtn.disabled).toBe(true)

  // Checking last required gate unlocks advance button live
  await user.click(screen.getByRole('checkbox', { name: '声学实验室签核' }))
  const unlockedBtn = screen.getByRole<HTMLButtonElement>('button', { name: '流转至下一阶段 (2/2)' })
  expect(unlockedBtn.disabled).toBe(false)

  // Advancing calls onAdvance and opens D5
  await user.click(unlockedBtn)
  expect(onAdvance).toHaveBeenCalledWith('d4')
  expect(screen.getByText('D5 纠正方案正文')).toBeTruthy()
})

it('collapses system logs in TimelineList when collapseSystemLogs is enabled and preserves default behavior when omitted', async () => {
  const user = userEvent.setup()
  const items = [
    { id: '1', kind: 'comment' as const, status: 'comment' as const, actor: '销售组', time: '10:00', detail: '客户确认方案' },
    { id: '2', kind: 'system' as const, status: 'info' as const, actor: '系统', time: '09:30', detail: '阶段自动变更为商务评审' },
    { id: '3', kind: 'milestone' as const, status: 'approved' as const, actor: '交付组', time: '09:00', detail: '排期已对齐' },
  ]

  // Without collapseSystemLogs -> all items visible, no toggle button
  const { rerender } = render(<TimelineList items={items} label="默认时间轴" />)
  expect(screen.queryByRole('button', { name: /系统变更/ })).toBeNull()
  expect(screen.getByText('阶段自动变更为商务评审')).toBeTruthy()

  // With collapseSystemLogs -> system item hidden by default, toggle expands inline in chronological order
  rerender(<TimelineList items={items} label="降噪时间轴" collapseSystemLogs />)
  expect(screen.queryByText('阶段自动变更为商务评审')).toBeNull()
  expect(screen.getByText('客户确认方案')).toBeTruthy()
  expect(screen.getByText('排期已对齐')).toBeTruthy()

  const toggle = screen.getByRole('button', { name: '显示系统变更 (1)' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  await user.click(toggle)

  expect(screen.getByRole('button', { name: '隐藏系统变更 (1)' }).getAttribute('aria-expanded')).toBe('true')
  const list = screen.getByRole('list', { name: '降噪时间轴' })
  const rows = within(list).getAllByRole('listitem')
  expect(rows).toHaveLength(3)
  expect(rows[1]?.getAttribute('data-kind')).toBe('system')
  expect(rows[1]?.textContent).toContain('阶段自动变更为商务评审')
})
