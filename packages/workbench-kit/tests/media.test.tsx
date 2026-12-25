// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  distinctSummary, FeedAction, FeedCard, FeedCover, FeedFilterRail, FeedLayout, FeedStream, formatSpec, HighlightTerms,
  isCoverSize, MediaCacheProvider, MediaCardGrid, MediaThumbnail, QuickFilterStrip, settleQuickFilters, SourceAvatar, VisualEntityCard,
  type FeedCardProps, type FeedFilterGroup, type FeedStreamProps, type MediaRef, type QuickFilterGroup,
} from '../src/media'
import { avatarHue, avatarInitial, createMediaCache } from '../src/media-primitives'
import { CollectionView, type CollectionFilterValues } from '../src/records'

const css = readFileSync(resolve(__dirname, '../src/media-feed.css'), 'utf8')
let made = 0
const revoked: string[] = []

beforeEach(() => {
  made = 0
  revoked.length = 0
  URL.createObjectURL = vi.fn(() => `blob:${++made}`)
  URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url) })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  getSelection()?.removeAllRanges()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const flush = () => act(async () => { await new Promise(done => setTimeout(done)) })
const image = (container: ParentNode = document) => container.querySelector('img')!

function finish(target: HTMLImageElement, width = 800, height = 500) {
  Object.defineProperties(target, { naturalWidth: { value: width }, naturalHeight: { value: height } })
  fireEvent.load(target)
}

/** Settled by the test, so each stage can be looked at. */
function controlled(key: string, bytes = 10) {
  let signal!: AbortSignal
  let done!: (blob: Blob) => void
  let fail!: (error: Error) => void
  const fetch = vi.fn((next: AbortSignal) => {
    signal = next
    return new Promise<Blob>((ok, no) => { done = ok; fail = no })
  })
  const media: MediaRef = { key, alt: `图 ${key}`, resolve: fetch }
  return { media, fetch, aborted: () => signal.aborted, done: () => done(new Blob(['x'.repeat(bytes)])), fail: () => fail(new Error('拒绝访问')) }
}

/** Relative luminance of an HSL colour. */
function luminance(h: number, s: number, l: number) {
  const channel = (n: number) => {
    const k = (n + h / 30) % 12
    const value = l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4
  }
  return .2126 * channel(0) + .7152 * channel(8) + .0722 * channel(4)
}

function stubObserver() {
  const observers: { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; live: boolean }[] = []
  vi.stubGlobal('IntersectionObserver', class {
    entry
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      observers.push(this.entry = { callback, options, live: true })
    }
    observe() {}
    disconnect() { this.entry.live = false }
  })
  return {
    observers,
    reach: () => act(() => {
      for (const { callback, live } of [...observers]) if (live) callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    }),
  }
}

/* -------------------------------------------------------------------------- */
/*  Controlled loading                                                        */
/* -------------------------------------------------------------------------- */

it('shares a request, and drops the image with its last user', async () => {
  const cache = createMediaCache()
  const source = controlled('a')
  const first = cache.acquire(source.media)
  const second = cache.acquire(source.media)
  await Promise.resolve()
  expect(source.fetch).toHaveBeenCalledTimes(1)
  source.done()
  expect(await first.ready).toBe('blob:1')
  expect(await second.ready).toBe('blob:1')
  first.release()
  first.release()
  expect(revoked).toEqual([])
  expect(cache.peek('a')).toBe('blob:1')
  second.release()
  expect(revoked).toEqual(['blob:1'])
  expect(cache.peek('a')).toBeUndefined()
})

it('aborts a request nobody waits for, and makes no address for a late answer', async () => {
  const cache = createMediaCache(1000)
  const source = controlled('a')
  const { ready, release } = cache.acquire(source.media)
  const outcome = expect(ready).rejects.toMatchObject({ name: 'AbortError' })
  await Promise.resolve()
  release()
  expect(source.aborted()).toBe(true)
  source.done()
  await outcome
  expect(URL.createObjectURL).not.toHaveBeenCalled()
})

it('tries again after a failure', async () => {
  const cache = createMediaCache(1000)
  const failing = controlled('a')
  const { ready } = cache.acquire(failing.media)
  await Promise.resolve()
  failing.fail()
  await expect(ready).rejects.toThrow('拒绝访问')
  const next = controlled('a')
  cache.acquire(next.media)
  await Promise.resolve()
  expect(next.fetch).toHaveBeenCalledTimes(1)
})

it('keeps idle images within the limit, dropping the least recently used', async () => {
  const cache = createMediaCache(25)
  async function visit(key: string) {
    const source = controlled(key)
    const { ready, release } = cache.acquire(source.media)
    await Promise.resolve()
    if (source.fetch.mock.calls.length) source.done()
    await ready
    release()
  }
  await visit('a')
  await visit('b')
  await visit('a')
  expect(made).toBe(2)
  await visit('c')
  expect(revoked).toEqual(['blob:2'])
  expect(['a', 'b', 'c'].map(cache.peek)).toEqual(['blob:1', undefined, 'blob:3'])
  cache.clear()
  expect(revoked).toEqual(['blob:2', 'blob:1', 'blob:3'])
})

