import * as React from 'react'
import { IconCheck, IconSearch, IconX } from './collection-icons'
import { Button, Input } from './controls'
import { BatchActionBar, type BatchActionBarProps } from './interaction-patterns'
import { cn } from './utils'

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
              <IconCheck size={14} aria-hidden />
            ) : status === 'failed' ? (
              <IconX size={14} aria-hidden />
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
      <IconSearch size={16} aria-hidden />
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

/** Visible bars, the most recently used one last. */
const bars: HTMLElement[] = []
const listOf = (bar: HTMLElement) => bar.closest('[data-slot="collection-view"]') ?? bar.parentElement

/** Escape clears the list that holds the focus, or else the one selected from last. */
function answersEscape(bar: HTMLElement, target: Element | null) {
  let owner: HTMLElement | undefined
  for (const candidate of bars) {
    const list = listOf(candidate)
    if (target && list?.contains(target) && (!owner || listOf(owner)?.contains(list))) owner = candidate
  }
  return (owner ?? bars[bars.length - 1]) === bar
}

export function BulkActionBar({ selectedCount, onClear, className, ...props }: BulkActionBarProps) {
  const visible = selectedCount > 0
  const root = React.useRef<HTMLDivElement>(null)
  const clear = React.useRef(onClear)
  React.useEffect(() => { clear.current = onClear })

  React.useEffect(() => {
    const bar = root.current
    if (!visible || !bar) return
    bars.push(bar)
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const target = event.target instanceof Element ? event.target : document.activeElement
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      if (!answersEscape(bar!, target)) return
      event.preventDefault()
      clear.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      bars.splice(bars.indexOf(bar), 1)
      window.removeEventListener('keydown', onKeyDown)
    }
  // Selecting more records makes this the most recent bar again.
  }, [visible, selectedCount])

  return <BatchActionBar ref={root} selectedCount={selectedCount} onClear={onClear} clearLabel="清除选择"
    selectedLabel={count => <span aria-live="polite" aria-atomic="true">已选 {count} 项</span>}
    className={cn('sw-rc-bulk', className)} {...props} />
}
