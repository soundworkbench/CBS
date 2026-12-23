import * as React from 'react'
import type { CollectionFilterValues } from './collection-view'
import { Button } from './controls'
import { cn } from './utils'

export interface QuickChoice {
  value: string
  label: string
  icon?: React.ReactNode
  count?: number
  /** Still allows an active choice to be taken back. */
  disabled?: boolean
}

export interface QuickFilterGroup {
  /** The key of the filter it belongs to. */
  key: string
  label: string
  /** `one` replaces the choice. `many` adds to it. */
  selection: 'one' | 'many'
  options: readonly QuickChoice[]
}

export interface QuickFilterStripProps {
  label?: string
  /**
   * The four to six conditions used most. The rest stay in the filters of the toolbar, and scopes such as
   * “全部” in its views.
   */
  groups: readonly QuickFilterGroup[]
  /** All filter values of the collection. Choices made elsewhere stay as they are. */
  value: CollectionFilterValues
  onChange(next: CollectionFilterValues): void
  /** Offers to clear the conditions. Omit it where the toolbar above already does. */
  onReset?(): void
  resetLabel?: string
  overflow?: React.ReactNode
  className?: string
}

/**
 * The filters of the toolbar add to what is chosen. In a group that takes one, the choice just made replaces the
 * former. Pass every change through it, from the toolbar and from the strip, so that both follow one rule.
 */
export function settleQuickFilters(
  groups: readonly QuickFilterGroup[], previous: CollectionFilterValues, next: CollectionFilterValues,
): CollectionFilterValues {
  const settled = { ...next }
  for (const { key, selection } of groups) {
    const chosen = next[key] ?? []
    if (selection === 'many' || chosen.length < 2) continue
    const added = chosen.filter(option => !previous[key]?.includes(option))
    settled[key] = [(added.length ? added : chosen).at(-1)!]
  }
  return settled
}

/** Puts frequent conditions one press away, and one more press takes them back. */
export function QuickFilterStrip({
  label = '快捷筛选', groups, value, onChange, onReset, resetLabel = '清除', overflow, className,
}: QuickFilterStripProps) {
  const root = React.useRef<HTMLDivElement>(null)
  const active = groups.some(({ key }) => value[key]?.length)

  function toggle(key: string, option: string) {
    const { [key]: chosen = [], ...others } = value
    const next = chosen.includes(option) ? chosen.filter(entry => entry !== option) : [...chosen, option]
    onChange(next.length ? settleQuickFilters(groups, value, { ...others, [key]: next }) : others)
  }

  return <div ref={root} className={cn('sw-quick', className)} data-slot="quick-filter-strip" role="group" aria-label={label}>
    {groups.map(group => <div key={group.key} className="sw-quick-group" role="group" aria-label={group.label}>
      {group.options.map(option => {
        const pressed = !!value[group.key]?.includes(option.value)
        return <button key={option.value} type="button" className="sw-quick-choice" aria-pressed={pressed}
          disabled={option.disabled && !pressed} onClick={() => toggle(group.key, option.value)}>
          {option.icon && <span className="sw-quick-icon" aria-hidden>{option.icon}</span>}
          {option.label}
          {option.count !== undefined && <span className="sw-quick-count">{option.count.toLocaleString('zh-CN')}</span>}
        </button>
      })}
    </div>)}
    {onReset && active && <Button size="sm" variant="ghost" onClick={() => {
      onReset()
      // The button goes away with the conditions.
      root.current?.querySelector<HTMLElement>('button:enabled')?.focus()
    }}>{resetLabel}</Button>}
    {overflow}
  </div>
}
