// @vitest-environment jsdom
import * as React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { ActivityComposer, InlineEditableTable } from '../src/records'

afterEach(cleanup)

function request() {
  let resolve!: (value?: boolean) => void
  let reject!: (error: Error) => void
  const promise = new Promise<void | boolean>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const outcomes = ['success', 'reject', 'false'] as const

function editCell(commit: () => void | Promise<void | boolean>) {
  render(<InlineEditableTable columns={[{ key: 'note', label: '说明', editable: true }]}
    rows={[{ id: 'A', values: { note: '原值' } }]} onCommitCell={commit} />)
  fireEvent.click(screen.getByText('原值'))
  const input = screen.getByRole<HTMLInputElement>('textbox')
  fireEvent.change(input, { target: { value: '新内容' } })
  return input
}

it('retains a synchronous false result until the user explicitly cancels', () => {
  const input = editCell(vi.fn().mockReturnValue(false))
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(screen.getByRole('alert').textContent).toContain('重试')
  expect(input.value).toBe('新内容')
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.activeElement).toBe(screen.getByText('原值'))
})

it.each(outcomes)('locks the cell until %s and closes only after a successful commit', async outcome => {
  const user = userEvent.setup()
  const first = request()
  const commit = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(true)
  const input = editCell(commit)
  const save = screen.getByRole<HTMLButtonElement>('button', { name: /保存/ })
  await user.click(save)
  expect(input.readOnly).toBe(true)
  expect(save.disabled).toBe(true)
  expect(screen.getByRole('status').textContent).toContain('保存中')
  await user.keyboard('x{Enter}')
  fireEvent.click(save)
  act(() => input.blur())
  expect(screen.getByRole('textbox')).toBe(input)
  expect(input.value).toBe('新内容')
  expect(commit).toHaveBeenCalledOnce()
  expect(commit).toHaveBeenCalledWith('A', 'note', '新内容')

  await act(async () => {
    if (outcome === 'reject') first.reject(new Error('conflict'))
    else first.resolve(outcome === 'false' ? false : undefined)
  })
  expect(screen.queryByRole('status')).toBeNull()
  if (outcome !== 'success') {
    expect(document.activeElement).toBe(input)
    expect(input.readOnly).toBe(false)
    expect(save.disabled).toBe(false)
    expect(input.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
    expect(screen.getByRole('alert').textContent).toContain('重试')
    act(() => input.blur())
    expect(screen.getByRole('textbox')).toBe(input)
    expect(input.value).toBe('新内容')
    await user.click(input)
    await user.keyboard('{Enter}')
    expect(commit).toHaveBeenCalledTimes(2)
    expect(commit).toHaveBeenLastCalledWith('A', 'note', '新内容')
  }
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(document.activeElement).toBe(screen.getByText('原值'))
})

it.each([true, false])('ignores a late result (%s) after Escape and reopening the cell', async result => {
  const first = request()
  const input = editCell(() => first.promise)
  fireEvent.keyDown(input, { key: 'Enter' })
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(screen.queryByRole('textbox')).toBeNull()
  fireEvent.click(screen.getByText('原值'))
  const next = screen.getByRole<HTMLInputElement>('textbox')
  fireEvent.change(next, { target: { value: '另一份草稿' } })
  await act(async () => first.resolve(result))
  expect(document.activeElement).toBe(next)
  expect(next.value).toBe('另一份草稿')
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(outcomes)('keeps the full activity through %s and resets only on success', async outcome => {
  const first = request()
  const submit = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined)
  render(<ActivityComposer actor="验证组" onSubmit={submit} />)
  const kind = screen.getByRole<HTMLButtonElement>('button', { name: '通话纪要' })
  fireEvent.click(kind)
  const editor = screen.getByRole<HTMLTextAreaElement>('textbox', { name: '通话纪要' })
  const owner = screen.getByLabelText<HTMLInputElement>('负责人')
  const followUp = screen.getByLabelText<HTMLInputElement>('下次跟进')
  const text = '  确认需求\n核对交期  '
  const date = '2026-06-18T09:30'
  fireEvent.change(editor, { target: { value: text } })
  fireEvent.change(owner, { target: { value: ' 交付组 ' } })
  fireEvent.change(followUp, { target: { value: date } })
  const save = screen.getByRole<HTMLButtonElement>('button', { name: '保存通话纪要' })
  await userEvent.setup().click(save)
  expect(save.disabled).toBe(true)
  expect(save.textContent).toContain('保存中')
  expect(kind.disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '收起' }).disabled).toBe(true)
  for (const field of [editor, owner, followUp]) expect(field.readOnly).toBe(true)
  expect(editor.value).toBe(text)
  fireEvent.submit(screen.getByRole('form'))
  expect(submit).toHaveBeenCalledOnce()
  const entry = { kind: '通话纪要', content: text.trim(), owner: '交付组', followUpAt: date }
  expect(submit).toHaveBeenCalledWith(expect.objectContaining(entry))

  await act(async () => {
    if (outcome === 'reject') first.reject(new Error('conflict'))
    else first.resolve(outcome === 'success')
  })
  if (outcome !== 'success') {
    expect(document.activeElement).toBe(editor)
    expect(editor.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id)
    expect(screen.getByRole('alert').textContent).toContain('重试')
    expect(kind.getAttribute('aria-pressed')).toBe('true')
    expect(editor.value).toBe(text)
    expect(owner.value).toBe(' 交付组 ')
    expect(followUp.value).toBe(date)
    for (const field of [editor, owner, followUp]) expect(field.readOnly).toBe(false)
    expect(save.disabled).toBe(false)
    await act(async () => { fireEvent.click(save) })
    expect(submit).toHaveBeenCalledTimes(2)
    expect(submit).toHaveBeenLastCalledWith(expect.objectContaining(entry))
  }
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(document.activeElement).toBe(kind)
  fireEvent.click(kind)
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '通话纪要' }).value).toBe('')
  expect(screen.getByLabelText<HTMLInputElement>('负责人').value).toBe('')
  expect(screen.getByLabelText<HTMLInputElement>('下次跟进').value).toBe('')
})
