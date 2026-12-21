import * as React from 'react'
import { Select } from './controls'
import { EmptyState } from './feedback'
import { DataCard } from './layout'
import { StatusPill } from './status-pill'

const statuses = {
  pending: { label: '待审', tone: 'warn' },
  passed: { label: '已通过', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  na: { label: '不适用', tone: 'neutral' },
} as const

export type SignoffStatus = keyof typeof statuses
const options = (Object.keys(statuses) as SignoffStatus[]).map(value => ({ value, label: statuses[value].label }))

export interface SignoffChecklistItem {
  id: string
  code?: string
  label: string
  requirement?: string
  status: SignoffStatus
  owner?: string
  signedAt?: string
  note?: string
}

export interface SignoffChecklistProps {
  title?: string
  description?: React.ReactNode
  items: readonly SignoffChecklistItem[]
  readOnly?: boolean
  onStatusChange?: (id: string, nextStatus: SignoffStatus) => void
  /** Show the pass rate for applicable items only. */
  showProgress?: boolean
}

export function SignoffChecklist({
  title, description, items, readOnly, onStatusChange, showProgress = true,
}: SignoffChecklistProps) {
  const total = items.filter(item => item.status !== 'na').length
  const passed = items.filter(item => item.status === 'passed').length

  return (
    <DataCard className="sw-rc-signoff" data-slot="signoff-checklist" aria-label={title || '评审检查清单'}
      title={title || description ? <>
        {title && <h2>{title}</h2>}
        {description && <div className="sw-rc-signoff-description">{description}</div>}
      </> : undefined}
      actions={showProgress && total > 0 ? <>
        <div className="sw-rc-signoff-track" role="progressbar" aria-label="签核通过进度"
          aria-valuenow={passed} aria-valuemin={0} aria-valuemax={total}>
          <span style={{ width: `${passed / total * 100}%` }} />
        </div>
        <StatusPill tone={passed === total ? 'ok' : 'info'}>
          <span aria-live="polite">已通过 {passed}/{total}</span>
        </StatusPill>
      </> : undefined}>
      {!items.length ? <EmptyState title="暂无检查项" /> : (
        <ul>
          {items.map(({ id, code, label, requirement, owner, signedAt, status, note }) => (
            <li key={id} data-slot="signoff-item" data-status={status}>
              <div className="sw-rc-signoff-task">
                {code && <code translate="no">{code}</code>}
                <strong>{label}</strong>
                {requirement && <span>{requirement}</span>}
              </div>
              <div className="sw-rc-signoff-owner">
                {owner && <span>{owner}</span>}
                {signedAt && <span className="sw-rc-signoff-time">{signedAt}</span>}
              </div>
              <div className="sw-rc-signoff-status">
                {readOnly || !onStatusChange
                  ? <StatusPill tone={statuses[status].tone}>{statuses[status].label}</StatusPill>
                  : <Select<SignoffStatus> label={`${label}签核状态`} options={options} value={status}
                      onValueChange={next => onStatusChange(id, next)} />}
              </div>
              {note && (status === 'rejected'
                ? <details open><summary>驳回原因</summary>{note}</details>
                : <div className="sw-rc-signoff-note">{note}</div>)}
            </li>
          ))}
        </ul>
      )}
    </DataCard>
  )
}
