import * as React from 'react'
import { X } from 'lucide-react'
import { Button, Input } from './controls'
import { Tabs, TabsList, TabsTrigger } from './interaction'
import { WorkbenchFacetedFilter, type WorkbenchFacetedFilterProps } from './table-controls'
import { cn } from './utils'

export interface WorkbenchPageProps extends React.ComponentPropsWithoutRef<'div'> {
  as?: 'div' | 'section' | 'main'
}

export const WorkbenchPage = React.forwardRef<HTMLDivElement, WorkbenchPageProps>(
  ({ as = 'div', className, children, ...rest }, ref) => {
    const Component = as
    return (
      <Component
        ref={ref as React.Ref<never>}
        data-slot="workbench-page"
        className={cn('sw-page', className)}
        {...rest}
      >
        {children}
      </Component>
    )
  },
)
WorkbenchPage.displayName = 'WorkbenchPage'

export interface WorkbenchPageHeaderProps {
  title: string
  description?: React.ReactNode
  actions?: React.ReactNode
  /** Concise single top-right primary CTA slot (alias when only one CTA is needed). */
  primaryAction?: React.ReactNode
  badge?: React.ReactNode
  eyebrow?: React.ReactNode
  className?: string
}

export function WorkbenchPageHeader({
  title,
  description,
  actions,
  primaryAction,
  badge,
  eyebrow,
  className,
}: WorkbenchPageHeaderProps) {
  const headerClass = className ? `sw-page-header ${className}` : 'sw-page-header'
  const hasExtras = eyebrow != null || badge != null
  const actionSlot = actions ?? primaryAction
  return (
    <header className={headerClass} data-slot="page-header">
      {hasExtras ? (
        <div className="sw-page-header-main">
          {eyebrow && <div className="sw-page-eyebrow">{eyebrow}</div>}
          <div className="sw-page-title-row">
            <h1>{title}</h1>
            {badge}
          </div>
          {description && <p>{description}</p>}
        </div>
      ) : (
        <div>
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
      )}
      {actionSlot && <div className="sw-page-actions">{actionSlot}</div>}
    </header>
  )
}

export const PageHeader = WorkbenchPageHeader
export type PageHeaderProps = WorkbenchPageHeaderProps

export interface WorkbenchPageTabItem<Key extends string = string> {
  key: Key
  /** Pure text-only tab label (no icons). */
  label: string
  count?: number
  disabled?: boolean
}

export interface WorkbenchPageTabsProps<Key extends string = string> {
  label: string
  items: readonly WorkbenchPageTabItem<Key>[]
  value: Key
  onChange(key: Key): void
  disabled?: boolean
  className?: string
  /** Optional content rendered below the segmented tab bar with enforced >= 12px spacing. */
  children?: React.ReactNode
}

