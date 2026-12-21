// @vitest-environment jsdom
import * as React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  EncryptedFallbackCard,
  StatusPill,
  UnifiedPreviewDrawer,
  ViewModeToggle,
  VisualDiffViewer,
  VisualThumbnailCard,
  VisualThumbnailGrid,
  VisualThumbnailList,
  type VisualAssetItem,
} from '../src'
import * as patterns from '../src/patterns'

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  HTMLElement.prototype.hasPointerCapture = () => false
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('exports all visual primitives identically from root and patterns entrypoints', () => {
  expect(patterns.ViewModeToggle).toBe(ViewModeToggle)
  expect(patterns.VisualThumbnailCard).toBe(VisualThumbnailCard)
  expect(patterns.VisualThumbnailGrid).toBe(VisualThumbnailGrid)
  expect(patterns.VisualThumbnailList).toBe(VisualThumbnailList)
  expect(patterns.UnifiedPreviewDrawer).toBe(UnifiedPreviewDrawer)
  expect(patterns.VisualDiffViewer).toBe(VisualDiffViewer)
  expect(patterns.EncryptedFallbackCard).toBe(EncryptedFallbackCard)
})

it('switches ViewModeToggle via pointer and keyboard without redundant visible labels', async () => {
  const user = userEvent.setup()
  const onChange = vi.fn()

  function Harness() {
    const [mode, setMode] = React.useState<'list' | 'grid'>('list')
    return (
      <ViewModeToggle
        value={mode}
        aria-label="资产视图切换"
        onChange={next => {
          setMode(next)
          onChange(next)
        }}
      />
    )
  }

  render(<Harness />)
  const group = screen.getByRole('radiogroup', { name: '资产视图切换' })
  expect(group.dataset.value).toBe('list')

  const listBtn = screen.getByRole('radio', { name: '列表视图' })
  const gridBtn = screen.getByRole('radio', { name: '网格视图' })
  expect(listBtn.textContent?.trim()).toBe('')
  expect(gridBtn.textContent?.trim()).toBe('')
  expect(listBtn.getAttribute('aria-checked')).toBe('true')
  expect(gridBtn.getAttribute('aria-checked')).toBe('false')

  // Keyboard ArrowRight switches to grid and moves focus
  listBtn.focus()
  await user.keyboard('{ArrowRight}')
  expect(onChange).toHaveBeenLastCalledWith('grid')
  expect(gridBtn.getAttribute('aria-checked')).toBe('true')
  expect(document.activeElement).toBe(gridBtn)

  // Keyboard ArrowLeft switches back to list
  await user.keyboard('{ArrowLeft}')
  expect(onChange).toHaveBeenLastCalledWith('list')
  expect(listBtn.getAttribute('aria-checked')).toBe('true')

  // Click switches to grid
  await user.click(gridBtn)
  expect(onChange).toHaveBeenLastCalledWith('grid')
})

