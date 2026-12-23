import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

export interface ProductImageSource {
  id: string;
  imageId?: number | null;
  imageUrl?: string | null;
  productCode?: string;
  hasImage?: boolean;
}

export function resolveSafeImageUrl(raw?: string | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return '';
  if (/plmWorkbench:productImageServe/i.test(trimmed)) return '';
  if (trimmed.startsWith('/') || trimmed.startsWith('data:image/') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  return '';
}

function resolveImageLookup(source: ProductImageSource): {
  lookupKey: string;
  lookup: { id?: number; product_code?: string };
} | null {
  if (typeof source.imageId === 'number' && source.imageId > 0) {
    return { lookupKey: `id:${source.imageId}`, lookup: { id: source.imageId } };
  }
  const code = typeof source.productCode === 'string' ? source.productCode.trim() : '';
  if (source.hasImage && code) {
    return { lookupKey: `code:${code}`, lookup: { product_code: code } };
  }
  return null;
}

const DEFAULT_MAX_CONCURRENT_IMAGE_FETCHES = 6;

/**
 * Controlled lazy blob loader for VisualThumbnailGrid product cards.
 * Uses IntersectionObserver + bounded concurrency to fetch authenticated
 * `plmWorkbench:productImageServe` binaries as `blob:` ObjectURLs and revokes
 * them when items leave the list, view changes, or component unmounts.
 */
export function useProductImageObjectUrls(
  api: ProductHubApiClient,
  sources: readonly ProductImageSource[],
  containerRef: React.RefObject<HTMLElement | null>,
  enabled: boolean,
  options?: {
    maxConcurrent?: number;
    rootMargin?: string;
    cacheBustKey?: string | number;
  },
): Record<string, string | null> {
  const maxConcurrent = Math.max(1, options?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_IMAGE_FETCHES);
  const rootMargin = options?.rootMargin ?? '160px';
  const cacheBustKey = options?.cacheBustKey;

  const [blobUrlsByLookup, setBlobUrlsByLookup] = useState<Record<string, string>>({});
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const failedKeysRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef<Map<string, AbortController>>(new Map());
  const queueRef = useRef<Array<{ lookupKey: string; lookup: { id?: number; product_code?: string } }>>([]);
  const queuedKeysRef = useRef<Set<string>>(new Set());
  const activeLookupKeysRef = useRef<Set<string>>(new Set());

  const revokeAll = useCallback(() => {
    for (const controller of inFlightRef.current.values()) {
      controller.abort();
    }
    inFlightRef.current.clear();
    queueRef.current = [];
    queuedKeysRef.current.clear();
    failedKeysRef.current.clear();
    if (objectUrlsRef.current.size > 0) {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const url of objectUrlsRef.current.values()) {
          URL.revokeObjectURL(url);
        }
      }
      objectUrlsRef.current.clear();
    }
    setBlobUrlsByLookup((prev) => (Object.keys(prev).length === 0 ? prev : {}));
  }, []);

  useEffect(() => {
    return () => {
      revokeAll();
    };
  }, [api, cacheBustKey, revokeAll]);

  useEffect(() => {
    if (!enabled) {
      activeLookupKeysRef.current = new Set();
      revokeAll();
      return;
    }

    const activeKeys = new Set<string>();
    const idToLookup = new Map<string, { lookupKey: string; lookup: { id?: number; product_code?: string } }>();

    for (const src of sources) {
      const resolved = resolveImageLookup(src);
      if (resolved) {
        activeKeys.add(resolved.lookupKey);
        idToLookup.set(src.id, resolved);
      }
    }
    activeLookupKeysRef.current = activeKeys;

    // Abort & revoke entries no longer in the current filtered set
    let revokedAny = false;
    for (const [key, controller] of Array.from(inFlightRef.current.entries())) {
      if (!activeKeys.has(key)) {
        controller.abort();
        inFlightRef.current.delete(key);
      }
    }
    queueRef.current = queueRef.current.filter((entry) => {
      const keep = activeKeys.has(entry.lookupKey);
      if (!keep) queuedKeysRef.current.delete(entry.lookupKey);
      return keep;
    });
    for (const key of Array.from(failedKeysRef.current)) {
      if (!activeKeys.has(key)) failedKeysRef.current.delete(key);
    }
    for (const [key, url] of Array.from(objectUrlsRef.current.entries())) {
      if (!activeKeys.has(key)) {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
        objectUrlsRef.current.delete(key);
        revokedAny = true;
      }
    }
    if (revokedAny) {
      setBlobUrlsByLookup(Object.fromEntries(objectUrlsRef.current.entries()));
    }

    const pumpQueue = () => {
      while (inFlightRef.current.size < maxConcurrent && queueRef.current.length > 0) {
        const next = queueRef.current.shift()!;
        queuedKeysRef.current.delete(next.lookupKey);
        if (
          !activeLookupKeysRef.current.has(next.lookupKey) ||
          objectUrlsRef.current.has(next.lookupKey) ||
          failedKeysRef.current.has(next.lookupKey) ||
          inFlightRef.current.has(next.lookupKey)
        ) {
          continue;
        }
        const controller = new AbortController();
        inFlightRef.current.set(next.lookupKey, controller);
        void api
          .fetchProductImageBlob(next.lookup, controller.signal)
          .then((blob) => {
            inFlightRef.current.delete(next.lookupKey);
            if (controller.signal.aborted || !activeLookupKeysRef.current.has(next.lookupKey)) {
              pumpQueue();
              return;
            }
            if (blob && blob.size > 0 && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
              const createdUrl = URL.createObjectURL(blob);
              objectUrlsRef.current.set(next.lookupKey, createdUrl);
              setBlobUrlsByLookup((prev) => ({ ...prev, [next.lookupKey]: createdUrl }));
            } else {
              failedKeysRef.current.add(next.lookupKey);
            }
            pumpQueue();
          })
          .catch(() => {
            inFlightRef.current.delete(next.lookupKey);
            if (!controller.signal.aborted) {
              failedKeysRef.current.add(next.lookupKey);
            }
            pumpQueue();
          });
      }
    };

    const enqueue = (entry: { lookupKey: string; lookup: { id?: number; product_code?: string } }) => {
      if (
        objectUrlsRef.current.has(entry.lookupKey) ||
        failedKeysRef.current.has(entry.lookupKey) ||
        inFlightRef.current.has(entry.lookupKey) ||
        queuedKeysRef.current.has(entry.lookupKey)
      ) {
        return;
      }
      queuedKeysRef.current.add(entry.lookupKey);
      queueRef.current.push(entry);
      pumpQueue();
    };

    const root = containerRef.current;
    if (root && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(
        (entries, obs) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            obs.unobserve(entry.target);
            const assetId = entry.target.getAttribute('data-asset-id');
            if (!assetId) continue;
            const lookupEntry = idToLookup.get(assetId);
            if (lookupEntry) enqueue(lookupEntry);
          }
        },
        { rootMargin },
      );
      const cards = root.querySelectorAll('[data-slot="visual-thumbnail-card"][data-asset-id]');
      cards.forEach((card) => {
        const assetId = card.getAttribute('data-asset-id');
        if (!assetId) return;
        const lookupEntry = idToLookup.get(assetId);
        if (
          lookupEntry &&
          !objectUrlsRef.current.has(lookupEntry.lookupKey) &&
          !failedKeysRef.current.has(lookupEntry.lookupKey) &&
          !inFlightRef.current.has(lookupEntry.lookupKey) &&
          !queuedKeysRef.current.has(lookupEntry.lookupKey)
        ) {
          observer.observe(card);
        }
      });
      return () => {
        observer.disconnect();
      };
    }

    for (const lookupEntry of idToLookup.values()) {
      enqueue(lookupEntry);
    }
    return undefined;
  }, [api, containerRef, enabled, maxConcurrent, revokeAll, rootMargin, sources]);

  return useMemo(() => {
    const result: Record<string, string | null> = {};
    for (const src of sources) {
      const resolved = resolveImageLookup(src);
      if (resolved) {
        result[src.id] = blobUrlsByLookup[resolved.lookupKey] ?? null;
      } else {
        const direct = resolveSafeImageUrl(src.imageUrl);
        result[src.id] = direct || null;
      }
    }
    return result;
  }, [blobUrlsByLookup, sources]);
}

/**
 * 3-Tier Controlled Product Image loader.
 * Always fetches via authenticated `plmWorkbench:productImageServe` binary proxy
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
