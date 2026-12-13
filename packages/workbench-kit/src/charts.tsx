import * as React from 'react'
import type { AgChartInstance, AgChartOptions, AgChartTheme } from 'ag-charts-community'
import { loadProvider } from './provider'

export interface WorkbenchChartProps {
  label: string
  options: AgChartOptions
  height?: React.CSSProperties['height']
}

// Canvas needs resolved colors. A short-lived probe also resolves aliases,
// inherited HSL tokens and the host's system colors.
export function chartTheme(element: HTMLElement): AgChartTheme {
  const style = getComputedStyle(element)
  const mode = element.closest('[data-theme]')?.getAttribute('data-theme')
  const dark = mode === 'dark' || (mode !== 'light' && (style.colorScheme === 'dark' ||
    !!element.closest('.dark') || !!window.matchMedia?.('(prefers-color-scheme: dark)').matches))
  const probe = element.ownerDocument.createElement('span')
  element.appendChild(probe)
  function color(token: string, fallback: string) {
    const value = style.getPropertyValue('--sw-' + token).trim()
    if (!value) return fallback
    probe.style.color = value
    return getComputedStyle(probe).color || value
  }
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
    .map((fallback, i) => color('chart-' + (i + 1), fallback))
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
