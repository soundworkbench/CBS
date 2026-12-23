import * as React from 'react'
import { ChevronLeft, ChevronRight, RotateCcw, Search, X } from 'lucide-react'
import type { CollectionFilterValues } from './collection-view'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  FeedLayout                                                                */
/* -------------------------------------------------------------------------- */

export interface FeedViewTab {
  id: string
  label: string
  count?: number
}

export interface FeedActiveFilter {
  key: string
  label: string
  onRemove(): void
}

export interface FeedLayoutProps {
  /** Optional single-row perspective tabs above the feed stream. */
  views?: readonly FeedViewTab[]
  activeView?: string
  onViewChange?(id: string): void
  viewsLabel?: string
  /** Compact strip of currently active filter chips, shown when non-empty. */
  activeFilters?: readonly FeedActiveFilter[]
  onClearAllFilters?(): void
  clearAllLabel?: string
  /** Optional sticky right-side filter rail (typically `FeedFilterRail`). */
  rail?: React.ReactNode
  /** Main reading stream content. */
  children: React.ReactNode
  className?: string
}

export function FeedLayout({
  views,
  activeView,
  onViewChange,
  viewsLabel = '视角',
  activeFilters,
  onClearAllFilters,
  clearAllLabel = '清空全部',
  rail,
  children,
  className,
}: FeedLayoutProps) {
  const hasViews = !!views && views.length > 0
  const hasActive = !!activeFilters && activeFilters.length > 0

  return <div className={cn('sw-feed-layout', className)} data-slot="feed-layout" data-has-rail={rail ? 'true' : undefined}>
    <div className="sw-feed-layout-grid">
      <div className="sw-feed-layout-main" data-slot="feed-layout-main">
        {hasViews && <div className="sw-feed-views" role="tablist" aria-label={viewsLabel}>
          {views.map(view => {
            const selected = view.id === activeView
            return <button
              key={view.id}
              type="button"
              role="tab"
              aria-selected={selected}
              className="sw-feed-view-tab"
              onClick={() => onViewChange?.(view.id)}
            >
              <span>{view.label}</span>
              {view.count !== undefined && <span className="sw-feed-view-count">{view.count.toLocaleString('zh-CN')}</span>}
            </button>
          })}
        </div>}
        {hasActive && <div className="sw-feed-active-bar" role="group" aria-label="已选筛选条件">
          {activeFilters.map(item => <span key={item.key} className="sw-feed-active-chip">
            <span className="sw-feed-active-chip-label">{item.label}</span>
            <button
              type="button"
              className="sw-feed-active-chip-remove"
              aria-label={`移除 ${item.label}`}
              onClick={item.onRemove}
            >
              <X size={12} aria-hidden />
            </button>
          </span>)}
          {onClearAllFilters && <button type="button" className="sw-feed-clear-all" onClick={onClearAllFilters}>
            {clearAllLabel}
          </button>}
        </div>}
        <div className="sw-feed-layout-content">{children}</div>
      </div>
      {rail && <div className="sw-feed-layout-rail" data-slot="feed-layout-rail">{rail}</div>}
    </div>
  </div>
}

/* -------------------------------------------------------------------------- */
/*  FeedFilterRail                                                            */
/* -------------------------------------------------------------------------- */

export interface FeedFilterOption {
  value: string
  label: string
  icon?: React.ReactNode
  count?: number
  /** Auto-disabled when `count === 0` or `disabled === true`, unless currently selected. */
  disabled?: boolean
}

export interface FeedFilterSection {
  /** Optional sub-group label, e.g. "产品与技术" / "市场与规范". */
  label?: string
  options: readonly FeedFilterOption[]
}

export interface FeedFilterGroup {
  key: string
  label: string
  /** `'many'` (default) allows multi-select; `'one'` allows single-select toggle. */
  selection?: 'one' | 'many'
  /** Flat list of options. */
  options?: readonly FeedFilterOption[]
  /** Sub-grouped options. Takes precedence over `options` when provided. */
  sections?: readonly FeedFilterSection[]
  /** Collapse options beyond this count (default 6). Pass `0` or `Infinity` to show all. */
  collapseAt?: number
}

