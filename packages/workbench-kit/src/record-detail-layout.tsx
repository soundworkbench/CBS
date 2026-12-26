import * as React from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  X,
} from 'lucide-react'
import { Button, Checkbox } from './controls'
import { Collapsible, CollapsibleContent, CollapsibleTrigger, Tabs, TabsContent, TabsList, TabsTrigger } from './interaction'
import { RecordModuleStack, type RecordDetailColumn, type RecordDetailModule } from './record-detail-modules'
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

export interface RecordPropertyEditableConfig {
  value: string
  placeholder?: string
  type?: 'text' | 'date' | 'number' | 'select'
  options?: ReadonlyArray<{ value: string; label: string }>
  disabled?: boolean
  onSave: (nextValue: string) => void | Promise<void>
}

export interface RecordPropertyItem {
  id?: string
  label: React.ReactNode
  value?: React.ReactNode
  emptyText?: string
  mono?: boolean
  tabular?: boolean
  editable?: boolean | RecordPropertyEditableConfig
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

function isEditableConfig(
  editable: RecordPropertyItem['editable'],
): editable is RecordPropertyEditableConfig {
  return typeof editable === 'object' && editable !== null && typeof editable.onSave === 'function'
}

function InlinePropertyField({
  item,
  config,
  editAria,
}: {
  item: RecordPropertyItem
  config: RecordPropertyEditableConfig
  editAria: string
}) {
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState(config.value)
  const [activeIndex, setActiveIndex] = React.useState(0)
  const settledRef = React.useRef(false)
  const triggerRef = React.useRef<HTMLButtonElement>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)
  const listboxRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!editing) setDraft(config.value)
  }, [config.value, editing])

  React.useEffect(() => {
    if (!editing) return
    if (config.type === 'select') {
      const opts = config.options ?? []
      const idx = Math.max(0, opts.findIndex(opt => opt.value === config.value))
      setActiveIndex(idx)
      listboxRef.current?.focus()
    } else {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing, config.type, config.options, config.value])

  React.useEffect(() => {
    if (!editing || config.type !== 'select') return
    const handleOutside = (event: MouseEvent) => {
      if (!listboxRef.current?.contains(event.target as Node)) {
        setEditing(false)
      }
    }
    document.addEventListener('mousedown', handleOutside)
    return () => document.removeEventListener('mousedown', handleOutside)
  }, [editing, config.type])

  const resolvedDisplay = React.useMemo(() => {
    if (item.value != null && !(typeof item.value === 'string' && !item.value.trim()) && typeof item.value !== 'boolean') {
      return item.value
    }
    if (config.type === 'select' && config.options) {
      const matched = config.options.find(opt => opt.value === config.value)
      if (matched) return matched.label
    }
    if (config.value.trim()) return config.value
    return item.emptyText ?? '—'
  }, [item.value, item.emptyText, config.type, config.options, config.value])

  const isEmpty = (item.value == null || (typeof item.value === 'string' && !item.value.trim())) && !config.value.trim()

  if (config.disabled) {
    return (
      <span
        className="sw-rc-prop-value"
        data-empty={isEmpty || undefined}
        data-mono={item.mono || undefined}
        data-tabular={item.tabular || undefined}
      >
        {resolvedDisplay}
      </span>
    )
  }

  function startEdit() {
    settledRef.current = false
    setDraft(config.value)
    setEditing(true)
  }

  function cancelEdit() {
    settledRef.current = true
    setDraft(config.value)
    setEditing(false)
    queueMicrotask(() => triggerRef.current?.focus())
  }

  function commitValue(nextValue: string) {
    if (settledRef.current) return
    settledRef.current = true
    setEditing(false)
    if (nextValue !== config.value) {
      void config.onSave(nextValue)
    }
    queueMicrotask(() => triggerRef.current?.focus())
  }

  if (editing && config.type === 'select') {
    const options = config.options ?? []
    return (
      <div
        ref={listboxRef}
        role="listbox"
        tabIndex={0}
        aria-label={editAria}
        data-slot="record-property-select"
        className="sw-rc-prop-select"
        onKeyDown={event => {
          if (event.key === 'Escape') {
            event.preventDefault()
            cancelEdit()
          } else if (event.key === 'ArrowDown') {
            event.preventDefault()
            if (options.length > 0) setActiveIndex(i => (i + 1) % options.length)
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            if (options.length > 0) setActiveIndex(i => (i - 1 + options.length) % options.length)
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const picked = options[activeIndex]
            if (picked) commitValue(picked.value)
          }
        }}
      >
        {options.map((opt, idx) => (
          <button
            key={opt.value}
            type="button"
            role="option"
            aria-selected={opt.value === config.value}
            data-active={idx === activeIndex ? 'true' : undefined}
            className="sw-rc-prop-select-option"
            onMouseEnter={() => setActiveIndex(idx)}
            onClick={() => commitValue(opt.value)}
          >
            <span>{opt.label}</span>
            {opt.value === config.value && <Check size={12} aria-hidden="true" />}
          </button>
        ))}
      </div>
    )
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type={config.type ?? 'text'}
        value={draft}
        placeholder={config.placeholder}
        aria-label={editAria}
        data-slot="record-property-input"
        data-mono={item.mono || undefined}
        data-tabular={item.tabular || undefined}
        className="sw-rc-prop-input"
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commitValue(draft)
          } else if (event.key === 'Escape') {
            event.preventDefault()
            cancelEdit()
          }
        }}
        onBlur={() => commitValue(draft)}
      />
    )
  }

  return (
    <button
      ref={triggerRef}
      type="button"
      className="sw-rc-prop-edit"
      data-slot="record-property-edit"
      data-inline-editable="true"
      data-empty={isEmpty || undefined}
      data-mono={item.mono || undefined}
      data-tabular={item.tabular || undefined}
      aria-label={editAria}
      onClick={startEdit}
    >
      <span className="sw-rc-prop-text">{resolvedDisplay}</span>
      <Pencil size={12} className="sw-rc-prop-pencil" aria-hidden="true" />
    </button>
  )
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
        const editAria = item.editLabel
          ?? (typeof item.label === 'string' ? `编辑${item.label}` : '编辑属性')
        const inlineConfig = isEditableConfig(item.editable) ? item.editable : null
        const canLegacyEdit = !inlineConfig && typeof item.onEdit === 'function' && item.editable !== false

        return (
          <div key={item.id ?? `prop-${index}`} className="sw-rc-prop-row" data-slot="record-property-row">
            <dt>{item.label}</dt>
            <dd>
              {inlineConfig ? (
                <InlinePropertyField item={item} config={inlineConfig} editAria={editAria} />
              ) : canLegacyEdit ? (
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
/*  Sub-primitives: RecordWorkflowAccordion                                   */
/* -------------------------------------------------------------------------- */

export type RecordWorkflowStepStatus = 'completed' | 'current' | 'upcoming' | 'blocked'

export interface RecordWorkflowGateItem {
  id: string
  label: React.ReactNode
  checked: boolean
  required?: boolean
  owner?: React.ReactNode
  note?: React.ReactNode
}

export interface RecordWorkflowStep {
  id: string
  code?: string
  title: React.ReactNode
  status: RecordWorkflowStepStatus
  summary?: React.ReactNode
  dueLabel?: React.ReactNode
  content?: React.ReactNode
  gateChecklist?: readonly RecordWorkflowGateItem[]
  onToggleGateItem?: (itemId: string, checked: boolean) => void
}

export interface RecordWorkflowAccordionProps {
  steps: readonly RecordWorkflowStep[]
  onAdvance?: (currentStep: RecordWorkflowStep) => void
  advanceLabel?: string
  'aria-label'?: string
  className?: string
}

function defaultWorkflowStepOpen(status: RecordWorkflowStepStatus): boolean {
  return status === 'current' || status === 'blocked'
}

export function RecordWorkflowAccordion({
  steps,
  onAdvance,
  advanceLabel = '推进至下一阶段',
  'aria-label': ariaLabel = '合规阶段流',
  className,
}: RecordWorkflowAccordionProps) {
  const [openMap, setOpenMap] = React.useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {}
    for (const step of steps) initial[step.id] = defaultWorkflowStepOpen(step.status)
    return initial
  })
  const prevStatusRef = React.useRef<Record<string, RecordWorkflowStepStatus>>({})

  React.useEffect(() => {
    const prev = prevStatusRef.current
    const updates: Record<string, boolean> = {}
    let changed = false
    for (const step of steps) {
      const prior = prev[step.id]
      if (prior && prior !== step.status) {
        if (step.status === 'current' || step.status === 'blocked') {
          updates[step.id] = true
          changed = true
        } else if (step.status === 'completed') {
          updates[step.id] = false
          changed = true
        }
      }
      prev[step.id] = step.status
    }
    if (changed) {
      setOpenMap(current => ({ ...current, ...updates }))
    }
  }, [steps])

  return (
    <section
      data-slot="record-workflow-accordion"
      aria-label={ariaLabel}
      className={cn('sw-rc-wf-accordion', className)}
    >
      {steps.map((step, index) => {
        const isOpen = openMap[step.id] ?? defaultWorkflowStepOpen(step.status)
        const gateItems = step.gateChecklist ?? []
        const requiredItems = gateItems.filter(item => item.required !== false)
        const checkedRequired = requiredItems.filter(item => item.checked).length
        const totalRequired = requiredItems.length
        const gateLocked = totalRequired > 0 && checkedRequired < totalRequired
        const showAdvance = step.status === 'current' && typeof onAdvance === 'function'

        return (
          <Collapsible
            key={step.id}
            open={isOpen}
            onOpenChange={next => setOpenMap(prev => ({ ...prev, [step.id]: next }))}
            className="sw-rc-wf-step"
            data-slot="record-workflow-step"
            data-step-id={step.id}
            data-status={step.status}
          >
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="sw-rc-wf-trigger"
                data-slot="record-workflow-trigger"
              >
                <span className="sw-rc-wf-dot" aria-hidden="true">
                  {step.status === 'completed'
                    ? <Check size={12} />
                    : step.status === 'blocked'
                      ? <X size={12} />
                      : <span>{index + 1}</span>}
                </span>
                {step.code && <code translate="no" className="sw-rc-wf-code">{step.code}</code>}
                <span className="sw-rc-wf-title">{step.title}</span>
                {step.status === 'completed' && !isOpen && step.summary != null && (
                  <span className="sw-rc-wf-summary" data-slot="record-workflow-summary">
                    {step.summary}
                  </span>
                )}
                {step.dueLabel != null && (
                  <span className="sw-rc-wf-due">{step.dueLabel}</span>
                )}
                <span className="sw-rc-wf-chevron" aria-hidden="true">
                  {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </span>
              </button>
            </CollapsibleTrigger>

            <CollapsibleContent className="sw-rc-wf-body" data-slot="record-workflow-content">
              {step.summary != null && (
                <p className="sw-rc-wf-body-summary">{step.summary}</p>
              )}
              {step.content}
              {gateItems.length > 0 && (
                <ul className="sw-rc-wf-gates" aria-label="准出核验清单">
                  {gateItems.map(item => {
                    const labelText = typeof item.label === 'string' ? item.label : item.id
                    return (
                      <li
                        key={item.id}
                        className="sw-rc-wf-gate-row"
                        data-checked={item.checked ? 'true' : undefined}
                        data-required={item.required !== false ? 'true' : undefined}
                      >
                        <label className="sw-rc-wf-gate-label">
                          <Checkbox
                            aria-label={labelText}
                            checked={item.checked}
                            disabled={typeof step.onToggleGateItem !== 'function'}
                            onCheckedChange={checked => step.onToggleGateItem?.(item.id, checked === true)}
                          />
                          <span className="sw-rc-wf-gate-text">
                            <span>{item.label}</span>
                            {item.required !== false && <span className="sw-rc-wf-req">必选</span>}
                            {item.owner != null && <span className="sw-rc-wf-owner">{item.owner}</span>}
                          </span>
                        </label>
                        {item.note != null && <p className="sw-rc-wf-gate-note">{item.note}</p>}
                      </li>
                    )
                  })}
                </ul>
              )}
              {showAdvance && (
                <div className="sw-rc-wf-footer">
                  {totalRequired > 0 && (
                    <span className="sw-rc-wf-progress" data-slot="record-workflow-progress">
                      准出核验 {checkedRequired}/{totalRequired}
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="default"
                    disabled={gateLocked}
                    data-slot="record-workflow-advance"
                    onClick={() => onAdvance(step)}
                  >
                    {totalRequired > 0 ? `${advanceLabel} (${checkedRequired}/${totalRequired})` : advanceLabel}
                  </Button>
                </div>
              )}
            </CollapsibleContent>
          </Collapsible>
        )
      })}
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
/*  RecordDetailLayout (v2/v3, 100% backward compatible)                      */
/* -------------------------------------------------------------------------- */

export type RecordDetailPreset = 'cockpit-3col' | 'engineering-wide' | 'workflow-2col'

export interface RecordDetailTab {
  id: string
  label: string
  count?: number
  preferWideCanvas?: boolean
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
  related?: React.ReactNode
  /** Independent, reorderable stacks. In two-column presets left modules join the inspector. */
  leftModules?: readonly RecordDetailModule[]
  centerModules?: readonly RecordDetailModule[]
  rightModules?: readonly RecordDetailModule[]
  moduleOrder?: Partial<Record<RecordDetailColumn, readonly string[]>>
  onModuleOrderChange?: (column: RecordDetailColumn, ids: string[]) => void
  topBar?: React.ReactNode
  wideView?: boolean
  defaultWideView?: boolean
  onWideViewChange?: (wide: boolean) => void
  alertCount?: number
  /* --- v2/v3 optional slots & controls (100% backward compatible) --- */
  preset?: RecordDetailPreset
  headerSummary?: React.ReactNode
  resizable?: boolean
  storageKey?: string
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

const LEFT_WIDTH_BOUNDS = { min: 200, max: 380, fallback: 256 }
const RIGHT_WIDTH_BOUNDS = { min: 220, max: 420, fallback: 272, engineering: 280 }

function clampWidth(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)))
}

function readStoredWidths(storageKey?: string): { left?: number; right?: number } {
  if (!storageKey || typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(storageKey)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as { left?: unknown; right?: unknown }
    return {
      left: typeof parsed.left === 'number' && Number.isFinite(parsed.left) ? parsed.left : undefined,
      right: typeof parsed.right === 'number' && Number.isFinite(parsed.right) ? parsed.right : undefined,
    }
  } catch {
    return {}
  }
}

function writeStoredWidths(storageKey: string | undefined, widths: { left: number; right: number }) {
  if (!storageKey || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(widths))
  } catch {
    // Ignore storage quota or private-mode errors.
  }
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
  leftModules,
  centerModules,
  rightModules,
  moduleOrder,
  onModuleOrderChange,
  topBar,
  wideView,
  defaultWideView,
  onWideViewChange,
  alertCount = 0,
  preset = 'cockpit-3col',
  headerSummary,
  resizable = false,
  storageKey,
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
  const modular = Boolean(leftModules || centerModules || rightModules || topBar != null ||
    wideView != null || defaultWideView != null || onWideViewChange)
  const [wide, setWide] = useControlled(wideView, defaultWideView ?? false, onWideViewChange)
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

  /* --- Smart Rail Collapse for preferWideCanvas tabs --- */
  const [smartCollapsed, setSmartCollapsed] = React.useState(false)
  const preWideCollapsedRef = React.useRef<boolean>(collapsed)
  const manualOverrideRef = React.useRef<boolean>(false)
  const prevTabIdRef = React.useRef<string | undefined>(selected?.id)
  const prevWideRef = React.useRef<boolean>(Boolean(selected?.preferWideCanvas))

  React.useEffect(() => {
    const nextId = selected?.id
    const nextWide = Boolean(selected?.preferWideCanvas)
    if (nextId === prevTabIdRef.current) return
    const wasWide = prevWideRef.current
    prevTabIdRef.current = nextId
    prevWideRef.current = nextWide

    if (!rightCollapsible) return
    if (!wasWide && nextWide) {
      preWideCollapsedRef.current = collapsed
      manualOverrideRef.current = false
      if (!collapsed) {
        setSmartCollapsed(true)
        setCollapsed(true)
      }
    } else if (wasWide && !nextWide) {
      if (!manualOverrideRef.current && collapsed !== preWideCollapsedRef.current) {
        setCollapsed(preWideCollapsedRef.current)
      }
      setSmartCollapsed(false)
      manualOverrideRef.current = false
    }
  }, [selected?.id, selected?.preferWideCanvas, rightCollapsible, collapsed, setCollapsed])

  const handleManualRightToggle = () => {
    manualOverrideRef.current = true
    setSmartCollapsed(false)
    setCollapsed(!collapsed)
  }

  /* --- Resizable splitters with clamping and optional localStorage persistence --- */
  const defaultRightW = preset === 'engineering-wide' ? RIGHT_WIDTH_BOUNDS.engineering : RIGHT_WIDTH_BOUNDS.fallback
  const [leftWidth, setLeftWidth] = React.useState<number>(() => {
    const stored = readStoredWidths(storageKey)
    return clampWidth(stored.left ?? LEFT_WIDTH_BOUNDS.fallback, LEFT_WIDTH_BOUNDS.min, LEFT_WIDTH_BOUNDS.max)
  })
  const [rightWidth, setRightWidth] = React.useState<number>(() => {
    const stored = readStoredWidths(storageKey)
    return clampWidth(stored.right ?? defaultRightW, RIGHT_WIDTH_BOUNDS.min, RIGHT_WIDTH_BOUNDS.max)
  })
  const [draggingSide, setDraggingSide] = React.useState<'left' | 'right' | null>(null)
  const widthsRef = React.useRef({ left: leftWidth, right: rightWidth })
  widthsRef.current = { left: leftWidth, right: rightWidth }

  const updateLeftWidth = React.useCallback((next: number) => {
    const clamped = clampWidth(next, LEFT_WIDTH_BOUNDS.min, LEFT_WIDTH_BOUNDS.max)
    setLeftWidth(clamped)
    writeStoredWidths(storageKey, { left: clamped, right: widthsRef.current.right })
  }, [storageKey])

  const updateRightWidth = React.useCallback((next: number) => {
    const clamped = clampWidth(next, RIGHT_WIDTH_BOUNDS.min, RIGHT_WIDTH_BOUNDS.max)
    setRightWidth(clamped)
    writeStoredWidths(storageKey, { left: widthsRef.current.left, right: clamped })
  }, [storageKey])

  function startPointerResize(side: 'left' | 'right', event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = side === 'left' ? widthsRef.current.left : widthsRef.current.right
    setDraggingSide(side)

    const onMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX
      if (side === 'left') {
        updateLeftWidth(startWidth + delta)
      } else {
        updateRightWidth(startWidth - delta)
      }
    }
    const onUp = () => {
      setDraggingSide(null)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function handleResizeKeyDown(side: 'left' | 'right', event: React.KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 32 : 16
    if (side === 'left') {
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        updateLeftWidth(leftWidth + step)
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        updateLeftWidth(leftWidth - step)
      } else if (event.key === 'Home') {
        event.preventDefault()
        updateLeftWidth(LEFT_WIDTH_BOUNDS.min)
      } else if (event.key === 'End') {
        event.preventDefault()
        updateLeftWidth(LEFT_WIDTH_BOUNDS.max)
      }
    } else {
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        updateRightWidth(rightWidth + step)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        updateRightWidth(rightWidth - step)
      } else if (event.key === 'Home') {
        event.preventDefault()
        updateRightWidth(RIGHT_WIDTH_BOUNDS.min)
      } else if (event.key === 'End') {
        event.preventDefault()
        updateRightWidth(RIGHT_WIDTH_BOUNDS.max)
      }
    }
  }

  const columnsStyle = React.useMemo<React.CSSProperties | undefined>(() => {
    if (!resizable) return undefined
    return {
      '--sw-detail-left-w': `${leftWidth}px`,
      '--sw-detail-right-w': `${rightWidth}px`,
    } as React.CSSProperties
  }, [resizable, leftWidth, rightWidth])

  const codeNode = copyableCode || onCopyCode
    ? <CopyableRecordCode code={code} onCopy={onCopyCode} />
    : <code translate="no">{code}</code>

  const backButton = (
    <Button variant="ghost" size="sm" onClick={onBack}>
      <ArrowLeft size={15} aria-hidden />
      {backLabel}
    </Button>
  )
  const viewControls = modular && (
    <>
      {topBar}
      <Button variant="ghost" size="sm" aria-pressed={wide} onClick={() => setWide(!wide)}>
        {wide ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
        宽屏视图
      </Button>
    </>
  )

  function stack(column: RecordDetailColumn, modules?: readonly RecordDetailModule[]) {
    return modules?.length ? (
      <RecordModuleStack
        key={column}
        column={column}
        modules={modules}
        order={moduleOrder?.[column]}
        onOrderChange={onModuleOrderChange}
      />
    ) : null
  }

  const propertiesBlock = properties?.map(section => (
    <details key={section.id} open>
      <summary>
        {section.title}
        <ChevronDown size={15} aria-hidden />
      </summary>
      {section.content}
    </details>
  ))

  const centerTabs = (
    <Tabs
      className="sw-rc-activity"
      value={selected?.id ?? ''}
      onValueChange={id => {
        setLocalTab(id)
        onTabChange?.(id)
      }}
    >
      {preset === 'cockpit-3col' && lifecycleBar && (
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
      {!selected && stack('center', centerModules)}
      {tabs.map(tab => (
        <TabsContent key={tab.id} value={tab.id}>
          {selected?.id === tab.id && stack('center', centerModules)}
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  )

  const rightRail = (
    <aside className="sw-rc-associations" aria-label={rightAriaLabel} hidden={wide}>
      {resizable && expanded && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`调整${rightAriaLabel}宽度`}
          aria-valuemin={RIGHT_WIDTH_BOUNDS.min}
          aria-valuemax={RIGHT_WIDTH_BOUNDS.max}
          aria-valuenow={rightWidth}
          tabIndex={0}
          data-slot="record-detail-resizer"
          data-side="right"
          data-dragging={draggingSide === 'right' ? 'true' : undefined}
          className="sw-rc-resizer sw-rc-resizer-right"
          onPointerDown={event => startPointerResize('right', event)}
          onKeyDown={event => handleResizeKeyDown('right', event)}
        />
      )}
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
            onClick={handleManualRightToggle}
          >
            {expanded ? <ChevronRight size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
          </Button>
        )}
      </div>
      <div id={relatedId} hidden={!expanded}>
        {preset === 'workflow-2col' && miniMetrics && miniMetrics.length > 0 && (
          <RecordMiniMetrics items={miniMetrics} />
        )}
        {preset === 'workflow-2col' && propertiesBlock}
        {preset !== 'cockpit-3col' && stack('left', leftModules)}
        {stack('right', rightModules)}
        {related}
      </div>
    </aside>
  )

  return (
    <article
      data-slot="record-detail-layout"
      data-preset={preset}
      data-modular={modular || undefined}
      className={cn('sw-rc-detail', className)}
      aria-labelledby={titleId}
    >
      {preset === 'cockpit-3col' && modular && (
        <header className="sw-rc-detail-topbar" data-slot="record-detail-topbar">
          {backButton}
          {codeNode}
          {wide && <strong className="sw-rc-eng-title">{title}</strong>}
          <div className="sw-rc-eng-summary-slot">{headerSummary}</div>
          {viewControls}
        </header>
      )}

      {preset === 'engineering-wide' && (
        <header className="sw-rc-eng-header" data-slot="record-detail-header-summary">
          <div className="sw-rc-eng-header-main">
            {backButton}
            {codeNode}
            <h2 id={titleId} className="sw-rc-eng-title">{title}</h2>
            {subtitle && <span className="sw-rc-subtitle">{subtitle}</span>}
            {status}
            {metric != null && <strong className="sw-rc-eng-metric">{metric}</strong>}
          </div>
          {headerSummary && (
            <div className="sw-rc-eng-summary-slot">{headerSummary}</div>
          )}
          {actions && (
            <div className="sw-rc-eng-actions" role="group" aria-label="快捷操作">
              {actions}
            </div>
          )}
          {viewControls}
        </header>
      )}

      {preset === 'workflow-2col' && (
        <header className="sw-rc-wf-header" data-slot="record-detail-workflow-header">
          <div className="sw-rc-wf-header-top">
            <div className="sw-rc-eng-header-main">
              {backButton}
              {codeNode}
              <h2 id={titleId} className="sw-rc-eng-title">{title}</h2>
              {subtitle && <span className="sw-rc-subtitle">{subtitle}</span>}
              {status}
              {metric != null && <strong className="sw-rc-eng-metric">{metric}</strong>}
            </div>
            {actions && (
              <div className="sw-rc-eng-actions" role="group" aria-label="快捷操作">
                {actions}
              </div>
            )}
            {viewControls}
          </div>
          {lifecycleBar && (
            <div className="sw-rc-lifecycle-slot" data-slot="record-detail-lifecycle">
              {lifecycleBar}
            </div>
          )}
        </header>
      )}

      <div
        className="sw-rc-columns"
        style={columnsStyle}
        data-preset={preset}
        data-wide-view={wide || undefined}
        data-expanded={expanded}
        data-right-collapsed={!expanded ? 'true' : undefined}
        data-smart-collapsed={smartCollapsed && !expanded ? 'true' : undefined}
        data-resizing={draggingSide ?? undefined}
      >
        {preset === 'cockpit-3col' && (
          <section className="sw-rc-detail-summary" aria-label="对象摘要" hidden={wide}>
            {resizable && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="调整左栏宽度"
                aria-valuemin={LEFT_WIDTH_BOUNDS.min}
                aria-valuemax={LEFT_WIDTH_BOUNDS.max}
                aria-valuenow={leftWidth}
                tabIndex={0}
                data-slot="record-detail-resizer"
                data-side="left"
                data-dragging={draggingSide === 'left' ? 'true' : undefined}
                className="sw-rc-resizer sw-rc-resizer-left"
                onPointerDown={event => startPointerResize('left', event)}
                onKeyDown={event => handleResizeKeyDown('left', event)}
              />
            )}
            {!modular && (
              <div className="sw-rc-identity">
                {backButton}
                {codeNode}
              </div>
            )}
            <div className="sw-rc-identity-card" data-slot="record-detail-identity">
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
            </div>
            {stack('left', leftModules)}
            {propertiesBlock}
          </section>
        )}

        {centerTabs}
        {rightRail}
      </div>
    </article>
  )
}
