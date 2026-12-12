import { afterEach, beforeEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

export let mobile = false;
export const setMobile = (value: boolean) => { mobile = value; };
export const media = new Map<string, MediaQueryList>();
beforeEach(() => {
  mobile = false;
  media.clear();
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', (query: string) => {
    if (!media.has(query)) media.set(query, Object.assign(new EventTarget(), {
      media: query, matches: query.includes('959') && mobile, onchange: null,
      addListener: vi.fn(), removeListener: vi.fn(),
    }) as MediaQueryList);
    return media.get(query);
  });
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = () => false;
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove('dark');
  history.replaceState(null, '', '/');
});
export function el(selector: string) {
  const node = document.querySelector<HTMLElement>(selector);
  if (!node) throw new Error('Missing element ' + selector);
  return node;
}
