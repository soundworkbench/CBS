import { OVERLAY_LAYER, requestOverlayDismiss, useOverlay } from '../ui/overlayStack';
import { prefersReducedMotion, scrollIntoNearestView } from '../hooks/motionPreferences';
import React from 'react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';

function appleRubberband(overshoot: number, dim: number, c = 0.55): number {
  return (overshoot * dim * c) / (dim + c * Math.abs(overshoot));
}

function appleProject(velocityPxPerSec: number, decel = 0.996): number {
  return ((velocityPxPerSec / 1000) * decel) / (1 - decel);
}

export interface DetailSheetProps {
  open: boolean;
  immediateClose?: boolean;
  swapKey: string;
  title: string;
  subtitle: string;
  headerAction?: ReactNode;
  body: ReactNode;
  footer: ReactNode;
  width?: number;
  focusNodeKey?: string | null;
  onRequestClose: (velocity?: number) => void;
}

export function DetailSheet({
  open,
  immediateClose = false,
  swapKey,
  title,
  subtitle,
  headerAction,
  body,
  footer,
  width,
  focusNodeKey,
  onRequestClose,
}: DetailSheetProps) {
  const sheetRef = useRef<HTMLElement | null>(null);
  const physicsRef = useRef({
    x: 440,
    v: 0,
    target: 440,
    isOpen: false,
    raf: 0,
    lastT: 0,
    dragging: false,
    releaseVel: 0,
  });
  const wasOpenBeforeSwapRef = useRef(false);

  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
  const widthRef = useRef(width ?? 420);
  const dragCleanup = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (sheet) sheet.inert = !open;
  }, [open]);
  useOverlay(open, sheetRef, {
    requestClose: onRequestClose,
    protectChanges: true,
    modal: false,
    initialFocus: '#btnCloseSheet',
    contentKey: swapKey,
  });

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    widthRef.current = sheet.getBoundingClientRect().width || width || 420;
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(([size]) => {
      if (!size) return;
      const measured = size.borderBoxSize?.[0]?.inlineSize ?? size.contentRect.width;
      if (measured > 0) widthRef.current = measured;
    }) : null;
    observer?.observe(sheet);
    return () => observer?.disconnect();
  }, [width]);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onChange = () => setReducedMotion(prefersReducedMotion());
    query?.addEventListener('change', onChange);
    return () => query?.removeEventListener('change', onChange);
  }, []);

  const applyTransform = (x: number, isOpenNow: boolean) => {
    const el = sheetRef.current;
    if (!el) return;
    const w = widthRef.current;
    const progress = Math.max(0, Math.min(1, 1 - x / w));
    if (reducedMotion) {
      el.style.transform = 'none';
      el.style.opacity = isOpenNow ? '1' : '0';
    } else {
      el.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
      el.style.opacity = Math.min(1, progress * 1.5).toFixed(3);
    }
    el.classList.toggle('is-visible', isOpenNow || progress > 0.01);
  };

  const animateTo = (
    target: number,
    options: {
      velocity?: number | null;
      damping?: number;
      response?: number;
      immediate?: boolean;
    } = {},
  ) => {
    const p = physicsRef.current;
    const {
      velocity = null,
      damping = 1.0,
      response = 0.22,
      immediate = false,
    } = options;
    p.target = target;
    if (velocity !== null) p.v = velocity;

    if (reducedMotion || immediate) {
      if (p.raf) {
        cancelAnimationFrame(p.raf);
        p.raf = 0;
      }
      p.x = target;
      p.v = 0;
      applyTransform(p.x, p.isOpen);
      return;
    }

    if (p.raf) cancelAnimationFrame(p.raf);
    const omega = (2 * Math.PI) / response;
    const stiffness = omega * omega;
    const dampCoeff = 2 * damping * omega;
    p.lastT = performance.now();

    const step = (now: number) => {
      if (p.dragging) return;
      const dt = Math.min(0.032, Math.max(0.001, (now - p.lastT) / 1000));
      p.lastT = now;
      const subSteps = Math.max(1, Math.ceil(dt / 0.004));
      const h = dt / subSteps;
      for (let i = 0; i < subSteps; i++) {
        const disp = p.x - p.target;
        const acc = -stiffness * disp - dampCoeff * p.v;
        p.v += acc * h;
        p.x += p.v * h;
      }
      // Strictly clamp at 0px flush right edge (zero overshoot / drift)
      if (p.target === 0 && p.x < 0) {
        p.x = 0;
        p.v = 0;
      }
      applyTransform(p.x, p.isOpen);
      if (Math.abs(p.x - p.target) < 0.8 && Math.abs(p.v) < 6) {
        p.x = p.target;
        p.v = 0;
        applyTransform(p.x, p.isOpen);
        p.raf = 0;
        return;
      }
      p.raf = requestAnimationFrame(step);
    };
    p.raf = requestAnimationFrame(step);
  };

  useEffect(() => {
    const p = physicsRef.current;
    if (open) {
      const wasOpen = p.isOpen;
      wasOpenBeforeSwapRef.current = wasOpen;
      p.isOpen = true;
      const w = widthRef.current;
      if (!wasOpen && !p.raf && p.x >= w) {
        p.x = w;
      }
      animateTo(0, { damping: 1.0, response: 0.22 });
    } else {
      wasOpenBeforeSwapRef.current = false;
      p.isOpen = false;
      const w = widthRef.current + 24;
      const vel = p.releaseVel;
      p.releaseVel = 0;
      animateTo(w, {
        velocity: vel,
        damping: 1.0,
        response: 0.18,
        immediate: immediateClose,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, immediateClose, reducedMotion]);

  useEffect(() => {
    const p = physicsRef.current;
    return () => {
      if (p.raf) cancelAnimationFrame(p.raf);
      dragCleanup.current?.();
    };
  }, []);

  useLayoutEffect(() => {
    if (!open || !focusNodeKey) return;
    const el = sheetRef.current?.querySelector<HTMLElement>(
      `[data-sheet-node="${CSS.escape(focusNodeKey)}"]`,
    );
    if (!el) return;
    const frame = requestAnimationFrame(() => {
      if (sheetRef.current?.dataset.open === 'true' && el.isConnected) scrollIntoNearestView(el);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, focusNodeKey, swapKey]);

  const handleDragPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (!open || reducedMotion || e.button !== 0 || target?.closest('button, a')) return;
    const p = physicsRef.current;
    if (p.raf) {
      cancelAnimationFrame(p.raf);
      p.raf = 0;
    }
    p.dragging = true;
    const startClientX = e.clientX;
    const startSheetX = p.x;
    const w = widthRef.current;
    const samples: Array<{ x: number; t: number }> = [{ x: e.clientX, t: performance.now() }];

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startClientX;
      let nextX = startSheetX + dx;
      if (nextX < 0) nextX = appleRubberband(nextX, w, 0.35);
      p.x = nextX;
      applyTransform(nextX, p.isOpen);
      const now = performance.now();
      samples.push({ x: ev.clientX, t: now });
      while (samples.length > 5 && now - samples[0]!.t > 90) {
        samples.shift();
      }
    };

    const cleanup = () => {
      p.dragging = false;
      dragCleanup.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    const onEnd = () => {
      cleanup();
      let vel = 0;
      if (samples.length >= 2) {
        const first = samples[0]!;
        const last = samples[samples.length - 1]!;
        const dt = Math.max(8, last.t - first.t) / 1000;
        vel = (last.x - first.x) / dt;
      }
      const projected = p.x + appleProject(vel, 0.994);
      if (projected > w * 0.34 || p.x > w * 0.42) {
        p.releaseVel = vel;
        if (sheetRef.current && requestOverlayDismiss(sheetRef.current, 'explicit')) return;
        p.releaseVel = 0;
        animateTo(0, { velocity: vel, response: 0.24 });
      } else {
        animateTo(0, {
          velocity: vel,
          damping: Math.abs(vel) > 350 ? 0.88 : 1.0,
          response: 0.24,
        });
      }
    };

    dragCleanup.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  };

  const sheetClassName = width === 640
    ? 'cs-sheet w-full max-w-[640px]'
    : width
      ? 'cs-sheet w-full'
      : 'cs-sheet';

  return (
    <aside className={sheetClassName} id="detailSheet" ref={sheetRef} role="dialog" aria-label="详情抽屉"
      aria-hidden={!open} data-open={open} data-sheet-width={width ?? undefined} tabIndex={-1}
      style={{
        zIndex: OVERLAY_LAYER,
        ...(width ? { width: '100%', maxWidth: `min(${width}px, 92vw)` } : undefined),
      }}>
      <div
        className="cs-sheet-grab"
        title="向右拖动关闭"
        aria-hidden="true"
        onPointerDown={handleDragPointerDown}
      />
      <div className="cs-sheet-head" data-sheet-header-variant="ghost-b" onPointerDown={handleDragPointerDown}>
        <div className="cs-sheet-head-top" data-sheet-header-row="controls">
          <div className="cs-sheet-sub" title={subtitle || undefined}>{subtitle}</div>
          <div className="cs-sheet-head-controls">
            {headerAction && (
              <>
                <div className="cs-sheet-head-action">{headerAction}</div>
                <span className="cs-sheet-head-divider" data-sheet-header-divider="true" aria-hidden="true" />
              </>
            )}
            <button
              type="button"
              className="cs-sheet-close-btn"
              id="btnCloseSheet"
              aria-label="关闭"
              onClick={() => { if (sheetRef.current) requestOverlayDismiss(sheetRef.current, 'explicit'); }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                width="15"
                height="15"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        <h2 className="cs-sheet-title">{title}</h2>
      </div>
      <div
        key={swapKey}
        className={`cs-sheet-body ${wasOpenBeforeSwapRef.current ? 'is-swap' : ''}${width ? ' overflow-x-hidden' : ''}`}
        style={width ? { overflowX: 'hidden' } : undefined}
      >
        {body}
      </div>
      <div className="cs-sheet-foot">{footer}</div>
    </aside>
  );
}
