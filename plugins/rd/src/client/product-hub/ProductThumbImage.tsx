import React, { useEffect, useRef, useState } from 'react';
import type { ProductHubApiClient } from './productHubApi';

export const ALLOWED_PRODUCT_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/avif',
]);

export const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB

const ALLOWED_EXTENSION_RE = /\.(png|jpe?g|webp|avif)$/i;
const SVG_EXTENSION_RE = /\.svgz?$/i;

export type ProductImageValidationResult =
  | { ok: true; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif' }
  | { ok: false; code: 'INVALID_MIME' | 'FILE_TOO_LARGE' | 'EMPTY_FILE'; message: string };

function inferAllowedMimeFromName(name: string): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif' | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return null;
}

export function validateProductImageFile(file: File): ProductImageValidationResult {
  const mime = (file.type || '').trim().toLowerCase();
  const name = (file.name || '').trim();

  if (mime === 'image/svg+xml' || SVG_EXTENSION_RE.test(name)) {
    return {
      ok: false,
      code: 'INVALID_MIME',
      message: '不支持 SVG 格式图片，仅允许上传 PNG、JPEG、WebP 或 AVIF 图片。',
    };
  }

  const extAllowed = !name || ALLOWED_EXTENSION_RE.test(name);
  const resolvedMime = ALLOWED_PRODUCT_IMAGE_MIMES.has(mime)
    ? (mime as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/avif')
    : mime === ''
      ? inferAllowedMimeFromName(name)
      : null;

  if (!resolvedMime || !extAllowed) {
    return {
      ok: false,
      code: 'INVALID_MIME',
      message: '仅支持 PNG、JPEG、WebP、AVIF 格式图片，请重新选择文件。',
    };
  }

  if (file.size <= 0) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      message: '所选图片文件为空，无法上传。',
    };
  }

  if (file.size > MAX_PRODUCT_IMAGE_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: '图片文件超过 5 MiB 上限，请压缩后重新上传。',
    };
  }

  return { ok: true, mimeType: resolvedMime };
}

export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== 'undefined') {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
      };
      reader.onerror = () => reject(new Error('无法读取本地图片文件'));
      reader.readAsDataURL(file);
      return;
    }
    if (typeof file.arrayBuffer === 'function') {
      file
        .arrayBuffer()
        .then((buf) => {
          const bytes = new Uint8Array(buf);
          let bin = '';
          for (let i = 0; i < bytes.length; i += 1) {
            bin += String.fromCharCode(bytes[i]!);
          }
          resolve(btoa(bin));
        })
        .catch(() => reject(new Error('无法读取本地图片文件')));
      return;
    }
    reject(new Error('当前环境不支持读取图片文件'));
  });
}

export interface ProductThumbImageProps {
  api: ProductHubApiClient;
  imageId?: number | null;
  imageUrl?: string | null;
  productCode?: string;
  hasImage?: boolean;
  size: 'thumb' | 'card' | 'detail';
  alt: string;
  className?: string;
  cacheBustKey?: string | number;
}

function resolveSafeImageUrl(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  if (trimmed.startsWith('/') || trimmed.startsWith('data:image/') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  return '';
}

/**
 * 3-Tier Controlled Product Image loader.
 * Always fetches via authenticated `rdWorkbench:productImageServe` binary proxy
 * with IntersectionObserver lazy loading and ObjectURL cleanup. Zero external hotlinks.
 */
export const ProductThumbImage: React.FC<ProductThumbImageProps> = ({
  api,
  imageId,
  imageUrl,
  productCode,
  hasImage,
  size,
  alt,
  className,
  cacheBustKey,
}) => {
  const directUrl = resolveSafeImageUrl(imageUrl);
  const fetchEnabled = Boolean(imageId || (hasImage && productCode));
  const enabled = Boolean(fetchEnabled || directUrl);
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const [objectUrl, setObjectUrl] = useState<string>('');
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setObjectUrl('');
    setLoadFailed(false);
    if (!fetchEnabled) return;

    const controller = new AbortController();
    let createdUrl: string | null = null;
    let started = false;

    const loadBlob = () => {
      if (started || controller.signal.aborted) return;
      started = true;
      const lookup = imageId
        ? { id: imageId }
        : { product_code: productCode! };
      void api
        .fetchProductImageBlob(lookup, controller.signal)
        .then((blob) => {
          if (controller.signal.aborted) return;
          if (blob && blob.size > 0 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            createdUrl = URL.createObjectURL(blob);
            setObjectUrl(createdUrl);
          } else {
            setLoadFailed(true);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setLoadFailed(true);
        });
    };

    const node = containerRef.current;
    if (node && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            observer.disconnect();
            loadBlob();
          }
        },
        { rootMargin: '96px' },
      );
      observer.observe(node);
      return () => {
        observer.disconnect();
        controller.abort();
        if (createdUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(createdUrl);
        }
      };
    }

    loadBlob();
    return () => {
      controller.abort();
      if (createdUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [api, fetchEnabled, imageId, productCode, cacheBustKey]);

  const iconSize = size === 'thumb' ? 14 : 24;
  const effectiveSrc = !loadFailed ? (objectUrl || (!fetchEnabled ? directUrl : '')) : '';

  return (
    <span
      ref={containerRef}
      className={className ? `rd-ph-img ${className}` : 'rd-ph-img'}
      data-product-image-box={size}
      data-size={size}
      data-enabled={enabled && !loadFailed ? 'true' : 'false'}
      data-loaded={effectiveSrc ? 'true' : 'false'}
    >
      {effectiveSrc ? (
        <img
          src={effectiveSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          onError={() => {
            setObjectUrl('');
            setLoadFailed(true);
          }}
        />
      ) : (
        <span
          className="rd-ph-img-placeholder"
          role="img"
          aria-label={enabled && !loadFailed ? '正在加载产品图片' : '暂无产品图片'}
        >
          <svg
            width={iconSize}
            height={iconSize}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <circle cx="8.5" cy="10" r="1.5" />
            <path d="M21 15l-4.5-4.5L9 18" />
          </svg>
          {size === 'detail' && (
            <span className="rd-ph-img-placeholder-text">暂无受控产品主图</span>
          )}
        </span>
      )}
    </span>
  );
};
