import { createContext, useEffect, useLayoutEffect, useState } from 'react';

const useBrowserLayoutEffect = typeof document === 'undefined' ? useEffect : useLayoutEffect;

export type PlanningColorScheme = 'light' | 'dark';
export const PlanningTheme = createContext<PlanningColorScheme>('light');

export function usePlanningShell(boundary: HTMLElement | null) {
  const shell = boundary?.closest('.sw-shell-root');
  const [theme, setTheme] = useState<PlanningColorScheme>('light');

  useBrowserLayoutEffect(() => {
    const root = document.documentElement;
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const updateTheme = () => {
      const shellTheme = shell?.getAttribute('data-theme');
      const dark = root.classList.contains('dark') || shell?.classList.contains('dark') ||
        (shellTheme === 'dark' || (shellTheme !== 'light' && (root.dataset.theme === 'dark' ||
          (root.dataset.theme !== 'light' && system.matches))));
      setTheme(dark ? 'dark' : 'light');
    };
    updateTheme();
    const appearance = new MutationObserver(updateTheme);
    const options = { attributes: true, attributeFilter: ['class', 'data-theme'] };
    appearance.observe(root, options);
    if (shell) appearance.observe(shell, options);
    system.addEventListener('change', updateTheme);
    return () => {
      appearance.disconnect();
      system.removeEventListener('change', updateTheme);
    };
  }, [shell]);

  return { shared: Boolean(shell), theme };
}
