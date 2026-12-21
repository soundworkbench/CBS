import * as React from 'react'
import type { AgChartInstance, AgChartOptions, AgChartTheme } from 'ag-charts-community'
import { loadProvider } from './provider'
import { cn } from './utils'

export interface WorkbenchChartProps {
  label: string
  options: AgChartOptions
  height?: React.CSSProperties['height']
}

const CHART_TOKEN_VARS = ['--chart-1', '--chart-2', '--chart-3', '--chart-4', '--chart-5'] as const

// Canvas needs resolved colors. A short-lived probe also resolves aliases,
// inherited HSL tokens and the host's system colors.
export function chartTheme(element: HTMLElement): AgChartTheme {
  const style = getComputedStyle(element)
  const mode = element.closest('[data-theme]')?.getAttribute('data-theme')
  const dark = mode === 'dark' || (mode !== 'light' && (style.colorScheme === 'dark' ||
    !!element.closest('.dark') || !!window.matchMedia?.('(prefers-color-scheme: dark)').matches))
  const probe = element.ownerDocument.createElement('span')
  element.appendChild(probe)
  function resolveVar(variable: string, fallback: string) {
    const value = style.getPropertyValue(variable).trim()
    if (!value) return fallback
    probe.style.color = value
    return getComputedStyle(probe).color || value
  }
  const color = (token: string, fallback: string) => resolveVar('--sw-' + token, fallback)
  const accent = color('accent', style.color)
  const background = color('surface', style.backgroundColor)
  const text = color('text', style.color)
  const border = color('border', text)
  const muted = color('muted-text', text)
  // Vary lightness relative to this surface so the ramp follows the brand in both modes.
  const channels = (value: string) => value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? []
  const source = channels(accent)
  function blend(target: string, weight: number) {
    const other = channels(target)
    if (other.length !== 3 || source.length !== 3) return accent
    return 'rgb(' + source.map((n, i) => Math.round(n + (other[i]! - n) * weight)).join(', ') + ')'
  }
  const fills = [accent, blend(background, .38), blend(text, .35), blend(background, .58), blend(text, .6)]
    .map((fallback, i) => resolveVar(CHART_TOKEN_VARS[i]!, fallback))
  probe.remove()
  return {
    baseTheme: dark ? 'ag-default-dark' : 'ag-default',
    params: { accentColor: accent, backgroundColor: background, foregroundColor: text,
      chartBackgroundColor: background, borderColor: border, subtleTextColor: muted, textColor: text },
    palette: { fills, strokes: [...fills] },
  }
}

const Chart = React.lazy(async () => {
  const { ModuleRegistry, AllCommunityModule, AgCharts } = await loadProvider('ag-charts-community')
  ModuleRegistry.registerModules([AllCommunityModule])
  function ChartView({ options }: Pick<WorkbenchChartProps, 'options'>) {
    const container = React.useRef<HTMLDivElement>(null)
    const instance = React.useRef<AgChartInstance>()
    const [failed, setFailed] = React.useState(false)
    React.useEffect(() => {
      const element = container.current!
      let disposed = false
      function refresh() {
        const theme = chartTheme(element)
        if (typeof options.theme === 'object') theme.overrides = options.theme.overrides
        const config: AgChartOptions = { ...options, container: element, theme }
        if (instance.current) {
          instance.current.update(config).then(
            () => { if (!disposed) setFailed(false) },
            () => { if (!disposed) setFailed(true) },
          )
        } else {
          instance.current = AgCharts.create(config)
        }
      }
      refresh()
      const observer = new MutationObserver(refresh)
      for (let node: HTMLElement | null = element.parentElement; node; node = node.parentElement) {
        observer.observe(node, { attributes: true, attributeFilter: ['data-theme', 'class', 'style'] })
      }
      const scheme = window.matchMedia?.('(prefers-color-scheme: dark)')
      scheme?.addEventListener('change', refresh)
      return () => {
        disposed = true
        observer.disconnect()
        scheme?.removeEventListener('change', refresh)
      }
    }, [options])
    React.useEffect(() => () => {
      instance.current?.destroy()
      instance.current = undefined
    }, [])
    return <>
      {failed && <div role="alert">图表更新失败</div>}
      <div ref={container} style={{ width: '100%', height: '100%' }} />
    </>
  }
  return { default: ChartView }
})

