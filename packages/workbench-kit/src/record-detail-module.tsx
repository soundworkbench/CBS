import * as React from 'react'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import { useControlled } from './use-controlled'
import { cn } from './utils'

export interface RecordDetailModuleItem {
  /** Stable and unique within one column or drawer. */
  id: string
  title: string
  content: React.ReactNode
  actions?: React.ReactNode
  defaultCollapsed?: boolean
}

export interface RecordDetailModulesProps {
  items: readonly RecordDetailModuleItem[]
  onOrderChange?: (ids: string[]) => void
  onCollapseChange?: (id: string, collapsed: boolean) => void
  className?: string
}

export interface RecordDetailModuleProps {
  title: string
  children: React.ReactNode
  actions?: React.ReactNode
  collapsed?: boolean
  defaultCollapsed?: boolean
  onCollapseChange?: (collapsed: boolean) => void
  className?: string
}

interface SortControls {
  index: number
  count: number
  move: (offset: number) => void
  start: (event: React.DragEvent) => void
  end: () => void
}

function ModuleControls({ title, sort }: { title: string; sort: SortControls }) {
  const grip = React.useRef<HTMLButtonElement>(null)
  function move(offset: number) {
    sort.move(offset)
    // Moving a keyed DOM node can release its keyboard focus.
    queueMicrotask(() => grip.current?.focus())
  }
  return (
    <>
      <button
        ref={grip}
        type="button"
        className="sw-rc-module-grip"
        aria-label={`移动${title}，第 ${sort.index + 1} 项，共 ${sort.count} 项`}
        aria-keyshortcuts="ArrowUp ArrowDown"
        title="拖动或使用上下方向键排序"
        draggable
        onDragStart={sort.start}
        onDragEnd={sort.end}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          move(event.key === 'ArrowUp' ? -1 : 1)
        }}
      >
        <svg aria-hidden="true" width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
          {[3, 8, 13].map(y => (
            <React.Fragment key={y}>
              <circle cx="3.5" cy={y} r="1.35" />
              <circle cx="8.5" cy={y} r="1.35" />
            </React.Fragment>
          ))}
        </svg>
      </button>
      <span className="sw-rc-module-moves">
        <button type="button" aria-label={`上移${title}`} disabled={sort.index === 0} onClick={() => move(-1)}>
          <ArrowUp size={14} aria-hidden />
        </button>
        <button type="button" aria-label={`下移${title}`} disabled={sort.index === sort.count - 1} onClick={() => move(1)}>
          <ArrowDown size={14} aria-hidden />
        </button>
      </span>
    </>
  )
}

function ModuleCard({
  title, actions, children, collapsed, defaultCollapsed = false, onCollapseChange, className, sort,
}: RecordDetailModuleProps & { sort?: SortControls }) {
  const [closed, setClosed] = useControlled(collapsed, defaultCollapsed, onCollapseChange)
  const bodyId = React.useId()
  return (
    <details open={!closed} data-slot="record-detail-module" className={cn('sw-rc-module', className)}>
      <summary
        tabIndex={-1}
        className="sw-rc-module-head"
        onClick={event => {
          // The button owns disclosure. Keep clicks on header whitespace from toggling native details.
          if (!(event.target as Element).closest('button, a, input, select, textarea, label')) event.preventDefault()
        }}
      >
        <button
          type="button"
          className="sw-rc-module-toggle"
          aria-expanded={!closed}
          aria-controls={bodyId}
          onClick={event => {
            event.preventDefault()
            setClosed(!closed)
          }}
        >
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none"
            stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 5l4 4 4-4" />
          </svg>
          <span>{title}</span>
        </button>
        {sort && <ModuleControls title={title} sort={sort} />}
        {actions != null && <span className="sw-rc-module-actions">{actions}</span>}
      </summary>
      <div className="sw-rc-module-body" id={bodyId} hidden={closed}>{children}</div>
    </details>
  )
}

export function RecordDetailModule(props: RecordDetailModuleProps) {
  return <ModuleCard {...props} />
}

/** Each list owns its drag source and layout. Never accept IDs from a different list or application. */
export function RecordDetailModules({ items, onOrderChange, onCollapseChange, className }: RecordDetailModulesProps) {
  const [order, setOrder] = React.useState<string[]>([])
  const [overrides, setOverrides] = React.useState(new Map<string, boolean>())
  const dragging = React.useRef<string | null>(null)
  const byId = new Map(items.map(item => [item.id, item]))
  const ids = [...new Set([...order.filter(id => byId.has(id)), ...byId.keys()])]
  const reordered = ids.some((id, index) => items[index]?.id !== id)
  const changed = items.filter(item => overrides.has(item.id) && overrides.get(item.id) !== !!item.defaultCollapsed)

  function move(from: number, to: number) {
    const id = ids[from]
    if (id == null || from === to || to < 0 || to >= ids.length) return
    const next = ids.slice()
    next.splice(from, 1)
    next.splice(to, 0, id)
    setOrder(next)
    onOrderChange?.(next)
  }

  function reset() {
    setOrder([])
    setOverrides(new Map())
    if (reordered) onOrderChange?.(items.map(item => item.id))
    for (const item of changed) onCollapseChange?.(item.id, !!item.defaultCollapsed)
  }

  return (
    <div className={cn('sw-rc-modules', className)} data-slot="record-detail-modules">
      {ids.map((id, index) => {
        const item = byId.get(id)!
        return (
          <div
            key={id}
            data-module-id={id}
            onDragOver={event => {
              if (dragging.current == null) return
              event.preventDefault()
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
            }}
            onDrop={event => {
              if (dragging.current == null) return
              event.preventDefault()
              move(ids.indexOf(dragging.current), index)
              dragging.current = null
            }}
          >
            <ModuleCard
              title={item.title}
              actions={item.actions}
              collapsed={overrides.get(id) ?? item.defaultCollapsed ?? false}
              onCollapseChange={next => {
                setOverrides(previous => new Map(previous).set(id, next))
                onCollapseChange?.(id, next)
              }}
              sort={ids.length > 1 ? {
                index,
                count: ids.length,
                move: offset => move(index, index + offset),
                start: event => {
                  dragging.current = id
                  if (event.dataTransfer) {
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('application/x-record-module', 'move')
                  }
                },
                end: () => { dragging.current = null },
              } : undefined}
            >
              {item.content}
            </ModuleCard>
          </div>
        )
      })}
      {(reordered || changed.length > 0) && (
        <button type="button" className="sw-rc-module-reset" onClick={reset}>
          <RotateCcw size={14} aria-hidden />恢复默认布局
        </button>
      )}
    </div>
  )
}
