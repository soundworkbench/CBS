import * as React from 'react'
import { IconChevronDown, IconFilter, IconRotateCcw, IconSearch, IconX } from './collection-icons'
import { Button, Checkbox, Input } from './controls'
import type { CollectionFilterDef, CollectionFilterOption, CollectionFilterValues } from './collection-view'
import { cn } from './utils'

export interface CollectionFilterRailControl {
  def: CollectionFilterDef
  value: readonly string[]
  options: readonly CollectionFilterOption[]
  countOptions?(): readonly CollectionFilterOption[]
  onChange(value: readonly string[]): void
}

export interface CollectionFilterRailProps {
  open: boolean
  onOpenChange(open: boolean): void
  title?: React.ReactNode
  controls?: readonly CollectionFilterRailControl[]
  filters?: readonly CollectionFilterDef[]
  filterValues?: CollectionFilterValues
  onFilterValuesChange?(values: CollectionFilterValues): void
  onReset?(): void
  resetLabel?: string
  closeLabel?: string
  doneLabel?: string
  'aria-label'?: string
  className?: string
}

export type AllFiltersPanelProps = CollectionFilterRailProps

const isRangeFilter = (def: CollectionFilterDef) => def.type === 'number' || def.type === 'date'

function isRangeReversed(def: CollectionFilterDef, [from = '', to = '']: readonly string[]) {
  return Boolean(from && to && (def.type === 'date' ? from > to : Number(from) > Number(to)))
}

function RailRangeGroup({ control }: { control: CollectionFilterRailControl }) {
  const { def, value, onChange } = control
  const alertId = React.useId()
  const applied = JSON.stringify(value)
  const [draft, setDraft] = React.useState({ applied, bounds: value })
  const bounds = draft.applied === applied ? draft.bounds : value
  const [from = '', to = ''] = bounds
  const inputType = def.type === 'date' ? 'date' : 'number'
  const invalid = isRangeReversed(def, bounds)
  const labels = inputType === 'date' ? ['开始日期', '结束日期'] : ['最小值', '最大值']

  function handleChange(index: number, input: HTMLInputElement) {
    const next = index ? [from, input.value] : [input.value, to]
    if (input.validity.badInput || isRangeReversed(def, next)) {
      setDraft({ applied, bounds: next })
      return
    }
    const range = next.some(Boolean) ? next : []
    setDraft({ applied: JSON.stringify(range), bounds: next })
    onChange(range)
  }

  return (
    <div className="sw-cv-rail-range">
      {[from, to].map((bound, index) => (
        <label key={index} className="sw-cv-rail-range-field">
          <span>{labels[index]}</span>
          <Input
            type={inputType}
            step={inputType === 'number' ? 'any' : undefined}
            name={`rail-${def.key}-${index ? 'to' : 'from'}`}
            autoComplete="off"
            value={bound}
            aria-label={`${def.label}${labels[index]}`}
            aria-invalid={invalid}
            aria-describedby={invalid ? alertId : undefined}
            onChange={event => handleChange(index, event.currentTarget)}
          />
        </label>
      ))}
      {invalid && (
        <span id={alertId} role="alert" className="sw-cv-rail-alert">
          {labels[0]}不能大于{labels[1]}
        </span>
      )}
    </div>
  )
}

function RailSelectGroup({ control }: { control: CollectionFilterRailControl }) {
  const { def, value, onChange } = control
  const [query, setQuery] = React.useState('')
  const resolvedOptions = control.countOptions ? control.countOptions() : control.options
  const showSearch = Boolean(def.searchable || resolvedOptions.length > 6)
  const trimmed = query.trim().toLowerCase()
  const filteredOptions = trimmed
    ? resolvedOptions.filter(option =>
        option.label.toLowerCase().includes(trimmed) || option.value.toLowerCase().includes(trimmed),
      )
    : resolvedOptions

  function toggleOption(optionValue: string, checked: boolean) {
    if (checked) {
      if (!value.includes(optionValue)) onChange([...value, optionValue])
    } else {
      onChange(value.filter(entry => entry !== optionValue))
    }
  }

  return (
    <div className="sw-cv-rail-options">
      {showSearch && (
        <div className="sw-cv-rail-search">
          <IconSearch size={14} aria-hidden />
          <Input
            type="search"
            value={query}
            autoComplete="off"
            aria-label={`搜索${def.label}`}
            placeholder={`搜索${def.label}…`}
            onChange={event => setQuery(event.currentTarget.value)}
          />
        </div>
      )}
      <div className="sw-cv-rail-option-list" role="group" aria-label={def.label}>
        {filteredOptions.length === 0 ? (
          <div className="sw-cv-rail-empty">无匹配选项</div>
        ) : (
          filteredOptions.map(option => {
            const checked = value.includes(option.value)
            return (
              <label key={option.value} className="sw-cv-rail-option" data-checked={checked ? 'true' : undefined}>
                <Checkbox
                  checked={checked}
                  onCheckedChange={next => toggleOption(option.value, next === true)}
                />
                <span className="sw-cv-rail-option-label">{option.label}</span>
                {option.count != null && (
                  <span className="sw-cv-rail-option-count">{option.count}</span>
                )}
              </label>
            )
          })
        )}
      </div>
    </div>
  )
}

