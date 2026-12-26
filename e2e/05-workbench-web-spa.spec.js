const { test, expect } = require('@playwright/test');
const { assertStructuralSpacing } = require('./helpers/layout-probe');

let serverHandle;
let spaAccounts;
let runtimeFixture;

test.describe('Phase 4A: Standalone Vite workbench-web SPA', () => {
  test.beforeAll(async () => {
    const mod = await import('./harness/workbench-web-server.mjs');
    spaAccounts = mod.SYNTHETIC_SPA_ACCOUNTS;
    runtimeFixture = mod.RUNTIME_CONFIG_FIXTURE;
    serverHandle = await mod.startWorkbenchWebServer({ port: 0 });
  });

  test.afterAll(async () => {
    if (serverHandle) {
      await serverHandle.close();
    }
  });

  async function seedAccount(page, account) {
    await page.addInitScript(
      ({ token, role }) => {
        window.localStorage.setItem('NOCOBASE_TOKEN', token);
        window.localStorage.setItem('NOCOBASE_ROLE', role);
      },
      { token: account.token, role: account.role },
    );
  }

  test('0 RequireJS, 0 AntD spinner, 0 blocking loader, runtimeConfig CSS/brand/domain injection, and immutable assets', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const immutableHeaders = [];
    const legacyAssetUrls = [];
    page.on('response', (res) => {
      if (res.url().includes('/wb-assets/')) {
        immutableHeaders.push({ url: res.url(), cc: res.headers()['cache-control'] || '' });
      }
      if (/\/assets\//.test(new URL(res.url()).pathname)) {
        legacyAssetUrls.push(res.url());
      }
    });

    await seedAccount(page, spaAccounts.admin);
    await page.addInitScript(() => {
      window.__SPA_GUARD__ = { blockingLoaderSeen: 0, antSpinSeen: 0 };
      const scan = () => {
        const text = document.body?.innerText || '';
        if (text.includes('正在加载工作台') || text.includes('Loading workbench')) {
          window.__SPA_GUARD__.blockingLoaderSeen++;
        }
        if (document.querySelector('.ant-spin')) {
          window.__SPA_GUARD__.antSpinSeen++;
        }
      };
      const obs = new MutationObserver(scan);
      document.addEventListener('DOMContentLoaded', () => {
        scan();
        obs.observe(document.documentElement, { childList: true, subtree: true });
      });
      requestAnimationFrame(scan);
    });

    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    await page.waitForSelector('[data-sw-view="hub"] .sw-page-header');

    const runtimeChecks = await page.evaluate(() => {
      const root = document.documentElement;
      const shellRoot = document.querySelector('.sw-shell-root');
      const mainContent = document.querySelector('main.sw-content');
      const computedPrimary = getComputedStyle(root).getPropertyValue('--primary').trim();
      const shellComputedPrimary = shellRoot ? getComputedStyle(shellRoot).getPropertyValue('--primary').trim() : '';
      return {
        hasRequireJs: typeof window.requirejs !== 'undefined' || typeof window.require !== 'undefined',
        hasDefineAmd: Boolean(window.define && window.define.amd),
        hasAntSpin: Boolean(document.querySelector('.ant-spin')),
        orgAttr: root.getAttribute('data-sw-org'),
        brandAttr: root.getAttribute('data-sw-brand'),
        documentTitle: document.title,
        computedPrimary,
        shellComputedPrimary,
        mainText: mainContent?.innerText?.trim() || '',
        guard: window.__SPA_GUARD__,
        bodyText: document.body.innerText,
      };
    });

    expect(runtimeChecks.hasRequireJs).toBe(false);
    expect(runtimeChecks.hasDefineAmd).toBe(false);
    expect(runtimeChecks.hasAntSpin).toBe(false);
    expect(runtimeChecks.guard.blockingLoaderSeen).toBe(0);
    expect(runtimeChecks.guard.antSpinSeen).toBe(0);
    expect(runtimeChecks.orgAttr).toBe(runtimeFixture.organizationId);
    expect(runtimeChecks.brandAttr).toBe(runtimeFixture.brandName);
    expect(
      [runtimeFixture.brandName, runtimeFixture.shortName].some((name) => runtimeChecks.documentTitle.includes(name)),
      `Expected the full or short brand name in the document title "${runtimeChecks.documentTitle}"`,
    ).toBe(true);
    expect(runtimeChecks.computedPrimary).toBe('#0f766e');
    expect(runtimeChecks.shellComputedPrimary).toBe('#0f766e');
    expect(runtimeChecks.bodyText).toContain('Synthetic Operations');
    expect(runtimeChecks.mainText).toContain('Operations Center');
    expect(runtimeChecks.mainText).toContain('刷新');
    expect(await page.locator('.sw-team-switcher').textContent()).toContain('Synthetic Operations');
    expect(await page.locator('.sw-search-trigger').textContent()).toContain('搜索');
    expect(await page.locator('.sw-inbox-trigger').textContent()).toContain('待办');
    await page.locator('.sw-team-switcher').click();
    expect(['切换工作台', runtimeFixture.brandName]).toContain(
      await page.locator('#sw-workbench-switcher [data-slot="dropdown-menu-label"]').textContent(),
    );
    await page.keyboard.press('Escape');
    expect(legacyAssetUrls).toEqual([]);
    expect(immutableHeaders.length).toBeGreaterThan(0);
    for (const item of immutableHeaders) {
      expect(item.cc).toContain('immutable');
    }
    expect(pageErrors).toEqual([]);
  });

  test('lazy-loads all 4 domain chunks (/hub, /plan, /insights, /plm) and resolves /my landing redirect', async ({ page }) => {
    const pageErrors = [];
    const consoleErrors = [];
    const loadedChunks = new Set();

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('response', (res) => {
      const m = res.url().match(/\/wb-assets\/([A-Za-z0-9_-]+-[A-Za-z0-9_-]+\.js)$/);
      if (m && res.status() === 200) loadedChunks.add(m[1]);
    });

    await seedAccount(page, spaAccounts.admin);

    // /my redirects to default landing (/hub)
    await page.goto(`${serverHandle.baseUrl}/my`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    expect(new URL(page.url()).pathname).toBe('/hub');
    expect([...loadedChunks].some((f) => f.startsWith('HubView-'))).toBe(true);

    // /plan
    await page.goto(`${serverHandle.baseUrl}/plan`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="planning"]');
    expect([...loadedChunks].some((f) => f.startsWith('PlanningView-'))).toBe(true);

    await page.goto(`${serverHandle.baseUrl}/planning/annual?line=P1#detail`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="planning"]');
    expect(page.url()).toBe(`${serverHandle.baseUrl}/plan/annual?line=P1#detail`);

    // /insights
    await page.goto(`${serverHandle.baseUrl}/insights`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="insights"]');
    expect([...loadedChunks].some((f) => f.startsWith('InsightsView-'))).toBe(true);

    // /plm
    await page.goto(`${serverHandle.baseUrl}/plm`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="rd"]');
    expect([...loadedChunks].some((f) => f.startsWith('RdView-'))).toBe(true);

    // Legacy /rd and /rd-workbench links land on the matching /plm path with query and hash intact
    for (const legacy of ['/rd', '/rd-workbench']) {
      await page.goto(`${serverHandle.baseUrl}${legacy}/plm?tab=bom#row`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-sw-view="rd"]');
      const { pathname, search, hash } = new URL(page.url());
      expect(pathname + search + hash).toBe('/plm/plm?tab=bom#row');
    }

    // /platform & /platform/crosswalk (full zh-CN runtime copy)
    await page.goto(`${serverHandle.baseUrl}/platform`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="platform"] .cry-ont-root');
    expect([...loadedChunks].some((f) => f.startsWith('PlatformView-'))).toBe(true);
    expect(await page.locator('.sw-team-switcher').textContent()).toContain('数智底座');
    expect(await page.locator('[data-sw-view="platform"] h1').textContent()).toBe('冲突审批队列');

    await page.goto(`${serverHandle.baseUrl}/platform/crosswalk`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="platform"] .cry-ont-root');
    expect(await page.locator('[data-sw-view="platform"] h1').textContent()).toBe('实体映射台账');

    // /ontology-workbench and /ontology-workbench/* auto-redirect to /platform*
    await page.goto(`${serverHandle.baseUrl}/ontology-workbench`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="platform"] .cry-ont-root');
    expect(new URL(page.url()).pathname).toBe('/platform');
    expect(await page.locator('[data-sw-view="platform"] h1').textContent()).toBe('冲突审批队列');

    await page.goto(`${serverHandle.baseUrl}/ontology-workbench/crosswalk`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="platform"] .cry-ont-root');
    expect(new URL(page.url()).pathname).toBe('/platform/crosswalk');
    expect(await page.locator('[data-sw-view="platform"] h1').textContent()).toBe('实体映射台账');

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('three-account switch enforces 0-frame isolation after auth:signOut', async ({ page }) => {
    // 1. Admin logs into /hub
    await page.goto(`${serverHandle.baseUrl}/signin`);
    await page.evaluate(
      ({ token, role }) => {
        window.localStorage.setItem('NOCOBASE_TOKEN', token);
        window.localStorage.setItem('NOCOBASE_ROLE', role);
      },
      { token: spaAccounts.admin.token, role: spaAccounts.admin.role },
    );
    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');

    // Sign out via API + clear storage, then switch to Member (account #2)
    await page.evaluate(async ({ nextToken, nextRole }) => {
      await fetch('/api/auth:signOut', {
        method: 'POST',
        headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
      });
      window.localStorage.setItem('NOCOBASE_TOKEN', nextToken);
      window.localStorage.setItem('NOCOBASE_ROLE', nextRole);
    }, { nextToken: spaAccounts.member.token, nextRole: spaAccounts.member.role });

    // Attach frame watcher before navigating to verify 0 frames leak Admin's name or R&D menu
    await page.addInitScript(() => {
      window.__ISOLATION_LEAKS__ = [];
      const check = () => {
        const text = document.body?.innerText || '';
        if (text.includes('Ada Admin')) window.__ISOLATION_LEAKS__.push('Ada Admin');
      };
      const obs = new MutationObserver(check);
      document.addEventListener('DOMContentLoaded', () => {
        check();
        obs.observe(document.documentElement, { childList: true, subtree: true });
      });
      requestAnimationFrame(check);
    });

    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    const leaksAfterMember = await page.evaluate(() => window.__ISOLATION_LEAKS__);
    expect(leaksAfterMember).toEqual([]);

    // Sign out Member and switch to RD Lead (account #3, whose landing is /plm)
    await page.evaluate(async ({ nextToken, nextRole }) => {
      await fetch('/api/auth:signOut', {
        method: 'POST',
        headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
      });
      window.localStorage.setItem('NOCOBASE_TOKEN', nextToken);
      window.localStorage.setItem('NOCOBASE_ROLE', nextRole);
    }, { nextToken: spaAccounts.rdLead.token, nextRole: spaAccounts.rdLead.role });

    await page.goto(`${serverHandle.baseUrl}/my`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="rd"]');
    expect(new URL(page.url()).pathname).toBe('/plm');

    const leaksAfterRd = await page.evaluate(() => {
      const text = document.body?.innerText || '';
      const leaked = [...(window.__ISOLATION_LEAKS__ || [])];
      if (text.includes('Ben Member')) leaked.push('Ben Member');
      return leaked;
    });
    expect(leaksAfterRd).toEqual([]);
    expect(serverHandle.signOutLog.length).toBeGreaterThanOrEqual(2);
  });

  test('cold load and warm reload performance metrics', async ({ page }) => {
    await seedAccount(page, spaAccounts.admin);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

    const coldStart = Date.now();
    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'load' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    const coldMs = Date.now() - coldStart;

    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false });
    const warmStart = Date.now();
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    const warmMs = Date.now() - warmStart;

    console.log(`[workbench-web perf] coldLoadMs=${coldMs}ms warmReloadMs=${warmMs}ms`);
    expect(coldMs).toBeLessThan(10000);
    expect(warmMs).toBeLessThan(5000);
  });

  test('anonymous unauthenticated visitor on /hub redirects to /signin?redirect=%2Fhub without white screen', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid="signin-page"]');

    const currentUrl = new URL(page.url());
    expect(currentUrl.pathname).toBe('/signin');
    expect(currentUrl.searchParams.get('redirect')).toBe('/hub');
    expect(pageErrors).toEqual([]);
  });

  test('Cookie-authenticated visitor without localStorage token loads /hub cleanly', async ({ page, context }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await context.addCookies([
      {
        name: 'sw_demo_session',
        value: 'cookie-admin',
        url: serverHandle.baseUrl,
      },
    ]);

    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');
    expect(new URL(page.url()).pathname).toBe('/hub');
    expect(pageErrors).toEqual([]);
  });

  test('enforces structural spacing hard assertions across rendered workbench-web SPA routes', async ({ page }) => {
    await seedAccount(page, spaAccounts.admin);

    const routes = [
      { path: '/hub', waitFor: '[data-sw-view="hub"] h1', requireTablist: false },
      { path: '/plan', waitFor: '[data-sw-view="planning"] h1', requireTablist: false },
      { path: '/insights', waitFor: '[data-sw-view="insights"] h1', requireTablist: false },
      { path: '/insights/news', waitFor: '[data-sw-view="insights"] h1', requireTablist: false },
      { path: '/insights/companies', waitFor: '[data-sw-view="insights"] [role="tablist"]', requireTablist: true },
      { path: '/plm', waitFor: '[data-sw-view="rd"] h1', requireTablist: false },
      { path: '/plm/plm', waitFor: '[data-sw-view="rd"] [role="tablist"]', requireTablist: true },
      { path: '/platform', waitFor: '[data-sw-view="platform"] .cry-ont-root h1', requireTablist: false },
      { path: '/platform/crosswalk', waitFor: '[data-sw-view="platform"] .cry-ont-root h1', requireTablist: false },
    ];

    for (const route of routes) {
      await page.goto(`${serverHandle.baseUrl}${route.path}`, { waitUntil: 'networkidle' });
      await page.waitForSelector(route.waitFor);
      await assertStructuralSpacing(page, expect, `workbench-web:${route.path}`, {
        requireTablist: route.requireTablist,
      });
    }
  });
});
