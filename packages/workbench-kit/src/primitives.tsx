// Adapted from shadcn-admin 2.2.1 (MIT). See THIRD_PARTY_NOTICES.md.
// Keep floating layers within the host theme boundary. Radix owns positioning,
// keyboard navigation, dismissal, focus and modal isolation.
import * as React from 'react'
import * as SheetPrimitive from '@radix-ui/react-dialog'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { Command as CommandPrimitive } from 'cmdk'
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { cva } from 'class-variance-authority'

export function cn(...inputs: ClassValue[]) { return twMerge(clsx(inputs)) }

export function DropdownMenu(props: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />
}
export function DropdownMenuTrigger(props: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}
export function DropdownMenuContent({ sideOffset = 4, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return <DropdownMenuPrimitive.Content data-slot="dropdown-menu-content" sideOffset={sideOffset}
    collisionPadding={12} {...props} />
}
export function DropdownMenuItem(props: React.ComponentProps<typeof DropdownMenuPrimitive.Item>) {
  return <DropdownMenuPrimitive.Item data-slot="dropdown-menu-item" {...props} />
}

export function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}
const surface = cva('sw-modal', { variants: { side: {
  right: 'sw-drawer', left: 'sw-mobile-sheet', center: 'sw-command',
} } })
export function SheetContent({ children, className, title, side = 'right', ...props }:
  React.ComponentProps<typeof SheetPrimitive.Content> & { title: string; side?: 'left' | 'right' | 'center' }) {
  const opener = React.useRef(typeof document !== 'undefined' ? document.activeElement : null)
  return <>
    <SheetPrimitive.Overlay data-slot="sheet-overlay" className="sw-overlay" />
    <SheetPrimitive.Content data-slot={side === 'center' ? 'dialog-content' : 'sheet-content'}
      aria-describedby={undefined} className={cn(surface({ side }), className)}
      onCloseAutoFocus={event => {
        if (opener.current instanceof HTMLElement && opener.current.isConnected) {
          event.preventDefault()
          opener.current.focus()
        }
      }} {...props}>
      <SheetPrimitive.Title className="sw-sr-only">{title}</SheetPrimitive.Title>
      {children}
    </SheetPrimitive.Content>
  </>
}
export function Command({ className, ...props }: React.ComponentProps<typeof CommandPrimitive>) {
  return <CommandPrimitive data-slot="command" className={cn('sw-command-root', className)} {...props} />
}
export const CommandInput = CommandPrimitive.Input
export const CommandList = CommandPrimitive.List
export const CommandItem = CommandPrimitive.Item

export function CommandDialog({ title, children, ...props }:
  React.ComponentProps<typeof SheetPrimitive.Root> & { title: string }) {
  return <SheetPrimitive.Root {...props}>
    <SheetContent side="center" title={title}>{children}</SheetContent>
  </SheetPrimitive.Root>
}
