// Official shadcn/ui Sheet primitive (MIT, github.com/shadcn-ui/ui).
// Keeps overlay and content inline within the scoped workbench container.
import * as React from 'react'
import * as SheetPrimitive from '@radix-ui/react-dialog'
import { cva } from 'class-variance-authority'
import { cn } from '../utils'
import { DialogCloseButton, DialogFooter, DialogHeader, DialogOverlay } from './dialog'

export function Sheet({
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

export const SheetTrigger = SheetPrimitive.Trigger
export const SheetClose = SheetPrimitive.Close
export const SheetPortal = SheetPrimitive.Portal
export const SheetTitle = SheetPrimitive.Title
export const SheetDescription = SheetPrimitive.Description
export const SheetOverlay = DialogOverlay
export const SheetHeader = DialogHeader
export const SheetFooter = DialogFooter

const sheetVariants = cva('sw-modal', {
  variants: {
    side: {
      right: 'sw-drawer',
      left: 'sw-mobile-sheet',
      center: 'sw-command',
      top: 'sw-sheet-top',
      bottom: 'sw-sheet-bottom',
    },
  },
})

export function SheetContent({
  children,
  className,
  title,
  side = 'right',
  showCloseButton = !title,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  side?: 'left' | 'right' | 'center' | 'top' | 'bottom'
  showCloseButton?: boolean
}) {
  const opener = React.useRef(typeof document !== 'undefined' ? document.activeElement : null)
  return (
    <>
      <SheetPrimitive.Overlay data-slot="sheet-overlay" className="sw-overlay" />
      <SheetPrimitive.Content
        data-slot={side === 'center' ? 'dialog-content' : 'sheet-content'}
        {...(title ? { 'aria-describedby': undefined } : {})}
        className={cn(sheetVariants({ side }), className)}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (!event.defaultPrevented && opener.current instanceof HTMLElement && opener.current.isConnected) {
            event.preventDefault()
            opener.current.focus()
          }
        }}
        {...props}
      >
        {title && <SheetPrimitive.Title className="sw-sr-only">{title}</SheetPrimitive.Title>}
        {showCloseButton && <DialogCloseButton />}
        {children}
      </SheetPrimitive.Content>
    </>
  )
}
