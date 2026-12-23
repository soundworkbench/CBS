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
  users: number
  bytes: number
  url?: string
  dropped?: boolean
  controller: AbortController
  ready: Promise<string>
}

export interface MediaCache {
  /** The address of an image that is already here, so a remounted card paints without a gap. */
  peek(key: string): string | undefined
  /** Requests are shared by key. Releasing the last user aborts a pending one. */
  acquire(media: MediaRef): { ready: Promise<string>; release(): void }
  clear(): void
}

/** `idleBytes` limits what stays in memory once nothing on the page shows it. */
export function createMediaCache(idleBytes = 0): MediaCache {
  // A released entry moves to the end, so the first idle one is the least recently used.
  const entries = new Map<string, MediaEntry>()

  function drop(key: string, entry: MediaEntry) {
    if (entry.dropped) return
    entry.dropped = true
    if (entries.get(key) === entry) entries.delete(key)
    entry.controller.abort()
    if (entry.url) URL.revokeObjectURL(entry.url)
  }

  function trim() {
    const idle = [...entries].filter(([, entry]) => !entry.users)
    let bytes = idle.reduce((sum, [, entry]) => sum + entry.bytes, 0)
    for (const [key, entry] of idle) {
      if (bytes <= idleBytes) return
      bytes -= entry.bytes
      drop(key, entry)
    }
  }

  function load(media: MediaRef) {
    const { key } = media
    const controller = new AbortController()
    const entry: MediaEntry = { users: 0, bytes: 0, controller, ready: Promise.resolve('') }
    entries.set(key, entry)
    entry.ready = Promise.resolve().then(() => media.resolve(controller.signal)).then(blob => {
      if (entry.dropped) throw new DOMException('Media request was released', 'AbortError')
      entry.bytes = blob.size
      return entry.url = URL.createObjectURL(blob)
    })
    // A failure is not kept. The next card that asks for it tries again.
    entry.ready.catch(() => drop(key, entry))
    return entry
  }

  return {
    peek: key => entries.get(key)?.url,
    acquire(media) {
      const { key } = media
      const entry = entries.get(key) ?? load(media)
      entry.users++
      let held = true
      return {
        ready: entry.ready,
        release() {
          if (!held) return
          held = false
          entry.users--
          if (entry.users || entry.dropped) return
          if (!entry.url) return drop(key, entry)
          entries.delete(key)
          entries.set(key, entry)
          trim()
        },
      }
    },
    clear() { for (const [key, entry] of [...entries]) drop(key, entry) },
  }
}

// Holds nothing beyond the images on the page, so none outlives the login that fetched it.
const MediaCacheContext = React.createContext(createMediaCache())

/**
 * Keeps images for the rest of a session. Name the login and its role in `session`: another one starts
 * with an empty cache. Give applications with separate access rules a provider each.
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

/** The address to show. Waits for `near`, and falls back to `failed` when the host cannot supply the image. */
function useMediaUrl({ media, src }: MediaSource, near: boolean) {
  const cache = React.useContext(MediaCacheContext)
  const key = media?.key
  const source = key ?? src
  const latest = React.useRef(media)
  latest.current = media
  const [loaded, setLoaded] = React.useState<{ source?: string; url?: string; failed?: boolean }>({})

  React.useEffect(() => {
    if (key === undefined || !near) return
    let current = true
    const { ready, release } = cache.acquire(latest.current!)
    ready.then(url => { if (current) setLoaded({ source: key, url }) },
      () => { if (current) setLoaded({ source: key, failed: true }) })
    return () => {
      current = false
      release()
    }
  }, [cache, key, near])

  const own = loaded.source === source ? loaded : {}
  return {
    source,
    url: key === undefined ? src : own.url ?? (near ? cache.peek(key) : undefined),
    failed: !!own.failed,
    /** The browser could not decode it, or the host does not accept what arrived. */
    reject: () => setLoaded({ source, failed: true }),
  }
}

/** Turns true shortly before the element scrolls into view, and stays so. */
function useNear(target: React.RefObject<Element | null>, eager: boolean) {
  const [near, setNear] = React.useState(eager)
  React.useEffect(() => {
    if (near) return
    if (eager || !target.current || typeof IntersectionObserver === 'undefined') return setNear(true)
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true)
    }, { rootMargin: '320px' })
    observer.observe(target.current)
    return () => observer.disconnect()
  }, [near, eager])
  return near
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
  const root = React.useRef<HTMLDivElement>(null)
  const near = useNear(root, priority === 'eager')
  const { source, url, failed, reject } = useMediaUrl({ media, src }, near)
  const [painted, setPainted] = React.useState<string>()
  const status: MediaStatus = !source ? 'none' : failed ? 'failed' : url && painted === url ? 'ready' : 'loading'

  const report = React.useRef(onStatusChange)
  report.current = onStatusChange
  React.useEffect(() => { report.current?.(status) }, [status, source])

  const missing = status === 'none' || status === 'failed'
  if (missing && fallback === 'collapse') return null

  return <div ref={root} className={cn('sw-media', className)} data-slot="media-thumbnail" data-ratio={ratio} data-fit={fit}
    data-status={status}>
    {missing ? placeholder ?? <span className="sw-media-none"><ImageOff size={20} strokeWidth={1.5} aria-hidden />暂无图片</span>
      : url && <img key={url} src={url} alt={alt} loading={priority} decoding="async" draggable={false}
        onError={reject}
        onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
          if (accept && !accept({ width, height })) reject()
          else setPainted(url)
        }} />}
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
  const root = React.useRef<HTMLSpanElement>(null)
  const near = useNear(root, false)
  const { source, url, failed, reject } = useMediaUrl({ media, src }, near)
  const [painted, setPainted] = React.useState<{ url: string; wide: boolean }>()
  const ready = !!url && !failed && painted?.url === url
  const initial = !source || failed

  return <span ref={root} className={cn('sw-avatar', className)} data-slot="source-avatar" data-size={size}
    data-status={initial ? 'initial' : ready ? 'ready' : 'loading'}
    data-fit={fit !== 'auto' ? fit : painted?.wide ? 'contain' : 'cover'}
    style={initial ? { '--sw-avatar-hue': avatarHue(name) } as React.CSSProperties : undefined}
    {...(silent ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}>
    {initial ? fallback ?? avatarInitial(name)
      : url && <img key={url} src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={reject}
        onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
          setPainted({ url, wide: Math.abs(Math.log(naturalWidth / naturalHeight)) > .25 })} />}
  </span>
}
