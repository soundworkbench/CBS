// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../src/client/styles.css'), 'utf8');

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) {
    throw new Error(`CSS rule not found for selector: ${selector}`);
  }
  return match[1];
}

describe('QMS theme tokens', () => {
  it('uses semantic colors without hex literals', () => {
    expect(css).not.toMatch(/#[\da-f]{3,8}\b/i);
  });

  it('keeps table typography rules aligned with shared body text', () => {
    const codeMono = ruleBody('.sw-qms-root .qms-code-mono');
    expect(codeMono).not.toMatch(/ui-monospace|monospace/i);
    expect(codeMono).not.toMatch(/\b13px\b/);
    expect(codeMono).not.toMatch(/font-weight\s*:\s*600\b/);
    expect(codeMono).toMatch(/font-variant-numeric\s*:\s*tabular-nums/);
    expect(codeMono).toMatch(/white-space\s*:\s*nowrap/);
    expect(codeMono).toMatch(/overflow-wrap\s*:\s*normal/);
    expect(codeMono).toMatch(/word-break\s*:\s*normal/);

    const mutedText = ruleBody('.sw-qms-root .qms-muted-text');
    expect(mutedText).not.toMatch(/font-size\s*:\s*13px/);
    expect(mutedText).not.toMatch(/font-size\s*:/);
    expect(mutedText).toMatch(/color\s*:\s*var\(--muted-foreground\)/);

    const complianceText = ruleBody('.sw-qms-root .qms-compliance-text');
    expect(complianceText).not.toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(complianceText).toMatch(/white-space\s*:\s*pre-wrap/);
    expect(complianceText).toMatch(/overflow-wrap\s*:\s*normal/);
    expect(complianceText).toMatch(/word-break\s*:\s*normal/);

    const rmaTicket = ruleBody('.sw-qms-root .qms-rma-ticket');
    expect(rmaTicket).not.toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(rmaTicket).toMatch(/overflow-wrap\s*:\s*break-word/);

    const rmaCanvas = ruleBody('.sw-qms-root .qms-rma-canvas');
    expect(rmaCanvas).not.toMatch(/overflow-wrap\s*:\s*anywhere/);
    expect(rmaCanvas).toMatch(/overflow-wrap\s*:\s*break-word/);
  });

  it('tightens fallback padding and non-heading body typography while keeping section titles at 14px', () => {
    expect(css).not.toMatch(/padding[^;]*\b24px\b/);

    const fallback = ruleBody('.sw-qms-root .qms-panel-fallback');
    expect(fallback).toMatch(/padding\s*:\s*16px/);
    expect(fallback).toMatch(/font-size\s*:\s*13px/);
    expect(fallback).toMatch(/line-height\s*:\s*18px/);

    const kvValue = ruleBody('.sw-qms-root .qms-kv-value');
    expect(kvValue).toMatch(/font-size\s*:\s*13px/);
    expect(kvValue).toMatch(/line-height\s*:\s*18px/);

    const sectionTitle = ruleBody('.sw-qms-root .qms-section-title');
    expect(sectionTitle).toMatch(/font-size\s*:\s*14px/);
  });

  it('does not privately override shared table header or active tab surfaces', () => {
    expect(css).not.toMatch(/\.sw-data-table\s+thead\s+th\b/);
    expect(css).not.toMatch(/\.sw-tabs\s*>\s*button\[role=['"]tab['"]\]\[aria-selected=['"]true['"]\]/);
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
