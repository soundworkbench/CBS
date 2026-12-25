// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  CollectionView, type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
  type CollectionGanttProps, type CollectionSavedView, type CollectionSort, type CollectionViewPreset,
  type CollectionViewProps,
} from '../src'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

interface Task {
  id: string
  name: string
  status: string
  owner: string
  group: string
  hours: number | null
  due: string
  late: boolean
}

const tasks: Task[] = [
  { id: 'T1', name: '校准光路', status: '进行中', owner: '甲', group: '光学', hours: 12, due: '2026-03-02', late: true },
  { id: 'T2', name: '复核量程', status: '待评审', owner: '乙', group: '传感', hours: 3, due: '2026-03-10', late: false },
  { id: 'T3', name: '整理报告', status: '已完成', owner: '甲', group: '传感', hours: null, due: '2026-02-20', late: false },
  { id: 'T4', name: '更换探头', status: '已暂停', owner: '丙', group: '光学', hours: 25, due: '2026-03-05T18:00:00', late: true },
]

const views: CollectionViewPreset<Task>[] = [
  { id: 'all', label: '全部' },
  { id: 'mine', label: '我负责的', matches: task => task.owner === '甲' },
  { id: 'risk', label: '逾期与风险', matches: task => task.late },
]
const filters: CollectionFilterDef<Task>[] = [
  { key: 'status', label: '状态' },
  { key: 'owner', label: '负责人', searchable: true },
  { key: 'group', label: '分组' },
  { key: 'late', label: '逾期', type: 'boolean' },
  { key: 'hours', label: '工时', type: 'number' },
  { key: 'due', label: '截止日期', type: 'date' },
]
const columns: CollectionColumnOption<Task>[] = [
  { key: 'name', label: '任务' }, { key: 'status', label: '状态' }, { key: 'owner', label: '负责人' },
  { key: 'hours', label: '工时', align: 'right', defaultHidden: true },
]

function setup(props: Partial<CollectionViewProps<Task>> = {}) {
  const view = (next = props) => <CollectionView<Task> label="任务" items={tasks} getItemId={task => task.id}
    tableEngine="native" views={views} filters={filters} columns={columns}
    sortOptions={[{ key: 'hours', label: '工时' }, { key: 'due', label: '截止日期' }]} {...next} />
  const result = render(view())
  return { ...result, user: userEvent.setup(), update: (next: Partial<CollectionViewProps<Task>>) => result.rerender(view(next)) }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
// An open menu hides the page behind it from assistive technology.
const names = () => within(screen.getByRole('table', { name: '任务', hidden: true })).getAllByRole('row', { hidden: true }).slice(1)
  .map(row => tasks.find(task => row.textContent!.includes(task.name))!.id)
const status = () => screen.getByRole('status').textContent
const headers = () => screen.getAllByRole('columnheader').map(header => header.textContent)

it('shows plain presets with counts, applies their scope and drops the bar without views', async () => {
  const { user, update } = setup()
  const bar = within(screen.getByRole('group', { name: '任务视图' }))
  expect(bar.getAllByRole('button').map(view => view.textContent)).toEqual(['全部4', '我负责的2', '逾期与风险2'])
  expect(bar.queryByRole('img')).toBeNull()
  expect(bar.getByRole('button', { pressed: true }).textContent).toBe('全部4')
  expect(screen.queryByRole('status')).toBeNull()
  await user.click(button(/我负责的/))
  expect(names()).toEqual(['T1', 'T3'])
  expect(status()).toBe('筛选出 2 / 4 条')
  // A scenario is not a filter condition.
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  update({ views: undefined })
  expect(document.querySelector('[data-slot="saved-views-bar"]')).toBeNull()
  expect(screen.queryByRole('button', { name: '保存视图' })).toBeNull()
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
  expect(status()).toBe('共 4 条')
})

it('saves the query and layout as a view and restores all of it', async () => {
  const saved = vi.fn<(views: CollectionSavedView[]) => void>()
  const { user } = setup({ modes: ['list', 'cards'], onSavedViewsChange: saved })
  await user.click(button(/逾期与风险/))
  await user.type(screen.getByRole('searchbox'), 'T')
  await user.clear(screen.getByRole('searchbox'))
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: /已暂停/ }))
  await user.keyboard('{Escape}')
  await user.click(button('显示'))
  await user.click(screen.getByRole('menuitemradio', { name: '工时' }))
  await user.keyboard('{Escape}')
  await user.click(button(/^显示 · 工时/))
  await user.click(screen.getByRole('menuitemcheckbox', { name: '负责人' }))
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  await user.click(button('另存'))
  await user.type(screen.getByRole('textbox', { name: '视图名称' }), '停工任务{Enter}')
  expect(saved.mock.lastCall![0][0]).toMatchObject({ label: '停工任务', value: {
    scope: 'risk', filters: { status: ['已暂停'] }, sort: { key: 'hours', direction: 'asc' },
    columns: ['name', 'status'], mode: 'cards',
  } })
  expect(button(/停工任务.*1/).getAttribute('aria-pressed')).toBe('true')

  // Leaving the view also leaves the layout it brought along.
  await user.click(button(/^全部/))
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
  expect(headers()).toEqual(['任务', '状态', '负责人'])
  await user.click(button(/停工任务/))
  expect(screen.getByRole('radio', { name: '卡片视图', checked: true })).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 3 }).map(title => title.textContent)).toEqual(['更换探头'])
})

