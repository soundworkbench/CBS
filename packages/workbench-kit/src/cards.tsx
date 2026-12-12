import * as React from 'react'
import { ArrowRight, ChevronRight, Inbox } from 'lucide-react'
import { CommandItem } from './primitives'

export function WorkbenchSearchResultCard({ value, label, detail, icon, onSelect }: {
  value: string; label: string; detail?: string; icon: React.ReactNode; onSelect(): void
}) {
  return <CommandItem className="sw-result" value={value} onSelect={onSelect}>
    <span className="sw-result-icon">{icon}</span>
    <span className="sw-result-label">{label}</span>
    {detail && <span className="sw-result-detail">{detail}</span>}
    <ArrowRight size={14} aria-hidden />
  </CommandItem>
}

export function WorkbenchPendingCard({ path, label, count }: { path: string; label: string; count: number }) {
  return <a className="sw-pending-card" href={path}>
    <Inbox size={16} aria-hidden /><span>{label}</span>
    <span className="sw-badge">{count}</span><ChevronRight size={16} aria-hidden />
  </a>
}

export { Settings as SettingsIcon } from 'lucide-react'
