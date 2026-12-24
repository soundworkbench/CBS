import * as React from 'react'
import { Plus } from 'lucide-react'
import { renderRecordStatus, type RecordStatusSpec, type RecordStatusValue } from './collection-primitives'
import { cn } from './utils'

function isRecordStatusSpec(value: RecordStatusValue): value is RecordStatusSpec {
  return (
    typeof value === 'object'
    && value !== null
    && !React.isValidElement(value)
    && 'label' in value
  )
}

function renderRelatedStatus(status: RecordStatusValue): React.ReactNode {
  if (status == null) return null
  if (isRecordStatusSpec(status)) {
    return (
      <span
        className="sw-rc-status-dot"
        data-slot="related-record-status"
        data-tone={status.tone ?? 'neutral'}
      >
        {status.label}
      </span>
    )
  }
  return renderRecordStatus(status)
}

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
                    <span className="sw-rc-related-row-title" data-slot="related-record-title">
                      {item.title}
                    </span>
                    {item.code != null && (
                      <span className="sw-rc-code" data-slot="related-record-code">
                        {item.code}
                      </span>
                    )}
                  </div>
                  {item.meta != null && (
                    <span className="sw-rc-related-row-meta" data-slot="related-record-meta">
                      {item.meta}
                    </span>
                  )}
                </div>
                {item.status != null && (
                  <div className="sw-rc-related-row-end">
                    {renderRelatedStatus(item.status)}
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
