import * as React from 'react'
import { Popover, PopoverAnchor, PopoverContent } from './interaction'
import { cn } from './utils'

export interface WorkbenchHoverCardProps {
  trigger: React.ReactNode
  children: React.ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  openDelay?: number
  closeDelay?: number
  disabled?: boolean
  contentClassName?: string
}

export function WorkbenchHoverCard({
  trigger, children, side = 'bottom', align = 'center', openDelay = 180, closeDelay = 120,
  disabled, contentClassName,
}: WorkbenchHoverCardProps) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const focusTarget = React.useRef<HTMLElement | null>(null)
  const anchorId = React.useId()
  const [hovered, setHovered] = React.useState(false)
  const [focused, setFocused] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const active = hovered || focused

  React.useEffect(() => {
    const node = anchor.current
    if (!node) return
    const focusable = node.querySelector('a[href], button, input, select, textarea, [tabindex], [contenteditable]')
    if (!disabled && !focusable) node.tabIndex = 0
    else node.removeAttribute('tabindex')
  }, [trigger, disabled])

  function dismiss() {
    setOpen(false)
    setHovered(false)
    setFocused(false)
  }

  React.useEffect(() => {
    if (disabled) {
      dismiss()
      return
    }
    if (active === open) return
    const timer = window.setTimeout(() => setOpen(active), active ? openDelay : closeDelay)
    // Before the content mounts Radix has no Escape listener yet.
    function cancelPending(event: KeyboardEvent) {
      if (event.key === 'Escape') dismiss()
    }
    if (!open) document.addEventListener('keydown', cancelPending)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('keydown', cancelPending)
    }
  }, [active, open, disabled, openDelay, closeDelay])

  const events = disabled ? {} : {
    onPointerEnter: (event: React.PointerEvent) => { if (event.pointerType !== 'touch') setHovered(true) },
    onPointerLeave: () => setHovered(false),
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      if (anchor.current?.contains(event.target)) focusTarget.current = event.target
      setFocused(true)
    },
    onBlur: () => setFocused(false),
  }
  // An anchor positions the card without installing PopoverTrigger's click toggle.
  return <Popover open={open && !disabled} onOpenChange={next => { if (!next) dismiss() }}>
    <PopoverAnchor asChild>
      <span ref={anchor} id={anchorId} className="sw-hover-anchor" {...events}>{trigger}</span>
    </PopoverAnchor>
    <PopoverContent side={side} align={align} aria-labelledby={anchorId} {...events}
      className={cn('sw-hover-card', contentClassName)}
      onOpenAutoFocus={event => event.preventDefault()}
      onCloseAutoFocus={event => event.preventDefault()}
      onFocusOutside={event => event.preventDefault()}
      onPointerDownOutside={event => {
        if (anchor.current?.contains(event.target as Node)) event.preventDefault()
      }}
      onEscapeKeyDown={() => {
        if (focused && !anchor.current?.contains(document.activeElement)) focusTarget.current?.focus()
      }}>
      {children}
    </PopoverContent>
  </Popover>
}
