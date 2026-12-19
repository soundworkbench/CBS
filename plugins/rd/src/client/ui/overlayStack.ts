import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';

const OVERLAY_BASE = 1100;
export const OVERLAY_LAYER = `var(--rd-overlay-order, ${OVERLAY_BASE})`;
export const FLOATING_ACTION_LAYER = 1090;

interface OverlayOptions {
  requestClose: () => void;
  canClose?: () => boolean;
  protectChanges?: boolean;
  isDirty?: boolean;
  modal?: boolean;
  initialFocus?: string;
  contentKey?: string;
}

interface OverlayEntry {
  element: HTMLElement;
  layer: HTMLElement;
  opener: HTMLElement | null;
  requestClose: (reason: 'escape' | 'backdrop' | 'explicit') => boolean;
  options: MutableRefObject<OverlayOptions>;
}

const stack: OverlayEntry[] = [];
const focusSelector = [
  'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', '[contenteditable="true"]', '[tabindex]',
].join(', ');

function focusable(element: HTMLElement) {
  let nodes = Array.from(element.querySelectorAll<HTMLElement>(focusSelector))
    .filter((node) => node.tabIndex >= 0 && !node.matches(':disabled') && !node.closest('[hidden], [inert]'));
  if (element.getClientRects().length) nodes = nodes.filter((node) => node.getClientRects().length);
  return nodes;
}

function controlValue(element: Element): string {
  if (element.hasAttribute('data-rd-select-trigger')) return element.getAttribute('data-value') ?? '';
  if (element instanceof HTMLInputElement) {
    if (element.type === 'checkbox' || element.type === 'radio') return String(element.checked);
    return element.value;
  }
  if (element instanceof HTMLSelectElement) {
    return JSON.stringify(Array.from(element.selectedOptions, (option) => option.value));
  }
  if (element instanceof HTMLTextAreaElement) return element.value;
  return element.textContent ?? '';
}

function focusOverlay(entry: OverlayEntry) {
  const { initialFocus } = entry.options.current;
  const preferred = initialFocus && entry.element.querySelector<HTMLElement>(initialFocus);
  (preferred || focusable(entry.element)[0] || entry.element).focus({ preventScroll: true });
}

function updateOrder() {
  stack.forEach(({ layer }, index) => layer.style.setProperty('--rd-overlay-order', String(OVERLAY_BASE + index)));
}

function ownsOpenSelect(dialog: HTMLElement) {
  const own = (node: Element) => node.closest('[role="dialog"]') === dialog &&
    !node.closest('[hidden], [inert], [data-state="closed"][role="listbox"]');
  const active = document.activeElement?.closest('[data-rd-select-content][role="listbox"][data-state="open"]');
  for (const trigger of dialog.querySelectorAll('[data-rd-select-trigger][aria-expanded="true"]')) {
    if (!own(trigger)) continue;
    const id = trigger.getAttribute('aria-controls');
    const list = id && document.getElementById(id);
    if (list && own(list) && list.matches('[data-rd-select-content][role="listbox"][data-state="open"]')) return true;
    if (!list && trigger === document.activeElement) return true;
  }
  return Boolean(active && own(active));
}

function onKeyDown(event: KeyboardEvent) {
  const top = stack.at(-1);
  if (!top || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  const nativeDialog = document.activeElement?.closest('dialog[open]');
  if (nativeDialog && !top.element.contains(nativeDialog)) return;
  // A nested confirmation owns Escape and Tab until it closes.
  if (top.element.querySelector('[role="alertdialog"][data-state="open"]')) return;
  if (event.key === 'Escape' && event.target instanceof HTMLInputElement &&
      event.target.matches('[data-person-picker][aria-expanded="true"]') && top.element.contains(event.target)) return;
  // The open list owns Escape, Tab and focus restoration before the parent dialog.
  if ((event.key === 'Escape' || event.key === 'Tab') && ownsOpenSelect(top.element)) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) top.requestClose('escape');
  }
  if (event.key !== 'Tab' || top.options.current.modal === false) return;
  const nodes = focusable(top.element);
  const target = document.activeElement;
  const index = nodes.findIndex((node) => node === target);
  const next = event.shiftKey && index <= 0 ? nodes.at(-1)
    : !event.shiftKey && (index === -1 || index === nodes.length - 1) ? nodes[0] : null;
  if (next || !nodes.length) {
    event.preventDefault();
    (next ?? top.element).focus({ preventScroll: true });
  }
}

export function requestOverlayDismiss(element: HTMLElement, reason: 'backdrop' | 'explicit' = 'backdrop') {
  const top = stack.at(-1);
  return (top?.element === element || top?.layer === element) && top.requestClose(reason);
}

