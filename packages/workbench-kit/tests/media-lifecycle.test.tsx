// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FeedCover, isCoverSize, MediaCacheProvider, MediaThumbnail, SourceAvatar, type MediaRef } from '../src/media'
import { createMediaCache } from '../src/media-primitives'

let made = 0
const revoked: string[] = []
beforeEach(() => {
  made = 0
  revoked.length = 0
  URL.createObjectURL = vi.fn(() => `blob:${++made}`)
  URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url) })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const flush = () => act(async () => { await new Promise(done => setTimeout(done)) })

/** An endpoint that answers when told to. Each request is settled on its own. */
function endpoint(key: string) {
  const requests: { signal: AbortSignal; answer(blob?: Blob): Promise<void>; refuse(): Promise<void> }[] = []
  const media: MediaRef = { key, alt: '图', resolve: signal => new Promise<Blob>((ok, no) => {
    requests.push({ signal,
      answer: async (blob = new Blob(['image'])) => { ok(blob); await flush() },
      refuse: async () => { no(new Error('拒绝访问')); await flush() } })
  }) }
  return { media, requests }
}

const nodes = () => [...document.querySelectorAll<HTMLElement>('.sw-media, .sw-avatar')]
const sources = () => nodes().map(node => node.querySelector('img')?.getAttribute('src') ?? null)
const states = () => nodes().map(node => node.dataset.status)
const zoom = () => screen.queryByRole('button', { name: '放大查看：图' })
function paint() {
  for (const image of document.querySelectorAll('img')) {
    Object.defineProperties(image, { naturalWidth: { value: 800, configurable: true }, naturalHeight: { value: 600, configurable: true } })
    fireEvent.load(image)
  }
}
const Pair = ({ media }: { media: MediaRef }) => <>
  <MediaThumbnail media={media} fallback="placeholder" onOpen={() => {}} />
  <SourceAvatar name="澄湖声学" media={media} />
</>
const once = () => expect(new Set(revoked).size).toBe(revoked.length)

/* -------------------------------------------------------------------------- */
/*  Another login, another image                                              */
/* -------------------------------------------------------------------------- */

it('takes the images of the former login down at once, while the next ones are pending or refused', async () => {
  const { media, requests } = endpoint('x')
  const view = (session: string) => <MediaCacheProvider session={session}><Pair media={media} /></MediaCacheProvider>
  const { rerender } = render(view('member'))
  await flush()
  await requests[0]!.answer()
  paint()
  expect([sources(), states()]).toEqual([['blob:1', 'blob:1'], ['ready', 'ready']])
  expect(zoom()).toBeTruthy()

  rerender(view('admin'))
  // Before any effect or answer.
  expect([sources(), states()]).toEqual([[null, null], ['loading', 'loading']])
  expect(zoom()).toBeNull()
  await flush()
  expect([sources(), states()]).toEqual([[null, null], ['loading', 'loading']])
  expect(revoked).toEqual(['blob:1'])
  expect(requests).toHaveLength(2)
  await requests[1]!.refuse()
  expect([sources(), states()]).toEqual([[null, null], ['failed', 'initial']])
  expect(zoom()).toBeNull()
})

it.each([true, false])('never returns to an address of an earlier turn from A to B to A, provider %s', async provided => {
  const a = endpoint('a')
  const b = endpoint('b')
  const view = (media: MediaRef) => provided
    ? <MediaCacheProvider session="member" idleBytes={0}><Pair media={media} /></MediaCacheProvider> : <Pair media={media} />
  const { rerender, unmount } = render(view(a.media))
  await flush()
  for (const request of a.requests) await request.answer()
  paint()
  expect(states()).toEqual(['ready', 'ready'])
  const former = sources()
  const before = a.requests.length
  rerender(view(b.media))
  expect(sources()).toEqual([null, null])
  await flush()
  expect(revoked.sort()).toEqual([...new Set(former)].sort())
  rerender(view(a.media))
  expect([sources(), states()]).toEqual([[null, null], ['loading', 'loading']])
  expect(zoom()).toBeNull()
  await flush()
  expect([sources(), states()]).toEqual([[null, null], ['loading', 'loading']])
  expect(b.requests.every(({ signal }) => signal.aborted)).toBe(true)
  // The late answer to B changes nothing.
  for (const request of b.requests) await request.answer()
  expect(sources()).toEqual([null, null])
  for (const request of a.requests.slice(before)) await request.answer()
  paint()
  expect(states()).toEqual(['ready', 'ready'])
  expect(sources().some(url => former.includes(url))).toBe(false)
  unmount()
  await flush()
  expect(revoked).toHaveLength(made)
  once()
})

