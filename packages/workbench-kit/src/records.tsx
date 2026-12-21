import * as React from 'react'
import {
  ArrowRight,
  Building2,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronRight,
  Clock,
  Contact,
  MoreHorizontal,
  Plus,
  Search,
  Star,
  Tag,
  User,
  X,
} from 'lucide-react'
import { Button, Input } from './controls'
import { EmptyState } from './feedback'
import { BatchActionBar, type BatchActionBarProps, DetailDrawer, type DetailDrawerProps } from './interaction-patterns'
import { StatusPill, type StatusPillProps } from './status-pill'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { cn } from './utils'
import { ViewModeToggle, type ViewMode } from './visual-primitives'

export * from './heatmap-matrix'
export * from './gantt-timeline'
export * from './property-grid'
export * from './field-diff'
export * from './signoff-checklist'
export * from './inline-editable-table'

/* -------------------------------------------------------------------------- */
/*  Shared helpers                                                            */
/* -------------------------------------------------------------------------- */

export interface RecordStatusSpec {
  label: React.ReactNode
  tone?: StatusPillProps['tone']
}

export type RecordStatusValue = RecordStatusSpec | React.ReactNode

function isRecordStatusSpec(value: RecordStatusValue): value is RecordStatusSpec {
  return (
    typeof value === 'object'
    && value !== null
    && !React.isValidElement(value)
    && 'label' in value
  )
}

function renderRecordStatus(status: RecordStatusValue): React.ReactNode {
  if (status == null) return null
  if (isRecordStatusSpec(status)) {
    return <StatusPill tone={status.tone ?? 'neutral'}>{status.label}</StatusPill>
  }
  return status
}

function isInteractiveDescendant(target: EventTarget | null, container: HTMLElement): boolean {
  if (!(target instanceof Element)) return false
  const interactive = target.closest('button, a, input, select, textarea, [role="menuitem"], [data-slot="record-card-actions"]')
  return interactive !== null && interactive !== container
}

/* -------------------------------------------------------------------------- */
/*  A1. RecordCard                                                            */
/* -------------------------------------------------------------------------- */

export interface RecordField {
  label: React.ReactNode
  value: React.ReactNode
  mono?: boolean
}

const metaIcons = { contact: Contact, calendar: CalendarDays, clock: Clock, tag: Tag }
type ActivityTone = 'neutral' | 'warn' | 'danger'

export interface RecordCardProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title' | 'onClick'> {
  account?: React.ReactNode
  accountBadge?: React.ReactNode
  starred?: boolean
  alerts?: ReadonlyArray<{ label: React.ReactNode; tone?: ActivityTone | 'info' }>
  metaStrip?: ReadonlyArray<{ icon?: keyof typeof metaIcons; label: React.ReactNode; tone?: ActivityTone }>
  nextActivity?: { label: React.ReactNode; tone?: ActivityTone; missing?: boolean }
  revealActionsOnHover?: boolean
  code?: React.ReactNode
  title: React.ReactNode
  subtitle?: React.ReactNode
  metric?: React.ReactNode
  metricLabel?: React.ReactNode
  status?: RecordStatusValue
  owner?: React.ReactNode
  /** Up to 4-6 key-value metadata fields displayed in a compact 2-column grid. */
  fields?: ReadonlyArray<RecordField>
  /** Maximum number of fields rendered on the card (default: 6). */
  maxFields?: number
  tags?: ReadonlyArray<React.ReactNode>
  selected?: boolean
  onClick?: React.MouseEventHandler<HTMLElement>
  actions?: React.ReactNode
}

