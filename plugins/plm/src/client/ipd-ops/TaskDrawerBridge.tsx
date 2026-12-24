import React, { useLayoutEffect, useRef } from 'react';

function taskControlValue(el: Element): string {
  if (el instanceof HTMLInputElement) {
    return el.type === 'checkbox' || el.type === 'radio' ? String(el.checked) : el.value;
  }
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return el.value;
  }
  return el.getAttribute('aria-valuetext') ?? el.textContent?.trim() ?? '';
}

export function TaskDrawerBridge({
  drawerKey,
  onDirtyChange,
}: {
  drawerKey: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const markerRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const drawerEl = markerRef.current?.closest<HTMLElement>('[role="dialog"]');
    if (!drawerEl) return;
    drawerEl.setAttribute('data-ipd-ops-drawer', drawerKey);
    const selector = 'input:not([type="hidden"]), textarea, select:not([aria-hidden="true"]), [data-rd-select-trigger]';
    const initialValues = new Map<Element, string>();
    const changedInputs = new Set<Element>();
    let changedUnknown = false;

    for (const input of drawerEl.querySelectorAll(selector)) {
      if (input.closest('[role="dialog"]') === drawerEl) {
        initialValues.set(input, taskControlValue(input));
      }
    }
    onDirtyChange?.(false);

    const rememberControl = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== drawerEl) return;
      if (target.matches(selector) && !initialValues.has(target)) {
        initialValues.set(target, taskControlValue(target));
      }
    };
    const markChanged = (event: Event) => {
      if (!(event.target instanceof Element) || event.target.closest('[role="dialog"]') !== drawerEl) return;
      let source: Element = event.target;
      if (source instanceof HTMLSelectElement && source.getAttribute('aria-hidden') === 'true') {
        if (!event.bubbles) return;
        source = source.closest('.sw-select')?.querySelector('[data-rd-select-trigger]') ?? source;
      }
      const baseline = initialValues.get(source);
      if (baseline === undefined) changedUnknown = true;
      else if (baseline === taskControlValue(source)) changedInputs.delete(source);
      else changedInputs.add(source);
      onDirtyChange?.(changedUnknown || changedInputs.size > 0);
    };
    const handleEscapeCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      const target = event.target instanceof Element ? event.target : drawerEl.ownerDocument.activeElement;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== drawerEl) return;
      const expandedCombobox = target.closest('[role="combobox"][aria-expanded="true"]:not([data-state="open"])');
      if (expandedCombobox && drawerEl.contains(expandedCombobox)) {
        event.preventDefault();
      }
    };
    const win = drawerEl.ownerDocument.defaultView;
    win?.addEventListener('keydown', handleEscapeCapture, true);
    drawerEl.addEventListener('focusin', rememberControl, true);
    drawerEl.addEventListener('input', markChanged, true);
    drawerEl.addEventListener('change', markChanged, true);
    return () => {
      win?.removeEventListener('keydown', handleEscapeCapture, true);
      drawerEl.removeEventListener('focusin', rememberControl, true);
      drawerEl.removeEventListener('input', markChanged, true);
      drawerEl.removeEventListener('change', markChanged, true);
      onDirtyChange?.(false);
    };
  }, [drawerKey, onDirtyChange]);

  return <span ref={markerRef} hidden aria-hidden="true" />;
}
