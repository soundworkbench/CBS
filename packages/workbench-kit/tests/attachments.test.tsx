// @vitest-environment jsdom
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { AttachmentDropzone, AttachmentList } from '../src'
import * as records from '../src/records'

afterEach(cleanup)

const pdf = new File(['pdf'], '报价.PDF')
const image = new File(['png'], '样图.png', { type: 'image/png' })
const input = () => screen.getByLabelText<HTMLInputElement>('选择附件')
const transfer = (...files: File[]) => ({ dataTransfer: { files, types: ['Files'] } })

it('supports keyboard focus, native picking, repeat selections and controlled counts', async () => {
  expect(AttachmentDropzone).toBe(records.AttachmentDropzone)
  expect(AttachmentList).toBe(records.AttachmentList)
  const user = userEvent.setup()
  const added = vi.fn()
  const { rerender } = render(<AttachmentDropzone maxFiles={2} onFilesAdded={added} />)
  await user.tab()
  expect(document.activeElement).toBe(input())
  await user.upload(input(), pdf)
  await user.upload(input(), pdf)
  expect(added).toHaveBeenCalledTimes(2)
  expect(added).toHaveBeenCalledWith([pdf])
  rerender(<AttachmentDropzone maxFiles={2} currentCount={1} onFilesAdded={added} />)
  await user.upload(input(), [pdf, image])
  expect(added).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('alert').textContent).toContain('最多添加 2 个')
})

it('highlights only file drags and applies size and type checks to the entire batch', () => {
  const added = vi.fn()
  render(<AttachmentDropzone accept=".pdf, image/*, text/plain" maxSizeBytes={3} onFilesAdded={added} />)
  const zone = input().closest('label')!
  fireEvent.dragEnter(zone, { dataTransfer: { types: ['text/plain'] } })
  expect(zone.hasAttribute('data-dragging')).toBe(false)
  fireEvent.dragEnter(zone, transfer(image))
  expect(zone.getAttribute('data-dragging')).toBe('true')
  fireEvent.dragLeave(zone)
  expect(zone.hasAttribute('data-dragging')).toBe(false)
  fireEvent.dragOver(zone, transfer(image))
  expect(zone.getAttribute('data-dragging')).toBe('true')
  fireEvent.drop(zone, transfer(image, new File(['x'], '数据.csv')))
  expect(zone.hasAttribute('data-dragging')).toBe(false)
  expect(screen.getByRole('alert').textContent).toContain('数据.csv')
  expect(input().getAttribute('aria-describedby')).toContain(screen.getByRole('alert').id)
  fireEvent.change(input(), { target: { files: [new File(['1234'], '大文件.pdf')] } })
  expect(screen.getByRole('alert').textContent).toContain('超过 3 B')
  expect(added).not.toHaveBeenCalled()
  const text = new File(['a'], '说明.txt', { type: 'text/plain' })
  fireEvent.drop(zone, transfer(pdf, image, text))
  expect(added).toHaveBeenCalledWith([pdf, image, text])
  expect(screen.queryByRole('alert')).toBeNull()
})

it.each(['disabled', 'readOnly'] as const)('rejects both input and drop while %s', mode => {
  const added = vi.fn()
  render(<AttachmentDropzone {...{ [mode]: true }} onFilesAdded={added} />)
  expect(input().disabled).toBe(true)
  fireEvent.change(input(), { target: { files: [pdf] } })
  expect(fireEvent.drop(input(), transfer(pdf))).toBe(false)
  expect(added).not.toHaveBeenCalled()
})

it('renders status and byte sizes, previews local images and leaves removal to the caller', async () => {
  const remove = vi.fn()
  const items: records.AttachmentItem[] = [
    { id: '1', name: pdf.name, size: 0 },
    { id: '2', name: image.name, size: 1536, status: 'uploading', file: image },
    { id: '3', name: '记录.xlsx', size: 1048576, status: 'error' },
  ]
  const { rerender } = render(<AttachmentList items={items} onRemove={remove} />)
  const list = screen.getByRole('list', { name: '附件列表' })
  for (const value of ['0 B', '1.5 KB', '1 MB', '已就绪', '上传中', '上传失败']) {
    expect(screen.getByText(value)).toBeTruthy()
  }
  await waitFor(() => expect(list.querySelector('img')?.src).toMatch(/^data:image\/png;base64,/))
  fireEvent.click(screen.getByRole('button', { name: '移除 样图.png' }))
  expect(remove).toHaveBeenCalledWith(items[1])
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  rerender(<AttachmentList items={items.slice(0, 1)} />)
  expect(list.querySelector('img')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
  rerender(<AttachmentList items={[]} />)
  expect(screen.queryByRole('list')).toBeNull()
})
