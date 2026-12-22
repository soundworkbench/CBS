// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  CollectionView, type CollectionColumnOption, type CollectionFilterDef, type CollectionFilterValues,
  type CollectionSavedView, type CollectionSort, type CollectionViewPreset, type CollectionViewProps,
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
    views={views} filters={filters} columns={columns}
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
  await user.click(button(/我负责的/))
  expect(names()).toEqual(['T1', 'T3'])
  expect(status()).toBe('2 / 4 项')
  // A scenario is not a filter condition.
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
  update({ views: undefined })
  expect(document.querySelector('[data-slot="saved-views-bar"]')).toBeNull()
  expect(screen.queryByRole('button', { name: '保存视图' })).toBeNull()
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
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
  await user.click(button('排序'))
  await user.click(screen.getByRole('menuitemradio', { name: '工时' }))
  await user.keyboard('{Escape}')
  await user.click(button('列显隐'))
  await user.click(screen.getByRole('menuitemcheckbox', { name: '负责人' }))
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  await user.click(button('保存视图'))
  await user.type(screen.getByRole('textbox', { name: '视图名称' }), '停工任务{Enter}')
  expect(saved.mock.lastCall![0][0]).toMatchObject({ label: '停工任务', value: {
    scope: 'risk', filters: { status: ['已暂停'] }, sort: { key: 'hours', direction: 'asc' },
    columns: ['name', 'status'], mode: 'cards',
  } })
  expect(button(/停工任务.*1/).getAttribute('aria-pressed')).toBe('true')

  // Leaving the view also leaves the layout it brought along.
  await user.click(button(/全部/))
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
    return <CollectionView<Task> label="任务" items={tasks} getItemId={task => task.id} views={views}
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
  expect(button('状态 · 2')).toBeTruthy()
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
  await user.click(button('清除筛选'))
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
})

it('sorts in both directions with blanks last and returns to the default order', async () => {
  const { user } = setup({ defaultVisibleColumns: ['name', 'hours'] })
  await user.click(button('排序'))
  expect(screen.getByRole('menuitemradio', { name: '降序' }).getAttribute('aria-disabled')).toBe('true')
  await user.click(screen.getByRole('menuitemradio', { name: '工时' }))
  expect(names()).toEqual(['T2', 'T1', 'T4', 'T3'])
  await user.click(screen.getByRole('menuitemradio', { name: '降序' }))
  expect(names()).toEqual(['T4', 'T1', 'T2', 'T3'])
  await user.keyboard('{Escape}')
  expect(button('排序 · 工时')).toBeTruthy()
  expect(screen.getByRole('columnheader', { name: '工时' }).getAttribute('aria-sort')).toBe('descending')
  await user.click(button('排序 · 工时'))
  await user.click(screen.getByRole('menuitemradio', { name: '默认顺序' }))
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
})

it('hides and restores columns but keeps the primary one', async () => {
  const { user } = setup()
  expect(headers()).toEqual(['任务', '状态', '负责人'])
  await user.click(button('列显隐'))
  expect(screen.getByRole('menuitemcheckbox', { name: '任务' }).getAttribute('aria-disabled')).toBe('true')
  await user.click(screen.getByRole('menuitemcheckbox', { name: '状态' }))
  await user.click(screen.getByRole('menuitemcheckbox', { name: '工时' }))
  await user.keyboard('{Escape}')
  expect(headers()).toEqual(['任务', '负责人', '工时'])
  await user.click(button('列显隐'))
  await user.click(screen.getByRole('menuitem', { name: '恢复默认' }))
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
  expect(screen.queryByRole('button', { name: '列显隐' })).toBeNull()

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
  expect(status()).toBe('48 项')
  expect(button(/全部.*48/)).toBeTruthy()
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '校准' } })
  expect(changes.search).toHaveBeenLastCalledWith('校准')
  await user.click(button('状态'))
  await user.click(screen.getByRole('option', { name: '已完成' }))
  expect(changes.filter).toHaveBeenLastCalledWith({ status: ['已完成'] })
  await user.keyboard('{Escape}')
  await user.click(button('排序'))
  await user.click(screen.getByRole('menuitemradio', { name: '工时' }))
  expect(changes.sort).toHaveBeenLastCalledWith({ key: 'hours', direction: 'asc' })
  await user.keyboard('{Escape}')
  await user.click(button('列显隐'))
  await user.click(screen.getByRole('menuitemcheckbox', { name: '状态' }))
  expect(changes.columns).toHaveBeenLastCalledWith(['name', 'status'])
  await user.keyboard('{Escape}')
  await user.click(screen.getByRole('radio', { name: '卡片视图' }))
  expect(changes.mode).toHaveBeenLastCalledWith('cards')
  // Nothing moves until the parent supplies new values.
  expect(headers()).toEqual(['任务'])
  expect(names()).toHaveLength(4)
  update({ ...controlled, search: '校准', filterValues: { status: ['已完成'] }, sort: { key: 'hours', direction: 'desc' }, visibleColumns: ['name', 'status'] })
  expect(names()).toEqual(['T1', 'T2', 'T3', 'T4'])
  expect(headers()).toEqual(['任务', '状态'])
  expect(button('状态 · 1')).toBeTruthy()
})
