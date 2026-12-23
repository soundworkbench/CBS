const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { test, expect } = require('@playwright/test');
const { probeWorkbenchLayout } = require('./helpers/layout-probe');

const REPO_ROOT = path.resolve(__dirname, '..');
const KiB = 1024;
const BUSINESS_ENTRY_BUDGET = 384 * KiB;
const SHELL_ENTRY_BUDGET = 1024 * KiB;

test.describe('Layer 1.3: Cold Reload, Switch Latency, Cache Hit, and Bundle Budgets', () => {
  test('cold reload on /plm has zero legacy sidebar flash, zero bullets, zero blocking loader, and warm reload hits immutable cache', async ({ page }) => {
    // First cold load
    const coldStart = Date.now();
    await page.goto('/plm', { waitUntil: 'load' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="rd"]');
    const coldLoadMs = Date.now() - coldStart;

    // Install MutationObserver + rAF watcher on subsequent reload via addInitScript
    await page.addInitScript(() => {
      window.__COLD_SAMPLES__ = {
        rdNavSeen: 0,
        slotHijackSeen: 0,
        bulletSeen: 0,
        blockingLoaderSeen: 0,
      };
      const check = () => {
        if (document.querySelector('.rd-nav-list')) window.__COLD_SAMPLES__.rdNavSeen++;
        const slot = document.querySelector('#sw-inset-sidebar-slot');
        if (slot && slot.children.length > 0) window.__COLD_SAMPLES__.slotHijackSeen++;
        const bodyText = document.body?.innerText || '';
        if (bodyText.includes('Loading workbench') || bodyText.includes('\u6b63\u5728\u52a0\u8f7d\u5de5\u4f5c\u53f0')) {
          window.__COLD_SAMPLES__.blockingLoaderSeen++;
        }
        const sb = document.querySelector('.sw-inset-sidebar');
        if (sb) {
          for (const el of sb.querySelectorAll('ul, li')) {
            const st = getComputedStyle(el);
            if (st.listStyleType !== 'none') window.__COLD_SAMPLES__.bulletSeen++;
          }
        }
      };
      const obs = new MutationObserver(check);
      document.addEventListener('DOMContentLoaded', () => {
        check();
        obs.observe(document.documentElement, { childList: true, subtree: true });
      });
      requestAnimationFrame(check);
    });

    // Real hard cold reload (bypass browser cache via CDP Page.reload ignoreCache:true)
    const cdp = await page.context().newCDPSession(page);
    const hardReloadStart = Date.now();
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'load' }),
      cdp.send('Page.reload', { ignoreCache: true }),
    ]);
    await page.waitForSelector('.sw-shell-root[data-sw-domain="rd"]');
    const hardReloadMs = Date.now() - hardReloadStart;

    const coldSamples = await page.evaluate(() => window.__COLD_SAMPLES__);
    expect(coldSamples.rdNavSeen).toBe(0);
    expect(coldSamples.slotHijackSeen).toBe(0);
    expect(coldSamples.bulletSeen).toBe(0);
    expect(coldSamples.blockingLoaderSeen).toBe(0);

    const steadyProbe = await probeWorkbenchLayout(page, 0.8);
    expect(steadyProbe.widthCheck.passed).toBe(true);
    expect(steadyProbe.nonEmptySlots).toEqual([]);
    expect(steadyProbe.bulletViolations).toEqual([]);

    // Now observe per-page CDP Network events during a WARM reload (isolated from parallel workers)
    await cdp.send('Network.enable');
    const warmReqUrls = new Map();
    const warmStats = {
      assetsSeen: 0,
      fromCache: 0,
      status304: 0,
      network200: 0,
    };
    const isFingerprintedAsset = (u) => /\/wb-assets\/[^/]+\.[0-9a-f]{8,}\.(?:js|css)(?:\?|$)/i.test(u);
    const onReq = (p) => {
      if (isFingerprintedAsset(p.request?.url || '')) {
        warmReqUrls.set(p.requestId, p.request.url);
      }
    };
    const onFromCache = (p) => {
      if (warmReqUrls.has(p.requestId)) {
        warmStats.assetsSeen++;
        warmStats.fromCache++;
        warmReqUrls.delete(p.requestId);
      }
    };
    const onResp = (p) => {
      if (!warmReqUrls.has(p.requestId)) return;
      warmStats.assetsSeen++;
      if (p.response?.fromDiskCache || p.response?.fromPrefetchCache) {
        warmStats.fromCache++;
      } else if (p.response?.status === 304) {
        warmStats.status304++;
      } else if (p.response?.status === 200) {
        warmStats.network200++;
      }
      warmReqUrls.delete(p.requestId);
    };
    cdp.on('Network.requestWillBeSent', onReq);
    cdp.on('Network.requestServedFromCache', onFromCache);
    cdp.on('Network.responseReceived', onResp);

    const warmStart = Date.now();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="rd"]');
    const warmWallMs = Date.now() - warmStart;
    const navTiming = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0];
      return {
        domContentLoadedMs: nav ? Math.round(nav.domContentLoadedEventEnd) : 0,
        loadEventMs: nav ? Math.round(nav.loadEventEnd) : 0,
        shellVisibleMs: window.__E2E_PERF__ ? Math.round(window.__E2E_PERF__.shellVisibleAt) : 0,
      };
    });

    const warmSamples = await page.evaluate(() => window.__COLD_SAMPLES__);
    expect(warmSamples.blockingLoaderSeen).toBe(0);
    const swrCacheAudit = await page.evaluate(() => {
      const raw = window.sessionStorage.getItem('sw.shell.bootstrap.swr.v1');
      const token = window.localStorage.getItem('NOCOBASE_TOKEN') || '';
      return {
        hasCache: Boolean(raw),
        leaksToken: Boolean(raw && token && raw.includes(token)),
        hasHashedFingerprint: Boolean(raw && /"fp":"[0-9a-f]{64}"/.test(raw)),
      };
    });
    expect(swrCacheAudit.hasCache, 'Warm reload should populate sessionStorage SWR cache').toBe(true);
    expect(swrCacheAudit.leaksToken, 'SWR cache must never persist plaintext token').toBe(false);
    expect(swrCacheAudit.hasHashedFingerprint, 'SWR cache must bind to 64-hex SHA-256 credential fingerprint').toBe(true);
    expect(navTiming.shellVisibleMs, 'Expected non-zero shellVisibleMs').toBeGreaterThan(0);
    expect(navTiming.shellVisibleMs, `Warm reload shellVisibleMs=${navTiming.shellVisibleMs}`).toBeLessThan(1500);
    expect(warmWallMs, `Warm reload wall-clock=${warmWallMs}`).toBeLessThan(4000);

    // Verify fingerprinted JS/CSS assets were served from local browser cache (zero 304 revalidations!)
    expect(warmStats.assetsSeen, 'Expected fingerprinted JS and CSS assets on warm reload').toBeGreaterThanOrEqual(2);
    expect(warmStats.status304, 'Warm reload must not revalidate fingerprinted assets with HTTP 304').toBe(0);
    expect(warmStats.fromCache, 'Fingerprinted assets must hit browser memory/disk cache on warm reload').toBe(
      warmStats.assetsSeen,
    );

    console.log(
      JSON.stringify({
        metric: 'cold-vs-warm-reload',
        coldLoadMs,
        hardReloadMs,
        warmWallMs,
        warmShellVisibleMs: navTiming.shellVisibleMs,
        warmDomContentLoadedMs: navTiming.domContentLoadedMs,
        warmAssetsSeen: warmStats.assetsSeen,
        warmAssetsFromCache: warmStats.fromCache,
        warmAssets304: warmStats.status304,
      }),
    );
  });

  test('cross-workbench switches complete in milliseconds with zero loading frames and zero blank frames', async ({ page }) => {
    await page.goto('/hub', { waitUntil: 'networkidle' });
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'hub');

    const sequence = [
      { target: '/planning', domain: 'planning' },
      { target: '/insights', domain: 'insights' },
      { target: '/plm', domain: 'rd' },
      { target: '/hub', domain: 'hub' },
    ];

    const switchResults = [];

    for (const step of sequence) {
      await page.locator('button.sw-team-switcher').click();
      const targetLink = page.locator(`#sw-workbench-switcher a[href="${step.target}"]`);
      await expect(targetLink).toBeVisible();

      // Measure exact in-browser switch latency + blank/loading frames from click to DOM commit
      await page.evaluate((expectedDomain) => {
        window.__SWITCH_WATCH__ = {
          active: true,
          blankFrames: 0,
          loadingFrames: 0,
          frames: 0,
          clickAt: 0,
          switchedAt: 0,
        };
        const onClick = () => {
          window.__SWITCH_WATCH__.clickAt = performance.now();
        };
        document.addEventListener('click', onClick, { capture: true, once: true });
        const root = document.querySelector('.sw-shell-root');
        const mo = new MutationObserver(() => {
          if (root?.getAttribute('data-sw-domain') === expectedDomain && !window.__SWITCH_WATCH__.switchedAt) {
            window.__SWITCH_WATCH__.switchedAt = performance.now();
            mo.disconnect();
          }
        });
        if (root) mo.observe(root, { attributes: true, attributeFilter: ['data-sw-domain'] });
        const tick = () => {
          const w = window.__SWITCH_WATCH__;
          if (!w || !w.active) return;
          w.frames++;
          const textLen = (document.body?.innerText || '').trim().length;
          const main = document.querySelector('.sw-inset-main');
          const mainW = main ? main.getBoundingClientRect().width : 0;
          if (textLen === 0 || mainW < 200) w.blankFrames++;
          if (
            document.querySelector('.sw-bootstrap') ||
            (document.body?.innerText || '').includes('Loading workbench') ||
            (document.body?.innerText || '').includes('\u6b63\u5728\u52a0\u8f7d\u5de5\u4f5c\u53f0')
          ) {
            w.loadingFrames++;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }, step.domain);

      const t0 = Date.now();
      await targetLink.click();
      await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', step.domain);
      const wallMs = Date.now() - t0;

      const watch = await page.evaluate(() => {
        const w = window.__SWITCH_WATCH__;
        if (w) w.active = false;
        const measured = Boolean(w && w.clickAt > 0 && w.switchedAt >= w.clickAt);
        const inPageMs = measured ? Math.round(w.switchedAt - w.clickAt) : -1;
        return { ...w, measured, inPageMs };
      });

      expect(watch.measured, `Expected measured in-page switch timing for ${step.target}`).toBe(true);
      expect(watch.blankFrames, `Zero blank frames switching to ${step.target}`).toBe(0);
      expect(watch.loadingFrames, `Zero loading overlay frames switching to ${step.target}`).toBe(0);
      expect(watch.inPageMs, `In-page switch to ${step.target} exceeded 300ms budget`).toBeLessThan(300);
      expect(wallMs, `Wall-clock switch to ${step.target} exceeded CI budget`).toBeLessThan(1500);

      switchResults.push({
        to: step.target,
        inPageMs: watch.inPageMs,
        wallMs,
        blankFrames: watch.blankFrames,
        loadingFrames: watch.loadingFrames,
      });
    }

    console.log(JSON.stringify({ metric: 'cross-workbench-switch', switches: switchResults }));
  });

  test('enforces first-screen entry bundle size budgets across all committed plugin tarballs', async () => {
    const pluginsDir = path.join(REPO_ROOT, 'plugins');
    const pluginDirs = fs
      .readdirSync(pluginsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    expect(pluginDirs.length).toBeGreaterThanOrEqual(7);

    const budgets = [];
    for (const slug of pluginDirs) {
      const tarDir = path.join(pluginsDir, slug, 'dist-tar');
      const tarballs = fs.readdirSync(tarDir).filter((f) => f.endsWith('.tgz'));
      expect(tarballs.length, `${slug} must have exactly one committed tarball`).toBe(1);

      const tgzPath = path.join(tarDir, tarballs[0]);
      const clientBytes = execFileSync('tar', ['-xOzf', tgzPath, 'package/dist/client/index.js'], {
        maxBuffer: 8 * 1024 * 1024,
      }).length;

      const limit = slug === 'workbench-shell' ? SHELL_ENTRY_BUDGET : BUSINESS_ENTRY_BUDGET;
      expect(
        clientBytes,
        `${slug} dist/client/index.js (${(clientBytes / KiB).toFixed(1)} KiB) exceeds budget (${limit / KiB} KiB)`,
      ).toBeLessThanOrEqual(limit);

      budgets.push({
        plugin: slug,
        tarball: tarballs[0],
        clientEntryKiB: Number((clientBytes / KiB).toFixed(1)),
        budgetKiB: limit / KiB,
      });
    }

    console.log(JSON.stringify({ metric: 'plugin-entry-bundle-budgets', plugins: budgets }));
  });
});
