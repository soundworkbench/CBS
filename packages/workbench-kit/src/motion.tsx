import * as React from 'react'
import NumberFlow, { NumberFlowGroup, type Format } from '@number-flow/react'
import { cn } from './utils'

export { NumberFlowGroup }

export type AnimatedNumberPreset = 'number' | 'integer' | 'cny' | 'rmb' | 'percent'

export interface AnimatedNumberProps
  extends Omit<React.HTMLAttributes<HTMLElement>, 'children' | 'prefix'> {
  /** Numeric value to format and animate. Non-finite values render `fallback`. */
  value: number
  /**
   * Built-in number formatting preset:
   * - `'number'`: thousands grouping (`useGrouping: true`, default)
   * - `'integer'`: rounded integer with thousands grouping
   * - `'cny'` | `'rmb'`: Chinese Yuan currency (`¥1,234.56`)
   * - `'percent'`: percentage (`0.256` -> `25.6%`)
   */
  preset?: AnimatedNumberPreset
  /** Custom Intl.NumberFormatOptions (NumberFlow Format) merged on top of the selected preset. */
  format?: Format
  /** Locale(s) passed to Intl.NumberFormat. Defaults to `'zh-CN'`. */
  locales?: Intl.LocalesArgument
  /** Text rendered immediately before the formatted number. */
  prefix?: string
  /** Text rendered immediately after the formatted number. */
  suffix?: string
  /** Respect the user's `prefers-reduced-motion: reduce` setting. Defaults to `true`. */
  respectMotionPreference?: boolean
  /** Enable rolling digit animation when supported. Defaults to `true`. */
  animated?: boolean
  /** Fallback text when `value` is NaN or Infinity. Defaults to `'—'`. */
  fallback?: string
  /** Optional animation trend direction (`-1 | 0 | 1`). */
  trend?: -1 | 0 | 1
}

const PRESET_FORMAT: Record<AnimatedNumberPreset, Format> = {
  number: {
    useGrouping: true,
  },
  integer: {
    useGrouping: true,
    maximumFractionDigits: 0,
  },
  cny: {
    style: 'currency',
    currency: 'CNY',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  },
  rmb: {
    style: 'currency',
    currency: 'CNY',
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  },
  percent: {
    style: 'percent',
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  },
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function readPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches
  } catch {
    return false
  }
}

function useSafePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState<boolean>(() => readPrefersReducedMotion())

  React.useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }
    let mq: MediaQueryList
    try {
      mq = window.matchMedia(REDUCED_MOTION_QUERY)
    } catch {
      return
    }
    setReduced(mq.matches)

    const onChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches)
    }

    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }
    if (typeof mq.addListener === 'function') {
      mq.addListener(onChange)
      return () => mq.removeListener(onChange)
    }
    return undefined
  }, [])

  return reduced
}

/**
 * Checks whether the current runtime supports the Web Component + WAAPI features
 * required by `@number-flow/react`. Returns `false` in SSR and jsdom so that
 * `AnimatedNumber` degrades gracefully to formatted static text.
 */
function supportsNumberFlowRuntime(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false
  if (typeof window.customElements === 'undefined') return false
  if (typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') {
    return false
  }
  if (
    typeof CSSStyleSheet === 'undefined' ||
    typeof CSSStyleSheet.prototype.replaceSync !== 'function'
  ) {
    return false
  }
  return true
}

function resolveNumberFormat(
  preset: AnimatedNumberPreset,
  customFormat?: Format,
): Format {
  return customFormat ? { ...PRESET_FORMAT[preset], ...customFormat } : PRESET_FORMAT[preset]
}

function formatStaticNumber(
  value: number,
  locales: Intl.LocalesArgument,
  options: Format,
  prefix?: string,
  suffix?: string,
): string {
  const formatted = new Intl.NumberFormat(locales, options).format(value)
  return `${prefix ?? ''}${formatted}${suffix ?? ''}`
}

/**
 * Animated numeric display built on `@number-flow/react`.
 *
 * - Enables `tabular-nums` by default to prevent horizontal jitter.
 * - Automatically respects `prefers-reduced-motion: reduce`.
 * - Supports CNY/RMB currency, percentage, thousands grouping, and prefix/suffix.
 * - Safely degrades to formatted static text in SSR and jsdom environments.
 */
export function AnimatedNumber({
  value,
  preset = 'number',
  format,
  locales = 'zh-CN',
  prefix,
  suffix,
  respectMotionPreference = true,
  animated = true,
  fallback = '—',
  trend,
  className,
  style,
  ...rest
}: AnimatedNumberProps) {
  const prefersReducedMotion = useSafePrefersReducedMotion()
  const [canUseFlow, setCanUseFlow] = React.useState(false)

  React.useEffect(() => {
    setCanUseFlow(supportsNumberFlowRuntime())
  }, [])

  const resolvedFormat = React.useMemo(
    () => resolveNumberFormat(preset, format),
    [preset, format],
  )

  const reducedByPreference = respectMotionPreference && prefersReducedMotion
  const shouldAnimate = animated && !reducedByPreference
  const tabularStyle: React.CSSProperties = {
    fontVariantNumeric: 'tabular-nums',
    ...style,
  }
  const mergedClassName = cn('sw-animated-number tabular-nums', className)

  if (!Number.isFinite(value)) {
    return (
      <span
        {...rest}
        data-slot="animated-number"
        data-mode="fallback"
        data-reduced-motion={reducedByPreference ? 'true' : 'false'}
        className={mergedClassName}
        style={tabularStyle}
      >
        {fallback}
      </span>
    )
  }

  if (!canUseFlow || !shouldAnimate) {
    return (
      <span
        {...rest}
        data-slot="animated-number"
        data-mode="static"
        data-reduced-motion={reducedByPreference ? 'true' : 'false'}
        className={mergedClassName}
        style={tabularStyle}
      >
        {formatStaticNumber(value, locales, resolvedFormat, prefix, suffix)}
      </span>
    )
  }

  return (
    <NumberFlow
      {...(rest as React.HTMLAttributes<HTMLElement>)}
      value={value}
      locales={locales}
      format={resolvedFormat}
      prefix={prefix}
      suffix={suffix}
      trend={trend}
      animated={shouldAnimate}
      respectMotionPreference={respectMotionPreference}
      data-slot="animated-number"
      data-mode="flow"
      data-reduced-motion="false"
      className={mergedClassName}
      style={tabularStyle}
    />
  )
}
