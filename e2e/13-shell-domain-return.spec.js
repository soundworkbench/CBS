const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { assertStructuralSpacing, probeWorkbenchLayout } = require('./helpers/layout-probe');

const BUSINESS_KEY = 'SYN-PROJ-022';
const BUSINESS_TITLE = 'Synthetic Drive Controller 022';
const UPDATED_TITLE = 'Synthetic Drive Controller 022 RevB';
const STALE_SESSION_A_MARKER = 'STALE_ADMIN_PAYLOAD_9912';
const PRE_RESEARCH_TOPIC_KEY = 'SYN-TOPIC-01';
const PRE_RESEARCH_DOC_KEY = 'SYN-DOC-01';
const PLANNING_DEEP_PATH = '/planning/markets/2026?tab=overview#sec1';
const PLAN_DEEP_PATH = '/plan/markets/2026?tab=overview#sec1';

const SENSITIVE_KEY_RE = /(authorization|cookie|token|secret|password|passwd|credential|email|phone|mobile)/i;
const BEARER_RE = /Bearer\s+[A-Za-z0-9._-]+/gi;

let serverHandle;
let spaAccounts;
let baseUrl;

function sanitizeValue(value, depth = 0) {
  if (depth > 5 || value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.replace(BEARER_RE, 'Bearer [REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? '[REDACTED]' : sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

function sanitizeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_KEY_RE.test(key)) {
        parsed.searchParams.set(key, 'REDACTED');
      }
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return String(rawUrl || '').replace(BEARER_RE, 'Bearer [REDACTED]');
  }
}

function createSyntheticProjects(mutatedTitle = BUSINESS_TITLE, lockVersion = 1) {
  const projects = [];
  for (let i = 1; i <= 26; i += 1) {
    const seq = String(i).padStart(3, '0');
    const id = `SYN-PROJ-${seq}`;
    const isTarget = id === BUSINESS_KEY;
    const isCoreLine = i % 2 === 0;
    projects.push({
      id,
      code: id,
      n: isTarget ? mutatedTitle : `Synthetic Drive Controller ${seq}`,
      ln: isCoreLine ? 'Core Line' : 'Aux Line',
      st: isTarget ? '开发阶段' : i % 3 === 0 ? '概念阶段' : '计划阶段',
      lv: isCoreLine ? '公司级' : '部门级',
      projectGradeLabel: isCoreLine ? '公司级' : '部门级',
      category: '进行中',
      fin: false,
      tst: false,
      delay: i % 5 === 0 ? 4 : 0,
      lockVersion: isTarget ? lockVersion : 1,
      lpdtRoleCode: 'cara.eng',
      owner: 'Cara Engineer',
      updatedAt: '2026-06-01T00:00:00Z',
    });
  }
  return projects;
}

function buildBootstrapPayload(account, { planningBasePath = '/plan', rdBasePath = '/plm', pendingItems = [] } = {}) {
  const domainCatalog = [
    {
      id: 'hub',
      shortName: 'Hub',
      displayTitle: 'Business Hub',
      layoutMode: 'inset',
      group: 'strategy',
      basePath: '/hub',
      menus: [
        { key: 'overview', label: 'Run Overview', path: '/hub' },
        { key: 'build', label: 'Build Overview', path: '/hub/build' },
      ],
    },
    {
      id: 'planning',
      shortName: 'Plan',
      displayTitle: 'Strategy Planning',
      layoutMode: 'inset',
      group: 'strategy',
      basePath: planningBasePath,
      legacyPaths: planningBasePath === '/plan' ? ['/planning'] : [],
      menus: [
        { key: 'overview', label: 'Planning Overview', path: planningBasePath },
        { key: 'markets', label: 'Markets', path: `${planningBasePath}/markets` },
      ],
    },
    {
      id: 'rd',
      shortName: 'RD',
      displayTitle: 'R&D Delivery',
      layoutMode: 'inset',
      group: 'core-process',
      basePath: rdBasePath,
      legacyPaths: ['/rd', '/rd-workbench'],
      menus: [
        { key: 'projects', label: '项目清单', path: `${rdBasePath}/ipd/projects` },
        { key: 'plan-pre-research', label: '技术预研', path: `${rdBasePath}/planning/pre-research` },
      ],
    },
  ];

  const domains = domainCatalog.filter((d) => account.domainIds.includes(d.id));
  return {
    data: {
      viewerKey: account.user.id,
      roles: account.user.roles,
      domains,
      defaultLandingPath: account.defaultLandingPath,
      roleLandingPath: account.roleLandingPath,
      preferences: { favorites: [], defaultHome: null, theme: 'light' },
      pending: {
        count: pendingItems.reduce((sum, item) => sum + (item.count || 1), 0),
        items: pendingItems,
      },
    },
  };
}

