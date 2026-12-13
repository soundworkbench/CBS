// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkbenchChart, WorkbenchDataGrid, WorkbenchTrendChart, chartTheme } from '../src'
import { loadProvider } from '../src/provider'
import { sharedRuntime } from '../src/runtime'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it('loads only the grid providers, registers Community locally and maps Quartz to host tokens', async () => {
  const withParams = vi.fn((params: object) => params)
  const community = { AllCommunityModule: {}, themeQuartz: { withParams } }
  const grid = vi.fn((props: { localeText: Record<string, string> }) => <span>{props.localeText.noRowsToShow}</span>)
  const load = vi.fn(([id]: string[], loaded: (provider: object) => void) =>
    loaded(id === 'ag-grid-react' ? { AgGridReact: grid } : community))
  vi.stubGlobal('requirejs', load)
  expect(sharedRuntime['@soundworkbench/workbench-kit/grid'].WorkbenchDataGrid).toBe(WorkbenchDataGrid)
  expect(load).not.toHaveBeenCalled()
  render(<WorkbenchDataGrid label="数据" rowData={[]} />)
  expect(await screen.findByText('暂无数据')).toBeTruthy()
  expect(load.mock.calls.map(call => call[0][0])).toEqual(['ag-grid-community', 'ag-grid-react'])
  expect(withParams).toHaveBeenCalledWith(expect.objectContaining({
    backgroundColor: 'var(--sw-surface)', accentColor: 'var(--sw-accent)', browserColorScheme: 'inherit',
  }))
  expect(grid.mock.calls[0]?.[0]).toMatchObject({ modules: [community.AllCommunityModule] })
})

it('builds a palette from --chart-1..5 CSS tokens and falls back cleanly when unset', () => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  node.style.setProperty('--sw-accent', 'rebeccapurple')
  node.style.setProperty('--sw-surface', 'white')
  node.style.setProperty('--sw-text', 'black')
  node.style.setProperty('--chart-1', 'rgb(11, 22, 33)')
  node.style.setProperty('--chart-2', 'rgb(44, 55, 66)')
  const theme = chartTheme(node)
  expect(theme.palette?.fills?.[0]).toBe('rgb(11, 22, 33)')
  expect(theme.palette?.fills?.[1]).toBe('rgb(44, 55, 66)')
  expect(new Set(theme.palette?.fills).size).toBeGreaterThan(2)
  expect(node.childElementCount).toBe(0)
  node.remove()
})

it('renders WorkbenchTrendChart in bar and line modes reading --chart-1..5 tokens with tooltip and empty state', () => {
  const barData = Array.from({ length: 8 }, (_, i) => ({ label: `品类${i + 1}`, value: (i + 1) * 10 }))
  const view = render(<WorkbenchTrendChart type="bar" label="品类分布" data={barData} />)
  expect(screen.getByRole('region', { name: '品类分布' })).toBeTruthy()
  const bars = view.container.querySelectorAll('[data-slot="chart-bar"]')
  expect(bars).toHaveLength(8)
  expect(bars[0]?.getAttribute('fill')).toBe('var(--chart-1)')

  // Hovering/focusing a bar shows tooltip with datum label and formatted value.
  const firstHit = view.container.querySelector('.sw-trend-chart-hit')!
  fireEvent.focus(firstHit)
  const tooltip = screen.getByRole('tooltip')
  expect(tooltip.textContent).toContain('品类1')
  expect(tooltip.textContent).toContain('10')
  fireEvent.keyDown(screen.getByRole('region', { name: '品类分布' }), { key: 'Escape' })
  expect(screen.queryByRole('tooltip')).toBeNull()

  // Multi-series line chart (e.g. 3-point planning trend) reads --chart-1 and --chart-2.
  view.rerender(
    <WorkbenchTrendChart
      type="line"
      label="规划趋势"
      data={[
        { label: 'Q1', planned: 12, actual: 10 },
        { label: 'Q2', planned: 18, actual: 16 },
        { label: 'Q3', planned: 24, actual: 22 },
      ]}
      series={[
        { key: 'planned', label: '目标' },
        { key: 'actual', label: '实际' },
      ]}
    />,
  )
  const lines = view.container.querySelectorAll('[data-slot="chart-line"]')
  expect(lines).toHaveLength(2)
  expect(lines[0]?.getAttribute('stroke')).toBe('var(--chart-1)')
  expect(lines[1]?.getAttribute('stroke')).toBe('var(--chart-2)')
  expect(view.container.querySelectorAll('[data-slot="chart-point"]')).toHaveLength(6)
  expect(view.container.querySelector('[data-slot="chart-legend"]')?.textContent).toContain('目标')

  // Empty state renders accessible status message.
  view.rerender(<WorkbenchTrendChart type="bar" label="空图" data={[]} emptyMessage="暂无趋势数据" />)
  expect(screen.getByRole('status').textContent).toBe('暂无趋势数据')
})

it('updates an existing chart on theme changes and disconnects it on unmount', async () => {
  const instance = { update: vi.fn(async (_: object) => {}), destroy: vi.fn() }
  const create = vi.fn((_: object) => instance)
  const registerModules = vi.fn()
  const provider = { AgCharts: { create }, ModuleRegistry: { registerModules }, AllCommunityModule: [] }
  const load = vi.fn((_: string[], ready: (api: object) => void) => ready(provider))
  vi.stubGlobal('requirejs', load)
  const view = render(<section data-theme="light"><WorkbenchChart label="趋势" options={{ data: [] }} /></section>)
  expect(screen.getByRole('region', { name: '趋势' })).toBeTruthy()
  await waitFor(() => expect(create).toHaveBeenCalledOnce())
  expect(load.mock.calls[0]?.[0]).toEqual(['ag-charts-community'])
  expect(registerModules).toHaveBeenCalledOnce()
  expect(create.mock.calls[0]?.[0]).toMatchObject({ theme: { baseTheme: 'ag-default' } })
  view.container.querySelector('section')!.dataset.theme = 'dark'
  await waitFor(() => expect(instance.update).toHaveBeenCalledWith(expect.objectContaining({
    theme: expect.objectContaining({ baseTheme: 'ag-default-dark' }),
  })))
  expect(create).toHaveBeenCalledOnce()
  view.unmount()
  expect(instance.destroy).toHaveBeenCalledOnce()
})

it('unwraps NocoBase 2.2.57 requirejs namespace objects in loadProvider', async () => {
  const provider = { AgCharts: { create: vi.fn() } }
  const load = vi.fn((_: string[], ready: (api: object) => void) => ready(provider))
  vi.stubGlobal('requirejs', { requirejs: load, require: load, define: { amd: true } })
  await expect(loadProvider('ag-charts-community')).resolves.toBe(provider)
  expect(load).toHaveBeenCalledWith(['ag-charts-community'], expect.any(Function), expect.any(Function))

  const fallbackLoad = vi.fn((_: string[], ready: (api: object) => void) => ready(provider))
  vi.stubGlobal('requirejs', { require: fallbackLoad })
  await expect(loadProvider('ag-charts-community')).resolves.toBe(provider)
  expect(fallbackLoad).toHaveBeenCalledOnce()
})
