import { useLayoutEffect, useRef, useState } from 'react';

export interface GlideRect {
  left: number;
  top: number;
  width: number;
  height: number;
  ready: boolean;
}

export function useHorizontalGlide(activeKey: string, selector: string) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<GlideRect>({
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    const update = () => {
      const container = containerRef.current;
      if (!container) return;
      const active = container.querySelector<HTMLElement>(selector);
      if (!active) return;
      setRect({
        left: active.offsetLeft,
        top: active.offsetTop,
        width: active.offsetWidth,
        height: active.offsetHeight,
        ready: true,
      });
    };
    update();
    const rafId = requestAnimationFrame(update);
    const onResize = () => update();
    window.addEventListener('resize', onResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
    };
  }, [activeKey, selector]);

  return { containerRef, rect };
}

export function useVerticalNavGlide(activeKey: string, collapsed: boolean) {
  const navRef = useRef<HTMLElement | null>(null);
  const [top, setTop] = useState(0);

  useLayoutEffect(() => {
    const update = () => {
      const nav = navRef.current;
      if (!nav) return;
      const active = nav.querySelector<HTMLElement>('.ops-nav-btn[aria-current="page"]');
      if (active) {
        setTop(active.offsetTop);
      }
    };
    update();
    const rafId = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', update);
    };
  }, [activeKey, collapsed]);

  return { navRef, top };
}
