import * as React from 'react'
import { cn } from './utils'

export interface StatusPillProps {
  tone?: 'ok' | 'warn' | 'danger' | 'info' | 'neutral' | 'quiet'
  /** @deprecated Status pills render pure-text semantic tints without a dot. */
  dot?: boolean
  minWidth?: React.CSSProperties['minWidth']
  onClick?: React.MouseEventHandler<HTMLButtonElement>
  disabled?: boolean
  'aria-pressed'?: React.AriaAttributes['aria-pressed']
  title?: string
  className?: string
  children: React.ReactNode
}

export function StatusPill({
  tone = 'neutral', dot: _dot, minWidth, onClick, disabled, 'aria-pressed': pressed, title, className, children,
}: StatusPillProps) {
  const props = {
    'data-slot': 'status-pill', 'data-tone': tone, title, className: cn('sw-status-pill', className),
    style: { minWidth },
  }
  return onClick
    ? <button {...props} type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed}>{children}</button>
    : <span {...props} aria-disabled={disabled}>{children}</span>
}
