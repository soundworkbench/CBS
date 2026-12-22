import * as React from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { renderRecordStatus, type RecordStatusValue } from './collection-primitives'
import { cn } from './utils'

export {
  RecordCard, RecordCollectionView, StageKanbanBoard, hasCollectionError,
  type RecordCardProps, type RecordCollectionViewProps, type StageKanbanBoardProps,
  type RecordStatusSpec, type RecordStatusValue, type RecordField, type RecordMetaStrip,
  type RecordNextActivity, type RecordDrawerConfig, type StageKanbanColumn,
} from './collection-primitives'
export * from './record-controls'
export * from './heatmap-matrix'
export * from './hierarchy-tree-table'
export * from './gantt-timeline'
export * from './property-grid'
export * from './field-diff'
export * from './signoff-checklist'
export * from './inline-editable-table'
export * from './record-detail-layout'
export * from './saved-views-bar'
export * from './collection-view'
export * from './activity-composer'
export * from './inline-quick-edit'

/* -------------------------------------------------------------------------- */
/*  C2. RelatedRecordsSection                                                 */
/* -------------------------------------------------------------------------- */

export interface RelatedRecordItem {
  id: string
  code?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  status?: RecordStatusValue
  onClick?: () => void
}

export interface RelatedRecordsSectionProps {
  title: React.ReactNode
  count?: number
  actionLabel?: string
  onAction?: () => void
  emptyText?: React.ReactNode
  items: ReadonlyArray<RelatedRecordItem>
  className?: string
}

export function RelatedRecordsSection({
  title,
  count,
  actionLabel,
  onAction,
  emptyText = '暂无关联记录',
  items,
  className,
}: RelatedRecordsSectionProps) {
  const displayCount = count ?? items.length

  return (
    <section
      data-slot="related-records-section"
      className={cn('sw-rc-related', className)}
    >
      <header className="sw-rc-related-head" data-slot="related-records-head">
        <div className="sw-rc-related-title-group">
          <h4 className="sw-rc-related-title" data-slot="related-records-title">
            {title}
          </h4>
          <span className="sw-rc-related-count" data-slot="related-records-count">
            {displayCount}
          </span>
        </div>
        {actionLabel && onAction && (
          <button
            type="button"
            className="sw-rc-related-action"
            data-slot="related-records-action"
            onClick={onAction}
          >
            <Plus size={12} aria-hidden />
            <span>{actionLabel}</span>
          </button>
        )}
      </header>

      {items.length === 0 ? (
        <div className="sw-rc-related-empty" data-slot="related-records-empty">
          {emptyText}
        </div>
      ) : (
        <div className="sw-rc-related-list" data-slot="related-records-list">
          {items.map(item => {
            const inner = (
              <>
                <div className="sw-rc-related-row-main">
                  <div className="sw-rc-related-row-top">
                    {item.code != null && (
                      <span className="sw-rc-code" data-slot="related-record-code">
                        {item.code}
                      </span>
                    )}
                    <span className="sw-rc-related-row-title" data-slot="related-record-title">
                      {item.title}
                    </span>
                  </div>
                  {item.meta != null && (
                    <span className="sw-rc-related-row-meta" data-slot="related-record-meta">
                      {item.meta}
                    </span>
                  )}
                </div>
                {(item.status != null || item.onClick) && (
                  <div className="sw-rc-related-row-end">
                    {item.status != null && renderRecordStatus(item.status)}
                    {item.onClick && <ChevronRight size={14} aria-hidden />}
                  </div>
                )}
              </>
            )

            return item.onClick ? (
              <button
                key={item.id}
                type="button"
                data-slot="related-record-item"
                data-item-id={item.id}
                className="sw-rc-related-row"
                onClick={item.onClick}
              >
                {inner}
              </button>
            ) : (
              <div
                key={item.id}
                data-slot="related-record-item"
                data-item-id={item.id}
                className="sw-rc-related-row"
              >
                {inner}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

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

export * from './record-forms'
export * from './attachments'
