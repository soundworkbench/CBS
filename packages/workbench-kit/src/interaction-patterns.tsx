import * as React from 'react'
import { AlertTriangle, ArrowUpRight, Maximize2, X } from 'lucide-react'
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
import { Sheet, SheetContent, SheetDescription, SheetTitle } from './ui/sheet'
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

export type DetailDrawerSize = 'sm' | 'md' | 'lg'

const DetailDrawerContext = React.createContext(false)

export function useIsInsideDetailDrawer(): boolean {
  return React.useContext(DetailDrawerContext)
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"]') !== null
}

export interface DetailDrawerProps {
  open: boolean
  onOpenChange(open: boolean): void
  title: React.ReactNode
  description?: React.ReactNode
  /** Concise monospace tabular-nums identifier shown in the 40px top chrome bar. */
  code?: React.ReactNode
  /** Status dot or StatusPill rendered beside code in the 40px top chrome bar. */
  status?: React.ReactNode
  /** Optional href for the ultra-light Ghost "full detail" link in the top chrome bar. */
  fullDetailHref?: string
  /** Optional click handler for the ultra-light Ghost "full detail" action. */
  onOpenFullDetail?: React.MouseEventHandler<HTMLElement>
  fullDetailLabel?: string
  closeLabel?: string
  /** Drawer width tier mapped to CSS width tokens (default: 'md'). */
  size?: DetailDrawerSize
  /** Keyboard ArrowUp navigation callback (skipped when focus is in an input). */
  onPrev?: () => void
  /** Keyboard ArrowDown navigation callback (skipped when focus is in an input). */
  onNext?: () => void
  /** Guard against accidental dismissal via Esc, overlay click, or close button. */
  dirty?: boolean
  dirtyConfirmTitle?: string
  dirtyConfirmDescription?: string
  dirtyConfirmActionLabel?: string
  dirtyConfirmCancelLabel?: string
  headerExtra?: React.ReactNode
  footer?: React.ReactNode
  className?: string
  children?: React.ReactNode
}