export interface FeedFilterRailProps {
  /** Main card title (default: "筛选"). */
  title?: string
  /** Real-time result count shown in the header as `N 条`. */
  totalCount?: number
  countUnit?: string
  /** Controlled search string. Omit `onSearchChange` to hide the search box. */
  search?: string
  onSearchChange?(value: string): void
  searchPlaceholder?: string
  searchLabel?: string
  /** Enables `/` global shortcut to focus the search input (default: true). */
  enableSearchShortcut?: boolean
  /** Filter groups rendered inside the main filter card. */
  groups: readonly FeedFilterGroup[]
  value: CollectionFilterValues
  onChange(next: CollectionFilterValues): void
  /** Clears search and filter values. Defaults to calling `onChange({})` and `onSearchChange?.('')`. */
  onReset?(): void
  resetLabel?: string
  /** Override whether reset button is shown. Defaults to checking `search` and `value`. */
  hasActiveFilters?: boolean
  /** Optional contextual panel rendered above the search / filter card. */
  railTop?: React.ReactNode
  /** Optional contextual panel rendered below the filter card. */
  railBottom?: React.ReactNode
  label?: string
  className?: string
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (target.isContentEditable) return true
  return target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"], [role="dialog"], [role="alertdialog"]') !== null
}

function sliceSections(sections: readonly FeedFilterSection[], limit: number): {
  visible: readonly FeedFilterSection[]
  total: number
} {
  let total = 0
  for (const section of sections) total += section.options.length
  if (!Number.isFinite(limit) || limit <= 0 || total <= limit) {
    return { visible: sections, total }
  }
  const visible: FeedFilterSection[] = []
  let remaining = limit
  for (const section of sections) {
    if (remaining <= 0) break
    const taken = section.options.slice(0, remaining)
    if (taken.length > 0) {
      visible.push({ ...section, options: taken })
      remaining -= taken.length
    }
  }
  return { visible, total }
}

