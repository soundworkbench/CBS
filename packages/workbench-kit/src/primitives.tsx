// Adapted from shadcn-admin 2.2.1 (MIT). See THIRD_PARTY_NOTICES.md.
// Keep floating layers within the host theme boundary. Radix owns positioning,
// keyboard navigation, dismissal, focus and modal isolation.
import * as React from 'react'
import * as SheetPrimitive from '@radix-ui/react-dialog'
import * as Confirm from '@radix-ui/react-alert-dialog'
import { X } from 'lucide-react'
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
  top: 'sw-sheet-top', bottom: 'sw-sheet-bottom',
} } })
export function SheetContent({ children, className, title, side = 'right', showCloseButton = !title, ...props }:
  React.ComponentProps<typeof SheetPrimitive.Content> & { side?: 'left' | 'right' | 'center' | 'top' | 'bottom'; showCloseButton?: boolean }) {
  const opener = React.useRef(typeof document !== 'undefined' ? document.activeElement : null)
  return <>
    <SheetPrimitive.Overlay data-slot="sheet-overlay" className="sw-overlay" />
    <SheetPrimitive.Content data-slot={side === 'center' ? 'dialog-content' : 'sheet-content'}
      {...(title ? { 'aria-describedby': undefined } : {})} className={cn(surface({ side }), className)}
      onCloseAutoFocus={event => {
        if (opener.current instanceof HTMLElement && opener.current.isConnected) {
          event.preventDefault()
          opener.current.focus()
        }
      }} {...props}>
      {title && <SheetPrimitive.Title className="sw-sr-only">{title}</SheetPrimitive.Title>}
      {showCloseButton && <ModalClose />}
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

export const CommandEmpty = CommandPrimitive.Empty
export const CommandGroup = CommandPrimitive.Group
export const CommandSeparator = CommandPrimitive.Separator
export const SheetTrigger = SheetPrimitive.Trigger
export const SheetClose = SheetPrimitive.Close
export const SheetPortal = SheetPrimitive.Portal
export const SheetTitle = SheetPrimitive.Title
export const SheetDescription = SheetPrimitive.Description
export const Dialog = SheetPrimitive.Root
export const DialogTrigger = SheetPrimitive.Trigger
export const DialogClose = SheetPrimitive.Close
export const DialogPortal = SheetPrimitive.Portal
export const DialogTitle = SheetPrimitive.Title
export const DialogDescription = SheetPrimitive.Description

export function DialogOverlay({ className, ...props }: SheetPrimitive.DialogOverlayProps) {
  return <SheetPrimitive.Overlay className={cn('sw-overlay', className)} {...props} />
}
export const SheetOverlay = DialogOverlay
function ModalClose() {
  return <DialogClose className="sw-modal-close" aria-label="关闭"><X size={16} aria-hidden /></DialogClose>
}
export const DialogContent = React.forwardRef<HTMLDivElement, SheetPrimitive.DialogContentProps & {
  showCloseButton?: boolean
}>(({ className, children, showCloseButton = true, ...props }, ref) => <>
  <DialogOverlay />
  <SheetPrimitive.Content data-slot="dialog-content" ref={ref} className={cn('sw-modal sw-dialog', className)} {...props}>
    {children}{showCloseButton && <ModalClose />}
  </SheetPrimitive.Content>
</>)

export function DialogHeader({ className, ...props }: React.ComponentPropsWithoutRef<'div'>) {
  return <div className={cn('sw-dialog-header', className)} {...props} />
}
export function DialogFooter({ className, ...props }: React.ComponentPropsWithoutRef<'div'>) {
  return <div className={cn('sw-dialog-footer', className)} {...props} />
}
export const SheetHeader = DialogHeader
export const SheetFooter = DialogFooter
export const AlertDialogHeader = DialogHeader
export const AlertDialogFooter = DialogFooter
export const AlertDialog = Confirm.Root
export const AlertDialogTrigger = Confirm.Trigger
export const AlertDialogPortal = Confirm.Portal
export const AlertDialogTitle = Confirm.Title
export const AlertDialogDescription = Confirm.Description
export function AlertDialogOverlay({ className, ...props }: Confirm.AlertDialogOverlayProps) {
  return <Confirm.Overlay className={cn('sw-overlay', className)} {...props} />
}
export const AlertDialogContent = React.forwardRef<HTMLDivElement, Confirm.AlertDialogContentProps>(
  ({ className, ...props }, ref) => <>
    <AlertDialogOverlay />
    <Confirm.Content ref={ref} data-slot="alert-dialog-content" className={cn('sw-modal sw-dialog', className)} {...props} />
  </>
)
export const AlertDialogAction = React.forwardRef<HTMLButtonElement, Confirm.AlertDialogActionProps>(
  (props, ref) => <Confirm.Action ref={ref} data-slot="button" data-variant="default" {...props} />
)
export const AlertDialogCancel = React.forwardRef<HTMLButtonElement, Confirm.AlertDialogCancelProps>(
  (props, ref) => <Confirm.Cancel ref={ref} data-slot="button" data-variant="outline" {...props} />
)