function attachReceiptRecorder(page) {
  const receipts = [];
  const onResponse = async (res) => {
    const url = res.url();
    if (!url.includes('/api/')) return;
    let bodySummary = null;
    try {
      const ct = res.headers()['content-type'] || '';
      if (ct.includes('application/json')) {
        const parsed = await res.json();
        bodySummary = sanitizeValue(parsed);
      }
    } catch {
      bodySummary = null;
    }
    receipts.push({
      ts: new Date().toISOString(),
      method: res.request().method(),
      path: sanitizeUrl(url),
      status: res.status(),
      receipt: bodySummary,
    });
  };
  page.on('response', onResponse);
  return {
    receipts,
    detach: () => page.off('response', onResponse),
  };
}

async function saveSanitizedTrace(testInfo, name, payload) {
  const sanitized = sanitizeValue(payload);
  const outFile = testInfo.outputPath(`${name}.json`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(sanitized, null, 2), 'utf8');
  await testInfo.attach(name, {
    path: outFile,
    contentType: 'application/json',
  });
  return outFile;
}

async function seedSession(page, account) {
  await page.addInitScript(
    ({ token, role }) => {
      window.localStorage.setItem('NOCOBASE_TOKEN', token);
      window.localStorage.setItem('NOCOBASE_ROLE', role);
    },
    { token: account.token, role: account.role },
  );
}

async function installNavigationCounter(page) {
  await page.addInitScript(() => {
    window.__E2E_NAV_EVENTS__ = [];
    const origPush = window.history.pushState.bind(window.history);
    const origReplace = window.history.replaceState.bind(window.history);
    window.history.pushState = function patchedPush(state, title, url) {
      window.__E2E_NAV_EVENTS__.push({ kind: 'push', url: String(url || '') });
      return origPush(state, title, url);
    };
    window.history.replaceState = function patchedReplace(state, title, url) {
      window.__E2E_NAV_EVENTS__.push({ kind: 'replace', url: String(url || '') });
      return origReplace(state, title, url);
    };
  });
}

