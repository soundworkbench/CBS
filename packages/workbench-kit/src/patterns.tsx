import * as React from 'react'
import { Button } from './controls'
import { Tabs, TabsList, TabsTrigger } from './interaction'
export * from './controls'
export * from './interaction'
export * from './feedback'
export * from './table'
export { WorkbenchFacetedFilter, type WorkbenchFacetedFilterProps } from './table-controls'
export * from './status-pill'
export * from './hover-card'
export * from './content'

export interface WorkbenchPageHeaderProps {
  title: string
  description?: React.ReactNode
  actions?: React.ReactNode
  badge?: React.ReactNode
  eyebrow?: React.ReactNode
  className?: string
}

export function WorkbenchPageHeader({
  title,
  description,
  actions,
  badge,
  eyebrow,
  className,
}: WorkbenchPageHeaderProps) {
  const headerClass = className ? `sw-page-header ${className}` : 'sw-page-header'
  const hasExtras = eyebrow != null || badge != null
  return <header className={headerClass}>
    {hasExtras ? <div className="sw-page-header-main">
      {eyebrow && <div className="sw-page-eyebrow">{eyebrow}</div>}
      <div className="sw-page-title-row">
        <h1>{title}</h1>
        {badge}
      </div>
      {description && <p>{description}</p>}
    </div> : <div><h1>{title}</h1>{description && <p>{description}</p>}</div>}
    {actions && <div className="sw-page-actions">{actions}</div>}
  </header>
}

export function WorkbenchTabs<Key extends string>({ label, items, value, onChange, disabled }: {
  label: string; items: readonly { key: Key; label: string }[]; value: Key
  onChange(key: Key): void; disabled?: boolean
}) {
  return <Tabs value={value} onValueChange={onChange}>
    <TabsList aria-label={label}>
      {items.map(item => <TabsTrigger key={item.key} value={item.key} disabled={disabled}
        aria-controls={undefined}
        onMouseDown={event => {
          // Focus activates automatic tabs. Avoid a second activation on mouse down.
          if (event.button === 0 && !event.ctrlKey) {
            event.preventDefault()
            event.currentTarget.focus()
          }
        }}
        onClick={event => {
          // Assistive technology can dispatch a click without a pointer or focus event.
          if (!event.detail && item.key !== value) onChange(item.key)
        }}>{item.label}</TabsTrigger>)}
    </TabsList>
  </Tabs>
}

export function WorkbenchLoading({ message }: { message: string }) {
  return <div className="sw-state sw-loading" role="status" aria-busy="true">
    {message}<div aria-hidden="true"><i /><i /><i /></div>
  </div>
}
export function WorkbenchEmpty({ message }: { message: React.ReactNode }) {
  return <div className="sw-state sw-empty" role="status">{message}</div>
}
export function WorkbenchError({ message, retryLabel, onRetry }: {
  message: string; retryLabel: string; onRetry(): void
}) {
  return <div className="sw-state sw-error" role="alert">
    <span>{message}</span><Button variant="outline" onClick={onRetry}>{retryLabel}</Button>
  </div>
}
export function WorkbenchForbidden({ message }: { message: string }) {
  return <div className="sw-state sw-forbidden" role="alert">{message}</div>
}