it('keeps images for a session only, also under strict effects', async () => {
  const source = controlled('a')
  const view = (session: string, shown: boolean) => <React.StrictMode>
    <MediaCacheProvider session={session}>{shown && <MediaThumbnail media={source.media} />}</MediaCacheProvider>
  </React.StrictMode>
  const { rerender, unmount } = render(view('member', true))
  await flush()
  source.done()
  await flush()
  expect(image().getAttribute('src')).toBe('blob:1')
  const requests = source.fetch.mock.calls.length
  rerender(view('member', false))
  expect(revoked).toEqual([])
  rerender(view('member', true))
  // There at once, without asking again.
  expect(image().getAttribute('src')).toBe('blob:1')
  expect(source.fetch).toHaveBeenCalledTimes(requests)
  rerender(view('admin', true))
  await flush()
  expect(revoked).toEqual(['blob:1'])
  expect(source.fetch.mock.calls.length).toBeGreaterThan(requests)
  source.done()
  await flush()
  unmount()
  expect(revoked).toHaveLength(made)
})

/* -------------------------------------------------------------------------- */
/*  MediaThumbnail and SourceAvatar                                           */
/* -------------------------------------------------------------------------- */

it('requests a controlled image only as it comes near', async () => {
  const { reach, observers } = stubObserver()
  const lazy = controlled('lazy')
  const eager = controlled('eager')
  render(<><MediaThumbnail media={lazy.media} /><MediaThumbnail media={eager.media} priority="eager" /></>)
  await flush()
  expect(lazy.fetch).not.toHaveBeenCalled()
  expect(eager.fetch).toHaveBeenCalledTimes(1)
  expect(observers[0]!.options?.rootMargin).toBe('320px')
  reach()
  await flush()
  expect(lazy.fetch).toHaveBeenCalledTimes(1)
  expect(observers.every(observer => !observer.live)).toBe(true)
})

it('collapses without a trace, or keeps the place', async () => {
  const source = controlled('a')
  const { container } = render(<div>
    <MediaThumbnail />
    <MediaThumbnail media={source.media} />
  </div>)
  expect(container.querySelectorAll('.sw-media')).toHaveLength(1)
  await flush()
  source.fail()
  await flush()
  expect(container.firstElementChild!.childElementCount).toBe(0)

  const states: string[] = []
  render(<MediaThumbnail src="/broken.png" alt="" fallback="placeholder" ratio="4/3" fit="contain" onOpen={() => {}}
    onStatusChange={status => states.push(status)} />)
  fireEvent.error(image())
  expect(screen.getByText('暂无图片').closest('.sw-media')!.getAttribute('data-ratio')).toBe('4/3')
  expect(screen.queryByRole('button')).toBeNull()
  expect(states).toEqual(['loading', 'failed'])
})

it('offers the full-size image once there is one, and judges its natural size', () => {
  const onOpen = vi.fn()
  const { rerender } = render(<MediaThumbnail src="/a.png" alt="泄漏点" accept={isCoverSize} onOpen={onOpen} overlay={<i>+1</i>} />)
  expect(screen.queryByRole('button')).toBeNull()
  expect(screen.queryByText('+1')).toBeNull()
  finish(image())
  expect(screen.getByRole('img', { name: '泄漏点' })).toBeTruthy()
  expect(screen.getByText('+1')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '放大查看：泄漏点' }))
  expect(onOpen).toHaveBeenCalledTimes(1)
  rerender(<MediaThumbnail src="/pixel.gif" alt="" accept={isCoverSize} />)
  finish(image(), 1, 1)
  expect(document.querySelector('.sw-media')).toBeNull()
  expect([[800, 500], [119, 400], [1300, 200], [300, 1600]].map(([width, height]) => isCoverSize({ width: width!, height: height! })))
    .toEqual([true, false, false, false])
})

it('falls back to a steady initial, and fits square and wide marks', () => {
  expect(['「澄湖」声学', 'acme', '…'].map(avatarInitial)).toEqual(['澄', 'A', '·'])
  expect(avatarHue('澄湖声学')).toBe(avatarHue(' 澄湖声学 '))
  const { container, rerender } = render(<SourceAvatar name="澄湖声学" />)
  const avatar = () => container.querySelector<HTMLElement>('.sw-avatar')!
  expect(screen.getByRole('img', { name: '澄湖声学' }).textContent).toBe('澄')
  rerender(<SourceAvatar name="澄湖声学" src="/square.png" size={24} />)
  expect(avatar().textContent).toBe('')
  finish(image(), 64, 64)
  expect([avatar().dataset.status, avatar().dataset.fit, avatar().dataset.size]).toEqual(['ready', 'cover', '24'])
  rerender(<SourceAvatar name="澄湖声学" src="/wide.png" />)
  finish(image(), 340, 128)
  expect(avatar().dataset.fit).toBe('contain')
  rerender(<SourceAvatar name="澄湖声学" src="/missing.png" />)
  fireEvent.error(image())
  expect([avatar().dataset.status, avatar().textContent]).toEqual(['initial', '澄'])
})

it('keeps every initial readable in both themes', () => {
  const shades = [...css.matchAll(/hsl\(var\(--sw-avatar-hue\) (\d+)% (\d+)%\)/g)].map(([, s, l]) => [Number(s) / 100, Number(l) / 100] as const)
  expect(shades).toHaveLength(4)
  const hues = new Set(Array.from({ length: 400 }, (_, index) => avatarHue('公司' + index)))
  expect(hues.size).toBe(8)
  for (const hue of hues) for (const [ground, ink] of [[shades[0]!, shades[1]!], [shades[2]!, shades[3]!]] as const) {
    const [dark, light] = [luminance(hue, ...ground), luminance(hue, ...ink)].sort((a, b) => a - b)
    expect((light! + .05) / (dark! + .05), `hue ${hue}`).toBeGreaterThanOrEqual(4.5)
  }
})

