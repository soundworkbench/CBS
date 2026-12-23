// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Lab } from '../lab/Lab'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('scrollBy', vi.fn())
  URL.createObjectURL = vi.fn(() => 'blob:lab')
  URL.revokeObjectURL = vi.fn()
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

function openLab(query = '') {
  history.replaceState(null, '', '/kit-lab/?page=feed' + query)
  render(<Lab />)
}
const main = () => within(screen.getByRole('main'))
const press = (name: string | RegExp) => fireEvent.click(main().getByRole('button', { name }))
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }))
const stories = () => main().getAllByRole('article').length
const param = (name: string) => new URLSearchParams(location.search).get(name)
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })

it('loads on through a failure to the end', async () => {
  openLab()
  expect(stories()).toBe(5)
  press('加载更多')
  await wait(700)
  expect(stories()).toBe(10)
  press('加载更多')
  await wait(700)
  expect(stories()).toBe(10)
  press('重试')
  await wait(700)
  expect(stories()).toBe(12)
  expect(main().getByText('已显示全部')).toBeTruthy()
})

it('narrows, stars and reads the feed', () => {
  openLab()
  press(/^新品/)
  expect(stories()).toBe(4)
  // Nothing new came from there, so the choice is not on offer.
  expect(main().getByRole<HTMLButtonElement>('button', { name: /^公众号/ }).disabled).toBe(true)
  fireEvent.change(main().getByRole('searchbox'), { target: { value: '查无此事' } })
  expect(main().getByText('没有匹配的记录')).toBeTruthy()
  press('重置')
  fireEvent.change(main().getByRole('searchbox'), { target: { value: '成像' } })
  expect(stories()).toBe(2)
  expect(main().getAllByText('成像', { selector: 'mark' }).length).toBeGreaterThan(1)
  const [first] = main().getAllByRole('article')
  const star = within(first!).getByRole('button', { name: '收藏' })
  fireEvent.click(star)
  expect(star.getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(first!.hasAttribute('data-read')).toBe(false)
  fireEvent.click(within(first!).getByText(/新机集成/))
  expect(within(screen.getByRole('dialog')).getByText('同一事件')).toBeTruthy()
  expect(param('record')).toBe('S-01')
  expect(first!.hasAttribute('data-read')).toBe(true)
})

it('compares selected products and keeps the feed while looking at them', async () => {
  openLab()
  press('加载更多')
  await wait(700)
  choose('产品图库')
  expect(param('view')).toBe('card')
  expect(stories()).toBe(9)
  await wait(300)
  fireEvent.click(main().getByRole('checkbox', { name: '对比手持一级声级计' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(main().getByRole<HTMLButtonElement>('button', { name: '再选 1 款即可对比' }).disabled).toBe(true)
  fireEvent.click(main().getByRole('checkbox', { name: '对比个体噪声剂量计' }))
  press('对比参数')
  const table = within(within(screen.getByRole('dialog')).getByRole('table'))
  expect(table.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(expect.arrayContaining(['手持一级声级计', '个体噪声剂量计']))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))
  choose('行业动态')
  expect(param('view')).toBeNull()
  expect(stories()).toBe(10)
})

it.each(['', '&view=card'])('offers its scenes in the address%s', async view => {
  openLab(view)
  const count = stories()
  choose('图片失败兜底')
  expect(param('scene')).toBe('broken')
  await wait(300)
  for (const image of document.querySelectorAll('.sw-avatar img, .sw-feed-media img')) fireEvent.error(image)
  // The next cover of a story fails as well.
  for (let left = 3; left && document.querySelector('.sw-feed-media img'); left--) {
    for (const image of document.querySelectorAll('.sw-feed-media img')) fireEvent.error(image)
  }
  expect(stories()).toBe(count)
  expect(document.querySelectorAll('.sw-feed-media .sw-media, .sw-avatar:not([data-status="initial"])')).toHaveLength(0)
  expect(main().queryAllByText('暂无图片')).toHaveLength(view ? count : 0)
  choose('空态')
  expect(main().getAllByText(/^暂无/).length).toBeGreaterThan(0)
  expect(main().queryByRole('group', { name: '快捷筛选' })).toBeNull()
  choose('加载中')
  expect(main().getByText(/^正在读取/)).toBeTruthy()
  choose('正常数据')
  expect(stories()).toBe(count)
  expect(param('scene')).toBeNull()
})

it.each([['S-01', 5], ['S-08', 10], ['S-12', 12]])('opens a shared %s, whichever batch it is in', (id, count) => {
  openLab('&record=' + id)
  expect(document.querySelectorAll('.sw-feed-card')).toHaveLength(count)
  expect(within(screen.getByRole('dialog')).getByText(id)).toBeTruthy()
  expect(document.querySelector(`[data-record-id="${id}"]`)!.closest('article')!.hasAttribute('data-read')).toBe(true)
})

it('says so when a shared record is gone, and leads back', () => {
  openLab('&record=S-99')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(main().getByText(/没有找到编号为 S-99 的动态/)).toBeTruthy()
  expect(stories()).toBe(5)
  press('查看全部动态')
  expect(main().queryByText(/没有找到/)).toBeNull()
  expect(param('record')).toBeNull()
  cleanup()
  openLab('&view=card&record=XX-1')
  press('查看全部产品')
  expect(param('record')).toBeNull()
})

it('shares the scene along with the record, and offers the address without a clipboard', async () => {
  const writeText = vi.fn(async (_: string) => {})
  vi.stubGlobal('navigator', Object.create(navigator, { clipboard: { value: { writeText }, configurable: true } }))
  openLab('&scene=broken')
  const copy = () => fireEvent.click(within(main().getAllByRole('article')[1]!).getByRole('button', { name: /复制/ }))
  copy()
  await wait(0)
  const shared = new URL(writeText.mock.calls[0]![0])
  expect(['page', 'record', 'scene'].map(name => shared.searchParams.get(name))).toEqual(['feed', 'S-02', 'broken'])
  expect(screen.queryByRole('dialog')).toBeNull()

  const byHand = () => screen.getByRole<HTMLInputElement>('textbox', { name: '链接地址' }).value
  writeText.mockRejectedValueOnce(new Error('denied'))
  copy()
  await wait(0)
  expect(byHand()).toBe(shared.href)
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
  copy()
  expect(byHand()).toBe(shared.href)
})

it('opens each related report on its own, from the card and from the details', () => {
  openLab()
  const [first] = main().getAllByRole('article')
  fireEvent.click(within(first!).getByRole('button', { name: '另 2 条相关' }))
  const read = (name: RegExp, text: RegExp) => {
    fireEvent.click(within(first!).getByRole('button', { name }))
    const dialog = within(screen.getByRole('dialog', { name }))
    expect(dialog.getByText(text)).toBeTruthy()
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }))
  }
  read(/现场试用/, /食品厂的空压站/)
  read(/四种做法/, /肥皂水/)
  expect(param('record')).toBeNull()
  fireEvent.click(within(first!).getByText(/新机集成/))
  fireEvent.click(within(screen.getByRole('dialog')).getByText(/四种做法/))
  expect(screen.getByRole('dialog', { name: /四种做法/ })).toBeTruthy()
})

it('takes one channel from either control, and keeps a measured 0 in the details and the comparison', () => {
  openLab()
  const pressed = () => within(screen.getByRole('group', { name: '渠道', hidden: true })).queryAllByRole('button', { pressed: true, hidden: true }).map(button => button.textContent)
  press('渠道')
  fireEvent.click(screen.getByRole('option', { name: /官网/ }))
  fireEvent.click(screen.getByRole('option', { name: /公众号/ }))
  expect(pressed()).toHaveLength(1)
  expect(pressed()[0]).toContain('公众号')
  cleanup()

  openLab('&view=card&record=YS-C94')
  expect(within(screen.getByRole('dialog')).getByText('0 dB')).toBeTruthy()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '关闭' }))
  const card = main().getByRole('article', { name: '一级声校准器' })
  expect(within(card).getByText('0 dB')).toBeTruthy()
  for (const name of ['对比一级声校准器', '对比手持一级声级计']) fireEvent.click(main().getByRole('checkbox', { name }))
  press('对比参数')
  expect(within(within(screen.getByRole('dialog')).getByRole('table')).getByText('0 dB')).toBeTruthy()
})
