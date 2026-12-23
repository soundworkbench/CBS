import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const cssPath = resolve(dirname(fileURLToPath(import.meta.url)), '../src/client/styles.css');
const css = readFileSync(cssPath, 'utf8');
const root = postcss.parse(css);

function rulesMatching(predicate: (selector: string) => boolean) {
  const matched: Array<{ selector: string; decls: Record<string, string> }> = [];
  root.walkRules((rule) => {
    for (const selector of rule.selectors) {
      if (!predicate(selector)) continue;
      const decls: Record<string, string> = {};
      rule.walkDecls((decl) => {
        decls[decl.prop] = decl.value;
      });
      matched.push({ selector, decls });
    }
  });
  return matched;
}

function declsFor(selector: string) {
  const merged: Record<string, string> = {};
  for (const rule of rulesMatching((s) => s === selector)) {
    Object.assign(merged, rule.decls);
  }
  return merged;
}

describe('planning table typography cleanup', () => {
  it('restores market matrix table scale and separates interactive cells from empty placeholders', () => {
    const tableDecls = declsFor('.plan-market-table');
    expect(tableDecls['font-size']).not.toBe('12px');
    expect(tableDecls['font-variant-numeric']).toBe('tabular-nums');

    const headerDecls = declsFor('.plan-market-table thead th');
    expect(headerDecls['font-size']).toBe('12px');
    expect(headerDecls['font-weight']).toBe('600');

    expect(css).not.toMatch(/font:\s*650\s+13px\/1/);

    const sharedCellEmptyRules = rulesMatching(
      (s) => s.includes('.plan-market-cell') && s.includes('.plan-market-empty'),
    );
    expect(sharedCellEmptyRules).toEqual([]);

    let sharedSelectorBlock = false;
    root.walkRules((rule) => {
      const hasCell = rule.selectors.some((s) => s.includes('.plan-market-cell'));
      const hasEmpty = rule.selectors.some((s) => s.includes('.plan-market-empty'));
      if (hasCell && hasEmpty) sharedSelectorBlock = true;
    });
    expect(sharedSelectorBlock).toBe(false);

    const cellDecls = declsFor('.plan-market-table .plan-market-cell');
    expect(cellDecls['font-size']).toBe('inherit');
    expect(cellDecls['font-weight']).toBe('500');
    expect(cellDecls['line-height']).toBe('1.4');

    const emptyDecls = declsFor('.plan-market-empty');
    expect(emptyDecls.color).toBe('var(--muted-foreground)');
    expect(emptyDecls['font-weight']).toBe('400');
    expect(emptyDecls.border).toBeUndefined();
    expect(emptyDecls['background-color']).toBeUndefined();
  });

  it('uses word-boundary wrapping instead of overflow-wrap: anywhere in wrap-text grid cells and waist architecture nodes', () => {
    const wrapCellDecls = declsFor('.plan-grid .ag-cell.ag-cell-wrap-text');
    expect(wrapCellDecls['overflow-wrap']).toBe('break-word');
    expect(wrapCellDecls['word-break']).toBe('normal');
    expect(wrapCellDecls['white-space']).toBe('pre-wrap');

    const waistSelectors = [
      '.plan-waist-col',
      '.plan-waist-group',
      '.plan-main .plan-waist-node[data-slot="button"]',
      '.plan-waist .plan-waist-node[data-slot="button"]',
      '.plan-main .plan-waist-node--group[data-slot="button"]',
      '.plan-waist .plan-waist-node--group[data-slot="button"]',
      '.plan-main .plan-waist-node--sub[data-slot="button"]',
      '.plan-waist .plan-waist-node--sub[data-slot="button"]',
      '.plan-node-name',
    ];
    for (const selector of waistSelectors) {
      const decls = declsFor(selector);
      expect(decls['overflow-wrap'], selector).toBe('break-word');
      expect(decls['word-break'], selector).toBe('normal');
    }
  });

  it('does not compress shared StatusPill inside waist architecture nodes to 10px', () => {
    const statusPillRules = rulesMatching(
      (s) => s.includes('.plan-waist-node') && s.includes('.sw-status-pill'),
    );
    expect(statusPillRules).toEqual([]);
  });

  it('converges table total and difference weights away from 650/700', () => {
    const tableWeightSelectors = [
      '.plan-market-table tr > :last-child',
      '.plan-market-table tfoot :is(th, td)',
      '.plan-static-chapter [data-total="true"]',
      '.plan-static-chapter [data-difference="true"]',
      '.plan-grid .ag-cell.plan-grid-difference',
      '.plan-grid .ag-cell.plan-grid-positive',
      '.plan-grid .ag-cell.plan-grid-total',
      '.sw-data-table :is([data-difference="shortfall"], [data-difference="surplus"])',
    ];
    for (const selector of tableWeightSelectors) {
      const weight = declsFor(selector)['font-weight'];
      expect(weight, selector).toBeDefined();
      expect(['500', '600'], `${selector} font-weight=${weight}`).toContain(weight);
    }
  });
});
