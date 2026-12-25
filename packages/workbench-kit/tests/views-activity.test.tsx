// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ActivityComposer, AudioSummaryCard, SavedViewsBar, TimelineList, type ActivityEntry } from '../src/records'
import { CollectionSample } from '../lab/Collection'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function views() {
  const change = vi.fn()
  render(<SavedViewsBar<string> label="项目视图" density="compact" onChange={change}
    presets={[
      { id: 'all', label: '全部项目', value: '', isDefault: true, count: 10 },
      { id: 'risk', label: '风险预警', value: 'risk', locked: true, count: 0 },
    ]}
    currentValue="传感组" actions={<button>看板</button>} />)
  return change
}

it('switches views with one tab stop, wraps arrow navigation and keeps presets immutable', async () => {
  const user = userEvent.setup()
  const change = views()
  const all = screen.getByRole('button', { name: /全部项目.*10/, pressed: true })
  const risk = screen.getByRole('button', { name: /风险预警.*0/ })
  expect(all.tabIndex).toBe(0)
  expect(risk.tabIndex).toBe(-1)
  expect(screen.getByRole('img', { name: '锁定' })).toBeTruthy()
  await user.click(risk)
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ value: 'risk' }))
  await user.keyboard('{ArrowRight}')
  expect(document.activeElement).toBe(all)
  await user.keyboard('{ArrowLeft}')
  expect(document.activeElement).toBe(risk)
  expect(risk.getAttribute('aria-pressed')).toBe('true')
  await user.keyboard('{Home}')
  expect(document.activeElement).toBe(all)
  await user.keyboard('{End}')
  expect(document.activeElement).toBe(risk)
  expect(screen.queryByRole('button', { name: /管理视图/ })).toBeNull()
  expect(screen.getByRole('button', { name: '看板' })).toBeTruthy()
})

it('scrolls only the strip horizontally to reveal the active view without calling scrollIntoView or scrolling ancestors', () => {
  const scrollIntoView = vi.spyOn(HTMLElement.prototype, 'scrollIntoView')
  const change = vi.fn()
  const presets = [
    { id: 'v1', label: '全部项目', value: 'all', isDefault: true },
    { id: 'v2', label: '进行中', value: 'active' },
    { id: 'v3', label: '已归档', value: 'archived' },
  ] as const

  const { container, rerender } = render(
    <main className="sw-content">
      <SavedViewsBar<string> label="项目视图" presets={presets} currentValue="all" activeId="v1" onChange={change} />
    </main>,
  )

  const main = container.querySelector<HTMLElement>('main.sw-content')!
  const strip = container.querySelector<HTMLDivElement>('.sw-rc-view-strip')!
  const buttons = Array.from(strip.querySelectorAll('button'))
  main.scrollTop = 0
  strip.scrollLeft = 0

  expect(scrollIntoView).not.toHaveBeenCalled()
  expect(main.scrollTop).toBe(0)

  const rect = (left: number, width: number): DOMRect => ({
    x: left, y: 0, left, right: left + width, top: 0, bottom: 32, width, height: 32, toJSON: () => ({}),
  })
  vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue(rect(24, 200))
  // v3 overflows to the right of the strip [24, 224]
  vi.spyOn(buttons[2]!, 'getBoundingClientRect').mockReturnValue(rect(260, 80))

  rerender(
    <main className="sw-content">
      <SavedViewsBar<string> label="项目视图" presets={presets} currentValue="archived" activeId="v3" onChange={change} />
    </main>,
  )

  expect(scrollIntoView).not.toHaveBeenCalled()
  expect(main.scrollTop).toBe(0)
  expect(strip.scrollLeft).toBe(116) // (260 + 80) - (24 + 200)

  // v1 is now off to the left of the strip
  vi.spyOn(buttons[0]!, 'getBoundingClientRect').mockReturnValue(rect(-40, 80))

  rerender(
    <main className="sw-content">
      <SavedViewsBar<string> label="项目视图" presets={presets} currentValue="all" activeId="v1" onChange={change} />
    </main>,
  )

  expect(scrollIntoView).not.toHaveBeenCalled()
  expect(main.scrollTop).toBe(0)
  expect(strip.scrollLeft).toBe(52) // 116 + (-40 - 24)
})

it('validates, saves, renames and confirms removal of a session view', async () => {
  const user = userEvent.setup()
  const change = views()
  const click = (name: string | RegExp) => user.click(screen.getByRole('button', { name }))
  await click('保存当前视图')
  const name = screen.getByRole('textbox', { name: '视图名称' })
  await user.type(name, '   ')
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '保存' }).disabled).toBe(true)
  await user.type(name, '全部项目')
  expect(screen.getByRole('alert')).toBeTruthy()
  await user.clear(name)
  await user.type(name, '  我的项目  {Enter}')
  expect(change).toHaveBeenCalledWith(expect.objectContaining({ value: '传感组', label: '我的项目' }))
  await click('管理视图 我的项目')
  const rename = screen.getByRole('textbox')
  await user.clear(rename)
  await user.type(rename, '待标定')
  await click('重命名')
  expect(screen.getByRole('button', { name: '待标定', pressed: true })).toBeTruthy()
  await click('管理视图 待标定')
  await click('删除视图')
  await click('取消')
  expect(screen.getByRole('textbox')).toBeTruthy()
  await click('删除视图')
  await click('确认删除')
  expect(screen.queryByRole('button', { name: '待标定' })).toBeNull()
  expect(screen.getByRole('button', { name: /全部项目/, pressed: true })).toBeTruthy()
  expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'all' }))
})