export function DetailDrawer({
  open,
  onOpenChange,
  title,
  description,
  code,
  status,
  fullDetailHref,
  onOpenFullDetail,
  fullDetailLabel = '完整详情',
  closeLabel = '关闭',
  size = 'md',
  onPrev,
  onNext,
  dirty = false,
  dirtyConfirmTitle = '放弃未保存的更改？',
  dirtyConfirmDescription = '当前有未保存的修改，关闭抽屉将丢失这些更改。',
  dirtyConfirmActionLabel = '放弃并关闭',
  dirtyConfirmCancelLabel = '继续编辑',
  headerExtra,
  footer,
  className,
  children,
}: DetailDrawerProps) {
  const isNested = React.useContext(DetailDrawerContext)
  const [confirmDiscardOpen, setConfirmDiscardOpen] = React.useState(false)
  const warnedNestedRef = React.useRef(false)

  React.useEffect(() => {
    if (isNested && open && !warnedNestedRef.current) {
      warnedNestedRef.current = true
      console.warn('[DetailDrawer] Nested DetailDrawer is not allowed; ignoring nested drawer instance.')
    }
    if (!open) {
      warnedNestedRef.current = false
    }
  }, [isNested, open])

  React.useEffect(() => {
    if (!open || !dirty) {
      setConfirmDiscardOpen(false)
    }
  }, [open, dirty])

  React.useEffect(() => {
    if (isNested || !open || confirmDiscardOpen || (!onPrev && !onNext)) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return
      if (event.key === 'ArrowUp' && onPrev) {
        event.preventDefault()
        onPrev()
      } else if (event.key === 'ArrowDown' && onNext) {
        event.preventDefault()
        onNext()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isNested, open, confirmDiscardOpen, onPrev, onNext])

  const requestClose = React.useCallback(() => {
    if (dirty) {
      setConfirmDiscardOpen(true)
      return
    }
    onOpenChange(false)
  }, [dirty, onOpenChange])

  const handleSheetOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        requestClose()
        return
      }
      onOpenChange(true)
    },
    [onOpenChange, requestClose],
  )

  if (isNested) {
    return null
  }

  const hasFullDetail = Boolean(fullDetailHref || onOpenFullDetail)

  return (
    <>
      <Sheet open={open} onOpenChange={handleSheetOpenChange}>
        <SheetContent
          side="right"
          showCloseButton={false}
          data-slot="detail-drawer"
          data-size={size}
          {...(description == null ? { 'aria-describedby': undefined } : {})}
          className={cn('sw-detail-drawer', className)}
          onEscapeKeyDown={event => {
            if (confirmDiscardOpen) {
              event.preventDefault()
              return
            }
            if (dirty) {
              event.preventDefault()
              setConfirmDiscardOpen(true)
            }
          }}
          onPointerDownOutside={event => {
            if (confirmDiscardOpen) {
              event.preventDefault()
              return
            }
            if (dirty) {
              event.preventDefault()
              setConfirmDiscardOpen(true)
            }
          }}
          onInteractOutside={event => {
            if (confirmDiscardOpen) {
              event.preventDefault()
              return
            }
            if (dirty) {
              event.preventDefault()
              setConfirmDiscardOpen(true)
            }
          }}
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
              {hasFullDetail && (
                <>
                  {fullDetailHref ? (
                    <a
                      href={fullDetailHref}
                      className="sw-detail-drawer-full-link"
                      data-slot="detail-drawer-full-link"
                      onClick={onOpenFullDetail}
                    >
                      <Maximize2 size={14} aria-hidden />
                      <span>{fullDetailLabel}</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      className="sw-detail-drawer-full-link"
                      data-slot="detail-drawer-full-link"
                      onClick={onOpenFullDetail}
                    >
                      <Maximize2 size={14} aria-hidden />
                      <span>{fullDetailLabel}</span>
                    </button>
                  )}
                  <span className="sw-detail-drawer-divider" data-slot="detail-drawer-divider" aria-hidden="true" />
                </>
              )}
              <button
                type="button"
                aria-label={closeLabel}
                className="sw-detail-drawer-close"
                data-slot="detail-drawer-close"
                onClick={requestClose}
              >
                <X size={15} aria-hidden />
              </button>
            </div>
          </div>

          <div className="sw-detail-drawer-header" data-slot="detail-drawer-header">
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

          <div className="sw-detail-drawer-body" data-slot="detail-drawer-body">
            <DetailDrawerContext.Provider value={true}>
              {children}
            </DetailDrawerContext.Provider>
          </div>

          {footer != null && (
            <div className="sw-detail-drawer-footer" data-slot="detail-drawer-footer">
              {footer}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <AlertDialogContent data-slot="detail-drawer-dirty-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{dirtyConfirmTitle}</AlertDialogTitle>
            <AlertDialogDescription>{dirtyConfirmDescription}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dirtyConfirmCancelLabel}</AlertDialogCancel>
            <AlertDialogAction asChild data-variant="destructive">
              <Button
                variant="destructive"
                onClick={() => {
                  setConfirmDiscardOpen(false)
                  onOpenChange(false)
                }}
              >
                {dirtyConfirmActionLabel}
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
  /** Set true when a right-side DetailDrawer is open so the bar shifts clear of it. */
  drawerOpen?: boolean
  drawerWidth?: DetailDrawerSize | number | string
  className?: string
  'aria-label'?: string
}

function resolveDrawerOffset(drawerWidth?: DetailDrawerSize | number | string): string | undefined {
  if (drawerWidth == null) return undefined
  if (typeof drawerWidth === 'number') return `${drawerWidth}px`
  if (drawerWidth === 'sm' || drawerWidth === 'md' || drawerWidth === 'lg') {
    return `var(--sw-drawer-width-${drawerWidth})`
  }
  return drawerWidth
}

export function BatchActionBar({
  selectedCount,
  onClear,
  actions,
  children,
  selectedLabel,
  clearLabel = '清空选择',
  drawerOpen = false,
  drawerWidth,
  className,
  'aria-label': ariaLabel = '批量操作',
}: BatchActionBarProps) {
  if (selectedCount <= 0) return null
  const offset = resolveDrawerOffset(drawerWidth)
  const style = offset
    ? ({ '--sw-batch-drawer-offset': offset } as React.CSSProperties)
    : undefined

  return (
    <div
      role="region"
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
      {(actions != null || children != null) && (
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
        onClick={onClear}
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
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        data-slot="confirm-danger-dialog"
        className={cn('sw-confirm-danger-dialog', className)}
      >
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
