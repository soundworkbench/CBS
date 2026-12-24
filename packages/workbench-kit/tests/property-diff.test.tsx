// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FieldDiffList, PropertyGrid } from '../src'
import * as records from '../src/records'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('exports both detail components from records and the package root', () => {
  expect(PropertyGrid).toBe(records.PropertyGrid)
  expect(FieldDiffList).toBe(records.FieldDiffList)
})

it('keeps zero and rich values, substitutes missing values and bounds spans', () => {
  render(<PropertyGrid title="属性" columns={2} items={[
    { label: '数量', value: 0, tabular: true },
    { label: '编号', value: <code>RD-101</code>, mono: true },
    { label: '备注', value: '   ', span: 3 },
    { label: '负责人', value: null, emptyText: '未分配' },
  ]} />)
  const grid = screen.getByRole('region', { name: '属性' })
  expect(grid.dataset.columns).toBe('2')
  expect(within(grid).getAllByRole('term')).toHaveLength(4)
  expect(screen.getByText('0').dataset.tabular).toBe('true')
  expect(screen.getByText('RD-101').parentElement?.dataset.mono).toBe('true')
  expect(screen.getByText('—').closest('[data-span]')?.getAttribute('data-span')).toBe('2')
  expect(screen.getByText('未分配')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
})

it('announces callback success briefly and copies only the requested value', async () => {
  vi.useFakeTimers()
  const onCopy = vi.fn(async (_text: string) => {})
  render(<PropertyGrid onCopy={onCopy} columns={3} items={[
    { label: '编号', value: '项目一', copyText: 'RD-101' },
    { label: '单据', value: '任务书', copyText: 'RD-101-01' },
  ]} />)
  const button = screen.getByRole('button', { name: '复制编号' })
  await act(async () => { fireEvent.click(button) })
  expect(onCopy).toHaveBeenCalledWith('RD-101')
  expect(screen.getByText('已复制').getAttribute('aria-live')).toBe('polite')
  expect(button.dataset.state).toBe('copied')
  act(() => { vi.advanceTimersByTime(2000) })
  expect(screen.queryByText('已复制')).toBeNull()
  expect(button.dataset.state).toBe('idle')
})

it('reports a rejected clipboard write and resets feedback for a different record', async () => {
  const writeText = vi.fn().mockRejectedValueOnce(new Error('Unavailable')).mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const grid = (code: string) => <PropertyGrid columns={1} items={[{ label: '编号', value: code, copyText: code }]} />
  const { rerender } = render(grid('RD-101'))
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('复制失败')).toBeTruthy()
  expect(screen.queryByText('已复制')).toBeNull()
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByText('已复制')).toBeTruthy()
  expect(writeText).toHaveBeenCalledWith('RD-101')
  rerender(grid('RD-102'))
  expect(screen.queryByText('已复制')).toBeNull()
})

it('marks old and new values, identifies additions and removals, and handles empty history', () => {
  const { rerender } = render(<FieldDiffList title="修改记录" actor="验证组" timestamp="06-02 10:30" entries={[
    { field: '量程', before: '30 m', after: '50 m', kind: 'changed' },
    { field: '负责人', before: null, after: '光学组' },
    { field: '备注', before: '待确认', after: '' },
  ]} />)
  const history = within(screen.getByRole('region', { name: '修改记录' }))
  expect(history.getByText('验证组')).toBeTruthy()
  expect(history.getByText('06-02 10:30')).toBeTruthy()
  expect(history.getAllByRole('listitem').map(row => row.dataset.kind)).toEqual(['changed', 'added', 'removed'])
  expect(history.getByText('30 m').tagName).toBe('DEL')
  expect(history.getByText('50 m').tagName).toBe('INS')
  expect(history.getAllByText('—')).toHaveLength(2)
  rerender(<FieldDiffList entries={[]} />)
  expect(screen.getByRole('status').textContent).toBe('暂无字段变更')
  rerender(<FieldDiffList entries={[]} emptyText="暂无记录" />)
  expect(screen.getByRole('status').textContent).toBe('暂无记录')

  const css = readFileSync(path.resolve(__dirname, '../src/records.css'), 'utf8')
  expect(css).toMatch(/\.sw-rc-diffs\s*\{[^}]*font-size:\s*12px;/s)
  expect(css).toMatch(/\.sw-rc-diffs > ul\s*\{[^}]*border-block:\s*0;/s)
  expect(css).toMatch(/\.sw-rc-properties > dl\s*\{[^}]*border-block:\s*0;/s)
})
