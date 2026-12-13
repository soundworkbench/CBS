import { errorText } from '../api/feedback';
import { useEffect, useState } from 'react';
import type { DrawingDiffApiClient } from './drawingDiffApi';

export type PreviewLoadStatus = 'idle' | 'loading' | 'loaded' | 'failed';

export interface ResolvedPreviewAsset {
  status: PreviewLoadStatus;
  url: string | null;
  mimeType: string | null;
  error: string | null;
}

export const EMPTY_PREVIEW: ResolvedPreviewAsset = {
  status: 'idle',
  url: null,
  mimeType: null,
  error: null,
};

export function useResolvedPreviewPair(options: {
  api: DrawingDiffApiClient;
  baseFileId: number | '';
  compareFileId: number | '';
  rawBasePreviewUrl: string | null;
  rawComparePreviewUrl: string | null;
  fallbackBaseMime: string | null;
  fallbackCompareMime: string | null;
}): {
  basePreview: ResolvedPreviewAsset;
  comparePreview: ResolvedPreviewAsset;
  resetPreviews: () => void;
} {
  const {
    api,
    baseFileId,
    compareFileId,
    rawBasePreviewUrl,
    rawComparePreviewUrl,
    fallbackBaseMime,
    fallbackCompareMime,
  } = options;

  const [basePreview, setBasePreview] = useState<ResolvedPreviewAsset>(EMPTY_PREVIEW);
  const [comparePreview, setComparePreview] = useState<ResolvedPreviewAsset>(EMPTY_PREVIEW);

  useEffect(() => {
    let cancelled = false;
    const createdObjectUrls: string[] = [];

    const resolveSinglePreview = async (
      fileId: number | '',
      rawUrl: string | null,
      fallbackMime: string | null,
    ): Promise<ResolvedPreviewAsset> => {
      if (!rawUrl) return EMPTY_PREVIEW;
      if (!rawUrl.includes('/api/rdWorkbench:drawingDiffPreview')) {
        return { status: 'loaded', url: rawUrl, mimeType: fallbackMime, error: null };
      }
      if (typeof fileId !== 'number' || typeof api.fetchPreviewBlob !== 'function') {
        return { status: 'failed', url: null, mimeType: null, error: '预览客户端不可用' };
      }
      try {
        const { blob, mimeType } = await api.fetchPreviewBlob(fileId);
        if (cancelled) return EMPTY_PREVIEW;
        const objectUrl = URL.createObjectURL(blob);
        createdObjectUrls.push(objectUrl);
        return {
          status: 'loaded',
          url: objectUrl,
          mimeType: mimeType || fallbackMime,
          error: null,
        };
      } catch (err: any) {
        return {
          status: 'failed',
          url: null,
          mimeType: null,
          error: errorText(err, '受控预览流加载失败'),
        };
      }
    };

    const run = async () => {
      if (rawBasePreviewUrl?.includes('/api/rdWorkbench:drawingDiffPreview')) {
        setBasePreview({ status: 'loading', url: null, mimeType: null, error: null });
      }
      if (rawComparePreviewUrl?.includes('/api/rdWorkbench:drawingDiffPreview')) {
        setComparePreview({ status: 'loading', url: null, mimeType: null, error: null });
      }
      const [bAsset, cAsset] = await Promise.all([
        resolveSinglePreview(baseFileId, rawBasePreviewUrl, fallbackBaseMime),
        resolveSinglePreview(compareFileId, rawComparePreviewUrl, fallbackCompareMime),
      ]);
      if (!cancelled) {
        setBasePreview(bAsset);
        setComparePreview(cAsset);
      }
    };
    void run();

    return () => {
      cancelled = true;
      for (const u of createdObjectUrls) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore revoke failures
        }
      }
    };
  }, [
    api,
    baseFileId,
    compareFileId,
    rawBasePreviewUrl,
    rawComparePreviewUrl,
    fallbackBaseMime,
    fallbackCompareMime,
  ]);

  return {
    basePreview,
    comparePreview,
    resetPreviews: () => {
      setBasePreview(EMPTY_PREVIEW);
      setComparePreview(EMPTY_PREVIEW);
    },
  };
}
