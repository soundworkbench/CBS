import * as React from 'react'
import { ChevronDown, ChevronUp, SlidersHorizontal, X } from 'lucide-react'
import { Button, Input, Select } from './controls'
import { useControlled } from './use-controlled'
import { cn } from './utils'

export interface ParametricFilterChipOption {
  value: string
  label: string
  count?: number
  disabled?: boolean
}

export interface ParametricFilterUnitOption {
  value: string
  label: string
}

export interface ParametricFilterFieldBase {
  key: string
  label: string
  /** Set 'full' to span the entire grid row. */
  span?: 'auto' | 'full'
  disabled?: boolean
}

export interface ParametricFilterChipsField extends ParametricFilterFieldBase {
  kind: 'chips'
  options: readonly (string | ParametricFilterChipOption)[]
  /** Defaults to true (multi-select). Set false for single-select toggle. */
  multiple?: boolean
  /** Max visible options before collapsing the remainder behind a "更多" toggle. */
  maxVisible?: number
}

export interface ParametricFilterRangeField extends ParametricFilterFieldBase {
  kind: 'range'
  /** Static unit suffix displayed after the max input. */
  unit?: string
  /** Selectable unit options; takes precedence over static `unit`. */
  unitOptions?: readonly (string | ParametricFilterUnitOption)[]
  /** Default unit value when `unitOptions` is provided and no unit is stored in value yet. */
  defaultUnit?: string
  minPlaceholder?: string
  maxPlaceholder?: string
  min?: number
  max?: number
  step?: number | 'any'
}

export interface ParametricFilterTextField extends ParametricFilterFieldBase {
  kind: 'text'
  placeholder?: string
}

export type ParametricFilterField =
  | ParametricFilterChipsField
  | ParametricFilterRangeField
  | ParametricFilterTextField

export interface ParametricFilterRangeValue {
  min?: string
  max?: string
  unit?: string
}

export type ParametricFilterFieldValue =
  | readonly string[]
  | ParametricFilterRangeValue
  | string
  | undefined

export type ParametricFilterValues = Readonly<Record<string, ParametricFilterFieldValue>>

export interface ParametricFilterSummaryItem {
  key: string
  label: string
  summary: string
}

export interface ParametricFilterBarProps {
  /** Visible title in the summary/header bar. */
  title?: string
  /** Accessible group label; defaults to `title` or '参数筛选'. */
  ariaLabel?: string
  fields: readonly ParametricFilterField[]
  value: ParametricFilterValues
  onChange: (next: ParametricFilterValues) => void
  onReset?: () => void
  /** Enable collapsible mode with summary bar. Defaults to true. */
  collapsible?: boolean
  /** Controlled expanded state. */
  expanded?: boolean
  /** Initial expanded state when uncontrolled and collapsible. Defaults to false. */
  defaultExpanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  /** Label for the clear-all button. Defaults to '清空参数'. */
  resetLabel?: string
  /** Label for expand toggle. Defaults to '展开筛选'. */
  expandLabel?: string
  /** Label for collapse toggle. Defaults to '收起筛选'. */
  collapseLabel?: string
  /** Hint shown in the summary bar when no parameters are active. */
  emptySummary?: string
  className?: string
}

function normalizeChipOption(option: string | ParametricFilterChipOption): ParametricFilterChipOption {
  return typeof option === 'string' ? { value: option, label: option } : option
}

function normalizeUnitOption(option: string | ParametricFilterUnitOption): ParametricFilterUnitOption {
  return typeof option === 'string' ? { value: option, label: option } : option
}

function resolveRangeValue(raw: ParametricFilterFieldValue, field: ParametricFilterRangeField): ParametricFilterRangeValue {
  const unitOptions = field.unitOptions?.map(normalizeUnitOption)
  const fallbackUnit = field.defaultUnit ?? unitOptions?.[0]?.value ?? field.unit
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const range = raw as ParametricFilterRangeValue
    return {
      min: range.min ?? '',
      max: range.max ?? '',
      unit: range.unit ?? fallbackUnit,
    }
  }
  return { min: '', max: '', unit: fallbackUnit }
}