it('renders VisualThumbnailGrid and VisualThumbnailList with broken-image, missing-image, encrypted fallback and selection isolation', async () => {
  const user = userEvent.setup()
  const onOpenPreview = vi.fn()
  const onToggleSelect = vi.fn()

  const items: VisualAssetItem[] = [
    {
      id: 'asset-img',
      title: '声学腔体剖面图',
      subtitle: 'Rev B · 2400x1800',
      assetKind: 'image',
      thumbnailUrl: '/assets/cavity.png',
      statusLabel: '已发布',
      statusTone: 'ok',
      metaFields: [
        { label: '版本', value: 'v2.1' },
        { label: '大小', value: '4.2 MB' },
      ],
    },
    {
      id: 'asset-cad',
      title: '散热壳体装配模型',
      assetKind: 'cad',
      thumbnailUrl: null,
      statusLabel: '评审中',
      statusTone: 'info',
    },
    {
      id: 'asset-enc',
      title: '受控工艺图纸',
      assetKind: 'pdf',
      isEncrypted: true,
    },
    {
      id: 'asset-unavail',
      title: '原始采集波形包',
      assetKind: 'audio',
      previewUnavailable: true,
    },
  ]

  const { rerender, container } = render(
    <VisualThumbnailGrid
      items={items}
      selectedIds={['asset-img']}
      aspectRatio="16/10"
      onOpenPreview={onOpenPreview}
      onToggleSelect={onToggleSelect}
    />,
  )

  expect(container.querySelector('[data-slot="visual-thumbnail-grid"]')).toBeTruthy()
  const img = screen.getByRole('img', { name: '声学腔体剖面图' })
  expect(img.getAttribute('src')).toBe('/assets/cavity.png')

  // Broken image gracefully degrades to placeholder without broken img tag
  fireEvent.error(img)
  expect(screen.queryByRole('img', { name: '声学腔体剖面图' })).toBeNull()
  expect(container.querySelector('[data-asset-id="asset-img"] [data-slot="visual-thumbnail-placeholder"]')).toBeTruthy()

  // Missing thumbnail renders clean asset-kind placeholder
  const cadCard = container.querySelector('[data-asset-id="asset-cad"]')!
  expect(cadCard.querySelector('[data-slot="visual-thumbnail-placeholder"]')?.textContent).toContain('CAD')

  // Encrypted and unavailable assets render compact EncryptedFallbackCard
  const encFallback = container.querySelector('[data-asset-id="asset-enc"] [data-slot="encrypted-fallback-card"]') as HTMLElement
  expect(encFallback).toBeTruthy()
  expect(encFallback.dataset.state).toBe('encrypted')
  expect(encFallback.dataset.compact).toBe('true')

  const unavailFallback = container.querySelector('[data-asset-id="asset-unavail"] [data-slot="encrypted-fallback-card"]') as HTMLElement
  expect(unavailFallback.dataset.state).toBe('unavailable')

  // Selection checkbox does not trigger onOpenPreview
  const selectBtn = screen.getByRole('checkbox', { name: '选择 声学腔体剖面图' })
  expect(selectBtn.getAttribute('aria-checked')).toBe('true')
  await user.click(selectBtn)
  expect(onToggleSelect).toHaveBeenCalledWith('asset-img', false)
  expect(onOpenPreview).not.toHaveBeenCalled()

  // Clicking card trigger opens preview with the item
  const trigger = container.querySelector('[data-asset-id="asset-cad"] [data-slot="visual-thumbnail-trigger"]') as HTMLElement
  await user.click(trigger)
  expect(onOpenPreview).toHaveBeenCalledWith(items[1])

  // Renders cleanly in list mode
  rerender(
    <VisualThumbnailList
      items={items}
      selectedIds={new Set(['asset-cad'])}
      onOpenPreview={onOpenPreview}
      onToggleSelect={onToggleSelect}
    />,
  )
  expect(container.querySelector('[data-slot="visual-thumbnail-list"]')).toBeTruthy()
  const listCard = container.querySelector('[data-asset-id="asset-cad"]') as HTMLElement
  expect(listCard.dataset.viewMode).toBe('list')
  expect(listCard.dataset.selected).toBe('true')
})

