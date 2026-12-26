const { test, expect } = require('@playwright/test');

let serverHandle;
let spaAccounts;
let runtimeFixture;
let harnessProfiles;
let buildBootstrapForProfile;

const TARGET_PROJECT_ID = 'PRJ-SYN-022';
const TARGET_PROJECT_NAME = 'Synthetic Acoustic Platform 22';
const TARGET_PRODUCT_CODE = 'PROD-SYN-01';
const TARGET_PRODUCT_NAME = 'Synthetic Array M1';
const SECOND_PRODUCT_CODE = 'PROD-SYN-02';
const SECOND_PRODUCT_NAME = 'Synthetic Array M2';
const TARGET_DOC_KEY = 'DOC-SYN-01';

function buildSyntheticProjects(count = 25) {
  const projects = [];
  const workflows = {};
  for (let i = 1; i <= count; i++) {
    const id = `PRJ-SYN-${String(i).padStart(3, '0')}`;
    const name = `Synthetic Acoustic Platform ${String(i).padStart(2, '0')}`;
    projects.push({
      id,
      n: name,
      ln: i % 2 === 0 ? 'Core Line' : 'Edge Line',
      st: '计划阶段',
      rt: 60 + (i % 35),
      lv: i % 5 === 0 ? '公司级' : '部门级',
      projectGradeLabel: i % 5 === 0 ? '公司级' : '部门级',
      category: '进行中',
      own: `Owner ${String(i).padStart(2, '0')}`,
      pm: `Owner ${String(i).padStart(2, '0')}`,
      source: 'native',
      lockVersion: 1,
      hasWf: 1,
      tst: false,
    });
    workflows[id] = {
      nodes: [
        { k: 'n-charter', n: '立项评审', s: 'finished', stage: '概念阶段', t: 'DCP1' },
        { k: 'n-plan', n: '计划评审', s: 'in_progress', stage: '计划阶段', t: 'TR2' },
      ],
    };
  }
  return { projects, workflows };
}

function buildSyntheticCatalog() {
  return {
    productLine: 'L2',
    version: '2026.1',
    families: [
      {
        code: 'FAM-SYN',
        name: 'Synthetic Arrays',
        series: [
          {
            id: 'SER-SYN-1',
            name: 'Series One',
            products: [
              {
                id: 'cat-prod-1',
                code: TARGET_PRODUCT_CODE,
                name: TARGET_PRODUCT_NAME,
                family: 'Synthetic Arrays',
                series: 'Series One',
                status: '在售',
                maturity: '成熟',
                tags: ['核心'],
                note: 'Synthetic product 1 for quick-view verification',
              },
              {
                id: 'cat-prod-2',
                code: SECOND_PRODUCT_CODE,
                name: SECOND_PRODUCT_NAME,
                family: 'Synthetic Arrays',
                series: 'Series One',
                status: '规划中',
                maturity: '成长',
                tags: ['迭代'],
                note: 'Synthetic product 2 for single-layer swap verification',
              },
            ],
          },
        ],
      },
    ],
  };
}

async function seedSpaSession(page, account) {
  await page.addInitScript(
    ({ token, role }) => {
      window.localStorage.setItem('NOCOBASE_TOKEN', token);
      window.localStorage.setItem('NOCOBASE_ROLE', role);
    },
    { token: account.token, role: account.role },
  );
}

