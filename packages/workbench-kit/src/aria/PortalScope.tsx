import * as React from 'react'
import { UNSAFE_PortalProvider, useUNSAFE_PortalContext } from 'react-aria'
import { cn } from '../utils'

export interface PortalScopeProps {
  /**
   * Explicit portal container element or ref.
   * When omitted (and `getContainer` is omitted), PortalScope renders a scoped wrapper
   * element and portals all descendant React Aria overlays into it so scoped CSS and
   * theme variables are preserved in embedded plugin mounts.
   */
  container?: HTMLElement | null | React.RefObject<HTMLElement | null>
  /** Custom container resolver passed directly to React Aria `UNSAFE_PortalProvider`. */
  getContainer?: () => HTMLElement | null
  /** Optional className applied to the self-managed scope wrapper. */
  className?: string
  /** Optional theme mode applied as `data-theme` on the self-managed scope wrapper. */
  theme?: 'light' | 'dark'
  children: React.ReactNode
}

function isRefObject(
  value: HTMLElement | null | React.RefObject<HTMLElement | null> | undefined,
): value is React.RefObject<HTMLElement | null> {
  return Boolean(value && typeof value === 'object' && 'current' in value)
}

/**
 * Plugin-scoped portal boundary built on React Aria `UNSAFE_PortalProvider`.
 * Keeps Popover / Select / Menu / Dialog overlays mounted inside the plugin's
 * scoped container instead of escaping to `document.body`.
 */
export function PortalScope({
  container,
  getContainer,
  className,
  theme,
  children,
}: PortalScopeProps) {
  const scopeRef = React.useRef<HTMLDivElement | null>(null)
  const hasExternalContainer = getContainer !== undefined || container !== undefined

  const resolveContainer = React.useCallback((): HTMLElement | null => {
    if (getContainer) return getContainer()
    if (container !== undefined) {
      return isRefObject(container) ? container.current : container
    }
    return scopeRef.current
  }, [container, getContainer])

  if (hasExternalContainer) {
    return (
      <UNSAFE_PortalProvider getContainer={resolveContainer}>
        {children}
      </UNSAFE_PortalProvider>
    )
  }

  return (
    <div
      ref={scopeRef}
      data-slot="aria-portal-scope"
      data-theme={theme}
      className={cn('sw-aria-portal-scope', className)}
    >
      <UNSAFE_PortalProvider getContainer={resolveContainer}>
        {children}
      </UNSAFE_PortalProvider>
    </div>
  )
}

/**
 * Reads the active portal container from the nearest `PortalScope` (or React Aria
 * `UNSAFE_PortalProvider`), returning `null` when no explicit scope is mounted.
 */
export function usePortalScopeContainer(): HTMLElement | null {
  const context = useUNSAFE_PortalContext()
  return context?.getContainer?.() ?? null
}