it('renders UnifiedPreviewDrawer with Plan B chrome, image zoom, safe PDF iframe, domain slots, and encrypted fallback', async () => {
  const user = userEvent.setup()
  const onOpenChange = vi.fn()
  const onOpenFullDetail = vi.fn((event: React.MouseEvent<HTMLElement>) => event.preventDefault())
  const onDownload = vi.fn()
  const onRequestAccess = vi.fn()

  const { rerender } = render(
    <UnifiedPreviewDrawer
      open
      onOpenChange={onOpenChange}
      code="AST-042"
      status={<StatusPill tone="ok">已归档</StatusPill>}
      title="主壳体外观渲染图"
      fullDetailHref="/assets/AST-042"
      onOpenFullDetail={onOpenFullDetail}
      assetKind="image"
      src="/api/assets/AST-042/preview.png"
      metaFields={[{ label: '分辨率', value: '3840 x 2160' }]}
    />,
  )

  // Plan B DetailDrawer top chrome verification
  const drawer = document.querySelector('[data-slot="detail-drawer"]') as HTMLElement
  expect(drawer).toBeTruthy()
  expect(drawer.querySelector('[data-slot="detail-drawer-code"]')?.textContent).toBe('AST-042')
  const fullLink = drawer.querySelector('[data-slot="detail-drawer-full-link"]') as HTMLAnchorElement
  expect(fullLink.textContent).toContain('完整详情')
  expect(drawer.querySelector('[data-slot="detail-drawer-divider"]')).toBeTruthy()
  expect(drawer.querySelector('[data-slot="detail-drawer-close"]')).toBeTruthy()
  await user.click(fullLink)
  expect(onOpenFullDetail).toHaveBeenCalledOnce()

  // Image zoom controls
  expect(drawer.querySelector('[data-slot="unified-preview-zoom"]')?.textContent).toBe('100%')
  await user.click(screen.getByRole('button', { name: '放大' }))
  expect(drawer.querySelector('[data-slot="unified-preview-zoom"]')?.textContent).toBe('125%')
  await user.click(screen.getByRole('button', { name: '适应容器' }))
  expect(drawer.querySelector('[data-slot="unified-preview-zoom"]')?.textContent).toBe('100%')

  // Safe same-origin PDF iframe
  rerender(
    <UnifiedPreviewDrawer
      open
      onOpenChange={onOpenChange}
      title="设计规格书"
      assetKind="pdf"
      src="/files/spec.pdf"
      onDownload={onDownload}
    />,
  )
  const iframe = document.querySelector('[data-slot="unified-preview-pdf-frame"]') as HTMLIFrameElement
  expect(iframe).toBeTruthy()
  expect(iframe.getAttribute('src')).toBe('/files/spec.pdf')

  // Unsafe external/javascript PDF URL degrades to EncryptedFallbackCard
  rerender(
    <UnifiedPreviewDrawer
      open
      onOpenChange={onOpenChange}
      title="外部文档"
      assetKind="pdf"
      src="javascript:alert(1)"
      onDownload={onDownload}
    />,
  )
  expect(document.querySelector('[data-slot="unified-preview-pdf-frame"]')).toBeNull()
  expect(document.querySelector('[data-slot="encrypted-fallback-card"]')).toBeTruthy()

  // CAD renderCanvas slot
  rerender(
    <UnifiedPreviewDrawer
      open
      onOpenChange={onOpenChange}
      title="STEP 装配体"
      assetKind="cad"
      renderCanvas={() => <div data-testid="step-canvas">3D STEP Viewport</div>}
    />,
  )
  expect(screen.getByTestId('step-canvas').textContent).toBe('3D STEP Viewport')

  // Audio renderMedia slot
  rerender(
    <UnifiedPreviewDrawer
      open
      onOpenChange={onOpenChange}
      title="频响扫频采样"
      assetKind="audio"
      renderMedia={() => <div data-testid="waveform-player">Acoustic Waveform</div>}
    />,
  )
  expect(screen.getByTestId('waveform-player').textContent).toBe('Acoustic Waveform')

  // Encrypted state renders EncryptedFallbackCard with clear human-readable copy (no 403/500 jargon)
  rerender(
    <UnifiedPreviewDrawer
      open
      onOpenChange={onOpenChange}
      title="受控声学测试报告"
      assetKind="pdf"
      src="/files/secret.pdf"
      encrypted
      onDownload={onDownload}
      onRequestAccess={onRequestAccess}
    />,
  )
  const fallback = document.querySelector('[data-slot="encrypted-fallback-card"]') as HTMLElement
  expect(fallback).toBeTruthy()
  expect(fallback.dataset.state).toBe('encrypted')
  expect(fallback.textContent).not.toMatch(/\b403\b|\b500\b/)

  await user.click(screen.getByRole('button', { name: '下载原件' }))
  await user.click(screen.getByRole('button', { name: '申请权限' }))
  expect(onDownload).toHaveBeenCalledOnce()
  expect(onRequestAccess).toHaveBeenCalledOnce()
})

it('switches VisualDiffViewer between side-by-side and split modes with accessible range control', async () => {
  const user = userEvent.setup()
  const onModeChange = vi.fn()
  const onSplitChange = vi.fn()

  render(
    <VisualDiffViewer
      before={{ src: '/diff/rev-a.png', label: 'Rev A' }}
      after={{ src: '/diff/rev-b.png', label: 'Rev B' }}
      onModeChange={onModeChange}
      onSplitChange={onSplitChange}
    />,
  )

  const viewer = document.querySelector('[data-slot="visual-diff-viewer"]') as HTMLElement
  expect(viewer.dataset.mode).toBe('side-by-side')
  expect(document.querySelector('[data-slot="visual-diff-side-by-side"]')).toBeTruthy()
  expect(screen.getByText('Rev A')).toBeTruthy()
  expect(screen.getByText('Rev B')).toBeTruthy()

  // Switch to split mode
  await user.click(screen.getByRole('button', { name: '滑块卷帘' }))
  expect(onModeChange).toHaveBeenCalledWith('split')
  expect(viewer.dataset.mode).toBe('split')

  const slider = screen.getByRole('slider', { name: '调整视觉对比分割位置' }) as HTMLInputElement
  expect(slider.value).toBe('50')

  fireEvent.change(slider, { target: { value: '72' } })
  expect(onSplitChange).toHaveBeenCalledWith(72)
  expect(document.querySelector('[data-slot="visual-diff-percent"]')?.textContent).toBe('72%')

  const overlay = document.querySelector('[data-slot="visual-diff-split-overlay"]') as HTMLElement
  expect(overlay.style.clipPath).toBe('inset(0 28% 0 0)')
  const divider = document.querySelector('[data-slot="visual-diff-divider"]') as HTMLElement
  expect(divider.style.left).toBe('72%')
})

