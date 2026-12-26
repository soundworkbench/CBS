import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/client/styles.css');
const css = readFileSync(cssPath, 'utf8');
const root = postcss.parse(css);

function topLevelDeclsFor(selector: string) {
  const merged: Record<string, string> = {};
  root.walkRules((rule) => {
    if (rule.parent?.type !== 'root') return;
    if (!rule.selectors.includes(selector)) return;
    rule.walkDecls((decl) => {
      merged[decl.prop] = decl.value;
    });
  });
  return merged;
}

function mediaDeclsFor(mediaParams: string, selector: string) {
  const merged: Record<string, string> = {};
  root.walkAtRules('media', (atRule) => {
    if (atRule.params !== mediaParams) return;
    atRule.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return;
      rule.walkDecls((decl) => {
        merged[decl.prop] = decl.value;
      });
    });
  });
  return merged;
}

describe('planning layout density and viewport directory height', () => {
  it('tightens shell padding, vertical rhythm, and card padding to high-density scale', () => {
    expect(topLevelDeclsFor('.wb-plan-root .sw-page-shell').padding).toBe('16px 20px');
    expect(mediaDeclsFor('(max-width: 640px)', '.wb-plan-root .sw-page-shell').padding).toBe('12px 16px');
    expect(topLevelDeclsFor('.sw-page-shell').padding).toBeUndefined();
    expect(mediaDeclsFor('(max-width: 640px)', '.sw-page-shell').padding).toBeUndefined();
    expect(topLevelDeclsFor('.space-y-6 > * + *')['margin-top']).toBe('16px');

    const cardSelectors = [
      '.plan-main .sw-card',
      '.plan-overview-card',
      '.plan-tech-tree',
      '.plan-tech-foundations',
      '.plan-unit-summary',
    ];
    for (const selector of cardSelectors) {
      expect(topLevelDeclsFor(selector).padding, selector).toBe('16px');
    }
  });

  it('removes the hardcoded 650px cap on the annual directory so it adapts to viewport height', () => {
    const directoryDecls = topLevelDeclsFor('.plan-annual-directory');
    expect(directoryDecls['max-height']).toBe(
      'calc(100dvh - var(--plan-shell-chrome, var(--plan-topbar, 0px)) - 24px)',
    );
    expect(directoryDecls['max-height']).not.toContain('650px');
  });
});