it('keeps a layout chosen by hand when switching between presets', async () => {
  const { user } = setup({ modes: ['list', 'cards'] })
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  await user.click(button(/我负责的/))
  expect(screen.getByRole('radio', { name: '卡片视图', checked: true })).toBeTruthy()
})

it('gives a new view its own id next to persisted views', async () => {
  let current: CollectionSavedView[] = []
  function Persisted() {
    const [saved, setSaved] = React.useState(current)
    return <CollectionView<Task> label="任务" items={tasks} getItemId={task => task.id} tableEngine="native" views={views}
      savedViews={saved} onSavedViewsChange={next => { current = next; setSaved(next) }} />
  }
  const save = (name: string) => {
    fireEvent.click(button('保存视图'))
    fireEvent.change(screen.getByRole('textbox', { name: '视图名称' }), { target: { value: name } })
    fireEvent.click(button('保存'))
  }
  render(<Persisted />)
  save('第一份')
  cleanup()
  render(<Persisted />)
  save('第二份')
  expect(current.map(view => view.label)).toEqual(['第一份', '第二份'])
  expect(new Set(current.map(view => view.id)).size).toBe(2)
})

it('combines multi-select facets, counts against the other filters and resets everything', async () => {
  const { user } = setup()
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: /进行中/ }))
  await user.click(screen.getByRole('option', { name: /已完成/ }))
  await user.keyboard('{Escape}')
  expect(button(/^状态：\s*进行中 \+1$/)).toBeTruthy()
  expect(names()).toEqual(['T1', 'T3'])

  await user.click(button('负责人'))
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['甲2', '乙0', '丙0'])
  await user.type(screen.getByPlaceholderText('搜索负责人…'), '甲')
  expect(screen.getAllByRole('option')).toHaveLength(1)
  await user.click(screen.getByRole('option'))
  await user.keyboard('{Escape}')
  await user.click(button('分组'))
  await user.click(screen.getByRole('option', { name: /传感/ }))
  await user.keyboard('{Escape}')
  expect(names()).toEqual(['T3'])

  await user.click(button('重置'))
  expect(names()).toHaveLength(4)
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  expect(button('状态')).toBeTruthy()
})

it('clears the search field in one click and offers a way out of an empty result', async () => {
  const { user } = setup({ searchPlaceholder: '搜索名称…' })
  const search = screen.getByPlaceholderText<HTMLInputElement>('搜索名称…')
  expect(screen.queryByRole('button', { name: '清空搜索' })).toBeNull()
  await user.type(search, '探头')
  expect(names()).toEqual(['T4'])
  await user.click(button('清空搜索'))
  expect(search.value).toBe('')
  expect(document.activeElement).toBe(search)
  await user.type(search, '无此任务')
  expect(screen.getByText('没有匹配的记录')).toBeTruthy()
  await user.click(button('清除全部筛选'))
  expect(names()).toHaveLength(4)
})

it('adds a secondary filter from the menu, edits its pill and removes it', async () => {
  const { user } = setup()
  for (const label of ['逾期', '工时', '截止日期']) expect(screen.queryByRole('button', { name: label })).toBeNull()
  await user.click(button('添加筛选'))
  expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['逾期', '工时', '截止日期'])
  await user.click(screen.getByRole('option', { name: '逾期' }))
  await user.click(screen.getByRole('option', { name: /是/ }))
  expect(names()).toEqual(['T1', 'T4'])
  await user.click(button('返回筛选字段'))
  await user.click(screen.getByRole('option', { name: '工时' }))
  await user.type(screen.getByRole('spinbutton', { name: '最小值' }), '20')
  await user.keyboard('{Escape}')
  const pills = within(screen.getByRole('group', { name: '已启用的筛选条件' }))
  expect(pills.getByRole('button', { name: /工时：\s*20 起/ })).toBeTruthy()
  expect(names()).toEqual(['T4'])

  await user.click(pills.getByRole('button', { name: '移除工时' }))
  expect(document.activeElement).toBe(button('添加筛选'))
  expect(names()).toEqual(['T1', 'T4'])
  // The pill outlasts its last option while it is being edited.
  await user.click(pills.getByRole('button', { name: /逾期：\s*是/ }))
  await user.click(screen.getByRole('option', { name: /是/ }))
  await user.click(screen.getByRole('option', { name: /否/ }))
  expect(names()).toEqual(['T2', 'T3'])
  await user.click(screen.getByRole('option', { name: /否/ }))
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('group', { name: '已启用的筛选条件' })).toBeNull()
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
})

it('includes the last day of a date range and flags a reversed range', async () => {
  const { user } = setup()
  await user.click(button('添加筛选'))
  await user.click(screen.getByRole('option', { name: '截止日期' }))
  fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-03-02' } })
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-03-05' } })
  expect(names()).toEqual(['T1', 'T4'])
  fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-03-08' } })
  expect(screen.getByRole('alert').textContent).toBe('开始日期不能大于结束日期')
  // The last valid range still applies.
  expect(names()).toEqual(['T1', 'T4'])
})

