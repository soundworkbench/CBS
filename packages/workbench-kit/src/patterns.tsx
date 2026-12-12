import * as React from 'react'
import { Button } from './controls'
export * from './controls'
export * from './content'

export function WorkbenchPageHeader({ title, description, actions }: {
  title: string; description?: React.ReactNode; actions?: React.ReactNode
}) {
  return <header className="sw-page-header">
    <div><h1>{title}</h1>{description && <p>{description}</p>}</div>
    {actions && <div className="sw-page-actions">{actions}</div>}
  </header>
}

export function WorkbenchTabs<Key extends string>({ label, items, value, onChange, disabled }: {
  label: string; items: readonly { key: Key; label: string }[]; value: Key
  onChange(key: Key): void; disabled?: boolean
}) {
  const refs = React.useRef<Array<HTMLButtonElement | null>>([])
  return <div role="tablist" aria-label={label} className="sw-tabs" data-slot="tabs-list">
    {items.map((item, index) => <button type="button" role="tab" key={item.key} disabled={disabled}
      data-slot="tabs-trigger" data-value={item.key} data-state={item.key === value ? 'active' : 'inactive'}
      ref={node => { refs.current[index] = node }}
      tabIndex={item.key === value ? 0 : -1} aria-selected={item.key === value}
      onClick={() => onChange(item.key)} onKeyDown={event => {
        const next = { ArrowLeft: (index + items.length - 1) % items.length,
          ArrowRight: (index + 1) % items.length, Home: 0, End: items.length - 1 }[event.key]
        if (next === undefined) return
        event.preventDefault()
        refs.current[next]?.focus()
        onChange(items[next]!.key)
      }}>{item.label}</button>)}
  </div>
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
