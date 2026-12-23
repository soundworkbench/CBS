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

    // 2. Two sibling collapsible parents start open by default on /planning root
    const programsTrigger = nav.getByRole('button', { name: 'Programs' });
    const resourcesTrigger = nav.getByRole('button', { name: 'Resources' });
    await expect(programsTrigger).toHaveAttribute('data-state', 'open');
    await expect(programsTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'open');
    await expect(resourcesTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(nav.getByRole('link', { name: 'Portfolio Mix' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Team Capacity' })).toBeVisible();

    // Helper: compute net rendered rotation angle combining CSS `rotate` and `transform` properties
    const readChevronAngleDeg = async (trigger) =>
      trigger.locator('.sw-nav-chevron').evaluate((el) => {
        const st = getComputedStyle(el);
        const m = new DOMMatrix();
        if (st.rotate && st.rotate !== 'none') {
          const degMatch = st.rotate.match(/(-?\d+(?:\.\d+)?)deg/);
          if (degMatch) m.rotateSelf(parseFloat(degMatch[1]));
        }
        if (st.transform && st.transform !== 'none') {
          m.multiplySelf(new DOMMatrix(st.transform));
        }
        const deg = (Math.atan2(m.b, m.a) * 180) / Math.PI;
        return Math.round(((deg % 360) + 360) % 360);
      });

    // Initially open chevron points downward (~90 deg), never 180 deg!
    const initialExpandedDeg = await readChevronAngleDeg(programsTrigger);
    expect(initialExpandedDeg, `Initial expanded chevron should be ~90deg downward, got ${initialExpandedDeg}deg`).toBeGreaterThanOrEqual(85);
    expect(initialExpandedDeg, `Initial expanded chevron must not double-rotate to 180deg, got ${initialExpandedDeg}deg`).toBeLessThanOrEqual(95);

    // Click Programs row to collapse only Programs while Resources stays open; chevron rotates back to ~0 deg
    await programsTrigger.click();
    await expect(programsTrigger).toHaveAttribute('data-state', 'closed');
    await expect(programsTrigger).toHaveAttribute('aria-expanded', 'false');
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'open');
    await expect
      .poll(() => readChevronAngleDeg(programsTrigger), {
        message: 'Collapsed chevron should settle at ~0deg rightward',
      })
      .toBeLessThanOrEqual(5);

    // Click entire parent row to re-expand Programs: BOTH remain open simultaneously and chevron settles at ~90 deg
    await programsTrigger.click();
    await expect(programsTrigger).toHaveAttribute('data-state', 'open');
    await expect(programsTrigger).toHaveAttribute('aria-expanded', 'true');
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'open');
    await expect(nav.getByRole('link', { name: 'Portfolio Mix' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Team Capacity' })).toBeVisible();
    await expect
      .poll(() => readChevronAngleDeg(programsTrigger), {
        message: 'Expanded chevron should settle at ~90deg downward (never 180deg)',
      })
      .toBeGreaterThanOrEqual(85);
    const expandedDeg = await readChevronAngleDeg(programsTrigger);
    expect(expandedDeg, `Expanded chevron must not double-rotate to 180deg, got ${expandedDeg}deg`).toBeLessThanOrEqual(95);

    // Clicking Programs row again collapses only Programs while Resources stays open
    await programsTrigger.click();
    await expect(programsTrigger).toHaveAttribute('data-state', 'closed');
    await expect(resourcesTrigger).toHaveAttribute('data-state', 'open');

    // 3. Direct deep-link to a nested child route auto-expands its parent on first paint
    await page.goto('/plm/plm/specs', { waitUntil: 'networkidle' });
    const rdNav = page.locator('.sw-sidebar-nav');
    const plmTrigger = rdNav.getByRole('button', { name: 'PLM Library' });
    await expect(plmTrigger).toHaveAttribute('data-state', 'open');
    const plmExpandedDeg = await readChevronAngleDeg(plmTrigger);
    expect(plmExpandedDeg, `Auto-expanded chevron should be ~90deg downward, got ${plmExpandedDeg}deg`).toBeGreaterThanOrEqual(85);
    expect(plmExpandedDeg, `Auto-expanded chevron must not be 180deg, got ${plmExpandedDeg}deg`).toBeLessThanOrEqual(95);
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
    const rdIdx = separatorOrder.linkIndices.find((x) => x.href === '/plm')?.idx ?? -1;
    const platformIdx = separatorOrder.linkIndices.find((x) => x.href === '/platform')?.idx ?? -1;
    expect(rdIdx).toBeGreaterThan(-1);
    expect(platformIdx).toBeGreaterThan(separatorOrder.sepIndex);
    expect(rdIdx).toBeLessThan(separatorOrder.sepIndex);
  });

  test('filters topbar pending inbox drawer by authorized workbench pills with item counts', async ({ page }) => {
    await page.goto('/hub', { waitUntil: 'networkidle' });

    const inboxTrigger = page.locator('button.sw-inbox-trigger');
    await expect(inboxTrigger).toBeVisible();
    await inboxTrigger.click();

    const filterGroup = page.locator('.sw-inbox-filters');
    await expect(filterGroup).toBeVisible();

    const pills = filterGroup.locator('button.sw-inbox-pill');
    await expect(pills).toHaveCount(3);
    const pillDomains = await pills.evaluateAll((els) => els.map((el) => el.getAttribute('data-filter-domain')));
    expect(pillDomains).toEqual(['all', 'planning', 'rd']);

    const listItems = page.locator('.sw-pending-list li');
    await expect(listItems).toHaveCount(2);

    // Filter to R&D only
    await filterGroup.locator('button[data-filter-domain="rd"]').click();
    await expect(filterGroup.locator('button[data-filter-domain="rd"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(listItems).toHaveCount(1);
    await expect(listItems.first()).toContainText('Release readiness review');

    // Filter to Planning only
    await filterGroup.locator('button[data-filter-domain="planning"]').click();
    await expect(filterGroup.locator('button[data-filter-domain="planning"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(listItems).toHaveCount(1);
    await expect(listItems.first()).toContainText('Quarterly capacity check');

    // Back to All
    await filterGroup.locator('button[data-filter-domain="all"]').click();
    await expect(filterGroup.locator('button[data-filter-domain="all"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(listItems).toHaveCount(2);
  });
});
