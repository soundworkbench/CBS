// A scope lasts for one confirmed login, including its selected role. Callers
// must keep the original scope across awaits, even if the same user logs in again.
export interface ViewerScope {
  readonly viewerKey: string
  readonly signal: AbortSignal
  readonly isCurrent: () => boolean
}

function viewerMemory<T>() {
  let active: ViewerScope | undefined
  const values = new Map<string, T>()
  function reset() {
    active?.signal.removeEventListener('abort', reset)
    active = undefined
    values.clear()
  }
  return (viewer: ViewerScope) => {
    if (!viewer.viewerKey.trim() || viewer.signal.aborted || !viewer.isCurrent()) {
      if (active === viewer) reset()
      return
    }
    if (active !== viewer) {
      reset()
      active = viewer
      viewer.signal.addEventListener('abort', reset, { once: true })
    }
    return values
  }
}

export function createViewerDraftStore<T>() {
  const memory = viewerMemory<T>()
  return {
    get: (viewer: ViewerScope, key: string) => memory(viewer)?.get(key),
    set(viewer: ViewerScope, key: string, draft: T) { memory(viewer)?.set(key, draft) },
    delete(viewer: ViewerScope, key: string) { memory(viewer)?.delete(key) },
    clear(viewer: ViewerScope) { memory(viewer)?.clear() },
  }
}

export function createViewerCache<T>() {
  type Entry = { value?: T; pending?: Promise<T> }
  const memory = viewerMemory<Entry>()
  const expired = () => Object.assign(new Error('请求已取消'), { code: 'ERR_CANCELED' })
  return {
    get: (viewer: ViewerScope, key: string) => memory(viewer)?.get(key)?.value,
    // Read synchronously with get(), then revalidate in the background.
    // Concurrent prefetch and mount share a request. Eviction wins over late reads.
    refresh(viewer: ViewerScope, key: string, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
      const entries = memory(viewer)
      if (!entries) return Promise.reject(expired())
      const entry: Entry = entries.get(key) ?? {}
      if (entry.pending) return entry.pending
      entries.set(key, entry)
      const check = () => {
        if (entries.get(key) !== entry || viewer.signal.aborted || !viewer.isCurrent()) throw expired()
      }
      entry.pending = Promise.resolve().then(() => {
        check()
        return load(viewer.signal)
      }).then(value => {
        check()
        entry.value = value
        return value
      }).finally(() => {
        delete entry.pending
        if (entry.value === undefined && entries.get(key) === entry) entries.delete(key)
      })
      return entry.pending
    },
    delete(viewer: ViewerScope, key: string) { memory(viewer)?.delete(key) },
    clear(viewer: ViewerScope) { memory(viewer)?.clear() },
  }
}

export function isRequestCancellation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { name, code, message, __CANCEL__, response, status } = error as Record<string, unknown>
  if (response || status) return false
  return __CANCEL__ === true || code === 'ERR_CANCELED' || code === 'ABORT_ERR' ||
    name === 'AbortError' || name === 'CanceledError' || name === 'CancelledError' ||
    (typeof message === 'string' && /^(request aborted|aborted|cancelled|canceled)$/i.test(message.trim()))
}