it('renders EncryptedFallbackCard states and enforces semantic CSS tokens without literal hex colors', () => {
  const { rerender } = render(<EncryptedFallbackCard state="processing" />)
  const processingCard = document.querySelector('[data-slot="encrypted-fallback-card"]') as HTMLElement
  expect(processingCard.dataset.state).toBe('processing')
  expect(processingCard.getAttribute('aria-busy')).toBe('true')

  rerender(<EncryptedFallbackCard state="unavailable" />)
  const unavailableCard = document.querySelector('[data-slot="encrypted-fallback-card"]') as HTMLElement
  expect(unavailableCard.dataset.state).toBe('unavailable')
  expect(unavailableCard.textContent).not.toMatch(/\b403\b|\b500\b/)

  const css = readFileSync(path.resolve(__dirname, '../src/composites.css'), 'utf8')
  expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
  expect(css).toMatch(/\.sw-fallback-card\s*\{[^}]*border:\s*1px solid var\(--border/s)
  expect(css).not.toMatch(/\.sw-fallback-card\s*\{[^}]*dashed/s)
})

it('keeps inline status by default and suppresses only duplicate prefixes and nonpositive summaries', () => {
  const item: VisualAssetItem = {
    id: 'instrument', title: 'RD-101 激光测距模块', subtitle: 'RD-101', assetKind: 'image',
    statusLabel: '在售', statusTone: 'ok',
    summaryBadges: [{ label: '在售', count: 0 }, { label: '停产', count: -1 }],
  }
  const { container, rerender } = render(<VisualThumbnailCard {...item} />)
  expect(screen.getByText('在售').closest('[data-slot="visual-thumbnail-content"]')).toBeTruthy()
  expect(screen.getByText('RD-101')).toBeTruthy()
  expect(container.querySelector('[data-slot="visual-thumbnail-summary"]')).toBeNull()

  rerender(<VisualThumbnailCard {...item} hideDuplicateSubtitle statusPlacement="media-corner"
    summaryBadges={[...item.summaryBadges!, { label: '试产', count: 2, tone: 'info' }]} />)
  expect(container.querySelector('[data-slot="visual-thumbnail-subtitle"]')).toBeNull()
  expect(screen.getByText('在售').closest('[data-slot="visual-thumbnail-media"]')).toBeTruthy()
  expect(screen.getByText('试产 2').dataset.tone).toBe('info')
  expect(container.textContent).not.toMatch(/停产|在售 0/)
  rerender(<VisualThumbnailCard {...item} subtitle="激光测距模块" hideDuplicateSubtitle />)
  expect(container.querySelector('[data-slot="visual-thumbnail-subtitle"]')?.textContent).toBe('激光测距模块')
})

it('keeps title and action buttons independent of keyboard and pointer selection', async () => {
  const user = userEvent.setup()
  const select = vi.fn()
  const edit = vi.fn()
  const title = vi.fn()
  render(<VisualThumbnailCard id="module" title="测距仪" assetKind="image" onSelect={select}
    onTitleClick={title} actions={<button type="button" onClick={edit}>编辑</button>} />)
  const trigger = screen.getByRole('button', { name: '打开 测距仪' })
  expect(trigger.querySelector('button')).toBeNull()
  await user.click(screen.getByRole('button', { name: '测距仪' }))
  expect(title).toHaveBeenCalledOnce()
  await user.tab()
  await user.keyboard('{Enter}')
  expect(edit).toHaveBeenCalledOnce()
  expect(select).not.toHaveBeenCalled()
  trigger.focus()
  await user.keyboard('{Enter} ')
  await user.click(screen.getByRole('article'))
  expect(select).toHaveBeenCalledTimes(3)
  expect(select).toHaveBeenLastCalledWith('module')
})
