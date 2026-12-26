import * as React from 'react'
import {
  IconArrowRight,
  IconBuilding,
  IconCalendar,
  IconClock,
  IconMoreHorizontal,
  IconStar,
  IconUser,
} from './collection-icons'
import { Button, Checkbox } from './controls'
import { EmptyState } from './feedback'
import { DetailDrawer, useDetailDrawer, type DetailDrawerControls, type DetailDrawerProps } from './interaction-patterns'
import { StatusPill, type StatusPillProps } from './status-pill'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './ui/dropdown-menu'
import { cn } from './utils'
import { ViewModeToggle, type ViewMode } from './visual-primitives'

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

export function renderRecordStatus(status: RecordStatusValue): React.ReactNode {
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

export interface RecordMetaStrip {
  contact?: string
  closeDate?: string
  closeStatus?: 'dueSoon' | 'overdue'
  daysInStage?: number
}

export interface RecordNextActivity {
  label?: React.ReactNode
  missing?: boolean
}

function MetaStrip({ contact, closeDate, closeStatus, daysInStage }: RecordMetaStrip) {
  const urgency = closeStatus === 'overdue' ? '逾期' : closeStatus === 'dueSoon' ? '临期' : ''
  if (!contact && !closeDate && daysInStage == null) return null
  return (
    <div className="sw-rc-card-strip" data-slot="record-card-meta-strip">
      {contact && (
        <span title={contact}>
          <IconUser size={13} aria-hidden />
          <span>{contact}</span>
        </span>
      )}
      {closeDate && (
        <span data-status={closeStatus} title={`预计结单日 ${closeDate}`}>
          <IconCalendar size={13} aria-hidden />
          <span>{closeDate}{urgency && ` ${urgency}`}</span>
        </span>
      )}
      {daysInStage != null && (
        <span title="本阶段停留天数">
          <IconClock size={13} aria-hidden />{daysInStage} 天
        </span>
      )}
    </div>
  )
}

export interface RecordCardProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title' | 'onClick'> {
  code?: React.ReactNode
  title: React.ReactNode
  subtitle?: React.ReactNode
  account?: React.ReactNode
  accountBadge?: RecordStatusValue
  starred?: boolean
  alerts?: readonly RecordStatusSpec[]
  metaStrip?: RecordMetaStrip
  nextActivity?: RecordNextActivity
  revealActionsOnHover?: boolean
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
  code,
  title,
  subtitle,
  account,
  accountBadge,
  starred,
  alerts,
  metaStrip,
  nextActivity,
  revealActionsOnHover = false,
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
  const hasHead = code != null || status != null || starred || !!alerts?.length
  const hasFoot = owner != null || actions != null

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
      data-selected={selected ? 'true' : undefined}
      data-reveal-actions={revealActionsOnHover ? 'true' : undefined}
      data-interactive={interactive ? 'true' : undefined}
      role={interactive ? 'button' : rest.role}
      tabIndex={interactive ? (rest.tabIndex ?? 0) : rest.tabIndex}
      aria-pressed={interactive ? selected : undefined}
      className={cn('sw-rc-card', className)}
      onClick={interactive ? handleClick : undefined}
      onKeyDown={interactive || onKeyDown ? handleKeyDown : undefined}
    >
      {hasHead && (
        <div className="sw-rc-card-head" data-slot="record-card-head">
          <div className="sw-rc-card-meta-row">
            {starred && <IconStar className="sw-rc-card-star" size={14} fill="currentColor" role="img" aria-label="重点商机" />}
            {code != null && (
              <span className="sw-rc-code" translate="no" data-slot="record-card-code">
                {code}
              </span>
            )}
            {alerts?.map(({ label, tone = 'warn' }, index) => (
              <StatusPill key={index} tone={tone} className="sw-rc-card-alert">{label}</StatusPill>
            ))}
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

      {account != null && (
        <div className="sw-rc-card-account" data-slot="record-card-account">
          <IconBuilding size={13} aria-hidden />
          <span title={typeof account === 'string' ? account : undefined}>{account}</span>
          {renderRecordStatus(accountBadge)}
        </div>
      )}

      {metaStrip && <MetaStrip {...metaStrip} />}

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

      {nextActivity && (nextActivity.missing || nextActivity.label != null) && (
        <div className="sw-rc-card-next" data-slot="record-card-next-activity"
          data-missing={nextActivity.missing ? 'true' : undefined}>
          <IconArrowRight size={14} aria-hidden />
          <span>{nextActivity.missing ? '未安排跟进' : nextActivity.label}</span>
        </div>
      )}

      {hasFoot && (
        <div className="sw-rc-card-foot" data-slot="record-card-foot">
          {owner != null && (
            <span className="sw-rc-card-owner" data-slot="record-card-owner">
              <IconUser size={13} aria-hidden />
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
  'open' | 'onOpenChange' | 'onPrev' | 'onNext' | 'position' | 'recordKey' | 'returnFocus' | 'children'
>

/** Callers often keep the last message in a string, where a blank one means that nothing went wrong. */
export function hasCollectionError(error: React.ReactNode): boolean {
  return Boolean(typeof error === 'string' ? error.trim() : error)
}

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
  /** The records the drawer steps through, in the order they appear. Defaults to `items`. */
  detailItems?: ReadonlyArray<T>
  /** Body renderer for the integrated DetailDrawer. `close` asks about unsaved changes, `forceClose` does not. */
  renderDetail?: (item: T, helpers: DetailDrawerControls) => React.ReactNode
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

/** Remounts with each record. Its helpers do nothing once another record has taken its place. */
function RecordDetail<T>({ item, render }: {
  item: T
  render: NonNullable<RecordCollectionViewProps<T>['renderDetail']>
}) {
  const drawer = useDetailDrawer()
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  return <>{render(item, {
    close: () => { if (mounted.current) drawer?.close() },
    forceClose: () => { if (mounted.current) drawer?.forceClose() },
  })}</>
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
  detailItems = items,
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

  const root = React.useRef<HTMLDivElement>(null)
  const failed = hasCollectionError(error)
  const describeDetail = (item: T): RecordDrawerConfig => {
    if (getDetailProps) return getDetailProps(item)
    const card = getCardProps?.(item)
    return { title: card?.title ?? getItemId(item), code: card?.code }
  }

  const selectedIndex = activeSelectedId == null ? -1
    : detailItems.findIndex(item => getItemId(item) === activeSelectedId)
  let selectedItem = activeSelectedId == null ? undefined
    : detailItems[selectedIndex] ?? items.find(item => getItemId(item) === activeSelectedId)
  // A refresh can drop the open record. Keep it as long as there is a draft to lose or a result to wait for.
  const lastItem = React.useRef<{ id: string; item: T } | null>(null)
  if (activeSelectedId != null && selectedItem === undefined && lastItem.current?.id === activeSelectedId) {
    const { item } = lastItem.current
    if (loading || failed || describeDetail(item).dirty) selectedItem = item
  }
  if (activeSelectedId != null && selectedItem !== undefined) lastItem.current = { id: activeSelectedId, item: selectedItem }

  const step = (offset: number) => {
    const target = selectedIndex < 0 ? undefined : detailItems[selectedIndex + offset]
    return target === undefined ? undefined : () => handleSelectItem(target)
  }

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
  } else if (failed) {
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

  const drawerProps = hasDetailDrawer && selectedItem !== undefined ? describeDetail(selectedItem) : null

  return (
    <div
      ref={root}
      // Takes the focus when the row that opened the drawer has gone.
      tabIndex={-1}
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
          open={drawerProps !== null}
          onOpenChange={nextOpen => {
            if (!nextOpen) handleCloseDrawer()
          }}
          title={drawerProps?.title ?? ''}
          recordKey={activeSelectedId ?? undefined}
          onPrev={step(-1)}
          onNext={step(1)}
          position={{ current: selectedIndex + 1, total: detailItems.length }}
          returnFocus={() => {
            const row = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-record-id]') ?? [])
              .find(element => element.dataset.recordId === lastItem.current?.id)
            return row ?? root.current
          }}
        >
          {selectedItem !== undefined && renderDetail && <RecordDetail item={selectedItem} render={renderDetail} />}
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
  /** Stage probability weight (0..1 factor or 0..100 percentage) for weighted footer calculation. */
  weight?: number
  /** Custom label shown in the column weighted footer. Defaults to '加权合计'. */
  weightedLabel?: React.ReactNode
  /** Explicit weighted value override for this column's footer. */
  weightedValue?: React.ReactNode
  /** Optional custom footer content rendered at the bottom of the column. */
  footerSummary?: React.ReactNode
  emptyText?: React.ReactNode
}

export interface StageKanbanBoardProps<T> {
  columns: ReadonlyArray<StageKanbanColumn>
  revealCardActionsOnHover?: boolean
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
  /** Extracts numeric value per item for weighted stage totals. */
  getItemWeightValue?: (item: T) => number | null | undefined
  /** Formats numeric totals in the column and board weighted footers. */
  formatWeightedValue?: (value: number, column?: StageKanbanColumn) => React.ReactNode
  /** Default label for weighted footer rows (defaults to '加权合计'). */
  weightedFooterLabel?: React.ReactNode
  /** Explicitly show or hide the board-level weighted summary footer bar. */
  showWeightedFooter?: boolean
  /** Enables opt-in multi-select checkboxes on kanban cards. */
  selectable?: boolean
  selectedIds?: readonly string[]
  onSelectedIdsChange?: (ids: readonly string[]) => void
  /** When omitted, the board operates in pure read-only mode (no drag-and-drop or move controls). */
  onMoveItem?: (item: T, targetColumnId: string) => void | Promise<void>
  canMoveItem?: (item: T, targetColumnId: string) => boolean
  moveNextLabel?: string
  moveToLabel?: string
  emptyColumnText?: React.ReactNode
  'aria-label'?: string
  className?: string
}

function normalizeKanbanWeight(weight: number): number {
  if (!Number.isFinite(weight) || weight <= 0) return 0
  return weight > 1 ? Math.min(1, weight / 100) : weight
}

function formatKanbanNumber(value: number): string {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(value)
}

export function StageKanbanBoard<T>({
  columns,
  revealCardActionsOnHover = false,
  items,
  getItemId,
  getColumnId,
  renderCard,
  getCardProps,
  selectedId,
  onSelectItem,
  getItemWeightValue,
  formatWeightedValue,
  weightedFooterLabel = '加权合计',
  showWeightedFooter,
  selectable = false,
  selectedIds = [],
  onSelectedIdsChange,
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

  const hasWeightedColumns = columns.some(col => col.weight != null)
  const renderBoardWeightedFooter = showWeightedFooter ?? Boolean(getItemWeightValue && hasWeightedColumns)
  const boardTotals = React.useMemo(() => {
    if (!getItemWeightValue) return null
    let rawTotal = 0
    let weightedTotal = 0
    for (const column of columns) {
      const colItems = grouped.get(column.id) ?? []
      let colRaw = 0
      for (const item of colItems) {
        const val = getItemWeightValue(item)
        if (val != null && Number.isFinite(val)) colRaw += val
      }
      rawTotal += colRaw
      const factor = column.weight != null ? normalizeKanbanWeight(column.weight) : 1
      weightedTotal += colRaw * factor
    }
    return { rawTotal, weightedTotal }
  }, [columns, grouped, getItemWeightValue])

  const formatMetric = (value: number, column?: StageKanbanColumn) =>
    formatWeightedValue ? formatWeightedValue(value, column) : formatKanbanNumber(value)

  return (
    <div className="sw-rc-kanban-shell" data-slot="stage-kanban-shell">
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
        const nextColumn = columns[colIndex + 1]
        const isDropTarget = canMove && dropTargetColId === column.id
        const progress = column.progressPercent != null && Number.isFinite(column.progressPercent)
          ? Math.min(100, Math.max(0, column.progressPercent)) : null
        const colRawSum = getItemWeightValue
          ? columnItems.reduce((sum, item) => {
              const val = getItemWeightValue(item)
              return val != null && Number.isFinite(val) ? sum + val : sum
            }, 0)
          : null
        const colWeightFactor = column.weight != null ? normalizeKanbanWeight(column.weight) : null
        const colWeightedComputed = colRawSum != null && colWeightFactor != null
          ? colRawSum * colWeightFactor
          : null
        const colWeightedDisplay = column.weightedValue ?? (
          colWeightedComputed != null ? formatMetric(colWeightedComputed, column) : null
        )
        const hasColFooter = colWeightedDisplay != null || column.footerSummary != null

        return (
          <section
            key={column.id}
            aria-label={typeof column.title === 'string' ? column.title : column.id}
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
              {(column.summaryText != null || column.secondarySummaryText != null) && (
                <div className="sw-rc-kanban-summary" data-slot="stage-kanban-column-summary">
                  {column.secondarySummaryText == null ? column.summaryText : (
                    <div className="sw-rc-kanban-totals">
                      {column.summaryText != null && <strong>{column.summaryText}</strong>}
                      <span data-slot="stage-kanban-column-secondary-summary">{column.secondarySummaryText}</span>
                    </div>
                  )}
                </div>
              )}
              {progress != null && (
                <div className="sw-rc-kanban-progress" role="progressbar" aria-label="阶段进度"
                  aria-valuenow={progress} data-tone={column.tone}>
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
                          <IconArrowRight size={14} aria-hidden />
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
                            <IconMoreHorizontal size={16} aria-hidden />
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
                  const isChecked = selectable && selectedIds.includes(id)
                  const cardTitleText = typeof card.title === 'string' ? card.title : id
                  const selectControl = selectable && onSelectedIdsChange ? (
                    <span
                      className="sw-rc-kanban-select"
                      data-slot="stage-kanban-select"
                      onClick={event => event.stopPropagation()}
                    >
                      <Checkbox
                        aria-label={`选择${cardTitleText}`}
                        checked={isChecked}
                        onCheckedChange={next => {
                          onSelectedIdsChange(
                            next === true
                              ? (selectedIds.includes(id) ? selectedIds : [...selectedIds, id])
                              : selectedIds.filter(entry => entry !== id),
                          )
                        }}
                      />
                    </span>
                  ) : null

                  return (
                    <div
                      key={id}
                      data-slot="stage-kanban-item"
                      data-item-id={id}
                      data-reveal-actions={renderCard && revealCardActionsOnHover ? 'true' : undefined}
                      data-selected={(renderCard && selected) || isChecked ? 'true' : undefined}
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
                      {selectControl}
                      {renderCard ? (
                        <>
                          {renderCard(item, { selected, column, onSelect: handleSelect })}
                          {controls}
                        </>
                      ) : (
                        <RecordCard
                          {...card}
                          revealActionsOnHover={card.revealActionsOnHover ?? revealCardActionsOnHover}
                          selected={selected || isChecked}
                          onClick={onSelectItem ? handleSelect : undefined}
                          actions={controls ? <>{card.actions}{controls}</> : card.actions}
                        />
                      )}
                    </div>
                  )
                })
              )}
            </div>

            {hasColFooter && (
              <footer className="sw-rc-kanban-col-foot" data-slot="stage-kanban-column-footer">
                {colWeightedDisplay != null && (
                  <div className="sw-rc-kanban-col-weighted">
                    <span className="sw-rc-kanban-col-weighted-label">
                      {column.weightedLabel ?? weightedFooterLabel}
                      {colWeightFactor != null && (
                        <span className="sw-rc-kanban-weight-badge">
                          {Math.round(colWeightFactor * 100)}%
                        </span>
                      )}
                    </span>
                    <strong className="sw-rc-kanban-col-weighted-value" data-slot="stage-kanban-column-weighted-value">
                      {colWeightedDisplay}
                    </strong>
                  </div>
                )}
                {column.footerSummary != null && (
                  <div className="sw-rc-kanban-col-foot-extra">{column.footerSummary}</div>
                )}
              </footer>
            )}
          </section>
        )
      })}
      </div>

      {renderBoardWeightedFooter && boardTotals && (
        <footer className="sw-rc-kanban-weighted-footer" data-slot="stage-kanban-weighted-footer" role="status">
          <span className="sw-rc-kanban-weighted-meta">
            共 <strong>{items.length}</strong> 项
          </span>
          <span className="sw-rc-kanban-weighted-metric">
            总计 <strong>{formatMetric(boardTotals.rawTotal)}</strong>
          </span>
          <span className="sw-rc-kanban-weighted-metric" data-slot="stage-kanban-weighted-total">
            {weightedFooterLabel} <strong>{formatMetric(boardTotals.weightedTotal)}</strong>
          </span>
        </footer>
      )}
    </div>
  )
}