it('restores a saved query and carries the filters across ledger presentation modes', async () => {
  const community = { AllCommunityModule: {}, themeQuartz: { withParams: (params: object) => params } }
  const AgGridReact = (props: { rowData?: any[]; columnDefs?: any[] }) => (
    <div role="grid">
      <div role="row">{(props.columnDefs ?? []).map(col => <div key={col.colId} role="columnheader">{col.headerName}</div>)}</div>
      {(props.rowData ?? []).map((row, idx) => <div key={idx} role="row">{row.title ?? row.code ?? idx}</div>)}
    </div>
  )
  vi.stubGlobal('requirejs', ([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact } : community))
  try {
    render(<CollectionSample />)
    await screen.findByRole('grid')
    const search = screen.getByRole<HTMLInputElement>('searchbox')
    fireEvent.change(search, { target: { value: '传感组' } })
    fireEvent.click(screen.getByRole('button', { name: '另存' }))
    fireEvent.change(screen.getByRole('textbox', { name: '视图名称' }), { target: { value: '传感器研发' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '清除全部筛选' }))
    expect(search.value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: /传感器研发.*3/ }))
    expect(search.value).toBe('传感组')
    fireEvent.click(screen.getByRole('radio', { name: '卡片视图' }))
    expect(screen.getByRole('status').textContent).toBe('筛选出 3 / 10 条')
    fireEvent.click(screen.getByRole('radio', { name: '列表视图' }))
    await screen.findByRole('grid')
    expect(screen.getAllByRole('row')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: /逾期与风险/ }))
    expect(search.value).toBe('')
    expect(screen.getAllByRole('row')).toHaveLength(3)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('keeps the draft through type changes, rejects whitespace and emits a timeline item with follow-up tags', async () => {
  const user = userEvent.setup()
  const submit = vi.fn<(entry: ActivityEntry) => void>()
  render(<ActivityComposer actor="验证组" onSubmit={submit} />)
  await user.click(screen.getByRole('button', { name: '记跟进' }))
  const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '跟进记录' })
  await user.type(input, '   ')
  fireEvent.submit(screen.getByRole('form'))
  expect(submit).not.toHaveBeenCalled()
  await user.type(input, '核对采样频率  ')
  for (const label of ['通话纪要', '提卡点', '建任务']) {
    await user.click(screen.getByRole('button', { name: label }))
    expect(document.activeElement).toBe(input)
  }
  await user.type(screen.getByLabelText('负责人'), '信号组')
  fireEvent.change(screen.getByLabelText('下次跟进'), { target: { value: '2026-06-18T09:30' } })
  await user.click(screen.getByRole('button', { name: '保存任务' }))
  expect(submit).toHaveBeenCalledOnce()
  const entry = submit.mock.calls[0]![0]
  expect(entry).toMatchObject({ kind: '任务', actor: '验证组', owner: '信号组',
    followUpAt: '2026-06-18T09:30', content: '核对采样频率' })
  render(<TimelineList items={[entry]} />)
  const event = within(screen.getByRole('listitem'))
  expect(event.getByText('核对采样频率')).toBeTruthy()
  expect(event.getByText(/负责人 信号组/)).toBeTruthy()
  expect(event.getByText(/下次跟进 2026-06-18 09:30/)).toBeTruthy()
  await user.click(screen.getByRole('button', { name: '记跟进' }))
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '跟进记录' }).value).toBe('')
})

it('renders notes without fake playback and toggles an action', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const { container } = render(<AudioSummaryCard durationSeconds={75} points={['确认量程', '周五试机']}
    actions={[{ id: 'verify', label: '安排标定' }]} onActionChange={change} />)
  expect(container.querySelector('audio')).toBeNull()
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.getByText('通话时长 1:15')).toBeTruthy()
  expect(screen.getAllByRole('definition')).toHaveLength(2)
  const action = screen.getByRole('checkbox', { name: '安排标定' })
  await user.click(action)
  expect(action.getAttribute('aria-checked')).toBe('true')
  expect(change).toHaveBeenCalledWith('verify', true)
})

it('syncs play, seek, rate and errors with the media element and resets for another call', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const { container, rerender } = render(<AudioSummaryCard audioUrl="/call.ogg" points={['确认试机']} />)
  const audio = container.querySelector('audio')!
  Object.defineProperty(audio, 'duration', { value: 122 })
  fireEvent.durationChange(audio)
  fireEvent.click(screen.getByRole('button', { name: '播放录音' }))
  expect(play).toHaveBeenCalledOnce()
  fireEvent.play(audio)
  fireEvent.click(screen.getByRole('button', { name: '暂停录音' }))
  expect(pause).toHaveBeenCalledOnce()
  fireEvent.pause(audio)
  fireEvent.click(screen.getByRole('button', { name: /播放倍速/ }))
  expect(audio.playbackRate).toBe(1.25)
  fireEvent.change(screen.getByRole('slider'), { target: { value: '34' } })
  expect(audio.currentTime).toBe(34)
  audio.currentTime = 69
  fireEvent.timeUpdate(audio)
  expect(screen.getByText('1:09 / 2:02')).toBeTruthy()
  fireEvent.error(audio)
  expect(screen.getByRole('alert')).toBeTruthy()
  rerender(<AudioSummaryCard audioUrl="/next.ogg" durationSeconds={30} points={['复核']} />)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getByText('0:00 / 0:30')).toBeTruthy()
})