function resolveChipsValue(raw: ParametricFilterFieldValue): readonly string[] {
  return Array.isArray(raw) ? raw : []
}

function resolveTextValue(raw: ParametricFilterFieldValue): string {
  return typeof raw === 'string' ? raw : ''
}

export function summarizeParametricFilters(
  fields: readonly ParametricFilterField[],
  value: ParametricFilterValues,
): ParametricFilterSummaryItem[] {
  const items: ParametricFilterSummaryItem[] = []
  for (const field of fields) {
    const raw = value[field.key]
    if (field.kind === 'chips') {
      const selected = resolveChipsValue(raw)
      if (!selected.length) continue
      const labelByValue = new Map(field.options.map(opt => {
        const normalized = normalizeChipOption(opt)
        return [normalized.value, normalized.label] as const
      }))
      const labels = selected.map(v => labelByValue.get(v) ?? v)
      const summary = labels.length <= 2 ? labels.join('、') : `${labels[0]} 等 ${labels.length} 项`
      items.push({ key: field.key, label: field.label, summary })
    } else if (field.kind === 'range') {
      const range = resolveRangeValue(raw, field)
      const minText = (range.min ?? '').trim()
      const maxText = (range.max ?? '').trim()
      if (!minText && !maxText) continue
      const unitOptions = field.unitOptions?.map(normalizeUnitOption)
      const unitLabel = unitOptions?.find(u => u.value === range.unit)?.label ?? range.unit ?? field.unit ?? ''
      const suffix = unitLabel ? ` ${unitLabel}` : ''
      const summary = minText && maxText
        ? `${minText}–${maxText}${suffix}`
        : minText
          ? `≥ ${minText}${suffix}`
          : `≤ ${maxText}${suffix}`
      items.push({ key: field.key, label: field.label, summary })
    } else {
      const text = resolveTextValue(raw).trim()
      if (!text) continue
      items.push({ key: field.key, label: field.label, summary: text })
    }
  }
  return items
}

export function countActiveParametricFilters(
  fields: readonly ParametricFilterField[],
  value: ParametricFilterValues,
): number {
  return summarizeParametricFilters(fields, value).length
}

