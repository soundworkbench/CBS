import * as React from 'react'
import type { LucideIcon } from 'lucide-react'
import { Button, Input } from './controls'

export function WorkbenchPageShell({ children }: React.PropsWithChildren) {
  return <div className="sw-page-shell">{children}</div>
}

export function WorkbenchStatGrid({ children }: React.PropsWithChildren) {
  return <div className="sw-stat-grid">{children}</div>
}

export function WorkbenchStatCard({ label, value, icon: Icon, description }: {
  label: React.ReactNode; value: React.ReactNode; icon: LucideIcon; description?: React.ReactNode
}) {
  return <div className="sw-card sw-stat-card" data-slot="card">
    <div data-slot="card-header"><span>{label}</span><Icon size={16} aria-hidden /></div>
    <div data-slot="card-content">
      <div className="sw-stat-value">{value}</div>
      {description && <div className="sw-stat-description">{description}</div>}
    </div>
  </div>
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
  className?: string
}

export function WorkbenchDataTableToolbar({
  search,
  filters,
  actions,
  summary,
  pagination,
  className,
}: WorkbenchDataTableToolbarProps) {
  const hasFooter = summary != null || pagination != null
  return <div className={className ? `sw-table-toolbar-group ${className}` : 'sw-table-toolbar-group'} data-slot="table-toolbar">
    <div className="sw-table-toolbar">
      {search && <Input type="search" {...search} />}
      {filters}
      {actions && <div className="sw-table-actions">{actions}</div>}
    </div>
    {hasFooter && <div className="sw-table-toolbar-footer" data-slot="table-toolbar-footer">
      <div className="sw-table-toolbar-summary">{summary}</div>
      {pagination && <div className="sw-table-toolbar-pagination">{pagination}</div>}
    </div>}
  </div>
}

export function WorkbenchPagination({ label, previous, next, offset, nextOffset, pageSize, onChange, disabled }: {
  label: string; previous: string; next: string; offset: number; nextOffset: number | null
  pageSize: number; onChange(offset: number): void; disabled?: boolean
}) {
  return <nav className="sw-pagination" aria-label={label}>
    <Button variant="outline" disabled={disabled || !offset}
      onClick={() => onChange(Math.max(0, offset - pageSize))}>{previous}</Button>
    <span aria-current="page">{Math.floor(offset / pageSize) + 1}</span>
    <Button variant="outline" disabled={disabled || nextOffset === null}
      onClick={() => { if (nextOffset !== null) onChange(nextOffset) }}>{next}</Button>
  </nav>
}