export function WorkbenchChart({ label, options, height = 320 }: WorkbenchChartProps) {
  return <div data-slot="chart" role="region" aria-label={label} style={{ height, minWidth: 0 }}>
    <React.Suspense fallback={<div role="status">正在加载图表…</div>}>
      <Chart options={options} />
    </React.Suspense>
  </div>
}

export interface WorkbenchTrendSeries {
  key: string
  label: string
  colorVar?: string
}

export interface WorkbenchTrendDatum {
  label: string
  value?: number
  [key: string]: string | number | undefined
}

export interface WorkbenchTrendChartProps {
  type: 'bar' | 'line'
  label: string
  data: readonly WorkbenchTrendDatum[]
  series?: readonly WorkbenchTrendSeries[]
  /** Ascending grid values covering the data and zero. Invalid scales fall back to auto. */
  yTicks?: readonly number[]
  height?: number
  emptyMessage?: React.ReactNode
  formatValue?: (value: number) => string
  className?: string
}

function defaultFormatValue(value: number): string {
  if (!Number.isFinite(value)) return '0'
  return Number.isInteger(value) ? String(value) : value.toFixed(1)
}

function numericDatumValue(datum: WorkbenchTrendDatum, key: string): number {
  const raw = datum[key]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0
}

function seriesToken(colorVar: string | undefined, index: number): string {
  if (colorVar && /^--[a-zA-Z0-9-]+$/.test(colorVar)) return colorVar
  return CHART_TOKEN_VARS[index % CHART_TOKEN_VARS.length]!
}