it('sorts in both directions with blanks last and returns to the default order', async () => {
  const { user } = setup({ defaultVisibleColumns: ['name', 'hours'] })
  await user.click(button('显示'))
  expect(screen.getByRole('menuitemradio', { name: '降序' }).getAttribute('aria-disabled')).toBe('true')
  await user.click(screen.getByRole('menuitemradio', { name: '工时' }))
  expect(names()).toEqual(['T2', 'T1', 'T4', 'T3'])
  await user.click(screen.getByRole('menuitemradio', { name: '降序' }))
  expect(names()).toEqual(['T4', 'T1', 'T2', 'T3'])
  await user.keyboard('{Escape}')
  expect(screen.getByRole('columnheader', { name: '工时' }).getAttribute('aria-sort')).toBe('descending')
  await user.click(button('显示'))
  await user.click(screen.getByRole('menuitemradio', { name: '默认顺序' }))
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
})

it('hides and restores columns but keeps the primary one', async () => {
  const { user } = setup()
  expect(headers()).toEqual(['任务', '状态', '负责人'])
  await user.click(button('显示'))
  expect(screen.getByRole('menuitemcheckbox', { name: '任务' }).getAttribute('aria-disabled')).toBe('true')
  await user.click(screen.getByRole('menuitemcheckbox', { name: '状态' }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: '工时' }))
  await user.keyboard('{Escape}')
  expect(headers()).toEqual(['任务', '负责人', '工时'])
  await user.click(button('显示'))
  await user.click(screen.getByRole('menuitem', { name: '恢复默认列' }))
  expect(headers()).toEqual(['任务', '状态', '负责人'])
})

it('switches between the list, cards, tree and board and hides a switcher with one mode', async () => {
  const group = (id: string) => ({ id, title: id, data: { ...tasks[0]!, id, name: id },
    children: tasks.filter(task => task.group === id).map(task => ({ id: task.id, title: task.name, data: task })) })
  const { user, update } = setup({
    modes: ['list', 'cards', 'tree', 'board'],
    tree: { nodes: [group('光学'), group('传感'), { ...group('空组') }], columns: [{ key: 'owner', label: '负责人', render: task => task.owner }] },
    board: { columns: [{ id: '进行中', title: '进行中' }, { id: '已暂停', title: '已暂停' }], getColumnId: task => task.status },
    renderDetail: task => <p>详情 {task.id}</p>,
  })
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4)
  await user.click(button('显示'))
  expect(screen.queryByRole('menuitemcheckbox')).toBeNull()
  await user.keyboard('{Escape}')

  screen.getByRole('radio', { name: '卡片视图' }).focus()
  await user.keyboard('{ArrowRight}')
  const tree = within(screen.getByRole('treegrid', { name: '任务' }))
  expect(tree.getByText('空组')).toBeTruthy()
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: /待评审/ }))
  await user.keyboard('{Escape}')
  expect(tree.getAllByRole('row').slice(1).map(row => row.getAttribute('aria-level'))).toEqual(['1', '2'])
  expect(tree.queryByText('空组')).toBeNull()
  // Group rows open too, and the arrow keys follow the visible rows.
  await user.click(tree.getByText('传感'))
  expect(screen.getByText('详情 传感')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(screen.getByText('详情 T2')).toBeTruthy()
  await user.click(button('关闭'))
  await user.click(button('重置'))

  await user.click(screen.getByRole('radio', { name: '看板视图' }))
  expect(within(screen.getByRole('region', { name: '已暂停' })).getByText('更换探头')).toBeTruthy()
  update({ modes: ['list'] })
  expect(screen.queryByRole('radiogroup')).toBeNull()
  expect(names()).toHaveLength(4)
})

