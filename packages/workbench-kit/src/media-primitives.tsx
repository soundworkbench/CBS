import * as React from 'react'
import { ImageOff, Maximize2 } from 'lucide-react'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Controlled loading                                                        */
/* -------------------------------------------------------------------------- */

/** An image behind access control. The host fetches it, so no token or upstream address passes through here. */
export interface MediaRef {
  /** Names the kind of resource, the record, the variant and its version. A new version needs a new key. */
  key: string
  alt: string
  resolve(signal: AbortSignal): Promise<Blob>
}

/** Either a controlled image or a plain address the page may load by itself. */
export interface MediaSource {
  media?: MediaRef
  src?: string
  alt?: string
}

interface MediaEntry {
  key: string
  users: number
  bytes: number
  url?: string
  dropped?: boolean
  controller: AbortController
  ready: Promise<string>
}

/** One user's hold on an image. */
export interface MediaLease {
  ready: Promise<string>
  release(): void
  /** The browser could not decode it. The next one to ask gets a new request, and the address goes with its last user. */
  discard(): void
}

export interface MediaCache {
  /** The address of an image that is already here, so a remounted card paints without a gap. */
  peek(key: string): string | undefined
  /** Requests are shared by key. Releasing the last user aborts a pending one. */
  acquire(media: MediaRef): MediaLease
  clear(): void
}

const aborted = () => new DOMException('Media request was released', 'AbortError')

/** `idleBytes` and `idleEntries` limit what stays in memory once nothing on the page shows it. */
export function createMediaCache(idleBytes = 0, idleEntries = 200): MediaCache {
  // What can be handed out. A released entry moves to the end, so the first idle one is the least recently used.
  const entries = new Map<string, MediaEntry>()
  // Also holds images that failed to decode and are still in use.
  const held = new Set<MediaEntry>()

  const reusable = (entry: MediaEntry) => entries.get(entry.key) === entry

  function drop(entry: MediaEntry) {
    if (entry.dropped) return
    entry.dropped = true
    held.delete(entry)
    if (reusable(entry)) entries.delete(entry.key)
    entry.controller.abort()
    if (entry.url) URL.revokeObjectURL(entry.url)
  }

  function trim() {
    const idle = [...entries.values()].filter(entry => !entry.users)
    let bytes = idle.reduce((sum, entry) => sum + entry.bytes, 0)
    let count = idle.length
    for (const entry of idle) {
      if (bytes <= idleBytes && count <= idleEntries) return
      bytes -= entry.bytes
      count--
      drop(entry)
    }
  }

  function load(media: MediaRef) {
    const controller = new AbortController()
    const entry: MediaEntry = { key: media.key, users: 0, bytes: 0, controller, ready: Promise.resolve('') }
    entries.set(entry.key, entry)
    held.add(entry)
    entry.ready = Promise.resolve().then(() => {
      // Let go before the request went out.
      if (entry.dropped) throw aborted()
      return media.resolve(controller.signal)
    }).then(blob => {
      if (entry.dropped) throw aborted()
      if (!blob.size) throw new Error('Media response was empty')
      entry.bytes = blob.size
      return entry.url = URL.createObjectURL(blob)
    })
    // A failure is not kept. The next card that asks for it tries again.
    entry.ready.catch(() => drop(entry))
    return entry
  }

  return {
    peek: key => entries.get(key)?.url,
    acquire(media) {
      const entry = entries.get(media.key) ?? load(media)
      entry.users++
      let holding = true
      return {
        ready: entry.ready,
        discard() { if (holding && reusable(entry)) entries.delete(entry.key) },
        release() {
          if (!holding) return
          holding = false
          entry.users--
          if (entry.users || entry.dropped) return
          if (!entry.url || !reusable(entry)) return drop(entry)
          entries.delete(entry.key)
          entries.set(entry.key, entry)
          trim()
        },
      }
    },
    clear() { for (const entry of [...held]) drop(entry) },
  }
}

const MediaCacheContext = React.createContext<MediaCache | null>(null)

/** Identifies the access rules images are loaded under. Another login has another one. */
export const useMediaScope = () => React.useContext(MediaCacheContext)

/**
 * Keeps images for the rest of a session. Name the tenant, the login and its role or permission version in
 * `session`, never a credential: another one starts with an empty cache, and images on display are taken down
 * at once. Give applications with separate access rules a provider each. Without a provider an image is held by
 * its own component only, which cannot tell when the login changes.
 */
export function MediaCacheProvider({ session, idleBytes = 32 * 1024 * 1024, children }: React.PropsWithChildren<{
  session: string
  idleBytes?: number
}>) {
  const cache = React.useMemo(() => createMediaCache(idleBytes), [session, idleBytes])
  React.useEffect(() => () => cache.clear(), [cache])
  return <MediaCacheContext.Provider value={cache}>{children}</MediaCacheContext.Provider>
}

