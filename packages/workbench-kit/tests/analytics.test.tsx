// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkbenchChart, WorkbenchDataGrid, chartTheme } from '../src'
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

it('builds a palette from the local accent and accepts individual series tokens', () => {
  const node = document.createElement('div')
  document.body.appendChild(node)
  node.style.setProperty('--sw-accent', 'rebeccapurple')
  node.style.setProperty('--sw-surface', 'white')
  node.style.setProperty('--sw-text', 'black')
  node.style.setProperty('--sw-chart-2', 'plum')
  const theme = chartTheme(node)
  expect(theme.palette?.fills?.[0]).toBe(theme.params?.accentColor)
  expect(new Set(theme.palette?.fills).size).toBeGreaterThan(2)
  expect(node.childElementCount).toBe(0)
  node.remove()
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