export function FeedFilterRail({
  title = '筛选',
  totalCount,
  countUnit = '条',
  search = '',
  onSearchChange,
  searchPlaceholder = '搜索关键词…',
  searchLabel = '搜索动态',
  enableSearchShortcut = true,
  groups,
  value,
  onChange,
  onReset,
  resetLabel = '重置',
  hasActiveFilters,
  railTop,
  railBottom,
  label = '筛选栏',
  className,
}: FeedFilterRailProps) {
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const [expandedGroups, setExpandedGroups] = React.useState<Record<string, boolean>>({})

  React.useEffect(() => {
    if (!enableSearchShortcut || !onSearchChange) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      if (isEditableElement(event.target)) return
      if (!searchInputRef.current) return
      event.preventDefault()
      searchInputRef.current.focus()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enableSearchShortcut, onSearchChange])

  const computedActive = search.trim().length > 0 || groups.some(group => (value[group.key]?.length ?? 0) > 0)
  const showReset = hasActiveFilters ?? computedActive

  function toggleOption(group: FeedFilterGroup, optionValue: string) {
    const current = value[group.key] ?? []
    const isSelected = current.includes(optionValue)
    let nextSelected: string[]
    if (group.selection === 'one') {
      nextSelected = isSelected ? [] : [optionValue]
    } else {
      nextSelected = isSelected ? current.filter(item => item !== optionValue) : [...current, optionValue]
    }
    const { [group.key]: _removed, ...rest } = value
    onChange(nextSelected.length > 0 ? { ...rest, [group.key]: nextSelected } : rest)
  }

  function handleReset() {
    if (onReset) {
      onReset()
    } else {
      onChange({})
      onSearchChange?.('')
    }
  }

  return <aside className={cn('sw-feed-rail', className)} data-slot="feed-filter-rail" aria-label={label}>
    {railTop && <div className="sw-feed-rail-slot" data-slot="feed-rail-top">{railTop}</div>}

    {onSearchChange && <div className="sw-feed-rail-search" data-slot="feed-rail-search">
      <Search className="sw-feed-rail-search-icon" size={14} aria-hidden />
      <input
        ref={searchInputRef}
        type="search"
        className="sw-feed-rail-search-input"
        aria-label={searchLabel}
        placeholder={searchPlaceholder}
        value={search}
        onChange={event => onSearchChange(event.target.value)}
      />
      {search ? <button
        type="button"
        className="sw-feed-rail-search-clear"
        aria-label="清空搜索"
        onClick={() => {
          onSearchChange('')
          searchInputRef.current?.focus()
        }}
      >
        <X size={13} aria-hidden />
      </button> : enableSearchShortcut ? <kbd className="sw-feed-rail-search-kbd" aria-hidden>/</kbd> : null}
    </div>}

    <section className="sw-feed-rail-card" data-slot="feed-rail-card" aria-label={title}>
      <div className="sw-feed-rail-header">
        <h2 className="sw-feed-rail-title">{title}</h2>
        <div className="sw-feed-rail-header-meta">
          {totalCount !== undefined && <span className="sw-feed-rail-total">
            {totalCount.toLocaleString('zh-CN')} {countUnit}
          </span>}
          {showReset && <button type="button" className="sw-feed-rail-reset" onClick={handleReset}>
            <RotateCcw size={12} aria-hidden />
            <span>{resetLabel}</span>
          </button>}
        </div>
      </div>

      <div className="sw-feed-rail-groups">
        {groups.map(group => {
          const sections: readonly FeedFilterSection[] = group.sections
            ?? (group.options ? [{ options: group.options }] : [])
          const collapseAt = group.collapseAt ?? 6
          const isExpanded = !!expandedGroups[group.key]
          const { visible, total } = sliceSections(sections, isExpanded ? Infinity : collapseAt)
          const canCollapse = Number.isFinite(collapseAt) && collapseAt > 0 && total > collapseAt
          const hiddenCount = Math.max(0, total - collapseAt)

          return <div key={group.key} className="sw-feed-rail-group" role="group" aria-label={group.label}>
            <div className="sw-feed-rail-group-label">{group.label}</div>
            <div className="sw-feed-rail-sections">
              {visible.map((section, sectionIndex) => <div key={section.label ?? sectionIndex} className="sw-feed-rail-section">
                {section.label && <div className="sw-feed-rail-sublabel">{section.label}</div>}
                <div className="sw-feed-rail-chips">
                  {section.options.map(option => {
                    const pressed = !!value[group.key]?.includes(option.value)
                    const zeroDisabled = option.count === 0
                    const isDisabled = (option.disabled || zeroDisabled) && !pressed
                    return <button
                      key={option.value}
                      type="button"
                      className="sw-feed-rail-chip"
                      aria-pressed={pressed}
                      disabled={isDisabled}
                      onClick={() => toggleOption(group, option.value)}
                    >
                      {option.icon && <span className="sw-feed-rail-chip-icon" aria-hidden>{option.icon}</span>}
                      <span className="sw-feed-rail-chip-label">{option.label}</span>
                      {option.count !== undefined && <span className="sw-feed-rail-chip-count">
                        {option.count.toLocaleString('zh-CN')}
                      </span>}
                    </button>
                  })}
                </div>
              </div>)}
            </div>
            {canCollapse && <button
              type="button"
              className="sw-feed-rail-more"
              aria-expanded={isExpanded}
              onClick={() => setExpandedGroups(prev => ({ ...prev, [group.key]: !prev[group.key] }))}
            >
              {isExpanded
                ? <><span>收起</span><ChevronLeft size={13} aria-hidden /></>
                : <><span>更多 {hiddenCount}</span><ChevronRight size={13} aria-hidden /></>}
            </button>}
          </div>
        })}
      </div>
    </section>

    {railBottom && <div className="sw-feed-rail-slot" data-slot="feed-rail-bottom">{railBottom}</div>}
  </aside>
}
