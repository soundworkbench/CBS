import React, { forwardRef, useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

function enabledTabs(list: HTMLDivElement): HTMLButtonElement[] {
  return Array.from(list.querySelectorAll<HTMLButtonElement>('button[role="tab"]:not(:disabled)'))
    .filter((tab) => tab.closest('[role="tablist"]') === list && !tab.closest('[hidden], [inert]'));
}

export const TabList = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(function TabList(
  { onKeyDown, ...props }, forwardedRef,
) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const syncTabStops = () => {
      const tabs = enabledTabs(list);
      const selected = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? tabs[0];
      for (const tab of tabs) tab.tabIndex = tab === selected ? 0 : -1;
    };
    syncTabStops();
    const observer = new MutationObserver(syncTabStops);
    observer.observe(list, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['aria-selected', 'disabled', 'hidden', 'inert'] });
    return () => observer.disconnect();
  });

  return <div {...props} role="tablist" ref={(element) => {
    ref.current = element;
    if (typeof forwardedRef === 'function') forwardedRef(element);
    else if (forwardedRef) forwardedRef.current = element;
  }} onKeyDown={(event) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = enabledTabs(event.currentTarget);
    const current = tabs.findIndex((tab) => tab === event.target);
    if (current < 0) return;
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const next = event.key === 'Home' ? tabs[0]
      : event.key === 'End' ? tabs.at(-1) : tabs[(current + offset + tabs.length) % tabs.length];
    if (!next) return;
    event.preventDefault();
    next.focus();
    if (next.getAttribute('aria-selected') !== 'true') next.click();
  }} />;
});
