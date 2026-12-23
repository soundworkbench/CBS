import React from 'react';
import { isProtectedPreviewUrl } from './drawingDiffApi';

function resolveRenderKind(
  url: string,
  mimeType: string | null | undefined,
  label: string,
): 'pdf' | 'image' | 'unsupported' {
  const cleanMime = (mimeType ?? '').split(';')[0]!.trim().toLowerCase();
  if (cleanMime === 'application/pdf') return 'pdf';
  if (cleanMime.startsWith('image/')) return 'image';

  // Fallback to filename/URL extension ONLY when response MIME is unavailable
  const lowerUrl = url.split('?')[0]!.toLowerCase();
  const lowerLabel = label.toLowerCase();
  if (lowerUrl.endsWith('.pdf') || lowerLabel.endsWith('.pdf')) return 'pdf';
  if (/\.(?:png|jpe?g|webp|gif|svg)$/i.test(lowerUrl) || /\.(?:png|jpe?g|webp)$/i.test(lowerLabel)) {
    return 'image';
  }
  return 'unsupported';
}

function MetadataGridPlaceholder({
  variant,
  label,
  tintColor,
  pageNumber,
  hintText,
}: {
  variant: 'base' | 'compare';
  label: string;
  tintColor: string;
  pageNumber: number;
  hintText?: string;
}) {
  const isCompare = variant === 'compare';
  return (
    <svg
      viewBox="0 0 800 500"
      width="100%"
      height="100%"
      role="img"
      aria-label={`${label} 无可视化预览占位网格`}
      style={{ display: 'block', userSelect: 'none' }}
    >
      <rect
        x="16"
        y="16"
        width="768"
        height="468"
        fill="none"
        stroke={tintColor}
        strokeWidth="1.5"
        strokeDasharray="6 4"
      />
      <line x1="16" y1="250" x2="784" y2="250" stroke={tintColor} strokeWidth="0.7" strokeOpacity="0.35" />
      <line x1="400" y1="16" x2="400" y2="484" stroke={tintColor} strokeWidth="0.7" strokeOpacity="0.35" />
      <text x="40" y={isCompare ? 76 : 52} fill={tintColor} fontSize="13" fontFamily="monospace">
        {isCompare ? '[新版 · 蓝]' : '[基准版 · 红]'} {label.slice(0, 48)} · P{pageNumber}
      </text>
      <text x="40" y={isCompare ? 102 : 458} fill={tintColor} fontSize="11" fontFamily="monospace">
        {hintText ??
          (isCompare
            ? '未检测到受控可视化预览流（仅元信息/结构化差异模式）'
            : '点击坐标网格可落点标注，或切换结构化差异明细表')}
      </text>
    </svg>
  );
}

export const OverlayLayerRenderer: React.FC<{
  url: string | null | undefined;
  mimeType?: string | null;
  label: string;
  variant: 'base' | 'compare';
  tintColor: string;
  pageNumber: number;
  loading?: boolean;
}> = ({ url, mimeType, label, variant, tintColor, pageNumber, loading = false }) => {
  // Never pass an unauthenticated protected API URL straight into <iframe>/<img>
  const isRawProtectedApiUrl = isProtectedPreviewUrl(url);
  if (!url || loading || isRawProtectedApiUrl) {
    return (
      <MetadataGridPlaceholder
        variant={variant}
        label={label}
        tintColor={tintColor}
        pageNumber={pageNumber}
        hintText={loading ? '正在经由受控鉴权通道拉取图档预览流…' : undefined}
      />
    );
  }

  const renderKind = resolveRenderKind(url, mimeType, label);
  const filterCss =
    variant === 'base'
      ? 'sepia(1) hue-rotate(-50deg) saturate(4)'
      : 'sepia(1) hue-rotate(180deg) saturate(4)';

  if (renderKind === 'pdf') {
    const pagedSrc = `${url}#page=${pageNumber}&toolbar=0&navpanes=0`;
    return (
      <iframe
        title={label}
        src={pagedSrc}
        data-testid={`canvas-pdf-${variant}`}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          filter: filterCss,
          pointerEvents: 'none',
        }}
      />
    );
  }

  if (renderKind === 'image') {
    return (
      <img
        src={url}
        alt={label}
        data-testid={`canvas-img-${variant}`}
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'contain',
          filter: filterCss,
        }}
      />
    );
  }

  return (
    <MetadataGridPlaceholder
      variant={variant}
      label={label}
      tintColor={tintColor}
      pageNumber={pageNumber}
      hintText="当前响应 MIME 类型不支持直接渲染，请查看结构化差异明细表"
    />
  );
};