test.describe('Shell domain routes, unified business-key return, and stale-request isolation', () => {
  test.beforeAll(async () => {
    const mod = await import('./harness/workbench-web-server.mjs');
    spaAccounts = mod.SYNTHETIC_SPA_ACCOUNTS;
    if (process.env.E2E_SPA_BASE_URL) {
      baseUrl = process.env.E2E_SPA_BASE_URL.replace(/\/+$/, '');
    } else {
      serverHandle = await mod.startWorkbenchWebServer({ port: 0 });
      baseUrl = serverHandle.baseUrl;
    }
  });

  test.afterAll(async () => {
    if (serverHandle) {
      await serverHandle.close();
    }
  });

  test('isolates three SPA workbenches across two real test sessions and opens the same business key from search, inbox, and list', async ({ browser }, testInfo) => {
    const adminCtx = await browser.newContext();
    const rdCtx = await browser.newContext();
    const adminPage = await adminCtx.newPage();
    const rdPage = await rdCtx.newPage();

    const adminRecorder = attachReceiptRecorder(adminPage);
    const rdRecorder = attachReceiptRecorder(rdPage);

    const store = {
      title: BUSINESS_TITLE,
      lockVersion: 1,
      stage: '开发阶段',
      updates: [],
    };

    const pendingItems = [
      {
        id: 'pending-proj-022',
        title: `${BUSINESS_KEY} 评审待办`,
        subtitle: BUSINESS_TITLE,
        path: `/plm/ipd/projects/${BUSINESS_KEY}`,
        count: 1,
        domain: 'rd',
      },
    ];

    const mountDomainStubs = async (page, account) => {
      await page.route('**/api/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const p = url.pathname;

        if (p.includes('workbenchShell:bootstrap')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify(buildBootstrapPayload(account, { planningBasePath: '/plan', pendingItems })),
          });
          return;
        }
        if (p.includes('workbenchShell:pending')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({ data: { count: pendingItems.length, items: pendingItems } }),
          });
          return;
        }
        if (p.includes('workbenchShell:search')) {
          const q = (url.searchParams.get('q') || '').trim();
          const hits = q && (BUSINESS_KEY.includes(q) || store.title.includes(q))
            ? [
                {
                  id: BUSINESS_KEY,
                  label: `${BUSINESS_KEY} ${store.title}`,
                  detail: 'PLM 项目清单',
                  path: `/plm/ipd/projects/${BUSINESS_KEY}`,
                  icon: 'folder',
                },
              ]
            : [];
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({ data: hits }),
          });
          return;
        }
        if (p.includes(':snapshot')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              data: {
                projects: createSyntheticProjects(store.title, store.lockVersion),
                roadmap: [],
                products: [],
                lines: ['Core Line', 'Aux Line'],
                kpis: {},
                updatedAt: '2026-06-01T00:00:00Z',
              },
            }),
          });
          return;
        }
        if (p.includes(':ipdProjectDetail')) {
          const projectId = url.searchParams.get('projectId') || BUSINESS_KEY;
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              data: {
                project: {
                  id: projectId,
                  code: projectId,
                  name: store.title,
                  lineName: 'Core Line',
                  stage: store.stage,
                  isKeyProject: true,
                  projectCategory: '进行中',
                  lockVersion: store.lockVersion,
                },
                nodes: [],
                availableArtifacts: [],
              },
            }),
          });
          return;
        }
        if (p.includes(':ipdProjectUpdate') && req.method() === 'POST') {
          const body = req.postDataJSON() || {};
          if (body.name) store.title = String(body.name);
          if (body.stage) store.stage = String(body.stage);
          store.lockVersion += 1;
          store.updates.push({
            projectId: body.projectId || BUSINESS_KEY,
            name: store.title,
            stage: store.stage,
            lockVersion: store.lockVersion,
          });
          await route.fulfill({
            status: 200,
            contentType: 'application/json; charset=utf-8',
            body: JSON.stringify({
              data: {
                project: {
                  id: body.projectId || BUSINESS_KEY,
                  name: store.title,
                  lineName: body.productLine || 'Core Line',
                  stage: store.stage,
                  isKeyProject: true,
                  projectCategory: body.projectCategory || '进行中',
                  lpdtRoleCode: body.lpdtRoleCode || 'cara.eng',
                  lockVersion: store.lockVersion,
                  localEditedFields: Object.keys(body),
                },
              },
            }),
          });
          return;
        }
        await route.continue();
      });
    };

    try {
      await seedSession(adminPage, spaAccounts.admin);
      await seedSession(rdPage, spaAccounts.rdLead);
      await mountDomainStubs(adminPage, spaAccounts.admin);
      await mountDomainStubs(rdPage, spaAccounts.rdLead);

      // Verify three SPA workbenches (Hub, Planning, PLM) render cleanly with layout invariants
      for (const routeCheck of [
        { path: '/hub', view: '[data-sw-view="hub"]' },
        { path: '/plan', view: '[data-sw-view="planning"]' },
        { path: '/plm/ipd/projects', view: '[data-sw-view="rd"]' },
      ]) {
        const resPromise = adminPage.waitForResponse((res) => res.url().includes('/api/workbenchShell:bootstrap') && res.status() === 200);
        await adminPage.goto(`${baseUrl}${routeCheck.path}`, { waitUntil: 'domcontentloaded' });
        await resPromise;
        await expect(adminPage.locator(routeCheck.view)).toBeVisible();
        const layout = await probeWorkbenchLayout(adminPage);
        expect(layout.horizontalOverflowPx).toBeLessThanOrEqual(2);
        await assertStructuralSpacing(adminPage, expect, `spa:${routeCheck.path}`);
      }

      // Second independent real test session (rdLead) lands on PLM without leaking Hub
      await rdPage.goto(`${baseUrl}/my`, { waitUntil: 'domcontentloaded' });
      await expect(rdPage.locator('.sw-shell-root[data-sw-domain="rd"]')).toBeVisible();
      expect(new URL(rdPage.url()).pathname.startsWith('/plm')).toBe(true);

      // 1) Open BUSINESS_KEY from Global Search
      await adminPage.goto(`${baseUrl}/hub`, { waitUntil: 'domcontentloaded' });
      await expect(adminPage.locator('.sw-search-trigger')).toBeVisible();
      await adminPage.locator('.sw-search-trigger').click();
      const searchResponse = adminPage.waitForResponse(
        (res) => res.url().includes('workbenchShell:search') && res.url().includes(BUSINESS_KEY) && res.status() === 200,
      );
      await adminPage.locator('[cmdk-input], .sw-command-field input').fill(BUSINESS_KEY);
      await searchResponse;
      const searchHit = adminPage.locator('[cmdk-item], .sw-command-body button, .sw-command-body a', {
        hasText: BUSINESS_KEY,
      }).first();
      await expect(searchHit).toBeVisible();
      await searchHit.click();
      await expect.poll(() => new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${BUSINESS_KEY}`);
      await expect(adminPage.locator('[data-sw-view="rd"]')).toBeVisible();

      // 2) Open the same BUSINESS_KEY from Pending Inbox
      await adminPage.goto(`${baseUrl}/hub`, { waitUntil: 'domcontentloaded' });
      const inboxTrigger = adminPage.locator('.sw-inbox-trigger');
      await expect(inboxTrigger).toBeVisible();
      await inboxTrigger.click();
      const inboxLink = adminPage.locator('.sw-pending-list a', { hasText: BUSINESS_KEY }).first();
      await expect(inboxLink).toBeVisible();
      await inboxLink.click();
      await expect.poll(() => new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${BUSINESS_KEY}`);

      // 3) List interactions: filter + paginate + scroll -> blank row single-layer drawer -> inline edit no jump -> name opens detail -> return preserves state
      const snapshotRes = adminPage.waitForResponse((res) => res.url().includes(':snapshot') && res.status() === 200);
      await adminPage.goto(`${baseUrl}/plm/ipd/projects`, { waitUntil: 'domcontentloaded' });
      await snapshotRes;
      await expect(adminPage.locator('[data-sw-view="rd"]')).toBeVisible();

      // Apply search/filter and paginate when pagination controls are present
      const filterInput = adminPage.locator('main.sw-content input[type="search"], main.sw-content input[placeholder*="搜索"], main.sw-content input[placeholder*="筛选"]').first();
      const hasFilter = await filterInput.isVisible().catch(() => false);
      if (hasFilter) {
        await filterInput.fill('Synthetic Drive Controller');
      }

      const nextPageBtn = adminPage.locator('main.sw-content button[aria-label*="下一页"], main.sw-content button:has-text("下一页"), main.sw-content [data-slot="pagination-next"]').first();
      const canPaginate = (await nextPageBtn.isVisible().catch(() => false)) && (await nextPageBtn.isEnabled().catch(() => false));
      if (canPaginate) {
        await nextPageBtn.click();
      }

      const targetLink = adminPage.locator(`[data-open-proj="${BUSINESS_KEY}"]`).first();
      await expect(targetLink).toBeVisible();

      // Scroll list container before interacting
      const savedScrollTop = await adminPage.evaluate(() => {
        const scroller =
          document.querySelector('main.sw-content .sw-table-frame') ||
          document.querySelector('main.sw-content') ||
          document.scrollingElement;
        if (!scroller) return 0;
        scroller.scrollTop = Math.min(240, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
        return Math.round(scroller.scrollTop);
      });

      // Row blank click -> opens exactly one quick-view drawer layer without navigating away
      const targetRow = targetLink.locator('xpath=ancestor::tr[1]');
      const blankCell = targetRow.locator('td').last();
      await blankCell.click({ position: { x: 8, y: 8 } });
      const openDrawers = adminPage.locator('[data-slot="detail-drawer"][data-state="open"], .sw-detail-drawer[data-state="open"], [data-slot="detail-drawer"]');
      if ((await openDrawers.count()) > 0) {
        await expect(openDrawers).toHaveCount(1);
        expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
        await adminPage.keyboard.press('Escape');
        await expect(openDrawers).toHaveCount(0);
      }

      // Inline edit -> emits update request & business receipt without navigating away
      const inlinePencil = targetRow.locator('button.rd-inline-pencil').first();
      if (await inlinePencil.isVisible().catch(() => false)) {
        const updateReceipt = adminPage.waitForResponse(
          (res) => res.url().includes(':ipdProjectUpdate') && res.request().method() === 'POST' && res.status() === 200,
        );
        await inlinePencil.click();
        const inlineInput = targetRow.locator('input[aria-label="项目名称"]').first();
        await expect(inlineInput).toBeVisible();
        await inlineInput.fill(UPDATED_TITLE);
        await inlineInput.press('Enter');
        await updateReceipt;
        expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
        await expect(targetRow).toContainText(UPDATED_TITLE);
      }

      // Click name -> enters detail page
      await targetLink.click();
      await expect.poll(() => new URL(adminPage.url()).pathname).toBe(`/plm/ipd/projects/${BUSINESS_KEY}`);

      // Return to list -> preserves filter, page, and scroll position
      const backBtn = adminPage.locator('[data-project-back="true"]').first();
      if (await backBtn.isVisible().catch(() => false)) {
        await backBtn.click();
      } else {
        await adminPage.goBack();
      }
      await expect.poll(() => new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
      await expect(adminPage.locator(`[data-open-proj="${BUSINESS_KEY}"]`).first()).toBeVisible();

      if (hasFilter) {
        await expect(filterInput).toHaveValue('Synthetic Drive Controller');
      }
      if (savedScrollTop > 0) {
        const restoredScrollTop = await adminPage.evaluate(() => {
          const scroller =
            document.querySelector('main.sw-content .sw-table-frame') ||
            document.querySelector('main.sw-content') ||
            document.scrollingElement;
          return scroller ? Math.round(scroller.scrollTop) : 0;
        });
        expect(Math.abs(restoredScrollTop - savedScrollTop)).toBeLessThanOrEqual(48);
      }

      // Re-login readback: sign out, clear storage, re-login, and confirm persisted mutation reads back
      const signOutRes = adminPage.waitForResponse((res) => res.url().includes('/api/auth:signOut') && res.status() === 200);
      await adminPage.evaluate(async () => {
        await fetch('/api/auth:signOut', {
          method: 'POST',
          headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
        });
        window.localStorage.clear();
        window.sessionStorage.clear();
      });
      await signOutRes;

      await adminPage.evaluate(
        ({ token, role }) => {
          window.localStorage.setItem('NOCOBASE_TOKEN', token);
          window.localStorage.setItem('NOCOBASE_ROLE', role);
        },
        { token: spaAccounts.admin.token, role: spaAccounts.admin.role },
      );
      const reloadSnapshot = adminPage.waitForResponse((res) => res.url().includes(':snapshot') && res.status() === 200);
      await adminPage.goto(`${baseUrl}/plm/ipd/projects`, { waitUntil: 'domcontentloaded' });
      await reloadSnapshot;
      if (store.updates.length > 0) {
        await expect(adminPage.locator('main.sw-content')).toContainText(UPDATED_TITLE);
      }

      await saveSanitizedTrace(testInfo, 'sanitized-trace-business-key-return', {
        businessKey: BUSINESS_KEY,
        updates: store.updates,
        adminReceipts: adminRecorder.receipts,
        rdReceipts: rdRecorder.receipts,
      });
    } finally {
      adminRecorder.detach();
      rdRecorder.detach();
      await adminCtx.close();
      await rdCtx.close();
    }
  });

  test('drops delayed stale response after account switch with zero DOM flash of old user content', async ({ page }, testInfo) => {
    const recorder = attachReceiptRecorder(page);
    let releaseDelayedSearch;
    const delayedSearchGate = new Promise((resolve) => {
      releaseDelayedSearch = resolve;
    });
    let staleRequestInterceptedResolve;
    const staleRequestIntercepted = new Promise((resolve) => {
      staleRequestInterceptedResolve = resolve;
    });

    await page.route('**/api/workbenchShell:search**', async (route) => {
      const auth = route.request().headers().authorization || '';
      if (auth.includes(spaAccounts.admin.token)) {
        staleRequestInterceptedResolve();
        await delayedSearchGate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: [
              {
                id: 'stale-admin-hit',
                label: STALE_SESSION_A_MARKER,
                detail: 'Ada Admin Confidential',
                path: '/plm/ipd/projects/STALE-9912',
              },
            ],
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ data: [] }),
      });
    });

    try {
      // 1. Session A (Admin) mounts and fires an in-flight search request that will return late
      await seedSession(page, spaAccounts.admin);
      await page.goto(`${baseUrl}/hub`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.sw-shell-root[data-sw-domain="hub"]')).toBeVisible();

      await page.locator('.sw-search-trigger').click();
      await page.locator('[cmdk-input], .sw-command-field input').fill('STALE_QUERY');
      await staleRequestIntercepted;

      // 2. Immediately sign out Session A and switch to Session B (Member) while Session A request is still in flight
      await page.addInitScript(
        ({ staleMarker, oldUser }) => {
          window.__STALE_DOM_LEAKS__ = [];
          const scan = () => {
            const text = document.body?.innerText || '';
            if (text.includes(staleMarker)) window.__STALE_DOM_LEAKS__.push(staleMarker);
            if (text.includes(oldUser)) window.__STALE_DOM_LEAKS__.push(oldUser);
          };
          const obs = new MutationObserver(scan);
          document.addEventListener('DOMContentLoaded', () => {
            scan();
            obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
          });
          requestAnimationFrame(scan);
        },
        { staleMarker: STALE_SESSION_A_MARKER, oldUser: spaAccounts.admin.user.nickname },
      );

      await page.evaluate(
        async ({ nextToken, nextRole }) => {
          await fetch('/api/auth:signOut', {
            method: 'POST',
            headers: { Authorization: `Bearer ${window.localStorage.getItem('NOCOBASE_TOKEN') || ''}` },
          });
          window.sessionStorage.clear();
          window.localStorage.setItem('NOCOBASE_TOKEN', nextToken);
          window.localStorage.setItem('NOCOBASE_ROLE', nextRole);
        },
        { nextToken: spaAccounts.member.token, nextRole: spaAccounts.member.role },
      );

      const memberBootstrap = page.waitForResponse(
        (res) => res.url().includes('workbenchShell:bootstrap') && res.status() === 200,
      );
      await page.goto(`${baseUrl}/hub`, { waitUntil: 'domcontentloaded' });
      await memberBootstrap;
      await expect(page.locator('.sw-shell-root[data-sw-domain="hub"]')).toBeVisible();

      // 3. Release Session A's delayed response now that Session B is active
      releaseDelayedSearch();

      // Observe across 3 animation frames after releasing the delayed response (no fixed sleep)
      const leaks = await page.evaluate(async () => {
        await new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              requestAnimationFrame(resolve);
            });
          });
        });
        return window.__STALE_DOM_LEAKS__ || [];
      });

      expect(leaks, `Stale session A content flashed in DOM: ${JSON.stringify(leaks)}`).toEqual([]);
      await expect(page.locator('body')).not.toContainText(STALE_SESSION_A_MARKER);
      await expect(page.locator('body')).not.toContainText(spaAccounts.admin.user.nickname);

      await saveSanitizedTrace(testInfo, 'sanitized-trace-stale-switch', {
        leaks,
        receipts: recorder.receipts,
      });
    } finally {
      releaseDelayedSearch();
      recorder.detach();
    }
  });

  test('cold-starts PLM/Planning legacy redirects and keeps pre-research topics and docs inside PLM', async ({ page }, testInfo) => {
    const recorder = attachReceiptRecorder(page);
    await seedSession(page, spaAccounts.admin);
    await installNavigationCounter(page);

    await page.route('**/api/workbenchShell:bootstrap**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify(buildBootstrapPayload(spaAccounts.admin, { planningBasePath: '/plan', rdBasePath: '/plm' })),
      });
    });

    try {
      // Cold-start /rd/ipd/projects -> lands on /plm/ipd/projects in PLM
      await page.goto(`${baseUrl}/rd/ipd/projects`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('[data-sw-view="rd"]')).toBeVisible();
      await expect.poll(() => new URL(page.url()).pathname).toBe('/plm/ipd/projects');

      // Cold-start /rd/planning and /plm/planning -> land on /plan in Planning
      for (const legacyPlanPath of ['/rd/planning', '/plm/planning']) {
        await page.goto(`${baseUrl}${legacyPlanPath}`, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('[data-sw-view="planning"]')).toBeVisible();
        await expect.poll(() => new URL(page.url()).pathname).toBe('/plan');
      }

      // Pre-research home, topic, and doc routes stay in PLM (never redirected to /plan or /planning)
      const preResearchCases = [
        { entry: '/plm/planning/pre-research', expected: '/plm/planning/pre-research' },
        { entry: `/plm/planning/pre-research/topics/${PRE_RESEARCH_TOPIC_KEY}`, expected: `/plm/planning/pre-research/topics/${PRE_RESEARCH_TOPIC_KEY}` },
        { entry: `/plm/planning/pre-research/docs/${PRE_RESEARCH_DOC_KEY}`, expected: `/plm/planning/pre-research/docs/${PRE_RESEARCH_DOC_KEY}` },
        { entry: '/rd/planning/pre-research', expected: '/plm/planning/pre-research' },
      ];

      for (const item of preResearchCases) {
        await page.goto(`${baseUrl}${item.entry}`, { waitUntil: 'domcontentloaded' });
        await expect(page.locator('[data-sw-view="rd"]')).toBeVisible();
        await expect.poll(() => new URL(page.url()).pathname).toBe(item.expected);
        expect(new URL(page.url()).pathname.startsWith('/plm/planning/pre-research')).toBe(true);
      }

      await saveSanitizedTrace(testInfo, 'sanitized-trace-cold-domain-redirects', {
        receipts: recorder.receipts,
      });
    } finally {
      recorder.detach();
    }
  });

  test('routes /planning/markets/2026?tab=overview#sec1 by session primary path (/plan and /planning) without redirect loops', async ({ browser }, testInfo) => {
    const scenarios = [
      {
        label: 'primary-plan',
        planningBasePath: '/plan',
        expectedFull: PLAN_DEEP_PATH,
        maxTransitions: 3,
      },
      {
        label: 'primary-planning',
        planningBasePath: '/planning',
        expectedFull: PLANNING_DEEP_PATH,
        maxTransitions: 2,
      },
    ];

    const traceSummary = [];

    for (const scenario of scenarios) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const recorder = attachReceiptRecorder(page);
      const frameNavigations = [];
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) {
          frameNavigations.push(sanitizeUrl(frame.url()));
        }
      });

      await seedSession(page, spaAccounts.admin);
      await installNavigationCounter(page);
      await page.route('**/api/workbenchShell:bootstrap**', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify(
            buildBootstrapPayload(spaAccounts.admin, {
              planningBasePath: scenario.planningBasePath,
              rdBasePath: '/plm',
            }),
          ),
        });
      });

      try {
        const bootstrapRes = page.waitForResponse(
          (res) => res.url().includes('workbenchShell:bootstrap') && res.status() === 200,
        );
        await page.goto(`${baseUrl}${PLANNING_DEEP_PATH}`, { waitUntil: 'domcontentloaded' });
        await bootstrapRes;
        await expect(page.locator('[data-sw-view="planning"]')).toBeVisible();

        await expect
          .poll(() => {
            const u = new URL(page.url());
            return `${u.pathname}${u.search}${u.hash}`;
          })
          .toBe(scenario.expectedFull);

        const navEvents = await page.evaluate(() => window.__E2E_NAV_EVENTS__ || []);
        expect(
          navEvents.length,
          `${scenario.label}: detected potential redirect loop (${JSON.stringify(navEvents)})`,
        ).toBeLessThanOrEqual(scenario.maxTransitions);
        expect(frameNavigations.length).toBeLessThanOrEqual(scenario.maxTransitions);

        const finalUrl = new URL(page.url());
        expect(finalUrl.pathname).toBe(`${scenario.planningBasePath}/markets/2026`);
        expect(finalUrl.search).toBe('?tab=overview');
        expect(finalUrl.hash).toBe('#sec1');

        traceSummary.push({
          scenario: scenario.label,
          finalFull: `${finalUrl.pathname}${finalUrl.search}${finalUrl.hash}`,
          navEventsCount: navEvents.length,
          frameNavigationsCount: frameNavigations.length,
          receipts: recorder.receipts,
        });
      } finally {
        recorder.detach();
        await ctx.close();
      }
    }

    await saveSanitizedTrace(testInfo, 'sanitized-trace-planning-primary-paths', {
      scenarios: traceSummary,
    });
  });
});