it('opens the drawer from the row or the keyboard and steps across pages', async () => {
  const { user } = setup({ pageSize: 2, renderDetail: task => <p>详情 {task.id}</p>, defaultSort: { key: 'hours', direction: 'asc' } })
  expect(names()).toEqual(['T2', 'T1'])
  await user.click(screen.getByText('待评审'))
  expect(screen.getByText('详情 T2')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(screen.getByText('详情 T4')).toBeTruthy()
  await user.click(button('关闭'))
  expect(names()).toEqual(['T4', 'T3'])
  button('更换探头').focus()
  await user.keyboard('{Enter}')
  expect(screen.getByText('详情 T4')).toBeTruthy()
  await user.click(button('关闭'))
  await user.type(screen.getByRole('searchbox'), '校准')
  expect(names()).toEqual(['T1'])
})

it('passes only visible records to bulk actions and clears the selection when the query changes', async () => {
  const run = vi.fn()
  const props = { bulkActions: (items: Task[], clear: () => void) =>
    <button onClick={() => { run(items.map(item => item.id)); clear() }}>归档</button> }
  const { user, update } = setup(props)
  await user.click(screen.getByRole('checkbox', { name: '选择校准光路' }))
  await user.click(screen.getByRole('checkbox', { name: '选择复核量程' }))
  expect(screen.getByRole('checkbox', { name: '全选本页' }).getAttribute('aria-checked')).toBe('mixed')
  update({ ...props, items: tasks.slice(1) })
  expect(screen.getByText('已选 1 项')).toBeTruthy()
  await user.click(button('归档'))
  expect(run).toHaveBeenCalledWith(['T2'])
  expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()
  await user.click(screen.getByRole('checkbox', { name: '全选本页' }))
  await user.type(screen.getByRole('searchbox'), '探')
  expect(screen.queryByRole('region', { name: '批量操作' })).toBeNull()
})

it('leaves the query to the server in manual mode and follows controlled values', async () => {
  const changes = { filter: vi.fn(), sort: vi.fn(), search: vi.fn(), columns: vi.fn(), mode: vi.fn() }
  const { user, update } = setup()
  const controlled = {
    manual: true, totalCount: 48, search: '', filterValues: {} as CollectionFilterValues, sort: null as CollectionSort | null,
    visibleColumns: ['name'], displayMode: 'list', modes: ['list', 'cards'],
    onSearchChange: changes.search, onFilterValuesChange: changes.filter, onSortChange: changes.sort,
    onVisibleColumnsChange: changes.columns, onDisplayModeChange: changes.mode,
    views: [{ id: 'all', label: '全部', count: 48 }],
  } satisfies Partial<CollectionViewProps<Task>>
  update(controlled)
  expect(screen.queryByRole('status')).toBeNull()
  expect(button(/全部.*48/)).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '校准' } })
  expect(changes.search).toHaveBeenLastCalledWith('校准')
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: '已完成' }))
  expect(changes.filter).toHaveBeenLastCalledWith({ status: ['已完成'] })
  await user.keyboard('{Escape}')
  await user.click(button('显示'))
  await user.click(screen.getByRole('menuitemradio', { name: '工时' }))
  expect(changes.sort).toHaveBeenLastCalledWith({ key: 'hours', direction: 'asc' })
  await user.keyboard('{Escape}')
  await user.click(button('显示'))
  await user.click(screen.getByRole('menuitemcheckbox', { name: '状态' }))
  expect(changes.columns).toHaveBeenLastCalledWith(['name', 'status'])
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(changes.mode).toHaveBeenLastCalledWith('cards')
  // Nothing moves until the parent supplies new values.
  expect(headers()).toEqual(['任务'])
  expect(names()).toHaveLength(4)
  update({ ...controlled, search: '校准', filterValues: { status: ['已完成'] }, sort: { key: 'hours', direction: 'desc' }, visibleColumns: ['name', 'status'] })
  expect(status()).toBe('筛选出 48 条')
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
  expect(headers()).toEqual(['任务', '状态'])
  expect(button(/^状态：\s*已完成$/)).toBeTruthy()
})

/* Regressions ------------------------------------------------------------- */

const archive = (run: (ids: string[]) => void) => ({ bulkActions: (items: Task[]) =>
  <button onClick={() => run(items.map(item => item.id))}>归档</button> })
const bulkBar = () => screen.queryByRole('region', { name: '批量操作' })

it.each([
  ['loading', { loading: true }, '正在更新，暂不能批量操作'],
  ['a failed request', { error: '出错了' }, '加载失败，暂不能批量操作'],
])('withholds bulk writes during %s and offers them again afterwards', async (_, state, reason) => {
  const run = vi.fn()
  const props = archive(run)
  const { user, update } = setup(props)
  await user.click(screen.getByRole('checkbox', { name: '选择校准光路' }))
  update({ ...props, ...state })
  expect(screen.queryByRole('button', { name: '归档' })).toBeNull()
  expect(within(bulkBar()!).getByText(reason)).toBeTruthy()
  expect(within(bulkBar()!).getByRole('button', { name: '清除选择' })).toBeTruthy()
  // Only what the new response still contains can be edited.
  update({ ...props, items: tasks.map(task => ({ ...task, name: task.name + '（新）' })) })
  await user.click(button('归档'))
  expect(run.mock.calls).toEqual([[['T1']]])
})

it('treats a blank error string as no error and tells an empty list from an empty result', () => {
  const { update } = setup({ error: '' })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(names()).toHaveLength(4)
  update({ error: '  ' })
  expect(names()).toHaveLength(4)
  update({ items: [], error: '' })
  expect(screen.getByText('暂无记录')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '清除全部筛选' })).toBeNull()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '校准' } })
  expect(screen.getByText('没有匹配的记录')).toBeTruthy()
  fireEvent.click(button('清除全部筛选'))
  expect(screen.getByText('暂无记录')).toBeTruthy()
})

it('cycles a header through three states, shared with the display menu', async () => {
  const change = vi.fn()
  const { user } = setup({ defaultVisibleColumns: ['name', 'hours'], onSortChange: change })
  const header = () => screen.getByRole('columnheader', { name: '工时' })
  const sort = () => within(header()).getByRole('button')
  expect(within(screen.getByRole('columnheader', { name: '任务' })).queryByRole('button')).toBeNull()
  expect(header().getAttribute('align')).toBe('right')
  await user.click(sort())
  expect(header().getAttribute('aria-sort')).toBe('ascending')
  expect(names()).toEqual(['T2', 'T1', 'T4', 'T3'])
  await user.click(button('显示'))
  expect(screen.getByRole('menuitemradio', { name: '工时' }).getAttribute('aria-checked')).toBe('true')
  await user.keyboard('{Escape}')
  await user.click(sort())
  expect(header().getAttribute('aria-sort')).toBe('descending')
  expect(names()).toEqual(['T4', 'T1', 'T2', 'T3'])
  await user.click(sort())
  expect(header().hasAttribute('aria-sort')).toBe(false)
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
  expect(change.mock.calls.map(([next]) => next?.direction ?? null)).toEqual(['asc', 'desc', null])
})

const groupA: CollectionViewPreset<Task>[] = [
  { id: 'optics', label: '光学类', state: { filters: { group: ['光学'] } } }, { id: 'all', label: '全部' },
]

