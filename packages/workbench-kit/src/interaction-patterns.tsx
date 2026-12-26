import * as React from 'react'
import { AlertTriangle, ArrowUpRight, Maximize2, Minimize2, X } from 'lucide-react'
import { Button } from './controls'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { Sheet, SheetContent, SheetDescription, SheetTitle, useReturnFocus } from './ui/sheet'
import { cn } from './utils'

export interface EntityLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string
  /** Prevent click from bubbling to a parent row click handler (default: true). */
  stopPropagation?: boolean
  /** Show subtle ArrowUpRight icon on hover/focus (default: true). */
  showIcon?: boolean
}

export const EntityLink = React.forwardRef<HTMLAnchorElement, EntityLinkProps>(
  ({ href, stopPropagation = true, showIcon = true, className, onClick, children, ...rest }, ref) => (
    <a
      ref={ref}
      href={href}
      data-slot="entity-link"
      className={cn('sw-entity-link', className)}
      onClick={event => {
        if (stopPropagation) event.stopPropagation()
        onClick?.(event)
      }}
      {...rest}
    >
      <span className="sw-entity-link-text">{children}</span>
      {showIcon && <ArrowUpRight className="sw-entity-link-icon" size={14} aria-hidden />}
    </a>
  ),
)
EntityLink.displayName = 'EntityLink'

export type DetailDrawerSize = 'sm' | 'md' | 'lg' | 'xl'
export type DetailDrawerLayout = 'single' | 'split'

export interface DetailDrawerControls {
  /** Closes the drawer, asking first when there are unsaved changes. */
  close(): void
  /** Closes without asking, e.g. once a save has succeeded. */
  forceClose(): void
}

const DetailDrawerContext = React.createContext<DetailDrawerControls | null>(null)

export function useIsInsideDetailDrawer(): boolean {
  return React.useContext(DetailDrawerContext) !== null
}

/** Controls of the surrounding drawer, or null outside of one. */
export function useDetailDrawer(): DetailDrawerControls | null {
  return React.useContext(DetailDrawerContext)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"]') !== null
}

const layers = '[role="dialog"], [role="alertdialog"]'

/** Whether a key press belongs to this drawer rather than to a layer above it or another part of the page. */
function ownsKeyPress(drawer: HTMLElement, target: Element | null) {
  if (target && target !== document.body) return target.closest(layers) === drawer
  const open = Array.from(document.querySelectorAll(layers)).filter(layer => layer.getAttribute('data-state') !== 'closed')
  return open[open.length - 1] === drawer
}

function isInScroller(drawer: HTMLElement, target: Element | null) {
  for (let node = target; node && node !== drawer; node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return true
  }
  return false
}

type Departure = 'close' | 'switch' | 'navigate'

const departures: Record<Departure, { description: string; action: string }> = {
  close: { description: '当前有未保存的修改，关闭抽屉将丢失这些更改。', action: '放弃并关闭' },
  switch: { description: '当前有未保存的修改，切换到其他记录将丢失这些更改。', action: '放弃并切换' },
  navigate: { description: '当前有未保存的修改，打开完整详情将丢失这些更改。', action: '放弃并离开' },
}

