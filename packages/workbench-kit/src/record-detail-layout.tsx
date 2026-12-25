import * as React from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Pencil,
  Plus,
  X,
} from 'lucide-react'
import { Button } from './controls'
import { Tabs, TabsContent, TabsList, TabsTrigger } from './interaction'
import { useControlled } from './use-controlled'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  Sub-primitives: RecordDetailStepper                                       */
/* -------------------------------------------------------------------------- */

export type RecordDetailStepStatus = 'completed' | 'current' | 'upcoming' | 'blocked'

export interface RecordDetailStep {
  id: string
  label: React.ReactNode
  meta?: React.ReactNode
  status?: RecordDetailStepStatus
}

export interface RecordDetailStepperProps {
  steps: readonly RecordDetailStep[]
  currentStepId?: string
  onSelectStep?: (stepId: string, step: RecordDetailStep) => void
  readonly?: boolean
  'aria-label'?: string
  className?: string
}

function resolveDetailStepStatus(
  step: RecordDetailStep,
  index: number,
  currentIndex: number,
): RecordDetailStepStatus {
  if (step.status) return step.status
  if (currentIndex < 0) return 'upcoming'
  if (index < currentIndex) return 'completed'
  if (index === currentIndex) return 'current'
  return 'upcoming'
}

export function RecordDetailStepper({
  steps,
  currentStepId,
  onSelectStep,
  readonly = false,
  'aria-label': ariaLabel = '生命周期阶段',
  className,
}: RecordDetailStepperProps) {
  const interactive = !readonly && typeof onSelectStep === 'function'
  const currentIndex = React.useMemo(
    () => (currentStepId ? steps.findIndex(step => step.id === currentStepId) : -1),
    [steps, currentStepId],
  )

  return (
    <nav
      aria-label={ariaLabel}
      data-slot="record-detail-stepper"
      data-readonly={interactive ? undefined : 'true'}
      className={cn('sw-rc-lifecycle', className)}
    >
      <ol className="sw-rc-lifecycle-list">
        {steps.map((step, index) => {
          const status = resolveDetailStepStatus(step, index, currentIndex)
          const isLast = index === steps.length - 1
          const dot = status === 'completed'
            ? <Check size={12} aria-hidden />
            : status === 'blocked'
              ? <X size={12} aria-hidden />
              : <span>{index + 1}</span>

          const inner = (
            <>
              <span className="sw-rc-lifecycle-dot" data-slot="record-detail-step-dot">{dot}</span>
              <span className="sw-rc-lifecycle-text">
                <span className="sw-rc-lifecycle-label">{step.label}</span>
                {step.meta != null && <span className="sw-rc-lifecycle-meta">{step.meta}</span>}
              </span>
            </>
          )

          return (
            <li
              key={step.id}
              className="sw-rc-lifecycle-item"
              data-slot="record-detail-step"
              data-step-id={step.id}
              data-status={status}
              aria-current={status === 'current' ? 'step' : undefined}
            >
              {interactive ? (
                <button
                  type="button"
                  className="sw-rc-lifecycle-node"
                  onClick={() => onSelectStep(step.id, step)}
                >
                  {inner}
                </button>
              ) : (
                <div className="sw-rc-lifecycle-node">{inner}</div>
              )}
              {!isLast && <span className="sw-rc-lifecycle-line" aria-hidden="true" />}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/* -------------------------------------------------------------------------- */
/*  Sub-primitives: RecordQuickActions                                        */
/* -------------------------------------------------------------------------- */

export interface RecordQuickActionItem {
  id: string
  label: string
  icon: React.ReactNode
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  tone?: 'default' | 'accent' | 'danger'
}

export interface RecordQuickActionsProps {
  items: readonly RecordQuickActionItem[]
  'aria-label'?: string
  className?: string
}

export function RecordQuickActions({
  items,
  'aria-label': ariaLabel = '快捷操作',
  className,
}: RecordQuickActionsProps) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-slot="record-quick-actions"
      className={cn('sw-rc-quick-bar', className)}
    >
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          className="sw-rc-quick-btn"
          data-slot="record-quick-action"
          data-tone={item.tone ?? 'default'}
          aria-label={item.label}
          aria-pressed={item.active}
          title={item.label}
          disabled={item.disabled}
          onClick={item.onClick}
        >
          <span className="sw-rc-quick-circle" aria-hidden="true">{item.icon}</span>
          <span className="sw-rc-quick-label">{item.label}</span>
        </button>
      ))}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Sub-primitives: RecordMiniMetrics                                         */
/* -------------------------------------------------------------------------- */

export interface RecordMiniMetricItem {
  id?: string
  label: React.ReactNode
  value: React.ReactNode
  tone?: 'default' | 'accent' | 'ok' | 'warn' | 'danger'
  tabular?: boolean
}

export interface RecordMiniMetricsProps {
  items: readonly RecordMiniMetricItem[]
  className?: string
}

export function RecordMiniMetrics({ items, className }: RecordMiniMetricsProps) {
  if (items.length === 0) return null
  return (
    <dl data-slot="record-mini-metrics" className={cn('sw-rc-mini-metrics', className)}>
      {items.map((item, index) => (
        <div
          key={item.id ?? `metric-${index}`}
          className="sw-rc-mini-metric"
          data-slot="record-mini-metric"
          data-tone={item.tone ?? 'default'}
        >
          <dt>{item.label}</dt>
          <dd data-tabular={item.tabular !== false ? 'true' : undefined}>{item.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/* -------------------------------------------------------------------------- */
/*  Sub-primitives: RecordPropertyGroup                                       */
/* -------------------------------------------------------------------------- */

export interface RecordPropertyItem {
  id?: string
  label: React.ReactNode
  value?: React.ReactNode
  emptyText?: string
  mono?: boolean
  tabular?: boolean
  editable?: boolean
  onEdit?: () => void
  editLabel?: string
}

export interface RecordPropertyGroupProps {
  title?: React.ReactNode
  items: readonly RecordPropertyItem[]
  defaultOpen?: boolean
  collapsible?: boolean
  className?: string
}

export function RecordPropertyGroup({
  title,
  items,
  defaultOpen = true,
  collapsible = false,
  className,
}: RecordPropertyGroupProps) {
  const list = (
    <dl className="sw-rc-prop-list">
      {items.map((item, index) => {
        const empty = item.value == null || typeof item.value === 'boolean'
          || (typeof item.value === 'string' && !item.value.trim())
        const display = empty ? (item.emptyText ?? '—') : item.value
        const canEdit = typeof item.onEdit === 'function' && item.editable !== false
        const editAria = item.editLabel
          ?? (typeof item.label === 'string' ? `编辑${item.label}` : '编辑属性')

        return (
          <div key={item.id ?? `prop-${index}`} className="sw-rc-prop-row" data-slot="record-property-row">
            <dt>{item.label}</dt>
            <dd>
              {canEdit ? (
                <button
                  type="button"
                  className="sw-rc-prop-edit"
                  data-slot="record-property-edit"
                  data-empty={empty || undefined}
                  data-mono={item.mono || undefined}
                  data-tabular={item.tabular || undefined}
                  aria-label={editAria}
                  onClick={item.onEdit}
                >
                  <span className="sw-rc-prop-text">{display}</span>
                  <Pencil size={12} className="sw-rc-prop-pencil" aria-hidden="true" />
                </button>
              ) : (
                <span
                  className="sw-rc-prop-value"
                  data-empty={empty || undefined}
                  data-mono={item.mono || undefined}
                  data-tabular={item.tabular || undefined}
                >
                  {display}
                </span>
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )

  if (collapsible && title != null) {
    return (
      <details open={defaultOpen} data-slot="record-property-group" className={cn('sw-rc-prop-group', className)}>
        <summary className="sw-rc-prop-summary">
          <span>{title}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        {list}
      </details>
    )
  }

  return (
    <section
      data-slot="record-property-group"
      className={cn('sw-rc-prop-group', className)}
      aria-label={typeof title === 'string' ? title : undefined}
    >
      {title != null && <h3 className="sw-rc-prop-heading">{title}</h3>}
      {list}
    </section>
  )
}

/* -------------------------------------------------------------------------- */
/*  Sub-primitives: RecordFocusBanner                                         */
/* -------------------------------------------------------------------------- */

export type RecordFocusBannerTone = 'danger' | 'warn' | 'info' | 'accent'

export interface RecordFocusBannerProps {
  tone?: RecordFocusBannerTone
  title: React.ReactNode
  description?: React.ReactNode
  icon?: React.ReactNode
  actionLabel?: string
  onAction?: () => void
  secondaryAction?: React.ReactNode
  className?: string
}

export function RecordFocusBanner({
  tone = 'warn',
  title,
  description,
  icon,
  actionLabel,
  onAction,
  secondaryAction,
  className,
}: RecordFocusBannerProps) {
  return (
    <div
      role="region"
      aria-label={typeof title === 'string' ? title : '焦点提示'}
      data-slot="record-focus-banner"
      data-tone={tone}
      className={cn('sw-rc-focus-banner', className)}
    >
      <span className="sw-rc-focus-icon" aria-hidden="true">
        {icon ?? <AlertTriangle size={15} />}
      </span>
      <div className="sw-rc-focus-body">
        <strong className="sw-rc-focus-title">{title}</strong>
        {description != null && <p className="sw-rc-focus-desc">{description}</p>}
      </div>
      {(actionLabel && onAction) || secondaryAction ? (
        <div className="sw-rc-focus-actions">
          {secondaryAction}
          {actionLabel && onAction && (
            <Button size="sm" variant={tone === 'danger' ? 'destructive' : 'default'} onClick={onAction}>
              {actionLabel}
            </Button>
          )}
        </div>
      ) : null}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Sub-primitives: RecordRelatedGroup                                        */
/* -------------------------------------------------------------------------- */

export interface RecordRelatedItem {
  id: string
  code?: React.ReactNode
  title: React.ReactNode
  meta?: React.ReactNode
  status?: React.ReactNode
  onClick?: () => void
}

export interface RecordRelatedGroupProps {
  title: React.ReactNode
  count?: number
  items: readonly RecordRelatedItem[]
  actionLabel?: string
  onAction?: () => void
  emptyActionLabel?: string
  onEmptyAction?: () => void
  emptyText?: React.ReactNode
  className?: string
}

export function RecordRelatedGroup({
  title,
  count,
  items,
  actionLabel,
  onAction,
  emptyActionLabel,
  onEmptyAction,
  emptyText,
  className,
}: RecordRelatedGroupProps) {
  const displayCount = count ?? items.length
  const addHandler = onEmptyAction ?? onAction
  const addLabel = emptyActionLabel ?? actionLabel ?? '添加关联'

  return (
    <section
      data-slot="record-related-group"
      data-empty={items.length === 0 ? 'true' : undefined}
      className={cn('sw-rc-rel-group', className)}
    >
      <header className="sw-rc-rel-head">
        <div className="sw-rc-rel-title-wrap">
          <h4 className="sw-rc-rel-title">{title}</h4>
          <span className="sw-rc-rel-count">{displayCount}</span>
        </div>
        {items.length > 0 && actionLabel && onAction && (
          <button
            type="button"
            className="sw-rc-rel-head-action"
            onClick={onAction}
          >
            <Plus size={12} aria-hidden="true" />
            <span>{actionLabel}</span>
          </button>
        )}
      </header>

      {items.length === 0 ? (
        addHandler ? (
          <button
            type="button"
            className="sw-rc-rel-empty-btn"
            data-slot="record-related-empty-action"
            onClick={addHandler}
          >
            <Plus size={13} aria-hidden="true" />
            <span>{addLabel}</span>
          </button>
        ) : (
          <p className="sw-rc-rel-empty-text">{emptyText ?? '暂无关联'}</p>
        )
      ) : (
        <ul className="sw-rc-rel-list">
          {items.map(item => {
            const inner = (
              <>
                <span className="sw-rc-rel-item-main">
                  <span className="sw-rc-rel-item-top">
                    {item.code != null && <code translate="no" className="sw-rc-rel-code">{item.code}</code>}
                    <span className="sw-rc-rel-item-title">{item.title}</span>
                  </span>
                  {item.meta != null && <span className="sw-rc-rel-item-meta">{item.meta}</span>}
                </span>
                {(item.status != null || item.onClick) && (
                  <span className="sw-rc-rel-item-end">
                    {item.status}
                    {item.onClick && <ChevronRight size={14} aria-hidden="true" />}
                  </span>
                )}
              </>
            )

            return (
              <li key={item.id} data-slot="record-related-item" data-item-id={item.id}>
                {item.onClick ? (
                  <button type="button" className="sw-rc-rel-row" onClick={item.onClick}>
                    {inner}
                  </button>
                ) : (
                  <div className="sw-rc-rel-row">{inner}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/* -------------------------------------------------------------------------- */
/*  Code Copy Helper                                                          */
/* -------------------------------------------------------------------------- */

function CopyableRecordCode({
  code,
  onCopy,
}: {
  code: string
  onCopy?: (code: string) => void | Promise<void>
}) {
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle')

  React.useEffect(() => {
    if (state === 'idle') return
    const timer = setTimeout(() => setState('idle'), 1600)
    return () => clearTimeout(timer)
  }, [state])

  async function handleCopy() {
    try {
      if (onCopy) {
        await onCopy(code)
      } else if (typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(code)
      } else {
        setState('failed')
        return
      }
      setState('copied')
    } catch {
      setState('failed')
    }
  }

  return (
    <button
      type="button"
      className="sw-rc-code-btn"
      data-slot="record-code-copy"
      data-copy-state={state}
      aria-label={`复制编号 ${code}`}
      onClick={handleCopy}
    >
      <code translate="no">{code}</code>
      {state === 'copied'
        ? <Check size={12} aria-hidden="true" />
        : <Copy size={12} aria-hidden="true" />}
      <span className="sw-rc-sr-only" aria-live="polite">
        {state === 'copied' ? '编号已复制' : state === 'failed' ? '编号复制失败' : ''}
      </span>
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/*  RecordDetailLayout (v2, 100% backward compatible)                         */
/* -------------------------------------------------------------------------- */

export interface RecordDetailTab {
  id: string
  label: string
  count?: number
  content: React.ReactNode
}

export interface RecordDetailLayoutProps {
  code: string
  title: string
  subtitle?: React.ReactNode
  status?: React.ReactNode
  metric?: React.ReactNode
  actions?: React.ReactNode
  onBack(): void
  backLabel?: string
  properties?: readonly { id: string; title: string; content: React.ReactNode }[]
  tabs: readonly RecordDetailTab[]
  activeTab?: string
  onTabChange?(id: string): void
  composer?: React.ReactNode
  related: React.ReactNode
  alertCount?: number
  /* --- v2 optional slots & controls (100% backward compatible) --- */
  copyableCode?: boolean
  onCopyCode?: (code: string) => void | Promise<void>
  miniMetrics?: readonly RecordMiniMetricItem[]
  lifecycleBar?: React.ReactNode
  focusBanner?: React.ReactNode
  rightTitle?: React.ReactNode
  rightCollapsible?: boolean
  defaultRightCollapsed?: boolean
  rightCollapsed?: boolean
  onRightCollapsedChange?: (collapsed: boolean) => void
  className?: string
}

export function RecordDetailLayout({
  code,
  title,
  subtitle,
  status,
  metric,
  actions,
  onBack,
  backLabel = '返回',
  properties,
  tabs,
  activeTab,
  onTabChange,
  composer,
  related,
  alertCount = 0,
  copyableCode = false,
  onCopyCode,
  miniMetrics,
  lifecycleBar,
  focusBanner,
  rightTitle = '关联对象',
  rightCollapsible = true,
  defaultRightCollapsed = false,
  rightCollapsed,
  onRightCollapsedChange,
  className,
}: RecordDetailLayoutProps) {
  const [collapsed, setCollapsed] = useControlled(
    rightCollapsed,
    defaultRightCollapsed,
    onRightCollapsedChange,
  )
  const expanded = rightCollapsible ? !collapsed : true
  const [localTab, setLocalTab] = React.useState(tabs[0]?.id)
  const selected = tabs.find(tab => tab.id === (activeTab ?? localTab)) ?? tabs[0]
  const relatedId = React.useId()
  const titleId = React.useId()
  const rightAriaLabel = typeof rightTitle === 'string' ? rightTitle : '关联对象'

  return (
    <article
      data-slot="record-detail-layout"
      className={cn('sw-rc-detail', className)}
      aria-labelledby={titleId}
    >
      <div
        className="sw-rc-columns"
        data-expanded={expanded}
        data-right-collapsed={!expanded ? 'true' : undefined}
      >
        <section className="sw-rc-detail-summary" aria-label="对象摘要">
          <div className="sw-rc-identity">
            <Button variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft size={15} aria-hidden />
              {backLabel}
            </Button>
            {copyableCode || onCopyCode ? (
              <CopyableRecordCode code={code} onCopy={onCopyCode} />
            ) : (
              <code translate="no">{code}</code>
            )}
          </div>
          <header>
            <h2 id={titleId}>{title}</h2>
            {subtitle && <div className="sw-rc-subtitle">{subtitle}</div>}
          </header>
          {(status != null || metric != null) && (
            <div className="sw-rc-highlight">
              {status}
              {metric != null && <strong>{metric}</strong>}
            </div>
          )}
          {actions && (
            <div className="sw-rc-quick-actions" role="group" aria-label="快捷操作">
              {actions}
            </div>
          )}
          {miniMetrics && miniMetrics.length > 0 && <RecordMiniMetrics items={miniMetrics} />}
          {properties?.map(section => (
            <details key={section.id} open>
              <summary>
                {section.title}
                <ChevronDown size={15} aria-hidden />
              </summary>
              {section.content}
            </details>
          ))}
        </section>

        <Tabs
          className="sw-rc-activity"
          value={selected?.id ?? ''}
          onValueChange={id => {
            setLocalTab(id)
            onTabChange?.(id)
          }}
        >
          {lifecycleBar && (
            <div className="sw-rc-lifecycle-slot" data-slot="record-detail-lifecycle">
              {lifecycleBar}
            </div>
          )}
          {selected && (
            <TabsList aria-label="活动筛选">
              {tabs.map(({ id, label, count }) => (
                <TabsTrigger
                  key={id}
                  value={id}
                  onClick={event => {
                    if (!event.detail && id !== selected.id) event.currentTarget.focus()
                  }}
                >
                  {label}
                  {count != null && <span>{count}</span>}
                </TabsTrigger>
              ))}
            </TabsList>
          )}
          {focusBanner && (
            <div className="sw-rc-focus-slot" data-slot="record-detail-focus">
              {focusBanner}
            </div>
          )}
          {composer}
          {tabs.map(tab => (
            <TabsContent key={tab.id} value={tab.id}>
              {tab.content}
            </TabsContent>
          ))}
        </Tabs>

        <aside className="sw-rc-associations" aria-label={rightAriaLabel}>
          <div className="sw-rc-panel-head">
            <h3>{rightTitle}</h3>
            {alertCount > 0 && <span aria-label={`${alertCount} 项异常`}>{alertCount}</span>}
            {rightCollapsible && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-expanded={expanded}
                aria-controls={relatedId}
                aria-label={expanded ? `收起${rightAriaLabel}` : `展开${rightAriaLabel}`}
                onClick={() => setCollapsed(!collapsed)}
              >
                {expanded ? <ChevronRight size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
              </Button>
            )}
          </div>
          <div id={relatedId} hidden={!expanded}>
            {related}
          </div>
        </aside>
      </div>
    </article>
  )
}