it('goes from login A to B and back without the first image', async () => {
  const { media, requests } = endpoint('x')
  const view = (session: string) => <MediaCacheProvider session={session}><Pair media={media} /></MediaCacheProvider>
  const { rerender, unmount } = render(view('a'))
  await flush()
  await requests[0]!.answer()
  paint()
  rerender(view('b'))
  rerender(view('a'))
  expect([sources(), states()]).toEqual([[null, null], ['loading', 'loading']])
  await flush()
  await requests.at(-1)!.answer()
  paint()
  expect([sources(), states()]).toEqual([['blob:2', 'blob:2'], ['ready', 'ready']])
  unmount()
  expect(revoked.sort()).toEqual(['blob:1', 'blob:2'])
})

it('keeps the same key apart under two providers, and in two trees without one', async () => {
  const { media, requests } = endpoint('x')
  const { unmount } = render(<>
    <MediaCacheProvider session="member"><MediaThumbnail media={media} /><SourceAvatar name="甲" media={media} /></MediaCacheProvider>
    <MediaCacheProvider session="admin"><MediaThumbnail media={media} /></MediaCacheProvider>
  </>)
  await flush()
  // Shared inside one, never across.
  expect(requests).toHaveLength(2)
  await requests[0]!.answer()
  expect(sources()).toEqual(['blob:1', 'blob:1', null])
  await requests[1]!.answer()
  expect(sources()).toEqual(['blob:1', 'blob:1', 'blob:2'])
  unmount()

  render(<MediaThumbnail media={media} />)
  render(<MediaThumbnail media={media} />)
  await flush()
  expect(requests).toHaveLength(4)
  once()
})

it('starts over when a controlled image gives way to a plain address of the same name', async () => {
  const { media, requests } = endpoint('/a.png')
  const { rerender } = render(<MediaThumbnail media={media} />)
  await flush()
  await requests[0]!.answer()
  paint()
  rerender(<MediaThumbnail src="/a.png" />)
  expect([sources(), states()]).toEqual([['/a.png'], ['loading']])
  paint()
  expect(states()).toEqual(['ready'])
  // Coming back to an address counts as another turn.
  rerender(<MediaThumbnail />)
  rerender(<MediaThumbnail src="/a.png" />)
  expect(states()).toEqual(['loading'])
})

/* -------------------------------------------------------------------------- */
/*  Requests and addresses                                                    */
/* -------------------------------------------------------------------------- */

it('sends no request that was let go in the same moment', async () => {
  const { media, requests } = endpoint('x')
  const cache = createMediaCache(1000)
  const { ready, release } = cache.acquire(media)
  release()
  await expect(ready).rejects.toMatchObject({ name: 'AbortError' })
  expect(requests).toHaveLength(0)
})

it('refuses an empty answer, and asks again the next time', async () => {
  const { media, requests } = endpoint('x')
  const cache = createMediaCache()
  const first = cache.acquire(media)
  await Promise.resolve()
  const outcome = expect(first.ready).rejects.toThrow('empty')
  await requests[0]!.answer(new Blob([]))
  await outcome
  first.release()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  expect(cache.peek('x')).toBeUndefined()
  cache.acquire(media)
  await Promise.resolve()
  expect(requests).toHaveLength(2)
})

it('limits the number of idle images as well as their size', async () => {
  const cache = createMediaCache(1000, 2)
  for (const key of ['a', 'b', 'c']) {
    const { media, requests } = endpoint(key)
    const { ready, release } = cache.acquire(media)
    await Promise.resolve()
    await requests[0]!.answer()
    await ready
    release()
  }
  expect(['a', 'b', 'c'].map(cache.peek)).toEqual([undefined, 'blob:2', 'blob:3'])
  cache.clear()
  cache.clear()
  expect(revoked).toEqual(['blob:1', 'blob:2', 'blob:3'])
})

