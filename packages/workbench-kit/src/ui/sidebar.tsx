// Official shadcn/ui Sidebar primitive (sidebar-07, MIT, github.com/shadcn-ui/ui).
// Keeps the legacy portal dock connected across desktop/mobile transitions.
import * as React from 'react'
import { Provider as TooltipProvider } from '@radix-ui/react-tooltip'
import { cva, type VariantProps } from 'class-variance-authority'
import { PanelLeftIcon } from 'lucide-react'
import { cn } from '../utils'
import { Sheet, SheetContent } from './sheet'

function composeRefs<T>(...refs: Array<React.Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === 'function') ref(node)
      else if (ref && typeof ref === 'object') {
        (ref as React.MutableRefObject<T | null>).current = node
      }
    }
  }
}

function mergeSlotProps(
  slotProps: Record<string, unknown>,
  childProps: Record<string, unknown>
) {
  const merged: Record<string, unknown> = { ...slotProps, ...childProps }
  for (const key of Object.keys(slotProps)) {
    const slotValue = slotProps[key]
    const childValue = childProps[key]
    if (key === 'className') {
      merged.className = cn(
        typeof slotValue === 'string' ? slotValue : undefined,
        typeof childValue === 'string' ? childValue : undefined
      )
    } else if (key === 'style') {
      merged.style = {
        ...(slotValue && typeof slotValue === 'object' ? slotValue : {}),
        ...(childValue && typeof childValue === 'object' ? childValue : {}),
      }
    } else if (/^on[A-Z]/.test(key) && typeof slotValue === 'function' && typeof childValue === 'function') {
      merged[key] = (...args: unknown[]) => {
        ;(childValue as (...a: unknown[]) => unknown)(...args)
        ;(slotValue as (...a: unknown[]) => unknown)(...args)
      }
    }
  }
  return merged
}

const Slot = React.forwardRef<
  HTMLElement,
  React.HTMLAttributes<HTMLElement> & { children?: React.ReactNode }
>(function Slot({ children, ...slotProps }, forwardedRef) {
  if (!React.isValidElement<Record<string, unknown>>(children)) return null
  const childRef = (children as React.ReactElement & { ref?: React.Ref<HTMLElement> }).ref
  const merged = mergeSlotProps(slotProps as Record<string, unknown>, children.props)
  const ref = forwardedRef && childRef ? composeRefs(forwardedRef, childRef) : (forwardedRef ?? childRef)
  return React.cloneElement(children, {
    ...merged,
    ...(ref ? { ref } : {}),
  })
})

export const SIDEBAR_WIDTH = '176px'
export const SIDEBAR_WIDTH_ICON = '52px'
const SIDEBAR_KEYBOARD_SHORTCUT = 'b'

