// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../src/client/styles.css'), 'utf8');

describe('QMS theme tokens', () => {
  it('uses semantic colors without hex literals', () => {
    expect(css).not.toMatch(/#[\da-f]{3,8}\b/i);
  });

  it('maps legacy surfaces when dark mode is on an ancestor or the QMS root', () => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    try {
      const rules = Array.from(style.sheet!.cssRules).filter((rule): rule is CSSStyleRule => rule.type === CSSRule.STYLE_RULE);
      const token = (element: Element, property: string) => rules
        .filter(rule => element.matches(rule.selectorText))
        .map(rule => rule.style.getPropertyValue(property))
        .filter(Boolean).at(-1);
      const host = document.createElement('div');
      const root = document.createElement('div');
      root.className = 'sw-qms-root';
      host.append(root);
      for (const target of [host, root]) {
        target.dataset.theme = 'dark';
        expect(token(root, '--sw-surface')).toBe('var(--card)');
        delete target.dataset.theme;
        target.classList.add('dark');
        expect(token(root, '--sw-surface')).toBe('var(--card)');
        target.classList.remove('dark');
      }
      const drawer = document.createElement('div');
      drawer.className = 'sw-detail-drawer';
      root.append(drawer);
      const title = document.createElement('h2');
      title.className = 'sw-detail-drawer-title';
      drawer.append(title);
      expect(token(drawer, 'background')).toBe('var(--card)');
      expect(token(drawer, 'color')).toBe('var(--card-foreground, var(--foreground))');
      expect(token(title, 'color')).toBe('var(--card-foreground, var(--foreground))');
    } finally {
      style.remove();
    }
  });
});