it('marks a changed view, restores its own conditions and keeps clearing apart from resetting', async () => {
  const { user } = setup({ views: groupA })
  expect(names()).toEqual(['T1', 'T4'])
  expect(screen.queryByRole('img', { name: '已修改' })).toBeNull()
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  await user.type(screen.getByRole('searchbox'), '探头')
  expect(names()).toEqual(['T4'])
  expect(within(screen.getByRole('button', { pressed: true })).getByRole('img', { name: '已修改' })).toBeTruthy()
  // A preset cannot be overwritten.
  expect(screen.queryByRole('button', { name: '更新视图' })).toBeNull()
  expect(button('另存')).toBeTruthy()
  await user.click(button('重置'))
  expect(names()).toEqual(['T1', 'T4'])
  expect(screen.queryByRole('img', { name: '已修改' })).toBeNull()
  await user.click(button('清除全部筛选'))
  expect(names()).toHaveLength(4)
  expect(screen.getByRole('img', { name: '已修改' })).toBeTruthy()
  await user.click(button('放弃更改'))
  expect(names()).toEqual(['T1', 'T4'])
  expect(screen.queryByRole('button', { name: '放弃更改' })).toBeNull()
})

it('updates a saved view in place and leaves locked and read-only views alone', async () => {
  const mine: CollectionSavedView = { id: 'own', label: '甲的任务', value: { scope: 'all', filters: { owner: ['甲'] } } }
  const save = vi.fn()
  function Host({ locked, readOnly }: { locked?: boolean; readOnly?: boolean }) {
    const [saved, setSaved] = React.useState<readonly CollectionSavedView[]>([mine])
    return <CollectionView<Task> label="任务" items={tasks} getItemId={task => task.id} tableEngine="native" views={views} filters={filters}
      columns={columns} defaultViewId="own" savedViews={saved.map(view => ({ ...view, locked }))}
      onSavedViewsChange={readOnly ? undefined : next => { save(next); setSaved(next) }} />
  }
  const user = userEvent.setup()
  const { rerender } = render(<Host />)
  expect(names()).toEqual(['T1', 'T3'])
  await user.type(screen.getByRole('searchbox'), '报告')
  await user.click(button('更新视图'))
  expect(save.mock.lastCall![0]).toMatchObject([{ id: 'own', value: { search: '报告', filters: { owner: ['甲'] } } }])
  expect(screen.queryByRole('img', { name: '已修改' })).toBeNull()

  await user.type(screen.getByRole('searchbox'), '无')
  rerender(<Host locked />)
  expect(screen.queryByRole('button', { name: /管理视图|更新视图/ })).toBeNull()
  expect(button('另存')).toBeTruthy()
  rerender(<Host readOnly />)
  expect(screen.queryByRole('button', { name: /管理视图|更新视图|另存|保存视图/ })).toBeNull()
  expect(button('放弃更改')).toBeTruthy()
})

it('never submits a reversed range and keeps the draft for correction', async () => {
  const change = vi.fn()
  const { user } = setup({ manual: true, onFilterValuesChange: change })
  await user.click(button('添加筛选'))
  await user.click(screen.getByRole('option', { name: '工时' }))
  const [from, to] = screen.getAllByRole<HTMLInputElement>('spinbutton')
  fireEvent.change(from!, { target: { value: '8' } })
  fireEvent.change(to!, { target: { value: '2' } })
  expect([from!.value, to!.value]).toEqual(['8', '2'])
  expect(change.mock.calls).toEqual([[{ hours: ['8', ''] }]])
  for (const input of [from!, to!]) {
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe('最小值不能大于最大值')
  }
  fireEvent.change(to!, { target: { value: '20.5' } })
  expect(change).toHaveBeenLastCalledWith({ hours: ['8', '20.5'] })
  expect(screen.queryByRole('alert')).toBeNull()
  await user.click(button('清空范围'))
  expect(change).toHaveBeenLastCalledWith({})
  expect(from!.value).toBe('')
})

