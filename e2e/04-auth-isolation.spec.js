const { test, expect } = require('@playwright/test');

test.describe('Layer 1.4: Role Permissions and Zero-Frame Account Switch Isolation', () => {
  test('regular member hides unauthorized domains in TeamSwitcher and gets forbidden on direct route access', async ({ page }) => {
    await page.goto('/hub?profile=member', { waitUntil: 'networkidle' });
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'hub');
    await expect(page.getByTestId('viewer-badge')).toContainText('Sam Chen');

    // Open TeamSwitcher: only authorized domains (/hub, /plm) are shown
    await page.locator('button.sw-team-switcher').click();
    const menu = page.locator('#sw-workbench-switcher');
    await expect(menu).toBeVisible();

    const hrefs = await menu.locator('a.sw-domain-link').evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(hrefs).toEqual(['/hub', '/plm']);
    expect(hrefs).not.toContain('/planning');
    expect(hrefs).not.toContain('/insights');
    expect(hrefs).not.toContain('/platform');

    // Direct navigation to unauthorized domain renders forbidden screen with zero business data leak
    await page.goto('/planning?profile=member', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('forbidden-screen')).toBeVisible();
    await expect(page.locator('.sw-shell-root')).toHaveCount(0);
    await expect(page.getByText('Strategy Planning Workspace')).toHaveCount(0);
  });

  test('switching account clears previous user screen and viewer-scoped drafts in 0 frames', async ({ page }) => {
    await page.goto('/hub?profile=admin', { waitUntil: 'networkidle' });
    await expect(page.getByTestId('viewer-badge')).toContainText('Alex Rivera');

    const secretDraft = 'CONFIDENTIAL_ADMIN_WORKING_DRAFT_9912';
    const draftBox = page.getByTestId('viewer-draft-input');
    await draftBox.fill(secretDraft);
    await expect(draftBox).toHaveValue(secretDraft);

    // Switch synchronously from admin -> member and verify 0 stale frames carry admin text or draft
    const switchAudit = await page.evaluate(async (staleMarker) => {
      let staleFrames = 0;
      const samples = [];

      const capture = (label) => {
        const text = document.body?.innerText || '';
        const val = document.querySelector('[data-testid="viewer-draft-input"]')?.value || '';
        const hasStale = text.includes('Alex Rivera') || text.includes(staleMarker) || val.includes(staleMarker);
        if (hasStale) staleFrames++;
        samples.push({ label, hasStale, draftLen: val.length });
      };

      window.__E2E_SWITCH_ACCOUNT__('member');

      // Inspect immediately on next 3 animation frames after React commit
      await new Promise((resolve) => {
        requestAnimationFrame(() => {
          capture('raf-1');
          requestAnimationFrame(() => {
            capture('raf-2');
            requestAnimationFrame(() => {
              capture('raf-3');
              resolve();
            });
          });
        });
      });

      return { staleFrames, samples };
    }, secretDraft);

    expect(switchAudit.staleFrames, `Account switch leaked stale frames: ${JSON.stringify(switchAudit.samples)}`).toBe(0);
    await expect(page.getByTestId('viewer-badge')).toContainText('Sam Chen');
    await expect(page.getByTestId('viewer-draft-input')).toHaveValue('');

    // Verify member cannot see admin's domains after switch
    await page.locator('button.sw-team-switcher').click();
    const hrefs = await page
      .locator('#sw-workbench-switcher a.sw-domain-link')
      .evaluateAll((els) => els.map((e) => e.getAttribute('href')));
    expect(hrefs).toEqual(['/hub', '/plm']);
    await page.keyboard.press('Escape');
    await expect(page.locator('#sw-workbench-switcher')).toHaveCount(0);

    // Verify switching back to admin proves createViewerDraftStore evicted the draft on AbortSignal
    await page.evaluate(() => window.__E2E_SWITCH_ACCOUNT__('admin'));
    await expect(page.getByTestId('viewer-badge')).toContainText('Alex Rivera');
    await expect(page.getByTestId('viewer-draft-input')).toHaveValue('');

    // Verify real UI sign-out through SidebarFooter user menu immediately clears screen, token & SWR bootstrap cache
    await page.locator('button.sw-nav-user').click();
    await page.locator('button.sw-signout').click();
    await page.locator('.sw-confirm button', { hasText: 'Sign out' }).click();
    await expect(page.getByTestId('signed-out-screen')).toBeVisible();
    const storageAfterSignOut = await page.evaluate(() => ({
      token: window.localStorage.getItem('NOCOBASE_TOKEN'),
      swrCache: window.sessionStorage.getItem('sw.shell.bootstrap.swr.v1'),
    }));
    expect(storageAfterSignOut.token).toBeNull();
    expect(storageAfterSignOut.swrCache).toBeNull();
  });
});
