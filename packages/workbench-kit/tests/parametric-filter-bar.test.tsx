// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  ParametricFilterBar,
  countActiveParametricFilters,
  summarizeParametricFilters,
  type ParametricFilterField,
  type ParametricFilterValues,
} from '../src/records'

afterEach(() => {
  cleanup()
})

const sampleFields: ParametricFilterField[] = [
  {
    kind: 'chips',
    key: 'subtype',
    label: '子类型',
    options: ['厚膜', '薄膜', '合金', '高压', '抗硫化'],
    maxVisible: 3,
  },
  {
    kind: 'chips',
    key: 'tolerance',
    label: '精度',
    multiple: false,
    options: [
      { value: '0.1%', label: '±0.1%' },
      { value: '1%', label: '±1%' },
      { value: '5%', label: '±5%' },
    ],
  },
  {
    kind: 'range',
    key: 'resistance',
    label: '阻值',
    defaultUnit: 'kΩ',
    unitOptions: ['Ω', 'kΩ', 'MΩ'],
    min: 0,
  },
  {
    kind: 'range',
    key: 'voltage',
    label: '耐压',
    unit: 'V',
    min: 0,
  },
  {
    kind: 'text',
    key: 'package',
    label: '封装形式',
    placeholder: '如 0402、0603',
  },
]

function Harness({
  initialValue = {},
  defaultExpanded = false,
  onReset,
}: {
  initialValue?: ParametricFilterValues
  defaultExpanded?: boolean
  onReset?: () => void
}) {
  const [value, setValue] = React.useState<ParametricFilterValues>(initialValue)
  return (
    <ParametricFilterBar
      title="动态参数"
      fields={sampleFields}
      value={value}
      onChange={setValue}
      onReset={() => {
        onReset?.()
        setValue({})
      }}
      defaultExpanded={defaultExpanded}
    />
  )
}

it('renders collapsed summary bar by default and toggles expansion', () => {
  render(<Harness />)
  const root = screen.getByRole('group', { name: '动态参数' })
  expect(root.dataset.expanded).toBe('false')
  expect(within(root).getByLabelText('已生效 0 项参数').textContent).toBe('0')
  expect(within(root).getByText('共 5 项可选参数')).toBeTruthy()
  expect(within(root).queryByRole('spinbutton', { name: '阻值最小值' })).toBeNull()

  const toggle = within(root).getByRole('button', { name: '展开筛选' })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(root.dataset.expanded).toBe('true')
  expect(within(root).getByRole('button', { name: '收起筛选' }).getAttribute('aria-expanded')).toBe('true')
  expect(within(root).getByRole('spinbutton', { name: '阻值最小值' })).toBeTruthy()
})

