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
  RelatedRecordsSection,
  RelativeAgeIndicator,
  TimelineList,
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