function useIsMobile() {
  const query = '(max-width: 959px)'
  const [mobile, setMobile] = React.useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
  )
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
  const [_open, _setOpen] = React.useState(defaultOpen)
  const open = openProp ?? _open

  const setOpen = React.useCallback(
    (value: boolean | ((value: boolean) => boolean)) => {
      const openState = typeof value === 'function' ? value(open) : value
      if (setOpenProp) setOpenProp(openState)
      else _setOpen(openState)
    },
    [setOpenProp, open]
  )

  const toggleSidebar = React.useCallback(() => {
    return isMobile ? setOpenMobile((current) => !current) : setOpen((current) => !current)
  }, [isMobile, setOpen, setOpenMobile])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        !event.defaultPrevented &&
        event.key === SIDEBAR_KEYBOARD_SHORTCUT &&
        (event.metaKey || event.ctrlKey)
      ) {
        event.preventDefault()
        toggleSidebar()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [toggleSidebar])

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
          data-slot="sidebar-wrapper"
          style={
            {
              '--sidebar-width': `var(--sw-sidebar-width, ${SIDEBAR_WIDTH})`,
              '--sidebar-width-icon': `var(--sw-sidebar-width-icon, ${SIDEBAR_WIDTH_ICON})`,
              ...style,
            } as React.CSSProperties
          }
          className={cn(
            'group/sidebar-wrapper sw-sidebar-wrapper flex min-h-0 w-full flex-1',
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

export function Sidebar({
  children,
  className,
  label = 'Sidebar',
  slotId,
  navigation,
  footer,
  side = 'left',
  variant = 'inset',
  collapsible = 'icon',
}: React.PropsWithChildren<{
  className?: string
  label?: string
  slotId?: string
  navigation?: React.ReactNode
  footer?: React.ReactNode
  side?: 'left' | 'right'
  variant?: 'sidebar' | 'floating' | 'inset'
  collapsible?: 'offcanvas' | 'icon' | 'none'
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

  const collapsed = collapsible !== 'none' && state === 'collapsed'

  if (!slotId) {
    return (
      <div
        className={cn('group peer text-sidebar-foreground', className)}
        data-slot="sidebar"
        data-state={state}
        data-variant={variant}
        data-collapsible={collapsed ? collapsible : ''}
        data-side={side}
      >
        <aside
          data-slot="sidebar-container"
          data-sidebar="sidebar"
          data-collapsed={collapsed}
          aria-label={label}
          className="sw-inset-sidebar flex flex-col bg-sidebar text-sidebar-foreground"
        >
          {children}
          {footer && <SidebarFooter className="sw-sidebar-footer">{footer}</SidebarFooter>}
        </aside>
      </div>
    )
  }

  // Legacy workbenches resolve a portal target once on mount. Keep the slot
  // node connected across desktop and mobile Sheet transitions.
  return (
    <>
      <div
        className="group peer text-sidebar-foreground"
        data-slot="sidebar"
        data-state={state}
        data-variant={variant}
        data-collapsible={collapsed ? collapsible : ''}
        data-side={side}
      >
        <aside
          className={cn('sw-inset-sidebar bg-sidebar text-sidebar-foreground', className)}
          data-slot="sidebar-container"
          data-sidebar="sidebar"
          data-collapsed={collapsed}
          data-open="false"
          aria-label={label}
          aria-hidden={isMobile || undefined}
        >
          <div ref={home} className="sw-portal-dock">
            <SidebarHeader className="sw-switcher-dock p-0">{!isMobile && children}</SidebarHeader>
            <div ref={slot} id={slotId} className="sw-inset-sidebar-slot" data-collapsed={collapsed} />
          </div>
          {!isMobile && navigation}
          {!isMobile && footer && <SidebarFooter className="sw-sidebar-footer">{footer}</SidebarFooter>}
        </aside>
      </div>
      {isMobile && openMobile && (
        <Sheet open onOpenChange={setOpenMobile}>
          <SheetContent
            title={label}
            side="left"
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              home.current
                ?.closest('[data-slot="sidebar-wrapper"]')
                ?.querySelector<HTMLElement>('[data-sidebar="trigger"]')
                ?.focus()
            }}
          >
            <aside
              className="sw-inset-sidebar bg-sidebar text-sidebar-foreground"
              data-slot="sidebar-inner"
              data-open="true"
              aria-label={label}
            >
              <div ref={dock} className="sw-portal-dock">
                <SidebarHeader className="sw-switcher-dock p-0">{children}</SidebarHeader>
              </div>
              {navigation}
              {footer && <SidebarFooter className="sw-sidebar-footer">{footer}</SidebarFooter>}
            </aside>
          </SheetContent>
        </Sheet>
      )}
    </>
  )
}

export function SidebarTrigger({
  className,
  expand = 'Expand sidebar',
  collapse = 'Collapse sidebar',
  onClick,
  ...props
}: React.ComponentProps<'button'> & { expand?: string; collapse?: string }) {
  const { isMobile, openMobile, open, toggleSidebar } = useSidebar()
  const expanded = isMobile ? openMobile : open
  return (
    <button
      type="button"
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      aria-label={expanded ? collapse : expand}
      aria-expanded={expanded}
      className={cn(
        'inline-flex size-8 items-center justify-center rounded-md text-foreground hover:bg-accent hover:text-accent-foreground',
        className
      )}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <PanelLeftIcon size={18} aria-hidden />
    </button>
  )
}

export function SidebarRail({ className, ...props }: React.ComponentProps<'button'>) {
  const { toggleSidebar } = useSidebar()
  return (
    <button
      type="button"
      data-sidebar="rail"
      data-slot="sidebar-rail"
      aria-label="Toggle Sidebar"
      tabIndex={-1}
      onClick={toggleSidebar}
      className={cn('hidden sm:flex', className)}
      {...props}
    />
  )
}

export function SidebarInset({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-inset"
      className={cn('sw-inset-main bg-background relative flex w-full flex-1 flex-col', className)}
      {...props}
    />
  )
}

export function SidebarHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-header"
      data-sidebar="header"
      className={cn('flex flex-col gap-2 p-2', className)}
      {...props}
    />
  )
}