export function WorkbenchTrendChart({
  type,
  label,
  data,
  series,
  height = 220,
  yTicks,
  emptyMessage = '暂无数据',
  formatValue = defaultFormatValue,
  className,
}: WorkbenchTrendChartProps) {
  const [activeIndex, setActiveIndex] = React.useState<number | null>(null)
  const resolvedSeries = React.useMemo(
    () =>
      (series && series.length > 0 ? series : [{ key: 'value', label, colorVar: '--chart-1' }]).map((item, idx) => ({
        key: item.key,
        label: item.label,
        token: seriesToken(item.colorVar, idx),
      })),
    [series, label],
  )

  if (!data.length) {
    return (
      <div
        data-slot="trend-chart"
        data-chart-type={type}
        role="region"
        aria-label={label}
        className={cn('sw-trend-chart', className)}
      >
        <div className="sw-trend-chart-empty" data-slot="chart-empty" role="status" style={{ height }}>
          {emptyMessage}
        </div>
      </div>
    )
  }

  const viewWidth = 640
  const viewHeight = Math.max(140, height)
  const margin = { top: 16, right: 16, bottom: 32, left: 44 }
  const plotWidth = viewWidth - margin.left - margin.right
  const plotHeight = viewHeight - margin.top - margin.bottom

  let maxVal = 0
  let minVal = 0
  for (const datum of data) {
    for (const s of resolvedSeries) {
      const v = numericDatumValue(datum, s.key)
      if (v > maxVal) maxVal = v
      if (v < minVal) minVal = v
    }
  }
  const scale = yTicks && yTicks.length >= 2 && yTicks[0]! <= minVal && yTicks[yTicks.length - 1]! >= maxVal
    && yTicks.every((tick, i) => Number.isFinite(tick) && (!i || tick > yTicks[i - 1]!)) ? yTicks : undefined
  const upperBound = scale ? scale[scale.length - 1]! : maxVal <= 0 && minVal >= 0 ? 1 : maxVal * 1.1
  const lowerBound = scale ? scale[0]! : minVal < 0 ? minVal * 1.1 : 0
  const range = Math.max(1e-6, upperBound - lowerBound)

  const yFor = (val: number) => margin.top + plotHeight - ((val - lowerBound) / range) * plotHeight
  const baselineY = yFor(0)
  const tickCount = 4
  const ticks = scale ?? Array.from({ length: tickCount + 1 }, (_, i) => lowerBound + (range * i) / tickCount)
  const slotWidth = plotWidth / Math.max(1, data.length)
  const xCenterFor = (index: number) =>
    type === 'line' && data.length > 1
      ? margin.left + (plotWidth * index) / (data.length - 1)
      : margin.left + slotWidth * index + slotWidth / 2

  const activeDatum = activeIndex !== null ? data[activeIndex] : undefined

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      setActiveIndex(null)
    }
  }

  return (
    <div
      data-slot="trend-chart"
      data-chart-type={type}
      role="region"
      aria-label={label}
      className={cn('sw-trend-chart', className)}
      onMouseLeave={() => setActiveIndex(null)}
      onKeyDown={handleKeyDown}
    >
      {resolvedSeries.length > 1 && (
        <div className="sw-trend-chart-legend" data-slot="chart-legend">
          {resolvedSeries.map((s) => (
            <span key={s.key} className="sw-trend-chart-legend-item">
              <span className="sw-trend-chart-swatch" style={{ backgroundColor: `var(${s.token})` }} aria-hidden="true" />
              <span>{s.label}</span>
            </span>
          ))}
        </div>
      )}
      <div className="sw-trend-chart-canvas" style={{ height }}>
        <svg
          className="sw-trend-chart-svg"
          viewBox={`0 0 ${viewWidth} ${viewHeight}`}
          role="img"
          aria-label={label}
          preserveAspectRatio="none"
        >
          {/* Horizontal gridlines & Y-axis ticks */}
          <g data-slot="chart-grid" aria-hidden="true">
            {ticks.map((tick, idx) => {
              const y = yFor(tick)
              return (
                <g key={idx}>
                  <line
                    x1={margin.left}
                    x2={viewWidth - margin.right}
                    y1={y}
                    y2={y}
                    stroke="var(--border, var(--sw-border))"
                    strokeDasharray={idx === 0 ? undefined : '3 3'}
                    strokeWidth="1"
                  />
                  <text
                    x={margin.left - 8}
                    y={y + 4}
                    textAnchor="end"
                    fontSize="11"
                    fill="var(--muted-foreground, var(--sw-muted-text))"
                  >
                    {formatValue(tick)}
                  </text>
                </g>
              )
            })}
          </g>

          {/* Bars or Lines */}
          {type === 'bar' ? (
            <g data-slot="chart-bars">
              {data.map((datum, dIdx) => {
                const groupWidth = Math.min(slotWidth * 0.72, 48 * resolvedSeries.length)
                const barGap = resolvedSeries.length > 1 ? 3 : 0
                const barWidth = Math.max(4, (groupWidth - barGap * (resolvedSeries.length - 1)) / resolvedSeries.length)
                const groupStart = margin.left + slotWidth * dIdx + (slotWidth - groupWidth) / 2
                const summary = resolvedSeries
                  .map((s) => `${s.label}: ${formatValue(numericDatumValue(datum, s.key))}`)
                  .join(', ')
                return (
                  <g
                    key={datum.label + ':' + dIdx}
                    className="sw-trend-chart-hit"
                    tabIndex={0}
                    role="graphics-symbol"
                    aria-label={`${datum.label} (${summary})`}
                    data-active={activeIndex === dIdx ? 'true' : undefined}
                    onMouseEnter={() => setActiveIndex(dIdx)}
                    onFocus={() => setActiveIndex(dIdx)}
                    onBlur={() => setActiveIndex((prev) => (prev === dIdx ? null : prev))}
                  >
                    {resolvedSeries.map((s, sIdx) => {
                      const val = numericDatumValue(datum, s.key)
                      const yVal = yFor(val)
                      const rectY = Math.min(yVal, baselineY)
                      const rectH = Math.max(2, Math.abs(baselineY - yVal))
                      const rectX = groupStart + sIdx * (barWidth + barGap)
                      return (
                        <rect
                          key={s.key}
                          data-slot="chart-bar"
                          data-series={s.key}
                          x={rectX}
                          y={rectY}
                          width={barWidth}
                          height={rectH}
                          rx={4}
                          fill={`var(${s.token})`}
                          opacity={activeIndex === null || activeIndex === dIdx ? 1 : 0.45}
                        />
                      )
                    })}
                  </g>
                )
              })}
            </g>
          ) : (
            <g data-slot="chart-lines">
              {resolvedSeries.map((s) => {
                const points = data
                  .map((datum, dIdx) => `${xCenterFor(dIdx)},${yFor(numericDatumValue(datum, s.key))}`)
                  .join(' ')
                return (
                  <polyline
                    key={s.key}
                    data-slot="chart-line"
                    data-series={s.key}
                    fill="none"
                    stroke={`var(${s.token})`}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={points}
                  />
                )
              })}
              {data.map((datum, dIdx) => {
                const cx = xCenterFor(dIdx)
                const summary = resolvedSeries
                  .map((s) => `${s.label}: ${formatValue(numericDatumValue(datum, s.key))}`)
                  .join(', ')
                return (
                  <g
                    key={datum.label + ':' + dIdx}
                    className="sw-trend-chart-hit"
                    tabIndex={0}
                    role="graphics-symbol"
                    aria-label={`${datum.label} (${summary})`}
                    data-active={activeIndex === dIdx ? 'true' : undefined}
                    onMouseEnter={() => setActiveIndex(dIdx)}
                    onFocus={() => setActiveIndex(dIdx)}
                    onBlur={() => setActiveIndex((prev) => (prev === dIdx ? null : prev))}
                  >
                    {activeIndex === dIdx && (
                      <line
                        x1={cx}
                        x2={cx}
                        y1={margin.top}
                        y2={viewHeight - margin.bottom}
                        stroke="var(--border, var(--sw-border))"
                        strokeDasharray="2 2"
                        strokeWidth="1"
                      />
                    )}
                    {resolvedSeries.map((s) => {
                      const cy = yFor(numericDatumValue(datum, s.key))
                      return (
                        <circle
                          key={s.key}
                          data-slot="chart-point"
                          data-series={s.key}
                          cx={cx}
                          cy={cy}
                          r={activeIndex === dIdx ? 5 : 3.5}
                          fill={`var(${s.token})`}
                          stroke="var(--card, var(--sw-surface))"
                          strokeWidth="1.5"
                        />
                      )
                    })}
                  </g>
                )
              })}
            </g>
          )}

          {/* X-axis category labels */}
          <g data-slot="chart-x-axis" aria-hidden="true">
            {data.map((datum, dIdx) => (
              <text
                key={datum.label + ':' + dIdx}
                x={xCenterFor(dIdx)}
                y={viewHeight - 10}
                textAnchor="middle"
                fontSize="11"
                fill="var(--muted-foreground, var(--sw-muted-text))"
              >
                {datum.label}
              </text>
            ))}
          </g>
        </svg>

        {activeDatum && (
          <div className="sw-trend-chart-tooltip" data-slot="chart-tooltip" role="tooltip">
            <div className="sw-trend-chart-tooltip-title">{activeDatum.label}</div>
            {resolvedSeries.map((s) => (
              <div key={s.key} className="sw-trend-chart-tooltip-row">
                <span className="sw-trend-chart-tooltip-label">
                  <span className="sw-trend-chart-swatch" style={{ backgroundColor: `var(${s.token})` }} aria-hidden="true" />
                  <span>{s.label}</span>
                </span>
                <span className="sw-trend-chart-tooltip-value">
                  {formatValue(numericDatumValue(activeDatum, s.key))}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
