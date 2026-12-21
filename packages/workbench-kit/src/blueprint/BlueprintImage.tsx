import * as React from 'react'
import { cn } from '../utils'

export interface BlueprintImageProps {
  src: string
  alt: string
  className?: string
  onError?: () => void
}

type FetchImageState =
  | { status: 'loading'; objectUrl: null }
  | { status: 'loaded'; objectUrl: string }
  | { status: 'error'; objectUrl: null }

function readLocalStorageValue(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    const value = localStorage.getItem(key)?.trim()
    return value ? value : null
  } catch {
    return null
  }
}

function buildBlueprintAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {}
  const token = readLocalStorageValue('NOCOBASE_TOKEN')
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }
  const role = readLocalStorageValue('NOCOBASE_ROLE')
  if (role) {
    headers['X-Role'] = role
  }
  return headers
}

/**
 * 判断图片路径是否为需要携带同源鉴权头的受控站内 `/api/` 路径：
 * 仅匹配以 `/api/` 开头且不含 `//`、`..`、换行或空字符的同源路径。
 */
export function isAuthenticatedBlueprintApiUrl(src: string): boolean {
  const trimmed = src.trim()
  if (!trimmed.startsWith('/api/')) return false
  if (trimmed.includes('//') || trimmed.includes('..') || /[\r\n\0]/.test(trimmed)) {
    return false
  }
  return true
}

export function BlueprintImage({
  src,
  alt,
  className,
  onError,
}: BlueprintImageProps) {
  const trimmedSrc = src.trim()
  const isApiPath = trimmedSrc.startsWith('/api/')
  const needsAuthFetch = isAuthenticatedBlueprintApiUrl(trimmedSrc)

  const onErrorRef = React.useRef(onError)
  onErrorRef.current = onError

  const [state, setState] = React.useState<FetchImageState>({
    status: 'loading',
    objectUrl: null,
  })

  React.useEffect(() => {
    if (!isApiPath) return

    if (!needsAuthFetch) {
      setState({ status: 'error', objectUrl: null })
      onErrorRef.current?.()
      return
    }

    let active = true
    let objectUrl: string | null = null
    const controller = new AbortController()
    setState({ status: 'loading', objectUrl: null })

    const headers = buildBlueprintAuthHeaders()

    const loadImage = async () => {
      try {
        const response = await fetch(trimmedSrc, {
          method: 'GET',
          credentials: 'same-origin',
          headers: Object.keys(headers).length > 0 ? headers : undefined,
          signal: controller.signal,
        })
        if (!active || controller.signal.aborted) return
        if (!response.ok) {
          throw new Error('Blueprint image request failed')
        }
        const blob = await response.blob()
        if (!active || controller.signal.aborted) return
        if (!(blob.size > 0) || (blob.type && !blob.type.startsWith('image/'))) {
          throw new Error('Invalid blueprint image response')
        }
        objectUrl = URL.createObjectURL(blob)
        if (!active || controller.signal.aborted) {
          URL.revokeObjectURL(objectUrl)
          objectUrl = null
          return
        }
        setState({ status: 'loaded', objectUrl })
      } catch {
        if (!active || controller.signal.aborted) return
        setState({ status: 'error', objectUrl: null })
        onErrorRef.current?.()
      }
    }

    void loadImage()

    return () => {
      active = false
      controller.abort()
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
        objectUrl = null
      }
    }
  }, [trimmedSrc, isApiPath, needsAuthFetch])

  if (!isApiPath) {
    return (
      <img
        src={trimmedSrc}
        alt={alt}
        className={className}
        onError={onError}
      />
    )
  }

  if (state.status === 'loading') {
    return (
      <span
        className={cn('sw-bp-img-loading', className)}
        role="status"
        aria-label={`正在加载 ${alt}`}
        data-bp-img-loading="true"
      />
    )
  }

  if (state.status === 'loaded' && state.objectUrl) {
    return (
      <img
        src={state.objectUrl}
        alt={alt}
        className={className}
        onError={() => {
          setState({ status: 'error', objectUrl: null })
          onErrorRef.current?.()
        }}
      />
    )
  }

  return (
    <div className="sw-bp-bench-thumb-fallback" data-bp-img-error="true">
      截图加载失败（请检查图片资源路径或稍后重试）
    </div>
  )
}
