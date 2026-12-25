import React, { useMemo, useRef, useState } from 'react';
import {
  DRAWING_MARKUP_SEVERITY_LABELS,
  DRAWING_VIEW_MODE_LABELS,
  DRAWING_VIEW_MODES,
  type Drawing2dMarkupRecord,
  type DrawingDiffSummaryPayload,
  type DrawingViewMode,
} from '../../shared/drawing-diff/index';
import { OverlayLayerRenderer } from './OverlayLayerRenderer';
import { StructuredDiffTable } from './StructuredDiffTable';
import {
  BORDER_SUBTLE,
  BTN_ACTIVE_TAB_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  formatCoordPercent,
  SEVERITY_DOT_COLOR,
  SURFACE_MUTED,
  TEXT_MUTED,
  TEXT_SECONDARY,
} from './styles';

export interface DraftAnchorPoint {
  x_ratio: number;
  y_ratio: number;
  page_number: number;
}

export interface DrawingOverlayCanvasProps {
  baseLabel: string;
  compareLabel: string;
  baseImageUrl?: string | null;
  compareImageUrl?: string | null;
  basePreviewMime?: string | null;
  comparePreviewMime?: string | null;
  previewLoading?: boolean;
  pageNumber: number;
  totalPages?: number;
  onPageChange?: (page: number) => void;
  markups: Drawing2dMarkupRecord[];
  selectedMarkupId?: number | null;
  draftAnchor?: DraftAnchorPoint | null;
  diffSummary?: DrawingDiffSummaryPayload | null;
  onSelectMarkup?: (markup: Drawing2dMarkupRecord) => void;
  onCanvasClick?: (point: DraftAnchorPoint) => void;
  initialViewMode?: DrawingViewMode;
}

