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

export function WorkbenchDataTableToolbar({ search, filters, actions }: {
  search?: React.ComponentProps<typeof Input> & { 'aria-label': string }
  filters?: React.ReactNode; actions?: React.ReactNode
}) {
  return <div className="sw-table-toolbar">
    {search && <Input type="search" {...search} />}
    {filters}
    {actions && <div className="sw-table-actions">{actions}</div>}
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

export function WorkbenchDataTable<Row>({ label, columns, rows, rowKey, selected, toolbar, empty, pagination }: {
  label: string; columns: readonly { key: string; header: React.ReactNode; cell(row: Row): React.ReactNode }[]
  rows: readonly Row[]; rowKey(row: Row): React.Key; selected?(row: Row): boolean
  toolbar?: React.ReactNode; empty: React.ReactNode; pagination?: React.ReactNode
}) {
  return <div className="sw-data-table">
    {toolbar}
    <div className="sw-table-frame">
      <table aria-label={label}>
        <thead><tr>{columns.map(column =>
          <th key={column.key} scope="col">{column.header}</th>)}</tr></thead>
        <tbody>{rows.length ? rows.map(row =>
          <tr key={rowKey(row)} data-selected={selected?.(row)}>
            {columns.map(column => <td key={column.key}>{column.cell(row)}</td>)}
          </tr>) : <tr><td colSpan={columns.length} className="sw-table-empty">
            <div role="status">{empty}</div>
          </td></tr>}</tbody>
      </table>
    </div>
    {pagination}
  </div>
}