export type MediaStatus = 'none' | 'loading' | 'ready' | 'failed'

/** What is known about one image, from the moment a component turns to it until it turns to another. */
interface Showing {
  cache: MediaCache
  source: string
  /** Differs each time, also when a component comes back to an image it has shown before. */
  turn: number
  url?: string
  failed?: boolean
  /** The address that was decoded, and its size. */
  painted?: MediaSize & { url: string }
}

let turns = 0

function useMedia({ media, src }: MediaSource, near: boolean, accept?: (size: MediaSize) => boolean) {
  const shared = useMediaScope()
  const [own] = React.useState(createMediaCache)
  const cache = shared ?? own
  const key = media?.key
  const source = key !== undefined ? `media:${key}` : src ? `src:${src}` : ''

  const [stored, setShowing] = React.useState<Showing>(() => ({ cache, source, turn: ++turns }))
  let showing = stored
  if (stored.cache !== cache || stored.source !== source) {
    // Set while rendering: nothing of the previous image or login reaches the page again.
    showing = { cache, source, turn: ++turns }
    setShowing(showing)
  }
  const { turn } = showing
  /** Answers that belong to an earlier turn are ignored. */
  const update = (change: Partial<Showing>) =>
    setShowing(current => current.turn === turn ? { ...current, ...change } : current)

  const latest = React.useRef(media)
  latest.current = media
  const lease = React.useRef<{ turn: number; url?: string; hold: MediaLease }>()
  React.useEffect(() => {
    if (key === undefined || !near) return
    let current = true
    const hold = cache.acquire(latest.current!)
    const mine: NonNullable<typeof lease.current> = lease.current = { turn, hold }
    hold.ready.then(url => {
      mine.url = url
      if (current) update({ url, failed: false })
    }, () => { if (current) update({ url: undefined, failed: true }) })
    return () => {
      current = false
      if (lease.current === mine) lease.current = undefined
      hold.release()
      // The address may be gone by now. One that is not is found in the cache.
      update({ url: undefined })
    }
  }, [cache, key, near, turn])

  const url = showing.failed || !source ? undefined
    : key === undefined ? src : showing.url ?? (near ? cache.peek(key) : undefined)
  const painted = url !== undefined && showing.painted?.url === url ? showing.painted : undefined
  const status: MediaStatus = !source ? 'none' : showing.failed ? 'failed' : painted ? 'ready' : 'loading'

  function fail(decoded: boolean) {
    if (key !== undefined) {
      const mine = lease.current
      // About an address that has been replaced since. The current request goes on.
      if (mine?.turn !== turn || mine.url !== url) return
      // An image that is merely unsuitable here may do elsewhere.
      if (!decoded) mine.hold.discard()
      mine.hold.release()
    }
    update({ url: undefined, failed: true })
  }
  return {
    turn, status, painted,
    image: url === undefined ? undefined : {
      // A new element per turn, so a late event of the previous one has nowhere to arrive.
      key: `${turn} ${url}`,
      src: url,
      onError: () => fail(false),
      onLoad({ currentTarget: { naturalWidth: width, naturalHeight: height } }: React.SyntheticEvent<HTMLImageElement>) {
        if (accept && !accept({ width, height })) fail(true)
        else update({ painted: { url, width, height } })
      },
    },
  }
}

/** Turns true shortly before the element scrolls into view, and stays so. Pass the second value as its `ref`. */
function useNear(eager: boolean) {
  const [seen, setSeen] = React.useState(eager)
  const near = seen || eager
  const observer = React.useRef<IntersectionObserver>()
  // Follows the element itself, which comes and goes with the image.
  const ref = React.useCallback((element: Element | null) => {
    observer.current?.disconnect()
    observer.current = undefined
    if (!element || near) return
    if (typeof IntersectionObserver === 'undefined') return setSeen(true)
    observer.current = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setSeen(true)
    }, { rootMargin: '320px' })
    observer.current.observe(element)
  }, [near])
  return [near, ref] as const
}

export interface MediaSize {
  width: number
  height: number
}

/** Leaves out tracking pixels, icons and banners, none of which illustrate a story. */
export const isCoverSize = ({ width, height }: MediaSize) =>
  Math.min(width, height) >= 120 && width / height >= .2 && width / height <= 5

/* -------------------------------------------------------------------------- */
/*  MediaThumbnail                                                            */
/* -------------------------------------------------------------------------- */