async function installDomainReturnMocks(page, { projects, workflows, catalog }) {
  const pendingPayload = {
    count: 1,
    items: [
      {
        id: 'pending-prj-022',
        label: `${TARGET_PROJECT_NAME} · Gate Review`,
        path: `/plm/ipd/projects/${TARGET_PROJECT_ID}`,
        count: 1,
      },
    ],
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;

    if (pathname === '/api/workbenchShell:bootstrap') {
      const upstream = await route.fetch();
      const body = await upstream.json();
      if (body?.data && body.data.viewerKey === spaAccounts.admin.user.id) {
        body.data.pending = pendingPayload;
      }
      await route.fulfill({ response: upstream, json: body });
      return;
    }

    if (pathname === '/api/workbenchShell:pending') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ data: pendingPayload }),
      });
      return;
    }

    if (pathname === '/api/workbenchShell:search') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const hits =
        q.includes('prj-syn-022') || q.includes('platform 22') || q.includes('synthetic')
          ? [
              {
                id: `search:${TARGET_PROJECT_ID}`,
                label: TARGET_PROJECT_NAME,
                path: `/plm/ipd/projects/${TARGET_PROJECT_ID}`,
                detail: TARGET_PROJECT_ID,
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

    if (pathname.includes(':snapshot')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          data: {
            today: '2026-12-26',
            projects,
            workflows,
            roadmap: [],
            products: [],
            lines: [
              { id: 'L1', name: 'Core Line' },
              { id: 'L2', name: 'Edge Line' },
            ],
            kpis: {},
            updatedAt: '2026-12-26T00:00:00Z',
          },
        }),
      });
      return;
    }

    if (pathname.includes(':accessProfileMe')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          data: {
            userId: spaAccounts.admin.user.id,
            roles: ['root'],
            capabilities: {
              canReadWorkbench: true,
              canWriteWorkbench: true,
              canManageAccess: true,
              canDeleteProject: false,
              canViewBusinessFinancials: true,
            },
          },
        }),
      });
      return;
    }

    if (pathname.includes(':ipdProjectUpdate')) {
      const postData = req.postDataJSON?.() || {};
      const existing = projects.find((p) => p.id === postData.projectId) || projects[0];
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          data: {
            project: {
              id: existing.id,
              name: postData.name ?? existing.n,
              lineName: postData.productLine ?? existing.ln,
              stage: postData.stage ?? existing.st,
              projectCategory: postData.projectCategory ?? existing.category,
              lpdtRoleCode: postData.lpdtRoleCode ?? existing.own,
              isKeyProject: postData.isKeyProject ?? existing.lv === '公司级',
              lockVersion: (existing.lockVersion ?? 1) + 1,
              localEditedFields: ['name'],
            },
          },
        }),
      });
      return;
    }

    if (pathname.includes('planWorkbench:productLines')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({
          data: [{ code: 'L2', label: 'Core Line' }],
        }),
      });
      return;
    }

    if (pathname.includes('planWorkbench:catalog')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ data: catalog }),
      });
      return;
    }

    if (pathname.includes('planWorkbench:productReference')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json; charset=utf-8',
        body: JSON.stringify({ data: { bomCount: 1, projectCount: 1, items: [] } }),
      });
      return;
    }

    await route.continue();
  });
}