/* -------------------------------------------------------------------------- */
/*  FeedCard                                                                  */
/* -------------------------------------------------------------------------- */

const card = (props: Partial<FeedCardProps> = {}) =>
  <FeedCard identity="澄湖声学" time="12月21日" title="声学成像仪发布" onOpen={() => {}} {...props} />

it('tints search terms literally and regardless of case', () => {
  const { container, rerender } = render(<HighlightTerms text="YT-m40 (50 mV) 与 yt-M40" terms={['yt-m40', '(50', '']} />)
  expect([...container.querySelectorAll('mark')].map(mark => mark.textContent)).toEqual(['YT-m40', '(50', 'yt-M40'])
  expect(container.textContent).toBe('YT-m40 (50 mV) 与 yt-M40')
  rerender(<HighlightTerms text="不变" terms={[]} />)
  expect(container.querySelector('mark')).toBeNull()
})

it('leaves out what a summary repeats from the title', () => {
  expect(distinctSummary('声学成像仪发布', '声学成像仪，发布。')).toBe('')
  expect(distinctSummary('声学成像仪发布', '声学成像仪发布：新机集成 128 个麦克风。')).toBe('新机集成 128 个麦克风。')
  expect(distinctSummary('声学成像仪发布', '新机集成 128 个麦克风。')).toBe('新机集成 128 个麦克风。')
  const { container } = render(card({ summary: '声学成像仪发布' }))
  expect(container.querySelector('.sw-feed-summary')).toBeNull()
})

it('opens from its surface, apart from its actions and from selecting text', () => {
  const onOpen = vi.fn()
  const onStar = vi.fn()
  const onRelated = vi.fn()
  const { container } = render(card({
    onOpen, summary: '新机集成 128 个麦克风。', annotation: '方便申请维修预算。', recordId: 'S-01', terms: ['成像'],
    related: [{ key: 'a', title: '现场试用', meta: '12月20日', onOpen: onRelated }, { key: 'b', title: '四种做法' }],
    actions: <><FeedAction label="收藏" icon="*" pressed={false} onClick={onStar} /><FeedAction label="原文" icon="*" href="/story" /></>,
  }))
  // jsdom puts spaces around a mark, browsers do not.
  const article = screen.getByRole('article', { name: /成像/ })
  expect(container.querySelector('button button, a button, button a, a a')).toBeNull()
  expect(container.querySelectorAll('mark')).toHaveLength(1)

  fireEvent.click(screen.getByText('新机集成 128 个麦克风。'))
  expect(onOpen).toHaveBeenCalledTimes(1)
  const title = within(screen.getByRole('heading', { level: 3 })).getByRole('button')
  expect(document.activeElement).toBe(title)
  expect(title.dataset.recordId).toBe('S-01')
  fireEvent.click(title)
  expect(onOpen).toHaveBeenCalledTimes(2)

  const star = screen.getByRole('button', { name: '收藏' })
  expect(star.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(star)
  expect(onStar).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('link', { name: '原文' }).getAttribute('rel')).toBe('noreferrer')

  const more = screen.getByRole('button', { name: '另 2 条相关' })
  expect(screen.queryByRole('button', { name: '现场试用' })).toBeNull()
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: '现场试用' }))
  expect(onRelated).toHaveBeenCalledTimes(1)
  expect(onOpen).toHaveBeenCalledTimes(2)

  getSelection()!.selectAllChildren(screen.getByText('新机集成 128 个麦克风。'))
  fireEvent.click(article)
  expect(onOpen).toHaveBeenCalledTimes(2)
})

it('says the name once and mentions that an entry was read', () => {
  const { rerender } = render(card({ read: true, avatar: <SourceAvatar name="澄湖声学" />, identity: <b>澄湖声学</b> }))
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText('已读')).toBeTruthy()
  expect(screen.getByRole('article').hasAttribute('data-read')).toBe(true)
  rerender(card({ avatar: <SourceAvatar name="仪表观察" /> }))
  expect(screen.getByRole('img', { name: '仪表观察' })).toBeTruthy()
  expect(screen.queryByText('已读')).toBeNull()
})

it('moves on to the next cover, counts the usable ones, and gives the place back in the end', () => {
  const onOpen = vi.fn()
  render(card({ media: <FeedCover onOpen={onOpen}
    covers={[{ src: '/1.png', alt: '一' }, {}, { src: '/2.png', alt: '二' }, { src: '/3.png', alt: '三' }]} /> }))
  finish(image())
  expect(screen.getByText('+2')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '放大查看：一' }))
  expect(onOpen).toHaveBeenCalledWith({ src: '/1.png', alt: '一' })
  cleanup()
  const next = render(card({ media: <FeedCover covers={[{ src: '/1.png', alt: '一' }, { src: '/2.png', alt: '二' }]} /> }))
  // Only the cover on display is requested.
  expect(next.container.querySelectorAll('img')).toHaveLength(1)
  fireEvent.error(image())
  expect(image().getAttribute('src')).toBe('/2.png')
  finish(image())
  expect(next.container.querySelector('.sw-media-more')).toBeNull()
  cleanup()
  const last = render(card({ media: <FeedCover covers={[{ src: '/1.png' }]} /> }))
  finish(image(), 1, 1)
  expect(last.container.querySelector('.sw-feed-media')!.childNodes).toHaveLength(0)
  expect(css).toContain('.sw-feed-media:empty { display: none; }')
})