export interface MediaThumbnailProps extends MediaSource {
  /** Reserved before the image arrives, so nothing moves when it does. */
  ratio?: '1/1' | '4/3' | '3/2' | '16/10'
  /** `contain` shows the whole object and blends a white backdrop into the stage. */
  fit?: 'cover' | 'contain'
  /** Without an image, `collapse` leaves no trace and `placeholder` keeps the height. */
  fallback?: 'collapse' | 'placeholder'
  placeholder?: React.ReactNode
  priority?: 'lazy' | 'eager'
  /** Judges the natural size once it is known. Anything refused counts as failed. */
  accept?(size: MediaSize): boolean
  /** Adds a button for the full-size image. The image itself stays part of the card around it. */
  onOpen?(): void
  openLabel?: string
  onStatusChange?(status: MediaStatus): void
  /** Placed over a loaded image, such as the number of further ones. */
  overlay?: React.ReactNode
  className?: string
}

export function MediaThumbnail({
  media, src, alt = media?.alt ?? '', ratio = '4/3', fit = 'cover', fallback = 'collapse', placeholder,
  priority = 'lazy', accept, onOpen, openLabel, onStatusChange, overlay, className,
}: MediaThumbnailProps) {
  const [near, root] = useNear(priority === 'eager')
  const { turn, status, image } = useMedia({ media, src }, near, accept)

  const report = React.useRef(onStatusChange)
  report.current = onStatusChange
  React.useEffect(() => { report.current?.(status) }, [status, turn])

  const missing = status === 'none' || status === 'failed'
  if (missing && fallback === 'collapse') return null

  return <div ref={root} className={cn('sw-media', className)} data-slot="media-thumbnail" data-ratio={ratio} data-fit={fit}
    data-status={status}>
    {missing ? placeholder ?? <span className="sw-media-none"><ImageOff size={20} strokeWidth={1.5} aria-hidden />暂无图片</span>
      : image && <img {...image} key={image.key} alt={alt} loading={priority} decoding="async" draggable={false} />}
    {status === 'ready' && overlay}
    {status === 'ready' && onOpen && <button type="button" className="sw-media-zoom" onClick={onOpen}
      aria-label={openLabel ?? (alt ? `放大查看：${alt}` : '放大查看')} title="放大查看">
      <Maximize2 size={14} aria-hidden />
    </button>}
  </div>
}

/* -------------------------------------------------------------------------- */
/*  SourceAvatar                                                              */
/* -------------------------------------------------------------------------- */

/** Text already shown beside the avatar. Cards supply it, so the same name is not read out twice. */
export const AdjacentText = React.createContext('')

/** The plain text of a slot, as far as it is written out in the element tree. */
export function slotText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(slotText).join('')
  return React.isValidElement<{ children?: React.ReactNode }>(node) ? slotText(node.props.children) : ''
}

const avatarHues = [212, 262, 330, 12, 34, 140, 168, 192]

/** The same name always gets the same colour. */
export function avatarHue(name: string) {
  let hash = 0
  for (const character of name.trim()) hash = (hash * 31 + character.codePointAt(0)!) >>> 0
  return avatarHues[hash % avatarHues.length]!
}

export function avatarInitial(name: string) {
  return (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toLocaleUpperCase()
}

export interface SourceAvatarProps {
  name: string
  media?: MediaRef
  src?: string
  size?: 16 | 24 | 36 | 40
  /** Fills the square with a square mark and shows a wide one in full. Set it to overrule the measurement. */
  fit?: 'auto' | 'cover' | 'contain'
  /** Replaces the initial. */
  fallback?: React.ReactNode
  /** Defaults to true where the name is written next to it. */
  decorative?: boolean
  className?: string
}

export function SourceAvatar({
  name, media, src, size = 36, fit = 'auto', fallback, decorative, className,
}: SourceAvatarProps) {
  const adjacent = React.useContext(AdjacentText)
  const silent = decorative ?? (!!adjacent && adjacent.trim() === name.trim())
  const [near, root] = useNear(false)
  const { status, image, painted } = useMedia({ media, src }, near)
  const initial = status === 'none' || status === 'failed'
  const wide = !!painted && Math.abs(Math.log(painted.width / painted.height)) > .25

  return <span ref={root} className={cn('sw-avatar', className)} data-slot="source-avatar" data-size={size}
    data-status={initial ? 'initial' : status}
    data-fit={fit !== 'auto' ? fit : wide ? 'contain' : 'cover'}
    style={initial ? { '--sw-avatar-hue': avatarHue(name) } as React.CSSProperties : undefined}
    {...(silent ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}>
    {initial ? fallback ?? avatarInitial(name)
      : image && <img {...image} key={image.key} alt="" loading="lazy" decoding="async" draggable={false} />}
  </span>
}
