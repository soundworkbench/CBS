import * as React from 'react'
import { useControlled } from './use-controlled'
import { cn } from './utils'

export type RecordDetailColumn = 'left' | 'center' | 'right'

export interface RecordDetailModule {
  /** Stable and unique within this column. */
  id: string
  title: string
  content: React.ReactNode
  actions?: React.ReactNode
  defaultCollapsed?: boolean
  collapsed?: boolean
  onCollapsedChange?: (collapsed: boolean) => void
  className?: string
}

export interface CollapsibleModuleCardProps extends RecordDetailModule {
  dragHandle?: React.ReactNode
}

export function CollapsibleModuleCard({
  id, title, content, actions, defaultCollapsed = false, collapsed, onCollapsedChange, className, dragHandle,
}: CollapsibleModuleCardProps) {
  const [closed, setClosed] = useControlled(collapsed, defaultCollapsed, onCollapsedChange)
  const bodyId = React.useId()
  return (
    <section className={cn('sw-rc-module', className)} data-slot="record-detail-module" data-module-id={id}>
      <header className="sw-rc-module-head">
        {dragHandle}
        <h3>
          <button
            type="button"
            className="sw-rc-module-toggle"
            aria-expanded={!closed}
            aria-controls={bodyId}
            onClick={() => setClosed(!closed)}
          >
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none"
              stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 5l4 4 4-4" />
            </svg>
            {title}
          </button>
        </h3>
        {actions}
      </header>
      <div className="sw-rc-module-body" id={bodyId} hidden={closed}>{content}</div>
    </section>
  )
}

interface ModuleStackProps {
  column: RecordDetailColumn
  modules: readonly RecordDetailModule[]
  order?: readonly string[]
  onOrderChange?: (column: RecordDetailColumn, ids: string[]) => void
}

// Ignore removed or duplicate preferences and append newly available modules in source order.
function orderedModules(modules: readonly RecordDetailModule[], order: readonly string[]) {
  const remaining = new Map(modules.map(module => [module.id, module]))
  const result: RecordDetailModule[] = []
  for (const id of order) {
    const module = remaining.get(id)
    if (module) {
      result.push(module)
      remaining.delete(id)
    }
  }
  return [...result, ...remaining.values()]
}

export function RecordModuleStack({ column, modules, order, onOrderChange }: ModuleStackProps) {
  const [localOrder, setLocalOrder] = React.useState<string[]>([])
  const items = orderedModules(modules, order ?? localOrder)
  const ids = items.map(item => item.id)
  const [dragId, setDragId] = React.useState<string | null>(null)
  const source = dragId === null ? -1 : ids.indexOf(dragId)
  const restoreFocus = React.useRef<HTMLButtonElement | null>(null)
  const instructions = React.useId()

  // Moving a keyed DOM node can clear keyboard focus even when React reuses it.
  React.useLayoutEffect(() => {
    restoreFocus.current?.focus()
    restoreFocus.current = null
  })

  function move(from: number, to: number) {
    if (from < 0 || from === to || to < 0 || to >= ids.length) return
    const next = ids.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    setLocalOrder(next)
    onOrderChange?.(column, next)
  }

  return (
    <div className="sw-rc-module-stack" data-column={column}>
      <span className="sw-rc-sr-only" id={instructions}>拖拽或按上下方向键调整模块顺序</span>
      {items.map((item, index) => (
        <div
          key={item.id}
          className="sw-rc-module-target"
          data-dragging={index === source || undefined}
          data-insert={source < 0 || source === index ? undefined : source < index ? 'after' : 'before'}
          onDragOver={event => {
            if (source < 0) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
          }}
          onDrop={event => {
            if (source < 0) return
            event.preventDefault()
            setDragId(null)
            move(source, index)
          }}
        >
          <CollapsibleModuleCard
            {...item}
            dragHandle={items.length > 1 && (
              <button
                type="button"
                className="sw-rc-module-grip"
                aria-label={`移动${item.title}`}
                aria-describedby={instructions}
                aria-keyshortcuts="ArrowUp ArrowDown"
                title="拖拽或按 ↑ ↓ 调整顺序"
                draggable
                onDragStart={event => {
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('application/x-record-module', String(index))
                  setDragId(item.id)
                }}
                onDragEnd={() => setDragId(null)}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  const target = index + (event.key === 'ArrowUp' ? -1 : 1)
                  if (target < 0 || target >= items.length) return
                  restoreFocus.current = event.currentTarget
                  move(index, target)
                }}
              >
                <svg aria-hidden="true" width="12" height="16" viewBox="0 0 12 16" fill="currentColor">
                  <circle cx="3.5" cy="3" r="1.25" /><circle cx="8.5" cy="3" r="1.25" />
                  <circle cx="3.5" cy="8" r="1.25" /><circle cx="8.5" cy="8" r="1.25" />
                  <circle cx="3.5" cy="13" r="1.25" /><circle cx="8.5" cy="13" r="1.25" />
                </svg>
              </button>
            )}
          />
        </div>
      ))}
    </div>
  )
}
