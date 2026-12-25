import { Skeleton as KitSkeleton } from '@soundworkbench/workbench-kit/patterns';
import React, { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties } from 'react';
import kitRecordsCss from '../../../../../packages/workbench-kit/src/records.css?raw';

export const KIT_RECORDS_STYLE_ID = 'swb-rd-kit-records-styles';

export function ensureKitRecordsStyles(): void {
  if (!kitRecordsCss) return;
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(KIT_RECORDS_STYLE_ID)) return;
  const records = document.createElement('style');
  records.id = KIT_RECORDS_STYLE_ID;
  records.textContent = kitRecordsCss;
  document.head.appendChild(records);
}

export const controlMetrics = {
  boxSizing: 'border-box',
  minHeight: 32,
  borderRadius: 'var(--r-ctrl, 4px)',
} satisfies CSSProperties;

export const tableHeader = {
  padding: '8px 12px',
  background: 'var(--muted)',
  color: 'var(--foreground)',
  fontWeight: 600,
  fontSize: 12,
  textAlign: 'left',
} satisfies CSSProperties;

export const numericCell = { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } satisfies CSSProperties;

export function Skeleton({ width, height = 12 }: { width: CSSProperties['width']; height?: number }) {
  return <KitSkeleton className="rd-skeleton" style={{ width, height }} />;
}

export function ScrollableTable({ label, children, style, ...props }: ComponentPropsWithoutRef<'div'> & { label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = () => setOverflowing(node.scrollWidth > node.clientWidth);
    update();
    if (typeof ResizeObserver !== 'function') return;
    const resize = new ResizeObserver(update);
    const observe = () => {
      resize.disconnect();
      resize.observe(node);
      if (node.firstElementChild) resize.observe(node.firstElementChild);
      update();
    };
    observe();
    const mutation = new MutationObserver(observe);
    mutation.observe(node, { childList: true });
    return () => { resize.disconnect(); mutation.disconnect(); };
  }, []);
  return <div {...props} ref={ref} role="region" aria-label={label}
    tabIndex={overflowing ? 0 : undefined} style={{ ...style, overflowX: 'auto' }}>{children}</div>;
}