it('reports one kind of choice in the option list and moves the highlight without choosing', async () => {
  const { user } = setup()
  await user.click(button('状态'))
  const list = screen.getByRole('listbox', { name: '状态' })
  expect(list.getAttribute('aria-multiselectable')).toBe('true')
  expect(document.activeElement).toBe(list)
  await user.keyboard('{ArrowDown}')
  const options = screen.getAllByRole('option')
  expect(list.getAttribute('aria-activedescendant')).toBe(options[1]!.id)
  expect(options.map(option => option.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false', 'false'])
  expect(options.some(option => option.hasAttribute('aria-selected'))).toBe(false)
  await user.keyboard(' ')
  expect(options[1]!.getAttribute('aria-checked')).toBe('true')
  await user.keyboard('{Escape}')
  expect(document.activeElement).toBe(button(/^状态：/))
  expect(names()).toEqual(['T2'])
})

it('shows server pages as they are, asks for page one once and drops the selection with the page', async () => {
  const requests = vi.fn()
  const run = vi.fn()
  function Host() {
    const [query, setQuery] = React.useState({ offset: 4, filters: {} as CollectionFilterValues })
    const [selected, setSelected] = React.useState<readonly string[]>([])
    React.useEffect(() => { requests(query) }, [query])
    return <>
      <button onClick={() => setQuery({ offset: 0, filters: {} })}>浏览器后退</button>
      <output data-testid="selected">{selected.join()}</output>
      <CollectionView<Task> label="任务" items={tasks} getItemId={task => task.id} tableEngine="native" columns={columns} filters={filters} manual
        modes={['list', 'cards']} totalCount={12} pageSize={2} offset={query.offset} {...archive(run)}
        onPageChange={offset => setQuery(previous => ({ ...previous, offset }))} filterValues={query.filters}
        onFilterValuesChange={next => setQuery(previous => ({ ...previous, filters: next }))}
        selectedIds={selected} onSelectedIdsChange={setSelected} />
    </>
  }
  const user = userEvent.setup()
  render(<Host />)
  const picked = () => screen.getByTestId('selected').textContent
  const pick = () => user.click(screen.getByRole('checkbox', { name: '选择校准光路' }))
  const current = () => screen.getByRole('navigation', { name: '任务分页' }).querySelector('[aria-current]')?.textContent
  // Four records arrived although the page size says two.
  expect(names()).toHaveLength(4)
  expect(current()).toBe('3')
  await pick()
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(picked()).toBe('T1')
  expect(bulkBar()).toBeNull()
  await user.click(screen.getByRole('radio', { name: '列表视图' }))
  expect(bulkBar()).toBeTruthy()

  requests.mockClear()
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: '已完成' }))
  await user.keyboard('{Escape}')
  expect(requests.mock.calls).toEqual([[{ offset: 0, filters: { status: ['已完成'] } }]])
  expect(picked()).toBe('')
  await pick()
  await user.click(button('下一页'))
  expect(picked()).toBe('')
  await pick()
  // The parent can change the query as well.
  await user.click(button('浏览器后退'))
  expect(picked()).toBe('')
  expect(current()).toBe('1')
})

it('keeps the header in view on request', () => {
  const { container, update } = setup({ stickyHeader: true })
  expect(container.querySelector('.sw-table-frame')!.hasAttribute('data-sticky-header')).toBe(true)
  update({})
  expect(container.querySelector('.sw-table-frame')!.hasAttribute('data-sticky-header')).toBe(false)
})

it('moves conditions that do not fit into a counted menu instead of a second line', async () => {
  const width = (value: (element: HTMLElement) => number) => ({ configurable: true, get(this: HTMLElement) { return value(this) } })
  const client = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 700)
  const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')!
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', width(element =>
    element.classList.contains('sw-cv-pill') ? 150 : 100))
  try {
    const { user } = setup({ defaultFilterValues: { status: ['进行中'], late: ['true'], hours: ['1', ''], due: ['2026-01-01', ''] } })
    const shown = [...document.querySelectorAll<HTMLElement>('[data-filter]')].filter(item => !item.hasAttribute('data-overflow'))
    // Room is left for one. A condition in effect takes it before any filter without a value.
    expect(shown.map(item => item.dataset.filter)).toEqual(['status'])
    expect(document.querySelector('.sw-cv-toolbar')!.hasAttribute('data-narrow')).toBe(false)
    await user.click(button(/^另外 \d 个筛选条件$/))
    await user.click(screen.getAllByRole('option').at(-1)!)
    expect(screen.getByLabelText('开始日期')).toBeTruthy()
  } finally {
    client.mockRestore()
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', own)
  }
})

const tree = {
  nodes: ['光学', '传感'].map(id => ({ id, title: id, data: { ...tasks[0]!, id, name: id },
    children: tasks.filter(task => task.group === id).map(task => ({ id: task.id, title: task.name, data: task })) })),
  columns: [{ key: 'owner', label: '负责人', render: (task: Task) => task.owner }],
}
const treeRows = () => within(screen.getByRole('treegrid')).getAllByRole('row', { hidden: true }).slice(1)
  .map(row => row.querySelector('.sw-rc-tree-name')!.textContent)

it('opens the ancestors of search hits and folds them again once the search is cleared', async () => {
  const { user } = setup({ modes: ['tree'], tree: { ...tree, defaultExpandedLevel: 1 } })
  expect(treeRows()).toEqual(['光学', '传感'])
  await user.type(screen.getByRole('searchbox'), '探头')
  expect(treeRows()).toEqual(['光学', '更换探头'])
  // Folding still works during a search and ends with it.
  await user.click(button('收起光学'))
  expect(treeRows()).toEqual(['光学'])
  await user.click(button('清空搜索'))
  expect(treeRows()).toEqual(['光学', '传感'])
})

it('steps through the tree in the order on display and never into a folded branch', async () => {
  const { user } = setup({ modes: ['tree'], tree: { ...tree, defaultExpandedLevel: 1 }, renderDetail: task => <p>详情 {task.id}</p> })
  await user.click(button('展开传感'))
  await user.click(screen.getByText('光学'))
  expect(screen.getByText('详情 光学')).toBeTruthy()
  expect(screen.queryByText('1 / 4')).toBeNull()
  for (const id of ['传感', 'T2', 'T3', 'T3']) {
    fireEvent.keyDown(window, { key: 'ArrowDown' })
    expect(screen.getByText(`详情 ${id}`)).toBeTruthy()
  }
})

it('returns to the row that opened the drawer, or to the list once the row has gone', async () => {
  const props = { renderDetail: (task: Task) => <p>详情 {task.id}</p> }
  const { user, update } = setup(props)
  await user.click(screen.getByText('待评审'))
  await user.click(button('关闭'))
  await vi.waitFor(() => expect(document.activeElement).toBe(button('复核量程')))
  await user.keyboard('{Enter}')
  update({ ...props, items: tasks.filter(task => task.id !== 'T2') })
  await vi.waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-slot="record-collection-view"]')))
})