export function SidebarFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-footer"
      data-sidebar="footer"
      className={cn('flex flex-col gap-2 p-2', className)}
      {...props}
    />
  )
}

export function SidebarSeparator({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      role="separator"
      data-slot="sidebar-separator"
      data-sidebar="separator"
      className={cn('mx-2 h-px w-auto bg-sidebar-border', className)}
      {...props}
    />
  )
}

export function SidebarContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      className={cn('flex min-h-0 flex-1 flex-col gap-2 overflow-auto', className)}
      {...props}
    />
  )
}

export function SidebarGroup({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-group"
      data-sidebar="group"
      className={cn('relative flex w-full min-w-0 flex-col p-1', className)}
      {...props}
    />
  )
}

export const SidebarGroupLabel = React.forwardRef<
  HTMLDivElement,
  React.ComponentPropsWithoutRef<'div'> & { asChild?: boolean }
>(function SidebarGroupLabel({ className, asChild = false, ...props }, ref) {
  const classes = cn(
    'flex h-8 shrink-0 items-center rounded-md px-2 text-xs font-medium text-sidebar-foreground/70 outline-none',
    className
  )
  if (asChild) {
    return (
      <Slot
        ref={ref as React.Ref<HTMLElement>}
        data-slot="sidebar-group-label"
        data-sidebar="group-label"
        className={classes}
        {...(props as React.HTMLAttributes<HTMLElement>)}
      />
    )
  }
  return (
    <div
      ref={ref}
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      className={classes}
      {...props}
    />
  )
})

export const SidebarGroupAction = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<'button'> & { asChild?: boolean }
>(function SidebarGroupAction({ className, asChild = false, ...props }, ref) {
  const classes = cn(
    'absolute top-3.5 right-3 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
    className
  )
  if (asChild) {
    return (
      <Slot
        ref={ref as React.Ref<HTMLElement>}
        data-slot="sidebar-group-action"
        data-sidebar="group-action"
        className={classes}
        {...(props as React.HTMLAttributes<HTMLElement>)}
      />
    )
  }
  return (
    <button
      ref={ref}
      type="button"
      data-slot="sidebar-group-action"
      data-sidebar="group-action"
      className={classes}
      {...props}
    />
  )
})

export function SidebarGroupContent({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-group-content"
      data-sidebar="group-content"
      className={cn('w-full text-[13px] leading-[18px]', className)}
      {...props}
    />
  )
}

export function SidebarMenu({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu"
      data-sidebar="menu"
      className={cn('flex w-full min-w-0 flex-col gap-1', className)}
      {...props}
    />
  )
}

export function SidebarMenuItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="sidebar-menu-item"
      data-sidebar="menu-item"
      className={cn('group/menu-item relative', className)}
      {...props}
    />
  )
}