export function WorkbenchPageTabs<Key extends string = string>({
  label,
  items,
  value,
  onChange,
  disabled,
  className,
  children,
}: WorkbenchPageTabsProps<Key>) {
  const hasContent = children != null
  return (
    <div
      data-slot="page-tabs"
      data-has-content={hasContent ? 'true' : undefined}
      className={cn('sw-page-tabs', className)}
    >
      <Tabs value={value} onValueChange={next => onChange(next as Key)}>
        <TabsList aria-label={label}>
          {items.map(item => (
            <TabsTrigger
              key={item.key}
              value={item.key}
              disabled={disabled || item.disabled}
              aria-controls={undefined}
              onMouseDown={event => {
                if (event.button === 0 && !event.ctrlKey) {
                  event.preventDefault()
                  event.currentTarget.focus()
                }
              }}
              onClick={event => {
                if (!event.detail && item.key !== value) onChange(item.key)
              }}
            >
              <span>{item.label}</span>
              {item.count != null && <span className="sw-page-tab-count">{item.count}</span>}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {hasContent && (
        <div className="sw-page-tabs-content" data-slot="page-tabs-content">
          {children}
        </div>
      )}
    </div>
  )
}

export const PageTabs = WorkbenchPageTabs
export type PageTabsProps<Key extends string = string> = WorkbenchPageTabsProps<Key>

export interface WorkbenchDataCardProps extends Omit<React.ComponentPropsWithoutRef<'section'>, 'title'> {
  title?: React.ReactNode
  actions?: React.ReactNode
  /** Top toolbar slot (padded with var(--sw-card-toolbar-pad), >= 12px top/left). */
  toolbar?: React.ReactNode
  /** Optional left-aligned footer summary text/metrics. */
  footerSummary?: React.ReactNode
  /** Optional additional left-aligned footer content. */
  footer?: React.ReactNode
  /** Bottom-right pagination slot (e.g. WorkbenchPagination). */
  pagination?: React.ReactNode
}

export const WorkbenchDataCard = React.forwardRef<HTMLElement, WorkbenchDataCardProps>(
  ({ title, actions, toolbar, footerSummary, footer, pagination, className, children, ...rest }, ref) => {
    const hasHeader = title != null || actions != null
    const hasFooter = footerSummary != null || footer != null || pagination != null
    return (
      <section
        ref={ref}
        data-slot="data-card"
        className={cn('sw-data-card', className)}
        {...rest}
      >
        {hasHeader && (
          <div className="sw-data-card-header" data-slot="data-card-header">
            {title != null && <div className="sw-data-card-title">{title}</div>}
            {actions != null && <div className="sw-data-card-actions">{actions}</div>}
          </div>
        )}
        {toolbar != null && (
          <div className="sw-data-card-toolbar" data-slot="data-card-toolbar">
            {toolbar}
          </div>
        )}
        <div className="sw-data-card-body" data-slot="data-card-body">
          {children}
        </div>
        {hasFooter && (
          <footer className="sw-data-card-footer" data-slot="data-card-footer">
            <div className="sw-data-card-footer-start">
              {footerSummary}
              {footer}
            </div>
            {pagination != null && (
              <div className="sw-data-card-pagination" data-slot="data-card-pagination">
                {pagination}
              </div>
            )}
          </footer>
        )}
      </section>
    )
  },
)
WorkbenchDataCard.displayName = 'WorkbenchDataCard'

export const DataCard = WorkbenchDataCard
export type DataCardProps = WorkbenchDataCardProps

export interface WorkbenchFacetFilterItem extends WorkbenchFacetedFilterProps {
  key: string
}

export interface WorkbenchFacetFilterBarProps {
  search?: React.ComponentProps<typeof Input> & { 'aria-label': string }
  facets?: readonly WorkbenchFacetFilterItem[]
  children?: React.ReactNode
  actions?: React.ReactNode
  onReset?: () => void
  hasActiveFilters?: boolean
  resetLabel?: string
  className?: string
  'aria-label'?: string
}

export function WorkbenchFacetFilterBar({
  search,
  facets = [],
  children,
  actions,
  onReset,
  hasActiveFilters,
  resetLabel = '重置',
  className,
  'aria-label': ariaLabel = '筛选工具栏',
}: WorkbenchFacetFilterBarProps) {
  const searchValue = typeof search?.value === 'string' ? search.value : ''
  const active = hasActiveFilters ?? (facets.some(facet => facet.value.length > 0) || searchValue.length > 0)
  return (
    <div
      role="toolbar"
      aria-label={ariaLabel}
      data-slot="facet-filter-bar"
      className={cn('sw-facet-filter-bar', className)}
    >
      {search && <Input type="search" {...search} />}
      {facets.map(({ key, ...facetProps }) => (
        <WorkbenchFacetedFilter key={key} {...facetProps} />
      ))}
      {children}
      {active && onReset && (
        <Button size="sm" variant="ghost" className="sw-toolbar-reset" onClick={onReset}>
          <X size={13} aria-hidden />
          {resetLabel}
        </Button>
      )}
      {actions && <div className="sw-facet-filter-actions">{actions}</div>}
    </div>
  )
}

export const FacetFilterBar = WorkbenchFacetFilterBar
export type FacetFilterBarProps = WorkbenchFacetFilterBarProps
