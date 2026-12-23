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
