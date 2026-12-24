// Official shadcn/ui Sheet primitive (MIT, github.com/shadcn-ui/ui).
// Keeps overlay and content inline within the scoped workbench container.
import * as React from 'react'
import * as SheetPrimitive from '@radix-ui/react-dialog'
import { cva } from 'class-variance-authority'
import { cn } from '../utils'
import { DialogCloseButton, DialogFooter, DialogHeader, DialogOverlay } from './dialog'

const SheetOpen = React.createContext<boolean | undefined>(undefined)

export function Sheet({
  open: controlled,
  defaultOpen = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Root>) {
  const [uncontrolled, setUncontrolled] = React.useState(defaultOpen)
  const open = controlled ?? uncontrolled
  return <SheetOpen.Provider value={open}>
    <SheetPrimitive.Root data-slot="sheet" {...props} open={open} onOpenChange={next => {
      setUncontrolled(next)
      onOpenChange?.(next)
    }} />
  </SheetOpen.Provider>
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

/** The element to return to. A menu item disappears with its menu, so its trigger stands in for it. */
function currentOpener() {
  const active = document.activeElement
  const menu = active?.closest('[role="menu"]')
  const opener = menu ? document.getElementById(menu.getAttribute('aria-labelledby') ?? '') : active
  return opener instanceof HTMLElement && opener !== document.body ? opener : null
}

function OpenerProbe({ target }: { target: React.MutableRefObject<HTMLElement | null> }) {
  // A layer mounts its content on every opening. Read the focus while rendering, before autofocus moves it.
  React.useState(() => { target.current = currentOpener() })
  return null
}

/** Render `probe` inside the content of a layer and pass `restore` to its onCloseAutoFocus. */
export function useReturnFocus(fallback?: () => HTMLElement | null | undefined) {
  const opener = React.useRef<HTMLElement | null>(null)
  return {
    probe: <OpenerProbe target={opener} />,
    /** For a layer opened again before it was gone. */
    capture() { opener.current = currentOpener() },
    restore(event: Event) {
      if (event.defaultPrevented) return
      const connected = opener.current?.isConnected
      const target = connected ? opener.current : fallback?.()
      if (!target) return
      event.preventDefault()
      target.focus({ preventScroll: !connected })
    },
  }
}

/** Mounted with the content, so an opening it did not mount for interrupts the closing before. */
function Opening({ open, onOpen }: { open?: boolean; onOpen(reopened: boolean): void }) {
  const previous = React.useRef<boolean>()
  const notify = React.useRef(onOpen)
  React.useLayoutEffect(() => { notify.current = onOpen })
  React.useLayoutEffect(() => {
    if (open !== false) notify.current(previous.current === false)
    previous.current = open
  }, [open])
  return null
}

export const SheetContent = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content> & {
    side?: 'left' | 'right' | 'center' | 'top' | 'bottom'
    showCloseButton?: boolean
    hideOverlay?: boolean
    overlayClassName?: string
    /** Receives focus on closing when the opener has gone, e.g. with a deleted row. */
    returnFocus?: () => HTMLElement | null | undefined
  }
>(function SheetContent({
  children,
  className,
  overlayClassName,
  title,
  side = 'right',
  showCloseButton = !title,
  hideOverlay = false,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onInteractOutside,
  returnFocus,
  ...props
}, ref) {
  const { probe, capture, restore } = useReturnFocus(returnFocus)
  const content = React.useRef<HTMLDivElement | null>(null)
  const attach = React.useCallback((node: HTMLDivElement | null) => {
    content.current = node
    if (typeof ref === 'function') ref(node)
    else if (ref) ref.current = node
  }, [ref])
  const openedAt = React.useRef(0)
  return (
    <>
      {!hideOverlay && (
        <SheetPrimitive.Overlay data-slot="sheet-overlay" className={cn('sw-overlay', overlayClassName)} />
      )}
      <SheetPrimitive.Content
        ref={attach}
        data-slot={side === 'center' ? 'dialog-content' : 'sheet-content'}
        {...(title ? { 'aria-describedby': undefined } : {})}
        className={cn(sheetVariants({ side }), className)}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          restore(event)
        }}
        // Closing takes a moment. A press that opens the sheet again within it is reported only after
        // the click, and must not close what it has just opened.
        onInteractOutside={(event) => {
          if (event.detail.originalEvent.timeStamp <= openedAt.current) event.preventDefault()
          else onInteractOutside?.(event)
        }}
        {...props}
      >
        <Opening open={React.useContext(SheetOpen)} onOpen={reopened => {
          // By the clock that stamps the presses.
          openedAt.current = new Event('open').timeStamp
          if (!reopened) return
          // Radix moves the focus only into content it mounts. What is in here goes away on closing.
          const node = content.current
          if (!node) return
          if (!node.contains(document.activeElement)) capture()
          const event = new Event('reopen', { cancelable: true })
          if (onOpenAutoFocus) node.addEventListener('reopen', onOpenAutoFocus, { once: true })
          node.dispatchEvent(event)
          if (!event.defaultPrevented) node.focus({ preventScroll: true })
        }} />
        {probe}
        {title && <SheetPrimitive.Title className="sw-sr-only">{title}</SheetPrimitive.Title>}
        {showCloseButton && <DialogCloseButton />}
        {children}
      </SheetPrimitive.Content>
    </>
  )
})
