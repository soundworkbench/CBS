import { Skeleton as KitSkeleton } from '@soundworkbench/workbench-kit/patterns';
import React, { useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties } from 'react';

export const controlMetrics = {
  boxSizing: 'border-box',
  minHeight: 32,
  borderRadius: 'var(--r-ctrl, 4px)',
} satisfies CSSProperties;

export const tableHeader = {
  padding: '8px 12px',
  background: 'var(--cs-table-header)',
  color: 'var(--cs-text)',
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