export function dismissOverlayFromButton(event: { currentTarget: HTMLElement }) {
  const overlay = event.currentTarget.closest<HTMLElement>('[role="dialog"]');
  if (overlay) requestOverlayDismiss(overlay, 'explicit');
}

export function isOverlayTop(element: HTMLElement | null | undefined) {
  return Boolean(element && stack.at(-1)?.element === element);
}

export function useOverlay(open: boolean, ref: RefObject<HTMLElement | null>, options: OverlayOptions) {
  const optionsRef = useRef(options);
  const pendingFocusRestore = useRef<(() => void) | null>(null);
  optionsRef.current = options;
  useLayoutEffect(() => {
    // For a sheet that stays mounted, restore after React finishes resetting focus for the commit.
    pendingFocusRestore.current?.();
    pendingFocusRestore.current = null;
    const element = ref.current;
    if (!open || !element) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const layer = element.closest<HTMLElement>('[data-rd-overlay-layer]') ?? element;
    const initialValues = new WeakMap<Element, string>();
    const changedInputs = new Set<Element>();
    let contentKey = optionsRef.current.contentKey;
    let changedUnknown = false;
    const snapshot = () => {
      for (const input of element.querySelectorAll('input, textarea, select, [data-rd-select-trigger], [contenteditable="true"]')) {
        if (input.closest('[role="dialog"]') === element) initialValues.set(input, controlValue(input));
      }
    };
    snapshot();
    // A deferred panel can mount its controls after the dialog opens.
    const rememberControl = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || target.closest('[role="dialog"]') !== element) return;
      if (contentKey !== optionsRef.current.contentKey) {
        contentKey = optionsRef.current.contentKey;
        changedUnknown = false;
        changedInputs.clear();
        snapshot();
      }
      if (target.matches('[data-rd-select-trigger]') && !initialValues.has(target)) {
        initialValues.set(target, controlValue(target));
      }
    };
    const markChanged = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      if (event.target.closest('[role="dialog"]') !== element) return;
      if (contentKey !== optionsRef.current.contentKey) {
        changedInputs.clear();
        changedUnknown = false;
        contentKey = optionsRef.current.contentKey;
      }
      // Radix forms use a hidden native select. Use the same stable trigger for
      // its change event and for the custom input event outside forms.
      let source = event.target;
      if (source instanceof HTMLSelectElement && source.getAttribute('aria-hidden') === 'true') {
        if (!event.bubbles) return;
        source = source.closest('.sw-select')?.querySelector('[data-rd-select-trigger]') ?? source;
      }
      const baseline = initialValues.get(source);
      if (baseline === undefined) changedUnknown = true;
      else if (baseline === controlValue(source)) changedInputs.delete(source);
      else changedInputs.add(source);
    };
    const entry: OverlayEntry = {
      element, layer, opener, options: optionsRef,
      requestClose(reason) {
        const settings = optionsRef.current;
        if (settings.canClose?.() === false) return false;
        const isDirty = settings.isDirty ?? (contentKey === settings.contentKey && (changedUnknown || changedInputs.size > 0));
        if (settings.protectChanges && isDirty) {
          if (reason === 'backdrop' || !window.confirm('放弃未保存的修改？')) return false;
        }
        settings.requestClose();
        return true;
      },
    };
    if (!stack.length) window.addEventListener('keydown', onKeyDown, true);
    stack.push(entry);
    updateOrder();
    element.addEventListener('focusin', rememberControl, true);
    element.addEventListener('input', markChanged, true);
    element.addEventListener('change', markChanged, true);
    if (!element.contains(opener)) focusOverlay(entry);

    return () => {
      element.removeEventListener('focusin', rememberControl, true);
      element.removeEventListener('input', markChanged, true);
      element.removeEventListener('change', markChanged, true);
      const isTop = stack.at(-1) === entry;
      stack.splice(stack.indexOf(entry), 1);
      layer.style.removeProperty('--rd-overlay-order');
      updateOrder();
      if (!stack.length) window.removeEventListener('keydown', onKeyDown, true);
      if (!isTop) return;
      pendingFocusRestore.current = () => {
        const next = stack.at(-1);
        if (opener?.isConnected && (!next || next.element.contains(opener))) {
          opener.focus({ preventScroll: true });
        } else if (next) {
          focusOverlay(next);
        }
      };
    };
  }, [open, ref]);
  useLayoutEffect(() => () => {
    pendingFocusRestore.current?.();
    pendingFocusRestore.current = null;
  }, []);
}
