import * as React from 'react'
import { ArrowRight } from 'lucide-react'

export interface FieldDiffEntry {
  id?: string
  field: string
  before?: string | null
  after?: string | null
  kind?: 'changed' | 'added' | 'removed'
}

export interface FieldDiffListProps {
  title?: string
  actor?: string
  timestamp?: string
  emptyText?: string
  entries: readonly FieldDiffEntry[]
}

const changeLabels = { changed: '修改', added: '新增', removed: '移除' }

export function FieldDiffList({ title, actor, timestamp, emptyText = '暂无字段变更', entries }: FieldDiffListProps) {
  return (
    <section className="sw-rc-diffs" data-slot="field-diff-list" aria-label={title}>
      {(title || actor || timestamp) && (
        <div className="sw-rc-diff-heading">
          {title && <h3 className="sw-rc-detail-title">{title}</h3>}
          {actor && <span>{actor}</span>}
          {timestamp && <span data-slot="field-diff-timestamp">{timestamp}</span>}
        </div>
      )}
      {entries.length === 0 ? <p role="status">{emptyText}</p> : (
        <ul>
          {entries.map(({ id, field, before, after, kind }, index) => {
            const hasBefore = Boolean(before?.trim())
            const hasAfter = Boolean(after?.trim())
            const change = kind ?? (hasBefore === hasAfter ? 'changed' : hasBefore ? 'removed' : 'added')
            return (
              <li key={id ?? `${field}-${index}`} data-slot="field-diff-entry" data-kind={change}>
                <span className="sw-rc-diff-field">{field}</span>
                {hasBefore ? <del>{before}</del> : <span>—</span>}
                <ArrowRight size={12} className="sw-rc-diff-arrow" role="img" aria-label={changeLabels[change]} />
                {hasAfter ? <ins>{after}</ins> : <span>—</span>}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
