// Adapted from shadcn-admin 2.2.1 (MIT). See THIRD_PARTY_NOTICES.md.
import * as React from 'react'
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip'
import { PanelLeftIcon } from 'lucide-react'
import { cn, Sheet, SheetContent } from './primitives'

function useIsMobile() {
  const query = '(max-width: 959px)'
  const [mobile, setMobile] = React.useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches)
  React.useEffect(() => {
    const media = window.matchMedia?.(query)
    if (!media) return
    const sync = () => setMobile(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])
  return mobile
}

const SIDEBAR_WIDTH = '240px'

const SIDEBAR_WIDTH_ICON = '56px'
const SIDEBAR_KEYBOARD_SHORTCUT = 'b'

type SidebarContextProps = {
  state: 'expanded' | 'collapsed'
  open: boolean
  setOpen: (open: boolean) => void
  openMobile: boolean
  setOpenMobile: (open: boolean) => void
  isMobile: boolean
  toggleSidebar: () => void
}

const SidebarContext = React.createContext<SidebarContextProps | null>(null)

export function useSidebar() {
  const context = React.useContext(SidebarContext)
  if (!context) {
    throw new Error('useSidebar must be used within a SidebarProvider.')
  }

  return context
}

export function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange: setOpenProp,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<'div'> & {
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const isMobile = useIsMobile()
  const [openMobile, setOpenMobile] = React.useState(false)

  // This is the internal state of the sidebar.
  // We use openProp and setOpenProp for control from outside the component.
  const [_open, _setOpen] = React.useState(defaultOpen)
  const open = openProp ?? _open
  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === 'function' ? value(open) : value
      if (setOpenProp) {
        setOpenProp(openState)
      } else {
        _setOpen(openState)
      }

    },
    [setOpenProp, open]
  )

  // Helper to toggle the sidebar.
  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((open) => !open) : setOpen((open) => !open)
  }, [isMobile, setOpen, setOpenMobile])

  // Adds a keyboard shortcut to toggle the sidebar.
  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented && event.key === SIDEBAR_KEYBOARD_SHORTCUT &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        toggleSidebar()
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [toggleSidebar])

  // We add a state so that we can do data-state="expanded" or "collapsed".
  // This makes it easier to style the sidebar with Tailwind classes.
  const state = open ? 'expanded' : 'collapsed'

  const contextValue = React.useMemo<SidebarContextProps>(
    () => ({
      state,
      open,
      setOpen,
      isMobile,
      openMobile,
      setOpenMobile,
      toggleSidebar,
    }),
    [state, open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar]
  )

  return (
    <SidebarContext.Provider value={contextValue}>
      <TooltipProvider delayDuration={0}>
        <div
          data-slot='sidebar-wrapper'
          style={
            {
              '--sidebar-width': SIDEBAR_WIDTH,
              '--sidebar-width-icon': SIDEBAR_WIDTH_ICON,
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            'sw-sidebar-wrapper',
            className
          )}
          {...props}
        >
          {children}
        </div>
      </TooltipProvider>
    </SidebarContext.Provider>
  )
}

// Legacy workbenches resolve a portal target exactly once on mount. Keep the
// same node connected even when the mobile Sheet is closed or the viewport changes.
export function Sidebar({ children, label, slotId, navigation }: React.PropsWithChildren<{
  label: string; slotId: string; navigation: React.ReactNode
}>) {
  const { isMobile, state, openMobile, setOpenMobile } = useSidebar()
  const home = React.useRef<HTMLDivElement>(null)
  const slot = React.useRef<HTMLDivElement>(null)
  const dock = React.useCallback((node: HTMLDivElement | null) => {
    const target = node ?? home.current
    if (target && slot.current) target.appendChild(slot.current)
  }, [])
  React.useEffect(() => {
    if (!isMobile) setOpenMobile(false)
  }, [isMobile, setOpenMobile])

  // Only move the empty portal host. Interactive controls stay in the React
  // subtree of the active Sheet so Radix handles nested focus and dismissal.
  const collapsed = state === 'collapsed'
  return <>
    <div data-slot="sidebar" data-state={state} data-variant="inset"
      data-collapsible={collapsed ? 'icon' : ''} data-side="left">
      <aside className="sw-inset-sidebar" data-slot="sidebar-container"
        data-sidebar="sidebar" data-collapsed={collapsed} data-open="false"
        aria-label={label} aria-hidden={isMobile || undefined}>
        <div ref={home} className="sw-portal-dock">
          <div className="sw-switcher-dock">{!isMobile && children}</div>
          <div ref={slot} id={slotId} className="sw-inset-sidebar-slot" data-collapsed={collapsed} />
        </div>
        {!isMobile && navigation}
      </aside>
    </div>
    {isMobile && openMobile && <Sheet open onOpenChange={setOpenMobile}>
      <SheetContent title={label} side="left" onCloseAutoFocus={event => {
        event.preventDefault()
        home.current?.closest('[data-slot="sidebar-wrapper"]')?.querySelector<HTMLElement>('[data-sidebar="trigger"]')?.focus()
      }}>
        <aside className="sw-inset-sidebar" data-slot="sidebar-inner" data-open="true" aria-label={label}>
          <div ref={dock} className="sw-portal-dock">{children}</div>
          {navigation}
        </aside>
      </SheetContent>
    </Sheet>}
  </>
}

export function SidebarTrigger({ expand, collapse, ...props }:
  React.ComponentProps<'button'> & { expand: string; collapse: string }) {
  const { isMobile, openMobile, open, toggleSidebar } = useSidebar()
  const expanded = isMobile ? openMobile : open
  return <button type="button" data-sidebar="trigger" data-slot="sidebar-trigger"
    aria-label={expanded ? collapse : expand} aria-expanded={expanded} onClick={toggleSidebar} {...props}>
    <PanelLeftIcon size={18} aria-hidden />
  </button>
}

export function SidebarInset({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="sidebar-inset" className={cn('sw-inset-main', className)} {...props} />
}
