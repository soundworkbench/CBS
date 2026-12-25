import * as React from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { cn } from './utils'

const timelineLabels = {
  approved: '已通过', pending: '待审批', rejected: '已驳回', comment: '跟进', info: '动态',
}

export type TimelineItemKind = 'comment' | 'milestone' | 'system'

export interface TimelineItem {
  id: string
  status: keyof typeof timelineLabels
  kind?: TimelineItemKind | (string & {})
  actor: React.ReactNode
  role?: React.ReactNode
  time: string
  dateTime?: string
  detail: React.ReactNode
}

export interface TimelineListProps {
  items: readonly TimelineItem[]
  label?: string
  collapseSystemLogs?: boolean
  className?: string
}

export function TimelineList({
  items,
  label = '活动记录',
  collapseSystemLogs = false,
  className,
}: TimelineListProps) {
  const [showSystemLogs, setShowSystemLogs] = React.useState(false)
  const systemCount = React.useMemo(
    () => (collapseSystemLogs ? items.filter(item => item.kind === 'system').length : 0),
    [collapseSystemLogs, items],
  )
  const visibleItems = React.useMemo(
    () => (collapseSystemLogs && !showSystemLogs
      ? items.filter(item => item.kind !== 'system')
      : items),
    [collapseSystemLogs, showSystemLogs, items],
  )

  const list = (
    <ol
      aria-label={label}
      data-slot="timeline-list"
      className={cn('sw-rc-timeline', !collapseSystemLogs && className)}
    >
      {visibleItems.map(({ id, status, kind, actor, role, time, dateTime, detail }) => {
        if (kind === 'system' && collapseSystemLogs) {
          return (
            <li key={id} data-status={status} data-kind="system">
              <div className="sw-rc-event sw-rc-event-system">
                <span className="sw-rc-event-system-actor">{actor}</span>
                <span className="sw-rc-event-system-detail">{detail}</span>
                <time dateTime={dateTime}>{time}</time>
              </div>
            </li>
          )
        }
        return (
          <li key={id} data-status={status} data-kind={kind}>
            <div className="sw-rc-event">
              <strong>{actor}</strong>
              {role != null && <span className="sw-rc-tag">{role}</span>}
              <span className="sw-rc-event-status">{timelineLabels[status]}</span>
              <time dateTime={dateTime}>{time}</time>
            </div>
            <div className="sw-rc-event-detail">{detail}</div>
          </li>
        )
      })}
    </ol>
  )

  if (!collapseSystemLogs) return list

  return (
    <div data-slot="timeline-list-wrap" className={cn('sw-rc-timeline-wrap', className)}>
      {systemCount > 0 && (
        <div className="sw-rc-timeline-controls">
          <button
            type="button"
            className="sw-rc-timeline-system-toggle"
            data-slot="timeline-system-toggle"
            aria-expanded={showSystemLogs}
            onClick={() => setShowSystemLogs(prev => !prev)}
          >
            {showSystemLogs
              ? <ChevronDown size={13} aria-hidden="true" />
              : <ChevronRight size={13} aria-hidden="true" />}
            <span>{showSystemLogs ? `隐藏系统变更 (${systemCount})` : `显示系统变更 (${systemCount})`}</span>
          </button>
        </div>
      )}
      {list}
    </div>
  )
}