/* -------------------------------------------------------------------------- */
/*  FeedStream                                                                */
/* -------------------------------------------------------------------------- */

const stream = (count: number, props: Partial<FeedStreamProps<number>> = {}) => <FeedStream<number> label="动态"
  items={Array.from({ length: count }, (_, index) => index + 1)} getKey={String} more="idle" onLoadMore={() => {}}
  renderItem={item => card({ title: `第 ${item} 条` })} {...props} />

it('appends in place, announces it, and goes on reading at the first new entry', () => {
  const onLoadMore = vi.fn()
  const { rerender } = render(stream(2, { onLoadMore }))
  const button = screen.getByRole('button', { name: '加载更多' })
  expect(screen.getByRole('status').textContent).toBe('')
  button.focus()
  fireEvent.click(button)
  expect(onLoadMore).toHaveBeenCalledTimes(1)

  rerender(stream(2, { onLoadMore, more: 'loading' }))
  expect(document.activeElement).toBe(button)
  expect(button.textContent).toBe('正在加载…')
  expect(screen.getByRole('list').getAttribute('aria-busy')).toBe('true')
  // What is announced from inside a busy element may be held back.
  expect(screen.getByRole('status').textContent).toBe('正在加载更多')
  expect(screen.getByRole('status').closest('[aria-busy]')).toBeNull()
  fireEvent.click(button)
  expect(onLoadMore).toHaveBeenCalledTimes(1)

  rerender(stream(2, { onLoadMore, more: 'error' }))
  expect(document.activeElement).toBe(button)
  expect(screen.getAllByText('没能加载更多，已有内容不受影响')).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(onLoadMore).toHaveBeenCalledTimes(2)

  rerender(stream(2, { onLoadMore, more: 'loading' }))
  rerender(stream(4, { onLoadMore, more: 'end' }))
  expect(screen.getByRole('status').textContent).toBe('新增 2 条，共 4 条，已显示全部')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '第 3 条' }))
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull()
  expect(screen.getByRole('list').children).toHaveLength(4)
})

it('leaves the focus alone elsewhere, and catches it when the button goes', () => {
  const { rerender } = render(stream(2, { more: 'loading' }))
  const title = screen.getByRole('button', { name: '第 1 条' })
  title.focus()
  rerender(stream(3))
  expect(document.activeElement).toBe(title)
  screen.getByRole('button', { name: '加载更多' }).focus()
  rerender(stream(3, { more: 'loading' }))
  rerender(stream(3, { more: 'end' }))
  expect(document.activeElement!.className).toBe('sw-feed-foot')
  // A new query is not an addition.
  rerender(stream(1, { more: 'end' }))
  rerender(stream(3, { more: 'idle' }))
  expect(screen.getByRole('status').textContent).toBe('')
})

it('asks once per batch when loading by itself', () => {
  const { reach, observers } = stubObserver()
  const onLoadMore = vi.fn()
  const { rerender } = render(stream(2, { onLoadMore }))
  expect(observers).toHaveLength(0)
  rerender(stream(2, { onLoadMore, autoLoad: true }))
  reach()
  reach()
  expect(onLoadMore).toHaveBeenCalledTimes(1)
  rerender(stream(2, { onLoadMore, autoLoad: true, more: 'loading' }))
  rerender(stream(2, { onLoadMore, autoLoad: true, more: 'error' }))
  reach()
  // A failure waits for the reader.
  expect(onLoadMore).toHaveBeenCalledTimes(1)
  rerender(stream(4, { onLoadMore, autoLoad: true }))
  reach()
  expect(onLoadMore).toHaveBeenCalledTimes(2)
})

it('asks once per batch, whether by itself or by the button', async () => {
  const { reach } = stubObserver()
  const onLoadMore = vi.fn()
  const press = (name = '加载更多') => fireEvent.click(screen.getByRole('button', { name }))
  const view = (count: number, props: Partial<FeedStreamProps<number>> = {}) => stream(count, { onLoadMore, autoLoad: true, ...props })
  const { rerender } = render(view(2))
  press()
  press()
  reach()
  // The host has not reported anything yet.
  rerender(view(2))
  reach()
  press()
  expect(onLoadMore).toHaveBeenCalledTimes(1)
  rerender(view(2, { more: 'loading' }))
  rerender(view(2, { more: 'error' }))
  press('重试')
  press('重试')
  expect(onLoadMore).toHaveBeenCalledTimes(2)
  rerender(view(4))
  reach()
  press()
  expect(onLoadMore).toHaveBeenCalledTimes(3)
  // Another query may begin with the very same entries.
  rerender(view(4, { queryKey: '成像' }))
  press()
  expect(onLoadMore).toHaveBeenCalledTimes(4)
  cleanup()

  // A promise that ends without a change gives the button back.
  let settle!: () => void
  const slow = vi.fn(() => new Promise<void>(done => { settle = done }))
  render(stream(2, { onLoadMore: slow }))
  press()
  press()
  expect(slow).toHaveBeenCalledTimes(1)
  settle()
  await flush()
  press()
  expect(slow).toHaveBeenCalledTimes(2)
})

