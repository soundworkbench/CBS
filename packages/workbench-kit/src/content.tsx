import * as React from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { Button, Input } from './controls'
import { cn } from './utils'

export function WorkbenchPageShell({ children }: React.PropsWithChildren) {
  return <div className="sw-page-shell">{children}</div>
}

export function WorkbenchStatGrid({ children }: React.PropsWithChildren) {
  return <div className="sw-stat-grid">{children}</div>
}

export interface WorkbenchStatCardProps {
  label: React.ReactNode
  value: React.ReactNode
  icon: LucideIcon
  description?: React.ReactNode
  interactive?: boolean
  active?: boolean
  onClick?: React.MouseEventHandler<HTMLElement>
  disabled?: boolean
  className?: string
  'aria-label'?: string
}

export function WorkbenchStatCard({
  label,
  value,
  icon: Icon,
  description,
  interactive,
  active,
  onClick,
  disabled,
  className,
  'aria-label': ariaLabel,
}: WorkbenchStatCardProps) {
  const isInteractive = interactive ?? Boolean(onClick)
  const cardClass = cn(
    'sw-card sw-stat-card',
    isInteractive && 'sw-stat-card-interactive',
    active && 'sw-stat-card-active',
    className,
  )
  const content = (
    <>
      <div data-slot="card-header"><span>{label}</span><Icon size={16} aria-hidden /></div>
      <div data-slot="card-content">
        <div className="sw-stat-value">{value}</div>
        {description && <div className="sw-stat-description">{description}</div>}
      </div>
    </>
  )
  if (isInteractive) {
    return (
      <button
        type="button"
        className={cardClass}
        data-slot="card"
        data-interactive="true"
        data-active={active ? 'true' : undefined}
        aria-pressed={active !== undefined ? Boolean(active) : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={onClick}
      >
        {content}
      </button>
    )
  }
  return (
    <div
      className={cardClass}
      data-slot="card"
      data-active={active ? 'true' : undefined}
      aria-label={ariaLabel}
    >
      {content}
    </div>
  )
}

export function WorkbenchFormCard({ title, children, actions, columns = 4 }: React.PropsWithChildren<{
  title?: React.ReactNode; actions?: React.ReactNode; columns?: 3 | 4
}>) {
  return <section className="sw-card sw-form-card" data-slot="card">
    {title && <h3 data-slot="card-header">{title}</h3>}
    <div className="sw-form-grid" data-columns={columns} data-slot="card-content">{children}</div>
    {actions && <div className="sw-form-actions">{actions}</div>}
  </section>
}

export interface WorkbenchDataTableToolbarProps {
  search?: React.ComponentProps<typeof Input> & { 'aria-label': string }
  filters?: React.ReactNode
  actions?: React.ReactNode
  summary?: React.ReactNode
  pagination?: React.ReactNode
  onReset?: () => void
  hasActiveFilters?: boolean
  resetLabel?: string
  className?: string
}

export function WorkbenchDataTableToolbar({
  search,
  filters,
  actions,
  summary,
  pagination,
  onReset,
  hasActiveFilters,
  resetLabel = '重置',
  className,
}: WorkbenchDataTableToolbarProps) {
  const hasFooter = summary != null || pagination != null
  return <div className={className ? `sw-table-toolbar-group ${className}` : 'sw-table-toolbar-group'} data-slot="table-toolbar">
    <div className="sw-table-toolbar">
      {search && <Input type="search" {...search} />}
      {filters}
      {hasActiveFilters && onReset && (
        <Button size="sm" variant="ghost" className="sw-toolbar-reset" onClick={onReset}>
          <X size={13} aria-hidden />{resetLabel}
        </Button>
      )}
      {actions && <div className="sw-table-actions">{actions}</div>}
    </div>
    {hasFooter && <div className="sw-table-toolbar-footer" data-slot="table-toolbar-footer">
      <div className="sw-table-toolbar-summary">{summary}</div>
      {pagination && <div className="sw-table-toolbar-pagination">{pagination}</div>}
    </div>}
  </div>
}

export interface WorkbenchPaginationProps {
  label: string
  previous: string
  next: string
  offset: number
  nextOffset: number | null
  pageSize: number
  onChange(offset: number): void
  disabled?: boolean
  total?: number
  totalPages?: number
  /** Auto-hides when totalPages <= 1 && !hasNext unless explicitly enabled. */
  alwaysShow?: boolean
}

export function WorkbenchPagination({
  label,
  previous,
  next,
  offset,
  nextOffset,
  pageSize,
  onChange,
  disabled,
  total,
  totalPages,
  alwaysShow = false,
}: WorkbenchPaginationProps) {
  const safePageSize = Math.max(1, pageSize)
  const currentPage = Math.floor(offset / safePageSize) + 1
  const hasNext = nextOffset !== null
  const computedTotalPages =
    totalPages ??
    (typeof total === 'number'
      ? Math.max(1, Math.ceil(total / safePageSize))
      : hasNext
        ? currentPage + 1
        : currentPage)
  if (!alwaysShow && computedTotalPages <= 1 && !hasNext) {
    return null
  }
  // Cursor-style callers without a known total can only navigate sequentially.
  const numbered = total != null || totalPages != null
  const first = Math.max(1, Math.min(currentPage - 2, computedTotalPages - 4))
  const pages = Array.from({ length: Math.min(5, computedTotalPages) }, (_, index) => first + index)
  return <nav className="sw-pagination" aria-label={label}>
    <Button size="sm" variant="outline" disabled={disabled || !offset}
      onClick={() => onChange(Math.max(0, offset - safePageSize))}>{previous}</Button>
    {numbered ? pages.map(page =>
      <Button key={page} size="sm" className="sw-page-number" variant={page === currentPage ? 'default' : 'ghost'}
        aria-current={page === currentPage ? 'page' : undefined} disabled={disabled}
        onClick={() => { if (page !== currentPage) onChange((page - 1) * safePageSize) }}>
        {page}
      </Button>) : <span aria-current="page">{currentPage}</span>}
    <Button size="sm" variant="outline" disabled={disabled || !hasNext}
      onClick={() => { if (nextOffset !== null) onChange(nextOffset) }}>{next}</Button>
  </nav>
}