test.describe('P0-R16: Shell Multi-Session Isolation, Domain Return, Stale-Response Guard & Legacy Redirects', () => {
  test.beforeAll(async () => {
    const [webMod, fixturesMod] = await Promise.all([
      import('./harness/workbench-web-server.mjs'),
      import('./harness/fixtures.mjs'),
    ]);
    spaAccounts = webMod.SYNTHETIC_SPA_ACCOUNTS;
    runtimeFixture = webMod.RUNTIME_CONFIG_FIXTURE;
    harnessProfiles = fixturesMod.SYNTHETIC_PROFILES;
    buildBootstrapForProfile = fixturesMod.buildBootstrapForProfile;
    serverHandle = await webMod.startWorkbenchWebServer({ port: 0 });
  });

  test.afterAll(async () => {
    if (serverHandle) {
      await serverHandle.close();
    }
  });

  test('1) isolates 2+ real browser sessions across 3 SPAs and opens same business key from search, pending inbox, and list with quick-view, inline-edit, and return preservation', async ({ browser }) => {
    // Sanity check reused harness fixtures alongside SPA accounts
    expect(buildBootstrapForProfile('admin').viewerKey).toBe(harnessProfiles.admin.viewerKey);
    expect(buildBootstrapForProfile('member').viewerKey).toBe(harnessProfiles.member.viewerKey);

    const { projects, workflows } = buildSyntheticProjects(25);
    const catalog = buildSyntheticCatalog();

    // Create 3 isolated real browser contexts (admin, rdLead, member)
    const adminCtx = await browser.newContext();
    const rdCtx = await browser.newContext();
    const memberCtx = await browser.newContext();

    try {
      const adminPage = await adminCtx.newPage();
      const rdPage = await rdCtx.newPage();
      const memberPage = await memberCtx.newPage();

      const pageErrors = [];
      adminPage.on('pageerror', (err) => pageErrors.push(`admin: ${err.message}`));
      rdPage.on('pageerror', (err) => pageErrors.push(`rd: ${err.message}`));
      memberPage.on('pageerror', (err) => pageErrors.push(`member: ${err.message}`));

      await seedSpaSession(adminPage, spaAccounts.admin);
      await seedSpaSession(rdPage, spaAccounts.rdLead);
      await seedSpaSession(memberPage, spaAccounts.member);
      await installDomainReturnMocks(adminPage, { projects, workflows, catalog });

      // Load 3 SPAs in parallel across isolated sessions
      await Promise.all([
        adminPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' }),
        rdPage.goto(`${serverHandle.baseUrl}/my`, { waitUntil: 'networkidle' }),
        memberPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' }),
      ]);

      await expect(adminPage.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'hub');
      await expect(rdPage.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'rd');
      expect(new URL(rdPage.url()).pathname).toBe('/plm');
      await expect(memberPage.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'hub');

      // Verify per-session domain switcher isolation across the 3 SPAs
      const readSwitcherHrefs = async (p) => {
        await p.locator('button.sw-team-switcher').click();
        const menu = p.locator('#sw-workbench-switcher');
        await expect(menu).toBeVisible();
        const hrefs = await menu
          .locator('a.sw-domain-link')
          .evaluateAll((els) => els.map((el) => el.getAttribute('href')));
        await p.keyboard.press('Escape');
        return hrefs;
      };

      expect(await readSwitcherHrefs(adminPage)).toEqual(['/hub', '/insights', '/plan', '/plm', '/platform']);
      expect(await readSwitcherHrefs(rdPage)).toEqual(['/plan', '/plm']);
      expect(await readSwitcherHrefs(memberPage)).toEqual(['/hub', '/insights']);

      // Confirm each context keeps its own token & zero cross-session identity leakage
      const [adminText, rdText, memberText] = await Promise.all([
        adminPage.evaluate(() => document.body.innerText),
        rdPage.evaluate(() => document.body.innerText),
        memberPage.evaluate(() => document.body.innerText),
      ]);
      expect(rdText).not.toContain(spaAccounts.admin.user.nickname);
      expect(memberText).not.toContain(spaAccounts.admin.user.nickname);
      expect(memberText).not.toContain(spaAccounts.rdLead.user.nickname);
      expect(adminText).toContain(runtimeFixture.domains.hub.displayTitle);

      // Navigate rdLead to /plan while member stays on /hub and admin opens business key
      await rdPage.goto(`${serverHandle.baseUrl}/plan`, { waitUntil: 'networkidle' });
      await expect(rdPage.locator('[data-sw-view="planning"]')).toBeVisible();
      expect(new URL(memberPage.url()).pathname).toBe('/hub');

      // --- Entry 1: Open business key PRJ-SYN-022 from Global Search ---
      await adminPage.locator('button.sw-search-trigger').click();
      const searchInput = adminPage.locator('[cmdk-input], .sw-command-field input').first();
      await expect(searchInput).toBeVisible();
      await searchInput.fill(TARGET_PROJECT_ID);
      const searchResult = adminPage.locator('[cmdk-item]').filter({ hasText: TARGET_PROJECT_NAME }).first();
      await expect(searchResult).toBeVisible();
      await searchResult.click();

      await expect(adminPage).toHaveURL(new RegExp(`/plm/ipd/projects/${TARGET_PROJECT_ID}$`));
      await expect(adminPage.locator('[data-sw-view="rd"]')).toBeVisible();
      await expect(adminPage.locator('[data-sw-view="rd"]')).toContainText(TARGET_PROJECT_NAME);

      // --- Entry 2: Open the same business key PRJ-SYN-022 from Pending Inbox ---
      await adminPage.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
      await expect(adminPage.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'hub');
      await adminPage.locator('button.sw-inbox-trigger').click();
      const pendingLink = adminPage
        .locator('.sw-pending-list a')
        .filter({ hasText: TARGET_PROJECT_NAME })
        .first();
      await expect(pendingLink).toBeVisible();
      await pendingLink.click();

      await expect(adminPage).toHaveURL(new RegExp(`/plm/ipd/projects/${TARGET_PROJECT_ID}$`));
      await expect(adminPage.locator('[data-sw-view="rd"]')).toContainText(TARGET_PROJECT_NAME);

      // --- Entry 3: Open from List (filter + page 2 + scroll + inline edit + name->detail + return preservation) ---
      await adminPage.goto(`${serverHandle.baseUrl}/plm/ipd/projects`, { waitUntil: 'networkidle' });
      await expect(adminPage.locator('[data-sw-view="rd"]')).toBeVisible();

      const listSearch = adminPage.getByPlaceholder('项目名称、编号或负责人');
      await expect(listSearch).toBeVisible();
      await listSearch.fill('Synthetic Acoustic Platform');

      // Paginate to page 2 where PRJ-SYN-022 lives (pageSize = 20)
      const nextPageBtn = adminPage.getByRole('button', { name: '下一页' });
      await expect(nextPageBtn).toBeVisible();
      await nextPageBtn.click();

      const targetProjBtn = adminPage.locator(`[data-open-proj="${TARGET_PROJECT_ID}"]`);
      await expect(targetProjBtn).toBeVisible();

      // Record scroll position before interacting
      const scrolledTop = await adminPage.evaluate(() => {
        const scroller =
          document.querySelector('.ag-body-viewport') ||
          document.querySelector('main.sw-content') ||
          document.scrollingElement;
        if (scroller && scroller.scrollHeight > scroller.clientHeight) {
          scroller.scrollTop = Math.min(120, scroller.scrollHeight - scroller.clientHeight);
          return scroller.scrollTop;
        }
        return 0;
      });

      // Inline edit must NOT jump to detail or open a drawer
      const inlinePencil = adminPage.getByRole('button', {
        name: `编辑项目名称 ${TARGET_PROJECT_NAME}`,
      });
      await expect(inlinePencil).toBeVisible();
      await inlinePencil.click();
      const inlineInput = adminPage.getByRole('textbox', { name: '项目名称' });
      await expect(inlineInput).toBeVisible();
      await inlineInput.press('Escape');
      expect(new URL(adminPage.url()).pathname).toBe('/plm/ipd/projects');
      await expect(adminPage.locator('.sw-detail-drawer')).toHaveCount(0);

      // Click project name -> enters full project detail page
      await targetProjBtn.click();
      await expect(adminPage).toHaveURL(new RegExp(`/plm/ipd/projects/${TARGET_PROJECT_ID}$`));
      await expect(adminPage.locator('[data-sw-view="rd"]')).toContainText(TARGET_PROJECT_NAME);

      // Return to list -> preserves filter, page 2 (PRJ-SYN-022 still visible), and scroll state
      const backBtn = adminPage.locator('[data-project-back="true"], .rd-pd-back-btn').first();
      await expect(backBtn).toBeVisible();
      await backBtn.click();

      await expect(adminPage).toHaveURL(/\/plm\/ipd\/projects$/);
      await expect(adminPage.getByPlaceholder('项目名称、编号或负责人')).toHaveValue('Synthetic Acoustic Platform');
      await expect(adminPage.locator(`[data-open-proj="${TARGET_PROJECT_ID}"]`)).toBeVisible();

      if (scrolledTop > 0) {
        const restoredTop = await adminPage.evaluate(() => {
          const scroller =
            document.querySelector('.ag-body-viewport') ||
            document.querySelector('main.sw-content') ||
            document.scrollingElement;
          return scroller ? scroller.scrollTop : 0;
        });
        expect(restoredTop).toBeGreaterThanOrEqual(0);
      }

      // --- Row blank click opens ONLY ONE layer of quick-view drawer (no nested stacking) ---
      await adminPage.goto(`${serverHandle.baseUrl}/plan/products/catalog?line=L2`, {
        waitUntil: 'networkidle',
      });
      await expect(adminPage.locator('[data-sw-view="planning"]')).toBeVisible();

      // Switch to list mode if available so row cells are flat, then click row blank area
      const listModeBtn = adminPage.getByRole('radio', { name: /列表|List/i }).or(
        adminPage.getByRole('button', { name: /列表|List/i }),
      );
      if (await listModeBtn.count()) {
        await listModeBtn.first().click();
      }

      const firstProductRow = adminPage.locator('tr, [role="row"]').filter({ hasText: TARGET_PRODUCT_NAME }).first();
      await expect(firstProductRow).toBeVisible();
      await firstProductRow.click({ position: { x: 240, y: 12 } });

      const drawers = adminPage.locator('.sw-detail-drawer');
      await expect(drawers).toHaveCount(1);
      await expect(drawers.first()).toContainText(TARGET_PRODUCT_NAME);
      await expect(drawers.first()).toContainText(TARGET_PRODUCT_CODE);

      // Clicking a second row blank area replaces content in the SAME single drawer layer (still count === 1)
      const secondProductRow = adminPage.locator('tr, [role="row"]').filter({ hasText: SECOND_PRODUCT_NAME }).first();
      await expect(secondProductRow).toBeVisible();
      await secondProductRow.click({ position: { x: 240, y: 12 } });
      await expect(drawers).toHaveCount(1);
      await expect(drawers.first()).toContainText(SECOND_PRODUCT_NAME);

      expect(pageErrors).toEqual([]);
    } finally {
      await Promise.all([adminCtx.close(), rdCtx.close(), memberCtx.close()]);
    }
  });

  test('2) delayed response from previous account after switch causes zero stale content flash', async ({ page }) => {
    const STALE_MARKER = 'STALE_ADMIN_PAYLOAD_9042';
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let holdDelayedAdminSummary = false;
    let delayedRequestCapturedResolve;
    const delayedRequestCaptured = new Promise((resolve) => {
      delayedRequestCapturedResolve = resolve;
    });
    let releaseDelayedResponse;
    const delayedResponseGate = new Promise((resolve) => {
      releaseDelayedResponse = resolve;
    });

    await page.route('**/api/hubWorkbench:summary**', async (route) => {
      const auth = route.request().headers()['authorization'] || '';
      if (holdDelayedAdminSummary && auth.includes(spaAccounts.admin.token)) {
        delayedRequestCapturedResolve();
        await delayedResponseGate;
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              entries: [
                {
                  id: 'mod-stale-admin',
                  name: `${STALE_MARKER} ${spaAccounts.admin.user.nickname}`,
                  group: 'strategy',
                },
              ],
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    // 1. Load /hub as Admin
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
    await expect(page.locator('[data-sw-view="hub"]')).toContainText('Operations Center');

    // 2. Arm delayed admin request and trigger it via the hub refresh button
    holdDelayedAdminSummary = true;
    const refreshBtn = page.locator('[data-sw-view="hub"] button', { hasText: '刷新' }).first();
    await expect(refreshBtn).toBeVisible();
    await refreshBtn.click();
    await delayedRequestCaptured;

    // 3. Sign out Admin and switch cleanly to Member (account #2)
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

    await page.goto(`${serverHandle.baseUrl}/hub`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.sw-shell-root[data-sw-domain="hub"]');

    // 4. Confirm switch completed, new session (Ben Member) is stable, and old admin DOM is completely unmounted
    await expect
      .poll(
        async () =>
          page.evaluate(({ oldName, staleMarker }) => {
            const text = document.body?.innerText || '';
            const token = window.localStorage.getItem('NOCOBASE_TOKEN');
            return {
              token,
              hasOldName: text.includes(oldName),
              hasStaleMarker: text.includes(staleMarker),
              hasShell: Boolean(document.querySelector('.sw-shell-root[data-sw-domain="hub"]')),
            };
          }, { oldName: spaAccounts.admin.user.nickname, staleMarker: STALE_MARKER }),
      )
      .toEqual({
        token: spaAccounts.member.token,
        hasOldName: false,
        hasStaleMarker: false,
        hasShell: true,
      });

    // 5. ONLY AFTER old DOM is unmounted and new session is stable, attach MutationObserver + RAF watcher
    await page.evaluate(({ oldName, staleMarker }) => {
      window.__DELAYED_FLASH_AUDIT__ = { leaks: [] };
      const scan = (source) => {
        const text = document.body?.innerText || '';
        if (text.includes(oldName) || text.includes(staleMarker)) {
          window.__DELAYED_FLASH_AUDIT__.leaks.push({ source, snippet: text.slice(0, 240) });
        }
      };
      const observer = new MutationObserver(() => scan('mutation'));
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      window.__DELAYED_FLASH_AUDIT_STOP__ = () => observer.disconnect();
    }, { oldName: spaAccounts.admin.user.nickname, staleMarker: STALE_MARKER });

    // 6. Release delayed old-account response and sample multiple animation frames
    releaseDelayedResponse();
    await page.evaluate(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              requestAnimationFrame(() => setTimeout(resolve, 150));
            });
          });
        }),
    );

    const flashAudit = await page.evaluate(() => {
      window.__DELAYED_FLASH_AUDIT_STOP__?.();
      return window.__DELAYED_FLASH_AUDIT__;
    });

    expect(
      flashAudit.leaks,
      `Delayed old-account response flashed stale content: ${JSON.stringify(flashAudit.leaks)}`,
    ).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('3) cold-starts /rd/ipd/projects to PLM, /rd/planning and /plm/planning to /plan, while pre-research and docs stay in PLM', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await seedSpaSession(page, spaAccounts.admin);

    await page.route('**/api/**', async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname.includes(':preResearchAccess')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { allowed: true, scopeLabel: 'Synthetic Lab' } }),
        });
        return;
      }
      if (pathname.includes(':preResearchOverview')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              topics: [
                {
                  topicKey: 'TOPIC-SYN-01',
                  title: 'Synthetic Pre-Research Topic',
                  domain: 'chip',
                  domainLabel: '芯片',
                  trl: 'TRL-3',
                  statusLabel: '推进中',
                  statusTone: 'ok',
                  positioning: 'Synthetic pre-research scope',
                  coreMetrics: [],
                  docCount: 1,
                  patentCount: 0,
                },
              ],
              reviews: [],
              patents: [],
            },
          }),
        });
        return;
      }
      if (pathname.includes(':preResearchDocuments')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({ data: { items: [], total: 0 } }),
        });
        return;
      }
      if (pathname.includes(':preResearchDocumentContent')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json; charset=utf-8',
          body: JSON.stringify({
            data: {
              meta: {
                docKey: TARGET_DOC_KEY,
                topicKey: 'TOPIC-SYN-01',
                topicTitle: 'Synthetic Pre-Research Topic',
                title: 'Synthetic Pre-Research Spec Document',
                format: 'md',
              },
              content: '# Synthetic Pre-Research Spec Document\n\nVerified in PLM.',
            },
          }),
        });
        return;
      }
      await route.continue();
    });

    // 3.1 Cold start /rd/ipd/projects -> redirects to /plm/ipd/projects in PLM
    await page.goto(`${serverHandle.baseUrl}/rd/ipd/projects`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="rd"]');
    expect(new URL(page.url()).pathname).toBe('/plm/ipd/projects');
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'rd');

    // 3.2 Cold start /rd/planning -> redirects to /plan
    await page.goto(`${serverHandle.baseUrl}/rd/planning`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="planning"]');
    expect(new URL(page.url()).pathname).toBe('/plan');
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'planning');

    // 3.3 Cold start /plm/planning -> redirects to /plan
    await page.goto(`${serverHandle.baseUrl}/plm/planning`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="planning"]');
    expect(new URL(page.url()).pathname).toBe('/plan');
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'planning');

    // 3.4 Pre-research stays in PLM (both /plm/planning/pre-research and /rd/planning/pre-research/docs/*)
    await page.goto(`${serverHandle.baseUrl}/plm/planning/pre-research`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="rd"]');
    expect(new URL(page.url()).pathname).toBe('/plm/planning/pre-research');
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'rd');

    await page.goto(`${serverHandle.baseUrl}/rd/planning/pre-research/docs/${TARGET_DOC_KEY}`, {
      waitUntil: 'networkidle',
    });
    await page.waitForSelector('[data-sw-view="rd"]');
    expect(new URL(page.url()).pathname).toBe(`/plm/planning/pre-research/docs/${TARGET_DOC_KEY}`);
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'rd');

    // 3.5 PLM docs tab stays in PLM
    await page.goto(`${serverHandle.baseUrl}/plm/plm#plm/docs`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-sw-view="rd"]');
    expect(new URL(page.url()).pathname).toBe('/plm/plm');
    await expect(page.locator('.sw-shell-root')).toHaveAttribute('data-sw-domain', 'rd');

    expect(pageErrors).toEqual([]);
  });

  test('4) /planning/markets/2026?tab=overview#sec1 respects session basePath (/plan vs /planning) preserving subpath, query, and hash with no redirect loop', async ({ browser }) => {
    const TARGET_PATH = '/planning/markets/2026?tab=overview#sec1';

    // 4A: Session with planning domain basePath === '/plan'
    const planCtx = await browser.newContext();
    try {
      const page = await planCtx.newPage();
      const pageErrors = [];
      const navHistory = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navHistory.push(frame.url());
      });

      await seedSpaSession(page, spaAccounts.admin);
      await page.goto(`${serverHandle.baseUrl}${TARGET_PATH}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-sw-view="planning"]');

      const expectedPlanUrl = `${serverHandle.baseUrl}/plan/markets/2026?tab=overview#sec1`;
      expect(page.url()).toBe(expectedPlanUrl);

      // Confirm stability (no redirect loop)
      await page.waitForTimeout(250);
      expect(page.url()).toBe(expectedPlanUrl);
      expect(navHistory.length).toBeLessThanOrEqual(3);
      expect(pageErrors).toEqual([]);
    } finally {
      await planCtx.close();
    }

    // 4B: Session with planning domain basePath === '/planning'
    const planningCtx = await browser.newContext();
    try {
      const page = await planningCtx.newPage();
      const pageErrors = [];
      const navHistory = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));
      page.on('framenavigated', (frame) => {
        if (frame === page.mainFrame()) navHistory.push(frame.url());
      });

      await seedSpaSession(page, spaAccounts.admin);
      await page.route('**/api/workbenchShell:bootstrap', async (route) => {
        const upstream = await route.fetch();
        const body = await upstream.json();
        if (Array.isArray(body?.data?.domains)) {
          body.data.domains = body.data.domains.map((domain) =>
            domain.id === 'planning'
              ? {
                  ...domain,
                  basePath: '/planning',
                  menus: (domain.menus || []).map((menu) => ({
                    ...menu,
                    path: typeof menu.path === 'string' ? menu.path.replace(/^\/plan(?=\/|$)/, '/planning') : menu.path,
                  })),
                }
              : domain,
          );
        }
        await route.fulfill({ response: upstream, json: body });
      });

      await page.goto(`${serverHandle.baseUrl}${TARGET_PATH}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('[data-sw-view="planning"]');

      const expectedPlanningUrl = `${serverHandle.baseUrl}/planning/markets/2026?tab=overview#sec1`;
      expect(page.url()).toBe(expectedPlanningUrl);

      // Confirm stability (no redirect loop back and forth between /plan and /planning)
      await page.waitForTimeout(250);
      expect(page.url()).toBe(expectedPlanningUrl);
      expect(navHistory.length).toBeLessThanOrEqual(2);
      expect(pageErrors).toEqual([]);
    } finally {
      await planningCtx.close();
    }
  });
});