it('ignores a notice of the observer that arrives after the list moved on', () => {
  const { observers } = stubObserver()
  const onLoadMore = vi.fn()
  const { rerender } = render(stream(2, { onLoadMore, autoLoad: true }))
  const late = observers[0]!.callback
  rerender(stream(4, { onLoadMore, autoLoad: true }))
  late([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
  expect(onLoadMore).not.toHaveBeenCalled()
})

it('goes on at the title of a new entry, past what comes before it', () => {
  const view = (count: number, more: FeedStreamProps<number>['more']) => stream(count, { more,
    renderItem: item => card({ title: `第 ${item} 条`, avatar: <button type="button" disabled={item === 3}>关注</button> }) })
  const { rerender } = render(view(2, 'idle'))
  screen.getByRole('button', { name: '加载更多' }).focus()
  rerender(view(2, 'loading'))
  rerender(view(4, 'idle'))
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '第 3 条' }))
})

it('leaves nothing to follow in a disabled link', () => {
  const onClick = vi.fn()
  const onOpen = vi.fn()
  render(card({ onOpen, actions: <FeedAction label="原文" icon="*" href="/story" disabled onClick={onClick} /> }))
  expect(screen.queryByRole('link')).toBeNull()
  const action = screen.getByRole<HTMLButtonElement>('button', { name: '原文' })
  expect(action.disabled).toBe(true)
  expect(action.closest('[href]')).toBeNull()
  fireEvent.click(action)
  fireEvent.click(screen.getByText('原文'))
  expect(onClick).not.toHaveBeenCalled()
  // Nor does the card open in its place.
  expect(onOpen).not.toHaveBeenCalled()
})

it('reports the entry at the top and returns to it', async () => {
  // Entries of 100 px in a page scrolled by `y`.
  let y = 0
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const index = this.tagName === 'LI' ? [...this.parentElement!.children].indexOf(this) : 0
    return { top: index * 100 - y, bottom: index * 100 + 100 - y } as DOMRect
  })
  const scrollBy = vi.fn(({ top }: ScrollToOptions) => { y += top! })
  vi.stubGlobal('scrollBy', scrollBy)
  const frames = () => act(async () => { await new Promise(done => setTimeout(done, 60)) })
  const onAnchor = vi.fn()
  render(stream(9, { onAnchor }))
  y = 430
  fireEvent.scroll(window)
  expect(onAnchor).toHaveBeenLastCalledWith({ key: '5', offset: -30 })
  cleanup()

  y = 0
  const restore = { key: '5', offset: -30 }
  const back = render(stream(3, { restore }))
  expect(scrollBy).not.toHaveBeenCalled()
  back.rerender(stream(6, { restore }))
  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 430, behavior: 'instant' })
  // Something else moves the page while it mounts.
  y = 200
  await frames()
  expect(y).toBe(430)
  expect(scrollBy).toHaveBeenCalledTimes(2)
  y = 0
  back.rerender(stream(9, { restore }))
  await frames()
  expect(y).toBe(0)
  cleanup()

  const reading = render(stream(3, { restore }))
  fireEvent.wheel(window)
  reading.rerender(stream(6, { restore }))
  await frames()
  expect(scrollBy).toHaveBeenCalledTimes(2)
})

/* -------------------------------------------------------------------------- */
/*  Cards and quick filters                                                   */
/* -------------------------------------------------------------------------- */

it('shows up to three known figures, and selects without opening', () => {
  const onOpen = vi.fn()
  const onSelectedChange = vi.fn()
  const { container } = render(<MediaCardGrid label="产品" items={['CH-1']} getKey={String} minWidth={200} appearance="flat"
    renderItem={code => <VisualEntityCard title="声级计" code={code} vendor="澄湖声学" avatar={<SourceAvatar size={16} name="澄湖声学" />}
      specs={[{ label: '电池', value: null }, { label: '噪声', value: '—' }, { label: '偏差', value: 0, unit: 'dB' }, { label: '比值', value: NaN },
        { label: '续航', value: 16, unit: 'h' }, { label: '质量', value: '320' }, { label: '通道', value: 1 }]}
      onOpen={onOpen} selectLabel="对比" onSelectedChange={onSelectedChange} />} />)
  expect(screen.getByRole('list', { name: '产品' }).style.getPropertyValue('--sw-media-min')).toBe('200px')
  expect(screen.getByRole('article', { name: '声级计' }).dataset.appearance).toBe('flat')
  expect([...container.querySelectorAll('dl > div')].map(entry => entry.textContent)).toEqual(['偏差0 dB', '续航16 h', '质量320'])
  expect(screen.queryByRole('img')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: '对比声级计' }))
  fireEvent.click(screen.getByText('对比'))
  expect(onSelectedChange.mock.calls).toEqual([[true], [true]])
  expect(onOpen).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('CH-1'))
  expect(onOpen).toHaveBeenCalledTimes(1)
  cleanup()

  const alone = render(<VisualEntityCard title="声级计 CH-1" code="CH-1" onOpen={onOpen} />)
  expect(alone.container.querySelector('code, dl, .sw-entity-top')).toBeNull()
  expect(screen.getByRole('article').dataset.appearance).toBe('outlined')
})

