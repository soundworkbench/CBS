const { test, expect } = require('@playwright/test');

test.describe('Layer 1.2: Unified Sidebar Navigation and Official TeamSwitcher', () => {
  test('renders no gray group labels, supports full-row multi-open collapsibles, and auto-expands active child routes', async ({ page }) => {
    await page.goto('/planning', { waitUntil: 'networkidle' });

    const nav = page.locator('.sw-sidebar-nav');
    await expect(nav).toBeVisible();

    // 1. Zero gray sidebar group headings even when registration carries `group` metadata
    await expect(page.locator('.sw-inset-sidebar [data-slot="sidebar-group-label"], .sw-inset-sidebar .sw-nav-group-label')).toHaveCount(0);
    await expect(nav.getByText('Execution', { exact: true })).toHaveCount(0);
    await expect(nav.getByText('Capacity', { exact: true })).toHaveCount(0);

    // 2. Two sibling collapsible parents start collapsed on /planning root
    const programsTrigger = nav.getByRole('button', { name: 'Programs' });
    const resourcesTrigger = nav.getByRole('button', { name: 'Resources' });
    await expect(programsTrigger).toHaveAttribute('data-state', 'closed');
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'closed');

    // Click entire parent row to expand Programs
    await programsTrigger.click();
    await expect(programsTrigger).toHaveAttribute('data-state', 'open');
    await expect(nav.getByRole('link', { name: 'Portfolio Mix' })).toBeVisible();

    // Click sibling Resources row: BOTH remain open simultaneously (no accordion auto-close)
    await resourcesTrigger.click();
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'open');
    await expect(programsTrigger).toHaveAttribute('data-state', 'open');
    await expect(nav.getByRole('link', { name: 'Team Capacity' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Portfolio Mix' })).toBeVisible();

    // Clicking Programs row again collapses only Programs while Resources stays open
    await programsTrigger.click();
    await expect(programsTrigger).toHaveAttribute('data-state', 'closed');
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'open');

    // 3. Direct deep-link to a nested child route auto-expands its parent on first paint
    await page.goto('/rd/plm/specs', { waitUntil: 'networkidle' });
    const rdNav = page.locator('.sw-sidebar-nav');
    const plmTrigger = rdNav.getByRole('button', { name: 'PLM Library' });
    await expect(plmTrigger).toHaveAttribute('data-state', 'open');
    const specsLink = rdNav.getByRole('link', { name: 'Technical Specs' });
    await expect(specsLink).toBeVisible();
    await expect(specsLink).toHaveAttribute('aria-current', 'page');
  });

  test('renders official TeamSwitcher with flat business domains, square icon badges, and bottom separator before platform', async ({ page }) => {
    await page.goto('/hub', { waitUntil: 'networkidle' });

    const switcherBtn = page.locator('button.sw-team-switcher');
    await expect(switcherBtn).toBeVisible();
    await switcherBtn.click();

    const menu = page.locator('#sw-workbench-switcher');
    await expect(menu).toBeVisible();

    // Business domains rendered flat in deterministic order with small square icon box (.sw-domain-icon)
    const domainLinks = menu.locator('a.sw-domain-link');
    await expect(domainLinks).toHaveCount(5);

    const labels = await domainLinks.allInnerTexts();
    expect(labels.map((s) => s.trim())).toEqual(['Hub', 'Insights', 'Planning', 'R&D', 'Platform']);

    // Verify each entry has a visible 24x24 icon box containing an SVG icon
    const iconMetrics = await domainLinks.evaluateAll((els) =>
      els.map((el) => {
        const box = el.querySelector('.sw-domain-icon');
        const svg = box?.querySelector('svg');
        const rect = box?.getBoundingClientRect();
        return {
          href: el.getAttribute('href'),
          active: el.getAttribute('aria-current') === 'page',
          hasBox: Boolean(box),
          hasSvg: Boolean(svg),
          boxWidth: rect ? Math.round(rect.width) : 0,
          boxHeight: rect ? Math.round(rect.height) : 0,
        };
      }),
    );

    expect(iconMetrics[0].active).toBe(true);
    for (const entry of iconMetrics) {
      expect(entry.hasBox).toBe(true);
      expect(entry.hasSvg).toBe(true);
      expect(entry.boxWidth).toBeGreaterThanOrEqual(20);
      expect(entry.boxHeight).toBeGreaterThanOrEqual(20);
    }

    // Verify thin separator sits between flat business workbenches (R&D) and bottom enabling domain (Platform)
    const separatorOrder = await menu.evaluate((root) => {
      const children = Array.from(root.children);
      const sepIndex = children.findIndex(
        (el) => el.getAttribute('role') === 'separator' || el.getAttribute('data-slot') === 'dropdown-menu-separator',
      );
      const linkIndices = children
        .map((el, idx) => ({ idx, href: el.getAttribute('href') || el.querySelector('a')?.getAttribute('href') || null }))
        .filter((x) => x.href);
      return { sepIndex, linkIndices };
    });

    expect(separatorOrder.sepIndex).toBeGreaterThan(0);
    const rdIdx = separatorOrder.linkIndices.find((x) => x.href === '/rd')?.idx ?? -1;
    const platformIdx = separatorOrder.linkIndices.find((x) => x.href === '/platform')?.idx ?? -1;
    expect(rdIdx).toBeGreaterThan(-1);
    expect(platformIdx).toBeGreaterThan(separatorOrder.sepIndex);
    expect(rdIdx).toBeLessThan(separatorOrder.sepIndex);
  });
});
