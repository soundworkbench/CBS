const { test, expect } = require('@playwright/test');
const { probeWorkbenchLayout, assertStructuralSpacing } = require('./helpers/layout-probe');

test.describe('Layer 1.1: Layout, Theme Tokens, and Visual Baselines', () => {
  const workbenches = [
    { path: '/hub', domain: 'hub', heading: 'Business Hub Overview' },
    { path: '/planning', domain: 'planning', heading: 'Strategy Planning Workspace' },
    { path: '/insights', domain: 'insights', heading: 'Market Insights Briefing' },
    { path: '/plm', domain: 'rd', heading: 'R&D Delivery Workspace' },
  ];

  test('enforces >= 80% full-width content, empty sidebar slot, zero bullets, and 0px overflow across all 4 workbenches', async ({ page }) => {
    for (const wb of workbenches) {
      await page.goto(wb.path, { waitUntil: 'networkidle' });
      await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', wb.domain);
      await expect(page.getByRole('heading', { name: wb.heading })).toBeVisible();

      const probe = await probeWorkbenchLayout(page, 0.8);
      expect(probe.widthCheck.passed, `${wb.path} width ratio ${probe.widthCheck.effectiveRatio}`).toBe(true);
      expect(probe.widthCheck.effectiveRatio).toBeGreaterThanOrEqual(0.8);
      expect(probe.slotCount, `${wb.path} #sw-inset-sidebar-slot present`).toBeGreaterThan(0);
      expect(probe.nonEmptySlots, `${wb.path} #sw-inset-sidebar-slot must stay empty`).toEqual([]);
      expect(probe.rdNavCount, `${wb.path} must have zero legacy .rd-nav-list`).toBe(0);
      expect(probe.bulletViolations, `${wb.path} must have zero list bullets`).toEqual([]);
      expect(probe.horizontalOverflowPx, `${wb.path} horizontal overflow must be 0px`).toBe(0);
      await assertStructuralSpacing(page, expect, wb.path);
    }
  });

  test('enforces structural spacing hard assertions on canonical @soundworkbench/workbench-kit layout primitives', async ({ page }) => {
    await page.goto('/platform/primitives', { waitUntil: 'networkidle' });
    await expect(page.getByRole('heading', { name: 'Layout Primitives Reference' })).toBeVisible();

    const spacing = await assertStructuralSpacing(page, expect, '/platform/primitives', {
      requireTablist: true,
      requireDataCardToolbar: true,
    });
    expect(spacing.headingLeftGap).toBeGreaterThanOrEqual(20);
    expect(spacing.headingTopGap).toBeGreaterThanOrEqual(16);
    expect(spacing.tabGaps[0].gapPx).toBeGreaterThanOrEqual(12);
    expect(spacing.dataCardToolbars[0].paddingTop).toBeGreaterThanOrEqual(12);
    expect(spacing.dataCardToolbars[0].paddingLeft).toBeGreaterThanOrEqual(12);

    // Zero icons in text-only PageTabs and zero bare <select> in FacetFilterBar
    await expect(page.locator('[data-slot="page-tabs"] [role="tablist"] svg')).toHaveCount(0);
    await expect(page.locator('[data-slot="facet-filter-bar"] select')).toHaveCount(0);
    await expect(page.locator('[data-slot="data-card-pagination"] nav')).toBeVisible();
  });

  test('switches light/dark theme via SidebarFooter user menu with brand primary token active and matches visual baselines', async ({ page }) => {
    await page.goto('/hub', { waitUntil: 'networkidle' });
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('.sw-inset-header .sw-settings-trigger, .sw-inset-header .sw-avatar')).toHaveCount(0);
    await expect(page.locator('button.sw-nav-user')).toBeVisible();

    const lightProbe = await probeWorkbenchLayout(page, 0.8);
    expect(lightProbe.theme.htmlDataTheme).toBe('light');
    expect(lightProbe.theme.htmlHasDarkClass).toBe(false);
    expect(lightProbe.theme.swAccent.toLowerCase()).toBe('#6941c6');
    expect(lightProbe.theme.teamMarkColor).toBe('rgb(105, 65, 198)');

    await expect(page).toHaveScreenshot('shell-hub-light.png');

    // Open SidebarFooter user menu and switch to Dark theme
    await page.locator('button.sw-nav-user').click();
    await expect(page.locator('.sw-user-menu')).toBeVisible();
    await page.getByRole('tab', { name: 'Dark' }).click();
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-theme', 'dark');
    await page.keyboard.press('Escape');
    await expect(page.locator('.sw-user-menu')).toHaveCount(0);

    // Navigate to /plm in dark mode and verify dark tokens + screenshot baseline
    await page.locator('button.sw-team-switcher').click();
    await page.locator('#sw-workbench-switcher a[href="/plm"]').click();
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'rd');

    const darkProbe = await probeWorkbenchLayout(page, 0.8);
    expect(darkProbe.theme.htmlDataTheme).toBe('dark');
    expect(darkProbe.theme.htmlHasDarkClass).toBe(true);
    expect(darkProbe.theme.shellBackground).not.toBe(lightProbe.theme.shellBackground);
    expect(darkProbe.theme.shellColor).not.toBe(lightProbe.theme.shellColor);
    expect(darkProbe.theme.swAccent).toBeTruthy();
    expect(darkProbe.horizontalOverflowPx).toBe(0);

    await expect(page).toHaveScreenshot('shell-rd-dark.png');
  });
});