it('reads a figure the same everywhere, keeps a 0, and tells equal labels apart', () => {
  expect([{ value: 0, unit: 'dB' }, { value: '0', unit: 'dB' }, { value: 16 }, { value: '±0.2', unit: 'dB' }, { value: -3, unit: '' }]
    .map(spec => formatSpec({ label: '', ...spec }))).toEqual(['0 dB', '0 dB', '16', '±0.2 dB', '-3'])
  expect([null, undefined, '', ' ', '—', '- / -', NaN, Infinity].map(value => formatSpec({ label: '', value, unit: 'dB' })))
    .toEqual(Array(8).fill(null))
  const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { container } = render(<VisualEntityCard title="声级计" onOpen={() => {}} specs={[
    { id: 'low', label: '误差', value: 0, unit: 'dB' }, { id: 'high', label: '误差', value: .3, unit: 'dB' }, { label: '误差', value: 1 }]} />)
  expect([...container.querySelectorAll('dd')].map(entry => entry.textContent)).toEqual(['0 dB', '0.3 dB', '1'])
  expect(warn).not.toHaveBeenCalled()
})

const groups: QuickFilterGroup[] = [
  { key: 'kind', label: '类型', selection: 'many', options: [{ value: 'new', label: '新品', count: 1200 }, { value: 'bid', label: '招标', count: 0, disabled: true }] },
  { key: 'channel', label: '渠道', selection: 'one', options: [{ value: 'site', label: '官网' }, { value: 'post', label: '公众号' }] },
]

it('sets and takes back conditions without touching the others', () => {
  const seen: CollectionFilterValues[] = []
  const onReset = vi.fn()
  function Host({ initial }: { initial: CollectionFilterValues }) {
    const [value, setValue] = React.useState(initial)
    return <QuickFilterStrip groups={groups} value={value} onChange={next => { seen.push(next); setValue(next) }}
      onReset={() => { onReset(); setValue({}) }} overflow={<span>更多</span>} />
  }
  render(<Host initial={{ company: ['a'], kind: ['bid'] }} />)
  const press = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }))
  expect(screen.getByText('1,200')).toBeTruthy()
  press(/新品/)
  press(/招标/)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /招标/ }).disabled).toBe(true)
  press(/官网/)
  press(/公众号/)
  press(/公众号/)
  expect(seen).toEqual([
    { company: ['a'], kind: ['bid', 'new'] }, { company: ['a'], kind: ['new'] },
    { company: ['a'], kind: ['new'], channel: ['site'] }, { company: ['a'], kind: ['new'], channel: ['post'] }, { company: ['a'], kind: ['new'] },
  ])
  expect(within(screen.getByRole('group', { name: '类型' })).getByRole('button', { name: /新品/ }).getAttribute('aria-pressed')).toBe('true')
  press(/清除/)
  expect(onReset).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('button', { name: '清除' })).toBeNull()
  expect(document.activeElement?.textContent).toContain('新品')
  expect(screen.getByText('更多')).toBeTruthy()
})

it('shares its values with the filters of the collection', () => {
  const items = [{ id: '1', name: '甲', kind: 'new' }, { id: '2', name: '乙', kind: 'bid' }]
  function Host() {
    const [value, setValue] = React.useState<CollectionFilterValues>({})
    return <CollectionView label="动态" items={items} getItemId={item => item.id} tableEngine="native" columns={[{ key: 'name', label: '名称' }]}
      filters={[{ key: 'kind', label: '类型', options: groups[0]!.options.map(({ value: key, label }) => ({ value: key, label })) }]}
      filterValues={value} onFilterValuesChange={setValue}
      contextBar={<QuickFilterStrip groups={groups.slice(0, 1)} value={value} onChange={setValue} />} />
  }
  render(<Host />)
  const strip = within(screen.getByRole('group', { name: '快捷筛选' }))
  fireEvent.click(strip.getByRole('button', { name: /新品/ }))
  expect(screen.queryByText('乙')).toBeNull()
  expect(screen.getByTitle('类型：新品')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '重置' }))
  expect(strip.getByRole('button', { name: /新品/ }).getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByText('乙')).toBeTruthy()
})