export interface DetailDrawerProps {
  open: boolean
  onOpenChange(open: boolean): void
  title: React.ReactNode
  description?: React.ReactNode
  /** Concise monospace tabular-nums identifier shown in the 42px top chrome bar. */
  code?: React.ReactNode
  /** Status dot or StatusPill rendered beside code in the 42px top chrome bar. */
  status?: React.ReactNode
  /** Optional href for the ultra-light Ghost "full detail" link in the top chrome bar. */
  fullDetailHref?: string
  /** Optional click handler for the ultra-light Ghost "full detail" action. */
  onOpenFullDetail?: React.MouseEventHandler<HTMLElement>
  fullDetailLabel?: string
  closeLabel?: string
  /** Drawer width tier (default: 'sm' 480px via --wb-drawer-width; sm/md/lg unify at 480px, split uses 760px). */
  size?: DetailDrawerSize
  /** @deprecated Kept for caller compatibility; standard desktop width is unified via --wb-drawer-width (480px). */
  width?: number | string
  /** Column layout: single column (480px default) or split two-column (760px default with 288px aside). */
  layout?: DetailDrawerLayout
  /** Show the top-right fullscreen expand / collapse toggle button (default: true). */
  allowFullscreen?: boolean
  /** Controlled fullscreen state. */
  fullscreen?: boolean
  /** Initial uncontrolled fullscreen state (default: false). */
  defaultFullscreen?: boolean
  /** Called when the user toggles fullscreen expansion. */
  onFullscreenChange?: (fullscreen: boolean) => void
  fullscreenExpandLabel?: string
  fullscreenCollapseLabel?: string
  /** Secondary side column content for split two-column layout. */
  aside?: React.ReactNode
  /** Whether the drawer renders a modal backdrop (default: true). Set false for non-modal side review. */
  modal?: boolean
  /** Convenience flag equivalent to modal={false} for non-modal review without backdrop. */
  nonModal?: boolean
  /** Stable id of the record. Its content remounts with it, so no draft carries over to the next record. */
  recordKey?: React.Key
  /** Opens the previous record, from the header or with ArrowUp outside of inputs and scrolled content. */
  onPrev?: () => void
  /** Opens the next record, from the header or with ArrowDown outside of inputs and scrolled content. */
  onNext?: () => void
  /** One-based place of the record in its list, shown as "3 / 10". */
  position?: { current: number; total: number }
  /** Asks before unsaved changes are lost by closing, switching records or opening the full detail. */
  dirty?: boolean
  /** Keeps the record in place while it is being submitted. */
  busy?: boolean
  dirtyConfirmTitle?: string
  /** Applies to closing. Switching records and opening the full detail have their own wording. */
  dirtyConfirmDescription?: string
  /** Applies to closing. */
  dirtyConfirmActionLabel?: string
  dirtyConfirmCancelLabel?: string
  /** Receives focus on closing when the opener has gone. */
  returnFocus?: () => HTMLElement | null | undefined
  headerExtra?: React.ReactNode
  footer?: React.ReactNode
  className?: string
  children?: React.ReactNode
}