it('clears only the list in use with Escape', async () => {
  const user = userEvent.setup()
  render(<>{['甲组', '乙组'].map(label => <CollectionView<Task> key={label} label={label} items={tasks} tableEngine="native" columns={columns}
    getItemId={task => task.id} {...archive(vi.fn())} />)}</>)
  const box = (label: string) => within(screen.getByRole('table', { name: label })).getByRole('checkbox', { name: '选择校准光路' })
  await user.click(box('甲组'))
  await user.click(box('乙组'))
  box('甲组').focus()
  await user.keyboard('{Escape}')
  expect([box('甲组'), box('乙组')].map(item => item.getAttribute('aria-checked'))).toEqual(['false', 'true'])
  await user.keyboard('{Escape}')
  expect(box('乙组').getAttribute('aria-checked')).toBe('false')
})

it('renders the gantt mode button, switches to renderers.gantt and leaves modes without gantt unchanged', async () => {
  const onModeChange = vi.fn()
  const ganttRenderer = vi.fn((items: readonly Task[], context: { onOpen(item: Task): void }) => (
    <div data-testid="gantt-canvas">
      {items.map(item => <button key={item.id} type="button" onClick={() => context.onOpen(item)}>甘特:{item.name}</button>)}
    </div>
  ))
  const { user, container, update } = setup({
    modes: ['list', 'cards', 'gantt'],
    onDisplayModeChange: onModeChange,
    renderers: { gantt: ganttRenderer },
    renderDetail: task => <p>详情 {task.id}</p>,
  })
  const ganttRadio = screen.getByRole('radio', { name: '甘特图视图' })
  expect(ganttRadio.getAttribute('aria-checked')).toBe('false')
  expect(screen.queryByTestId('gantt-canvas')).toBeNull()

  await user.click(ganttRadio)
  expect(onModeChange).toHaveBeenLastCalledWith('gantt')
  expect(ganttRadio.getAttribute('aria-checked')).toBe('true')
  expect(container.querySelector('[data-slot="collection-view"]')?.getAttribute('data-mode')).toBe('gantt')
  expect(ganttRenderer).toHaveBeenCalled()
  expect(screen.getByTestId('gantt-canvas')).toBeTruthy()
  await user.click(button('甘特:校准光路'))
  expect(screen.getByText('详情 T1')).toBeTruthy()
  await user.click(button('关闭'))

  update({ modes: ['list', 'cards'] })
  expect(screen.queryByRole('radio', { name: '甘特图视图' })).toBeNull()
  expect(screen.getAllByRole('radio').map(radio => radio.getAttribute('aria-label'))).toEqual(['列表视图', '卡片视图'])
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
})

it('renders text-only segmented mode switcher labels with intact aria-label and keyboard navigation', async () => {
  const onModeChange = vi.fn()
  const { user } = setup({
    modes: ['list', 'cards', 'tree', 'board', 'gantt'],
    onDisplayModeChange: onModeChange,
  })
  const radios = screen.getAllByRole('radio')
  expect(radios.map(radio => radio.textContent)).toEqual(['列表', '卡片', '树表', '看板', '甘特图'])
  expect(radios.map(radio => radio.getAttribute('aria-label'))).toEqual(['列表视图', '卡片视图', '树表视图', '看板视图', '甘特图视图'])
  expect(radios.every(radio => radio.querySelector('svg') === null)).toBe(true)

  radios[0]!.focus()
  await user.keyboard('{ArrowRight}')
  expect(onModeChange).toHaveBeenLastCalledWith('cards')
  expect(document.activeElement).toBe(radios[1])
  await user.keyboard('{End}')
  expect(onModeChange).toHaveBeenLastCalledWith('gantt')
  expect(document.activeElement).toBe(radios[4])
  await user.keyboard('{Home}')
  expect(onModeChange).toHaveBeenLastCalledWith('list')
  expect(document.activeElement).toBe(radios[0])
})

it('hides redundant toolbar count when views bar is unfiltered and shows filtered or plain total counts', async () => {
  const { user, update } = setup()
  // Views bar present & unfiltered -> hidden.
  expect(screen.queryByRole('status')).toBeNull()
  expect(document.querySelector('.sw-cv-count')).toBeNull()

  // Search/filter active -> shows 筛选出 X / Y 条.
  await user.type(screen.getByRole('searchbox'), '探头')
  expect(status()).toBe('筛选出 1 / 4 条')
  await user.click(button('重置'))
  expect(screen.queryByRole('status')).toBeNull()

  // Without views bar & unfiltered -> shows 共 N 条.
  update({ views: undefined })
  expect(status()).toBe('共 4 条')
  await user.type(screen.getByRole('searchbox'), '报告')
  expect(status()).toBe('筛选出 1 / 4 条')
})

