import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const stylesPath = fileURLToPath(new URL('../src/client/styles.css', import.meta.url));
const css = readFileSync(stylesPath, 'utf8');

function ruleBody(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`).exec(css)?.[1];
  expect(body, `expected CSS rule for ${selector}`).toBeDefined();
  return body ?? '';
}

describe('user menu styles', () => {
  it('unifies height, padding, alignment, and box-sizing across all three menu row types', () => {
    const rowRule = ruleBody('.sw-shell-root :is(.sw-user-menu-link, .sw-user-menu-appearance, .sw-signout)');
    expect(rowRule).toMatch(/box-sizing:\s*border-box/);
    expect(rowRule).toMatch(/align-items:\s*center/);
    expect(rowRule).toMatch(/min-height:\s*32px/);
    expect(rowRule).toMatch(/(?:^|[;\s])height:\s*32px/);
    expect(rowRule).toMatch(/padding:\s*6px 8px/);
    expect(rowRule).toMatch(/line-height:\s*20px/);
    expect(rowRule).toMatch(/gap:\s*8px/);
    expect(css).not.toMatch(/\.sw-user-menu-appearance\s*\{[^}]*padding-block/);
  });

  it('aligns separator margin and header padding while removing boxed role pills, chevrons, and inline meta', () => {
    const sepRule = ruleBody('.sw-shell-root .sw-user-menu-sep');
    expect(sepRule).toMatch(/margin:\s*4px -4px/);

    const headerRule = ruleBody('.sw-shell-root .sw-user-menu-header');
    expect(headerRule).toMatch(/padding:\s*8px/);

    expect(css).not.toMatch(/\.sw-user-menu-role\b/);
    expect(css).not.toMatch(/\.sw-user-menu-link-chevron\b/);
    expect(css).not.toMatch(/\.sw-user-menu-meta\b/);
  });

  it('keeps appearance segmented control within the 32px row height and right-aligned', () => {
    const tablistRule = ruleBody('.sw-shell-root .sw-user-menu-appearance [role="tablist"]');
    expect(tablistRule).toMatch(/padding:\s*2px/);
    expect(tablistRule).toMatch(/margin-inline-start:\s*auto/);
    expect(tablistRule).toMatch(/background:\s*var\(--muted,\s*var\(--sw-muted-surface\)\)/);
    expect(tablistRule).not.toMatch(/border:/);

    const buttonRule = ruleBody('.sw-shell-root .sw-user-menu-appearance button');
    expect(buttonRule).toMatch(/width:\s*24px/);
    expect(buttonRule).toMatch(/height:\s*20px/);
  });

  it('keeps sign-out neutral at rest and highlights destructive red only on hover or focus-visible', () => {
    const signoutRule = ruleBody('.sw-shell-root .sw-signout');
    expect(signoutRule).toMatch(/color:\s*var\(--popover-foreground,\s*var\(--sw-text\)\)/);
    expect(signoutRule).not.toMatch(/--destructive|--sw-danger/);

    const signoutHoverRule = ruleBody('.sw-shell-root .sw-signout:hover,\n.sw-shell-root .sw-signout:focus-visible');
    expect(signoutHoverRule).toMatch(/color:\s*var\(--destructive,\s*var\(--sw-danger\)\)/);
  });

  it('suppresses non-keyboard focus outline on user menu items while keeping focus-visible styling', () => {
    const focusRule = ruleBody('.sw-shell-root .sw-user-menu-link:focus:not(:focus-visible)');
    expect(focusRule).toMatch(/outline:\s*none/);
  });
});
