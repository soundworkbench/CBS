// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as mainIndex from '../src/index'
import { FileDropzone, FileDropzoneErrorCode } from '../src/upload'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function createDropData(files: File[]) {
  return {
    dataTransfer: {
      files,
      items: files.map((file) => ({
        kind: 'file',
        type: file.type,
        getAsFile: () => file,
      })),
      types: ['Files'],
    },
  }
}

describe('FileDropzone (./upload)', () => {
  it('stays isolated from the main barrel entry and documents server-side file header verification', () => {
    expect('FileDropzone' in mainIndex).toBe(false)
    const source = readFileSync(resolve(__dirname, '../src/upload.tsx'), 'utf8')
    expect(source).toContain('仅校验文件扩展名')
    expect(source).toContain('Magic Bytes')
    expect(source).toContain('rgb(36, 28, 115)')
  })

  it('accepts valid files and switches to CBS 2.0 deep purple feedback while dragging', async () => {
    const onAccepted = vi.fn()
    const onRejected = vi.fn()
    render(
      <FileDropzone
        accept={{ 'application/pdf': ['.pdf'] }}
        maxSize={1024}
        maxFiles={2}
        onFilesAccepted={onAccepted}
        onFilesRejected={onRejected}
      />,
    )

    const zone = document.querySelector<HTMLElement>('[data-slot="file-dropzone"]')!
    const pdf = new File(['hello'], '报价单.pdf', { type: 'application/pdf' })

    fireEvent.dragEnter(zone, createDropData([pdf]))
    await waitFor(() => {
      expect(zone.getAttribute('data-drag-active')).toBe('true')
    })
    expect(zone.style.borderColor.toLowerCase()).toMatch(/(#241c73|rgb\(36,\s*28,\s*115\))/)
    expect(zone.style.backgroundColor).toContain('rgba(36, 28, 115, 0.05)')

    fireEvent.drop(zone, createDropData([pdf]))
    await waitFor(() => {
      expect(onAccepted).toHaveBeenCalledTimes(1)
    })
    expect(onAccepted).toHaveBeenCalledWith([pdf])
    expect(onRejected).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('rejects invalid file types and oversized files with clear Chinese error messages', async () => {
    const onAccepted = vi.fn()
    const onRejected = vi.fn()
    render(
      <FileDropzone
        accept={{ 'application/pdf': ['.pdf'] }}
        maxSize={4}
        onFilesAccepted={onAccepted}
        onFilesRejected={onRejected}
      />,
    )

    const zone = document.querySelector<HTMLElement>('[data-slot="file-dropzone"]')!
    const csv = new File(['a'], '数据.csv', { type: 'text/csv' })
    fireEvent.drop(zone, createDropData([csv]))

    await waitFor(() => {
      expect(onRejected).toHaveBeenCalledTimes(1)
    })
    expect(onAccepted).not.toHaveBeenCalled()
    expect(onRejected.mock.calls[0]?.[0]?.[0]?.codes).toContain(
      FileDropzoneErrorCode.FileInvalidType,
    )
    expect(screen.getByRole('alert').textContent).toContain('数据.csv')
    expect(screen.getByRole('alert').textContent).toContain('文件类型不支持')

    const largePdf = new File(['123456'], '超大图纸.pdf', { type: 'application/pdf' })
    fireEvent.drop(zone, createDropData([largePdf]))

    await waitFor(() => {
      expect(onRejected).toHaveBeenCalledTimes(2)
    })
    expect(onRejected.mock.calls[1]?.[0]?.[0]?.codes).toContain(
      FileDropzoneErrorCode.FileTooLarge,
    )
    expect(screen.getByRole('alert').textContent).toContain('超大图纸.pdf')
    expect(screen.getByRole('alert').textContent).toContain('超过大小限制')
  })

  it('rejects drops exceeding maxFiles including cumulative currentCount and honors disabled state', async () => {
    const onAccepted = vi.fn()
    const onRejected = vi.fn()
    const { rerender } = render(
      <FileDropzone
        maxFiles={2}
        currentCount={1}
        onFilesAccepted={onAccepted}
        onFilesRejected={onRejected}
      />,
    )

    const zone = document.querySelector<HTMLElement>('[data-slot="file-dropzone"]')!
    const f1 = new File(['a'], 'a.txt', { type: 'text/plain' })
    const f2 = new File(['b'], 'b.txt', { type: 'text/plain' })

    fireEvent.drop(zone, createDropData([f1, f2]))
    await waitFor(() => {
      expect(onRejected).toHaveBeenCalledTimes(1)
    })
    expect(onAccepted).not.toHaveBeenCalled()
    expect(onRejected.mock.calls[0]?.[0]?.[0]?.codes).toContain(
      FileDropzoneErrorCode.TooManyFiles,
    )
    expect(screen.getByRole('alert').textContent).toContain('最多上传 2 个文件')
    expect(screen.getByRole('alert').textContent).toContain('当前已选 1 个')

    rerender(
      <FileDropzone
        maxFiles={2}
        disabled
        onFilesAccepted={onAccepted}
        onFilesRejected={onRejected}
      />,
    )
    expect(zone.getAttribute('data-disabled')).toBe('true')
    const input = screen.getByLabelText<HTMLInputElement>('上传文件')
    expect(input.disabled).toBe(true)
  })
})
