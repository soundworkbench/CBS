import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { compareParameters } from '../src/client/products';
import { beijingTime, type InsightsRow } from '../src/client/api';
import { ExternalLink, RowList } from '../src/client/components';

const css = readFileSync(new URL('../src/client/styles.css', import.meta.url), 'utf8');

describe('ADR-0002 client', () => {
  it('scopes authored styles to the Insights root', () => {
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(([, selector]) => selector.trim());
    expect(selectors.length).toBeGreaterThan(30);
    for (const selector of selectors) {
      if (selector.startsWith('@media ') || selector === '@starting-style') continue;
      const scoped = /^(?:html(?:\.dark|\[data-theme="dark"\]) )?\.cry-ins-root(?=[.\s:{[]|$)/;
      expect(selector.split(',').every((part) => scoped.test(part.trim()))).toBe(true);
    }
  });

  it('keeps selected controls and their counts readable when hovered', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const declarations = (selector: string) => rules.filter(([, selectors]) =>
      selectors.split(',').some((part) => part.trim() === selector)).map(([, , styles]) => styles).join('\n');
    const pressed = '.cry-ins-root .cry-ins-chips button[aria-pressed="true"]';
    expect(declarations(pressed)).toContain('color: var(--primary);');
    const hovered = pressed + ':not(:disabled):hover';
    const hover = declarations(hovered);
    expect(hover).toMatch(/background: color-mix\(in srgb, var\(--primary\) \d+%, var\(--card\)\);/);
    expect(hover).toContain('filter: none;');
    expect(declarations(hovered + ' > small')).toContain('color: inherit;');
  });

  it('aligns comparison table typography and avoids anywhere word-splitting on lists and product names', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const declarations = (selector: string) => rules.filter(([, selectors]) =>
      selectors.split(',').some((part) => part.trim() === selector)).map(([, , styles]) => styles).join('\n');

    const compareMeta = declarations('.cry-ins-root .cry-ins-compare-meta');
    expect(compareMeta).toContain('font-size: 13px;');
    expect(compareMeta).not.toContain('font-size: 12px;');

    const compareSources = declarations('.cry-ins-root .cry-ins-compare-sources a');
    expect(compareSources).toContain('font-size: 14px;');
    expect(compareSources).toContain('line-height: 20px;');
    expect(compareSources).not.toContain('font-size: 12px;');

    const listStrong = declarations('.cry-ins-root .cry-ins-list strong');
    expect(listStrong).not.toContain('overflow-wrap: anywhere');
    expect(listStrong).toContain('overflow-wrap: break-word;');
    expect(listStrong).toContain('word-break: normal;');
    expect(listStrong).toContain('min-width: 0;');

    const listRow = declarations('.cry-ins-root .cry-ins-list .cry-ins-interactive-row');
    expect(listRow).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(listRow).toContain('min-width: 0;');

    const productName = declarations('.cry-ins-root .cry-ins-product-name');
    expect(productName).not.toContain('overflow-wrap: anywhere');
    expect(productName).toContain('overflow-wrap: break-word;');
    expect(productName).toContain('word-break: normal;');
    expect(productName).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(productName).toContain('min-width: 0;');
  });

  it('keeps shell geometry and uses shared semantic tokens for workbench cards', () => {
    expect(css).not.toMatch(/cry-ins-(sidebar|inset-nav|segment-indicator)/);
    expect(css).not.toMatch(/sw-stat-grid[^{}]*\{[^}]*(?:grid-template-columns|gap:)/);
    expect(css).toMatch(/sw-page-shell[^{}]*\{[^}]*gap: var\(--sw-section-gap, 14px\);[^}]*padding: var\(--sw-page-pad-y, 16px\) var\(--sw-page-pad-x, 20px\);/);
    expect(css).toMatch(/\.cry-ins-preview\s*\{\s*padding: 12px 20px 0;\s*\}/);
    for (const token of ['--primary', '--border', '--card', '--foreground', '--card-foreground', '--radius']) expect(css).toContain('var(' + token);
    expect(css).not.toMatch(/--(?:cs|cry-ins|ins)-/);
    expect(css).toMatch(/\.sw-card:not\(\.sw-stat-card\)\s*\{[^}]*padding: 16px;[^}]*border: 1px solid var\(--border\);/);
    expect(css).not.toMatch(/\.sw-card[^{}]*\{[^}]*box-shadow:/);
    expect(css).not.toMatch(/sw-table-frame[^{}]*\{[^}]*(?:border:|border-radius:)/);
    expect(css).toMatch(/\.cry-ins-story-summary\s*\{[^}]*font-size: 14px;/);
    expect(css).toMatch(/\.cry-ins-story-summary,\s*\.cry-ins-root \.cry-ins-digest-item p\s*\{\s*line-height: 1\.6;/);
    expect(css).toContain('html.dark .cry-ins-root');
    expect(css).toContain('html[data-theme="dark"] .cry-ins-root');
  });

  it('opens only absolute HTTP links and sets safe new-tab behavior', () => {
    const link = (value: string) => renderToStaticMarkup(React.createElement(ExternalLink, { value, children: '原文' }));
    expect(link('https://example.org/article')).toContain('target="_blank" rel="noopener noreferrer"');
    expect(link('http://example.org/article')).toContain('href="http://example.org/article"');
    for (const value of ['javascript:alert(1)', 'data:text/html,example', '//example.org/article', 'http://',
      'https://example.org\\redirect.example.org', 'https://fixture@example.org']) expect(link(value)).toBe('');
  });

  it('aligns parameters by source key and condition, preserving missing values and highlighting differences', () => {
    const row = (id: string, value: number, additional = false): InsightsRow => ({
      id, sourceId: id, section: 'products', nodeType: null, changedAt: null, hasImage: false,
      payload: { specs: [
        { key: 'f', label: '频率', condition: '标准', value, unit: 'Hz' },
        ...(additional ? [{ key: 'f', label: '频率', condition: '高湿度', value: 50, unit: 'Hz' }] : []),
        { key: 'p', label: '功率', value: 0, unit: 'W' },
      ] },
    });
    expect(compareParameters([row('model-one', 100), row('model-two', 200, true)])).toMatchObject([
      { label: '频率', condition: '标准', values: ['100 Hz', '200 Hz'], different: true },
      { label: '功率', values: ['0 W', '0 W'], different: false },
      { label: '频率', condition: '高湿度', values: ['—', '50 Hz'], different: true },
    ]);
  });

  it('renders news and tender metadata in Chinese and uses Beijing time across the date boundary', () => {
    const publication = '2026-12-09T17:27:37.000Z';
    const row = (section: InsightsRow['section'], payload: InsightsRow['payload']): InsightsRow => ({
      id: section, sourceId: section, section, nodeType: null, changedAt: null, hasImage: false,
      payload: { ...payload, publishedAt: publication },
    });
    const markup = renderToStaticMarkup(React.createElement(RowList, { rows: [
      row('news', { title: '行业新动态', category: 'award', sourceName: '行业资讯' }),
      row('tenders', { title: '设备采购', region: 'overseas', status: 'award', budget: 8000, currency: 'USD', deadline: '2026-12-15' }),
      { ...row('tenders', { title: '采购取消', region: 'domestic', status: 'cancelled' }), id: 'cancelled-tender' },
      row('industries', { name: '行业场景', kind: 'industry' }),
    ], open: () => {} }));
    expect(markup).toContain('2026-12-10 01:27 · 行业资讯 · 荣誉');
    expect(markup).toContain('2026-12-10 · 海外 · 已中标 · 预算 约 5.8 万元 · 截止 2026-12-15');
    expect(markup).toContain('2026-12-10 · 国内 · 已取消');
    expect(markup).toContain('行业场景</strong><span>行业');
    expect(markup).not.toContain(publication);
    expect(beijingTime(publication, true)).toBe('12-10 01:27');
    expect(beijingTime('2026-12-09 09:00')).toBe('2026-12-09 09:00');
    expect(beijingTime('2026-12-09T01:30:00Z')).toBe('2026-12-09 09:30');
  });
});
