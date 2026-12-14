import * as React from 'react'
import { cn } from './utils'

export interface StatusPillProps {
  tone?: 'ok' | 'warn' | 'danger' | 'info' | 'neutral' | 'quiet'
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
  tone = 'neutral', dot, minWidth, onClick, disabled, 'aria-pressed': pressed, title, className, children,
}: StatusPillProps) {
  const props = {
    'data-slot': 'status-pill', 'data-tone': tone, title, className: cn('sw-status-pill', className),
    style: { minWidth },
  }
  const content = <>{dot && <span aria-hidden className="sw-status-dot" />}{children}</>
  return onClick
    ? <button {...props} type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed}>{content}</button>
    : <span {...props} aria-disabled={disabled}>{content}</span>
}