const ganttConfig: CollectionGanttProps = {
  rangeStart: '2026-02-15',
  rangeEnd: '2026-03-20',
  groups: [
    { id: '光学', title: '光学组' },
    { id: '传感', title: '传感组' },
  ],
  items: [
    { id: 'T1', groupId: '光学', title: '校准光路', owner: '甲', start: '2026-02-20', end: '2026-03-02', statusLabel: '进行中', tone: 'info' },
    { id: 'T2', groupId: '传感', title: '复核量程', owner: '乙', start: '2026-03-03', end: '2026-03-10', statusLabel: '待评审', tone: 'warning' },
    { id: 'T3', groupId: '传感', title: '整理报告', owner: '甲', start: '2026-02-16', end: '2026-02-20', statusLabel: '已完成', tone: 'success' },
    { id: 'T4', groupId: '光学', title: '更换探头', owner: '丙', start: '2026-03-01', end: '2026-03-05', statusLabel: '已暂停', tone: 'danger' },
  ],
  dependencies: [{ fromId: 'T1', toId: 'T2' }],
}

const ganttRow = (title: string) =>
  Array.from(document.querySelectorAll<HTMLButtonElement>('.sw-rc-gantt-row'))
    .find(row => row.querySelector('.sw-rc-gantt-name')?.textContent === title)

const ganttRowNames = () =>
  Array.from(document.querySelectorAll<HTMLElement>('.sw-rc-gantt-row .sw-rc-gantt-name')).map(node => node.textContent)

it('renders built-in lazy GanttTimeline, syncs search/filters, and opens DetailDrawer on item click', async () => {
  const onSelectItem = vi.fn()
  const { user } = setup({
    modes: ['list', 'gantt'],
    gantt: { ...ganttConfig, onSelectItem },
    renderDetail: task => <p>详情 {task.id}</p>,
  })
  expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeNull()

  await user.click(screen.getByRole('radio', { name: '甘特图视图' }))
  await vi.waitFor(() => expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeTruthy())
  expect(ganttRowNames()).toEqual(['校准光路', '更换探头', '复核量程', '整理报告'])

  // Clicking a gantt bar opens DetailDrawer and syncs selection state.
  await user.click(ganttRow('校准光路')!)
  expect(onSelectItem).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'T1', title: '校准光路' }))
  expect(screen.getByText('详情 T1')).toBeTruthy()
  expect(ganttRow('校准光路')!.getAttribute('aria-pressed')).toBe('true')

  // Stepping inside DetailDrawer keeps GanttTimeline selection in sync.
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(screen.getByText('详情 T2')).toBeTruthy()
  expect(ganttRow('复核量程')!.getAttribute('aria-pressed')).toBe('true')
  expect(ganttRow('校准光路')!.getAttribute('aria-pressed')).toBe('false')

  await user.click(button('关闭'))
  expect(ganttRow('复核量程')!.getAttribute('aria-pressed')).toBe('false')

  // Search filters GanttTimeline items.
  await user.type(screen.getByRole('searchbox'), '探头')
  expect(ganttRowNames()).toEqual(['更换探头'])
  await user.click(button('清空搜索'))
  expect(ganttRowNames()).toEqual(['校准光路', '更换探头', '复核量程', '整理报告'])

  // Multi-dimensional facet filters narrow GanttTimeline items.
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: /进行中/ }))
  await user.keyboard('{Escape}')
  expect(ganttRowNames()).toEqual(['校准光路'])
})

it('handles loading, empty items, empty search results, and empty schedule in built-in gantt mode', async () => {
  const { user, update } = setup({
    modes: ['list', 'gantt'],
    defaultDisplayMode: 'gantt',
    gantt: ganttConfig,
    loading: true,
    loadingMessage: '加载排期中…',
  })
  expect(document.querySelector('[data-slot="record-collection-loading"]')?.textContent).toContain('加载排期中…')
  expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeNull()

  update({ modes: ['list', 'gantt'], defaultDisplayMode: 'gantt', gantt: ganttConfig, items: [], loading: false, emptyTitle: '暂无任务排期' })
  expect(screen.getByText('暂无任务排期')).toBeTruthy()
  expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeNull()

  update({ modes: ['list', 'gantt'], defaultDisplayMode: 'gantt', gantt: ganttConfig, items: tasks, loading: false })
  await vi.waitFor(() => expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeTruthy())
  await user.type(screen.getByRole('searchbox'), '无此排期任务')
  expect(screen.getByText('没有匹配的记录')).toBeTruthy()
  await user.click(button('清除全部筛选'))
  await vi.waitFor(() => expect(ganttRowNames()).toEqual(['校准光路', '更换探头', '复核量程', '整理报告']))

  // Matched records exist, but none have schedule entries.
  update({ modes: ['list', 'gantt'], defaultDisplayMode: 'gantt', gantt: { ...ganttConfig, items: [] }, items: tasks })
  await vi.waitFor(() => expect(screen.getByText('暂无排期数据')).toBeTruthy())
})

it('prefers custom renderers.gantt over built-in gantt prop', async () => {
  const customRenderer = vi.fn(() => <div data-testid="custom-gantt">自定义甘特</div>)
  const { update } = setup({
    modes: ['list', 'gantt'],
    defaultDisplayMode: 'gantt',
    gantt: ganttConfig,
    renderers: { gantt: customRenderer },
  })
  expect(customRenderer).toHaveBeenCalled()
  expect(screen.getByTestId('custom-gantt')).toBeTruthy()
  expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeNull()

  update({ modes: ['list', 'gantt'], defaultDisplayMode: 'gantt', gantt: ganttConfig, renderers: undefined })
  await vi.waitFor(() => expect(document.querySelector('[data-slot="gantt-timeline"]')).toBeTruthy())
})