function FilterRailSection({ control }: { control: CollectionFilterRailControl }) {
  const [expanded, setExpanded] = React.useState(true)
  const activeCount = isRangeFilter(control.def)
    ? (control.value.some(Boolean) ? 1 : 0)
    : control.value.length

  return (
    <section
      className="sw-cv-rail-group"
      data-slot="collection-filter-rail-group"
      data-filter-key={control.def.key}
      data-expanded={expanded ? 'true' : 'false'}
    >
      <div className="sw-cv-rail-group-head">
        <button
          type="button"
          className="sw-cv-rail-group-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(prev => !prev)}
        >
          <IconChevronDown size={14} className="sw-cv-rail-chevron" aria-hidden />
          <span className="sw-cv-rail-group-title">{control.def.label}</span>
          {activeCount > 0 && (
            <span className="sw-cv-rail-group-badge" data-slot="collection-filter-rail-group-count">
              {activeCount}
            </span>
          )}
        </button>
        {activeCount > 0 && (
          <button
            type="button"
            className="sw-cv-rail-group-clear"
            aria-label={`清除${control.def.label}筛选`}
            onClick={() => control.onChange([])}
          >
            清除
          </button>
        )}
      </div>
      {expanded && (
        <div className="sw-cv-rail-group-body">
          {isRangeFilter(control.def) ? (
            <RailRangeGroup control={control} />
          ) : (
            <RailSelectGroup control={control} />
          )}
        </div>
      )}
    </section>
  )
}

/**
 * 320px right-docked non-modal advanced filter rail (no backdrop overlay).
 * Allows users to refine all collection filters while keeping the main view interactive.
 */
export function CollectionFilterRail({
  open,
  onOpenChange,
  title = '全部筛选',
  controls: propControls,
  filters,
  filterValues = {},
  onFilterValuesChange,
  onReset,
  resetLabel = '清空全部',
  closeLabel = '关闭筛选面板',
  doneLabel = '完成',
  'aria-label': ariaLabel,
  className,
}: CollectionFilterRailProps) {
  const controls = React.useMemo<readonly CollectionFilterRailControl[]>(() => {
    if (propControls) return propControls
    return (filters ?? []).map(def => ({
      def,
      value: filterValues[def.key] ?? [],
      options: def.options ?? (def.type === 'boolean'
        ? [{ value: 'true', label: '是' }, { value: 'false', label: '否' }]
        : []),
      onChange: (nextValue: readonly string[]) => {
        if (!onFilterValuesChange) return
        const { [def.key]: _, ...rest } = filterValues
        onFilterValuesChange(nextValue.length > 0 ? { ...rest, [def.key]: nextValue } : rest)
      },
    }))
  }, [propControls, filters, filterValues, onFilterValuesChange])

  const activeGroupsCount = controls.filter(control =>
    isRangeFilter(control.def) ? control.value.some(Boolean) : control.value.length > 0,
  ).length

  const handleReset = () => {
    if (onReset) {
      onReset()
      return
    }
    if (onFilterValuesChange) {
      onFilterValuesChange({})
      return
    }
    for (const control of controls) {
      if (control.value.length > 0) control.onChange([])
    }
  }

  if (!open) return null

  return (
    <aside
      role="complementary"
      aria-label={ariaLabel ?? (typeof title === 'string' ? title : '全部筛选')}
      data-slot="collection-filter-rail"
      data-open="true"
      data-modal="false"
      className={cn('sw-cv-filter-rail', className)}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
          event.stopPropagation()
          onOpenChange(false)
        }
      }}
    >
      <header className="sw-cv-rail-head" data-slot="collection-filter-rail-head">
        <div className="sw-cv-rail-title-group">
          <IconFilter size={15} aria-hidden />
          <h2 className="sw-cv-rail-title">{title}</h2>
          {activeGroupsCount > 0 && (
            <span className="sw-cv-rail-active-count" data-slot="collection-filter-rail-count">
              {activeGroupsCount}
            </span>
          )}
        </div>
        <button
          type="button"
          className="sw-cv-rail-close"
          aria-label={closeLabel}
          onClick={() => onOpenChange(false)}
        >
          <IconX size={15} aria-hidden />
        </button>
      </header>

      <div className="sw-cv-rail-body" data-slot="collection-filter-rail-body">
        {controls.length === 0 ? (
          <div className="sw-cv-rail-empty">暂无可用筛选条件</div>
        ) : (
          controls.map(control => (
            <FilterRailSection key={control.def.key} control={control} />
          ))
        )}
      </div>

      <footer className="sw-cv-rail-foot" data-slot="collection-filter-rail-foot">
        <Button
          size="sm"
          variant="ghost"
          disabled={activeGroupsCount === 0}
          onClick={handleReset}
        >
          <IconRotateCcw size={13} aria-hidden />
          {resetLabel}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => onOpenChange(false)}
        >
          {doneLabel}
        </Button>
      </footer>
    </aside>
  )
}

export const AllFiltersPanel = CollectionFilterRail
