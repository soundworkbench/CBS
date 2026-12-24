export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);
}

function findScrollContainer(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const overflowY = typeof window !== 'undefined' ? window.getComputedStyle?.(parent).overflowY : '';
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

export function scrollIntoNearestView(element: HTMLElement, container?: HTMLElement | null): void {
  const scrollContainer = container ?? findScrollContainer(element);
  if (!scrollContainer) return;

  const elementRect = element.getBoundingClientRect();
  const containerRect = scrollContainer.getBoundingClientRect();

  let nextScrollTop: number | null = null;
  if (elementRect.top < containerRect.top) {
    nextScrollTop = scrollContainer.scrollTop + (elementRect.top - containerRect.top);
  } else if (elementRect.bottom > containerRect.bottom) {
    nextScrollTop = scrollContainer.scrollTop + (elementRect.bottom - containerRect.bottom);
  }

  if (nextScrollTop === null) return;
  const clampedTop = Math.max(0, nextScrollTop);
  if (typeof scrollContainer.scrollTo === 'function' && !prefersReducedMotion()) {
    scrollContainer.scrollTo({ top: clampedTop, behavior: 'smooth' });
  } else {
    scrollContainer.scrollTop = clampedTop;
  }
}
