import * as React from 'react'
import { PageHeader, type PageHeaderProps } from '../src/patterns'

// Only the standalone lab owns the address bar.
export const LabQuery = React.createContext<{
  get(key: string): string | null
  set(key: string, value: string | null): void
  catalogPath(): string
} | null>(null)

export function SampleHeader(props: PageHeaderProps) {
  const lab = React.useContext(LabQuery)
  if (lab) return <PageHeader {...props} />
  return <div className="sw-showcase-heading">
    <div>
      <div className="lab-row"><h2>{props.title}</h2>{props.badge}</div>
      {props.description && <p>{props.description}</p>}
    </div>
    {props.actions ?? props.primaryAction}
  </div>
}
