import * as React from 'react'
import { ChevronRight, Inbox } from 'lucide-react'
import { CommandItem } from './ui/command'

export function WorkbenchSearchResultCard({ value, label, detail, icon, time, onSelect }: {
  value: string; label: string; detail?: string; icon: React.ReactNode; time?: string; onSelect(): void
}) {
  return <CommandItem className="sw-result" value={value} onSelect={onSelect}>
    <span className="sw-result-icon" aria-hidden>{icon}</span>
    <span className="sw-result-label">{label}</span>
    {detail && <span className="sw-result-detail">{detail}</span>}
    {time && <span className="sw-card-time">{time}</span>}
  </CommandItem>
}

export function WorkbenchPendingCard({ path, label, count, time }: {
  path: string; label: string; count: number; time?: string
}) {
  return <a className="sw-pending-card" href={path}>
    <Inbox size={16} aria-hidden />
    <span className="sw-result-label">{label}</span>
    <span className="sw-badge">{count}</span>
    {time && <span className="sw-card-time">{time}</span>}
    <ChevronRight size={14} aria-hidden />
  </a>
}

export { Settings as SettingsIcon } from 'lucide-react'
