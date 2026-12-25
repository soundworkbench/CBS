// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ANNOTATIONS_STORAGE_KEY,
  formatAnnotationsMarkdown,
  mergeImportedAnnotations,
  type ShowcaseAnnotation,
} from '../lab/Annotations'
import { DesignShowcaseView } from '../src/showcase'

beforeEach(() => {
  window.localStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  history.replaceState(null, '', '/')
})

function mockOverlayRect(overlay: HTMLElement) {
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 1000,
    bottom: 500,
    width: 1000,
    height: 500,
    toJSON: () => ({}),
  })
}

describe('DesignShowcaseView annotations', () => {
  it('toggles annotation mode via button, C shortcut, and Esc, while ignoring C inside editable fields', () => {
    render(<DesignShowcaseView initialTab="foundation" />)

    const toggleBtn = screen.getByRole('button', { name: '开启批注 (C)' })
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByRole('dialog')).toBeNull()

    // Pressing C on body activates annotation mode and shows banner
    fireEvent.keyDown(document.body, { key: 'c' })
    expect(screen.getByRole('button', { name: '退出批注 (Esc)' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(/批注模式已开启/)).toBeTruthy()
    expect(screen.getByTestId('annotation-overlay').dataset.annotating).toBe('true')

    // Pressing Esc exits annotation mode
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByRole('button', { name: '开启批注 (C)' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.queryByText(/批注模式已开启/)).toBeNull()
    expect(screen.getByTestId('annotation-overlay').dataset.annotating).toBeUndefined()

    // Pressing C inside input must NOT activate annotation mode
    const searchInput = screen.getByRole('combobox', { name: '筛选组件' })
    fireEvent.keyDown(searchInput, { key: 'c' })
    expect(screen.getByTestId('annotation-overlay').dataset.annotating).toBeUndefined()

    // Pressing C inside contentEditable must NOT activate annotation mode
    const editable = document.createElement('div')
    editable.setAttribute('contenteditable', 'true')
    document.body.appendChild(editable)
    fireEvent.keyDown(editable, { key: 'C' })
    expect(screen.getByTestId('annotation-overlay').dataset.annotating).toBeUndefined()
    editable.remove()
  })

  it('drops numbered pins on canvas click, edits/resolves/deletes pins, and toggles pin visibility', () => {
    render(<DesignShowcaseView initialTab="foundation" />)

    fireEvent.click(screen.getByRole('button', { name: '开启批注 (C)' }))
    const overlay = screen.getByTestId('annotation-overlay')
    mockOverlayRect(overlay)

    // Click at (250, 100) -> (25%, 20%)
    fireEvent.click(overlay, { clientX: 250, clientY: 100 })
    const popover = screen.getByRole('dialog', { name: '新建批注' })
    expect(popover.textContent).toContain('(25%, 20%)')

    fireEvent.click(within(popover).getByRole('button', { name: '视觉' }))
    fireEvent.change(within(popover).getByLabelText('批注内容'), { target: { value: '按钮圆角与卡片对齐' } })
    fireEvent.change(within(popover).getByLabelText('评审人署名'), { target: { value: '林设计师' } })
    fireEvent.click(within(popover).getByRole('button', { name: '保存' }))

    // Pin #1 is created and unresolved badge shows 1
    const pin1 = screen.getByRole('button', { name: /批注 #1（视觉）/ })
    expect(pin1.style.left).toBe('25%')
    expect(pin1.style.top).toBe('20%')
    expect(screen.getByLabelText('未解决 1 条').textContent).toBe('1')

    // Exit annotation mode -> overlay no longer annotating, pin still clickable
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(overlay.dataset.annotating).toBeUndefined()

    // Hide and show pins
    fireEvent.click(screen.getByRole('button', { name: '隐藏插针' }))
    expect(screen.queryByRole('button', { name: /批注 #1/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '显示插针' }))
    expect(screen.getByRole('button', { name: /批注 #1/ })).toBeTruthy()

    // Click existing pin to edit and mark resolved
    fireEvent.click(screen.getByRole('button', { name: /批注 #1/ }))
    const editDialog = screen.getByRole('dialog', { name: '编辑批注 #1' })
    fireEvent.click(within(editDialog).getByRole('button', { name: '已解决' }))

    expect(screen.queryByLabelText(/未解决/)).toBeNull()
    expect(screen.getByRole('button', { name: /批注 #1（视觉，已解决）/ }).dataset.resolved).toBe('true')

    // Reopen pin editor and delete
    fireEvent.click(screen.getByRole('button', { name: /批注 #1/ }))
    fireEvent.click(screen.getByRole('button', { name: '删除批注 #1' }))
    expect(screen.queryByRole('button', { name: /批注 #1/ })).toBeNull()
  })

  it('filters annotations in drawer, navigates across pages to highlight a pin, and persists to localStorage', async () => {
    const seed: ShowcaseAnnotation[] = [
      {
        id: 'ann-1',
        seq: 1,
        page: 'foundation',
        section: '基础控件',
        xPct: 20,
        yPct: 30,
        content: '主按钮字号偏小',
        category: 'visual',
        author: '张三',
        resolved: false,
        createdAt: '2026-12-25T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
      },
      {
        id: 'ann-2',
        seq: 2,
        page: 'metrics',
        section: '各产品线交付量',
        xPct: 60,
        yPct: 40,
        content: '图例与表格标题间距需统一',
        category: 'ux',
        author: '李四',
        resolved: false,
        createdAt: '2026-12-25T00:01:00.000Z',
        updatedAt: '2026-12-25T00:01:00.000Z',
      },
      {
        id: 'ann-3',
        seq: 3,
        page: 'foundation',
        section: '表单输入',
        xPct: 45,
        yPct: 55,
        content: '提示文案已修正',
        category: 'copy',
        author: '王五',
        resolved: true,
        createdAt: '2026-12-25T00:02:00.000Z',
        updatedAt: '2026-12-25T00:02:00.000Z',
      },
    ]
    window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, JSON.stringify(seed))

    render(<DesignShowcaseView initialTab="foundation" />)
    expect(screen.getByLabelText('未解决 2 条').textContent).toBe('2')

    // Open drawer
    fireEvent.click(screen.getByRole('button', { name: /批注清单/ }))
    const drawer = screen.getByRole('dialog', { name: '批注清单' })

    // Default filter: all pages + unresolved -> 2 items (#1 and #2)
    expect(within(drawer).getByText('主按钮字号偏小')).toBeTruthy()
    expect(within(drawer).getByText('图例与表格标题间距需统一')).toBeTruthy()
    expect(within(drawer).queryByText('提示文案已修正')).toBeNull()

    // Switch to current page -> only #1
    fireEvent.click(within(drawer).getByRole('button', { name: '当前页面' }))
    expect(within(drawer).getByText('主按钮字号偏小')).toBeTruthy()
    expect(within(drawer).queryByText('图例与表格标题间距需统一')).toBeNull()

    // Switch to resolved -> only #3
    fireEvent.click(within(drawer).getByRole('button', { name: '已解决' }))
    expect(within(drawer).getByText('提示文案已修正')).toBeTruthy()
    expect(within(drawer).queryByText('主按钮字号偏小')).toBeNull()

    // Switch back to all pages + all statuses and click #2 (metrics) to jump page & highlight pin
    fireEvent.click(within(drawer).getByRole('button', { name: '全部页面' }))
    fireEvent.click(within(drawer).getByRole('button', { name: '全部' }))
    fireEvent.click(within(drawer).getByText('图例与表格标题间距需统一'))

    await waitFor(() => {
      const nav = within(screen.getByRole('navigation', { name: '设计系统' }))
      expect(nav.getByRole('link', { current: 'page' }).textContent).toBe('指标与对比')
    })
    const pin2 = screen.getByRole('button', { name: /^批注 #2/ })
    expect(pin2.dataset.highlighted).toBe('true')
  })

  it('copies structured Markdown, exports JSON, and imports JSON with id deduplication', async () => {
    const seed: ShowcaseAnnotation[] = [
      {
        id: 'ann-existing',
        seq: 1,
        page: 'foundation',
        section: '基础控件',
        xPct: 30,
        yPct: 40,
        content: '保留已有批注',
        category: 'bug',
        author: '评审A',
        resolved: false,
        createdAt: '2026-12-25T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
      },
    ]
    window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, JSON.stringify(seed))

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const createObjectURL = vi.fn(() => 'blob:mock-url')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }))

    render(<DesignShowcaseView initialTab="foundation" />)
    fireEvent.click(screen.getByRole('button', { name: /批注清单/ }))
    const drawer = screen.getByRole('dialog', { name: '批注清单' })

    // Copy Markdown
    fireEvent.click(within(drawer).getByRole('button', { name: '一键复制全部批注' }))
    await waitFor(() => expect(within(drawer).getByText(/已复制全部 1 条批注/)).toBeTruthy())
    expect(writeText).toHaveBeenCalledWith(formatAnnotationsMarkdown(seed))
    expect(writeText.mock.calls[0]?.[0]).toContain('# 设计系统评审批注')
    expect(writeText.mock.calls[0]?.[0]).toContain('**#1 [Bug]**')

    // Export JSON
    fireEvent.click(within(drawer).getByRole('button', { name: '导出 JSON' }))
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url')

    // Import JSON with 1 duplicate id and 1 new id
    const importPayload = {
      version: 1,
      annotations: [
        seed[0],
        {
          id: 'ann-imported',
          seq: 1,
          page: 'standards',
          section: '令牌',
          xPct: 12.5,
          yPct: 68.5,
          content: '新导入的批注',
          category: 'copy',
          author: '评审B',
          resolved: false,
        },
      ],
    }
    const file = {
      name: 'annotations.json',
      text: async () => JSON.stringify(importPayload),
    } as unknown as File
    const input = drawer.querySelector('input[type="file"]') as HTMLInputElement
    fireEvent.change(input, { target: { files: [file] } })

    await waitFor(() => {
      expect(within(drawer).getByText(/已导入 1 条批注，跳过 1 条重复或无效记录/)).toBeTruthy()
    })
    expect(within(drawer).getByText('新导入的批注')).toBeTruthy()
    const stored = JSON.parse(window.localStorage.getItem(ANNOTATIONS_STORAGE_KEY) || '[]') as ShowcaseAnnotation[]
    expect(stored).toHaveLength(2)
    expect(stored.map(item => item.id)).toEqual(['ann-existing', 'ann-imported'])
    expect(stored[1]?.seq).toBe(2)

    // Importing a valid JSON object without an annotations array (e.g. {}) must show an error instead of crashing
    const emptyObjectFile = {
      name: 'empty.json',
      text: async () => '{}',
    } as unknown as File
    fireEvent.change(input, { target: { files: [emptyObjectFile] } })

    await waitFor(() => {
      const feedback = within(drawer).getByText('导入失败：请选择有效的批注 JSON 文件。')
      expect(feedback.dataset.tone).toBe('error')
    })
    expect(within(drawer).getByText('保留已有批注')).toBeTruthy()
    expect(within(drawer).getByText('新导入的批注')).toBeTruthy()
  })

  it('merges imported annotations safely and handles corrupted localStorage without throwing', () => {
    window.localStorage.setItem(ANNOTATIONS_STORAGE_KEY, '{broken json')
    expect(() => render(<DesignShowcaseView initialTab="foundation" />)).not.toThrow()

    const merged = mergeImportedAnnotations([], [
      { id: 'a1', page: 'foundation', content: '第一条', xPct: 10, yPct: 20, category: 'ux' },
      { id: 'a1', page: 'foundation', content: '重复条目', xPct: 10, yPct: 20, category: 'ux' },
      { id: 'bad', page: 'nonexistent', content: '无效页', xPct: 10, yPct: 20 },
    ])
    expect(merged.added).toBe(1)
    expect(merged.skipped).toBe(2)
    expect(merged.merged[0]?.id).toBe('a1')
  })

  it('uses zero literal hex colors in showcase-annotations.css and imports it from showcase.css', () => {
    const showcaseCss = readFileSync(join(__dirname, '../src/showcase.css'), 'utf8')
    const annotationsCss = readFileSync(join(__dirname, '../src/showcase-annotations.css'), 'utf8')
    expect(showcaseCss).toContain('@import "./showcase-annotations.css";')
    expect(annotationsCss).not.toMatch(/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i)
    expect(annotationsCss).toContain('pointer-events: none;')
    expect(annotationsCss).toContain('pointer-events: auto;')
  })
})
