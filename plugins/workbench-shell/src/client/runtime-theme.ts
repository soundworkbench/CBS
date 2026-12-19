// The web host writes the light palette both inline on <html> and in one
// scoped style rule. It can replace the rule after a cached bootstrap.
const PRESERVED_DARK_PREFIX = '--sw-domain-dark-';

export function suspendRuntimeTheme(doc: Document) {
  const root = doc.documentElement.style;
  const saved = new Map<string, string>();
  let active: HTMLStyleElement | null = null;
  let media: string | null = null;

  function suspend() {
    const style = doc.querySelector<HTMLStyleElement>('style#sw-runtime-theme');
    if (style !== active) {
      active = style;
      media = style?.getAttribute('media') ?? null;
      saved.clear();
    }
    const rule = style?.sheet?.cssRules[0];
    if (!style || !(rule instanceof CSSStyleRule)) return;
    if (style.media !== 'not all') style.media = 'not all';
    for (const key of Array.from(rule.style)) {
      if (key.startsWith(PRESERVED_DARK_PREFIX)) continue;
      const value = root.getPropertyValue(key);
      // The host can derive additional scoped tokens without an inline copy.
      if (key.startsWith('--') && value && value.trim() === rule.style.getPropertyValue(key).trim()) {
        saved.set(key, value);
        root.removeProperty(key);
      }
    }
    for (const key of saved.keys()) {
      if (!rule.style.getPropertyValue(key)) saved.delete(key);
    }
  }

  suspend();
  const observer = new MutationObserver(suspend);
  observer.observe(doc.head, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    if (!active?.isConnected) return;
    if (media === null) active.removeAttribute('media');
    else active.media = media;
    for (const [key, value] of saved) {
      if (!root.getPropertyValue(key)) root.setProperty(key, value);
    }
  };
}