it('hands out no image that failed to decode, and drops its address with the last user', async () => {
  const { media, requests } = endpoint('x')
  const view = (extra: boolean) => <MediaCacheProvider session="member">
    <MediaThumbnail media={media} fallback="placeholder" /><MediaThumbnail media={media} fallback="placeholder" />
    {extra && <SourceAvatar name="甲" media={media} />}
  </MediaCacheProvider>
  const { rerender, unmount } = render(view(false))
  await flush()
  await requests[0]!.answer()
  const [first] = document.querySelectorAll('img')
  fireEvent.error(first!)
  expect(states()).toEqual(['failed', 'loading'])
  // The other one still shows it.
  expect(revoked).toEqual([])
  rerender(view(true))
  await flush()
  expect(requests).toHaveLength(2)
  fireEvent.error(document.querySelector('.sw-media img')!)
  expect(revoked).toEqual(['blob:1'])
  await requests[1]!.answer()
  expect(sources()).toEqual([null, null, 'blob:2'])
  unmount()
  expect(revoked).toEqual(['blob:1', 'blob:2'])
})

it('keeps an image that one card merely finds unsuitable', async () => {
  const { media, requests } = endpoint('x')
  const view = (extra: boolean) => <MediaCacheProvider session="member">
    <MediaThumbnail media={media} accept={() => false} />{extra && <SourceAvatar name="甲" media={media} />}
  </MediaCacheProvider>
  const { rerender } = render(view(false))
  await flush()
  await requests[0]!.answer()
  paint()
  expect(nodes()).toHaveLength(0)
  expect(revoked).toEqual([])
  rerender(view(true))
  expect(sources()).toEqual(['blob:1'])
  expect(requests).toHaveLength(1)
})

/* -------------------------------------------------------------------------- */
/*  Covers and lazy loading                                                   */
/* -------------------------------------------------------------------------- */

it('gives a refused cover another chance under the next login and in the next version', async () => {
  const old = endpoint('cover:v1')
  const next = endpoint('cover:v2')
  const view = (session: string, media: MediaRef) => <MediaCacheProvider session={session}><FeedCover covers={[{ media }]} /></MediaCacheProvider>
  const { rerender } = render(view('guest', old.media))
  await flush()
  await old.requests[0]!.refuse()
  expect(nodes()).toHaveLength(0)
  // Rendering again is no reason to try again.
  rerender(view('guest', old.media))
  await flush()
  expect(old.requests).toHaveLength(1)
  rerender(view('member', old.media))
  await flush()
  expect(old.requests).toHaveLength(2)
  await old.requests[1]!.answer()
  expect(sources()).toEqual(['blob:1'])
  paint()
  rerender(view('guest', old.media))
  await flush()
  await old.requests[2]!.refuse()
  expect(nodes()).toHaveLength(0)
  rerender(view('guest', next.media))
  await flush()
  await next.requests[0]!.answer()
  expect(sources()).toEqual(['blob:2'])
  expect(isCoverSize({ width: 800, height: 600 })).toBe(true)
})

it('watches the element on the page, also after the image was away', async () => {
  const watched = new Map<Element, IntersectionObserverCallback>()
  vi.stubGlobal('IntersectionObserver', class {
    seen: Element[] = []
    constructor(private callback: IntersectionObserverCallback) {}
    observe(element: Element) { this.seen.push(element); watched.set(element, this.callback) }
    disconnect() { for (const element of this.seen) watched.delete(element) }
  })
  const { media, requests } = endpoint('x')
  const view = (shown: boolean) => <MediaThumbnail media={shown ? media : undefined} />
  const { rerender } = render(view(false))
  // Nothing to watch, which does not mean that it is near.
  expect(watched.size).toBe(0)
  rerender(view(true))
  const [former] = nodes()
  expect([...watched.keys()]).toEqual([former])
  rerender(view(false))
  expect(watched.size).toBe(0)
  rerender(view(true))
  const [present] = nodes()
  expect(present).not.toBe(former)
  expect([...watched.keys()]).toEqual([present])
  await flush()
  expect(requests).toHaveLength(0)
  act(() => watched.get(present!)!([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver))
  await flush()
  expect(requests).toHaveLength(1)
  expect(watched.size).toBe(0)
})
