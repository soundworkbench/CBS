import { useCallback, useEffect, useRef } from 'react';

function isUsableOpener(element: HTMLElement | null): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if (element === document.body || element === document.documentElement) return false;
  if ('disabled' in element && Boolean((element as { disabled?: boolean }).disabled)) return false;
  if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return false;
  return true;
}

export function useDialogReturnFocus(enabled = true) {
  const openerRef = useRef<HTMLElement | null>(
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );

  const onCloseAutoFocus = useCallback((event: Event) => {
    if (!enabled) return;
    const opener = openerRef.current;
    if (!isUsableOpener(opener)) return;
    event.preventDefault();
    opener.focus();
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    return () => {
      const restore = () => {
        if (typeof document === 'undefined') return;
        const active = document.activeElement;
        if (!active || active === document.body || active === document.documentElement) {
          const opener = openerRef.current;
          if (isUsableOpener(opener)) opener.focus();
        }
      };
      queueMicrotask(restore);
      if (typeof window !== 'undefined') window.setTimeout(restore, 0);
    };
  }, [enabled]);

  return onCloseAutoFocus;
}