export function DetailDrawer({
  open,
  onOpenChange,
  onPrev,
  onNext,
  dirty = false,
  busy = false,
  dirtyConfirmTitle = '放弃未保存的更改？',
  dirtyConfirmDescription = departures.close.description,
  dirtyConfirmActionLabel = departures.close.action,
  dirtyConfirmCancelLabel = '继续编辑',
  returnFocus,
  fullscreen,
  defaultFullscreen = false,
  onFullscreenChange,
  ...content
}: DetailDrawerProps) {
  const isNested = React.useContext(DetailDrawerContext) !== null
  const drawer = React.useRef<HTMLDivElement>(null)
  const [mainEl, setMainEl] = React.useState<HTMLDivElement | null>(null)
  const fullDetail = React.useRef<HTMLElement>(null)
  const interrupted = React.useRef<Element | null>(null)
  const warnedNestedRef = React.useRef(false)
  const [leaving, setLeaving] = React.useState<{ kind: Departure; key?: React.Key; run(): void } | null>(null)
  const [scrolled, setScrolled] = React.useState(false)
  const [uncontrolledFullscreen, setUncontrolledFullscreen] = React.useState(defaultFullscreen)
  const isFullscreen = fullscreen !== undefined ? fullscreen : uncontrolledFullscreen
  const setFullscreen = (next: boolean) => {
    if (Object.is(next, isFullscreen)) return
    if (fullscreen === undefined) setUncontrolledFullscreen(next)
    onFullscreenChange?.(next)
  }

  // Callers usually clear the record as they close. Keep showing it until the closing animation ends.
  const latest = React.useRef(content)
  if (open) latest.current = content
  const {
    title, description, code, status, fullDetailHref, onOpenFullDetail, fullDetailLabel = '完整详情',
    closeLabel = '关闭', size, width: _width, layout, aside, allowFullscreen = true,
    fullscreenExpandLabel = '全屏展开', fullscreenCollapseLabel = '收起全屏',
    modal = true, nonModal = false, recordKey, headerExtra, footer, className, children,
  } = latest.current
  const resolvedLayout: DetailDrawerLayout = layout ?? (aside != null ? 'split' : 'single')
  const resolvedSize: DetailDrawerSize = size ?? (resolvedLayout === 'split' ? 'xl' : 'sm')
  const isModal = nonModal ? false : modal

  React.useEffect(() => {
    if (!open && fullscreen === undefined) {
      setUncontrolledFullscreen(defaultFullscreen)
    }
  }, [open, fullscreen, defaultFullscreen])

  React.useEffect(() => {
    setScrolled(false)
    if (mainEl) mainEl.scrollTop = 0
  }, [open, recordKey, mainEl])

  React.useLayoutEffect(() => {
    if (!open || !mainEl) return
    let lastSbw = -1
    const syncScrollbar = () => {
      const sbw = Math.max(0, mainEl.offsetWidth - mainEl.clientWidth)
      if (sbw === lastSbw) return
      lastSbw = sbw
      mainEl.style.setProperty('--sw-drawer-scrollbar-w', `${sbw}px`)
    }
    syncScrollbar()

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(syncScrollbar)
      : null
    if (resizeObserver) {
      resizeObserver.observe(mainEl)
      if (mainEl.firstElementChild) resizeObserver.observe(mainEl.firstElementChild)
      if (mainEl.lastElementChild && mainEl.lastElementChild !== mainEl.firstElementChild) {
        resizeObserver.observe(mainEl.lastElementChild)
      }
    }

    const mutationObserver = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(syncScrollbar)
      : null
    if (mutationObserver) {
      mutationObserver.observe(mainEl, { childList: true, subtree: true })
    }

    window.addEventListener('resize', syncScrollbar)
    return () => {
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      window.removeEventListener('resize', syncScrollbar)
    }
  }, [open, mainEl, recordKey, resolvedLayout])

  React.useEffect(() => {
    if (isNested && open && !warnedNestedRef.current) {
      warnedNestedRef.current = true
      console.warn('[DetailDrawer] Nested DetailDrawer is not allowed; ignoring nested drawer instance.')
    }
    if (!open) {
      warnedNestedRef.current = false
    }
  }, [isNested, open])

  // The question lapses once the draft is saved, or the record changes under it.
  React.useEffect(() => {
    if (!open || !dirty || busy) setLeaving(null)
  }, [open, dirty, busy])
  const pending = leaving && leaving.key === recordKey ? leaving : null

  /** Every way out of the record passes through here. */
  function requestLeave(kind: Departure, run: () => void) {
    if (busy || pending) return
    if (!dirty) return run()
    interrupted.current = document.activeElement
    setLeaving({ kind, key: recordKey, run })
  }
  const close = () => requestLeave('close', () => onOpenChange(false))

  const actions = React.useRef({ close, forceClose: () => onOpenChange(false) })
  actions.current = { close, forceClose: () => onOpenChange(false) }
  const controls = React.useMemo<DetailDrawerControls>(() => ({
    close: () => actions.current.close(),
    forceClose: () => actions.current.forceClose(),
  }), [])

  React.useEffect(() => {
    if (isNested || !open || (!onPrev && !onNext)) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const move = event.key === 'ArrowUp' ? onPrev : event.key === 'ArrowDown' ? onNext : undefined
      if (!move || !drawer.current) return
      const target = event.target instanceof Element ? event.target : document.activeElement
      if (isEditableTarget(target) || isEditableTarget(document.activeElement)) return
      if (!ownsKeyPress(drawer.current, target) || isInScroller(drawer.current, target)) return
      event.preventDefault()
      requestLeave('switch', move)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  })

  if (isNested) {
    return null
  }

  const FullDetail = fullDetailHref ? 'a' : 'button'
  function openFullDetail(event: React.MouseEvent<HTMLElement>) {
    // A new tab leaves the draft where it is.
    const staysHere = !!fullDetailHref && (event.metaKey || event.ctrlKey || event.shiftKey)
    if (!staysHere && (busy || (dirty && !pending))) {
      event.preventDefault()
      // Clicking again keeps the native navigation of the link.
      requestLeave('navigate', () => fullDetail.current?.click())
      return
    }
    onOpenFullDetail?.(event)
  }

  const divider = <span className="sw-detail-drawer-divider" data-slot="detail-drawer-divider" aria-hidden="true" />
  const stepping = Boolean(onPrev || onNext)

  return (
    <>
      <Sheet open={open} modal={isModal} onOpenChange={next => { if (next) onOpenChange(true); else close() }}>
        <SheetContent
          ref={drawer}
          side="right"
          showCloseButton={false}
          showOverlay={isModal}
          overlayClassName="sw-detail-drawer-overlay"
          data-slot="detail-drawer"
          data-size={resolvedSize}
          data-layout={resolvedLayout}
          data-modal={isModal ? 'true' : 'false'}
          data-fullscreen={isFullscreen ? 'true' : undefined}
          {...(description == null ? { 'aria-describedby': undefined } : {})}
          className={cn('sw-detail-drawer', className)}
          returnFocus={returnFocus}
          onOpenAutoFocus={event => {
            // Start on the record itself so arrow-key navigation works immediately.
            if (!stepping) return
            event.preventDefault()
            drawer.current?.focus()
          }}
          onInteractOutside={event => {
            if (!isModal) event.preventDefault()
          }}
          onPointerDownOutside={event => {
            if (!isModal) event.preventDefault()
          }}
          onEscapeKeyDown={event => {
            // Escape first dismisses the candidates of an input method.
            if (event.isComposing) event.preventDefault()
          }}
        >
          <div
            className="sw-detail-drawer-shell"
            data-slot="detail-drawer-shell"
            data-scrolled={scrolled ? 'true' : undefined}
          >
            <div className="sw-detail-drawer-chrome" data-slot="detail-drawer-chrome">
              <div className="sw-detail-drawer-meta" data-slot="detail-drawer-meta">
                {code != null && (
                  <span className="sw-detail-drawer-code" data-slot="detail-drawer-code">
                    {code}
                  </span>
                )}
                {status != null && (
                  <span className="sw-detail-drawer-status" data-slot="detail-drawer-status">
                    {status}
                  </span>
                )}
              </div>
              <div className="sw-detail-drawer-controls" data-slot="detail-drawer-controls">
                {(fullDetailHref || onOpenFullDetail) && (
                  <>
                    <FullDetail
                      ref={fullDetail as React.Ref<any>}
                      {...(fullDetailHref ? { href: fullDetailHref } : { type: 'button' as const })}
                      className="sw-detail-drawer-full-link"
                      data-slot="detail-drawer-full-link"
                      onClick={openFullDetail}
                    >
                      <Maximize2 size={14} aria-hidden />
                      <span>{fullDetailLabel}</span>
                    </FullDetail>
                    {divider}
                  </>
                )}
                {allowFullscreen && (
                  <button
                    type="button"
                    aria-label={isFullscreen ? fullscreenCollapseLabel : fullscreenExpandLabel}
                    aria-pressed={isFullscreen}
                    title={isFullscreen ? fullscreenCollapseLabel : fullscreenExpandLabel}
                    className="sw-detail-drawer-fullscreen"
                    data-slot="detail-drawer-fullscreen"
                    data-fullscreen={isFullscreen ? 'true' : 'false'}
                    onClick={() => setFullscreen(!isFullscreen)}
                  >
                    {isFullscreen ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={closeLabel}
                  className="sw-detail-drawer-close"
                  data-slot="detail-drawer-close"
                  onClick={close}
                >
                  <X size={15} aria-hidden />
                </button>
              </div>
            </div>

            <React.Fragment key={recordKey}>
              <div className="sw-detail-drawer-content" data-slot="detail-drawer-content">
                <div
                  ref={setMainEl}
                  className="sw-detail-drawer-main"
                  data-slot="detail-drawer-main"
                  onScroll={event => {
                    const next = event.currentTarget.scrollTop > 4
                    setScrolled(prev => (prev === next ? prev : next))
                  }}
                >
                  <div
                    className="sw-detail-drawer-header"
                    data-slot="detail-drawer-header"
                    data-scrolled={scrolled ? 'true' : undefined}
                  >
                    <SheetTitle className="sw-detail-drawer-title" data-slot="detail-drawer-title">
                      {title}
                    </SheetTitle>
                    {description != null && (
                      <SheetDescription className="sw-detail-drawer-description" data-slot="detail-drawer-description">
                        {description}
                      </SheetDescription>
                    )}
                    {headerExtra}
                  </div>

                  {/* Focusable, so that a click or Tab hands the arrow keys over to scrolling. */}
                  <div className="sw-detail-drawer-body" data-slot="detail-drawer-body" tabIndex={0}>
                    <DetailDrawerContext.Provider value={controls}>
                      {children}
                    </DetailDrawerContext.Provider>
                  </div>
                </div>

                {aside != null && (
                  <aside className="sw-detail-drawer-aside" data-slot="detail-drawer-aside">
                    <DetailDrawerContext.Provider value={controls}>
                      {aside}
                    </DetailDrawerContext.Provider>
                  </aside>
                )}
              </div>

              {footer != null && (
                <div className="sw-detail-drawer-footer" data-slot="detail-drawer-footer">
                  <DetailDrawerContext.Provider value={controls}>
                    {footer}
                  </DetailDrawerContext.Provider>
                </div>
              )}
            </React.Fragment>
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={pending !== null} onOpenChange={next => { if (!next) setLeaving(null) }}>
        <AlertDialogContent data-slot="detail-drawer-dirty-dialog" onCloseAutoFocus={event => {
          const target = interrupted.current
          event.preventDefault()
          if (target instanceof HTMLElement && target.isConnected && target !== document.body) target.focus()
          else drawer.current?.focus()
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{dirtyConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {!pending || pending.kind === 'close' ? dirtyConfirmDescription : departures[pending.kind].description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dirtyConfirmCancelLabel}</AlertDialogCancel>
            <AlertDialogAction asChild data-variant="destructive">
              <Button
                variant="destructive"
                onClick={() => {
                  pending?.run()
                  setLeaving(null)
                }}
              >
                {!pending || pending.kind === 'close' ? dirtyConfirmActionLabel : departures[pending.kind].action}
              </Button>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export interface BatchActionBarProps {
  selectedCount: number
  onClear(): void
  actions?: React.ReactNode
  children?: React.ReactNode
  selectedLabel?: (count: number) => React.ReactNode
  clearLabel?: string
  /** Withholds the actions and says why, e.g. while the selected records are out of date. */
  blockedReason?: React.ReactNode
  /** Set true when a right-side DetailDrawer is open so the bar shifts clear of it. */
  drawerOpen?: boolean
  drawerWidth?: DetailDrawerSize | number | string
  className?: string
  'aria-label'?: string
}

function resolveDrawerOffset(drawerWidth?: DetailDrawerSize | number | string): string | undefined {
  if (drawerWidth == null) return undefined
  if (typeof drawerWidth === 'number') return `${drawerWidth}px`
  if (drawerWidth === 'sm' || drawerWidth === 'md' || drawerWidth === 'lg' || drawerWidth === 'xl') {
    return `var(--sw-drawer-width-${drawerWidth})`
  }
  return drawerWidth
}

/** Length of the leaving animation of the bar in composites.css. */
const BATCH_EXIT_MS = 120

export const BatchActionBar = React.forwardRef<HTMLDivElement, BatchActionBarProps>((props, ref) => {
  const open = props.selectedCount > 0
  const [mounted, setMounted] = React.useState(open)
  if (open && !mounted) setMounted(true)
  // The leaving bar goes on showing what it last offered.
  const latest = React.useRef(props)
  React.useLayoutEffect(() => { if (open) latest.current = props })
  const root = React.useRef<HTMLDivElement>(null)
  React.useImperativeHandle(ref, () => root.current!)
  React.useLayoutEffect(() => {
    if (open || !mounted) return
    // Without an animation to wait for, it goes at once.
    const animation = root.current && getComputedStyle(root.current).animationName
    if (!animation || animation === 'none') return setMounted(false)
    const timer = window.setTimeout(() => setMounted(false), BATCH_EXIT_MS)
    return () => window.clearTimeout(timer)
  }, [open, mounted])
  if (!open && !mounted) return null
  return <BatchActionBarContent {...(open ? props : latest.current)} root={root} leaving={!open} />
})
BatchActionBar.displayName = 'BatchActionBar'

function BatchActionBarContent({
  root,
  leaving,
  selectedCount,
  onClear,
  actions,
  children,
  selectedLabel,
  clearLabel = '清空选择',
  blockedReason,
  drawerOpen = false,
  drawerWidth,
  className,
  'aria-label': ariaLabel = '批量操作',
}: BatchActionBarProps & { root: React.RefObject<HTMLDivElement>; leaving: boolean }) {
  const offset = resolveDrawerOffset(drawerWidth)
  const style = {
    ...(offset && { '--sw-batch-drawer-offset': offset }),
    ...(leaving && { pointerEvents: 'none' }),
  } as React.CSSProperties
  // Its rows are no longer selected, so neither pointer, keyboard nor screen reader may reach it.
  // React 18 does not know the attribute.
  React.useLayoutEffect(() => { root.current?.toggleAttribute('inert', leaving) }, [root, leaving])

  return (
    <div
      ref={root}
      role="region"
      data-state={leaving ? 'closed' : 'open'}
      aria-hidden={leaving || undefined}
      aria-label={ariaLabel}
      data-slot="batch-action-bar"
      data-drawer-open={drawerOpen ? 'true' : undefined}
      className={cn('sw-batch-action-bar', className)}
      style={style}
    >
      <div className="sw-batch-action-summary" data-slot="batch-action-summary">
        {selectedLabel ? (
          selectedLabel(selectedCount)
        ) : (
          <>
            已选 <span className="sw-batch-action-count" data-slot="batch-action-count">{selectedCount}</span> 项
          </>
        )}
      </div>
      {blockedReason ? <span data-slot="batch-action-blocked">{blockedReason}</span>
        : (actions != null || children != null) && (
        <div className="sw-batch-action-actions" data-slot="batch-action-actions">
          {actions}
          {children}
        </div>
      )}
      <span className="sw-batch-action-divider" aria-hidden="true" />
      <Button
        size="sm"
        variant="ghost"
        className="sw-batch-action-clear"
        data-slot="batch-action-clear"
        onClick={leaving ? undefined : onClear}
      >
        {clearLabel}
      </Button>
    </div>
  )
}

export interface ConfirmDangerDialogProps {
  open: boolean
  onOpenChange(open: boolean): void
  title: string
  description?: React.ReactNode
  /** Required quantified impact explanation displayed prominently before confirmation. */
  impactSummary: string
  confirmLabel?: string
  impactCount?: number
  cancelLabel?: string
  onConfirm(): void | Promise<void>
  loading?: boolean
  className?: string
}

export function ConfirmDangerDialog({
  open,
  onOpenChange,
  title,
  description,
  impactSummary,
  confirmLabel = '确认删除',
  impactCount,
  cancelLabel = '取消',
  onConfirm,
  loading = false,
  className,
}: ConfirmDangerDialogProps) {
  const { probe, restore } = useReturnFocus()
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        data-slot="confirm-danger-dialog"
        className={cn('sw-confirm-danger-dialog', className)}
        onCloseAutoFocus={restore}
      >
        {probe}
        <AlertDialogHeader>
          <AlertDialogTitle className="sw-confirm-danger-title">
            <AlertTriangle size={18} aria-hidden className="sw-confirm-danger-icon" />
            <span>{title}</span>
          </AlertDialogTitle>
        </AlertDialogHeader>
        <AlertDialogDescription asChild>
          <div>
            {description != null && <div className="sw-confirm-danger-description">{description}</div>}
            <div role="note" data-slot="confirm-danger-impact" className="sw-confirm-danger-impact">
              {impactSummary}
            </div>
          </div>
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={loading}>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction asChild data-variant="destructive">
            <Button
              variant="destructive"
              data-slot="confirm-danger-action"
              aria-busy={loading}
              disabled={loading}
              onClick={onConfirm}
            >
              {confirmLabel}{impactCount != null && ` ${impactCount} 项`}
            </Button>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
