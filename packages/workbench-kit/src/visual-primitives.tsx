import * as React from 'react'
import {
  Box,
  Check,
  Columns2,
  Download,
  EyeOff,
  File,
  FileText,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { Button } from './controls'
import { DetailDrawer, type DetailDrawerProps } from './interaction-patterns'
import { StatusPill, type StatusPillProps } from './status-pill'
import { cn } from './utils'

/* -------------------------------------------------------------------------- */
/*  EncryptedFallbackCard                                                     */
/* -------------------------------------------------------------------------- */

export type EncryptedFallbackState = 'encrypted' | 'processing' | 'unavailable'

export interface EncryptedFallbackCardProps {
  state: EncryptedFallbackState
  title?: React.ReactNode
  description?: React.ReactNode
  icon?: React.ReactNode
  /** Compact variant omits outer card chrome so it fits inside a thumbnail slot without double borders. */
  compact?: boolean
  onDownload?: () => void
  downloadLabel?: string
  onRequestAccess?: () => void
  requestAccessLabel?: string
  actions?: React.ReactNode
  className?: string
}

const FALLBACK_COPY: Record<EncryptedFallbackState, { title: string; description: string }> = {
  encrypted: {
    title: '受控加密文件，暂无法直接预览',
    description: '该文件受访问安全策略保护。如需查看完整内容，请下载原件或申请查看权限。',
  },
  processing: {
    title: '预览资源正在生成中',
    description: '系统正在后台派生缩略图与预览内容，请稍后刷新查看，或直接下载原件。',
  },
  unavailable: {
    title: '当前文件暂不支持在线预览',
    description: '该文件格式或内容暂时无法在此处直接展示，建议下载原件后使用本地应用打开。',
  },
}

function renderFallbackIcon(state: EncryptedFallbackState, compact: boolean): React.ReactNode {
  const size = compact ? 20 : 24
  if (state === 'encrypted') return <Lock size={size} aria-hidden />
  if (state === 'processing') {
    return <Loader2 size={size} aria-hidden className="sw-fallback-spinner" />
  }
  return <EyeOff size={size} aria-hidden />
}

export function EncryptedFallbackCard({
  state,
  title,
  description,
  icon,
  compact = false,
  onDownload,
  downloadLabel = '下载原件',
  onRequestAccess,
  requestAccessLabel = '申请权限',
  actions,
  className,
}: EncryptedFallbackCardProps) {
  const defaults = FALLBACK_COPY[state]
  const hasActions = Boolean(onDownload || onRequestAccess || actions)

  return (
    <div
      role={state === 'processing' ? 'status' : 'region'}
      aria-busy={state === 'processing' ? 'true' : undefined}
      data-slot="encrypted-fallback-card"
      data-state={state}
      data-compact={compact ? 'true' : undefined}
      className={cn('sw-fallback-card', compact && 'sw-fallback-card-compact', className)}
    >
      <div className="sw-fallback-card-icon" data-slot="encrypted-fallback-icon">
        {icon ?? renderFallbackIcon(state, compact)}
      </div>
      <div className="sw-fallback-card-body">
        <div className="sw-fallback-card-title" data-slot="encrypted-fallback-title">
          {title ?? defaults.title}
        </div>
        {!compact && (
          <p className="sw-fallback-card-description" data-slot="encrypted-fallback-description">
            {description ?? defaults.description}
          </p>
        )}
      </div>
      {!compact && hasActions && (
        <div className="sw-fallback-card-actions" data-slot="encrypted-fallback-actions">
          {onDownload && (
            <Button size="sm" variant="outline" onClick={onDownload}>
              <Download size={14} aria-hidden />
              <span>{downloadLabel}</span>
            </Button>
          )}
          {onRequestAccess && (
            <Button size="sm" variant="default" onClick={onRequestAccess}>
              <ShieldCheck size={14} aria-hidden />
              <span>{requestAccessLabel}</span>
            </Button>
          )}
          {actions}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  ViewModeToggle                                                            */
/* -------------------------------------------------------------------------- */

export type ViewMode = 'list' | 'grid'

export interface ViewModeToggleProps {
  value: ViewMode
  onChange(mode: ViewMode): void
  'aria-label'?: string
  listLabel?: string
  gridLabel?: string
  disabled?: boolean
  className?: string
}

export function ViewModeToggle({
  value,
  onChange,
  'aria-label': ariaLabel = '视图模式切换',
  listLabel = '列表视图',
  gridLabel = '网格视图',
  disabled = false,
  className,
}: ViewModeToggleProps) {
  const listRef = React.useRef<HTMLButtonElement>(null)
  const gridRef = React.useRef<HTMLButtonElement>(null)

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, current: ViewMode) => {
    if (disabled) return
    let next: ViewMode | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      next = current === 'list' ? 'grid' : 'list'
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      next = current === 'grid' ? 'list' : 'grid'
    } else if (event.key === 'Home') {
      next = 'list'
    } else if (event.key === 'End') {
      next = 'grid'
    }
    if (!next) return
    event.preventDefault()
    if (next !== value) {
      onChange(next)
    }
    const target = next === 'list' ? listRef.current : gridRef.current
    target?.focus()
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      data-slot="view-mode-toggle"
      data-value={value}
      className={cn('sw-view-mode-toggle', className)}
    >
      <button
        ref={listRef}
        type="button"
        role="radio"
        aria-checked={value === 'list'}
        aria-label={listLabel}
        title={listLabel}
        tabIndex={value === 'list' ? 0 : -1}
        disabled={disabled}
        data-slot="view-mode-option"
        data-mode="list"
        data-active={value === 'list' ? 'true' : undefined}
        className="sw-view-mode-btn"
        onClick={() => {
          if (value !== 'list') onChange('list')
        }}
        onKeyDown={event => handleKeyDown(event, 'list')}
      >
        <List size={15} aria-hidden />
      </button>
      <button
        ref={gridRef}
        type="button"
        role="radio"
        aria-checked={value === 'grid'}
        aria-label={gridLabel}
        title={gridLabel}
        tabIndex={value === 'grid' ? 0 : -1}
        disabled={disabled}
        data-slot="view-mode-option"
        data-mode="grid"
        data-active={value === 'grid' ? 'true' : undefined}
        className="sw-view-mode-btn"
        onClick={() => {
          if (value !== 'grid') onChange('grid')
        }}
        onKeyDown={event => handleKeyDown(event, 'grid')}
      >
        <LayoutGrid size={15} aria-hidden />
      </button>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  VisualThumbnailCard / VisualThumbnailGrid / VisualThumbnailList           */
/* -------------------------------------------------------------------------- */

export type VisualAssetKind = 'image' | 'pdf' | 'cad' | 'audio' | 'document'

export interface VisualAssetMetaField {
  label: string
  value: React.ReactNode
}

export interface VisualAssetItem {
  id: string
  title: string
  subtitle?: React.ReactNode
  assetKind: VisualAssetKind
  thumbnailUrl?: string | null
  statusLabel?: string
  statusTone?: StatusPillProps['tone']
  statusPlacement?: 'media-corner' | 'inline'
  summaryBadges?: readonly { label: string; count: number; tone?: StatusPillProps['tone'] }[]
  hideDuplicateSubtitle?: boolean
  actions?: React.ReactNode
  onTitleClick?: () => void
  metaFields?: readonly VisualAssetMetaField[]
  isEncrypted?: boolean
  previewUnavailable?: boolean
  isProcessing?: boolean
  selected?: boolean
}

export interface VisualThumbnailCardProps extends VisualAssetItem {
  viewMode?: ViewMode
  aspectRatio?: '4/3' | '16/10'
  onSelect?: (id: string) => void
  onOpenPreview?: (id: string) => void
  onToggleSelect?: (id: string, nextSelected: boolean) => void
  selectLabel?: string
  className?: string
}

const ASSET_KIND_BADGE: Record<VisualAssetKind, string> = {
  image: 'IMG',
  pdf: 'PDF',
  cad: 'CAD',
  audio: 'AUDIO',
  document: 'DOC',
}

function renderAssetPlaceholderIcon(kind: VisualAssetKind): React.ReactNode {
  switch (kind) {
    case 'image':
      return <ImageIcon size={24} aria-hidden />
    case 'pdf':
      return <FileText size={24} aria-hidden />
    case 'cad':
      return <Box size={24} aria-hidden />
    case 'audio':
      return <Volume2 size={24} aria-hidden />
    case 'document':
    default:
      return <File size={24} aria-hidden />
  }
}

export function VisualThumbnailCard({
  id,
  title,
  subtitle,
  assetKind,
  thumbnailUrl,
  statusLabel,
  statusTone = 'neutral',
  statusPlacement = 'inline',
  summaryBadges,
  hideDuplicateSubtitle,
  actions,
  onTitleClick,
  onSelect,
  metaFields,
  isEncrypted = false,
  previewUnavailable = false,
  isProcessing = false,
  selected = false,
  viewMode = 'grid',
  aspectRatio = '4/3',
  onOpenPreview,
  onToggleSelect,
  selectLabel,
  className,
}: VisualThumbnailCardProps) {
  const [imgFailed, setImgFailed] = React.useState(false)

  React.useEffect(() => {
    setImgFailed(false)
  }, [thumbnailUrl])

  const fallbackState: EncryptedFallbackState | null = isEncrypted
    ? 'encrypted'
    : isProcessing
      ? 'processing'
      : previewUnavailable
        ? 'unavailable'
        : null

  const showImage = Boolean(!fallbackState && thumbnailUrl && !imgFailed)

  const open = onSelect ?? onOpenPreview
  const prefix = hideDuplicateSubtitle && typeof subtitle === 'string' ? subtitle.trim() : ''
  const duplicate = Boolean(prefix && title.trimStart().startsWith(prefix))
  const titleContent = duplicate && title.trimStart() !== prefix
    ? <><span translate="no">{prefix}</span>{title.trimStart().slice(prefix.length)}</>
    : title
  const badges = summaryBadges?.filter(({ count }) => count > 0)
  const status = statusLabel != null && (
    <StatusPill tone={statusTone} className="sw-visual-card-status">{statusLabel}</StatusPill>
  )

  const handleSelectClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    onToggleSelect?.(id, !selected)
  }

  return (
    <article
      data-slot="visual-thumbnail-card"
      data-asset-id={id}
      onClick={open ? () => open(id) : undefined}
      data-asset-kind={assetKind}
      data-view-mode={viewMode}
      data-selected={selected ? 'true' : undefined}
      className={cn(
        'sw-visual-card',
        viewMode === 'list' ? 'sw-visual-card-list' : 'sw-visual-card-grid',
        className,
      )}
    >
      {onToggleSelect && (
        <button
          type="button"
          role="checkbox"
          aria-checked={selected}
          aria-label={selectLabel ?? `选择 ${title}`}
          data-slot="visual-thumbnail-select"
          data-checked={selected ? 'true' : undefined}
          className="sw-visual-card-select"
          onClick={handleSelectClick}
        >
          {selected && <Check size={12} aria-hidden />}
        </button>
      )}

      <div className="sw-visual-card-body">
        {open && (
          <button type="button" data-slot="visual-thumbnail-trigger" className="sw-visual-card-trigger"
            aria-label={`${onSelect ? '打开' : '预览'} ${title}`} />
        )}
        <div
          data-slot="visual-thumbnail-media"
          data-aspect={aspectRatio}
          className={cn(
            'sw-visual-card-media',
            aspectRatio === '16/10' ? 'sw-visual-aspect-16-10' : 'sw-visual-aspect-4-3',
          )}
        >
          {fallbackState ? (
            <EncryptedFallbackCard state={fallbackState} compact />
          ) : showImage && thumbnailUrl ? (
            <img
              src={thumbnailUrl}
              alt={title}
              width={aspectRatio === '16/10' ? 320 : 256}
              height={aspectRatio === '16/10' ? 200 : 192}
              loading="lazy"
              className="sw-visual-card-img"
              data-slot="visual-thumbnail-img"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <div className="sw-visual-card-placeholder" data-slot="visual-thumbnail-placeholder">
              {renderAssetPlaceholderIcon(assetKind)}
              <span className="sw-visual-card-kind-tag">{ASSET_KIND_BADGE[assetKind]}</span>
            </div>
          )}
          {statusPlacement === 'media-corner' && status}
        </div>

        <div className="sw-visual-card-content" data-slot="visual-thumbnail-content">
          <div className="sw-visual-card-head">
            <div className="sw-visual-card-titles">
              <div className="sw-visual-card-title" data-slot="visual-thumbnail-title" title={title}>
                {onTitleClick ? (
                  <button type="button" onClick={event => { event.stopPropagation(); onTitleClick() }}>
                    {titleContent}
                  </button>
                ) : titleContent}
              </div>
              {subtitle != null && !duplicate && (
                <div className="sw-visual-card-subtitle" data-slot="visual-thumbnail-subtitle">
                  {subtitle}
                </div>
              )}
            </div>
            {statusPlacement === 'inline' && status}
            {actions != null && (
              <div className="sw-visual-card-actions" data-slot="visual-thumbnail-actions"
                onClick={event => event.stopPropagation()}>
                {actions}
              </div>
            )}
          </div>

          {metaFields && metaFields.length > 0 && (
            <dl className="sw-visual-card-meta" data-slot="visual-thumbnail-meta">
              {metaFields.map(field => (
                <div key={field.label} className="sw-visual-card-meta-item">
                  <dt className="sw-visual-card-meta-label">{field.label}</dt>
                  <dd className="sw-visual-card-meta-value">{field.value}</dd>
                </div>
              ))}
            </dl>
          )}
          {badges && badges.length > 0 && (
            <div className="sw-visual-card-summary" data-slot="visual-thumbnail-summary">
              {badges.map(({ label, count, tone }) => (
                <StatusPill key={label} tone={tone}>{label} {count}</StatusPill>
              ))}
            </div>
          )}
        </div>
      </div>
    </article>
  )
}

export interface VisualThumbnailCollectionProps {
  items: readonly VisualAssetItem[]
  selectedIds?: ReadonlySet<string> | readonly string[]
  aspectRatio?: '4/3' | '16/10'
  statusPlacement?: VisualAssetItem['statusPlacement']
  hideDuplicateSubtitle?: boolean
  onSelect?: (item: VisualAssetItem) => void
  onOpenPreview?: (item: VisualAssetItem) => void
  onToggleSelect?: (id: string, nextSelected: boolean) => void
  emptyState?: React.ReactNode
  className?: string
  'aria-label'?: string
}

function isIdSelected(
  selectedIds: ReadonlySet<string> | readonly string[] | undefined,
  id: string,
  itemSelected?: boolean,
): boolean {
  if (selectedIds instanceof Set) return selectedIds.has(id)
  if (Array.isArray(selectedIds)) return selectedIds.includes(id)
  return Boolean(itemSelected)
}

function ThumbnailCollection({
  mode,
  items,
  selectedIds,
  statusPlacement,
  hideDuplicateSubtitle,
  onSelect,
  aspectRatio = '4/3',
  onOpenPreview,
  onToggleSelect,
  emptyState,
  className,
  'aria-label': ariaLabel = mode === 'grid' ? '视觉资产网格' : '视觉资产列表',
}: VisualThumbnailCollectionProps & { mode: ViewMode }) {
  if (items.length === 0) {
    return emptyState != null ? <>{emptyState}</> : null
  }
  return (
    <div
      role="list"
      aria-label={ariaLabel}
      data-slot={`visual-thumbnail-${mode}`}
      className={cn(`sw-visual-${mode}`, className)}
    >
      {items.map(item => (
        <div key={item.id} role="listitem" className="sw-visual-collection-item">
          <VisualThumbnailCard
            {...item}
            viewMode={mode}
            aspectRatio={aspectRatio}
            statusPlacement={item.statusPlacement ?? statusPlacement}
            hideDuplicateSubtitle={item.hideDuplicateSubtitle ?? hideDuplicateSubtitle}
            onSelect={onSelect ? () => onSelect(item) : undefined}
            selected={isIdSelected(selectedIds, item.id, item.selected)}
            onOpenPreview={onOpenPreview ? () => onOpenPreview(item) : undefined}
            onToggleSelect={onToggleSelect}
          />
        </div>
      ))}
    </div>
  )
}

export function VisualThumbnailGrid(props: VisualThumbnailCollectionProps) {
  return <ThumbnailCollection {...props} mode="grid" />
}

export function VisualThumbnailList(props: VisualThumbnailCollectionProps) {
  return <ThumbnailCollection {...props} mode="list" />
}

/* -------------------------------------------------------------------------- */
/*  UnifiedPreviewDrawer                                                      */
/* -------------------------------------------------------------------------- */

export type UnifiedPreviewAssetKind = VisualAssetKind | 'custom'

export interface UnifiedPreviewDrawerProps
  extends Omit<DetailDrawerProps, 'children'> {
  assetKind: UnifiedPreviewAssetKind
  src?: string | null
  alt?: string
  encrypted?: boolean
  processing?: boolean
  error?: boolean
  fallbackTitle?: React.ReactNode
  fallbackDescription?: React.ReactNode
  onDownload?: () => void
  downloadLabel?: string
  onRequestAccess?: () => void
  requestAccessLabel?: string
  fallbackActions?: React.ReactNode
  /** Domain-specific canvas renderer slot (e.g. 3D STEP/CAD viewer). */
  renderCanvas?: () => React.ReactNode
  /** Domain-specific media renderer slot (e.g. acoustic waveform player). */
  renderMedia?: () => React.ReactNode
  metaFields?: readonly VisualAssetMetaField[]
  children?: React.ReactNode
}

function isSafeSameOriginPreviewUrl(url: string | null | undefined): boolean {
  if (!url) return false
  const trimmed = url.trim()
  if (!trimmed) return false
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true
  if (trimmed.startsWith('./') || trimmed.startsWith('../')) return true
  if (trimmed.startsWith('blob:')) return true
  try {
    if (typeof window !== 'undefined' && window.location?.origin) {
      const parsed = new URL(trimmed, window.location.origin)
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.origin === window.location.origin
      )
    }
  } catch {
    return false
  }
  return false
}

export function UnifiedPreviewDrawer({
  assetKind,
  src,
  alt,
  encrypted = false,
  processing = false,
  error = false,
  fallbackTitle,
  fallbackDescription,
  onDownload,
  downloadLabel = '下载原件',
  onRequestAccess,
  requestAccessLabel = '申请权限',
  fallbackActions,
  renderCanvas,
  renderMedia,
  metaFields,
  size = 'lg',
  title,
  children,
  ...drawerProps
}: UnifiedPreviewDrawerProps) {
  const [zoom, setZoom] = React.useState(1)
  const [imgError, setImgError] = React.useState(false)

  React.useEffect(() => {
    setZoom(1)
    setImgError(false)
  }, [src, assetKind, drawerProps.open])

  const imageAlt = alt ?? (typeof title === 'string' ? title : '资产预览')

  const renderFallback = (state: EncryptedFallbackState) => (
    <EncryptedFallbackCard
      state={state}
      title={fallbackTitle}
      description={fallbackDescription}
      onDownload={onDownload}
      downloadLabel={downloadLabel}
      onRequestAccess={onRequestAccess}
      requestAccessLabel={requestAccessLabel}
      actions={fallbackActions}
    />
  )

  const renderPreviewStage = (): React.ReactNode => {
    if (encrypted) return renderFallback('encrypted')
    if (processing) return renderFallback('processing')
    if (error || imgError) return renderFallback('unavailable')

    if (assetKind === 'image') {
      if (!src) return renderFallback('unavailable')
      return (
        <div className="sw-preview-image-wrap" data-slot="unified-preview-image">
          <div className="sw-preview-toolbar" data-slot="unified-preview-toolbar">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="缩小"
              disabled={zoom <= 0.5}
              onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
            >
              <ZoomOut size={15} aria-hidden />
            </Button>
            <span className="sw-preview-zoom-value" data-slot="unified-preview-zoom">
              {Math.round(zoom * 100)}%
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="放大"
              disabled={zoom >= 3}
              onClick={() => setZoom(z => Math.min(3, Number((z + 0.25).toFixed(2))))}
            >
              <ZoomIn size={15} aria-hidden />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="适应容器"
              disabled={zoom === 1}
              onClick={() => setZoom(1)}
            >
              <RotateCcw size={14} aria-hidden />
            </Button>
          </div>
          <div className="sw-preview-image-canvas">
            <img
              src={src}
              alt={imageAlt}
              className="sw-preview-image"
              style={{ transform: `scale(${zoom})` }}
              onError={() => setImgError(true)}
            />
          </div>
        </div>
      )
    }

    if (assetKind === 'pdf') {
      if (!src || !isSafeSameOriginPreviewUrl(src)) {
        return renderFallback('unavailable')
      }
      return (
        <div className="sw-preview-pdf-wrap" data-slot="unified-preview-pdf">
          <iframe
            src={src}
            title={imageAlt}
            className="sw-preview-pdf-frame"
            data-slot="unified-preview-pdf-frame"
          />
          {onDownload && (
            <div className="sw-preview-pdf-bar">
              <span className="sw-preview-pdf-hint">如浏览器未加载文档视图，可下载原件查看</span>
              <Button size="sm" variant="outline" onClick={onDownload}>
                <Download size={14} aria-hidden />
                <span>{downloadLabel}</span>
              </Button>
            </div>
          )}
        </div>
      )
    }

    if (assetKind === 'cad') {
      if (renderCanvas) {
        return (
          <div className="sw-preview-slot-wrap" data-slot="unified-preview-canvas">
            {renderCanvas()}
          </div>
        )
      }
      if (renderMedia) {
        return (
          <div className="sw-preview-slot-wrap" data-slot="unified-preview-media">
            {renderMedia()}
          </div>
        )
      }
      return renderFallback('unavailable')
    }

    if (assetKind === 'audio') {
      if (renderMedia) {
        return (
          <div className="sw-preview-slot-wrap" data-slot="unified-preview-media">
            {renderMedia()}
          </div>
        )
      }
      if (renderCanvas) {
        return (
          <div className="sw-preview-slot-wrap" data-slot="unified-preview-canvas">
            {renderCanvas()}
          </div>
        )
      }
      if (src) {
        return (
          <div className="sw-preview-audio-wrap" data-slot="unified-preview-audio">
            <audio controls src={src} className="sw-preview-audio-player" />
          </div>
        )
      }
      return renderFallback('unavailable')
    }

    if (renderCanvas) {
      return (
        <div className="sw-preview-slot-wrap" data-slot="unified-preview-canvas">
          {renderCanvas()}
        </div>
      )
    }
    if (renderMedia) {
      return (
        <div className="sw-preview-slot-wrap" data-slot="unified-preview-media">
          {renderMedia()}
        </div>
      )
    }
    return renderFallback('unavailable')
  }

  return (
    <DetailDrawer size={size} title={title} {...drawerProps}>
      <div className="sw-unified-preview" data-slot="unified-preview">
        <div className="sw-unified-preview-stage" data-slot="unified-preview-stage">
          {renderPreviewStage()}
        </div>

        {metaFields && metaFields.length > 0 && (
          <dl className="sw-unified-preview-meta" data-slot="unified-preview-meta">
            {metaFields.map(field => (
              <div key={field.label} className="sw-unified-preview-meta-item">
                <dt className="sw-unified-preview-meta-label">{field.label}</dt>
                <dd className="sw-unified-preview-meta-value">{field.value}</dd>
              </div>
            ))}
          </dl>
        )}

        {children}
      </div>
    </DetailDrawer>
  )
}

/* -------------------------------------------------------------------------- */
/*  VisualDiffViewer                                                          */
/* -------------------------------------------------------------------------- */

export type VisualDiffMode = 'side-by-side' | 'split'

export interface VisualDiffImage {
  src: string
  label?: string
  alt?: string
}

export interface VisualDiffViewerProps {
  before: VisualDiffImage
  after: VisualDiffImage
  mode?: VisualDiffMode
  defaultMode?: VisualDiffMode
  onModeChange?: (mode: VisualDiffMode) => void
  split?: number
  initialSplit?: number
  onSplitChange?: (percent: number) => void
  sideBySideLabel?: string
  splitLabel?: string
  sliderAriaLabel?: string
  className?: string
}

function clampPercent(value: number): number {
  if (Number.isNaN(value)) return 50
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function VisualDiffViewer({
  before,
  after,
  mode,
  defaultMode = 'side-by-side',
  onModeChange,
  split,
  initialSplit = 50,
  onSplitChange,
  sideBySideLabel = '并排对照',
  splitLabel = '滑块卷帘',
  sliderAriaLabel = '调整视觉对比分割位置',
  className,
}: VisualDiffViewerProps) {
  const [internalMode, setInternalMode] = React.useState<VisualDiffMode>(defaultMode)
  const [internalSplit, setInternalSplit] = React.useState(() => clampPercent(initialSplit))
  const [beforeError, setBeforeError] = React.useState(false)
  const [afterError, setAfterError] = React.useState(false)

  React.useEffect(() => {
    setBeforeError(false)
  }, [before.src])

  React.useEffect(() => {
    setAfterError(false)
  }, [after.src])

  const activeMode = mode ?? internalMode
  const activeSplit = clampPercent(split ?? internalSplit)

  const setMode = (nextMode: VisualDiffMode) => {
    if (mode === undefined) {
      setInternalMode(nextMode)
    }
    onModeChange?.(nextMode)
  }

  const updateSplit = (nextValue: number) => {
    const clamped = clampPercent(nextValue)
    if (split === undefined) {
      setInternalSplit(clamped)
    }
    onSplitChange?.(clamped)
  }

  const beforeLabel = before.label ?? '旧版'
  const afterLabel = after.label ?? '新版'

  return (
    <section
      data-slot="visual-diff-viewer"
      data-mode={activeMode}
      className={cn('sw-visual-diff', className)}
    >
      <div className="sw-visual-diff-header" data-slot="visual-diff-header">
        <div role="group" aria-label="对比模式" className="sw-visual-diff-modes">
          <button
            type="button"
            aria-pressed={activeMode === 'side-by-side'}
            data-slot="visual-diff-mode-btn"
            data-mode="side-by-side"
            data-active={activeMode === 'side-by-side' ? 'true' : undefined}
            className="sw-visual-diff-mode-btn"
            onClick={() => setMode('side-by-side')}
          >
            <Columns2 size={14} aria-hidden />
            <span>{sideBySideLabel}</span>
          </button>
          <button
            type="button"
            aria-pressed={activeMode === 'split'}
            data-slot="visual-diff-mode-btn"
            data-mode="split"
            data-active={activeMode === 'split' ? 'true' : undefined}
            className="sw-visual-diff-mode-btn"
            onClick={() => setMode('split')}
          >
            <SlidersHorizontal size={14} aria-hidden />
            <span>{splitLabel}</span>
          </button>
        </div>

        {activeMode === 'split' && (
          <span className="sw-visual-diff-percent" data-slot="visual-diff-percent">
            {activeSplit}%
          </span>
        )}
      </div>

      {activeMode === 'side-by-side' ? (
        <div className="sw-visual-diff-side-by-side" data-slot="visual-diff-side-by-side">
          <figure className="sw-visual-diff-pane">
            <figcaption className="sw-visual-diff-pane-label">{beforeLabel}</figcaption>
            <div className="sw-visual-diff-pane-frame">
              {beforeError ? (
                <EncryptedFallbackCard state="unavailable" compact title="旧版图像无法加载" />
              ) : (
                <img
                  src={before.src}
                  alt={before.alt ?? beforeLabel}
                  className="sw-visual-diff-img"
                  onError={() => setBeforeError(true)}
                />
              )}
            </div>
          </figure>
          <figure className="sw-visual-diff-pane">
            <figcaption className="sw-visual-diff-pane-label">{afterLabel}</figcaption>
            <div className="sw-visual-diff-pane-frame">
              {afterError ? (
                <EncryptedFallbackCard state="unavailable" compact title="新版图像无法加载" />
              ) : (
                <img
                  src={after.src}
                  alt={after.alt ?? afterLabel}
                  className="sw-visual-diff-img"
                  onError={() => setAfterError(true)}
                />
              )}
            </div>
          </figure>
        </div>
      ) : (
        <div
          className="sw-visual-diff-split"
          data-slot="visual-diff-split"
          style={{ '--sw-diff-split': `${activeSplit}%` } as React.CSSProperties}
        >
          <div className="sw-visual-diff-split-stage">
            {afterError ? (
              <EncryptedFallbackCard state="unavailable" compact title="新版图像无法加载" />
            ) : (
              <img
                src={after.src}
                alt={after.alt ?? afterLabel}
                className="sw-visual-diff-split-img sw-visual-diff-split-after"
                onError={() => setAfterError(true)}
              />
            )}

            <div
              className="sw-visual-diff-split-overlay"
              data-slot="visual-diff-split-overlay"
              style={{ clipPath: `inset(0 ${100 - activeSplit}% 0 0)` }}
            >
              {beforeError ? (
                <EncryptedFallbackCard state="unavailable" compact title="旧版图像无法加载" />
              ) : (
                <img
                  src={before.src}
                  alt={before.alt ?? beforeLabel}
                  className="sw-visual-diff-split-img sw-visual-diff-split-before"
                  onError={() => setBeforeError(true)}
                />
              )}
            </div>

            <span className="sw-visual-diff-tag sw-visual-diff-tag-before">{beforeLabel}</span>
            <span className="sw-visual-diff-tag sw-visual-diff-tag-after">{afterLabel}</span>

            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={activeSplit}
              aria-label={sliderAriaLabel}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={activeSplit}
              data-slot="visual-diff-range"
              className="sw-visual-diff-range"
              onChange={event => updateSplit(Number(event.target.value))}
            />

            <div
              className="sw-visual-diff-divider"
              data-slot="visual-diff-divider"
              style={{ left: `${activeSplit}%` }}
              aria-hidden="true"
            >
              <span className="sw-visual-diff-handle" />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