it('follows one rule for a single choice, whichever control was used', () => {
  const settle = (previous: CollectionFilterValues, next: CollectionFilterValues) => settleQuickFilters(groups, previous, next)
  expect(settle({ channel: ['site'] }, { channel: ['site', 'post'], kind: ['new', 'bid'], company: ['a', 'b'] }))
    .toEqual({ channel: ['post'], kind: ['new', 'bid'], company: ['a', 'b'] })
  // Facets may list the new choice first.
  expect(settle({ channel: ['site'] }, { channel: ['post', 'site'] })).toEqual({ channel: ['post'] })
  expect(settle({}, { channel: ['site', 'post'] })).toEqual({ channel: ['post'] })
  expect(settle({ channel: ['site'] }, { channel: [] })).toEqual({ channel: [] })
  expect(settle({ channel: ['site'] }, {})).toEqual({})

  function Host() {
    const [value, setValue] = React.useState<CollectionFilterValues>({})
    const change = (next: CollectionFilterValues) => setValue(current => settleQuickFilters(groups, current, next))
    return <CollectionView label="动态" items={[{ id: '1', name: '甲', channel: 'site' }]} getItemId={item => item.id} tableEngine="native"
      columns={[{ key: 'name', label: '名称' }]} filters={[{ key: 'channel', label: '渠道', options: groups[1]!.options.map(({ value: key, label }) => ({ value: key, label })) }]}
      filterValues={value} onFilterValuesChange={change} contextBar={<QuickFilterStrip groups={groups} value={value} onChange={change} />} />
  }
  render(<Host />)
  const strip = within(screen.getByRole('group', { name: '快捷筛选' }))
  const pressed = () => strip.getAllByRole('button', { pressed: true, hidden: true }).map(button => button.textContent)
  fireEvent.click(screen.getByRole('button', { name: '渠道' }))
  fireEvent.click(screen.getByRole('option', { name: /官网/ }))
  expect(pressed()).toEqual(['官网'])
  fireEvent.click(screen.getByRole('option', { name: /公众号/ }))
  expect(pressed()).toEqual(['公众号'])
  expect(screen.getAllByRole('option', { checked: true })).toHaveLength(1)
  fireEvent.click(strip.getByRole('button', { name: '官网', hidden: true }))
  expect(pressed()).toEqual(['官网'])
  expect(screen.getByTitle('渠道：官网')).toBeTruthy()
  fireEvent.click(strip.getByRole('button', { name: '官网', hidden: true }))
  expect(strip.queryAllByRole('button', { pressed: true, hidden: true })).toHaveLength(0)
})

it('keeps a choice without hits readable in both themes', () => {
  // Nothing fades the words or the count. Only the icon and the outline step back.
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => /:disabled/.test(selector!))
  expect(rules.length).toBeGreaterThan(1)
  for (const [, selector, body] of rules) if (/opacity|filter/.test(body!)) expect(selector).toMatch(/icon\s*$/)
  expect(css).toMatch(/\.sw-quick-choice:disabled \{[^}]*color: var\(--sw-muted-text\)/)
  expect(css).toMatch(/\.sw-quick-count \{[^}]*color: var\(--sw-muted-text\)/)

  const lab = readFileSync(resolve(__dirname, '../lab/lab.css'), 'utf8')
  const token = (theme: RegExp, name: string) => {
    const value = lab.match(theme)![1]!.match(new RegExp(`${name}: hsl\\((\\d+) (\\d+)% (\\d+)%\\)`))!
    return luminance(Number(value[1]), Number(value[2]) / 100, Number(value[3]) / 100)
  }
  for (const theme of [/\.sw-lab-root \{([^}]*)\}/, /\.sw-lab-root\[data-theme="dark"\] \{([^}]*)\}/]) {
    const [dark, light] = [token(theme, '--sw-muted-text'), token(theme, '--sw-muted-surface')].sort((a, b) => a - b)
    expect((light! + .05) / (dark! + .05)).toBeGreaterThanOrEqual(4.5)
  }
})

/* -------------------------------------------------------------------------- */
/*  FeedLayout, FeedFilterRail & FeedStream variants / grouping               */
/* -------------------------------------------------------------------------- */

it('supports card (default) and flat variants and groups consecutive items by date', () => {
  const dated = [
    { id: '1', date: '12月21日', title: '第一条' },
    { id: '2', date: '12月21日', title: '第二条' },
    { id: '3', date: '12月20日', title: '第三条' },
  ]
  const { container, rerender } = render(<FeedStream label="动态" items={dated} getKey={item => item.id}
    getGroupLabel={item => item.date} more="end" onLoadMore={() => {}}
    renderItem={item => card({ title: item.title, time: item.date })} />)
  expect(container.querySelector('.sw-feed')!.getAttribute('data-variant')).toBe('card')
  expect([...container.querySelectorAll('[data-slot="feed-date-group"]')].map(node => node.textContent))
    .toEqual(['12月21日', '12月20日'])
  expect(screen.getByRole('list').children).toHaveLength(3)

  rerender(<FeedStream label="动态" variant="flat" items={dated} getKey={item => item.id}
    more="end" onLoadMore={() => {}} renderItem={item => card({ title: item.title })} />)
  expect(container.querySelector('.sw-feed')!.getAttribute('data-variant')).toBe('flat')
  expect(container.querySelectorAll('[data-slot="feed-date-group"]')).toHaveLength(0)
})

it('renders FeedLayout with perspective tabs, active filter chips and sticky rail', () => {
  const onViewChange = vi.fn()
  const onRemove = vi.fn()
  const onClearAll = vi.fn()
  const { container, rerender } = render(<FeedLayout
    views={[{ id: 'all', label: '全部', count: 12 }, { id: 'picked', label: '精选', count: 3 }]}
    activeView="all"
    onViewChange={onViewChange}
    activeFilters={[{ key: 'kind:新品', label: '类型：新品', onRemove }]}
    onClearAllFilters={onClearAll}
    rail={<div>右侧栏</div>}
  >
    <div>主阅读流</div>
  </FeedLayout>)

  expect(container.querySelector('[data-slot="feed-layout"]')!.getAttribute('data-has-rail')).toBe('true')
  expect(screen.getByRole('tab', { name: /全部/ }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(screen.getByRole('tab', { name: /精选/ }))
  expect(onViewChange).toHaveBeenCalledWith('picked')

  expect(screen.getByText('类型：新品')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '移除 类型：新品' }))
  expect(onRemove).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '清空全部' }))
  expect(onClearAll).toHaveBeenCalledTimes(1)

  rerender(<FeedLayout activeFilters={[]} rail={<div>右侧栏</div>}><div>主阅读流</div></FeedLayout>)
  expect(screen.queryByRole('group', { name: '已选筛选条件' })).toBeNull()
})