export const DrawingOverlayCanvas: React.FC<DrawingOverlayCanvasProps> = ({
  baseLabel,
  compareLabel,
  baseImageUrl,
  compareImageUrl,
  basePreviewMime,
  comparePreviewMime,
  previewLoading = false,
  pageNumber,
  totalPages = 1,
  onPageChange,
  markups,
  selectedMarkupId,
  draftAnchor,
  diffSummary,
  onSelectMarkup,
  onCanvasClick,
  initialViewMode = 'overlay',
}) => {
  const [viewMode, setViewMode] = useState<DrawingViewMode>(initialViewMode);
  const [compareOpacity, setCompareOpacity] = useState<number>(65);
  const [swipePercent, setSwipePercent] = useState<number>(50);
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [activeSurface, setActiveSurface] = useState<'canvas' | 'structured_diff'>('canvas');
  const [keyboardCursor, setKeyboardCursor] = useState<{ x_ratio: number; y_ratio: number }>({
    x_ratio: 0.5,
    y_ratio: 0.5,
  });
  const [stageFocused, setStageFocused] = useState<boolean>(false);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const effectiveBaseUrl = baseImageUrl ?? null;
  const effectiveCompareUrl = compareImageUrl ?? null;
  const effectiveBaseMime = basePreviewMime ?? diffSummary?.base_preview_mime ?? null;
  const effectiveCompareMime = comparePreviewMime ?? diffSummary?.compare_preview_mime ?? null;
  const hasRealPreview = Boolean(effectiveBaseUrl || effectiveCompareUrl);
  const hasStructuredDiff = Boolean(diffSummary?.ecad || diffSummary?.dxf);
  const pageMarkups = useMemo(
    () => markups.filter((m) => m.page_number === pageNumber),
    [markups, pageNumber],
  );

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!onCanvasClick || !stageRef.current) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-markup-pin="true"]')) return;

    const rect = stageRef.current.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : 800;
    const height = rect.height > 0 ? rect.height : 500;
    const rawX = rect.width > 0 ? (event.clientX - rect.left) / width : 0.5;
    const rawY = rect.height > 0 ? (event.clientY - rect.top) / height : 0.5;
    const x_ratio = Math.round(Math.max(0, Math.min(1, rawX)) * 1000) / 1000;
    const y_ratio = Math.round(Math.max(0, Math.min(1, rawY)) * 1000) / 1000;
    setKeyboardCursor({ x_ratio, y_ratio });
    onCanvasClick({ x_ratio, y_ratio, page_number: pageNumber });
  };

  const handleStageKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!onCanvasClick) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-markup-pin="true"]')) return;
    const step = event.shiftKey ? 0.01 : 0.05;
    const clampRatio = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setKeyboardCursor((c) => ({ ...c, x_ratio: clampRatio(c.x_ratio - step) }));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setKeyboardCursor((c) => ({ ...c, x_ratio: clampRatio(c.x_ratio + step) }));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setKeyboardCursor((c) => ({ ...c, y_ratio: clampRatio(c.y_ratio - step) }));
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setKeyboardCursor((c) => ({ ...c, y_ratio: clampRatio(c.y_ratio + step) }));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onCanvasClick({ x_ratio: keyboardCursor.x_ratio, y_ratio: keyboardCursor.y_ratio, page_number: pageNumber });
    }
  };

  const showBaseLayer = viewMode !== 'compare_only';
  const showCompareLayer = viewMode !== 'base_only';
  const effectiveCompareOpacity =
    viewMode === 'compare_only' ? 1 : viewMode === 'swipe' ? 1 : compareOpacity / 100;

  return (
    <div style={CARD_STYLE} data-testid="drawing-overlay-canvas" data-view-mode={viewMode}>
      {/* Mode & Surface Switcher */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div role="group" aria-label="比对模式切换" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {DRAWING_VIEW_MODES.map((mode) => {
            const active = viewMode === mode && activeSurface === 'canvas';
            return (
              <button
                key={mode}
                type="button"
                data-testid={`diff-mode-${mode}`}
                aria-pressed={active}
                style={active ? BTN_ACTIVE_TAB_STYLE : BTN_SECONDARY_STYLE}
                onClick={() => {
                  setViewMode(mode);
                  setActiveSurface('canvas');
                }}
              >
                {DRAWING_VIEW_MODE_LABELS[mode]}
              </button>
            );
          })}
          {hasStructuredDiff && (
            <button
              type="button"
              data-testid="toggle-structured-diff-btn"
              aria-pressed={activeSurface === 'structured_diff'}
              style={activeSurface === 'structured_diff' ? BTN_ACTIVE_TAB_STYLE : BTN_SECONDARY_STYLE}
              onClick={() =>
                setActiveSurface((prev) => (prev === 'canvas' ? 'structured_diff' : 'canvas'))
              }
            >
              {diffSummary?.ecad ? 'ECAD 差异明细表' : 'DXF 图层差异表'}
            </button>
          )}
        </div>

        {/* Zoom & Page Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            data-testid="canvas-zoom-out"
            style={BTN_SECONDARY_STYLE}
            onClick={() => setZoomPercent((z) => Math.max(50, z - 25))}
          >
            -
          </button>
          <span
            data-testid="canvas-zoom-label"
            style={{ fontSize: 12, color: TEXT_SECONDARY, minWidth: 42, textAlign: 'center' }}
          >
            {zoomPercent}%
          </span>
          <button
            type="button"
            data-testid="canvas-zoom-in"
            style={BTN_SECONDARY_STYLE}
            onClick={() => setZoomPercent((z) => Math.min(250, z + 25))}
          >
            +
          </button>
          {totalPages > 1 && onPageChange && (
            <>
              <button
                type="button"
                data-testid="canvas-prev-page"
                style={BTN_SECONDARY_STYLE}
                disabled={pageNumber <= 1}
                onClick={() => onPageChange(Math.max(1, pageNumber - 1))}
              >
                上一页
              </button>
              <span data-testid="canvas-page-label" style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                P{pageNumber}/{totalPages}
              </span>
              <button
                type="button"
                data-testid="canvas-next-page"
                style={BTN_SECONDARY_STYLE}
                disabled={pageNumber >= totalPages}
                onClick={() => onPageChange(Math.min(totalPages, pageNumber + 1))}
              >
                下一页
              </button>
            </>
          )}
        </div>
      </div>

      {/* Honest No-Preview / Structured-Only Banner */}
      {activeSurface === 'canvas' && !hasRealPreview && !previewLoading && (
        <div
          data-testid="canvas-no-preview-banner"
          style={{
            padding: '7px 10px',
            borderRadius: 8,
            border: '1px solid var(--border)',
            backgroundColor: 'var(--cs-warning-bg)',
            color: 'var(--cs-warning-fg)',
            fontSize: 12,
          }}
        >
          {hasStructuredDiff
            ? '当前为 DXF/ECAD 结构化差异比对模式（无 PDF/图像可视化叠加流）；请切换至上方「差异明细表」核验明细，或在坐标网格落点批注。'
            : '当前图档暂无受控可视化预览流（仅展示元信息/坐标网格占位）；上传 PDF/图像实体后将自动启用真实红蓝叠加渲染。'}
        </div>
      )}

      {/* Sliders Row */}
      {activeSurface === 'canvas' && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 16,
            padding: '8px 10px',
            borderRadius: 8,
            border: BORDER_SUBTLE,
            backgroundColor: SURFACE_MUTED,
            fontSize: 12,
            color: TEXT_SECONDARY,
          }}
        >
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <span>新版透明度</span>
            <input
              type="range"
              min={0}
              max={100}
              value={compareOpacity}
              data-testid="overlay-opacity-slider"
              disabled={viewMode === 'base_only'}
              onChange={(e) => setCompareOpacity(Number(e.target.value))}
            />
            <span style={{ minWidth: 34 }}>{compareOpacity}%</span>
          </label>

          {viewMode === 'swipe' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span>卷帘分割位</span>
              <input
                type="range"
                min={5}
                max={95}
                value={swipePercent}
                data-testid="swipe-split-slider"
                onChange={(e) => setSwipePercent(Number(e.target.value))}
              />
              <span style={{ minWidth: 34 }}>{swipePercent}%</span>
            </label>
          )}

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  backgroundColor: 'var(--cs-danger-fg)',
                  display: 'inline-block',
                }}
              />
              基准版：{baseLabel}
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  backgroundColor: 'var(--primary)',
                  display: 'inline-block',
                }}
              />
              新版：{compareLabel}
            </span>
          </div>
        </div>
      )}

      {/* Viewport */}
      {activeSurface === 'canvas' ? (
        <div
          style={{
            overflow: 'auto',
            borderRadius: 8,
            border: BORDER_SUBTLE,
            backgroundColor: 'var(--card)',
            position: 'relative',
          }}
        >
          <div
            ref={stageRef}
            data-testid="drawing-canvas-stage"
            tabIndex={onCanvasClick ? 0 : undefined}
            role={onCanvasClick ? 'application' : undefined}
            aria-label={
              onCanvasClick
                ? '图纸比对画布，使用方向键移动十字光标并按回车或空格落点创建批注'
                : undefined
            }
            onClick={handleStageClick}
            onKeyDown={handleStageKeyDown}
            onFocus={(e) => {
              if (e.target === e.currentTarget) setStageFocused(true);
            }}
            onBlur={(e) => {
              if (e.target === e.currentTarget) setStageFocused(false);
            }}
            style={{
              position: 'relative',
              width: `${zoomPercent}%`,
              minWidth: '100%',
              aspectRatio: '16 / 10',
              minHeight: 360,
              cursor: onCanvasClick ? 'crosshair' : 'default',
              backgroundColor: 'var(--card)',
              overflow: 'hidden',
            }}
          >
            {showBaseLayer && (
              <div
                data-testid="canvas-layer-base"
                style={{
                  position: 'absolute',
                  inset: 0,
                  clipPath:
                    viewMode === 'swipe' ? `inset(0 ${100 - swipePercent}% 0 0)` : undefined,
                  pointerEvents: 'none',
                }}
              >
                <OverlayLayerRenderer
                  url={effectiveBaseUrl}
                  mimeType={effectiveBaseMime}
                  label={baseLabel}
                  variant="base"
                  tintColor="var(--cs-danger-fg)"
                  pageNumber={pageNumber}
                  loading={previewLoading}
                />
              </div>
            )}

            {showCompareLayer && (
              <div
                data-testid="canvas-layer-compare"
                style={{
                  position: 'absolute',
                  inset: 0,
                  opacity: effectiveCompareOpacity,
                  mixBlendMode: viewMode === 'overlay' ? 'multiply' : 'normal',
                  clipPath: viewMode === 'swipe' ? `inset(0 0 0 ${swipePercent}%)` : undefined,
                  pointerEvents: 'none',
                }}
              >
                <OverlayLayerRenderer
                  url={effectiveCompareUrl}
                  mimeType={effectiveCompareMime}
                  label={compareLabel}
                  variant="compare"
                  tintColor="var(--primary)"
                  pageNumber={pageNumber}
                  loading={previewLoading}
                />
              </div>
            )}

            {viewMode === 'swipe' && (
              <div
                data-testid="canvas-swipe-divider"
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: `${swipePercent}%`,
                  width: 2,
                  backgroundColor: 'var(--foreground)',
                  pointerEvents: 'none',
                }}
              />
            )}

            {pageMarkups.map((markup, idx) => {
              const isSelected = markup.id === selectedMarkupId;
              const dotColor = SEVERITY_DOT_COLOR[markup.severity];
              return (
                <button
                  key={markup.id}
                  type="button"
                  data-markup-pin="true"
                  data-testid={`markup-pin-${markup.id}`}
                  title={`${markup.title} (${DRAWING_MARKUP_SEVERITY_LABELS[markup.severity]})`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectMarkup?.(markup);
                  }}
                  style={{
                    position: 'absolute',
                    left: `${markup.x_ratio * 100}%`,
                    top: `${markup.y_ratio * 100}%`,
                    transform: 'translate(-50%, -50%)',
                    width: isSelected ? 26 : 22,
                    height: isSelected ? 26 : 22,
                    borderRadius: '50%',
                    border: isSelected ? '2px solid var(--foreground)' : '2px solid var(--card)',
                    backgroundColor: dotColor,
                    color: 'var(--primary-foreground)',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 1px 4px rgba(15, 23, 42, 0.28)',
                  }}
                >
                  {idx + 1}
                </button>
              );
            })}

            {stageFocused && onCanvasClick && (
              <div
                data-testid="keyboard-anchor-crosshair"
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: `${keyboardCursor.x_ratio * 100}%`,
                  top: `${keyboardCursor.y_ratio * 100}%`,
                  transform: 'translate(-50%, -50%)',
                  width: 20,
                  height: 20,
                  borderRadius: '50%',
                  border: '2px solid var(--primary)',
                  boxShadow: '0 0 0 2px var(--card)',
                  pointerEvents: 'none',
                }}
              />
            )}

            {draftAnchor && draftAnchor.page_number === pageNumber && (
              <div
                data-testid="draft-anchor-pin"
                style={{
                  position: 'absolute',
                  left: `${draftAnchor.x_ratio * 100}%`,
                  top: `${draftAnchor.y_ratio * 100}%`,
                  transform: 'translate(-50%, -50%)',
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  border: '2px dashed var(--foreground)',
                  backgroundColor: 'rgba(37, 99, 235, 0.2)',
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
          <div
            style={{
              padding: '6px 10px',
              borderTop: BORDER_SUBTLE,
              backgroundColor: SURFACE_MUTED,
              fontSize: 12,
              color: TEXT_MUTED,
              display: 'flex',
              justifyContent: 'space-between',
            }}
          >
            <span>提示：点击画布或聚焦画布后按方向键+回车即可落点创建审图批注锚点</span>
            {draftAnchor ? (
              <span data-testid="draft-anchor-coords">
                已选落点：P{draftAnchor.page_number} ({formatCoordPercent(draftAnchor.x_ratio)},{' '}
                {formatCoordPercent(draftAnchor.y_ratio)})
              </span>
            ) : (
              stageFocused &&
              onCanvasClick && (
                <span data-testid="keyboard-cursor-coords">
                  光标位置：P{pageNumber} ({formatCoordPercent(keyboardCursor.x_ratio)},{' '}
                  {formatCoordPercent(keyboardCursor.y_ratio)})
                </span>
              )
            )}
          </div>
        </div>
      ) : (
        diffSummary && <StructuredDiffTable diffSummary={diffSummary} />
      )}
    </div>
  );
};
