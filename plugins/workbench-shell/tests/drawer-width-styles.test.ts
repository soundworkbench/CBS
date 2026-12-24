// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const stylesPath = resolve(__dirname, '../src/client/styles.css');
const css = readFileSync(stylesPath, 'utf8');

const SW_DRAWER_CLASS_RE = /\.sw-drawer(?=$|[\s,:.\[#])/;

interface CssRule {
  selector: string;
  body: string;
  width: string | null;
}

function parseTopLevelRules(source: string): CssRule[] {
  const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: CssRule[] = [];
  let cursor = 0;

  while (cursor < withoutComments.length) {
    const openIdx = withoutComments.indexOf('{', cursor);
    if (openIdx === -1) break;
    const prelude = withoutComments.slice(cursor, openIdx).trim();

    let depth = 1;
    let i = openIdx + 1;
    while (i < withoutComments.length && depth > 0) {
      if (withoutComments[i] === '{') depth += 1;
      else if (withoutComments[i] === '}') depth -= 1;
      i += 1;
    }

    const body = withoutComments.slice(openIdx + 1, i - 1).trim();
    cursor = i;

    if (!prelude || prelude.startsWith('@')) continue;

    const widthMatch = /(?:^|[;\s])width\s*:\s*([^;]+)/i.exec(body);
    rules.push({
      selector: prelude,
      body,
      width: widthMatch?.[1] ? widthMatch[1].trim() : null,
    });
  }

  return rules;
}

function splitSelectorList(selector: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (ch === '(') parenDepth += 1;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const part = selector.slice(start, i).trim();
      if (part) parts.push(part);
      start = i + 1;
    }
  }
  const tail = selector.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function resolveCascadeWidth(el: HTMLElement, orderedRules: readonly CssRule[]): string | null {
  let matchedWidth: string | null = null;
  for (const rule of orderedRules) {
    if (!rule.width) continue;
    const selectors = splitSelectorList(rule.selector).filter((s) => !s.includes('::'));
    if (selectors.some((sel) => el.matches(sel))) {
      matchedWidth = rule.width;
    }
  }
  return matchedWidth;
}

describe('drawer width styles', () => {
  const shellRules = parseTopLevelRules(css);

  it('scopes the legacy 440px .sw-drawer rule so DetailDrawer variants are excluded without misclassifying .sw-drawer-title', () => {
    const drawerWidthRules = shellRules.filter(
      (rule) => rule.width !== null && SW_DRAWER_CLASS_RE.test(rule.selector),
    );

    expect(drawerWidthRules).toHaveLength(1);
    const legacyRule = drawerWidthRules[0];
    expect(legacyRule).toBeDefined();
    if (!legacyRule) return;
    expect(legacyRule.selector).toBe(
      '.sw-shell-root .sw-drawer:not(.sw-detail-drawer):not([data-slot="detail-drawer"]):not([data-layout="split"])',
    );
    expect(legacyRule.width).toBe('min(440px, 100vw)');

    // Confirm .sw-drawer-title .sw-icon-button is NOT matched by the class-boundary regex.
    const titleIconRule = shellRules.find((rule) => rule.selector === '.sw-shell-root .sw-drawer-title .sw-icon-button');
    expect(titleIconRule).toBeDefined();
    if (!titleIconRule) return;
    expect(titleIconRule.width).toBe('32px');
    expect(SW_DRAWER_CLASS_RE.test(titleIconRule.selector)).toBe(false);
  });

  it('preserves 440px for legacy .sw-drawer while preventing override of DetailDrawer 520px / 600px / 720px / 760px widths', () => {
    const detailDrawerRules: CssRule[] = [
      {
        selector: '.sw-detail-drawer[data-size="sm"], [data-slot="detail-drawer"][data-size="default"]',
        body: 'width: min(520px, 100vw);',
        width: 'min(520px, 100vw)',
      },
      {
        selector: '.sw-detail-drawer[data-size="md"], [data-slot="detail-drawer"][data-size="wide"]',
        body: 'width: min(600px, 100vw);',
        width: 'min(600px, 100vw)',
      },
      {
        selector: '.sw-detail-drawer[data-size="lg"], [data-slot="detail-drawer"][data-size="lg"]',
        body: 'width: min(720px, 100vw);',
        width: 'min(720px, 100vw)',
      },
      {
        selector: '.sw-drawer[data-layout="split"]',
        body: 'width: min(760px, 100vw);',
        width: 'min(760px, 100vw)',
      },
    ];

    // Shell styles load after shared DetailDrawer styles in the host cascade.
    const cascade = [...detailDrawerRules, ...shellRules];

    const root = document.createElement('div');
    root.className = 'sw-shell-root';
    document.body.appendChild(root);

    try {
      const legacy = document.createElement('div');
      legacy.className = 'sw-modal sw-drawer';
      root.appendChild(legacy);

      const defaultDrawer = document.createElement('div');
      defaultDrawer.className = 'sw-modal sw-drawer sw-detail-drawer';
      defaultDrawer.setAttribute('data-slot', 'detail-drawer');
      defaultDrawer.setAttribute('data-size', 'sm');
      root.appendChild(defaultDrawer);

      const slotDefaultDrawer = document.createElement('div');
      slotDefaultDrawer.className = 'sw-modal sw-drawer';
      slotDefaultDrawer.setAttribute('data-slot', 'detail-drawer');
      slotDefaultDrawer.setAttribute('data-size', 'default');
      root.appendChild(slotDefaultDrawer);

      const wideDrawer = document.createElement('div');
      wideDrawer.className = 'sw-modal sw-drawer sw-detail-drawer';
      wideDrawer.setAttribute('data-slot', 'detail-drawer');
      wideDrawer.setAttribute('data-size', 'md');
      root.appendChild(wideDrawer);

      const slotWideDrawer = document.createElement('div');
      slotWideDrawer.className = 'sw-modal sw-drawer';
      slotWideDrawer.setAttribute('data-slot', 'detail-drawer');
      slotWideDrawer.setAttribute('data-size', 'wide');
      root.appendChild(slotWideDrawer);

      const lgDrawer = document.createElement('div');
      lgDrawer.className = 'sw-modal sw-drawer sw-detail-drawer';
      lgDrawer.setAttribute('data-slot', 'detail-drawer');
      lgDrawer.setAttribute('data-size', 'lg');
      root.appendChild(lgDrawer);

      const splitDrawer = document.createElement('div');
      splitDrawer.className = 'sw-modal sw-drawer';
      splitDrawer.setAttribute('data-layout', 'split');
      root.appendChild(splitDrawer);

      expect(resolveCascadeWidth(legacy, cascade)).toBe('min(440px, 100vw)');
      expect(resolveCascadeWidth(defaultDrawer, cascade)).toBe('min(520px, 100vw)');
      expect(resolveCascadeWidth(slotDefaultDrawer, cascade)).toBe('min(520px, 100vw)');
      expect(resolveCascadeWidth(wideDrawer, cascade)).toBe('min(600px, 100vw)');
      expect(resolveCascadeWidth(slotWideDrawer, cascade)).toBe('min(600px, 100vw)');
      expect(resolveCascadeWidth(lgDrawer, cascade)).toBe('min(720px, 100vw)');
      expect(resolveCascadeWidth(splitDrawer, cascade)).toBe('min(760px, 100vw)');
    } finally {
      root.remove();
    }
  });
});