it('handles FeedFilterRail search shortcut, multi/single chips, zero-count disable, collapse and reset', () => {
  const railGroups: FeedFilterGroup[] = [
    {
      key: 'kind',
      label: '资讯类型',
      selection: 'many',
      collapseAt: 0,
      sections: [
        { label: '产品与技术', options: [{ value: '新品', label: '新品', count: 4 }, { value: '应用', label: '应用', count: 0 }] },
        { label: '市场与规范', options: [{ value: '标准', label: '标准', count: 2 }] },
      ],
    },
    {
      key: 'channel',
      label: '来源渠道',
      selection: 'one',
      collapseAt: 0,
      options: [{ value: 'official', label: '官网', count: 3 }, { value: 'wechat', label: '公众号', count: 2 }],
    },
    {
      key: 'company',
      label: '关联主体',
      selection: 'many',
      collapseAt: 6,
      options: ['公司1', '公司2', '公司3', '公司4', '公司5', '公司6', '公司7', '公司8']
        .map((label, idx) => ({ value: label, label, count: idx + 1 })),
    },
  ]

  function Host() {
    const [search, setSearch] = React.useState('')
    const [value, setValue] = React.useState<CollectionFilterValues>({})
    return <FeedFilterRail
      totalCount={12}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder="搜索关键词"
      groups={railGroups}
      value={value}
      onChange={setValue}
      railTop={<div>顶部插槽</div>}
      railBottom={<div>今日要点</div>}
    />
  }

  render(<Host />)
  expect(screen.getByText('12 条')).toBeTruthy()
  expect(screen.getByText('顶部插槽')).toBeTruthy()
  expect(screen.getByText('今日要点')).toBeTruthy()
  expect(screen.getByText('产品与技术')).toBeTruthy()
  expect(screen.getByText('市场与规范')).toBeTruthy()
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()

  // `/` shortcut focuses search input
  const input = screen.getByRole<HTMLInputElement>('searchbox', { name: '搜索动态' })
  fireEvent.keyDown(window, { key: '/' })
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: '成像' } })
  expect(input.value).toBe('成像')
  expect(screen.getByRole('button', { name: '重置' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '清空搜索' }))
  expect(input.value).toBe('')
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()

  // Zero-count option is automatically disabled
  const zeroBtn = screen.getByRole<HTMLButtonElement>('button', { name: /应用/ })
  expect(zeroBtn.disabled).toBe(true)

  // Multi-select toggles on and off
  const newBtn = screen.getByRole('button', { name: /新品/ })
  const stdBtn = screen.getByRole('button', { name: /标准/ })
  fireEvent.click(newBtn)
  fireEvent.click(stdBtn)
  expect(newBtn.getAttribute('aria-pressed')).toBe('true')
  expect(stdBtn.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(newBtn)
  expect(newBtn.getAttribute('aria-pressed')).toBe('false')
  expect(stdBtn.getAttribute('aria-pressed')).toBe('true')

  // Single-select switches cleanly
  const officialBtn = screen.getByRole('button', { name: /官网/ })
  const wechatBtn = screen.getByRole('button', { name: /公众号/ })
  fireEvent.click(officialBtn)
  expect(officialBtn.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(wechatBtn)
  expect(officialBtn.getAttribute('aria-pressed')).toBe('false')
  expect(wechatBtn.getAttribute('aria-pressed')).toBe('true')

  // Collapse beyond 6 items -> "更多 2" / "收起"
  expect(screen.queryByRole('button', { name: /公司7/ })).toBeNull()
  const moreBtn = screen.getByRole('button', { name: /更多 2/ })
  expect(moreBtn.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(moreBtn)
  expect(screen.getByRole('button', { name: /公司7/ })).toBeTruthy()
  expect(screen.getByRole('button', { name: /公司8/ })).toBeTruthy()
  const collapseBtn = screen.getByRole('button', { name: /收起/ })
  expect(collapseBtn.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(collapseBtn)
  expect(screen.queryByRole('button', { name: /公司7/ })).toBeNull()

  // Reset clears all selections and hides reset button
  fireEvent.click(screen.getByRole('button', { name: '重置' }))
  expect(stdBtn.getAttribute('aria-pressed')).toBe('false')
  expect(wechatBtn.getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByRole('button', { name: '重置' })).toBeNull()
})

/* -------------------------------------------------------------------------- */
/*  Boundaries                                                                */
/* -------------------------------------------------------------------------- */

it('uses 2-column sticky layout, card hover elevation only, and flat divider mode', () => {
  expect(css).toContain('grid-template-columns: minmax(0, 1fr) 296px;')
  expect(css).toContain('position: sticky;')
  expect(css).toContain('@container sw-feed-layout (max-width: 839px)')
  expect(css).toContain('.sw-feed[data-variant="card"] .sw-feed-card')
  expect(css).toContain('.sw-feed[data-variant="flat"] > ol > li { border-bottom: 1px solid var(--sw-border); }')
})
