import * as React from 'react'
import { cn } from './utils'

const timelineLabels = {
  approved: '已通过', pending: '待审批', rejected: '已驳回', comment: '跟进', info: '动态',
}

export interface TimelineItem {
  id: string
  status: keyof typeof timelineLabels
  actor: React.ReactNode
  role?: React.ReactNode
  time: string
  dateTime?: string
  detail: React.ReactNode
}

export interface TimelineListProps {
  items: readonly TimelineItem[]
  label?: string
  className?: string
}

export function TimelineList({ items, label = '活动记录', className }: TimelineListProps) {
  return <ol aria-label={label} data-slot="timeline-list" className={cn('sw-rc-timeline', className)}>
    {items.map(({ id, status, actor, role, time, dateTime, detail }) =>
      <li key={id} data-status={status}>
        <div className="sw-rc-event">
          <strong>{actor}</strong>
          {role != null && <span className="sw-rc-tag">{role}</span>}
          <span className="sw-rc-event-status">{timelineLabels[status]}</span>
          <time dateTime={dateTime}>{time}</time>
        </div>
        <div className="sw-rc-event-detail">{detail}</div>
      </li>)}
  </ol>
}