export function RecordCard({
  account,
  accountBadge,
  starred,
  alerts,
  metaStrip,
  nextActivity,
  revealActionsOnHover = false,
  code,
  title,
  subtitle,
  metric,
  metricLabel,
  status,
  owner,
  fields,
  maxFields = 6,
  tags,
  selected = false,
  onClick,
  actions,
  className,
  onKeyDown,
  ...rest
}: RecordCardProps) {
  const interactive = typeof onClick === 'function'
  const visibleFields = fields && fields.length > 0 ? fields.slice(0, Math.max(0, maxFields)) : []
  const hasAnchor = account != null || accountBadge != null || starred || !!alerts?.length
  const hasHead = code != null || status != null
  const hasFoot = owner != null || nextActivity != null || actions != null

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (!onClick) return
    if (isInteractiveDescendant(event.target, event.currentTarget)) return
    onClick(event)
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    onKeyDown?.(event)
    if (event.defaultPrevented || !interactive) return
    if (isInteractiveDescendant(event.target, event.currentTarget)) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onClick(event as unknown as React.MouseEvent<HTMLElement>)
    }
  }

  return (
    <article
      {...rest}
      data-slot="record-card"
      data-reveal-actions={revealActionsOnHover ? 'true' : undefined}
      data-detailed={hasAnchor || metaStrip?.length || nextActivity ? 'true' : undefined}
      data-selected={selected ? 'true' : undefined}
      data-interactive={interactive ? 'true' : undefined}
      role={interactive ? 'button' : rest.role}
      tabIndex={interactive ? (rest.tabIndex ?? 0) : rest.tabIndex}
      aria-pressed={interactive ? selected : undefined}
      className={cn('sw-rc-card', className)}
      onClick={interactive ? handleClick : undefined}
      onKeyDown={interactive || onKeyDown ? handleKeyDown : undefined}
    >
      {hasAnchor && (
        <div className="sw-rc-card-anchor">
          <div className="sw-rc-card-signals">
            {account != null && (
              <span className="sw-rc-card-account" data-slot="record-card-account">
                <Building2 size={13} strokeWidth={1.5} aria-hidden />
                <span>{account}</span>
              </span>
            )}
            {accountBadge != null && (
              <span className="sw-rc-card-badge" data-slot="record-card-account-badge">{accountBadge}</span>
            )}
            {alerts?.map(({ label, tone = 'neutral' }, index) => (
              <span key={index} className="sw-rc-card-badge" data-slot="record-card-alert" data-tone={tone}>
                {label}
              </span>
            ))}
          </div>
          {starred && <Star size={14} className="sw-rc-card-star" fill="currentColor"
            role="img" aria-label="重点" data-slot="record-card-star" />}
        </div>
      )}
      {hasHead && (
        <div className="sw-rc-card-head" data-slot="record-card-head">
          <div className="sw-rc-card-meta-row">
            {code != null && (
              <span className="sw-rc-code" translate="no" data-slot="record-card-code">
                {code}
              </span>
            )}
          </div>
          {status != null && (
            <div data-slot="record-card-status">{renderRecordStatus(status)}</div>
          )}
        </div>
      )}

      <div className="sw-rc-card-title-row">
        <div className="sw-rc-card-heading">
          <h3 className="sw-rc-card-title" data-slot="record-card-title">
            {title}
          </h3>
          {subtitle != null && (
            <p className="sw-rc-card-subtitle" data-slot="record-card-subtitle">
              {subtitle}
            </p>
          )}
        </div>
        {metric != null && (
          <div className="sw-rc-card-metric" data-slot="record-card-metric">
            <span className="sw-rc-card-metric-value">{metric}</span>
            {metricLabel != null && (
              <span className="sw-rc-card-metric-label">{metricLabel}</span>
            )}
          </div>
        )}
      </div>

      {!!metaStrip?.length && (
        <div className="sw-rc-card-strip" data-slot="record-card-meta-strip">
          {metaStrip.map(({ icon, label, tone = 'neutral' }, index) => {
            const Icon = icon && metaIcons[icon]
            return (
              <span key={index} className="sw-rc-card-detail" data-slot="record-card-meta" data-tone={tone}>
                {Icon && <Icon size={13} strokeWidth={1.75} aria-hidden />}
                <span title={typeof label === 'string' ? label : undefined}>{label}</span>
              </span>
            )
          })}
        </div>
      )}

      {visibleFields.length > 0 && (
        <dl className="sw-rc-card-fields" data-slot="record-card-fields">
          {visibleFields.map((field, index) => (
            <div key={index} className="sw-rc-card-field" data-slot="record-card-field">
              <dt className="sw-rc-card-field-label">{field.label}</dt>
              <dd
                className="sw-rc-card-field-value"
                data-mono={field.mono ? 'true' : undefined}
              >
                {field.value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {tags && tags.length > 0 && (
        <div className="sw-rc-card-tags" data-slot="record-card-tags">
          {tags.map((tag, index) => (
            <span key={index} className="sw-rc-tag" data-slot="record-card-tag">
              {tag}
            </span>
          ))}
        </div>
      )}

      {hasFoot && (
        <div className="sw-rc-card-foot" data-slot="record-card-foot">
          {nextActivity && (
            <span className="sw-rc-card-activity" data-slot="record-card-next-activity"
              data-tone={nextActivity.missing ? 'warn' : nextActivity.tone ?? 'neutral'}>
              <CalendarClock size={14} strokeWidth={1.75} aria-hidden />
              {nextActivity.missing ? '未安排跟进' : nextActivity.label}
            </span>
          )}
          {owner != null && (
            <span className="sw-rc-card-owner" data-slot="record-card-owner">
              <User size={13} aria-hidden />
              <span>{owner}</span>
            </span>
          )}
          {actions != null && (
            <div
              className="sw-rc-card-actions"
              data-slot="record-card-actions"
              onClick={event => event.stopPropagation()}
            >
              {actions}
            </div>
          )}
        </div>
      )}
    </article>
  )
}

/* -------------------------------------------------------------------------- */
/*  A2. RecordCollectionView<T>                                               */
/* -------------------------------------------------------------------------- */

export type RecordDrawerConfig = Omit<
  DetailDrawerProps,
  'open' | 'onOpenChange' | 'onPrev' | 'onNext' | 'children'
>

export interface RecordCollectionViewProps<T> {
  items: ReadonlyArray<T>
  getItemId: (item: T) => string
  /** Filter controls placed on the left side of the top toolbar. */
  filters?: React.ReactNode
  /** Primary/secondary actions placed on the right side of the top toolbar. */
  actions?: React.ReactNode
  /** Controlled view mode ('list' | 'grid'). */
  viewMode?: ViewMode
  /** Uncontrolled initial view mode (default: 'list'). */
  defaultViewMode?: ViewMode
  onViewModeChange?: (mode: ViewMode) => void
  showViewToggle?: boolean
  listLabel?: string
  gridLabel?: string
  /** Custom list renderer (e.g., DataTable or native table). */
  renderList?: (
    items: ReadonlyArray<T>,
    helpers: {
      selectedId: string | null
      onSelect: (item: T) => void
    },
  ) => React.ReactNode
  /** Supply a complete grid when the renderer already manages its own layout. */
  renderGrid?: RecordCollectionViewProps<T>['renderList']
  /** Custom card renderer for grid view. Falls back to RecordCard via getCardProps. */
  renderCard?: (
    item: T,
    helpers: {
      selected: boolean
      onSelect: () => void
    },
  ) => React.ReactNode
  /** Maps an item to RecordCard props when renderCard is not provided. */
  getCardProps?: (item: T) => Omit<RecordCardProps, 'selected' | 'onClick'>
  /** Controlled selected record ID (opens DetailDrawer when detail renderer is provided). */
  selectedId?: string | null
  onSelectedIdChange?: (id: string | null, item: T | null) => void
  /** Body renderer for the integrated DetailDrawer. */
  renderDetail?: (item: T, helpers: { close: () => void }) => React.ReactNode
  /** Header/chrome props for the integrated DetailDrawer. */
  getDetailProps?: (item: T) => RecordDrawerConfig
  loading?: boolean
  loadingMessage?: string
  error?: React.ReactNode
  onRetry?: () => void
  retryLabel?: string
  emptyTitle?: React.ReactNode
  emptyDescription?: React.ReactNode
  emptyAction?: React.ReactNode
  className?: string
  toolbarClassName?: string
  gridClassName?: string
}

export function RecordCollectionView<T>({
  items,
  getItemId,
  filters,
  actions,
  viewMode: controlledViewMode,
  defaultViewMode = 'list',
  onViewModeChange,
  showViewToggle = true,
  listLabel = '列表视图',
  gridLabel = '卡片视图',
  renderList,
  renderGrid,
  renderCard,
  getCardProps,
  selectedId: controlledSelectedId,
  onSelectedIdChange,
  renderDetail,
  getDetailProps,
  loading = false,
  loadingMessage = '加载中...',
  error,
  onRetry,
  retryLabel = '重试',
  emptyTitle = '暂无记录',
  emptyDescription,
  emptyAction,
  className,
  toolbarClassName,
  gridClassName,
}: RecordCollectionViewProps<T>) {
  const [internalViewMode, setInternalViewMode] = React.useState<ViewMode>(defaultViewMode)
  const [internalSelectedId, setInternalSelectedId] = React.useState<string | null>(null)

  const activeViewMode = controlledViewMode ?? internalViewMode
  const activeSelectedId = controlledSelectedId !== undefined ? controlledSelectedId : internalSelectedId

  const handleViewModeChange = React.useCallback(
    (next: ViewMode) => {
      if (controlledViewMode === undefined) {
        setInternalViewMode(next)
      }
      onViewModeChange?.(next)
    },
    [controlledViewMode, onViewModeChange],
  )

  const selectById = React.useCallback(
    (nextId: string | null, item: T | null) => {
      if (controlledSelectedId === undefined) {
        setInternalSelectedId(nextId)
      }
      onSelectedIdChange?.(nextId, item)
    },
    [controlledSelectedId, onSelectedIdChange],
  )

  const handleSelectItem = React.useCallback(
    (item: T) => {
      selectById(getItemId(item), item)
    },
    [getItemId, selectById],
  )

  const handleCloseDrawer = React.useCallback(() => {
    selectById(null, null)
  }, [selectById])

  const selectedIndex = React.useMemo(() => {
    if (activeSelectedId == null) return -1
    return items.findIndex(item => getItemId(item) === activeSelectedId)
  }, [activeSelectedId, items, getItemId])

  const selectedItem = selectedIndex >= 0 ? items[selectedIndex] ?? null : null

  const handlePrev = React.useMemo(() => {
    if (selectedIndex <= 0) return undefined
    const prevItem = items[selectedIndex - 1]
    if (!prevItem) return undefined
    return () => handleSelectItem(prevItem)
  }, [items, selectedIndex, handleSelectItem])

  const handleNext = React.useMemo(() => {
    if (selectedIndex < 0 || selectedIndex >= items.length - 1) return undefined
    const nextItem = items[selectedIndex + 1]
    if (!nextItem) return undefined
    return () => handleSelectItem(nextItem)
  }, [items, selectedIndex, handleSelectItem])

  const hasDetailDrawer = Boolean(renderDetail || getDetailProps)
  const showToolbar = Boolean(filters || actions || showViewToggle)

  const renderCardItem = (item: T) => {
    const id = getItemId(item)
    const selected = id === activeSelectedId
    const onSelect = () => handleSelectItem(item)
    if (renderCard) {
      return (
        <React.Fragment key={id}>
          {renderCard(item, { selected, onSelect })}
        </React.Fragment>
      )
    }
    if (getCardProps) {
      const cardProps = getCardProps(item)
      return (
        <RecordCard
          key={id}
          {...cardProps}
          selected={selected}
          onClick={onSelect}
        />
      )
    }
    return (
      <RecordCard
        key={id}
        title={id}
        selected={selected}
        onClick={onSelect}
      />
    )
  }

  let body: React.ReactNode
  if (loading) {
    body = (
      <div
        className="sw-rc-state sw-rc-state-loading sw-loading"
        data-slot="record-collection-loading"
        role="status"
        aria-busy="true"
      >
        <span>{loadingMessage}</span>
        <div aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      </div>
    )
  } else if (error != null && error !== false) {
    body = (
      <div
        className="sw-rc-state sw-rc-state-error"
        data-slot="record-collection-error"
        role="alert"
      >
        <span>{error}</span>
        {onRetry && (
          <Button size="sm" variant="outline" onClick={onRetry}>
            {retryLabel}
          </Button>
        )}
      </div>
    )
  } else if (items.length === 0) {
    body = (
      <div className="sw-rc-state" data-slot="record-collection-empty">
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          action={emptyAction}
        />
      </div>
    )
  } else if (activeViewMode === 'grid' && renderGrid) {
    body = renderGrid(items, { selectedId: activeSelectedId, onSelect: handleSelectItem })
  } else if (activeViewMode === 'list' && renderList) {
    body = (
      <div className="sw-rc-list-wrap" data-slot="record-collection-list">
        {renderList(items, {
          selectedId: activeSelectedId,
          onSelect: handleSelectItem,
        })}
      </div>
    )
  } else {
    body = (
      <div
        className={cn('sw-rc-grid', gridClassName)}
        data-slot="record-collection-grid"
      >
        {items.map(renderCardItem)}
      </div>
    )
  }

  const drawerProps: RecordDrawerConfig | null = selectedItem
    ? getDetailProps
      ? getDetailProps(selectedItem)
      : {
          title: getCardProps ? getCardProps(selectedItem).title : getItemId(selectedItem),
          code: getCardProps ? getCardProps(selectedItem).code : undefined,
        }
    : null

  return (
    <div
      data-slot="record-collection-view"
      data-view-mode={activeViewMode}
      className={cn('sw-rc-collection', className)}
    >
      {showToolbar && (
        <div
          data-slot="record-collection-toolbar"
          className={cn('sw-rc-toolbar', toolbarClassName)}
        >
          <div className="sw-rc-toolbar-left" data-slot="record-collection-filters">
            {filters}
          </div>
          <div className="sw-rc-toolbar-right" data-slot="record-collection-actions">
            {showViewToggle && (
              <ViewModeToggle
                value={activeViewMode}
                onChange={handleViewModeChange}
                listLabel={listLabel}
                gridLabel={gridLabel}
              />
            )}
            {actions}
          </div>
        </div>
      )}

      {body}

      {hasDetailDrawer && (
        <DetailDrawer
          {...drawerProps}
          open={Boolean(selectedItem)}
          onOpenChange={nextOpen => {
            if (!nextOpen) handleCloseDrawer()
          }}
          title={drawerProps?.title ?? ''}
          onPrev={handlePrev}
          onNext={handleNext}
        >
          {selectedItem && renderDetail
            ? renderDetail(selectedItem, { close: handleCloseDrawer })
            : null}
        </DetailDrawer>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  B. StageKanbanBoard<T>                                                    */
/* -------------------------------------------------------------------------- */

export interface StageKanbanColumn {
  id: string
  title: React.ReactNode
  tone?: StatusPillProps['tone']
  count?: number
  summaryText?: React.ReactNode
  secondarySummaryText?: React.ReactNode
  progressPercent?: number
  emptyText?: React.ReactNode
}

export interface StageKanbanBoardProps<T> {
  /** Default for built-in cards and the move controls below custom renderers. */
  revealCardActionsOnHover?: boolean
  columns: ReadonlyArray<StageKanbanColumn>
  items: ReadonlyArray<T>
  getItemId: (item: T) => string
  getColumnId: (item: T) => string
  renderCard?: (
    item: T,
    helpers: {
      selected: boolean
      column: StageKanbanColumn
      onSelect: () => void
    },
  ) => React.ReactNode
  getCardProps?: (item: T) => Omit<RecordCardProps, 'selected' | 'onClick'>
  selectedId?: string | null
  onSelectItem?: (item: T) => void
  /** When omitted, the board operates in pure read-only mode (no drag-and-drop or move controls). */
  onMoveItem?: (item: T, targetColumnId: string) => void | Promise<void>
  canMoveItem?: (item: T, targetColumnId: string) => boolean
  moveNextLabel?: string
  moveToLabel?: string
  emptyColumnText?: React.ReactNode
  'aria-label'?: string
  className?: string
}

export function StageKanbanBoard<T>({
  revealCardActionsOnHover = false,
  columns,
  items,
  getItemId,
  getColumnId,
  renderCard,
  getCardProps,
  selectedId,
  onSelectItem,
  onMoveItem,
  canMoveItem,
  moveNextLabel = '移至下一阶段',
  moveToLabel = '移动至阶段',
  emptyColumnText = '暂无记录',
  'aria-label': ariaLabel = '分阶段看板',
  className,
}: StageKanbanBoardProps<T>) {
  const canMove = typeof onMoveItem === 'function'
  const [draggingId, setDraggingId] = React.useState<string | null>(null)
  const [dropTargetColId, setDropTargetColId] = React.useState<string | null>(null)
  const draggingItemRef = React.useRef<T | null>(null)

  const itemsById = React.useMemo(() => {
    const map = new Map<string, T>()
    for (const item of items) {
      map.set(getItemId(item), item)
    }
    return map
  }, [items, getItemId])

  const grouped = React.useMemo(() => {
    const map = new Map<string, T[]>()
    for (const col of columns) {
      map.set(col.id, [])
    }
    for (const item of items) {
      const colId = getColumnId(item)
      const list = map.get(colId)
      if (list) list.push(item)
    }
    return map
  }, [columns, items, getColumnId])

  const triggerMove = React.useCallback(
    (item: T, targetColumnId: string) => {
      if (!onMoveItem) return
      if (getColumnId(item) === targetColumnId) return
      if (canMoveItem && !canMoveItem(item, targetColumnId)) return
      onMoveItem(item, targetColumnId)
    },
    [onMoveItem, getColumnId, canMoveItem],
  )

  return (
    <div
      role="region"
      aria-label={ariaLabel}
      data-slot="stage-kanban-board"
      data-readonly={canMove ? undefined : 'true'}
      className={cn('sw-rc-kanban', className)}
    >
      {columns.map((column, colIndex) => {
        const columnItems = grouped.get(column.id) ?? []
        const displayCount = column.count ?? columnItems.length
        const progress = column.progressPercent != null && Number.isFinite(column.progressPercent)
          ? Math.min(100, Math.max(0, column.progressPercent)) : undefined
        const columnLabel = typeof column.title === 'string' ? column.title : column.id
        const nextColumn = columns[colIndex + 1]
        const isDropTarget = canMove && dropTargetColId === column.id

        return (
          <section
            key={column.id}
            aria-label={columnLabel}
            data-slot="stage-kanban-column"
            data-column-id={column.id}
            data-drop-target={isDropTarget ? 'true' : undefined}
            className="sw-rc-kanban-col"
            onDragOver={
              canMove
                ? event => {
                    event.preventDefault()
                    if (dropTargetColId !== column.id) {
                      setDropTargetColId(column.id)
                    }
                  }
                : undefined
            }
            onDragLeave={
              canMove
                ? event => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDropTargetColId(prev => (prev === column.id ? null : prev))
                    }
                  }
                : undefined
            }
            onDrop={
              canMove
                ? event => {
                    event.preventDefault()
                    setDropTargetColId(null)
                    const transferredId = event.dataTransfer?.getData('text/plain')
                    const draggedItem =
                      (transferredId ? itemsById.get(transferredId) : undefined)
                      ?? draggingItemRef.current
                    draggingItemRef.current = null
                    setDraggingId(null)
                    if (draggedItem) {
                      triggerMove(draggedItem, column.id)
                    }
                  }
                : undefined
            }
          >
            <header className="sw-rc-kanban-col-head" data-slot="stage-kanban-column-head">
              <div className="sw-rc-kanban-col-title-row">
                <div className="sw-rc-kanban-col-title-group">
                  {column.tone != null && (
                    <span
                      className="sw-rc-kanban-tone-bar"
                      data-tone={column.tone}
                      aria-hidden="true"
                    />
                  )}
                  <h3 className="sw-rc-kanban-col-title" data-slot="stage-kanban-column-title">
                    {column.title}
                  </h3>
                </div>
                <span className="sw-rc-kanban-count" data-slot="stage-kanban-column-count">
                  {displayCount}
                </span>
              </div>
              {column.secondarySummaryText != null ? (
                <div className="sw-rc-kanban-totals">
                  {column.summaryText != null && (
                    <strong data-slot="stage-kanban-column-summary">{column.summaryText}</strong>
                  )}
                  <span data-slot="stage-kanban-column-secondary-summary">{column.secondarySummaryText}</span>
                </div>
              ) : column.summaryText != null && (
                <div className="sw-rc-kanban-summary" data-slot="stage-kanban-column-summary">
                  {column.summaryText}
                </div>
              )}
              {progress != null && (
                <div className="sw-rc-kanban-progress" data-slot="stage-kanban-column-progress"
                  role="progressbar" aria-label={columnLabel} aria-valuenow={progress} title={`${progress}%`}>
                  <span style={{ width: `${progress}%` }} />
                </div>
              )}
            </header>

            <div className="sw-rc-kanban-list" data-slot="stage-kanban-column-list">
              {columnItems.length === 0 ? (
                <div className="sw-rc-kanban-empty" data-slot="stage-kanban-column-empty">
                  {column.emptyText ?? emptyColumnText}
                </div>
              ) : (
                columnItems.map(item => {
                  const id = getItemId(item)
                  const selected = selectedId != null && id === selectedId
                  const handleSelect = () => onSelectItem?.(item)
                  const moveTargets = canMove
                    ? columns.filter(
                        col =>
                          col.id !== column.id
                          && (!canMoveItem || canMoveItem(item, col.id)),
                      )
                    : []
                  const canMoveNext =
                    canMove
                    && nextColumn != null
                    && (!canMoveItem || canMoveItem(item, nextColumn.id))

                  const controls = canMove && moveTargets.length > 0 ? (
                    <div
                      className="sw-rc-kanban-item-controls"
                      data-slot="stage-kanban-move-controls"
                      onClick={event => event.stopPropagation()}
                    >
                      {canMoveNext && nextColumn && (
                        <button
                          type="button"
                          className="sw-rc-kanban-move-btn"
                          data-slot="stage-kanban-move-next"
                          onClick={() => triggerMove(item, nextColumn.id)}
                        >
                          <span>{moveNextLabel}</span>
                          <ArrowRight size={14} aria-hidden />
                        </button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={moveToLabel}
                            title={moveToLabel}
                            className="sw-rc-kanban-move-btn"
                            data-slot="stage-kanban-move-menu-trigger"
                          >
                            <MoreHorizontal size={16} aria-hidden />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {moveTargets.map(target => (
                            <DropdownMenuItem
                              key={target.id}
                              data-slot="stage-kanban-move-option"
                              data-target-column={target.id}
                              onSelect={() => triggerMove(item, target.id)}
                            >
                              {target.title}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  ) : null
                  const card: RecordCardProps = !renderCard && getCardProps ? getCardProps(item) : { title: id }

                  return (
                    <div
                      key={id}
                      data-slot="stage-kanban-item"
                      data-reveal-actions={renderCard && revealCardActionsOnHover ? 'true' : undefined}
                      data-selected={renderCard && revealCardActionsOnHover && selected ? 'true' : undefined}
                      data-item-id={id}
                      data-dragging={draggingId === id ? 'true' : undefined}
                      draggable={canMove || undefined}
                      className="sw-rc-kanban-item"
                      onDragStart={
                        canMove
                          ? event => {
                              draggingItemRef.current = item
                              setDraggingId(id)
                              event.dataTransfer?.setData('text/plain', id)
                              if (event.dataTransfer) {
                                event.dataTransfer.effectAllowed = 'move'
                              }
                            }
                          : undefined
                      }
                      onDragEnd={
                        canMove
                          ? () => {
                              draggingItemRef.current = null
                              setDraggingId(null)
                              setDropTargetColId(null)
                            }
                          : undefined
                      }
                    >
                      {renderCard ? (
                        <>
                          {renderCard(item, { selected, column, onSelect: handleSelect })}
                          {controls}
                        </>
                      ) : (
                        <RecordCard
                          {...card}
                          revealActionsOnHover={card.revealActionsOnHover ?? revealCardActionsOnHover}
                          selected={selected}
                          onClick={onSelectItem ? handleSelect : undefined}
                          actions={controls ? <>{card.actions}{controls}</> : card.actions}
                        />
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  C1. StageStepper                                                          */
/* -------------------------------------------------------------------------- */

export type StageStepStatus = 'completed' | 'current' | 'upcoming' | 'failed'

export interface StageStep {
  id: string
  label: React.ReactNode
  description?: React.ReactNode
  status?: StageStepStatus
}

export interface StageStepperProps {
  steps: ReadonlyArray<StageStep>
  currentStepId?: string
  onSelectStep?: (stepId: string, step: StageStep) => void
  readonly?: boolean
  'aria-label'?: string
  className?: string
}

function resolveStepStatus(
  step: StageStep,
  index: number,
  currentIndex: number,
): StageStepStatus {
  if (step.status) return step.status
  if (currentIndex < 0) return 'upcoming'
  if (index < currentIndex) return 'completed'
  if (index === currentIndex) return 'current'
  return 'upcoming'
}

export function StageStepper({
  steps,
  currentStepId,
  onSelectStep,
  readonly = false,
  'aria-label': ariaLabel = '阶段进度',
  className,
}: StageStepperProps) {
  const interactive = !readonly && typeof onSelectStep === 'function'
  const currentIndex = React.useMemo(
    () => (currentStepId ? steps.findIndex(step => step.id === currentStepId) : -1),
    [steps, currentStepId],
  )

  return (
    <nav
      aria-label={ariaLabel}
      data-slot="stage-stepper"
      data-readonly={interactive ? undefined : 'true'}
      className={cn('sw-rc-stepper', className)}
    >
      <ol className="sw-rc-stepper-list">
        {steps.map((step, index) => {
          const status = resolveStepStatus(step, index, currentIndex)
          const isLast = index === steps.length - 1
          const indicator =
            status === 'completed' ? (
              <Check size={14} aria-hidden />
            ) : status === 'failed' ? (
              <X size={14} aria-hidden />
            ) : (
              <span>{index + 1}</span>
            )

          const content = (
            <>
              <div className="sw-rc-stepper-track">
                <span className="sw-rc-stepper-indicator" data-slot="stage-stepper-indicator">
                  {indicator}
                </span>
                {!isLast && <span className="sw-rc-stepper-line" aria-hidden="true" />}
              </div>
              <span className="sw-rc-stepper-label" data-slot="stage-stepper-label">
                {step.label}
              </span>
              {step.description != null && (
                <span className="sw-rc-stepper-desc" data-slot="stage-stepper-description">
                  {step.description}
                </span>
              )}
            </>
          )

          return (
            <li
              key={step.id}
              data-slot="stage-stepper-item"
              data-step-id={step.id}
              data-status={status}
              aria-current={status === 'current' ? 'step' : undefined}
              className="sw-rc-stepper-item"
            >
              {interactive ? (
                <button
                  type="button"
                  className="sw-rc-stepper-node"
                  data-slot="stage-stepper-button"
                  onClick={() => onSelectStep(step.id, step)}
                >
                  {content}
                </button>
              ) : (
                <div className="sw-rc-stepper-node" data-slot="stage-stepper-node">
                  {content}
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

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

export interface FilterBarProps {
  search: string
  onSearchChange(value: string): void
  searchLabel?: string
  placeholder?: string
  filters?: React.ReactNode
  quickFilters?: readonly {
    id: string
    label: React.ReactNode
    count?: number
    selected: boolean
    onClick(): void
  }[]
  /** Total active conditions, including the search and quick filters. */
  activeCount: number
  onReset(): void
  className?: string
}

export function FilterBar({
  search, onSearchChange, searchLabel = '搜索记录', placeholder = '搜索记录…',
  filters, quickFilters, activeCount, onReset, className,
}: FilterBarProps) {
  return <div role="search" aria-label={searchLabel} data-slot="filter-bar" className={cn('sw-rc-filter', className)}>
    <label className="sw-rc-search">
      <Search size={16} aria-hidden />
      <Input type="search" name="search" aria-label={searchLabel} autoComplete="off" spellCheck={false}
        placeholder={placeholder} value={search} onChange={event => onSearchChange(event.target.value)} />
    </label>
    {filters}
    {quickFilters?.map(({ id, label, count, selected, onClick }) =>
      <button key={id} type="button" className="sw-rc-chip" aria-pressed={selected} onClick={onClick}>
        {label}{count != null && <span>{count}</span>}
      </button>)}
    <Button variant="ghost" size="sm" onClick={onReset} disabled={!activeCount} aria-label="重置"
      aria-description={activeCount ? `已激活 ${activeCount} 个条件` : undefined}>
      重置{activeCount > 0 && <span>({activeCount})</span>}
    </Button>
  </div>
}

export type BulkActionBarProps = BatchActionBarProps

export function BulkActionBar({ selectedCount, onClear, className, ...props }: BulkActionBarProps) {
  const visible = selectedCount > 0
  React.useEffect(() => {
    if (!visible) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      if (event.target instanceof Element && event.target.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      event.preventDefault()
      onClear()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, onClear])

  return <BatchActionBar selectedCount={selectedCount} onClear={onClear} clearLabel="清除选择"
    selectedLabel={count => <span aria-live="polite" aria-atomic="true">已选 {count} 项</span>}
    className={cn('sw-rc-bulk', className)} {...props} />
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
