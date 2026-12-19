// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { suspendRuntimeTheme } from '../src/client/runtime-theme';

const ALL_VARS = [
  '--primary',
  '--sidebar-primary',
  '--sw-domain-dark-tint',
  '--sw-domain-dark-border',
  '--sw-domain-dark-fg',
  '--sw-domain-dark-solid-bg',
] as const;

afterEach(() => {
  document.querySelector('style#sw-runtime-theme')?.remove();
  for (const key of ALL_VARS) {
    document.documentElement.style.removeProperty(key);
  }
});

describe('suspendRuntimeTheme', () => {
  it('suspends light palette vars while preserving --sw-domain-dark-* tokens and restores light vars on exit', () => {
    const root = document.documentElement.style;
    const style = document.createElement('style');
    style.id = 'sw-runtime-theme';

    const tokens: Record<(typeof ALL_VARS)[number], string> = {
      '--primary': 'hsl(258 54% 42%)',
      '--sidebar-primary': 'hsl(258 54% 42%)',
      '--sw-domain-dark-tint': 'hsl(258 45% 20%)',
      '--sw-domain-dark-border': 'hsl(258 45% 35%)',
      '--sw-domain-dark-fg': 'hsl(258 90% 82%)',
      '--sw-domain-dark-solid-bg': 'hsl(258 62% 56%)',
    };

    for (const [key, value] of Object.entries(tokens)) {
      root.setProperty(key, value);
    }
    style.textContent = `:root:root :is(.sw-shell-root, .sw-workbench-root) { ${Object.entries(tokens)
      .map(([key, value]) => `${key}: ${value};`)
      .join(' ')} }`;
    document.head.appendChild(style);

    const restore = suspendRuntimeTheme(document);

    expect(style.media).toBe('not all');
    expect(root.getPropertyValue('--primary')).toBe('');
    expect(root.getPropertyValue('--sidebar-primary')).toBe('');

    expect(root.getPropertyValue('--sw-domain-dark-tint')).toBe(tokens['--sw-domain-dark-tint']);
    expect(root.getPropertyValue('--sw-domain-dark-border')).toBe(tokens['--sw-domain-dark-border']);
    expect(root.getPropertyValue('--sw-domain-dark-fg')).toBe(tokens['--sw-domain-dark-fg']);
    expect(root.getPropertyValue('--sw-domain-dark-solid-bg')).toBe(tokens['--sw-domain-dark-solid-bg']);

    restore();

    expect(style.hasAttribute('media')).toBe(false);
    expect(root.getPropertyValue('--primary')).toBe(tokens['--primary']);
    expect(root.getPropertyValue('--sidebar-primary')).toBe(tokens['--sidebar-primary']);
    expect(root.getPropertyValue('--sw-domain-dark-tint')).toBe(tokens['--sw-domain-dark-tint']);
    expect(root.getPropertyValue('--sw-domain-dark-border')).toBe(tokens['--sw-domain-dark-border']);
    expect(root.getPropertyValue('--sw-domain-dark-fg')).toBe(tokens['--sw-domain-dark-fg']);
    expect(root.getPropertyValue('--sw-domain-dark-solid-bg')).toBe(tokens['--sw-domain-dark-solid-bg']);
  });
});