const sidebarMenuButtonVariants = cva(
  'peer/menu-button flex w-full items-center gap-2 overflow-hidden rounded-md px-2 py-1 text-left text-[13px] leading-[18px] outline-none transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:pointer-events-none disabled:opacity-50 data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-sidebar-accent-foreground',
  {
    variants: {
      variant: {
        default: 'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
        outline: 'bg-background shadow-xs hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
      },
      size: {
        default: 'h-7 text-[13px] leading-[18px]',
        sm: 'h-7 text-xs',
        lg: 'h-12 text-[13px] leading-[18px]',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
)

export const SidebarMenuButton = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<'button'> & {
    asChild?: boolean
    isActive?: boolean
  } & VariantProps<typeof sidebarMenuButtonVariants>
>(function SidebarMenuButton(
  { asChild = false, isActive = false, variant = 'default', size = 'default', className, ...props },
  ref
) {
  if (asChild) {
    return (
      <Slot
        ref={ref as React.Ref<HTMLElement>}
        data-slot="sidebar-menu-button"
        data-sidebar="menu-button"
        data-size={size}
        data-active={isActive}
        className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
        {...(props as React.HTMLAttributes<HTMLElement>)}
      />
    )
  }
  return (
    <button
      ref={ref}
      type="button"
      data-slot="sidebar-menu-button"
      data-sidebar="menu-button"
      data-size={size}
      data-active={isActive}
      className={cn(sidebarMenuButtonVariants({ variant, size }), className)}
      {...props}
    />
  )
})

export const SidebarMenuAction = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<'button'> & { asChild?: boolean }
>(function SidebarMenuAction({ className, asChild = false, ...props }, ref) {
  const classes = cn(
    'absolute top-1.5 right-1 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
    className
  )
  if (asChild) {
    return (
      <Slot
        ref={ref as React.Ref<HTMLElement>}
        data-slot="sidebar-menu-action"
        data-sidebar="menu-action"
        className={classes}
        {...(props as React.HTMLAttributes<HTMLElement>)}
      />
    )
  }
  return (
    <button
      ref={ref}
      type="button"
      data-slot="sidebar-menu-action"
      data-sidebar="menu-action"
      className={classes}
      {...props}
    />
  )
})

export function SidebarMenuBadge({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-menu-badge"
      data-sidebar="menu-badge"
      className={cn(
        'pointer-events-none ml-auto flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-xs font-medium tabular-nums select-none text-sidebar-foreground',
        className
      )}
      {...props}
    />
  )
}

export function SidebarMenuSkeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="sidebar-menu-skeleton"
      data-sidebar="menu-skeleton"
      className={cn('flex h-8 items-center gap-2 rounded-md px-2', className)}
      {...props}
    />
  )
}

export function SidebarMenuSub({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="sidebar-menu-sub"
      data-sidebar="menu-sub"
      className={cn(
        'sw-nav-children mx-3.5 mt-0.5 mb-1.5 flex min-w-0 translate-x-px flex-col gap-0.5 border-l border-sidebar-border px-2.5',
        className
      )}
      {...props}
    />
  )
}

export function SidebarMenuSubItem({ className, ...props }: React.ComponentProps<'li'>) {
  return (
    <li
      data-slot="sidebar-menu-sub-item"
      data-sidebar="menu-sub-item"
      className={cn('group/menu-sub-item relative', className)}
      {...props}
    />
  )
}

export const SidebarMenuSubButton = React.forwardRef<
  HTMLAnchorElement,
  React.ComponentPropsWithoutRef<'a'> & {
    asChild?: boolean
    size?: 'sm' | 'md'
    isActive?: boolean
  }
>(function SidebarMenuSubButton(
  { asChild = false, size = 'md', isActive = false, className, ...props },
  ref
) {
  const classes = cn(
    'flex h-7 min-w-0 items-center gap-2 overflow-hidden rounded-md px-2 py-1 text-sidebar-foreground outline-none hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring data-[active=true]:bg-sidebar-accent data-[active=true]:font-semibold data-[active=true]:text-sidebar-accent-foreground',
    size === 'sm' && 'text-xs',
    size === 'md' && 'text-[13px] leading-[18px]',
    className
  )
  if (asChild) {
    return (
      <Slot
        ref={ref as React.Ref<HTMLElement>}
        data-slot="sidebar-menu-sub-button"
        data-sidebar="menu-sub-button"
        data-size={size}
        data-active={isActive}
        className={classes}
        {...(props as React.HTMLAttributes<HTMLElement>)}
      />
    )
  }
  return (
    <a
      ref={ref}
      data-slot="sidebar-menu-sub-button"
      data-sidebar="menu-sub-button"
      data-size={size}
      data-active={isActive}
      className={classes}
      {...props}
    />
  )
})

export function SidebarInput({ className, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      data-slot="sidebar-input"
      data-sidebar="input"
      className={cn('h-8 w-full rounded-md border border-sidebar-border bg-background px-2 text-[13px] shadow-none', className)}
      {...props}
    />
  )
}