it('handles multi-select chips with maxVisible overflow, single-select chips, range, and text fields', () => {
  const onReset = vi.fn()
  render(<Harness defaultExpanded onReset={onReset} />)
  const root = screen.getByRole('group', { name: '动态参数' })

  // Chips with maxVisible=3 hides 2 options behind "更多 (+2)"
  const subtypeGroup = within(within(root).getByRole('group', { name: '子类型' }))
  expect(subtypeGroup.queryByRole('button', { name: '高压' })).toBeNull()
  fireEvent.click(subtypeGroup.getByRole('button', { name: '更多 (+2)' }))
  fireEvent.click(subtypeGroup.getByRole('button', { name: '高压' }))
  fireEvent.click(subtypeGroup.getByRole('button', { name: '厚膜' }))
  expect(subtypeGroup.getByRole('button', { name: '高压' }).getAttribute('aria-pressed')).toBe('true')
  expect(subtypeGroup.getByRole('button', { name: '厚膜' }).getAttribute('aria-pressed')).toBe('true')
  // Collapsing back keeps selected option beyond maxVisible visible
  fireEvent.click(subtypeGroup.getByRole('button', { name: '收起' }))
  expect(subtypeGroup.getByRole('button', { name: '高压' })).toBeTruthy()

  // Single-select chips
  const tolGroup = within(within(root).getByRole('group', { name: '精度' }))
  fireEvent.click(tolGroup.getByRole('button', { name: '±1%' }))
  expect(tolGroup.getByRole('button', { name: '±1%' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(tolGroup.getByRole('button', { name: '±5%' }))
  expect(tolGroup.getByRole('button', { name: '±1%' }).getAttribute('aria-pressed')).toBe('false')
  expect(tolGroup.getByRole('button', { name: '±5%' }).getAttribute('aria-pressed')).toBe('true')

  // Range with min/max + unit suffix
  fireEvent.change(within(root).getByRole('spinbutton', { name: '阻值最小值' }), { target: { value: '10' } })
  fireEvent.change(within(root).getByRole('spinbutton', { name: '阻值最大值' }), { target: { value: '100' } })
  fireEvent.change(within(root).getByRole('spinbutton', { name: '耐压最小值' }), { target: { value: '25' } })

  // Text keyword field + inline clear
  const pkgInput = within(root).getByRole<HTMLInputElement>('textbox', { name: '封装形式' })
  fireEvent.change(pkgInput, { target: { value: '0603' } })
  expect(pkgInput.value).toBe('0603')

  // Summary bar count and tags
  expect(within(root).getByLabelText('已生效 5 项参数').textContent).toBe('5')
  expect(within(root).getByText('10–100 kΩ')).toBeTruthy()
  expect(within(root).getByText('≥ 25 V')).toBeTruthy()
  expect(within(root).getByText('0603')).toBeTruthy()

  // Remove single filter from summary bar
  fireEvent.click(within(root).getByRole('button', { name: '移除耐压筛选' }))
  expect(within(root).getByLabelText('已生效 4 项参数').textContent).toBe('4')

  // Clear text field inline
  fireEvent.click(within(root).getByRole('button', { name: '清空封装形式' }))
  expect(pkgInput.value).toBe('')
  expect(within(root).getByLabelText('已生效 3 项参数').textContent).toBe('3')

  // Reset all
  fireEvent.click(within(root).getByRole('button', { name: '清空参数' }))
  expect(onReset).toHaveBeenCalledTimes(1)
  expect(within(root).getByLabelText('已生效 0 项参数').textContent).toBe('0')
})

it('summarizes and counts active parametric filters deterministically', () => {
  const values: ParametricFilterValues = {
    subtype: ['厚膜', '薄膜', '合金'],
    resistance: { min: '', max: '47', unit: 'Ω' },
    package: '  0402  ',
  }
  expect(countActiveParametricFilters(sampleFields, values)).toBe(3)
  expect(summarizeParametricFilters(sampleFields, values)).toEqual([
    { key: 'subtype', label: '子类型', summary: '厚膜 等 3 项' },
    { key: 'resistance', label: '阻值', summary: '≤ 47 Ω' },
    { key: 'package', label: '封装形式', summary: '0402' },
  ])
})

it('enforces CBS token radius, hairline framing, range input min-width, and right-aligned AG Grid headers', () => {
  const pfbCss = readFileSync(resolve(__dirname, '../src/parametric-filter-bar.css'), 'utf8')
  expect(pfbCss).toMatch(/\.sw-pfb\s*\{[^}]*box-shadow:\s*none;/s)
  expect(pfbCss).toMatch(/\.sw-pfb\s*\{[^}]*border-block:\s*1px solid var\(--sw-hairline/s)
  expect(pfbCss).toMatch(/\.sw-pfb-chip\s*\{[^}]*border-radius:\s*var\(--sw-radius-control,\s*6px\)/s)
  expect(pfbCss).not.toMatch(/border-radius:\s*999px/)
  expect(pfbCss).toMatch(/\.sw-pfb-range \[data-slot="input"\]\s*\{[^}]*min-width:\s*76px;/s)

  const cvCss = readFileSync(resolve(__dirname, '../src/collection-view.css'), 'utf8')
  expect(cvCss).toMatch(/\.sw-cv-grid \.sw-cv-grid-header-right \.ag-header-cell-comp-wrapper,\s*\.sw-cv-grid \.sw-cv-grid-header-right \.ag-header-cell-label\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*flex-end;[^}]*text-align:\s*right;[^}]*width:\s*100%;/s)
  expect(cvCss).toMatch(/\.sw-cv-grid \.sw-cv-grid-header-right \.ag-header-cell-text\s*\{[^}]*text-align:\s*right;/s)
})
