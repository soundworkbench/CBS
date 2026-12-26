import * as React from 'react'
import { cn } from './utils'

export type StatusPillTone =
  | 'ok'
  | 'success'
  | 'warn'
  | 'warning'
  | 'danger'
  | 'info'
  | 'active'
  | 'brand'
  | 'neutral'
  | 'default'
  | 'quiet'

export type StatusPillTier = 'l1' | 'l2' | 'l3'

function resolveStatusTier(tone: StatusPillTone): StatusPillTier {
  if (tone === 'ok' || tone === 'success' || tone === 'active' || tone === 'brand' || tone === 'info') {
    return 'l2'
  }
  if (tone === 'warn' || tone === 'warning' || tone === 'danger') {
    return 'l3'
  }
  return 'l1'
}

export interface StatusPillProps {
  tone?: StatusPillTone
  /** @deprecated L2 status tones render a 6px low-saturation dot automatically; L1/L3 stay dotless. */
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
    'data-slot': 'status-pill', 'data-tone': tone, 'data-tier': resolveStatusTier(tone), title, className: cn('sw-status-pill', className),
    style: { minWidth },
  }
  return onClick
    ? <button {...props} type="button" onClick={onClick} disabled={disabled} aria-pressed={pressed}>{children}</button>
    : <span {...props} aria-disabled={disabled}>{children}</span>
}