export function ParametricFilterBar({
  title = '参数筛选',
  ariaLabel,
  fields,
  value,
  onChange,
  onReset,
  collapsible = true,
  expanded: controlledExpanded,
  defaultExpanded = false,
  onExpandedChange,
  resetLabel = '清空参数',
  expandLabel = '展开筛选',
  collapseLabel = '收起筛选',
  emptySummary,
  className,
}: ParametricFilterBarProps) {
  const [expanded, setExpanded] = useControlled(controlledExpanded, defaultExpanded, onExpandedChange)
  const [expandedChipKeys, setExpandedChipKeys] = React.useState<Readonly<Record<string, boolean>>>({})
  const bodyId = React.useId()

  const isExpanded = !collapsible || expanded
  const summaries = React.useMemo(() => summarizeParametricFilters(fields, value), [fields, value])
  const activeCount = summaries.length

  if (!fields.length) return null

  function updateField(key: string, nextFieldValue: ParametricFilterFieldValue) {
    const next: Record<string, ParametricFilterFieldValue> = { ...value }
    if (
      nextFieldValue === undefined
      || (typeof nextFieldValue === 'string' && nextFieldValue === '')
      || (Array.isArray(nextFieldValue) && nextFieldValue.length === 0)
    ) {
      delete next[key]
    } else {
      next[key] = nextFieldValue
    }
    onChange(next)
  }

  function clearField(key: string) {
    const next: Record<string, ParametricFilterFieldValue> = { ...value }
    delete next[key]
    onChange(next)
  }

  function handleReset() {
    if (onReset) onReset()
    else onChange({})
  }

  return (
    <div
      className={cn('sw-pfb', className)}
      role="group"
      aria-label={ariaLabel ?? title}
      data-slot="parametric-filter-bar"
      data-collapsible={collapsible ? 'true' : 'false'}
      data-expanded={isExpanded ? 'true' : 'false'}
    >
      {collapsible && (
        <div className="sw-pfb-head" data-slot="parametric-filter-head">
          <div className="sw-pfb-head-main">
            <div className="sw-pfb-title-group">
              <SlidersHorizontal size={14} className="sw-pfb-title-icon" aria-hidden />
              <span className="sw-pfb-title">{title}</span>
              <span
                className="sw-pfb-count"
                data-slot="parametric-filter-count"
                data-active={activeCount > 0 ? 'true' : 'false'}
                aria-label={`已生效 ${activeCount} 项参数`}
              >
                {activeCount}
              </span>
            </div>
            <div className="sw-pfb-summary" data-slot="parametric-filter-summary">
              {summaries.length > 0 ? (
                summaries.map(item => (
                  <span key={item.key} className="sw-pfb-summary-tag" data-slot="parametric-filter-summary-tag">
                    <span className="sw-pfb-summary-tag-label">{item.label}:</span>
                    <span className="sw-pfb-summary-tag-value">{item.summary}</span>
                    <button
                      type="button"
                      className="sw-pfb-summary-remove"
                      aria-label={`移除${item.label}筛选`}
                      onClick={() => clearField(item.key)}
                    >
                      <X size={12} aria-hidden />
                    </button>
                  </span>
                ))
              ) : (
                <span className="sw-pfb-summary-empty">
                  {emptySummary ?? `共 ${fields.length} 项可选参数`}
                </span>
              )}
            </div>
          </div>

          <div className="sw-pfb-head-actions">
            {activeCount > 0 && (
              <Button size="sm" variant="ghost" onClick={handleReset}>
                {resetLabel}
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              className="sw-pfb-toggle"
              aria-expanded={isExpanded}
              aria-controls={bodyId}
              onClick={() => setExpanded(!isExpanded)}
            >
              <span>{isExpanded ? collapseLabel : expandLabel}</span>
              {isExpanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
            </Button>
          </div>
        </div>
      )}

      {isExpanded && (
        <div id={bodyId} className="sw-pfb-body" data-slot="parametric-filter-body">
          <div className="sw-pfb-grid">
            {fields.map(field => {
              if (field.kind === 'chips') {
                const options = field.options.map(normalizeChipOption)
                const selected = resolveChipsValue(value[field.key])
                const multiple = field.multiple !== false
                const limit = field.maxVisible && field.maxVisible > 0 ? field.maxVisible : 0
                const showAll = !limit || options.length <= limit || !!expandedChipKeys[field.key]
                const visibleOptions = showAll
                  ? options
                  : options.filter((opt, idx) => idx < limit || selected.includes(opt.value))
                const hiddenCount = options.length - visibleOptions.length

                const toggleOption = (optionValue: string) => {
                  const picked = selected.includes(optionValue)
                  if (multiple) {
                    updateField(
                      field.key,
                      picked ? selected.filter(item => item !== optionValue) : [...selected, optionValue],
                    )
                  } else {
                    updateField(field.key, picked ? [] : [optionValue])
                  }
                }

                return (
                  <div
                    key={field.key}
                    className="sw-pfb-field"
                    role="group"
                    aria-label={field.label}
                    data-field-kind="chips"
                    data-span={field.span ?? 'auto'}
                  >
                    <span className="sw-pfb-label">{field.label}</span>
                    <div className="sw-pfb-control">
                      <div className="sw-pfb-chips">
                        {visibleOptions.map(option => {
                          const picked = selected.includes(option.value)
                          return (
                            <button
                              key={option.value}
                              type="button"
                              className="sw-pfb-chip"
                              data-slot="parametric-chip"
                              aria-pressed={picked}
                              disabled={field.disabled || option.disabled}
                              onClick={() => toggleOption(option.value)}
                            >
                              <span>{option.label}</span>
                              {option.count !== undefined && (
                                <span className="sw-pfb-chip-count">{option.count}</span>
                              )}
                            </button>
                          )
                        })}
                        {limit > 0 && options.length > limit && (
                          <button
                            type="button"
                            className="sw-pfb-more-btn"
                            onClick={() => setExpandedChipKeys(prev => ({ ...prev, [field.key]: !prev[field.key] }))}
                          >
                            {showAll ? '收起' : `更多 (+${hiddenCount})`}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )
              }

              if (field.kind === 'range') {
                const range = resolveRangeValue(value[field.key], field)
                const unitOptions = field.unitOptions?.map(normalizeUnitOption)
                const currentUnit = range.unit ?? field.defaultUnit ?? unitOptions?.[0]?.value ?? field.unit

                const updateRange = (patch: Partial<ParametricFilterRangeValue>) => {
                  const nextRange: ParametricFilterRangeValue = {
                    min: patch.min !== undefined ? patch.min : range.min,
                    max: patch.max !== undefined ? patch.max : range.max,
                    ...(currentUnit !== undefined || patch.unit !== undefined
                      ? { unit: patch.unit !== undefined ? patch.unit : currentUnit }
                      : {}),
                  }
                  if (!nextRange.min && !nextRange.max && (!unitOptions || nextRange.unit === (field.defaultUnit ?? unitOptions[0]?.value))) {
                    updateField(field.key, undefined)
                  } else {
                    updateField(field.key, nextRange)
                  }
                }

                return (
                  <div
                    key={field.key}
                    className="sw-pfb-field"
                    role="group"
                    aria-label={field.label}
                    data-field-kind="range"
                    data-span={field.span ?? 'auto'}
                  >
                    <span className="sw-pfb-label">{field.label}</span>
                    <div className="sw-pfb-control">
                      <div className="sw-pfb-range">
                        <Input
                          type="number"
                          step={field.step ?? 'any'}
                          min={field.min}
                          max={field.max}
                          autoComplete="off"
                          disabled={field.disabled}
                          placeholder={field.minPlaceholder ?? '最小'}
                          aria-label={`${field.label}最小值`}
                          value={range.min ?? ''}
                          onChange={event => updateRange({ min: event.target.value })}
                        />
                        <span className="sw-pfb-range-sep" aria-hidden>–</span>
                        <Input
                          type="number"
                          step={field.step ?? 'any'}
                          min={field.min}
                          max={field.max}
                          autoComplete="off"
                          disabled={field.disabled}
                          placeholder={field.maxPlaceholder ?? '最大'}
                          aria-label={`${field.label}最大值`}
                          value={range.max ?? ''}
                          onChange={event => updateRange({ max: event.target.value })}
                        />
                        {unitOptions && unitOptions.length > 0 ? (
                          <div className="sw-pfb-unit-select">
                            <Select
                              label={`${field.label}单位`}
                              disabled={field.disabled}
                              value={currentUnit ?? unitOptions[0]!.value}
                              options={unitOptions}
                              onValueChange={nextUnit => updateRange({ unit: nextUnit })}
                            />
                          </div>
                        ) : field.unit ? (
                          <span className="sw-pfb-unit">{field.unit}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              }

              const textValue = resolveTextValue(value[field.key])
              return (
                <div
                  key={field.key}
                  className="sw-pfb-field"
                  role="group"
                  aria-label={field.label}
                  data-field-kind="text"
                  data-span={field.span ?? 'auto'}
                >
                  <span className="sw-pfb-label">{field.label}</span>
                  <div className="sw-pfb-control">
                    <div className="sw-pfb-text" data-has-value={textValue ? 'true' : 'false'}>
                      <Input
                        type="text"
                        autoComplete="off"
                        disabled={field.disabled}
                        placeholder={field.placeholder ?? `输入${field.label}`}
                        aria-label={field.label}
                        value={textValue}
                        onChange={event => updateField(field.key, event.target.value)}
                      />
                      {textValue && !field.disabled && (
                        <button
                          type="button"
                          className="sw-pfb-text-clear"
                          aria-label={`清空${field.label}`}
                          onClick={() => updateField(field.key, '')}
                        >
                          <X size={13} aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {!collapsible && activeCount > 0 && (
            <div className="sw-pfb-head-actions">
              <Button size="sm" variant="ghost" onClick={handleReset}>
                {resetLabel}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
