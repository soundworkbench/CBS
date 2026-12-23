import React, { useEffect, useRef, useState } from 'react';
import type { PlmPart } from '../../shared/plm';
import { getAuthHeaders } from '../api/workbenchApi';
import { useViewer } from '../viewer';

export function PartImage({ part, id, hero = false, alt, revision = 0 }: {
  part: PlmPart; id?: number; hero?: boolean; alt?: string; revision?: number;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const viewer = useViewer();
  const [resource, setResource] = useState<{ key: string; url: string }>();
  const query = id ? 'id=' + id : 'sap_code=' + encodeURIComponent(part.sap);
  const key = [viewer?.viewerKey, viewer?.roles, query, revision, part.imageRevision].join(':');
  useEffect(() => {
    if ((!id && !part.hasImage) || !root.current) return;
    const controller = new AbortController();
    let url = '';
    const load = async () => {
      try {
        const response = await fetch('/api/plmWorkbench:plmPartImageServe?' + query, {
          signal: controller.signal, credentials: 'same-origin', headers: getAuthHeaders(), redirect: 'error',
        });
        if (!response.ok) return;
        const blob = await response.blob();
        if (controller.signal.aborted || !/^image\/(png|jpeg|webp|avif)$/.test(blob.type)) return;
        url = URL.createObjectURL(blob);
        setResource({ key, url });
      } catch { /* Keep the category icon for unavailable or withdrawn drawings. */ }
    };
    let observer: IntersectionObserver | undefined;
    if (!hero && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) { observer?.disconnect(); void load(); }
      });
      observer.observe(root.current);
    } else void load();
    return () => {
      observer?.disconnect();
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [key, query, hero, id, part.hasImage]);
  const electronic = part.shape === 'pcb' || /电容|电阻|芯片|电子|PCBA/.test(part.category + part.name);
  return <span ref={root} style={{ display: 'inline-grid', gridTemplate: 'minmax(0,1fr) / minmax(0,1fr)', placeItems: 'center', verticalAlign: 'middle',
    width: hero ? 'min(280px, 100%)' : 48, height: hero ? 210 : 36, aspectRatio: '4/3',
    background: 'var(--sw-muted-surface)', borderRadius: 6, color: 'var(--sw-muted-text)' }}>
    {resource?.key === key && (id || part.hasImage)
      ? <img src={resource.url} loading={hero ? 'eager' : 'lazy'} alt={alt || part.name}
        onError={() => setResource(undefined)} style={{ width: '100%', height: '100%', objectFit: 'contain', minHeight: 0, minWidth: 0 }} />
      : <svg viewBox="0 0 24 24" role="img" aria-label="暂无物料图片" width={hero ? 46 : 20} fill="none"
        stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
        <path d={electronic ? 'M6 6h12v12H6zM9 2v4m6-4v4M9 18v4m6-4v4M2 9h4m-4 6h4m12-6h4m-4 6h4M10 10h4v4h-4z'
          : part.productType === '9006' ? 'M7 3h10l5 9-5 9H7l-5-9zM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0'
          : 'M12 2 2 7v10l10 5 10-5V7zM2 7l10 5 10-5M12 12v10M7 4.5l10 5'} />
      </svg>}
  </span>;
}
