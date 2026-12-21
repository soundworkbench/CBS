// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { FormField, FormSection, FormSummaryAlert, Input } from '../src'
import * as records from '../src/records'

afterEach(cleanup)

it('exposes form components from both entrypoints and labels each control in the section', () => {
  expect(FormSection).toBe(records.FormSection)
  expect(FormField).toBe(records.FormField)
  expect(FormSummaryAlert).toBe(records.FormSummaryAlert)
  render(<FormSection title="基本信息" description="项目资料" columns={2}>
    <FormField label="名称" required><Input /></FormField>
    <FormField label="说明" span={2}><textarea id="notes" /></FormField>
  </FormSection>)
  const section = within(screen.getByRole('region', { name: '基本信息' }))
  expect(section.getByText('项目资料')).toBeTruthy()
  const name = section.getByRole<HTMLInputElement>('textbox', { name: '名称' })
  expect(name.required).toBe(true)
  expect(name.id).toBeTruthy()
  expect(section.getByLabelText('说明').id).toBe('notes')
  expect(section.getByLabelText('说明').closest('[data-span]')?.getAttribute('data-span')).toBe('2')
})

it('merges existing descriptions with hints and removes only the corrected error', () => {
  const field = (error?: string) => <>
    <span id="unit">万元</span>
    <FormField label="金额" htmlFor="amount" hint="填写整数" error={error}>
      <Input aria-describedby="unit" />
    </FormField>
  </>
  const { rerender } = render(field('金额过低'))
  const input = screen.getByLabelText('金额')
  const descriptions = () => input.getAttribute('aria-describedby')?.split(' ').map(id => document.getElementById(id)?.textContent)
  expect(input.id).toBe('amount')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(descriptions()).toEqual(['万元', '填写整数', '金额过低'])
  rerender(field())
  expect(input.getAttribute('aria-invalid')).toBe('false')
  expect(descriptions()).toEqual(['万元', '填写整数'])
  expect(screen.queryByText('金额过低')).toBeNull()
})

it('focuses a field from the keyboard or delegates the selected error without submitting', async () => {
  const user = userEvent.setup()
  const error = { id: 'name', label: '名称', message: '请填写名称' }
  const onErrorClick = vi.fn()
  const submit = vi.fn(event => event.preventDefault())
  const { rerender } = render(<form onSubmit={submit}>
    <FormSummaryAlert title="请修正" errors={[error, { message: '资料不完整' }]} />
    <Input id="name" />
  </form>)
  const alert = within(screen.getByRole('alert'))
  expect(alert.getByText('请修正')).toBeTruthy()
  expect(alert.getAllByRole('button')).toHaveLength(1)
  await user.tab()
  await user.keyboard('{Enter}')
  expect(document.activeElement).toBe(screen.getByRole('textbox'))
  expect(submit).not.toHaveBeenCalled()
  rerender(<FormSummaryAlert errors={[error]} onErrorClick={onErrorClick} />)
  fireEvent.click(screen.getByRole('button'))
  expect(onErrorClick).toHaveBeenCalledWith(error)
  rerender(<FormSummaryAlert errors={[]} />)
  expect(screen.queryByRole('alert')).toBeNull()
})
